/**
 * review-progress.ts — K15 S10c: which findings were actually SHOWN ON SCREEN, kept locally.
 *
 * Meaning, and its limits. "Shown on screen" means one thing: the primary block of a finding (its heading and
 * assertion) was really inside the viewport, as reported by a real IntersectionObserver callback. It does NOT
 * mean read, understood, accepted, checked or semantically verified, and it is optional navigation help, never
 * a gate or a mandatory checklist. No percentage and no confidence score exist here.
 *
 * Pure and browser-safe except for the explicit, injectable Storage helpers at the bottom.
 *
 * Logical finding = one displayed claim card, identified by its composite task + claim key plus a fingerprint
 * of what the card says (assertion, notes, quote positions). A finding is counted once however often it is
 * observed. If the content behind a claim key changes, its id changes and it is pending again.
 *
 * Storage record (localStorage, one record per scope, no contract text, no claim text):
 *   key    haunted-terms:review-progress/1:<cyrb53(scope descriptor)>
 *   value  { "schema": "ht-review-progress/1", "scope": <descriptor>, "shown": [<finding id>...], "updatedAt": ISO }
 * Scope descriptor = job id + job identity + input id/identity + dossier identity + procedure version +
 * strategy + a hash of the context + per source (id, title hash, version, SHA-256, length, provenance hash).
 * Any change of job, context, source, version or provenance gives a different scope, so stale shown status is
 * never inherited. The record repeats the descriptor and a mismatch is treated as foreign (not trusted).
 * Reading distinguishes: no record (trusted empty), ok, foreign scope, corrupt, and storage unavailable. A
 * corrupt or unavailable store is never read as "nothing shown" nor as "everything shown", and a corrupt
 * record is not overwritten until the person explicitly resets.
 */

import type { ClaimView, ReviewView } from './review-evidence'
import type { ReviewEnvelope } from './review-types'

export const PROGRESS_SCHEMA = 'ht-review-progress/1'
export const PROGRESS_KEY_PREFIX = 'haunted-terms:review-progress/1:'
export const MAX_SHOWN_IDS = 5000
const MAX_ID_LENGTH = 600

// ─── Small deterministic helpers ─────────────────────────────────────────────

/** cyrb53: a fast, non-cryptographic 53-bit hash. Used only for storage keys and fingerprints, never as security. */
export function cyrb53(str: string, seed = 0): string {
  let h1 = 0xdeadbeef ^ seed
  let h2 = 0x41c6ce57 ^ seed
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0)
  return n.toString(16).padStart(14, '0')
}

/** JSON with sorted keys; unserialisable or too deep values become fixed markers. */
export function stableJson(v: unknown, depth = 0): string {
  if (depth > 24) return '"~deep"'
  if (v === undefined) return 'undefined'
  if (v === null || typeof v !== 'object') {
    const s = typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string' ? JSON.stringify(v) : undefined
    return s === undefined ? `"~${typeof v}"` : s
  }
  if (Array.isArray(v)) return `[${v.map((x) => stableJson(x, depth + 1)).join(',')}]`
  const o = v as Record<string, unknown>
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableJson(o[k], depth + 1)}`)
    .join(',')}}`
}

// ─── Logical findings ────────────────────────────────────────────────────────

export type DisplayedGroup = 'final' | 'provisional' | 'earlier'

export interface DisplayedFinding {
  /** Stable logical id: composite claim key + content fingerprint. */
  id: string
  key: string
  group: DisplayedGroup
}

/** What the claim card says, as a string: assertion, note texts and quote positions. */
export function findingFingerprint(claim: ClaimView): string {
  const notes = [claim.actor, claim.scope, claim.conditions, claim.exceptions, claim.missingPremises, claim.alternatives]
    .map((list) => list.map((n) => n.text ?? '').join('\u0002'))
    .join('\u0003')
  const span = (s: { status: string }): string => {
    const v = s as { status: string; documentId?: string; start?: number; end?: number; reason?: string }
    return v.status === 'verified' ? `${v.documentId}:${v.start}-${v.end}` : `x:${v.reason ?? ''}`
  }
  const spans = `${claim.supporting.map(span).join(',')}|${claim.counter.map(span).join(',')}`
  return cyrb53(`${claim.assertion ?? ''}\u0001${notes}\u0001${spans}`)
}

export function findingId(claim: ClaimView): string {
  return `${claim.key}~${findingFingerprint(claim)}`
}

/**
 * The claim cards ReviewEvidence can display, each logical finding once: the final reading's claims, the
 * provisional stage readings' claims, and the earlier stages' claims (which sit in a collapsed section, so
 * they stay pending until opened and actually on screen). Mirrors what the evidence screen renders.
 */
export function listDisplayedFindings(view: ReviewView): DisplayedFinding[] {
  const out: DisplayedFinding[] = []
  const seen = new Set<string>()
  const add = (claims: readonly ClaimView[], group: DisplayedGroup): void => {
    for (const c of claims) {
      const id = findingId(c)
      if (seen.has(id)) continue
      seen.add(id)
      out.push({ id, key: c.key, group })
    }
  }
  if (view.final !== null) add(view.final.claims, 'final')
  for (const s of view.provisional) add(s.claims, 'provisional')
  for (const s of view.earlier) add(s.claims, 'earlier')
  return out
}

// ─── Summary ─────────────────────────────────────────────────────────────────

export type ProgressState = 'no-findings' | 'none-shown' | 'partial' | 'all-shown'

export interface ProgressSummary {
  state: ProgressState
  total: number
  shown: number
  pending: number
}

/** No findings is its own state (never "all shown" and never a percentage). */
export function summarizeProgress(universe: readonly DisplayedFinding[], shown: ReadonlySet<string>): ProgressSummary {
  const ids = new Set(universe.map((f) => f.id))
  let n = 0
  for (const id of ids) if (shown.has(id)) n += 1
  const total = ids.size
  const pending = total - n
  const state: ProgressState = total === 0 ? 'no-findings' : n === 0 ? 'none-shown' : n === total ? 'all-shown' : 'partial'
  return { state, total, shown: n, pending }
}

// ─── Exposure policy ─────────────────────────────────────────────────────────

/**
 * Observer thresholds: 0, 0.05, ... 1. Dense on purpose: the observed block can be short or tall, and the
 * callback must fire again as more of it comes into view.
 */
export const EXPOSURE_THRESHOLDS: readonly number[] = Array.from({ length: 21 }, (_, i) => i / 20)

export interface ExposureMetrics {
  isIntersecting: boolean
  targetHeight: number
  visibleHeight: number
  visibleWidth: number
  /** Height of the observing viewport (root). */
  rootHeight: number
}

/** Visible height needed: half of the block, but never more than half of the viewport (so a tall block can qualify). */
export function requiredVisibleHeight(targetHeight: number, rootHeight: number): number {
  return Math.max(1, Math.min(targetHeight * 0.5, rootHeight * 0.5))
}

/**
 * A finding's primary block counts as shown when it intersects the viewport, has a real size and at least
 * half of it (or half of the viewport, if the block is taller than the viewport) is visible.
 */
export function isExposureShown(m: ExposureMetrics): boolean {
  if (!m.isIntersecting) return false
  const finite = [m.targetHeight, m.visibleHeight, m.visibleWidth, m.rootHeight].every((x) => Number.isFinite(x) && x >= 0)
  if (!finite) return false
  if (m.targetHeight <= 0 || m.visibleHeight <= 0 || m.visibleWidth <= 0 || m.rootHeight <= 0) return false
  return m.visibleHeight >= requiredVisibleHeight(m.targetHeight, m.rootHeight)
}

// ─── Scope ───────────────────────────────────────────────────────────────────

export function progressScopeDescriptor(env: ReviewEnvelope): string {
  const ctx = env.input.context
  const ctxSig = ctx === undefined ? 'absent' : (() => {
    const s = stableJson(ctx)
    return `${cyrb53(s)}:${s.length}`
  })()
  const docs = env.input.dossier.documents.map((d) =>
    [d.id, cyrb53(d.title), d.version, d.hash, d.length, cyrb53(stableJson(d.provenance === undefined ? null : d.provenance))].join(':'),
  )
  return [
    'ht-progress-scope/1',
    env.job.id,
    env.job.identity,
    env.input.id,
    env.input.identity,
    env.input.dossier.identity,
    env.job.procedureVersion,
    env.input.strategy,
    `ctx=${ctxSig}`,
    ...docs,
  ].join('\u0001')
}

export function progressStorageKey(descriptor: string): string {
  return `${PROGRESS_KEY_PREFIX}${cyrb53(descriptor)}`
}

// ─── Storage (explicit, injectable, never throws) ────────────────────────────

export interface ProgressStore {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** The browser's localStorage, or null if it cannot even be reached (access may throw). */
export function defaultProgressStore(): ProgressStore | null {
  try {
    if (typeof window === 'undefined') return null
    const s = window.localStorage
    return s !== undefined && s !== null ? s : null
  } catch {
    return null
  }
}

export type ProgressLoad =
  | { status: 'empty' }
  | { status: 'ok'; shown: Set<string> }
  /** A record exists under this key but was written for a different scope. Not trusted, not inherited. */
  | { status: 'foreign' }
  | { status: 'corrupt' }
  | { status: 'unavailable' }

export function loadProgress(store: ProgressStore | null, descriptor: string): ProgressLoad {
  if (store === null) return { status: 'unavailable' }
  let raw: string | null
  try {
    raw = store.getItem(progressStorageKey(descriptor))
  } catch {
    return { status: 'unavailable' }
  }
  if (raw === null) return { status: 'empty' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { status: 'corrupt' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { status: 'corrupt' }
  const rec = parsed as Record<string, unknown>
  if (rec.schema !== PROGRESS_SCHEMA || typeof rec.scope !== 'string' || !Array.isArray(rec.shown) || typeof rec.updatedAt !== 'string') {
    return { status: 'corrupt' }
  }
  if (rec.shown.length > MAX_SHOWN_IDS) return { status: 'corrupt' }
  const shown = new Set<string>()
  for (const id of rec.shown) {
    if (typeof id !== 'string' || id === '' || id.length > MAX_ID_LENGTH) return { status: 'corrupt' }
    shown.add(id)
  }
  if (rec.scope !== descriptor) return { status: 'foreign' }
  return { status: 'ok', shown }
}

export type ProgressSave = { ok: true } | { ok: false; reason: 'unavailable' | 'write-failed' | 'too-large' }

/** Writes the whole shown set for this scope. A failure is reported, never thrown. */
export function saveProgress(store: ProgressStore | null, descriptor: string, shown: ReadonlySet<string>, now: () => Date = () => new Date()): ProgressSave {
  if (store === null) return { ok: false, reason: 'unavailable' }
  if (shown.size > MAX_SHOWN_IDS) return { ok: false, reason: 'too-large' }
  let updatedAt: string
  try {
    updatedAt = now().toISOString()
  } catch {
    updatedAt = '1970-01-01T00:00:00.000Z'
  }
  const body = JSON.stringify({ schema: PROGRESS_SCHEMA, scope: descriptor, shown: [...shown].sort(), updatedAt })
  try {
    store.setItem(progressStorageKey(descriptor), body)
  } catch {
    return { ok: false, reason: 'write-failed' }
  }
  return { ok: true }
}

/** Explicit reset: an EMPTY record for this scope (also replaces a corrupt or foreign one). */
export function resetProgress(store: ProgressStore | null, descriptor: string, now?: () => Date): ProgressSave {
  return saveProgress(store, descriptor, new Set<string>(), now)
}
