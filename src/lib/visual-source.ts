/**
 * visual-source.ts — K15 SM5a: bounded ORIGINAL VISUAL EVIDENCE of an imported PDF (browser side).
 *
 * Three things stay distinct and are never inferred equivalent: the ORIGINAL BYTES of the PDF (identified by
 * their SHA-256), the VISIBLE PAGE (what the provider renders from those bytes) and the EXTRACTED TEXT (the
 * canonical document text, identified by its own hash). This module only captures the first: the exact bytes
 * the user supplied, together with the page evidence PDF.js already reported for the same bytes. It never
 * renders, rasterises or OCRs anything, and it never alters the canonical text or its hash.
 *
 * Route: the original PDF bytes are sent as ONE native Messages `document` block (the provider renders the
 * pages and also extracts text). Text/geometry JSON alone is not visual input and is not treated as such.
 *
 * Honest limits (mirrored from backend/source-media.mjs; the server stays authoritative and re-verifies
 * everything, including the bytes hash, page evidence and the binding to the canonical text):
 *   - a PDF larger than VISUAL_LIMITS.maxPdfBytes, with more pages than maxPagesPerDocument, or whose
 *     extraction evidence is missing stays TEXT-ONLY, with an explicit `unavailable` reason;
 *   - the canonical text is kept in every case; a failed visual capture never discards it.
 * These are product limits for visual review, not provider ceilings and not a promise that every import fits.
 */

import type { PdfExtractionEvidence } from './extraction-types'

export const VISUAL_SCHEMA = 'ht.source-media/1'
export const VISUAL_IDENTITY_TAG = 'ht-source-media/1'

export const VISUAL_LIMITS = Object.freeze({
  /** Original PDF bytes per document. */
  maxPdfBytes: 700_000,
  /** Original PDF bytes across one review request. */
  maxTotalBytes: 700_000,
  maxPagesPerDocument: 16,
  maxTotalPages: 16,
  maxMediaDocuments: 4,
  /** Early request-size estimate, same formula as the server's admission check. */
  maxWireBytes: 1_500_000,
  wireEscapeFactor: 1.25,
  wireSlackBytes: 150_000,
})

/** Why a PDF has no visual evidence in a review (its canonical text is still used). */
export type VisualUnavailableReason =
  | 'too-large' // original bytes over the per-document limit
  | 'too-many-pages' // more pages than the per-document limit
  | 'encrypted' // an encrypted PDF is not supplied visually
  | 'no-extraction-evidence' // no page evidence bound to the canonical text, so pages cannot be attributed
  | 'no-bytes-hash' // the original bytes could not be hashed (no Web Crypto)
  | 'encoding-failed' // the bytes could not be encoded for transport
  | 'total-limit' // the request's visual budget (bytes / pages / documents) was already used
  | 'request-too-large' // text + visual together would not fit one provider request

export interface VisualPage {
  readonly pageNumber: number
  /** PDF user-space page box, as PDF.js reported it; null when unknown. */
  readonly view: number[] | null
  readonly rotation: number | null
  /** Viewport size at scale 1, when PDF.js reported it. */
  readonly width: number | null
  readonly height: number | null
}

/** Exactly what is sent as `media` of one source document in the create request. */
export interface VisualCapture {
  readonly schema: typeof VISUAL_SCHEMA
  readonly kind: 'pdf-original'
  readonly mediaType: 'application/pdf'
  /** Canonical base64 of the ORIGINAL PDF bytes. Held in memory only; never written to local storage. */
  readonly dataBase64: string
  /** SHA-256 hex of the original bytes (computed from the file, never from the text). */
  readonly bytesSha256: string
  readonly byteLength: number
  readonly pageCount: number
  readonly pages: readonly VisualPage[]
  /** Which canonical text this capture was taken together with (the server checks it against the document hash). */
  readonly textBinding: {
    readonly documentHash: string
    readonly extractor: { readonly name: string; readonly version: string } | null
  }
}

export type VisualOutcome =
  | { readonly status: 'retained'; readonly capture: VisualCapture }
  | {
      readonly status: 'unavailable'
      readonly reason: VisualUnavailableReason
      readonly bytesSha256?: string
      readonly byteLength?: number
      readonly pageCount?: number
    }

/** Concise, user-facing status of one source's original visual evidence in a review (no implementation detail). */
export type VisualStatus =
  | { readonly status: 'none' } // paste / .txt: there are no original visual bytes
  | { readonly status: 'retained'; readonly pageCount: number }
  | { readonly status: 'unavailable'; readonly reason: VisualUnavailableReason }
  | { readonly status: 'detached-text-edited' } // text edited after import: the bytes no longer describe it

/** Chunked, stack-safe binary string of raw bytes (one char per byte). */
function bytesToBinary(bytes: Uint8Array): string {
  let bin = ''
  const CHUNK = 0x8000
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, Math.min(bytes.length, i + CHUNK))))
  }
  return bin
}

/** Chunked, stack-safe base64 of raw bytes (canonical padding, standard alphabet). */
export function bytesToBase64(bytes: Uint8Array): string {
  return btoa(bytesToBinary(bytes))
}

function pagesOf(ev: PdfExtractionEvidence): VisualPage[] {
  return ev.pages.map((p) => ({
    pageNumber: p.pageNumber,
    view: p.view === null ? null : [...p.view],
    rotation: p.rotation,
    width: p.viewport ? p.viewport.width : null,
    height: p.viewport ? p.viewport.height : null,
  }))
}

/**
 * Pure. Decide, at the ingestion seam, whether the original bytes of an imported PDF can be retained as
 * visual evidence. `extraction` must be the evidence PDF.js produced for these same bytes AND that
 * ingestion bound to the final canonical text; otherwise the page order/size cannot be attributed and the
 * source stays text-only. `textHash` is the SHA-256 of the final canonical text. The bytes are copied into
 * base64 only when every limit holds.
 */
export function buildVisualOutcome(
  bytes: Uint8Array,
  extraction: PdfExtractionEvidence | undefined,
  textHash: string,
): VisualOutcome {
  const sha = extraction?.sourceBytesSha256 ?? null
  const known = {
    ...(sha ? { bytesSha256: sha } : {}),
    byteLength: bytes.length,
    ...(extraction ? { pageCount: extraction.pages.length } : {}),
  }
  if (!extraction) return { status: 'unavailable', reason: 'no-extraction-evidence', byteLength: bytes.length }
  if (!sha) return { status: 'unavailable', reason: 'no-bytes-hash', byteLength: bytes.length, pageCount: extraction.pages.length }
  if (bytes.length > VISUAL_LIMITS.maxPdfBytes) return { status: 'unavailable', reason: 'too-large', ...known }
  const pageCount = extraction.pages.length
  if (pageCount > VISUAL_LIMITS.maxPagesPerDocument) return { status: 'unavailable', reason: 'too-many-pages', ...known }
  if (pageCount < 1) return { status: 'unavailable', reason: 'no-extraction-evidence', ...known }
  let dataBase64: string
  try {
    // Same conservative raw-byte checks the server repeats: an encrypted PDF is not supplied visually, and
    // more page objects than the supported limit (even if the page tree is shorter) stays text-only.
    const bin = bytesToBinary(bytes)
    if (/\/Encrypt(?![A-Za-z])/.test(bin)) return { status: 'unavailable', reason: 'encrypted', ...known }
    if ((bin.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length > VISUAL_LIMITS.maxPagesPerDocument) {
      return { status: 'unavailable', reason: 'too-many-pages', ...known }
    }
    dataBase64 = btoa(bin)
  } catch {
    return { status: 'unavailable', reason: 'encoding-failed', ...known }
  }
  return {
    status: 'retained',
    capture: {
      schema: VISUAL_SCHEMA,
      kind: 'pdf-original',
      mediaType: 'application/pdf',
      dataBase64,
      bytesSha256: sha,
      byteLength: bytes.length,
      pageCount,
      pages: pagesOf(extraction),
      textBinding: { documentHash: textHash, extractor: { name: extraction.extractor.name, version: extraction.extractor.version } },
    },
  }
}
