/**
 * Local evidence snapshot — CARD-1/2/3
 *
 * Persists a HauntedSnapshot to localStorage on explicit user action.
 * No upload, no share URL, no image export (CARD-3).
 * CARD-4 (change detection) is deferred.
 *
 * Storage key schema: `haunted-terms:snapshot:<hash>` allows multiple snapshots.
 * Index key: `haunted-terms:index` stores an ordered list of hashes.
 *
 * Correctness notes (Central reviews 2026-11-04, findings 1/3 and follow-up):
 *
 * Shape validation (Finding 1 + follow-up):
 *   Every ClassifiedParagraph's span must have shape {index,start,end,text} and
 *   must match source.text.slice(start,end). A missing or mismatched span would
 *   crash ReadingScreen which dereferences cp.span.index and cp.span.text.
 *
 * Damaged index (follow-up):
 *   loadIndex() returns {ok:true, hashes:[]} on empty/absent, {ok:true, hashes:[...]}
 *   on valid, and {ok:false} on damaged JSON or wrong shape. saveSnapshot reads the
 *   index first; if damaged it refuses to write (returns INDEX_DAMAGED) rather than
 *   silently overwriting the index with a one-entry list that discards older records.
 *
 * Rollback with prior value (Finding 3 + follow-up):
 *   Before writing the snapshot key we read and preserve any existing value.
 *   On index-write failure the rollback restores that prior value (or removes the
 *   key if there was none). The rollback itself is best-effort; failures are logged
 *   but do not mask the original error.
 *
 * We do not claim localStorage writes are atomic. Honest failure states are returned
 * and tested.
 */

import type {
  ClassifiedParagraph,
  HauntedSnapshot,
  HauntedDocumentSnapshot,
  Lc03DocumentClassification,
  Lc03DocumentProvenance,
  ParagraphSpan,
  SourceDocument,
  StorageErrorCode,
  StorageResult,
} from '../types'
import { CLASSIFICATION_VERSION, buildLc03SyntheticDemoDocument, classifyDocumentLc03 } from './classification'
import { LC03_RULE_VERSION } from './lc03'
import { LC03_SYNTHETIC_DEMO_IDENTITY, type FixtureLang } from './lc03-demo'
import { sha256Hex } from './hash'
import { segmentParagraphs } from './segmentation'

export const APP_VERSION = '0.1.0-s1'
const STORAGE_PREFIX = 'haunted-terms'
const INDEX_KEY = `${STORAGE_PREFIX}:index`

function snapshotKey(hash: string): string {
  return `${STORAGE_PREFIX}:snapshot:${hash}`
}

// ── Schema 2 (document classification) keys ────────────────────────────────
//
// Schema-2 document snapshots use a DISTINCT key prefix and a DISTINCT index so
// they never collide with, overwrite, or shadow schema-1 pending records (the
// same source hash can legitimately exist as both a schema-1 pending snapshot
// and a schema-2 document snapshot).
const DOC_INDEX_KEY = `${STORAGE_PREFIX}:doc-index`

// ── Provenance-qualified schema-2 identity (Build014) ───────────────────────
//
// Central review (build013 queue): keying a schema-2 record ONLY by source.hash
// meant a synthetic demo and an ordinary import of the IDENTICAL bytes collided
// on the same key, so saving one silently overwrote the other (observed in the
// browser smoke: saving an import made the earlier demo card disappear).
//
// A schema-2 record's STORED IDENTITY is therefore the triple
//   (provenance, fixtureLang?, source.hash)
// not the source hash alone. Two records with the same bytes but different
// provenance ('import' vs 'synthetic-demo') now occupy DISTINCT keys and DISTINCT
// index entries, so both survive regardless of save order and neither replaces
// the other. Within a single provenance the hash still identifies the record
// (re-saving the same import updates in place, as before).
//
// Backward compatibility (NO migration write, NO deletion): earlier builds wrote
// records at the hash-only key `doc-snapshot:<hash>` and listed bare hash strings
// in the index. Those legacy entries are still READ (loadLegacyHashOnlyRecord)
// and surfaced with their own stored provenance. We never rewrite, move, or
// delete them; a legacy hash-only record and a new provenance-qualified record
// simply coexist. New saves always use the provenance-qualified key + a
// structured index descriptor.

/**
 * A structured schema-2 index descriptor. New records store this object form so
 * the index itself records provenance + fixtureLang + hash (the full stored
 * identity). Legacy bare-hash string entries remain readable (see
 * normalizeDocIndexEntries).
 */
export interface DocIndexDescriptor {
  readonly provenance: Lc03DocumentProvenance
  readonly fixtureLang?: FixtureLang
  readonly hash: string
  /**
   * TRUE only for a legacy (build013) hash-only record whose STORED KEY is the
   * bare-hash `doc-snapshot:<hash>` (no provenance qualifier). Correction2
   * defect 1: the UI must address such a record by the key it is ACTUALLY
   * stored under, otherwise reopen reads the wrong (new-schema) key and returns
   * NOT_FOUND, and delete no-ops. This flag threads the real stored identity
   * from the index entry all the way to the reopen/delete handlers. It is NOT
   * part of a record's provenance-qualified identity; it only selects the key
   * namespace. New records never set it.
   */
  readonly legacy?: boolean
}

/**
 * Provenance-qualified schema-2 record key. The fixtureLang segment is included
 * only for synthetic-demo records (imports have none), so an import and a demo
 * of the same bytes land on different keys.
 *
 * Correction2 defect 1: a descriptor flagged `legacy` resolves to the ACTUAL
 * stored build013 hash-only key instead of the new provenance-qualified key, so
 * a legacy card reopens/deletes the record that really exists in storage.
 */
function docSnapshotKeyFor(desc: DocIndexDescriptor): string {
  if (desc.legacy) return legacyDocSnapshotKey(desc.hash)
  const langSeg = desc.provenance === 'synthetic-demo' && desc.fixtureLang ? `:${desc.fixtureLang}` : ''
  return `${STORAGE_PREFIX}:doc-snapshot:v2:${desc.provenance}${langSeg}:${desc.hash}`
}

/** The legacy (build013) hash-only key, kept read-only for compatibility. */
function legacyDocSnapshotKey(hash: string): string {
  return `${STORAGE_PREFIX}:doc-snapshot:${hash}`
}

/**
 * Identity equality for the provenance-qualified STORED identity (provenance +
 * fixtureLang + hash). The `legacy` flag is a key-namespace selector, not part
 * of the record's identity, so it is intentionally NOT compared here.
 */
function descriptorsEqual(a: DocIndexDescriptor, b: DocIndexDescriptor): boolean {
  return a.provenance === b.provenance && a.hash === b.hash && (a.fixtureLang ?? null) === (b.fixtureLang ?? null)
}

/** Full equality INCLUDING the legacy-key selector — used when deleting so a
 *  legacy bare-hash record and a same-identity new record are not confused. */
function descriptorsEqualWithKey(a: DocIndexDescriptor, b: DocIndexDescriptor): boolean {
  return descriptorsEqual(a, b) && Boolean(a.legacy) === Boolean(b.legacy)
}

// ── Schema-2 descriptor index (Build014) ────────────────────────────────────
//
// The schema-2 index is a JSON array whose entries are EITHER:
//   • a structured descriptor {provenance, fixtureLang?, hash}  (new records), or
//   • a bare hash string                                        (legacy build013).
// Both are normalized to DocIndexDescriptor on read. A legacy bare hash carries
// no provenance in the index; its provenance is recovered from the stored record
// itself when it is loaded (loadLegacyHashOnlyRecord). Any other shape marks the
// index damaged (never silently treated as empty).

type DocIndexResult =
  | { ok: true; entries: NormalizedDocIndexEntry[] }
  | { ok: false; reason: 'damaged' }

/** A normalized schema-2 index entry: structured descriptors are fully known;
 *  a legacy bare-hash entry only knows its hash and is read via the old key. */
type NormalizedDocIndexEntry =
  | { kind: 'descriptor'; descriptor: DocIndexDescriptor }
  | { kind: 'legacy-hash'; hash: string }

function isDocIndexDescriptor(v: unknown): v is DocIndexDescriptor {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
  const o = v as Record<string, unknown>
  if (o['provenance'] !== 'import' && o['provenance'] !== 'synthetic-demo') return false
  if (typeof o['hash'] !== 'string') return false
  if ('fixtureLang' in o && o['fixtureLang'] !== undefined && o['fixtureLang'] !== 'es' && o['fixtureLang'] !== 'en') {
    return false
  }
  return true
}

function loadDocIndexResult(): DocIndexResult {
  let raw: string | null
  try {
    raw = localStorage.getItem(DOC_INDEX_KEY)
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  if (raw === null) return { ok: true, entries: [] }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  if (!Array.isArray(parsed)) return { ok: false, reason: 'damaged' }

  const entries: NormalizedDocIndexEntry[] = []
  for (const item of parsed) {
    if (typeof item === 'string') {
      entries.push({ kind: 'legacy-hash', hash: item })
    } else if (isDocIndexDescriptor(item)) {
      entries.push({
        kind: 'descriptor',
        descriptor: {
          provenance: item.provenance,
          ...(item.fixtureLang ? { fixtureLang: item.fixtureLang } : {}),
          hash: item.hash,
        },
      })
    } else {
      return { ok: false, reason: 'damaged' }
    }
  }
  return { ok: true, entries }
}

/**
 * Serialize the schema-2 index back out. Legacy bare-hash entries are preserved
 * AS bare strings (we never rewrite/move legacy records); descriptor entries are
 * written as objects. This keeps old records intact while new records carry full
 * structured identity.
 */
function serializeDocIndex(entries: NormalizedDocIndexEntry[]): string {
  return JSON.stringify(
    entries.map((e) => (e.kind === 'legacy-hash' ? e.hash : e.descriptor)),
  )
}

/**
 * Write a provenance-qualified schema-2 record + its structured index
 * descriptor, reusing the same safeguards as schema-1:
 *   • refuses to write when the index is damaged (INDEX_DAMAGED),
 *   • reads the prior value first (refuses if that read throws),
 *   • best-effort prior-value rollback if the index write fails,
 *   • quota/serialization error mapping.
 * A re-save of the SAME (provenance, fixtureLang?, hash) updates in place; a
 * different provenance of the same bytes is a DISTINCT entry (both survive).
 */
function writeDocRecord(desc: DocIndexDescriptor, serialized: string): StorageResult {
  const indexResult = loadDocIndexResult()
  if (!indexResult.ok) {
    return {
      ok: false,
      errorCode: 'INDEX_DAMAGED',
      message: 'El índice de instantáneas está dañado. No se escribirán datos para proteger registros existentes.',
    }
  }

  const key = docSnapshotKeyFor(desc)

  let priorValue: string | null = null
  try {
    priorValue = localStorage.getItem(key)
  } catch {
    return {
      ok: false,
      errorCode: 'SERIALIZATION_ERROR',
      message: 'No se pudo leer el almacenamiento local antes de escribir. No se realizó ningún cambio.',
    }
  }

  try {
    localStorage.setItem(key, serialized)
  } catch (e) {
    return quotaOrSerial(e)
  }

  const already = indexResult.entries.some(
    (e) => e.kind === 'descriptor' && descriptorsEqual(e.descriptor, desc),
  )
  if (!already) {
    const nextEntries: NormalizedDocIndexEntry[] = [
      ...indexResult.entries,
      { kind: 'descriptor', descriptor: desc },
    ]
    try {
      localStorage.setItem(DOC_INDEX_KEY, serializeDocIndex(nextEntries))
    } catch (e) {
      try {
        if (priorValue !== null) localStorage.setItem(key, priorValue)
        else localStorage.removeItem(key)
      } catch {
        console.warn('[haunted-terms] Rollback failed after doc-index write error; storage may be inconsistent.')
      }
      return quotaOrSerial(e)
    }
  }

  return { ok: true }
}

// ── Shape validation ─────────────────────────────────────────────────────

/**
 * Validate a parsed JSON value as a HauntedSnapshot.
 * Validates every ClassifiedParagraph's span shape and its consistency with
 * source.text (so ReadingScreen can safely read span.index and span.text).
 * Returns a descriptive Spanish error string if invalid, null if valid.
 */
function validateSnapshotShape(value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return 'La instantánea no es un objeto JSON válido.'
  }
  const v = value as Record<string, unknown>

  if (v['schemaVersion'] !== '1') {
    return `Versión de esquema desconocida: ${String(v['schemaVersion'])}.`
  }
  if (typeof v['appVersion'] !== 'string') return 'Falta appVersion.'
  if (typeof v['savedAt'] !== 'string') return 'Falta savedAt.'
  if (typeof v['classificationVersion'] !== 'string') return 'Falta classificationVersion.'

  // source
  const src = v['source']
  if (src === null || typeof src !== 'object' || Array.isArray(src)) {
    return 'Falta source o tiene forma incorrecta.'
  }
  const s = src as Record<string, unknown>
  if (typeof s['text'] !== 'string') return 'source.text debe ser string.'
  if (typeof s['hash'] !== 'string') return 'source.hash debe ser string.'
  if (typeof s['capturedAt'] !== 'string') return 'source.capturedAt debe ser string.'
  if (typeof s['label'] !== 'string') return 'source.label debe ser string.'
  const sourceText = s['text'] as string

  // paragraphs
  if (!Array.isArray(v['paragraphs'])) return 'paragraphs debe ser un arreglo.'
  for (const p of v['paragraphs'] as unknown[]) {
    if (p === null || typeof p !== 'object' || Array.isArray(p)) {
      return 'Un elemento de paragraphs no es un objeto.'
    }
    const span = p as Record<string, unknown>
    const spanErr = validateSpanFields(span, sourceText)
    if (spanErr !== null) return spanErr
  }

  // classifications — must have one entry per paragraph (1-to-1 invariant)
  // (Central review finding 2: integer/source-slice checks alone do not establish this)
  if (!Array.isArray(v['classifications'])) return 'classifications debe ser un arreglo.'
  const paragraphsArr = v['paragraphs'] as unknown[]
  const classificationsArr = v['classifications'] as unknown[]
  if (classificationsArr.length !== paragraphsArr.length) {
    return `classifications tiene ${classificationsArr.length} entradas pero paragraphs tiene ${paragraphsArr.length}; deben coincidir uno a uno.`
  }
  for (let i = 0; i < classificationsArr.length; i++) {
    const c = classificationsArr[i]
    if (c === null || typeof c !== 'object' || Array.isArray(c)) {
      return 'Un elemento de classifications no es un objeto.'
    }
    const cp = c as Record<string, unknown>

    // cp.span must be a valid span
    if (cp['span'] === null || typeof cp['span'] !== 'object' || Array.isArray(cp['span'])) {
      return 'ClassifiedParagraph.span falta o tiene forma incorrecta.'
    }
    const cpSpan = cp['span'] as Record<string, unknown>
    const spanErr = validateSpanFields(cpSpan, sourceText)
    if (spanErr !== null) return `ClassifiedParagraph.span: ${spanErr}`

    // 1-to-1 exact-match: classifications[i].span must exactly equal paragraphs[i]
    // Equal lengths alone do not prevent duplicate/reordered/swapped spans.
    const para = paragraphsArr[i] as Record<string, unknown>
    if (
      cpSpan['index'] !== para['index'] ||
      cpSpan['start'] !== para['start'] ||
      cpSpan['end'] !== para['end'] ||
      cpSpan['text'] !== para['text']
    ) {
      return `classifications[${i}].span no coincide con paragraphs[${i}]: se esperaba index=${String(para['index'])} start=${String(para['start'])} end=${String(para['end'])}, se obtuvo index=${String(cpSpan['index'])} start=${String(cpSpan['start'])} end=${String(cpSpan['end'])}.`
    }

    // S1: status must be 'pending'
    if (cp['status'] !== 'pending') {
      return `ClassifiedParagraph.status debe ser 'pending' (S1); se obtuvo: ${String(cp['status'])}.`
    }

    if (!Array.isArray(cp['annotations'])) {
      return 'ClassifiedParagraph.annotations debe ser un arreglo.'
    }
  }

  return null
}

function validateSpanFields(span: Record<string, unknown>, sourceText: string): string | null {
  if (typeof span['index'] !== 'number' || !Number.isInteger(span['index'])) return 'span.index debe ser entero.'
  if (typeof span['start'] !== 'number' || !Number.isInteger(span['start'])) return 'span.start debe ser entero.'
  if (typeof span['end'] !== 'number' || !Number.isInteger(span['end'])) return 'span.end debe ser entero.'
  if (typeof span['text'] !== 'string') return 'span.text debe ser string.'
  const start = span['start'] as number
  const end = span['end'] as number
  const text = span['text'] as string
  if (start < 0 || end < start || end > sourceText.length) {
    return `span[${span['index']}] offsets [${start},${end}) fuera de rango.`
  }
  if (sourceText.slice(start, end) !== text) {
    return `span[${span['index']}].text no coincide con source.text.slice(${start},${end}).`
  }
  return null
}

// ── Index loading ────────────────────────────────────────────────────────

type IndexResult =
  | { ok: true; hashes: string[] }
  | { ok: false; reason: 'absent' | 'damaged' }

/**
 * Load the snapshot index.
 * Returns {ok:true, hashes:[]} when absent (normal empty state).
 * Returns {ok:false, reason:'damaged'} when present but unparseable or wrong shape.
 * Never returns [] for a damaged index — callers must treat damaged differently from absent.
 */
function loadIndexResult(): IndexResult {
  return loadIndexResultFor(INDEX_KEY)
}

/**
 * Generalized index loader for a given index key. Same contract as
 * loadIndexResult: {ok:true, hashes:[]} absent, {ok:true,...} valid,
 * {ok:false, reason:'damaged'} on unparseable/wrong-shape. Used by both the
 * schema-1 and schema-2 (document) indices.
 */
function loadIndexResultFor(indexKey: string): IndexResult {
  let raw: string | null
  try {
    raw = localStorage.getItem(indexKey)
  } catch {
    return { ok: false, reason: 'damaged' }
  }
  if (raw === null) return { ok: true, hashes: [] }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'damaged' }
  }

  if (!Array.isArray(parsed)) return { ok: false, reason: 'damaged' }
  for (const item of parsed) {
    if (typeof item !== 'string') return { ok: false, reason: 'damaged' }
  }
  return { ok: true, hashes: parsed as string[] }
}

// ── Public API ───────────────────────────────────────────────────────────

/**
 * Save a snapshot to localStorage.
 *
 * Before writing, reads any existing value at the snapshot key so the rollback
 * can restore it rather than unconditionally deleting it.
 *
 * If the index is damaged, returns INDEX_DAMAGED and writes nothing (so the
 * existing index is not overwritten and older records are not lost).
 *
 * If the index write fails after the snapshot write, best-effort rollback
 * restores the prior snapshot value (or removes the key if none existed).
 */
export function saveSnapshot(
  source: SourceDocument,
  paragraphs: readonly ParagraphSpan[],
  classifications: readonly ClassifiedParagraph[],
): StorageResult {
  const snapshot: HauntedSnapshot = {
    schemaVersion: '1',
    appVersion: APP_VERSION,
    source,
    paragraphs,
    classifications,
    classificationVersion: CLASSIFICATION_VERSION,
    savedAt: new Date().toISOString(),
  }

  let serialized: string
  try {
    serialized = JSON.stringify(snapshot)
  } catch {
    return { ok: false, errorCode: 'SERIALIZATION_ERROR', message: 'No se pudo serializar la instantánea.' }
  }

  const key = snapshotKey(source.hash)
  return writeRecordWithIndex(key, serialized, INDEX_KEY, source.hash)
}

/**
 * Shared record+index writer with the damaged-index guard, prior-value
 * rollback on index-write failure, and quota/serialization error mapping.
 * Used by both schema-1 (saveSnapshot) and schema-2 (saveDocumentSnapshot).
 *
 *  • Refuses to write if the index is damaged (INDEX_DAMAGED) so existing
 *    records are never lost by overwriting the index.
 *  • Reads the prior value at `key` first; if that read throws, refuses to
 *    write (a blind rollback could destroy data).
 *  • If the index write fails after the record write, best-effort rollback
 *    restores the prior value (or removes the key when none existed).
 */
function writeRecordWithIndex(
  key: string,
  serialized: string,
  indexKey: string,
  hash: string,
): StorageResult {
  const indexResult = loadIndexResultFor(indexKey)
  if (!indexResult.ok) {
    return {
      ok: false,
      errorCode: 'INDEX_DAMAGED',
      message: 'El índice de instantáneas está dañado. No se escribirán datos para proteger registros existentes.',
    }
  }

  let priorValue: string | null = null
  try {
    priorValue = localStorage.getItem(key)
  } catch {
    return {
      ok: false,
      errorCode: 'SERIALIZATION_ERROR',
      message: 'No se pudo leer el almacenamiento local antes de escribir. No se realizó ningún cambio.',
    }
  }

  try {
    localStorage.setItem(key, serialized)
  } catch (e) {
    return quotaOrSerial(e)
  }

  const hashes = indexResult.hashes
  if (!hashes.includes(hash)) {
    const newHashes = [...hashes, hash]
    try {
      localStorage.setItem(indexKey, JSON.stringify(newHashes))
    } catch (e) {
      try {
        if (priorValue !== null) {
          localStorage.setItem(key, priorValue)
        } else {
          localStorage.removeItem(key)
        }
      } catch {
        console.warn('[haunted-terms] Rollback failed after index write error; storage may be inconsistent.')
      }
      return quotaOrSerial(e)
    }
  }

  return { ok: true }
}

function quotaOrSerial(e: unknown): StorageResult {
  const isQuota =
    e instanceof DOMException &&
    (e.name === 'QuotaExceededError' || e.name === 'NS_ERROR_DOM_QUOTA_REACHED')
  return {
    ok: false,
    errorCode: isQuota ? 'QUOTA_EXCEEDED' : 'SERIALIZATION_ERROR',
    message: isQuota
      ? 'Almacenamiento local lleno. Elimina instantáneas anteriores para continuar.'
      : 'Error guardando la instantánea.',
  }
}

/**
 * Load a snapshot by its source hash.
 * Validates shape after parsing; returns PARSE_ERROR for invalid shapes (including
 * missing/invalid cp.span which would crash ReadingScreen).
 */
export function loadSnapshot(hash: string): { ok: true; snapshot: HauntedSnapshot } | { ok: false; errorCode: StorageErrorCode; message: string } {
  let raw: string | null
  try {
    raw = localStorage.getItem(snapshotKey(hash))
  } catch {
    return { ok: false, errorCode: 'NOT_FOUND', message: 'No se pudo acceder al almacenamiento local.' }
  }

  if (raw === null) {
    return { ok: false, errorCode: 'NOT_FOUND', message: 'No se encontró la instantánea.' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, errorCode: 'PARSE_ERROR', message: 'La instantánea está dañada y no se puede cargar.' }
  }

  const shapeError = validateSnapshotShape(parsed)
  if (shapeError !== null) {
    return { ok: false, errorCode: 'PARSE_ERROR', message: `Forma de instantánea inválida: ${shapeError}` }
  }

  return { ok: true, snapshot: parsed as HauntedSnapshot }
}

/**
 * Describes a single record that could not be loaded.
 */
export interface SnapshotLoadError {
  hash: string
  errorCode: StorageErrorCode
  message: string
}

/**
 * Load all saved snapshots (index + individual records).
 *
 * If the index is damaged, returns an empty list with an indexDamaged flag so the
 * UI can surface an honest message rather than silently showing nothing.
 *
 * If one or more individual records fail to load (damaged, missing, shape-invalid),
 * they are reported in `partialErrors` so the UI can tell the user exactly which
 * records are corrupt, rather than silently dropping them. Valid records are still
 * returned in `snapshots`. (Central review finding 1.)
 */
export function loadAllSnapshots(): {
  snapshots: HauntedSnapshot[]
  indexDamaged: boolean
  partialErrors: SnapshotLoadError[]
} {
  const indexResult = loadIndexResult()
  if (!indexResult.ok) {
    return { snapshots: [], indexDamaged: true, partialErrors: [] }
  }
  const snapshots: HauntedSnapshot[] = []
  const partialErrors: SnapshotLoadError[] = []
  for (const hash of indexResult.hashes) {
    const r = loadSnapshot(hash)
    if (r.ok) {
      snapshots.push(r.snapshot)
    } else {
      // Report the failure — do not silently omit (Central review finding 1)
      partialErrors.push({ hash, errorCode: r.errorCode, message: r.message })
    }
  }
  return { snapshots, indexDamaged: false, partialErrors }
}

/**
 * Delete a snapshot by hash. Best-effort; failure is not fatal.
 */
export function deleteSnapshot(hash: string): void {
  try {
    localStorage.removeItem(snapshotKey(hash))
    const indexResult = loadIndexResult()
    if (indexResult.ok) {
      const filtered = indexResult.hashes.filter((h) => h !== hash)
      localStorage.setItem(INDEX_KEY, JSON.stringify(filtered))
    }
    // If index is damaged, don't rewrite it — leave it for human inspection
  } catch {
    // Best-effort
  }
}


// ════════════════════════════════════════════════════════════════════════
// Schema 2 — document-level LC03 classification snapshots (Build013 task4/4b)
// ════════════════════════════════════════════════════════════════════════
//
// ADDITIVE ONLY. Schema-1 records above are UNCHANGED and still readable.
// Schema-2 records live under a DISTINCT key prefix and a DISTINCT index
// (DOC_INDEX_KEY / docSnapshotKey) so the same source hash can legitimately
// exist as both a schema-1 pending snapshot and a schema-2 document snapshot
// without collision.
//
// Hard boundaries (enforced on SAVE and again on validated REOPEN):
//   • provenance ('import' | 'synthetic-demo') is stored EXPLICITLY and never
//     inferred from content. Same bytes pasted vs. produced by the demo keep
//     their own provenance; an equal hash never converts an import to a demo.
//   • A persisted 'W' paragraph is trusted ONLY when provenance is
//     'synthetic-demo' AND the record matches the exact fixed demo identity
//     (fixture bytes/label/hash, demoMarker, contextProfileId, synthetic:true).
//     Imported records can never upgrade to 'W'.
//   • Reopen RE-VALIDATES asynchronously: it recomputes the SHA-256 and
//     re-derives the deterministic classification, rejecting any record whose
//     persisted evidence/state/hash/rule-version diverges, via the existing
//     structured StorageErrorCode set. No stored data is mutated or deleted on
//     a failed read.
//   • An import document whose classification contains ANY per-paragraph error
//     fails to SAVE (it is not persisted as if validated).

type DocLoadError = { ok: false; errorCode: StorageErrorCode; message: string }
type DocLoadOk = { ok: true; snapshot: HauntedDocumentSnapshot }

/**
 * Deterministic JSON equality for two values via stable key ordering.
 * Used to compare a persisted classification against the freshly re-derived
 * one on reopen. Both graphs are produced by the same deterministic code, so a
 * canonical-key stringify is a faithful structural comparison.
 */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj).sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`
}

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b)
}


/**
 * Verify a document snapshot's 'W' evidence against the ONE legitimate fixed
 * synthetic-demo identity. Returns a Spanish error string if the record claims
 * a W but does not match the exact fixed demo fixture, or null when either
 * (a) there is no W paragraph, or (b) the W paragraph matches the fixed demo.
 *
 * A W is only ever valid when ALL of these hold:
 *   • provenance === 'synthetic-demo'
 *   • fixtureLang is 'es' | 'en' and source.text equals the fixed fixture bytes
 *   • source.hash equals the SHA-256 recomputed from those fixed bytes
 *   • the evidence carries demoContext.synthetic === true with the fixed
 *     demoMarker and contextProfileId
 * Imported records (provenance 'import') can never carry a W (import evidence
 * is H/U/N only); a persisted W on an import is rejected.
 */
async function verifyWEvidenceIdentity(
  snapshot: HauntedDocumentSnapshot,
): Promise<string | null> {
  const wParas = snapshot.classification.paragraphs.filter(
    (p): p is Extract<Lc03DocumentClassification['paragraphs'][number], { kind: 'evidence' }> =>
      p.kind === 'evidence' && p.evidence.state === 'W',
  )
  if (wParas.length === 0) return null

  if (snapshot.provenance !== 'synthetic-demo') {
    return 'Un registro importado no puede contener un estado W; solo la demostración sintética lo produce.'
  }
  const fixtureLang = snapshot.fixtureLang
  if (fixtureLang !== 'es' && fixtureLang !== 'en') {
    return 'El registro W no declara un idioma de fixture válido (es|en).'
  }
  const fixedText = LC03_SYNTHETIC_DEMO_IDENTITY.fixtureText[fixtureLang]
  if (snapshot.source.text !== fixedText) {
    return 'El texto del registro W no coincide con la fixture sintética fija.'
  }
  const fixedHash = await sha256Hex(fixedText)
  if (snapshot.source.hash !== fixedHash) {
    return 'El hash del registro W no coincide con la fixture sintética fija.'
  }
  if (snapshot.source.label !== LC03_SYNTHETIC_DEMO_IDENTITY.label) {
    return 'La etiqueta del registro W no coincide con la demostración sintética fija.'
  }
  for (const p of wParas) {
    const ctx = p.evidence.demoContext
    if (
      !ctx ||
      ctx.synthetic !== true ||
      ctx.demoMarker !== LC03_SYNTHETIC_DEMO_IDENTITY.demoMarker ||
      ctx.contextProfileId !== LC03_SYNTHETIC_DEMO_IDENTITY.contextProfileId
    ) {
      return 'El contexto de demostración del registro W está ausente o no coincide con la identidad fija.'
    }
  }
  return null
}

/**
 * Canonically validate a document snapshot's identity AND content by RE-DERIVING
 * it from the immutable source, BEFORE persisting it. This is the save-time
 * counterpart of the reopen re-validation: a forged H/N/W classification,
 * forged messages, a tampered hash, or a malformed/non-canonical segmentation
 * are all rejected with zero writes.
 *
 * Correction2 defect 2 — this function is now CANONICAL:
 *   • structural shape is validated first (null/malformed arrays cannot throw);
 *   • source.hash is RECOMPUTED with sha256Hex and must match;
 *   • top-level `paragraphs` must EQUAL the canonical segmentParagraphs(text);
 *   • the classification is RE-DERIVED (import → classifyDocumentLc03;
 *     synthetic-demo → buildLc03SyntheticDemoDocument) and must structurally
 *     equal the supplied classification (so a forged H/N, forged evidence
 *     messages/spans, or a W on an import can never be stored as validated);
 *   • rule version, mode/provenance agreement and the fixed W identity are
 *     still enforced.
 * Returns a Spanish error string, or null when valid.
 */
async function validateDocumentSnapshotForSave(
  snapshot: HauntedDocumentSnapshot,
): Promise<string | null> {
  // (0) Structural shape FIRST — a null/malformed paragraphs/classification
  // array must surface as a structured error, never throw (Central review).
  const shapeError = validateDocumentShape(snapshot)
  if (shapeError !== null) return shapeError

  const cls = snapshot.classification
  if (cls.paragraphs.length !== snapshot.paragraphs.length) {
    return `classification tiene ${cls.paragraphs.length} entradas pero paragraphs tiene ${snapshot.paragraphs.length}.`
  }

  // (1) provenance/mode agreement and the current rule version.
  if (cls.ruleVersion !== LC03_RULE_VERSION && snapshot.provenance === 'import') {
    return `Versión de regla no soportada: ${cls.ruleVersion}; se esperaba ${LC03_RULE_VERSION}.`
  }
  if (snapshot.provenance === 'import') {
    if (cls.mode !== 'import') return `Proveniencia import con modo ${cls.mode}.`
  } else if (snapshot.provenance === 'synthetic-demo') {
    if (cls.mode !== 'synthetic-demo') return `Proveniencia synthetic-demo con modo ${cls.mode}.`
  } else {
    return `Proveniencia desconocida: ${String(snapshot.provenance)}.`
  }

  // (2) Canonical re-derivation from the immutable source (recomputes hash,
  // re-segments, re-classifies) — the single source of truth for both save and
  // reopen. Rejects forged H/N/W, forged messages/spans, tampered hash, and a
  // non-canonical top-level segmentation with zero writes.
  const canonical = await canonicalMismatch(snapshot)
  if (canonical !== null) return canonical

  // (3) The fixed W identity (demo bytes/label/hash/demoContext). Redundant
  // with the demo re-derivation above for the demo path, but also rejects a W
  // smuggled onto an import record.
  return verifyWEvidenceIdentity(snapshot)
}

/**
 * Persist a schema-2 document snapshot (import or synthetic-demo) to
 * localStorage under the DISTINCT document key + index. Validates the record
 * before writing; an invalid or forged record fails with a structured error
 * and writes nothing. Reuses the shared writeRecordWithIndex (damaged-index
 * guard, prior-value rollback, quota handling).
 *
 * Async because the W-identity guard and consistency checks recompute SHA-256.
 */
export async function saveDocumentSnapshot(
  source: SourceDocument,
  paragraphs: readonly ParagraphSpan[],
  classification: Lc03DocumentClassification,
  provenance: Lc03DocumentProvenance,
  fixtureLang?: FixtureLang,
): Promise<StorageResult> {
  const snapshot: HauntedDocumentSnapshot = {
    schemaVersion: '2',
    appVersion: APP_VERSION,
    source,
    paragraphs,
    provenance,
    ...(fixtureLang ? { fixtureLang } : {}),
    classification,
    savedAt: new Date().toISOString(),
  }

  const invalid = await validateDocumentSnapshotForSave(snapshot)
  if (invalid !== null) {
    return { ok: false, errorCode: 'PARSE_ERROR', message: `Registro de documento inválido: ${invalid}` }
  }

  let serialized: string
  try {
    serialized = JSON.stringify(snapshot)
  } catch {
    return { ok: false, errorCode: 'SERIALIZATION_ERROR', message: 'No se pudo serializar la instantánea de documento.' }
  }

  // Provenance-qualified identity so a same-hash import and synthetic demo are
  // DISTINCT records that both survive (Build014). fixtureLang is part of the
  // identity for synthetic-demo records only.
  const descriptor: DocIndexDescriptor = {
    provenance,
    ...(provenance === 'synthetic-demo' && fixtureLang ? { fixtureLang } : {}),
    hash: source.hash,
  }
  return writeDocRecord(descriptor, serialized)
}


/**
 * Minimal structural validation of a PARSED schema-2 record before any
 * expensive re-derivation. Confirms discriminator, provenance, arrays AND the
 * per-entry shape of paragraphs/classification.paragraphs so the re-validation
 * step (which dereferences p.kind / p.evidence.state) operates on well-formed
 * data and can never THROW on a null/malformed entry — a malformed record
 * surfaces as a structured PARSE_ERROR instead (Central review). Returns a
 * Spanish error string or null.
 */
function validateDocumentShape(value: unknown): string | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return 'El registro no es un objeto JSON válido.'
  }
  const v = value as Record<string, unknown>
  if (v['schemaVersion'] !== '2') return `Versión de esquema desconocida: ${String(v['schemaVersion'])}.`
  if (typeof v['appVersion'] !== 'string') return 'Falta appVersion.'
  if (typeof v['savedAt'] !== 'string') return 'Falta savedAt.'
  if (v['provenance'] !== 'import' && v['provenance'] !== 'synthetic-demo') {
    return `Proveniencia desconocida: ${String(v['provenance'])}.`
  }
  if ('fixtureLang' in v && v['fixtureLang'] !== undefined && v['fixtureLang'] !== 'es' && v['fixtureLang'] !== 'en') {
    return `fixtureLang inválido: ${String(v['fixtureLang'])}.`
  }
  const src = v['source']
  if (src === null || typeof src !== 'object' || Array.isArray(src)) return 'Falta source.'
  const s = src as Record<string, unknown>
  if (typeof s['text'] !== 'string' || typeof s['hash'] !== 'string') return 'source.text/hash inválidos.'

  // paragraphs — every entry must be a well-formed span (index/start/end/text).
  if (!Array.isArray(v['paragraphs'])) return 'paragraphs debe ser un arreglo.'
  for (let i = 0; i < (v['paragraphs'] as unknown[]).length; i++) {
    const p = (v['paragraphs'] as unknown[])[i]
    if (p === null || typeof p !== 'object' || Array.isArray(p)) return `paragraphs[${i}] no es un objeto.`
    const sp = p as Record<string, unknown>
    if (
      typeof sp['index'] !== 'number' ||
      typeof sp['start'] !== 'number' ||
      typeof sp['end'] !== 'number' ||
      typeof sp['text'] !== 'string'
    ) {
      return `paragraphs[${i}] tiene campos de span inválidos.`
    }
  }

  const cls = v['classification']
  if (cls === null || typeof cls !== 'object' || Array.isArray(cls)) return 'Falta classification.'
  const c = cls as Record<string, unknown>
  if (typeof c['mode'] !== 'string' || typeof c['ruleVersion'] !== 'string') return 'classification inválida.'
  if (!Array.isArray(c['paragraphs'])) return 'classification.paragraphs debe ser un arreglo.'

  // classification.paragraphs — validate the discriminated-union shape of EVERY
  // entry so verifyWEvidenceIdentity (which reads p.kind and p.evidence.state)
  // can never dereference a null/undefined/malformed entry and throw.
  for (let i = 0; i < (c['paragraphs'] as unknown[]).length; i++) {
    const cp = (c['paragraphs'] as unknown[])[i]
    if (cp === null || typeof cp !== 'object' || Array.isArray(cp)) return `classification.paragraphs[${i}] no es un objeto.`
    const o = cp as Record<string, unknown>
    const kind = o['kind']
    if (kind !== 'evidence' && kind !== 'error' && kind !== 'pending') {
      return `classification.paragraphs[${i}].kind inválido: ${String(kind)}.`
    }
    const span = o['span']
    if (span === null || typeof span !== 'object' || Array.isArray(span)) {
      return `classification.paragraphs[${i}].span falta o es inválido.`
    }
    if (kind === 'evidence') {
      const ev = o['evidence']
      if (ev === null || typeof ev !== 'object' || Array.isArray(ev)) {
        return `classification.paragraphs[${i}].evidence falta o es inválido.`
      }
      const state = (ev as Record<string, unknown>)['state']
      if (state !== 'W' && state !== 'H' && state !== 'U' && state !== 'N') {
        return `classification.paragraphs[${i}].evidence.state inválido: ${String(state)}.`
      }
    } else if (kind === 'error') {
      const err = o['error']
      if (err === null || typeof err !== 'object' || Array.isArray(err)) {
        return `classification.paragraphs[${i}].error falta o es inválido.`
      }
    }
  }
  return null
}

/**
 * Compare the top-level `paragraphs` array against the canonical segmentation
 * of the immutable source text. Correction2 defect 3: reopen/save previously
 * compared the CLASSIFICATION spans but never confirmed the stored top-level
 * paragraphs themselves equal segmentParagraphs(source.text), so a record whose
 * paragraphs had been tampered to a non-canonical split could survive. Returns
 * a Spanish error string or null. The caller guarantees well-formed spans
 * (validateDocumentShape), so this cannot throw.
 */
function paragraphsMismatch(snapshot: HauntedDocumentSnapshot): string | null {
  const canonicalSegments = segmentParagraphs(snapshot.source.text)
  if (canonicalSegments.length !== snapshot.paragraphs.length) {
    return `paragraphs tiene ${snapshot.paragraphs.length} entradas pero la segmentación canónica produce ${canonicalSegments.length}.`
  }
  for (let i = 0; i < canonicalSegments.length; i++) {
    const seg = canonicalSegments[i]
    const p = snapshot.paragraphs[i]
    if (p.index !== seg.index || p.start !== seg.start || p.end !== seg.end || p.text !== seg.text) {
      return `paragraphs[${i}] no coincide con la segmentación canónica (se esperaba [${seg.start},${seg.end}) index=${seg.index}).`
    }
    // Each classification span must also match the canonical paragraph.
    const cp = snapshot.classification.paragraphs[i]
    if (
      !cp ||
      cp.span.index !== seg.index ||
      cp.span.start !== seg.start ||
      cp.span.end !== seg.end ||
      cp.span.text !== seg.text
    ) {
      return `classification.paragraphs[${i}].span no coincide con la segmentación canónica.`
    }
  }
  return null
}

/**
 * THE shared canonical re-derivation used by BOTH save (validateDocumentSnapshot
 * ForSave) and reopen (revalidateDocumentSnapshot). It:
 *   • recomputes source.hash with the real sha256Hex and matches it;
 *   • confirms the top-level paragraphs equal the canonical segmentation;
 *   • re-derives the classification deterministically
 *     (import → classifyDocumentLc03; synthetic-demo → buildLc03SyntheticDemoDocument)
 *     and requires structural equality with the persisted classification.
 * Any divergence (forged H/N, forged W, forged messages/spans, tampered hash,
 * non-canonical paragraphs) is reported as a Spanish error string; null means
 * the record is byte-for-structure identical to a fresh derivation. Never
 * mutates storage. Assumes validateDocumentShape has already passed so no
 * dereference can throw.
 */
async function canonicalMismatch(snapshot: HauntedDocumentSnapshot): Promise<string | null> {
  // (a) Recompute and match the SHA-256 of the immutable source bytes.
  const recomputed = await sha256Hex(snapshot.source.text)
  if (recomputed !== snapshot.source.hash) {
    return 'El hash almacenado no coincide con el SHA-256 recomputado del texto fuente.'
  }

  // (b) Top-level paragraphs must equal the canonical segmentation.
  const paraError = paragraphsMismatch(snapshot)
  if (paraError !== null) return paraError

  // (c) Re-derive the classification and require structural equality.
  if (snapshot.provenance === 'import') {
    const fresh = await classifyDocumentLc03(snapshot.source, segmentParagraphs(snapshot.source.text))
    if (!fresh.ok) {
      return `Reevaluación determinista falló (${fresh.errorCode}).`
    }
    if (!deepEqual(fresh.classification, snapshot.classification)) {
      return 'La clasificación almacenada no coincide con la reevaluación determinista.'
    }
  } else {
    const fixtureLang = snapshot.fixtureLang
    if (fixtureLang !== 'es' && fixtureLang !== 'en') {
      return 'Falta fixtureLang en el registro de demostración.'
    }
    const fresh = await buildLc03SyntheticDemoDocument(fixtureLang)
    if (fresh.source.text !== snapshot.source.text || fresh.source.hash !== snapshot.source.hash) {
      return 'La fuente de la demostración no coincide con la fixture fija.'
    }
    if (!deepEqual(fresh.classification, snapshot.classification)) {
      return 'La clasificación de demostración almacenada no coincide con la fixture fija.'
    }
  }
  return null
}

/**
 * Re-validate a PARSED, SHAPE-CHECKED schema-2 record against a fresh
 * deterministic re-derivation. Shared by the direct key loader and the legacy
 * hash-only loader. Returns a DocLoadOk/DocLoadError. Never mutates storage.
 *
 * Correction2 defect 3: `requested` binds the REQUESTED stored identity (from
 * the index descriptor) to the record actually found. The record's own
 * provenance/fixtureLang/hash must match what was asked for, so a valid record
 * living at the wrong key can never reopen AS a different identity.
 */
async function revalidateDocumentSnapshot(
  parsed: unknown,
  requested?: DocIndexDescriptor,
): Promise<DocLoadOk | DocLoadError> {
  const shapeError = validateDocumentShape(parsed)
  if (shapeError !== null) {
    return { ok: false, errorCode: 'PARSE_ERROR', message: `Forma de instantánea inválida: ${shapeError}` }
  }
  const snapshot = parsed as HauntedDocumentSnapshot

  // (0) Identity binding — the stored record must BE the identity requested via
  // the index descriptor (provenance + fixtureLang + hash). This prevents a
  // valid record stored under the wrong key from reopening as another identity.
  if (requested) {
    if (snapshot.provenance !== requested.provenance) {
      return { ok: false, errorCode: 'PARSE_ERROR', message: `Proveniencia del registro (${snapshot.provenance}) no coincide con la solicitada (${requested.provenance}).` }
    }
    if (snapshot.source.hash !== requested.hash) {
      return { ok: false, errorCode: 'PARSE_ERROR', message: 'El hash del registro no coincide con el identificador solicitado.' }
    }
    const reqLang = requested.provenance === 'synthetic-demo' ? (requested.fixtureLang ?? null) : null
    const recLang = snapshot.provenance === 'synthetic-demo' ? (snapshot.fixtureLang ?? null) : null
    if (reqLang !== recLang) {
      return { ok: false, errorCode: 'PARSE_ERROR', message: 'El idioma de fixture del registro no coincide con el solicitado.' }
    }
  }

  // Re-validate W identity first (cheap guard; rejects forged/import-W records).
  // Shape validation above guarantees this cannot throw on a malformed entry.
  const wError = await verifyWEvidenceIdentity(snapshot)
  if (wError !== null) {
    return { ok: false, errorCode: 'PARSE_ERROR', message: `Registro W no verificable: ${wError}` }
  }

  // Canonical re-derivation: hash recompute, canonical paragraphs, deterministic
  // classification re-derivation (shared with the save path).
  const canonical = await canonicalMismatch(snapshot)
  if (canonical !== null) {
    return { ok: false, errorCode: 'PARSE_ERROR', message: `Registro no verificable: ${canonical}` }
  }

  return { ok: true, snapshot }
}

/** Read + parse a raw record at a given key. NOT_FOUND when absent; PARSE_ERROR
 *  on unparseable JSON. Never throws; never mutates storage. */
function readRawDocRecord(key: string): { ok: true; parsed: unknown } | DocLoadError {
  let raw: string | null
  try {
    raw = localStorage.getItem(key)
  } catch {
    return { ok: false, errorCode: 'NOT_FOUND', message: 'No se pudo acceder al almacenamiento local.' }
  }
  if (raw === null) return { ok: false, errorCode: 'NOT_FOUND', message: 'No se encontró la instantánea de documento.' }
  try {
    return { ok: true, parsed: JSON.parse(raw) }
  } catch {
    return { ok: false, errorCode: 'PARSE_ERROR', message: 'La instantánea de documento está dañada y no se puede cargar.' }
  }
}

/**
 * Load AND re-validate a schema-2 document snapshot by its full stored identity
 * (provenance + fixtureLang? + source hash). This is the provenance-qualified
 * reopen (Build014): an import and a synthetic demo of the same bytes are
 * distinct records and are addressed distinctly, so reopening one never returns
 * the other.
 *
 * Re-validation recomputes the deterministic classification from the stored
 * immutable source and compares it structurally against the persisted one
 * (import → classifyDocumentLc03; synthetic-demo → buildLc03SyntheticDemoDocument).
 * On ANY failure a structured PARSE_ERROR (or NOT_FOUND) is returned and NO
 * stored data is mutated or deleted.
 */
export async function loadDocumentSnapshot(
  descriptor: DocIndexDescriptor,
): Promise<DocLoadOk | DocLoadError> {
  const read = readRawDocRecord(docSnapshotKeyFor(descriptor))
  if (!read.ok) return read
  // Bind the requested stored identity to the record actually found (defect 3).
  return revalidateDocumentSnapshot(read.parsed, descriptor)
}

/**
 * Backward-compatible reopen for a LEGACY build013 hash-only schema-2 record
 * (key `doc-snapshot:<hash>`, no provenance qualifier). Read-only: the record's
 * provenance comes from its own stored field and it is re-validated exactly like
 * a current record. Never rewritten, moved, or deleted.
 *
 * Correction2 defect 3: the legacy index entry carries only a bare hash, so the
 * requested identity we can bind is (record's own provenance + fixtureLang +
 * the requested hash). We therefore read the record first, then bind the HASH
 * (and the fixtureLang the record itself declares) so a legacy key still cannot
 * return a record whose hash differs from the one requested.
 */
async function loadLegacyHashOnlyRecord(hash: string): Promise<DocLoadOk | DocLoadError> {
  const read = readRawDocRecord(legacyDocSnapshotKey(hash))
  if (!read.ok) return read
  // Shape must be checked before we can read provenance to build the binding.
  const shapeError = validateDocumentShape(read.parsed)
  if (shapeError !== null) {
    return { ok: false, errorCode: 'PARSE_ERROR', message: `Forma de instantánea inválida: ${shapeError}` }
  }
  const rec = read.parsed as HauntedDocumentSnapshot
  const requested: DocIndexDescriptor = {
    provenance: rec.provenance,
    ...(rec.provenance === 'synthetic-demo' && rec.fixtureLang ? { fixtureLang: rec.fixtureLang } : {}),
    hash,
    legacy: true,
  }
  return revalidateDocumentSnapshot(read.parsed, requested)
}

/**
 * List all schema-2 document snapshots paired with the EXACT stored descriptor
 * they were loaded from (correction2 defect 1). The descriptor carries the real
 * key namespace — including `legacy: true` for a build013 hash-only record — so
 * the UI reopens/deletes each card by the key it is ACTUALLY stored under
 * instead of a reconstructed new-schema key (which would 404 / no-op for legacy
 * records).
 *
 * Mirrors loadAllSnapshots: damaged index surfaces indexDamaged; individual
 * records that fail re-validation are reported in partialErrors rather than
 * silently dropped. Async because reopen re-derives each classification.
 *
 * This NEVER reads or relabels schema-1 pending records; those are listed
 * separately by loadAllSnapshots. The UI composes both generations.
 */
export interface LoadedDocRecord {
  readonly snapshot: HauntedDocumentSnapshot
  /** The exact stored identity/key the snapshot was loaded from. */
  readonly descriptor: DocIndexDescriptor
}

export async function loadAllDocumentSnapshots(): Promise<{
  snapshots: HauntedDocumentSnapshot[]
  /** Parallel to `snapshots`: each record's real stored descriptor (defect 1). */
  records: LoadedDocRecord[]
  indexDamaged: boolean
  partialErrors: SnapshotLoadError[]
}> {
  const indexResult = loadDocIndexResult()
  if (!indexResult.ok) return { snapshots: [], records: [], indexDamaged: true, partialErrors: [] }
  const snapshots: HauntedDocumentSnapshot[] = []
  const records: LoadedDocRecord[] = []
  const partialErrors: SnapshotLoadError[] = []
  for (const entry of indexResult.entries) {
    // Isolate each record: a single malformed/tampered entry must never throw
    // or abort the whole list — good records are still returned, bad ones are
    // reported (Central review). The loaders themselves don't throw, but the
    // re-derivation path is wrapped defensively regardless.
    try {
      const r =
        entry.kind === 'descriptor'
          ? await loadDocumentSnapshot(entry.descriptor)
          : await loadLegacyHashOnlyRecord(entry.hash)
      if (r.ok) {
        snapshots.push(r.snapshot)
        // The real stored descriptor: a structured index entry is its own
        // descriptor; a legacy bare-hash entry is a legacy-flagged descriptor
        // carrying the record's own provenance/fixtureLang.
        const descriptor: DocIndexDescriptor =
          entry.kind === 'descriptor'
            ? entry.descriptor
            : {
                provenance: r.snapshot.provenance,
                ...(r.snapshot.provenance === 'synthetic-demo' && r.snapshot.fixtureLang
                  ? { fixtureLang: r.snapshot.fixtureLang }
                  : {}),
                hash: entry.hash,
                legacy: true,
              }
        records.push({ snapshot: r.snapshot, descriptor })
      } else {
        const hash = entry.kind === 'descriptor' ? entry.descriptor.hash : entry.hash
        partialErrors.push({ hash, errorCode: r.errorCode, message: r.message })
      }
    } catch (e) {
      const hash = entry.kind === 'descriptor' ? entry.descriptor.hash : entry.hash
      partialErrors.push({
        hash,
        errorCode: 'PARSE_ERROR',
        message: `Registro no cargable: ${e instanceof Error ? e.message : String(e)}`,
      })
    }
  }
  return { snapshots, records, indexDamaged: false, partialErrors }
}

/**
 * Delete a schema-2 document snapshot by its full stored identity. Best-effort;
 * never touches schema-1. Only the matching record and its index entry are
 * removed — a same-hash record of a different provenance is preserved.
 *
 * Correction2 defect 1: a `legacy`-flagged descriptor removes the build013
 * hash-only record at its real key AND its bare-hash index entry, so deleting a
 * legacy card no longer no-ops. A non-legacy descriptor removes the
 * provenance-qualified record + its structured index descriptor as before.
 */
export function deleteDocumentSnapshot(descriptor: DocIndexDescriptor): void {
  try {
    localStorage.removeItem(docSnapshotKeyFor(descriptor))
    const indexResult = loadDocIndexResult()
    if (indexResult.ok) {
      const filtered = indexResult.entries.filter((e) => {
        if (descriptor.legacy) {
          // Remove the matching legacy bare-hash entry only.
          return !(e.kind === 'legacy-hash' && e.hash === descriptor.hash)
        }
        return !(e.kind === 'descriptor' && descriptorsEqualWithKey(e.descriptor, descriptor))
      })
      localStorage.setItem(DOC_INDEX_KEY, serializeDocIndex(filtered))
    }
  } catch {
    // Best-effort
  }
}

/**
 * Derive the full stored identity of a schema-2 snapshot (for reopen/delete by
 * the UI). The identity is exactly what distinguishes a same-hash import from a
 * synthetic demo, so the UI never collapses them to a bare hash again.
 *
 * NOTE (correction2 defect 1): this CANNOT know whether a snapshot came from a
 * legacy hash-only key, because a loaded snapshot carries no key provenance.
 * For legacy records the UI MUST use the descriptor returned by
 * loadAllDocumentSnapshots().records instead of reconstructing one here. This
 * helper remains for new-schema records / tests addressing by identity.
 */
export function docDescriptorOf(snapshot: HauntedDocumentSnapshot): DocIndexDescriptor {
  return {
    provenance: snapshot.provenance,
    ...(snapshot.provenance === 'synthetic-demo' && snapshot.fixtureLang
      ? { fixtureLang: snapshot.fixtureLang }
      : {}),
    hash: snapshot.source.hash,
  }
}
