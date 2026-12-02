/**
 * review-original-storage.ts — K15 SM5c: explicit local retention of the ORIGINAL PDF bytes of a saved review.
 *
 * The saved review snapshot (review-storage.ts) is unchanged and keeps carrying metadata only. The original
 * bytes of its sources are kept beside it, under their own key and schema, so:
 *   - an older snapshot (metadata only) stays valid and opens with its original honestly "not kept";
 *   - a failed or partial byte write can never damage or hide the saved text, semantic records or context;
 *   - the bytes' availability is its own fact, verified on its own, never inferred from the metadata.
 *
 * Key:  haunted-terms:review-originals/1:<snapshotId>
 *       { schema: 'ht-review-originals/1', snapshotId, items: [{ documentId, mediaIdentity, bytesSha256,
 *         byteLength, pageCount, dataBase64 }], checksum }
 * checksum = SHA-256(stableStringify(record without checksum)).
 *
 * "Saved" means: written AND read back AND re-verified (SHA-256, byte length, PDF header, media identity of
 * the snapshot's own envelope). Anything else is reported as not saved, with the reason, and the previous
 * state of the key is restored. The metadata surviving never counts as the bytes being saved.
 *
 * Pure browser module: Web Crypto through ./hash / review-original and the Storage interface only.
 */

import { sha256Hex } from './hash'
import { stableStringify } from './review-client'
import {
  base64ToBytes,
  mediaDocuments,
  verifyOriginalBytes,
  type OriginalState,
  type OriginalUnavailableReason,
} from './review-original'
import type { ReviewEnvelope } from './review-types'
import { bytesToBase64 } from './visual-source'

export const ORIGINALS_SCHEMA = 'ht-review-originals/1'
export const ORIGINALS_KEY_PREFIX = 'haunted-terms:review-originals/1:'

const SNAPSHOT_ID_RE = /^rs_[0-9a-f]{32}$/
const SHA256_RE = /^[0-9a-f]{64}$/

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

export type OriginalSaveReason = OriginalUnavailableReason | 'quota' | 'write-failed' | 'verify-failed'

/** What happened to the original bytes of the sources of ONE save. Independent of the snapshot's own result. */
export interface OriginalRetention {
  /** Sources whose review record holds original bytes (the ones that could be kept). */
  readonly expected: readonly string[]
  /** Sources whose original bytes were written, read back and re-verified. */
  readonly saved: readonly string[]
  readonly missing: readonly { readonly documentId: string; readonly reason: OriginalSaveReason }[]
}

interface StoredOriginal {
  documentId: string
  mediaIdentity: string
  bytesSha256: string
  byteLength: number
  pageCount: number
  dataBase64: string
}

interface OriginalsRecord {
  schema: typeof ORIGINALS_SCHEMA
  snapshotId: string
  items: StoredOriginal[]
  checksum: string
}

function isQuota(e: unknown): boolean {
  if (!isObj(e) && !(e instanceof Error)) return false
  const x = e as { name?: unknown; code?: unknown }
  return x.name === 'QuotaExceededError' || x.name === 'NS_ERROR_DOM_QUOTA_REACHED' || x.code === 22 || x.code === 1014
}

function keyOf(snapshotId: string): string {
  return ORIGINALS_KEY_PREFIX + snapshotId
}

async function seal(body: Omit<OriginalsRecord, 'checksum'>): Promise<OriginalsRecord> {
  return { ...body, checksum: await sha256Hex(stableStringify(body)) }
}

type RawRead = { status: 'absent' } | { status: 'unavailable' } | { status: 'corrupt' } | { status: 'ok'; record: OriginalsRecord; raw: string }

async function readRecord(storage: Storage, snapshotId: string): Promise<RawRead> {
  let raw: string | null
  try {
    raw = storage.getItem(keyOf(snapshotId))
  } catch {
    return { status: 'unavailable' }
  }
  if (raw === null) return { status: 'absent' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { status: 'corrupt' }
  }
  if (!isObj(parsed) || parsed.schema !== ORIGINALS_SCHEMA || parsed.snapshotId !== snapshotId || !isStr(parsed.checksum) || !SHA256_RE.test(parsed.checksum) || !Array.isArray(parsed.items)) {
    return { status: 'corrupt' }
  }
  const items: StoredOriginal[] = []
  for (const it of parsed.items) {
    if (!isObj(it) || !isStr(it.documentId) || !isStr(it.mediaIdentity) || !isStr(it.bytesSha256) || !isInt(it.byteLength) || !isInt(it.pageCount) || !isStr(it.dataBase64)) {
      return { status: 'corrupt' }
    }
    items.push({ documentId: it.documentId, mediaIdentity: it.mediaIdentity, bytesSha256: it.bytesSha256, byteLength: it.byteLength, pageCount: it.pageCount, dataBase64: it.dataBase64 })
  }
  const { checksum, ...rest } = parsed as Record<string, unknown> & { checksum: string }
  if ((await sha256Hex(stableStringify(rest))) !== checksum) return { status: 'corrupt' }
  return { status: 'ok', record: { schema: ORIGINALS_SCHEMA, snapshotId, items, checksum }, raw }
}

/**
 * The state of every source-with-original of the snapshot's envelope, read from local storage and verified
 * against that envelope's own identity record. Nothing here contacts any service.
 */
export async function loadRetainedOriginals(
  storage: Storage | null,
  snapshotId: string,
  env: ReviewEnvelope,
): Promise<Record<string, OriginalState>> {
  const targets = mediaDocuments(env.input.dossier.documents)
  const out: Record<string, OriginalState> = {}
  const all = (reason: OriginalUnavailableReason): Record<string, OriginalState> => {
    for (const t of targets) out[t.doc.id] = { status: 'unavailable', reason }
    return out
  }
  if (targets.length === 0) return out
  if (storage === null || !SNAPSHOT_ID_RE.test(snapshotId)) return all('storage-unavailable')
  const read = await readRecord(storage, snapshotId)
  if (read.status === 'unavailable') return all('storage-unavailable')
  if (read.status === 'absent') return all('not-retained')
  if (read.status === 'corrupt') return all('corrupt')
  for (const t of targets) {
    const item = read.record.items.find((i) => i.documentId === t.doc.id)
    if (item === undefined) {
      out[t.doc.id] = { status: 'unavailable', reason: 'not-retained' }
      continue
    }
    if (item.mediaIdentity !== t.media.identity || item.bytesSha256 !== t.media.bytesSha256 || item.byteLength !== t.media.byteLength || item.pageCount !== t.media.pageCount) {
      out[t.doc.id] = { status: 'unavailable', reason: 'identity-mismatch' }
      continue
    }
    const bytes = base64ToBytes(item.dataBase64)
    if (bytes === null) {
      out[t.doc.id] = { status: 'unavailable', reason: 'decode-failed' }
      continue
    }
    const problem = await verifyOriginalBytes(bytes, t.media)
    out[t.doc.id] = problem === null ? { status: 'verified', bytes, from: 'local-copy' } : { status: 'unavailable', reason: problem }
  }
  return out
}

function restore(storage: Storage, key: string, previous: string | null): void {
  try {
    if (previous === null) storage.removeItem(key)
    else storage.setItem(key, previous)
  } catch {
    /* nothing more can be done; the caller already reports the failure */
  }
}

/**
 * Keeps the verified original bytes of the sources of `env` beside the snapshot `snapshotId`. `supplied` maps a
 * source id to what the app could obtain for it (only a 'verified' state is written, after another check).
 * Bytes already kept for this snapshot are preserved (a repeated save can complete an earlier partial one).
 * Never throws and never touches the snapshot entry or the snapshot index.
 */
export async function retainOriginals(
  storage: Storage | null,
  snapshotId: string,
  env: ReviewEnvelope,
  supplied: Readonly<Record<string, OriginalState>>,
  /** Optional: false once the caller was cancelled (e.g. erase-all). Then nothing is written or restored. */
  isCurrent: () => boolean = () => true,
): Promise<OriginalRetention> {
  const targets = mediaDocuments(env.input.dossier.documents)
  const expected = targets.map((t) => t.doc.id)
  if (targets.length === 0) return { expected, saved: [], missing: [] }
  const missingAll = (reason: OriginalSaveReason): OriginalRetention => ({ expected, saved: [], missing: expected.map((documentId) => ({ documentId, reason })) })
  if (storage === null || !SNAPSHOT_ID_RE.test(snapshotId)) return missingAll('storage-unavailable')

  const key = keyOf(snapshotId)
  let previousRaw: string | null
  try {
    previousRaw = storage.getItem(key)
  } catch {
    return missingAll('storage-unavailable')
  }
  // What is already kept (valid and verified) stays. A damaged earlier record is replaced, never merged.
  const before = await loadRetainedOriginals(storage, snapshotId, env)
  const existing = previousRaw !== null ? await readRecord(storage, snapshotId) : null

  const items: StoredOriginal[] = []
  const missing: { documentId: string; reason: OriginalSaveReason }[] = []
  for (const t of targets) {
    const id = t.doc.id
    const prior = before[id]
    const given = supplied[id]
    if (given !== undefined && given.status === 'verified') {
      // Verified again here: what is written is what hashes to the recorded identity, nothing else.
      const problem = await verifyOriginalBytes(given.bytes, t.media)
      if (problem !== null) {
        missing.push({ documentId: id, reason: problem })
        continue
      }
      items.push({ documentId: id, mediaIdentity: t.media.identity, bytesSha256: t.media.bytesSha256, byteLength: t.media.byteLength, pageCount: t.media.pageCount, dataBase64: bytesToBase64(given.bytes) })
    } else if (prior !== undefined && prior.status === 'verified' && existing !== null && existing.status === 'ok') {
      const kept = existing.record.items.find((i) => i.documentId === id)
      if (kept !== undefined) items.push(kept)
      else missing.push({ documentId: id, reason: 'not-retained' })
    } else {
      missing.push({ documentId: id, reason: given !== undefined && given.status === 'unavailable' ? given.reason : 'not-retained' })
    }
  }
  if (items.length === 0) return { expected, saved: [], missing }

  let sealed: OriginalsRecord
  try {
    sealed = await seal({ schema: ORIGINALS_SCHEMA, snapshotId, items })
    if (!isCurrent()) return missingAll('write-failed')
    storage.setItem(key, JSON.stringify(sealed))
  } catch (e) {
    if (isCurrent()) restore(storage, key, previousRaw)
    const reason: OriginalSaveReason = isQuota(e) ? 'quota' : 'write-failed'
    return { expected, saved: [], missing: expected.map((documentId) => ({ documentId, reason })) }
  }

  // Read back through the same verification a later offline reopen uses.
  const after = await loadRetainedOriginals(storage, snapshotId, env)
  // Cancelled meanwhile (erase-all already removed the key): do not restore or report anything kept.
  if (!isCurrent()) return missingAll('write-failed')
  const saved: string[] = []
  const finalMissing = [...missing]
  for (const it of items) {
    const st = after[it.documentId]
    if (st !== undefined && st.status === 'verified') saved.push(it.documentId)
    else finalMissing.push({ documentId: it.documentId, reason: 'verify-failed' })
  }
  if (saved.length === 0) {
    restore(storage, key, previousRaw)
    return { expected, saved: [], missing: expected.map((documentId) => ({ documentId, reason: 'verify-failed' as OriginalSaveReason })) }
  }
  return { expected, saved, missing: finalMissing }
}

/** Removes the kept originals of one snapshot (also a damaged record). Returns false when storage refused. */
export function deleteRetainedOriginals(snapshotId: string, storage: Storage | null): boolean {
  if (!storage) return false
  try {
    storage.removeItem(keyOf(snapshotId))
    return true
  } catch {
    return false
  }
}

/** Part of "erase everything saved in this browser": every kept original. */
export function eraseAllRetainedOriginals(storage: Storage | null): boolean {
  if (!storage) return false
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(ORIGINALS_KEY_PREFIX)) keys.push(k)
    }
    for (const k of keys) storage.removeItem(k)
    return true
  } catch {
    return false
  }
}
