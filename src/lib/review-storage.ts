/**
 * review-storage.ts — K15 S9d: explicit local retention of a complete multi-document review.
 *
 * A snapshot is the validated /review-jobs envelope exactly as this browser holds it at the moment the
 * user presses "Save": dossier documents (id, title, version, hash, length, provenance, exact text), the
 * context (absent / null / known are kept apart), the whole job (tasks, task result / partialResult, task
 * errors, conditions, stopping reasons, procedure identity), change impact, and the lifecycle state AS
 * OBSERVED at that moment. It is stored under its OWN schema and keys, beside (never inside) the legacy
 * reading / document / schema-1 records, which are not touched here.
 *
 * Keys:
 *   haunted-terms:review-snapshots/index/1            { schema: 'ht-review-snapshot-index/1', ids: [...] }
 *   haunted-terms:review-snapshot/1:<id>              one ReviewSnapshotRecord (schema 'ht-review-snapshot/1')
 * <id> = "rs_" + first 32 hex chars of SHA-256(stableStringify(envelope)). Two observations with different
 * content get different ids and therefore never overwrite each other; saving the identical observation
 * again is reported as a duplicate and keeps the original saved time.
 *
 * Integrity:
 *   - checksum = SHA-256(stableStringify(record without checksum)).
 *   - Before a record is reopened: schema, checksum, structural envelope check (parseEnvelope), id derived
 *     from the envelope, SHA-256 + length of every document text, version, dossier identity (the S1
 *     formula, through verifyEnvelope), job / input / dossier identities, observed-lifecycle consistency
 *     with the envelope, and the context kind. Any failure is an explicit "unavailable" code. Nothing is
 *     recomputed into a fresh "verified" value: the retained record is either accepted as retained or
 *     refused.
 *   - Citations (spans) are NOT part of the integrity gate: an invalid model citation already present in a
 *     retained partial result stays "unlocated" when the evidence is rendered (review-evidence.checkSpan)
 *     and never makes the rest of the useful output corrupt.
 *
 * Failure behaviour: a missing / disabled / full storage, a failed write or a failed read-back never claims
 * success and never erases previously valid records. The entry is written first, then the index; a failure
 * restores what was there before. A damaged or partially unreadable index is reported (with whatever can
 * still be read), never presented as an empty archive.
 *
 * Pure browser module: Web Crypto through ./hash and the Storage interface only. No network, no clock
 * except the optional `now` argument of save.
 */

import { sha256Hex } from './hash'
import { parseEnvelope, stableStringify, verifyEnvelope } from './review-client'
import type { OriginalState } from './review-original'
import { deleteRetainedOriginals, eraseAllRetainedOriginals, retainOriginals, type OriginalRetention } from './review-original-storage'
import { REVIEW_TASK_STATES, type ExpectedDocument, type ReviewEnvelope, type ReviewTaskState } from './review-types'

export const REVIEW_SNAPSHOT_SCHEMA = 'ht-review-snapshot/1'
export const REVIEW_SNAPSHOT_INDEX_SCHEMA = 'ht-review-snapshot-index/1'
export const REVIEW_SNAPSHOT_INDEX_KEY = 'haunted-terms:review-snapshots/index/1'
export const REVIEW_SNAPSHOT_KEY_PREFIX = 'haunted-terms:review-snapshot/1:'

const ID_RE = /^rs_[0-9a-f]{32}$/
const SHA256_RE = /^[0-9a-f]{64}$/
const JOB_ID_RE = /^rj_[0-9a-f]{32}$/

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

// ─── Types ───────────────────────────────────────────────────────────────────

export type ContextKind = 'absent' | 'null' | 'known'

/** absent = the user stated nothing; null = recorded as explicitly null (unknown); known = an object. */
export function contextKind(input: ReviewEnvelope['input']): ContextKind {
  const c = (input as { context?: unknown }).context
  if (c === undefined) return 'absent'
  if (c === null) return 'null'
  return 'known'
}

export interface ObservedLifecycle {
  readonly jobState: ReviewTaskState
  readonly jobRevision: number
  readonly cancelRequested: boolean
  readonly scheduler: boolean
  readonly action: 'run' | 'resume' | null
  readonly runningTaskIds: readonly string[]
}

export interface RetainedSource {
  readonly id: string
  readonly title: string
  readonly version: string
  readonly hash: string
  readonly length: number
}

export interface ReviewSnapshotRecord {
  readonly schema: typeof REVIEW_SNAPSHOT_SCHEMA
  readonly id: string
  /** ISO time of the explicit save. The state below was observed at this moment. */
  readonly savedAt: string
  readonly observed: ObservedLifecycle
  readonly jobId: string
  readonly inputIdentity: string
  readonly dossierIdentity: string
  readonly procedureVersion: string
  readonly strategy: string
  readonly sources: readonly RetainedSource[]
  readonly context: { readonly kind: ContextKind }
  /** The complete validated envelope, exactly as held (untrusted JSON inside). */
  readonly envelope: ReviewEnvelope
  readonly checksum: string
}

export type LoadFailure = 'unavailable' | 'missing' | 'unreadable' | 'schema' | 'checksum' | 'envelope' | 'identity'
export type LoadResult = { ok: true; record: ReviewSnapshotRecord } | { ok: false; code: LoadFailure }

export type SaveFailure =
  | 'unavailable'
  | 'invalid'
  | 'index-damaged'
  | 'existing-damaged'
  | 'quota'
  | 'write-failed'
  | 'verify-failed'
export type SaveResult =
  | {
      ok: true
      id: string
      savedAt: string
      duplicate: boolean
      /**
       * SM5c: what happened to the ORIGINAL PDF bytes of this review's sources. Present only when the review
       * record holds original bytes for at least one source. The snapshot above is saved (or not) on its own:
       * a bytes failure never makes the saved text and semantic records unusable, and never counts as saved.
       */
      originals?: OriginalRetention
    }
  | { ok: false; error: SaveFailure }

export interface ReviewSnapshotSummary {
  readonly id: string
  readonly savedAt: string
  readonly jobId: string
  readonly titles: readonly string[]
  readonly documentCount: number
  readonly observedState: ReviewTaskState
  readonly revision: number
}

export type ListingError = { id: string; code: LoadFailure | 'not-indexed' }

export interface ReviewListing {
  /** index-damaged: the index could not be read; entries/errors come from scanning the stored keys. */
  readonly status: 'ok' | 'unavailable' | 'index-damaged'
  readonly entries: readonly ReviewSnapshotSummary[]
  readonly errors: readonly ListingError[]
}

// ─── Build ───────────────────────────────────────────────────────────────────

async function idFor(env: ReviewEnvelope): Promise<string> {
  return `rs_${(await sha256Hex(stableStringify(env))).slice(0, 32)}`
}

function observedOf(env: ReviewEnvelope): ObservedLifecycle {
  return {
    jobState: env.job.state,
    jobRevision: env.job.revision,
    cancelRequested: env.job.cancelRequested,
    scheduler: env.active.scheduler,
    action: env.active.action,
    runningTaskIds: [...env.active.runningTaskIds],
  }
}

function expectedDocs(env: ReviewEnvelope): ExpectedDocument[] {
  return env.input.dossier.documents.map((d) => ({
    id: d.id,
    title: d.title,
    hash: d.hash,
    length: d.length,
    retainedVersion: d.version,
  }))
}

/** Pure given the arguments. `env` is deep-copied through JSON so the record never aliases live state. */
export async function buildReviewSnapshot(env: ReviewEnvelope, savedAt: string): Promise<ReviewSnapshotRecord> {
  const copy = JSON.parse(JSON.stringify(env)) as ReviewEnvelope
  const id = await idFor(copy)
  const body = {
    schema: REVIEW_SNAPSHOT_SCHEMA,
    id,
    savedAt,
    observed: observedOf(copy),
    jobId: copy.job.id,
    inputIdentity: copy.input.identity,
    dossierIdentity: copy.input.dossier.identity,
    procedureVersion: copy.job.procedureVersion,
    strategy: copy.job.strategy,
    sources: copy.input.dossier.documents.map((d) => ({ id: d.id, title: d.title, version: d.version, hash: d.hash, length: d.length })),
    context: { kind: contextKind(copy.input) },
    envelope: copy,
  } as const
  const checksum = await sha256Hex(stableStringify(body))
  return { ...body, checksum } as unknown as ReviewSnapshotRecord
}

// ─── Index ───────────────────────────────────────────────────────────────────

type IndexRead =
  | { status: 'ok'; ids: string[]; raw: string | null }
  | { status: 'damaged' }
  | { status: 'unavailable' }

function readIndex(storage: Storage): IndexRead {
  let raw: string | null
  try {
    raw = storage.getItem(REVIEW_SNAPSHOT_INDEX_KEY)
  } catch {
    return { status: 'unavailable' }
  }
  if (raw === null) return { status: 'ok', ids: [], raw: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { status: 'damaged' }
  }
  if (!isObj(parsed) || parsed.schema !== REVIEW_SNAPSHOT_INDEX_SCHEMA || !Array.isArray(parsed.ids)) return { status: 'damaged' }
  const ids: string[] = []
  for (const id of parsed.ids) {
    if (!isStr(id) || !ID_RE.test(id) || ids.includes(id)) return { status: 'damaged' }
    ids.push(id)
  }
  return { status: 'ok', ids, raw }
}

function isQuota(e: unknown): boolean {
  if (!isObj(e) && !(e instanceof Error)) return false
  const x = e as { name?: unknown; code?: unknown }
  return x.name === 'QuotaExceededError' || x.name === 'NS_ERROR_DOM_QUOTA_REACHED' || x.code === 22 || x.code === 1014
}

function writeItem(storage: Storage, key: string, value: string): 'ok' | 'quota' | 'failed' {
  try {
    storage.setItem(key, value)
    return 'ok'
  } catch (e) {
    return isQuota(e) ? 'quota' : 'failed'
  }
}

/** Best effort: put a key back the way it was. Never throws. */
function restoreItem(storage: Storage, key: string, previous: string | null): void {
  try {
    if (previous === null) storage.removeItem(key)
    else storage.setItem(key, previous)
  } catch {
    /* nothing more can be done; the caller already reports the failure */
  }
}

function scanKeys(storage: Storage): { ids: string[]; bad: string[] } | null {
  try {
    const ids: string[] = []
    const bad: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(REVIEW_SNAPSHOT_KEY_PREFIX)) {
        const rest = k.slice(REVIEW_SNAPSHOT_KEY_PREFIX.length)
        if (ID_RE.test(rest)) ids.push(rest)
        else bad.push(rest.slice(0, 64))
      }
    }
    return { ids, bad }
  } catch {
    return null
  }
}

// ─── Load / validate ─────────────────────────────────────────────────────────

function shapeOf(v: unknown, id: string): ReviewSnapshotRecord | null {
  if (!isObj(v) || v.schema !== REVIEW_SNAPSHOT_SCHEMA || v.id !== id) return null
  if (!isStr(v.savedAt) || Number.isNaN(Date.parse(v.savedAt))) return null
  if (!isStr(v.jobId) || !JOB_ID_RE.test(v.jobId)) return null
  if (!isStr(v.inputIdentity) || !SHA256_RE.test(v.inputIdentity)) return null
  if (!isStr(v.dossierIdentity) || !SHA256_RE.test(v.dossierIdentity)) return null
  if (!isStr(v.procedureVersion) || !isStr(v.strategy)) return null
  if (!isStr(v.checksum) || !SHA256_RE.test(v.checksum)) return null
  const o = v.observed
  if (
    !isObj(o) ||
    !isStr(o.jobState) ||
    !(REVIEW_TASK_STATES as readonly string[]).includes(o.jobState) ||
    !isInt(o.jobRevision) ||
    typeof o.cancelRequested !== 'boolean' ||
    typeof o.scheduler !== 'boolean' ||
    (o.action !== null && o.action !== 'run' && o.action !== 'resume') ||
    !Array.isArray(o.runningTaskIds) ||
    !o.runningTaskIds.every(isStr)
  ) {
    return null
  }
  if (!Array.isArray(v.sources) || v.sources.length === 0) return null
  for (const s of v.sources) {
    if (!isObj(s) || !isStr(s.id) || !isStr(s.title) || !isStr(s.version) || !isStr(s.hash) || !SHA256_RE.test(s.hash) || !isInt(s.length)) return null
  }
  if (!isObj(v.context) || (v.context.kind !== 'absent' && v.context.kind !== 'null' && v.context.kind !== 'known')) return null
  if (!isObj(v.envelope)) return null
  return v as unknown as ReviewSnapshotRecord
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

/**
 * Reads one retained snapshot and checks everything listed in the module header. Returns the record only
 * when every check agrees; otherwise an explicit failure code. Never "repairs" anything.
 */
export async function loadReviewSnapshot(id: string, storage: Storage | null = defaultStorage()): Promise<LoadResult> {
  if (!storage) return { ok: false, code: 'unavailable' }
  if (!ID_RE.test(id)) return { ok: false, code: 'schema' }
  let raw: string | null
  try {
    raw = storage.getItem(REVIEW_SNAPSHOT_KEY_PREFIX + id)
  } catch {
    return { ok: false, code: 'unavailable' }
  }
  if (raw === null) return { ok: false, code: 'missing' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, code: 'unreadable' }
  }
  const shaped = shapeOf(parsed, id)
  if (shaped === null) return { ok: false, code: 'schema' }

  const { checksum, ...rest } = shaped
  if ((await sha256Hex(stableStringify(rest))) !== checksum) return { ok: false, code: 'checksum' }

  const env = parseEnvelope(shaped.envelope)
  if (env === null) return { ok: false, code: 'envelope' }

  if ((await idFor(env)) !== shaped.id) return { ok: false, code: 'identity' }
  if (env.job.id !== shaped.jobId || env.input.identity !== shaped.inputIdentity || env.input.dossier.identity !== shaped.dossierIdentity) {
    return { ok: false, code: 'identity' }
  }
  if (env.job.procedureVersion !== shaped.procedureVersion || env.job.strategy !== shaped.strategy) return { ok: false, code: 'identity' }
  if (contextKind(env.input) !== shaped.context.kind) return { ok: false, code: 'identity' }

  const docs = env.input.dossier.documents
  if (docs.length !== shaped.sources.length) return { ok: false, code: 'identity' }
  for (let i = 0; i < docs.length; i += 1) {
    const d = docs[i]
    const s = shaped.sources[i]
    if (d.id !== s.id || d.title !== s.title || d.version !== s.version || d.hash !== s.hash || d.length !== s.length) {
      return { ok: false, code: 'identity' }
    }
  }
  const o = shaped.observed
  if (
    o.jobState !== env.job.state ||
    o.jobRevision !== env.job.revision ||
    o.cancelRequested !== env.job.cancelRequested ||
    o.scheduler !== env.active.scheduler ||
    o.action !== env.active.action ||
    !sameList(o.runningTaskIds, env.active.runningTaskIds)
  ) {
    return { ok: false, code: 'identity' }
  }
  // Browser-side SHA-256 / length of every retained text and the dossier identity (S1 formula).
  const problem = await verifyEnvelope(env, {
    jobId: shaped.jobId,
    inputIdentity: shaped.inputIdentity,
    dossierIdentity: shaped.dossierIdentity,
    documents: expectedDocs(env),
    checkContext: false,
  })
  if (problem !== null) return { ok: false, code: 'identity' }

  return { ok: true, record: { ...shaped, envelope: env } }
}

function summaryOf(r: ReviewSnapshotRecord): ReviewSnapshotSummary {
  return {
    id: r.id,
    savedAt: r.savedAt,
    jobId: r.jobId,
    titles: r.sources.map((s) => s.title),
    documentCount: r.sources.length,
    observedState: r.observed.jobState,
    revision: r.observed.jobRevision,
  }
}

/**
 * Lists what is retained. Every entry is validated (not trusted from the index). Entries that cannot be
 * validated, are indexed but missing, or exist without an index record are returned as `errors` so the
 * archive never looks empty or complete when it is not. A damaged index is reported and the stored keys
 * are scanned so whatever is still readable stays reachable.
 */
export async function listReviewSnapshots(storage: Storage | null = defaultStorage()): Promise<ReviewListing> {
  if (!storage) return { status: 'unavailable', entries: [], errors: [] }
  const idx = readIndex(storage)
  if (idx.status === 'unavailable') return { status: 'unavailable', entries: [], errors: [] }
  const scanned = scanKeys(storage)
  if (scanned === null) return { status: 'unavailable', entries: [], errors: [] }
  const indexed = idx.status === 'ok' ? idx.ids : []
  const all = [...indexed]
  for (const id of scanned.ids) if (!all.includes(id)) all.push(id)

  const entries: ReviewSnapshotSummary[] = []
  const errors: ListingError[] = []
  for (const id of all) {
    const r = await loadReviewSnapshot(id, storage)
    if (!r.ok) errors.push({ id, code: r.code })
    else if (idx.status === 'ok' && !indexed.includes(id)) errors.push({ id, code: 'not-indexed' })
    else entries.push(summaryOf(r.record))
  }
  for (const bad of scanned.bad) errors.push({ id: bad, code: 'schema' })
  entries.sort((a, b) => (a.savedAt < b.savedAt ? 1 : a.savedAt > b.savedAt ? -1 : 0))
  return { status: idx.status === 'damaged' ? 'index-damaged' : 'ok', entries, errors }
}

// ─── Save ────────────────────────────────────────────────────────────────────

/**
 * Explicit save of the envelope as observed now. Success is returned only after the entry and the index
 * were written AND the entry was read back and passed full validation. On any failure the previous state of
 * both keys is restored and no success is claimed. A damaged index blocks saving (nothing is overwritten
 * blindly); a distinct observation never replaces another one.
 */
export async function saveReviewSnapshot(
  env: ReviewEnvelope,
  storage: Storage | null = defaultStorage(),
  now: Date = new Date(),
  /** SM5c: the verified original bytes the app holds for the sources of `env` (by source id). Optional. */
  originals?: Readonly<Record<string, OriginalState>>,
  /** Optional: false once the caller was cancelled (e.g. erase-all). Then nothing more is written or restored. */
  isCurrent: () => boolean = () => true,
): Promise<SaveResult> {
  if (!storage) return { ok: false, error: 'unavailable' }
  if (parseEnvelope(env) === null) return { ok: false, error: 'invalid' }
  const copy = JSON.parse(JSON.stringify(env)) as ReviewEnvelope
  const selfCheck = await verifyEnvelope(copy, { jobId: copy.job.id, documents: expectedDocs(copy), checkContext: false })
  if (selfCheck !== null) return { ok: false, error: 'invalid' }

  const idx = readIndex(storage)
  if (idx.status === 'unavailable') return { ok: false, error: 'unavailable' }
  if (idx.status === 'damaged') return { ok: false, error: 'index-damaged' }

  const id = await idFor(copy)
  if (!isCurrent()) return { ok: false, error: 'write-failed' }
  /** The original bytes are kept (or reported not kept) AFTER the snapshot itself is safely stored. */
  const withOriginals = async (base: { ok: true; id: string; savedAt: string; duplicate: boolean }): Promise<SaveResult> => {
    if (!isCurrent()) return { ok: false, error: 'write-failed' }
    const retention = await retainOriginals(storage, id, copy, originals ?? {}, isCurrent)
    if (!isCurrent()) return { ok: false, error: 'write-failed' }
    return retention.expected.length > 0 ? { ...base, originals: retention } : base
  }
  if (idx.ids.includes(id)) {
    const existing = await loadReviewSnapshot(id, storage)
    if (!isCurrent()) return { ok: false, error: 'write-failed' }
    return existing.ok
      ? await withOriginals({ ok: true, id, savedAt: existing.record.savedAt, duplicate: true })
      : { ok: false, error: 'existing-damaged' }
  }

  const record = await buildReviewSnapshot(copy, now.toISOString())
  if (!isCurrent()) return { ok: false, error: 'write-failed' }
  const key = REVIEW_SNAPSHOT_KEY_PREFIX + id
  let previousEntry: string | null
  try {
    previousEntry = storage.getItem(key)
  } catch {
    return { ok: false, error: 'unavailable' }
  }

  const wrote = writeItem(storage, key, JSON.stringify(record))
  if (wrote !== 'ok') {
    restoreItem(storage, key, previousEntry)
    return { ok: false, error: wrote === 'quota' ? 'quota' : 'write-failed' }
  }
  const indexed = writeItem(storage, REVIEW_SNAPSHOT_INDEX_KEY, JSON.stringify({ schema: REVIEW_SNAPSHOT_INDEX_SCHEMA, ids: [...idx.ids, id] }))
  if (indexed !== 'ok') {
    restoreItem(storage, key, previousEntry)
    return { ok: false, error: indexed === 'quota' ? 'quota' : 'write-failed' }
  }

  const check = await loadReviewSnapshot(id, storage)
  // Cancelled while verifying: erase-all already removed both keys; restoring would bring old data back.
  if (!isCurrent()) return { ok: false, error: 'write-failed' }
  const after = readIndex(storage)
  if (!check.ok || after.status !== 'ok' || !after.ids.includes(id)) {
    restoreItem(storage, REVIEW_SNAPSHOT_INDEX_KEY, idx.raw)
    restoreItem(storage, key, previousEntry)
    return { ok: false, error: 'verify-failed' }
  }
  return await withOriginals({ ok: true, id, savedAt: record.savedAt, duplicate: false })
}

// ─── Delete / erase ──────────────────────────────────────────────────────────

/** Removes one retained entry (also a damaged or un-indexed one). The index is updated first. */
export function deleteReviewSnapshot(id: string, storage: Storage | null = defaultStorage()): { ok: true } | { ok: false; error: 'unavailable' | 'write-failed' } {
  if (!storage) return { ok: false, error: 'unavailable' }
  const idx = readIndex(storage)
  if (idx.status === 'unavailable') return { ok: false, error: 'unavailable' }
  try {
    if (idx.status === 'ok' && idx.ids.includes(id)) {
      const ids = idx.ids.filter((x) => x !== id)
      storage.setItem(REVIEW_SNAPSHOT_INDEX_KEY, JSON.stringify({ schema: REVIEW_SNAPSHOT_INDEX_SCHEMA, ids }))
    }
    storage.removeItem(REVIEW_SNAPSHOT_KEY_PREFIX + id)
    // SM5c: the kept original bytes of this snapshot go with it.
    deleteRetainedOriginals(id, storage)
    return { ok: true }
  } catch {
    return { ok: false, error: 'write-failed' }
  }
}

/** Part of "erase everything saved in this browser": every review snapshot key and the index. */
export function eraseAllReviewSnapshots(storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(REVIEW_SNAPSHOT_KEY_PREFIX)) keys.push(k)
    }
    for (const k of keys) storage.removeItem(k)
    storage.removeItem(REVIEW_SNAPSHOT_INDEX_KEY)
    // SM5c: every kept original goes too.
    if (!eraseAllRetainedOriginals(storage)) return false
    return true
  } catch {
    return false
  }
}
