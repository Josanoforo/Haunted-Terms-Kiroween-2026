/**
 * reading-history.ts — Wave C local version-preserving reading history (C1, option 3A).
 *
 * APPEND-ONLY local history of user-saved readings (a document + the user-chosen
 * subset of findings). Each save for a given source hash gets a NEW monotonic
 * version; earlier versions are NEVER overwritten or deleted. Stored under a
 * DISTINCT key namespace, so the existing schema-1/schema-2 snapshot stores are
 * untouched and remain compatible. No upload, no network, no external service.
 *
 * Boundaries: selection is a UI record; it never changes legal classification or
 * portrait eligibility. Source text/hash are stored immutably. Local only.
 */
import type {
  ReadingHistoryEntry,
  ReadingRuleIdentity,
  SelectedFindingRef,
  SourceDocument,
  Lc03DocumentProvenance,
} from '../types'

const STORAGE_PREFIX = 'haunted-terms'
const HISTORY_INDEX_KEY = `${STORAGE_PREFIX}:reading-history-index`
const APP_VERSION = '0.1.0-s1'

/** Version key: one entry per (provenance, fixtureLang, hash, version). */
function historyKey(provenance: Lc03DocumentProvenance, fixtureLang: string | undefined, hash: string, version: number): string {
  const langSeg = provenance === 'synthetic-demo' && fixtureLang ? `:${fixtureLang}` : ''
  return `${STORAGE_PREFIX}:reading:${provenance}${langSeg}:${hash}:v${version}`
}

interface IndexEntry {
  readonly provenance: Lc03DocumentProvenance
  readonly fixtureLang?: string
  readonly hash: string
  readonly version: number
  readonly savedAt: string
  readonly label: string
}

function readIndex(): IndexEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_INDEX_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as IndexEntry[]) : []
  } catch {
    return []
  }
}

/**
 * Structural validity of ONE index element (CENTRAL-ACCEPTANCE follow-up). A
 * damaged index array can contain null/non-object elements or entries whose
 * required descriptor fields (provenance, hash, version, savedAt) are missing or
 * the wrong type. These must be caught before the element is dereferenced to
 * build a descriptor / storage key. fixtureLang is optional and only valid for
 * synthetic-demo. savedAt is required as a non-empty string because it is the
 * sort key for listing.
 */
function isValidIndexEntry(e: unknown): e is IndexEntry {
  if (!e || typeof e !== 'object') return false
  const o = e as Record<string, unknown>
  if (o.provenance !== 'import' && o.provenance !== 'synthetic-demo' && o.provenance !== 'legacy-pending') return false
  if (typeof o.hash !== 'string' || o.hash === '') return false
  if (typeof o.version !== 'number' || !Number.isFinite(o.version)) return false
  if (typeof o.savedAt !== 'string' || o.savedAt === '') return false
  if (o.fixtureLang != null && typeof o.fixtureLang !== 'string') return false
  if (o.provenance !== 'synthetic-demo' && o.fixtureLang != null) return false
  return true
}

/** Best-effort descriptor for a malformed index element, for a visible error. */
function indexDescriptorOf(e: unknown): ReadingDescriptor {
  const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
  const provenance = (o.provenance === 'import' || o.provenance === 'synthetic-demo' || o.provenance === 'legacy-pending')
    ? o.provenance
    : 'import'
  return {
    provenance: provenance as Lc03DocumentProvenance,
    ...(typeof o.fixtureLang === 'string' ? { fixtureLang: o.fixtureLang } : {}),
    hash: typeof o.hash === 'string' ? o.hash : '',
    version: typeof o.version === 'number' ? o.version : 0,
  }
}

/** Safe label read from a possibly-malformed index element. */
function readLabel(e: unknown): string {
  const o = (e && typeof e === 'object' ? e : {}) as Record<string, unknown>
  return typeof o.label === 'string' ? o.label : ''
}

/** Highest existing version for a source hash (0 if none). Used to append the next. */
export function latestVersion(provenance: Lc03DocumentProvenance, fixtureLang: string | undefined, hash: string): number {
  const idx = readIndex()
  let max = 0
  for (const e of idx) {
    if (e.provenance === provenance && (e.fixtureLang ?? undefined) === (fixtureLang ?? undefined) && e.hash === hash) {
      if (e.version > max) max = e.version
    }
  }
  return max
}

export type SaveReadingResult =
  | { readonly ok: true; readonly entry: ReadingHistoryEntry }
  | { readonly ok: false; readonly errorCode: 'SERIALIZATION_ERROR' | 'QUOTA' | 'STORAGE_UNAVAILABLE'; readonly message: string }

/**
 * Append a new reading version. NEVER overwrites an earlier version: the version
 * number is latestVersion+1 and its key is unique. The index is updated last so a
 * failed record write leaves no dangling index entry.
 */
export function saveReading(
  source: SourceDocument,
  provenance: Lc03DocumentProvenance,
  fixtureLang: string | undefined,
  selectedFindings: readonly SelectedFindingRef[],
  label: string,
  ruleIdentity: ReadingRuleIdentity,
  llmFindings?: ReadingHistoryEntry['llmFindings'],
  comprehension?: { readonly intendedUse?: string; readonly notes?: string; readonly questions?: string; readonly threeThings?: readonly { readonly findingId: string; readonly restatement: string }[] },
): SaveReadingResult {
  const version = latestVersion(provenance, fixtureLang, source.hash) + 1
  // COMPREHENSION-WAVE: persist the optional intended-use context and the user's
  // personal notes/questions alongside the reading. These are annotation layered
  // on the separate model analysis; stored only when non-empty.
  const intendedUse = typeof comprehension?.intendedUse === 'string' ? comprehension.intendedUse.trim() : ''
  const notes = typeof comprehension?.notes === 'string' ? comprehension.notes : ''
  const questions = typeof comprehension?.questions === 'string' ? comprehension.questions : ''
  const threeThings = Array.isArray(comprehension?.threeThings)
    ? comprehension.threeThings.filter((t) => t && typeof t.findingId === 'string').map((t) => ({ findingId: t.findingId, restatement: typeof t.restatement === 'string' ? t.restatement : '' }))
    : []
  const entry: ReadingHistoryEntry = {
    schema: 'ht-reading-history/1',
    appVersion: APP_VERSION,
    sourceHash: source.hash,
    provenance,
    ...(provenance === 'synthetic-demo' && fixtureLang ? { fixtureLang: fixtureLang as 'es' | 'en' } : {}),
    version,
    savedAt: new Date().toISOString(),
    label,
    ruleIdentity,
    ...(llmFindings ? { llmFindings } : {}),
    ...(intendedUse ? { intendedUse } : {}),
    ...(notes ? { notes } : {}),
    ...(questions ? { questions } : {}),
    ...(threeThings.length ? { threeThings } : {}),
    selectedFindings,
    source,
  }
  let serialized: string
  try {
    serialized = JSON.stringify(entry)
  } catch {
    return { ok: false, errorCode: 'SERIALIZATION_ERROR', message: 'No se pudo serializar la lectura.' }
  }
  const key = historyKey(provenance, fixtureLang, source.hash, version)
  // Guard: never clobber an existing version key (append-only invariant).
  try {
    if (localStorage.getItem(key) !== null) {
      return { ok: false, errorCode: 'SERIALIZATION_ERROR', message: 'Version collision (append-only violated).' }
    }
  } catch {
    return { ok: false, errorCode: 'STORAGE_UNAVAILABLE', message: 'Almacenamiento local no disponible.' }
  }

  // Write the record first.
  try {
    localStorage.setItem(key, serialized)
  } catch (e) {
    return { ok: false, errorCode: quotaCode(e), message: 'No se pudo escribir la lectura.' }
  }

  // Then update the index. ANY failure here (not just quota) must roll back the
  // orphan record so a later save can reuse this version number without a
  // collision, and the index/store stay consistent. Retry is permitted after
  // storage recovers because no partial state is left behind.
  try {
    const idx = readIndex()
    idx.push({ provenance, ...(fixtureLang ? { fixtureLang } : {}), hash: source.hash, version, savedAt: entry.savedAt, label })
    localStorage.setItem(HISTORY_INDEX_KEY, JSON.stringify(idx))
  } catch (e) {
    try { localStorage.removeItem(key) } catch { /* best-effort rollback */ }
    return { ok: false, errorCode: quotaCode(e), message: 'No se pudo actualizar el índice de lecturas.' }
  }
  return { ok: true, entry }
}

/**
 * Defect 10 (prototype-closure): derive the set of finding ids to pre-select on
 * reopen of a MODEL analysis, restoring the EXACT subset the user saved.
 *
 * Model findings can share a paragraph, so a `${source}:${paragraphIndex}`
 * anchor is NOT a unique key for them — each saved ref carries its stable
 * `findingId`. This maps each saved ref to an id (preferring the recorded
 * `findingId`, falling back to the legacy `${source}:${paragraphIndex}` form for
 * pre-findingId records), keeps only ids that still exist in the restored
 * analysis (a finding that no longer exists is honestly not pre-selected), and
 * — only when the record actually carried a selection — returns that subset.
 *
 * A record saved before selection existed (no refs) restores the FULL set,
 * preserving prior reopen behavior rather than silently clearing the selection.
 */
export function restoreModelSelection(
  selectedFindings: readonly SelectedFindingRef[],
  presentFindingIds: readonly string[],
): string[] {
  const present = new Set(presentFindingIds)
  if (selectedFindings.length === 0) return [...present]
  return selectedFindings
    .map((ref) => ref.findingId ?? `${ref.source}:${ref.paragraphIndex}`)
    .filter((id) => present.has(id))
}

/** Classify a thrown storage error as QUOTA vs generic unavailability. */
function quotaCode(e: unknown): 'QUOTA' | 'STORAGE_UNAVAILABLE' {
  const name = (e as { name?: string })?.name ?? ''
  return /quota/i.test(name) || /QuotaExceeded/i.test(String(e)) ? 'QUOTA' : 'STORAGE_UNAVAILABLE'
}

/** All saved reading versions for a source hash, oldest-first (versions preserved). */
export function loadReadingVersions(provenance: Lc03DocumentProvenance, fixtureLang: string | undefined, hash: string): readonly ReadingHistoryEntry[] {
  const idx = readIndex()
    .filter((e) => e.provenance === provenance && (e.fixtureLang ?? undefined) === (fixtureLang ?? undefined) && e.hash === hash)
    .sort((a, b) => a.version - b.version)
  const out: ReadingHistoryEntry[] = []
  for (const e of idx) {
    try {
      const raw = localStorage.getItem(historyKey(e.provenance, e.fixtureLang, e.hash, e.version))
      if (raw) {
        const parsed = JSON.parse(raw) as ReadingHistoryEntry
        if (parsed && parsed.schema === 'ht-reading-history/1') out.push(parsed)
      }
    } catch { /* skip a corrupt version, keep the rest */ }
  }
  return out
}

/** Count of all reading history entries across every document (for the UI badge). */
export function readingHistoryCount(): number {
  return readIndex().length
}

/**
 * D10: compact summaries of every saved reading, for the "text changed since you
 * saved it" check. Returns {label, hash} per index entry. Local only.
 */
export function listSavedSummaries(): readonly { readonly label: string; readonly hash: string }[] {
  return readIndex().map((e) => ({ label: readLabel(e), hash: typeof e.hash === 'string' ? e.hash : '' }))
}

// ── C1 completion: live history listing + per-entry validated reopen ─────────

/** Stable descriptor identifying one saved reading version. */
export interface ReadingDescriptor {
  readonly provenance: Lc03DocumentProvenance
  readonly fixtureLang?: string
  readonly hash: string
  readonly version: number
}

/** A corrupt/unreadable history entry, surfaced (never silently dropped). */
export interface ReadingLoadError {
  readonly descriptor: ReadingDescriptor
  readonly errorCode: 'PARSE_ERROR' | 'SHAPE_ERROR' | 'HASH_MISMATCH' | 'NOT_FOUND' | 'PROVENANCE_MISMATCH'
  readonly label: string
}

/**
 * Validate a parsed history entry's shape + FULL identity binding (CENTRAL
 * 2134Z gap 2). The stored source text must hash to the recorded sourceHash
 * (append-only integrity); schema/version/selection shapes must be well-formed;
 * the entry's provenance, version and fixtureLang MUST match the descriptor it
 * was indexed under (no cross-record aliasing); and for a synthetic-demo record
 * the stored source bytes MUST equal the actual fixed fixture (so arbitrary
 * stored source can never be paired with the synthetic classification path).
 * Returns an error code or null when valid. Does NOT re-derive classification —
 * recorded rule identity is preserved for the caller to compare/flag.
 */
async function validateReadingEntry(raw: unknown, desc: ReadingDescriptor): Promise<ReadingLoadError['errorCode'] | null> {
  if (!raw || typeof raw !== 'object') return 'SHAPE_ERROR'
  const e = raw as Partial<ReadingHistoryEntry>
  if (e.schema !== 'ht-reading-history/1') return 'SHAPE_ERROR'
  if (typeof e.sourceHash !== 'string' || typeof e.version !== 'number') return 'SHAPE_ERROR'
  if (e.provenance !== 'import' && e.provenance !== 'synthetic-demo' && e.provenance !== 'legacy-pending') return 'SHAPE_ERROR'
  if (!e.source || typeof e.source.text !== 'string' || typeof e.source.hash !== 'string') return 'SHAPE_ERROR'
  if (!Array.isArray(e.selectedFindings)) return 'SHAPE_ERROR'
  for (const ref of e.selectedFindings) {
    if (!ref || typeof (ref as { paragraphIndex?: unknown }).paragraphIndex !== 'number') return 'SHAPE_ERROR'
  }
  // Identity binding: the stored literal must still hash to the recorded hash,
  // and the descriptor hash must match (no cross-record aliasing).
  if (e.source.hash !== e.sourceHash || e.sourceHash !== desc.hash) return 'HASH_MISMATCH'
  // Bind provenance / version / fixtureLang to the descriptor it is indexed under.
  if (e.provenance !== desc.provenance) return 'PROVENANCE_MISMATCH'
  if (e.version !== desc.version) return 'PROVENANCE_MISMATCH'
  if ((e.fixtureLang ?? undefined) !== (desc.fixtureLang ?? undefined)) return 'PROVENANCE_MISMATCH'
  // fixtureLang is meaningful ONLY for synthetic-demo; an import/legacy record
  // carrying one is inconsistent.
  if (e.provenance !== 'synthetic-demo' && e.fixtureLang != null) return 'PROVENANCE_MISMATCH'
  try {
    const { sha256Hex } = await import('./hash')
    const recomputed = await sha256Hex(e.source.text)
    if (recomputed !== e.sourceHash) return 'HASH_MISMATCH'
    // Synthetic-demo binding: the stored source MUST be the actual fixed fixture
    // for its fixtureLang. This prevents pairing arbitrary stored source with the
    // synthetic-demo classification path on reopen (CENTRAL 2134Z gap 2).
    if (e.provenance === 'synthetic-demo') {
      if (e.fixtureLang !== 'es' && e.fixtureLang !== 'en') return 'PROVENANCE_MISMATCH'
      const { buildLc03SyntheticDemoDocument } = await import('./classification')
      const fixture = await buildLc03SyntheticDemoDocument(e.fixtureLang)
      if (fixture.source.text !== e.source.text || fixture.source.hash !== e.sourceHash) return 'PROVENANCE_MISMATCH'
    }
  } catch {
    return 'HASH_MISMATCH'
  }
  return null
}

export interface LoadedReading {
  readonly descriptor: ReadingDescriptor
  readonly entry: ReadingHistoryEntry
}

export interface AllReadingsResult {
  readonly readings: readonly LoadedReading[]
  /** True when the index itself is unreadable (reported, never silently empty). */
  readonly indexDamaged: boolean
  /** Individual corrupt entries — surfaced, with valid entries still returned. */
  readonly partialErrors: readonly ReadingLoadError[]
}

/**
 * List ALL saved readings across every document, newest-first. Each entry is
 * validated; a corrupt/tampered entry becomes a partialError (visible) while all
 * valid entries are still returned. A damaged index is reported, not treated as
 * an empty history.
 */
export async function loadAllReadings(): Promise<AllReadingsResult> {
  let idx: IndexEntry[]
  let indexDamaged = false
  try {
    const rawIdx = localStorage.getItem(HISTORY_INDEX_KEY)
    if (rawIdx === null) return { readings: [], indexDamaged: false, partialErrors: [] }
    const parsed = JSON.parse(rawIdx)
    if (!Array.isArray(parsed)) { indexDamaged = true; idx = [] }
    else idx = parsed as IndexEntry[]
  } catch {
    return { readings: [], indexDamaged: true, partialErrors: [] }
  }

  const scored: Array<{ descriptor: ReadingDescriptor; entry: ReadingHistoryEntry; seq: number }> = []
  const partialErrors: ReadingLoadError[] = []
  for (let i = 0; i < idx.length; i++) {
    const e = idx[i]
    // Resilience (CENTRAL-ACCEPTANCE follow-up): a damaged index array can hold
    // null/non-object elements or entries missing the required descriptor shape.
    // Guard BEFORE dereferencing so one malformed element cannot throw away the
    // whole history. A bad element is surfaced as a visible partialError with a
    // best-effort descriptor rather than crashing the load.
    if (!isValidIndexEntry(e)) {
      partialErrors.push({
        descriptor: indexDescriptorOf(e),
        errorCode: 'SHAPE_ERROR',
        label: readLabel(e),
      })
      continue
    }
    const desc: ReadingDescriptor = { provenance: e.provenance, ...(e.fixtureLang ? { fixtureLang: e.fixtureLang } : {}), hash: e.hash, version: e.version }
    const key = historyKey(e.provenance, e.fixtureLang, e.hash, e.version)
    let raw: string | null
    try { raw = localStorage.getItem(key) } catch { raw = null }
    if (raw === null) { partialErrors.push({ descriptor: desc, errorCode: 'NOT_FOUND', label: e.label ?? '' }); continue }
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { partialErrors.push({ descriptor: desc, errorCode: 'PARSE_ERROR', label: e.label ?? '' }); continue }
    const err = await validateReadingEntry(parsed, desc)
    if (err) { partialErrors.push({ descriptor: desc, errorCode: err, label: e.label ?? '' }); continue }
    // savedAt is the sort key below; require a non-empty string on the parsed
    // record before trusting it for ordering (an entry with a missing / non-string
    // savedAt is corrupt and surfaced rather than sorted against undefined).
    const entry = parsed as ReadingHistoryEntry
    if (typeof entry.savedAt !== 'string' || entry.savedAt === '') {
      partialErrors.push({ descriptor: desc, errorCode: 'SHAPE_ERROR', label: e.label ?? '' })
      continue
    }
    scored.push({ descriptor: desc, entry, seq: i })
  }
  // newest-first by savedAt; ties broken by index insertion order (later = newer),
  // so two records saved in the same millisecond still order deterministically.
  scored.sort((a, b) => b.entry.savedAt.localeCompare(a.entry.savedAt) || (b.seq - a.seq))
  const readings: LoadedReading[] = scored.map(({ descriptor, entry }) => ({ descriptor, entry }))
  return { readings, indexDamaged, partialErrors }
}

export type LoadReadingResult =
  | { readonly ok: true; readonly entry: ReadingHistoryEntry }
  | { readonly ok: false; readonly errorCode: ReadingLoadError['errorCode']; readonly message: string }

/** Load + validate ONE saved reading by its descriptor (for reopen). */
export async function loadReading(desc: ReadingDescriptor): Promise<LoadReadingResult> {
  let raw: string | null
  try { raw = localStorage.getItem(historyKey(desc.provenance, desc.fixtureLang, desc.hash, desc.version)) } catch { raw = null }
  if (raw === null) return { ok: false, errorCode: 'NOT_FOUND', message: 'Lectura no encontrada.' }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return { ok: false, errorCode: 'PARSE_ERROR', message: 'Registro de lectura corrupto.' } }
  const err = await validateReadingEntry(parsed, desc)
  if (err) return { ok: false, errorCode: err, message: 'Registro de lectura inválido.' }
  return { ok: true, entry: parsed as ReadingHistoryEntry }
}

/**
 * B9 (UX S5): delete ONE saved reading version. Removes its stored record and
 * its index entry; other versions/readings are untouched. Returns true if an
 * index entry was removed. Best-effort on the record key (a missing record
 * still clears the index entry so the list is consistent).
 */
export function deleteReading(descriptor: ReadingDescriptor): boolean {
  const { provenance, fixtureLang, hash, version } = descriptor
  const key = historyKey(provenance, fixtureLang, hash, version)
  try { localStorage.removeItem(key) } catch { /* best effort */ }
  try {
    const idx = readIndex()
    const next = idx.filter(
      (e) => !(e.provenance === provenance && (e.fixtureLang ?? undefined) === (fixtureLang ?? undefined) && e.hash === hash && e.version === version),
    )
    localStorage.setItem(HISTORY_INDEX_KEY, JSON.stringify(next))
    return next.length !== idx.length
  } catch {
    return false
  }
}

/**
 * B9 (UX S5): erase EVERYTHING this app saved in this browser — every
 * `haunted-terms:` key (reading history + its index, schema-1/2 document
 * snapshots and their indexes). The locale preference key
 * (`haunted-terms:locale`) is optionally preserved so the chosen language
 * survives the wipe; pass keepLocale=false to clear it too (true first-use).
 * The bundled stimuli (reconstruction / replay fixtures) are NOT stored, so they
 * remain loadable after an erase. Returns the number of keys removed.
 */
export function eraseAllLocal(keepLocale = true): number {
  const LOCALE_KEY = `${STORAGE_PREFIX}:locale`
  let removed = 0
  try {
    const keys: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i)
      if (k && k.startsWith(`${STORAGE_PREFIX}:`)) {
        if (keepLocale && k === LOCALE_KEY) continue
        keys.push(k)
      }
    }
    for (const k of keys) { try { localStorage.removeItem(k); removed++ } catch { /* best effort */ } }
  } catch { /* best effort */ }
  return removed
}
