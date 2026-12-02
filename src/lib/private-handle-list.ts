/**
 * private-handle-list — a small, private-mode-only, local list of verified job handles.
 *
 * Why: the single retained handle (`REVIEW_HANDLE_KEY`) is overwritten by every save, so a second private dossier
 * made the first unreachable from this browser. This list keeps one handle per saved dossier.
 *
 * What it holds: exactly the existing `ReviewJobHandle` (job id, identities, per-source id/hash/length/version,
 * media identity, savedAt). Never contract text, titles, context or PDF bytes. A handle only names a job; it
 * authorizes nothing. Reopening is the same owner-checked read-only GET with the session cookie, and the server
 * decides. A foreign or unknown id simply fails there.
 *
 * Storage rules:
 *   - One key per job id, `haunted-terms:private-dossier-handle/1:<jobId>`, holding that handle. Two saves write
 *     different keys, so simultaneous tabs cannot overwrite each other (no shared read-modify-write). "Erase
 *     everything saved here" (which removes every `haunted-terms:` key) removes them too.
 *   - Each key is validated with the stored-handle schema. A damaged entry is reported and left untouched in
 *     storage; it never hides or removes the other entries.
 *   - The legacy single handle is a read-only source here: it is shown as an entry when it is not already
 *     listed, and it is carried into its own key the next time a dossier is saved. It is never written by this file.
 */

import { loadHandle, validHandle } from './review-client'
import type { ReviewJobHandle } from './review-types'

export const PRIVATE_HANDLE_KEY_PREFIX = 'haunted-terms:private-dossier-handle/1:'
/** Local entries kept. When exceeded the oldest valid entries leave this local list (never the server). */
export const PRIVATE_HANDLE_LIST_MAX = 20

export interface PrivateListEntry {
  readonly handle: ReviewJobHandle
  /** 1 = oldest saved among the entries shown. Stable while no older entry appears. */
  readonly ordinal: number
  /** True when the entry comes only from the legacy single handle (not yet in the list). */
  readonly legacy: boolean
}

export interface PrivateListView {
  /** Why the list could not be read at all, or null. 'unavailable' = no storage; 'corrupt' = damaged container. */
  readonly problem: 'unavailable' | 'corrupt' | null
  /** Valid entries, newest saved first. */
  readonly entries: readonly PrivateListEntry[]
  /** Stored entries that failed schema validation. They are kept in storage and not offered for reopening. */
  readonly damaged: number
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

type RawLoad = { status: 'ok'; entries: unknown[] } | { status: 'unavailable' }

/** Reads every per-job key. A value that is not valid JSON is kept as a damaged entry (null). */
function readRaw(storage: Storage | null): RawLoad {
  if (!storage) return { status: 'unavailable' }
  const entries: unknown[] = []
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(PRIVATE_HANDLE_KEY_PREFIX)) keys.push(k)
    }
    keys.sort()
    for (const k of keys) {
      const text = storage.getItem(k)
      if (text === null) continue
      try {
        entries.push({ key: k, handle: JSON.parse(text) })
      } catch {
        entries.push(null)
      }
    }
  } catch {
    return { status: 'unavailable' }
  }
  return { status: 'ok', entries }
}

/** An entry is `{ handle }` where handle passes the stored-handle schema. Anything else is damaged. */
function entryHandle(e: unknown): ReviewJobHandle | null {
  if (e === null || typeof e !== 'object' || Array.isArray(e)) return null
  const rec = e as Record<string, unknown>
  const h = rec.handle
  if (!validHandle(h)) return null
  // A handle filed under another job's per-job key is damaged: it must never be reopened or trimmed by that key.
  if (typeof rec.key === 'string' && rec.key !== keyFor(h.jobId)) return null
  return h
}

function savedMs(h: ReviewJobHandle): number {
  const t = Date.parse(h.savedAt)
  return Number.isNaN(t) ? 0 : t
}

/** Pure: merge valid list handles with the legacy handle, number oldest→newest, return newest first. */
export function buildPrivateListView(
  storedEntries: readonly unknown[],
  legacy: ReviewJobHandle | null,
  problem: PrivateListView['problem'],
): PrivateListView {
  const valid: { handle: ReviewJobHandle; legacy: boolean; at: number }[] = []
  let damaged = 0
  const seen = new Set<string>()
  storedEntries.forEach((e, i) => {
    const h = entryHandle(e)
    if (h === null) {
      damaged += 1
      return
    }
    if (seen.has(h.jobId)) return
    seen.add(h.jobId)
    valid.push({ handle: h, legacy: false, at: i })
  })
  if (legacy !== null && !seen.has(legacy.jobId)) valid.push({ handle: legacy, legacy: true, at: storedEntries.length })
  // Oldest → newest by savedAt; storage order breaks ties (a later append is newer).
  const asc = valid.map((v, idx) => ({ ...v, idx })).sort((a, b) => savedMs(a.handle) - savedMs(b.handle) || a.at - b.at || a.idx - b.idx)
  const entries = asc.map((v, i): PrivateListEntry => ({ handle: v.handle, ordinal: i + 1, legacy: v.legacy })).reverse()
  return { problem, entries, damaged }
}

/** Reads the list (and the legacy handle) into the view. Never writes. */
export function loadPrivateList(storage: Storage | null = defaultStorage()): PrivateListView {
  const legacyLoad = loadHandle(storage)
  const legacy = legacyLoad.status === 'ok' ? legacyLoad.handle : null
  const raw = readRaw(storage)
  if (raw.status === 'unavailable') return { problem: 'unavailable', entries: [], damaged: 0 }
  return buildPrivateListView(raw.entries, legacy, null)
}

/** Finds the stored, validated handle for a job id, from storage as it is NOW. Null when absent. */
export function findPrivateHandle(jobId: string, storage: Storage | null = defaultStorage()): ReviewJobHandle | null {
  const view = loadPrivateList(storage)
  const hit = view.entries.find((e) => e.handle.jobId === jobId)
  return hit === undefined ? null : hit.handle
}

export type PrivateListAddResult =
  | { ok: true; /** valid entries that left the local list because of the size cap */ trimmed: number }
  | { ok: false; reason: 'unavailable' | 'write-failed' }

function keyFor(jobId: string): string {
  return PRIVATE_HANDLE_KEY_PREFIX + jobId
}

/**
 * Adds a freshly verified handle under its own key and reads it back. The legacy handle that is about to be
 * overwritten by the caller is carried into its own key first. Other tabs write other keys, so nothing is
 * merged or overwritten. The same job id rewrites the same key with the same handle. Beyond the cap, the
 * oldest VALID entries are removed from the local list (never damaged ones, never the server).
 */
export function addPrivateHandle(handle: ReviewJobHandle, storage: Storage | null = defaultStorage()): PrivateListAddResult {
  if (!storage) return { ok: false, reason: 'unavailable' }
  const legacyLoad = loadHandle(storage)
  try {
    if (legacyLoad.status === 'ok' && storage.getItem(keyFor(legacyLoad.handle.jobId)) === null) {
      storage.setItem(keyFor(legacyLoad.handle.jobId), JSON.stringify(legacyLoad.handle))
    }
    if (storage.getItem(keyFor(handle.jobId)) === null) storage.setItem(keyFor(handle.jobId), JSON.stringify(handle))
    if (!validHandle(JSON.parse(storage.getItem(keyFor(handle.jobId)) ?? 'null'))) return { ok: false, reason: 'write-failed' }
  } catch {
    return { ok: false, reason: 'write-failed' }
  }
  const raw = readRaw(storage)
  if (raw.status === 'unavailable') return { ok: false, reason: 'unavailable' }
  const valid = raw.entries.map((e) => entryHandle(e)).filter((h): h is ReviewJobHandle => h !== null)
  valid.sort((a, b) => savedMs(a) - savedMs(b) || (a.jobId < b.jobId ? -1 : 1))
  let trimmed = 0
  for (const h of valid.slice(0, Math.max(0, valid.length - PRIVATE_HANDLE_LIST_MAX))) {
    if (h.jobId === handle.jobId) continue
    try {
      storage.removeItem(keyFor(h.jobId))
      trimmed += 1
    } catch {
      break
    }
  }
  return { ok: true, trimmed }
}

/** Removes only the per-job keys (used with the existing clear-all). Returns false when they could not be removed. */
export function clearPrivateList(storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const k = storage.key(i)
      if (k !== null && k.startsWith(PRIVATE_HANDLE_KEY_PREFIX)) keys.push(k)
    }
    for (const k of keys) storage.removeItem(k)
    return true
  } catch {
    return false
  }
}
