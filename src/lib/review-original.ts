/**
 * review-original.ts — K15 SM5c: the ORIGINAL PDF bytes of a reviewed source, as the app can actually obtain,
 * verify and show them.
 *
 * Three things stay distinct and are never inferred equivalent:
 *   - the ORIGINAL BYTES of the PDF (identified by their SHA-256, byte length and page count),
 *   - the VISIBLE PAGE (what PDF.js draws from exactly those bytes, see original-page-render.ts),
 *   - the EXTRACTED TEXT (the canonical source text, identified by its own hash; shown by the text reader).
 *
 * Boundaries kept here:
 *   - Bytes are only ever shown as "the original" after they were re-hashed in this browser and agree with
 *     the identity record the validated envelope carries (SHA-256, byte length, media identity, PDF header).
 *     A mismatch is an explicit unavailable reason; no other file is ever shown in its place.
 *   - Retrieval is a plain read-only GET of /review-jobs/<id>/sources/<n>/original. It cannot create, run,
 *     resume or cancel anything. The address is built from the job id and the position of the source in the
 *     envelope; no path or URL is ever taken from user or model text.
 *   - Everything the server or the model says is untrusted. This module renders nothing.
 *   - Only browser crypto and fetch. Nothing from node:* is imported.
 */

import { mediaIdentityOf, resolveReviewBase } from './review-client'
import { runtimeReviewEndpoint } from './runtime-config'
import type { ReviewEnvelope, ReviewInputDocument, ReviewMediaPublic } from './review-types'
import { VISUAL_LIMITS } from './visual-source'

const JOB_ID_RE = /^rj_[0-9a-f]{32}$/
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]

export type OriginalUnavailableReason =
  | 'not-configured' // no review service in this build (nothing to read from)
  | 'network' // the service could not be reached
  | 'timeout'
  | 'http' // the service answered with an error
  | 'not-on-server' // the service no longer holds this original (or this job)
  | 'not-retained' // this local copy does not contain the original bytes (older copy, or not saved)
  | 'storage-unavailable' // browser storage is missing or cannot be read
  | 'corrupt' // the retained bytes record is damaged
  | 'hash-mismatch' // the bytes do not hash to the recorded SHA-256
  | 'length-mismatch'
  | 'identity-mismatch' // the bytes record is not the one the review cites
  | 'not-a-pdf'
  | 'no-crypto' // this browser cannot hash bytes, so they cannot be verified
  | 'too-large'
  | 'decode-failed'

export type OriginalState =
  | { readonly status: 'idle' }
  | { readonly status: 'loading' }
  | { readonly status: 'verified'; readonly bytes: Uint8Array; readonly from: 'service' | 'local-copy' }
  | { readonly status: 'unavailable'; readonly reason: OriginalUnavailableReason; readonly httpStatus?: number }

export const IDLE_ORIGINAL: OriginalState = Object.freeze({ status: 'idle' })

// ─── Bytes helpers ───────────────────────────────────────────────────────────

/** Strict, canonical base64 → bytes. null when the text is not canonical base64 (never a partial result). */
export function base64ToBytes(b64: string): Uint8Array | null {
  if (typeof b64 !== 'string' || b64.length === 0 || b64.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) return null
  try {
    const bin = atob(b64)
    const out = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i)
    return out
  } catch {
    return null
  }
}

/** SHA-256 hex of raw bytes, or null when this browser has no Web Crypto (never invented). */
export async function sha256BytesHex(bytes: Uint8Array): Promise<string | null> {
  try {
    const subtle = (globalThis as { crypto?: { subtle?: SubtleCrypto } }).crypto?.subtle
    if (!subtle) return null
    const digest = await subtle.digest('SHA-256', bytes as unknown as BufferSource)
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  } catch {
    return null
  }
}

export function looksLikePdfBytes(bytes: Uint8Array): boolean {
  if (bytes.length < PDF_MAGIC.length) return false
  for (let i = 0; i < PDF_MAGIC.length; i += 1) if (bytes[i] !== PDF_MAGIC[i]) return false
  return true
}

/**
 * The only place that decides "these bytes are the original this review cites". Returns null when they are,
 * else the first failing reason. Pure apart from hashing.
 */
export async function verifyOriginalBytes(bytes: Uint8Array, media: ReviewMediaPublic): Promise<OriginalUnavailableReason | null> {
  if (bytes.length !== media.byteLength) return 'length-mismatch'
  if (!looksLikePdfBytes(bytes)) return 'not-a-pdf'
  const sha = await sha256BytesHex(bytes)
  if (sha === null) return 'no-crypto'
  if (sha !== media.bytesSha256) return 'hash-mismatch'
  if ((await mediaIdentityOf(media)) !== media.identity) return 'identity-mismatch'
  return null
}

// ─── In-memory cache of verified bytes (never persisted here) ────────────────

const CACHE_MAX_ENTRIES = 8
const cache = new Map<string, Uint8Array>()

export function originalCacheKey(jobId: string, index: number, mediaIdentity: string): string {
  return `${jobId}:${index}:${mediaIdentity}`
}

export const originalCache = {
  get(key: string): Uint8Array | undefined {
    return cache.get(key)
  },
  set(key: string, bytes: Uint8Array): void {
    if (cache.has(key)) cache.delete(key)
    cache.set(key, bytes)
    while (cache.size > CACHE_MAX_ENTRIES) {
      const oldest = cache.keys().next().value
      if (oldest === undefined) break
      cache.delete(oldest)
    }
  },
  clear(): void {
    cache.clear()
  },
}

// ─── Read-only retrieval from the review service ─────────────────────────────

export interface OriginalFetchOptions {
  /** Defaults to the build setting VITE_HT_ANALYSIS_ENDPOINT (same convention as the review client). */
  endpoint?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
  signal?: AbortSignal
}

export type OriginalFetcher = (jobId: string, index: number, media: ReviewMediaPublic, signal?: AbortSignal) => Promise<OriginalState>

function buildEndpoint(): string | undefined {
  // Same rule as the review client: a gateway-written page configuration decides first.
  const runtime = runtimeReviewEndpoint()
  if (runtime !== undefined) return runtime ?? undefined
  const env =
    typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env
      ? (import.meta as { env?: Record<string, string | undefined> }).env
      : undefined
  return env?.VITE_HT_ANALYSIS_ENDPOINT
}

export const DEFAULT_ORIGINAL_TIMEOUT_MS = 60_000

/** True when a review service is configured in this build (so a read can be attempted at all). */
export function originalServiceConfigured(endpoint?: string): boolean {
  return resolveReviewBase(endpoint ?? buildEndpoint()) !== null
}

/**
 * Creates a fetcher. It GETs the bytes, then re-verifies them against `media` (the identity record of the
 * validated envelope). The result is 'verified' only when every check agrees. Nothing is sent but the GET.
 */
export function createOriginalFetcher(options: OriginalFetchOptions = {}): OriginalFetcher {
  const base = resolveReviewBase(options.endpoint ?? buildEndpoint())
  const timeoutMs = options.timeoutMs ?? DEFAULT_ORIGINAL_TIMEOUT_MS
  return async (jobId, index, media, outerSignal) => {
    if (base === null) return { status: 'unavailable', reason: 'not-configured' }
    if (!JOB_ID_RE.test(jobId) || !Number.isInteger(index) || index < 0 || index > 99) return { status: 'unavailable', reason: 'identity-mismatch' }
    if (media.byteLength > VISUAL_LIMITS.maxPdfBytes) return { status: 'unavailable', reason: 'too-large' }
    const key = originalCacheKey(jobId, index, media.identity)
    const hit = cache.get(key)
    if (hit !== undefined) {
      // A cached copy was verified when stored; verify again so a cache can never stand in for a check.
      const again = await verifyOriginalBytes(hit, media)
      if (again === null) return { status: 'verified', bytes: hit, from: 'service' }
      cache.delete(key)
    }
    const doFetch = options.fetchImpl ?? fetch
    const ctrl = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, timeoutMs)
    const onAbort = () => ctrl.abort()
    const signal = outerSignal ?? options.signal
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer)
        return { status: 'idle' }
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    try {
      let res: Response
      try {
        res = await doFetch(`${base}/review-jobs/${jobId}/sources/${index}/original`, { method: 'GET', cache: 'no-store', signal: ctrl.signal })
      } catch {
        if (signal?.aborted) return { status: 'idle' }
        return { status: 'unavailable', reason: timedOut ? 'timeout' : 'network' }
      }
      if (!res.ok) {
        return { status: 'unavailable', reason: res.status === 404 ? 'not-on-server' : 'http', httpStatus: res.status }
      }
      const declared = Number(res.headers?.get?.('content-length') ?? '')
      if (Number.isFinite(declared) && declared > media.byteLength) return { status: 'unavailable', reason: 'length-mismatch' }
      let buffer: ArrayBuffer
      try {
        buffer = await res.arrayBuffer()
      } catch {
        if (signal?.aborted) return { status: 'idle' }
        return { status: 'unavailable', reason: timedOut ? 'timeout' : 'network' }
      }
      const bytes = new Uint8Array(buffer)
      const problem = await verifyOriginalBytes(bytes, media)
      if (problem !== null) return { status: 'unavailable', reason: problem }
      originalCache.set(key, bytes)
      return { status: 'verified', bytes, from: 'service' }
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
    }
  }
}

// ─── What the review itself recorded about a source's original ───────────────

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export type DocumentOriginalStatus =
  /** A pasted or .txt source: there never was an original PDF. */
  | { readonly kind: 'none' }
  /** The review record holds original bytes for this source (the bytes themselves are a separate matter). */
  | { readonly kind: 'attached'; readonly pageCount: number; readonly byteLength: number; readonly bytesSha256: string; readonly identity: string }
  /** The review ran on the extracted text only, for the recorded reason. */
  | { readonly kind: 'text-only'; readonly reason: string; readonly pageCount: number | null; readonly byteLength: number | null; readonly bytesSha256: string | null }
  /** The text was edited after import, so no original is attached to the edited text. */
  | { readonly kind: 'detached-text-edited' }
  /** A file source whose record says nothing about an original (an older review): neither attached nor refused. */
  | { readonly kind: 'not-recorded' }

/**
 * The ACTUAL status of a source's original in this review, as recorded when the request was prepared (not the
 * import-time status: a limit or an edit may have changed it). `media` present is authoritative for
 * 'attached'; the provenance record explains every other case.
 */
export function documentOriginalStatus(d: Pick<ReviewInputDocument, 'media' | 'provenance'>): DocumentOriginalStatus {
  if (d.media !== undefined) {
    return { kind: 'attached', pageCount: d.media.pageCount, byteLength: d.media.byteLength, bytesSha256: d.media.bytesSha256, identity: d.media.identity }
  }
  const p = isObj(d.provenance) ? d.provenance : null
  if (p === null) return { kind: 'not-recorded' }
  if (p.sourceKind === 'paste') return { kind: 'none' }
  if (p.editedAfterImport === true) return { kind: 'detached-text-edited' }
  const ov = isObj(p.originalVisual) ? p.originalVisual : null
  if (ov !== null) {
    if (ov.status === 'detached-text-edited') return { kind: 'detached-text-edited' }
    if (ov.status === 'unavailable' && typeof ov.reason === 'string') {
      return {
        kind: 'text-only',
        reason: ov.reason,
        pageCount: typeof ov.pageCount === 'number' ? ov.pageCount : null,
        byteLength: typeof ov.byteLength === 'number' ? ov.byteLength : null,
        bytesSha256: typeof ov.bytesSha256 === 'string' ? ov.bytesSha256 : null,
      }
    }
    // The record says 'retained' but the stored source carries no media: not attached, never claimed.
    if (ov.status === 'retained') return { kind: 'text-only', reason: 'record-without-media', pageCount: typeof ov.pageCount === 'number' ? ov.pageCount : null, byteLength: typeof ov.byteLength === 'number' ? ov.byteLength : null, bytesSha256: typeof ov.bytesSha256 === 'string' ? ov.bytesSha256 : null }
  }
  if (p.sourceKind === 'file') {
    // .txt files also have sourceKind 'file'; with no extraction record there is nothing to say about a PDF.
    return p.extraction !== undefined || p.extractionSummary !== undefined ? { kind: 'not-recorded' } : { kind: 'none' }
  }
  return { kind: 'not-recorded' }
}

/** The documents of an envelope that carry original bytes, with their position (the address of the bytes). */
export function mediaDocuments(docs: readonly ReviewInputDocument[]): { index: number; doc: ReviewInputDocument; media: ReviewMediaPublic }[] {
  const out: { index: number; doc: ReviewInputDocument; media: ReviewMediaPublic }[] = []
  docs.forEach((doc, index) => {
    if (doc.media !== undefined) out.push({ index, doc, media: doc.media })
  })
  return out
}

/**
 * Obtains (and verifies) the original bytes of every source of a LIVE review that has them, for an explicit
 * save. Read-only. A source whose bytes cannot be obtained is reported with its reason; the others are
 * unaffected. `held` lets the caller reuse bytes it already verified for this envelope.
 */
export async function collectOriginals(
  env: ReviewEnvelope,
  fetcher: OriginalFetcher,
  held: Readonly<Record<string, OriginalState>> = {},
  signal?: AbortSignal,
): Promise<Record<string, OriginalState>> {
  const out: Record<string, OriginalState> = {}
  const targets = mediaDocuments(env.input.dossier.documents)
  await Promise.all(
    targets.map(async ({ index, doc, media }) => {
      const have = held[doc.id]
      if (have !== undefined && have.status === 'verified' && (await verifyOriginalBytes(have.bytes, media)) === null) {
        out[doc.id] = have
        return
      }
      out[doc.id] = await fetcher(env.job.id, index, media, signal)
    }),
  )
  return out
}

/** A safe file name for the companion original: a whitelist, the byte hash prefix makes it verifiable. */
export function originalPdfFileName(title: string, bytesSha256: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return `haunted-terms-original-${slug || 'source'}-${bytesSha256.slice(0, 12)}.pdf`
}
