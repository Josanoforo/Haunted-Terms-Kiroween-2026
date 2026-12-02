// Bounded original visual evidence of a source (K15 SM5a).
//
// Pure, synchronous, dependency-free (node:crypto only). No network, file or environment access.
//
// A source document may carry ONE attributable original-bytes record: the exact bytes of the PDF
// whose selectable text became the document text. The provider receives those bytes as a native
// Messages `document` block, so the model can see the rendered pages. Three things stay distinct and
// are never inferred equivalent: the ORIGINAL BYTES (identified by their SHA-256), the VISIBLE PAGE
// (what the provider renders from those bytes) and the EXTRACTED TEXT (the canonical document text,
// identified by its own hash). `textBinding.documentHash` only records which canonical text this
// capture was taken together with; it is not a claim that the text is what the page shows.
//
// Trust: nothing a client labels is trusted. normalizeMedia recomputes the byte length, the SHA-256 of
// the DECODED bytes, the canonical base64 form, the PDF magic header, a conservative page-object scan
// and the identity, and rejects any disagreement. The same function re-verifies a stored record.
//
// Identity (`identity`) binds: kind, route, original byte SHA-256, byte length, page count and the page
// list. It changes when the original bytes change even if the selectable text is identical. A document
// WITHOUT media keeps its previous dossier / job / cache identity byte for byte.
//
// Limits are explicit and conservative (not provider ceilings). Compressed bytes do not bound billed
// multimodal input, and no per-page figure bounds extracted text. The reservation for visual input is
// therefore not computed here: see visual-bound.mjs (model context-window basis, or refusal before dispatch).

import { createHash } from 'node:crypto';
import { VISUAL_BOUND_POLICY } from './visual-bound.mjs';

export const MEDIA_SCHEMA = 'ht.source-media/1';
export const MEDIA_IDENTITY_TAG = 'ht-source-media/1';
export const MEDIA_KIND_PDF = 'pdf-original';
export const MEDIA_ROUTE_NATIVE_PDF = 'native-pdf';
export const MEDIA_TEXT_RELATION = 'text-extracted-from-these-original-bytes';

export const MEDIA_LIMITS = Object.freeze({
  /** Original PDF bytes per document (decoded). */
  maxPdfBytes: 700_000,
  /** Original PDF bytes across the whole dossier. */
  maxTotalBytes: 700_000,
  maxPagesPerDocument: 16,
  maxTotalPages: 16,
  maxMediaDocuments: 4,
  /**
   * Informational page-count floor only (page objects can hide in object streams). It is NOT used to
   * bound billed tokens: no per-page figure bounds provider-extracted text.
   */
  bytesPerPageFloor: 65_536,
  /** Authoritative reservation basis (joint context-window maximum); lives in visual-bound.mjs. */
  boundPolicy: VISUAL_BOUND_POLICY,
  /** Early (create-time) admission estimate; the provider's own complete-request check stays authoritative. */
  wireEscapeFactor: 1.25,
  wireSlackBytes: 150_000,
  defaultMaxWireBytes: 1_500_000,
});

export class MediaError extends TypeError {
  constructor(code, message, at) {
    super(message);
    this.name = 'MediaError';
    this.code = code;
    if (at !== undefined) this.at = at;
  }
}

const SHA256_RE = /^[0-9a-f]{64}$/;
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;
const PDF_MAGIC = '%PDF-';
const ALLOWED_KEYS = new Set([
  'schema', 'kind', 'mediaType', 'dataBase64', 'bytesSha256', 'byteLength', 'pageCount', 'pages',
  'textBinding', 'route', 'scan', 'coverage', 'identity',
]);

const isPlain = (v) => {
  if (v === null || typeof v !== 'object') return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v);
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

function canon(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canon(x))).join(',')}]`;
  if (isPlain(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

/**
 * Identity of the original-bytes record from its PUBLIC fields (no bytes needed), so a client that
 * holds the same fields can recompute it. `pages` entries are {pageNumber, view, rotation, width, height}.
 */
export function mediaIdentityOf(m) {
  return sha256Hex(
    canon([MEDIA_IDENTITY_TAG, m.kind, m.route, m.bytesSha256, m.byteLength, m.pageCount, m.pages]),
  );
}

function normalizePages(raw, pageCount, fail) {
  if (!Array.isArray(raw) || raw.length !== pageCount) fail('invalid-pages', 'pages must list every page exactly once');
  return raw.map((p, i) => {
    if (!isPlain(p)) fail('invalid-pages', `pages[${i}] must be an object`);
    for (const k of Object.keys(p)) {
      if (!['pageNumber', 'view', 'rotation', 'width', 'height'].includes(k)) fail('invalid-pages', `pages[${i}] has an unknown field`);
    }
    if (p.pageNumber !== i + 1) fail('invalid-pages', `pages[${i}].pageNumber must be ${i + 1} (page order)`);
    const view = p.view === undefined ? null : p.view;
    if (view !== null && !(Array.isArray(view) && view.length === 4 && view.every(isFiniteNum))) fail('invalid-pages', `pages[${i}].view must be null or four finite numbers`);
    const rotation = p.rotation === undefined ? null : p.rotation;
    if (rotation !== null && !(isFiniteNum(rotation) && Math.abs(rotation) <= 360)) fail('invalid-pages', `pages[${i}].rotation must be null or a finite angle`);
    const dim = (v, name) => {
      const x = v === undefined ? null : v;
      if (x !== null && !(isFiniteNum(x) && x >= 0 && x <= 1_000_000)) fail('invalid-pages', `pages[${i}].${name} must be null or a bounded non-negative number`);
      return x;
    };
    return { pageNumber: i + 1, view: view === null ? null : [...view], rotation, width: dim(p.width, 'width'), height: dim(p.height, 'height') };
  });
}

/**
 * Validate and normalise an original-bytes record. `ctx.documentHash` is the SHA-256 of the canonical
 * text of the document this record is attached to; `ctx.provenance` (optional) is that document's
 * provenance, cross-checked for a conflicting original-bytes hash or an edited-text marker.
 * Accepts the client form and the stored form (same function re-verifies). Throws MediaError.
 */
export function normalizeMedia(raw, ctx = {}) {
  const fail = (code, message) => {
    throw new MediaError(code, message);
  };
  if (!isPlain(raw)) fail('invalid-media', 'media must be an object');
  for (const k of Object.keys(raw)) if (!ALLOWED_KEYS.has(k)) fail('unknown-media-field', 'media has an unknown field');
  if (raw.schema !== MEDIA_SCHEMA) fail('unsupported-schema', 'media schema is not supported');
  if (raw.kind !== MEDIA_KIND_PDF) fail('unsupported-kind', 'only original PDF bytes are supported');
  if (raw.mediaType !== 'application/pdf') fail('unsupported-media-type', 'media type must be application/pdf');
  if (raw.route !== undefined && raw.route !== MEDIA_ROUTE_NATIVE_PDF) fail('unsupported-route', 'route must be native-pdf');

  const b64 = raw.dataBase64;
  if (typeof b64 !== 'string' || b64.length === 0) fail('invalid-bytes', 'dataBase64 must be a non-empty string');
  if (b64.length > Math.ceil(MEDIA_LIMITS.maxPdfBytes / 3) * 4) fail('too-large', 'the original PDF exceeds the supported visual size');
  if (b64.length % 4 !== 0 || !B64_RE.test(b64)) fail('invalid-bytes', 'dataBase64 is not canonical base64');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length > MEDIA_LIMITS.maxPdfBytes) fail('too-large', 'the original PDF exceeds the supported visual size');
  if (buf.toString('base64') !== b64) fail('invalid-bytes', 'dataBase64 is not canonical base64');
  if (!Number.isInteger(raw.byteLength) || raw.byteLength !== buf.length) fail('byte-length-mismatch', 'byteLength does not match the decoded bytes');
  if (buf.length < PDF_MAGIC.length || buf.toString('latin1', 0, PDF_MAGIC.length) !== PDF_MAGIC) fail('not-a-pdf', 'the bytes do not start with the PDF header');
  if (typeof raw.bytesSha256 !== 'string' || !SHA256_RE.test(raw.bytesSha256) || raw.bytesSha256 !== sha256Hex(buf)) {
    fail('bytes-hash-mismatch', 'bytesSha256 does not match the decoded bytes');
  }

  // Conservative page-object scan of the raw bytes (a LOWER bound only: object streams hide objects).
  const latin = buf.toString('latin1');
  if (/\/Encrypt(?![A-Za-z])/.test(latin)) fail('encrypted', 'an encrypted PDF cannot be supplied visually');
  const pageObjects = (latin.match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  if (raw.scan !== undefined && !(isPlain(raw.scan) && Object.keys(raw.scan).length === 1 && raw.scan.pageObjects === pageObjects)) {
    fail('scan-mismatch', 'scan does not match the bytes');
  }

  const pageCount = raw.pageCount;
  if (!Number.isInteger(pageCount) || pageCount < 1) fail('invalid-pages', 'pageCount must be a positive integer');
  if (pageCount > MEDIA_LIMITS.maxPagesPerDocument) fail('too-many-pages', 'the PDF has more pages than the supported visual limit');
  // Page objects in the raw bytes can exceed the page tree (orphaned or superseded pages), so a lower
  // stated pageCount is allowed and attributed as stated; the reservation still uses the larger number.
  // More page objects than the supported limit is refused, exactly as the browser refuses it.
  if (pageObjects > MEDIA_LIMITS.maxPagesPerDocument) fail('too-many-pages', 'the bytes contain more page objects than the supported visual limit');
  const pages = normalizePages(raw.pages, pageCount, fail);

  const tb = raw.textBinding;
  if (!isPlain(tb)) fail('invalid-text-binding', 'textBinding is required');
  for (const k of Object.keys(tb)) if (!['documentHash', 'extractor', 'relation'].includes(k)) fail('invalid-text-binding', 'textBinding has an unknown field');
  if (typeof ctx.documentHash !== 'string' || tb.documentHash !== ctx.documentHash) {
    fail('text-binding-mismatch', 'the media is bound to a different canonical text than this document');
  }
  if (tb.relation !== undefined && tb.relation !== MEDIA_TEXT_RELATION) fail('invalid-text-binding', 'unsupported textBinding relation');
  let extractor = tb.extractor === undefined ? null : tb.extractor;
  if (extractor !== null) {
    if (!isPlain(extractor) || typeof extractor.name !== 'string' || typeof extractor.version !== 'string'
      || extractor.name.length < 1 || extractor.name.length > 64 || extractor.version.length < 1 || extractor.version.length > 64
      || Object.keys(extractor).length !== 2) {
      fail('invalid-text-binding', 'extractor must be null or {name, version}');
    }
    extractor = { name: extractor.name, version: extractor.version };
  }

  const prov = ctx.provenance;
  if (isPlain(prov)) {
    if (prov.editedAfterImport === true) fail('text-edited', 'the document text was edited after import; its original bytes no longer describe it');
    const ev = isPlain(prov.extraction) ? prov.extraction : isPlain(prov.extractionSummary) ? prov.extractionSummary : null;
    if (ev !== null && typeof ev.sourceBytesSha256 === 'string' && ev.sourceBytesSha256 !== raw.bytesSha256) {
      fail('provenance-bytes-mismatch', 'the extraction provenance names different original bytes');
    }
  }

  const coverage = { pagesSupplied: pageCount, pagesTotal: pageCount, complete: true };
  if (raw.coverage !== undefined && canon(raw.coverage) !== canon(coverage)) fail('coverage-mismatch', 'coverage does not match the supplied pages');

  const rec = {
    schema: MEDIA_SCHEMA,
    kind: MEDIA_KIND_PDF,
    mediaType: 'application/pdf',
    dataBase64: b64,
    bytesSha256: raw.bytesSha256,
    byteLength: buf.length,
    route: MEDIA_ROUTE_NATIVE_PDF,
    pageCount,
    pages,
    scan: { pageObjects },
    coverage,
    textBinding: { documentHash: ctx.documentHash, extractor, relation: MEDIA_TEXT_RELATION },
  };
  const identity = mediaIdentityOf(rec);
  if (raw.identity !== undefined && raw.identity !== identity) fail('identity-mismatch', 'media identity does not match its fields');
  rec.identity = identity;
  return deepFreeze(rec);
}

/** The record without its bytes, for envelopes and local saves. It never claims the bytes are included. */
export function publicMedia(m) {
  const { dataBase64: _bytes, ...rest } = m;
  return JSON.parse(JSON.stringify({ ...rest, retention: { dataIncluded: false } }));
}

/**
 * Informational page bound for one media record: { pagesBound } = the largest of the stated page count,
 * the page objects found in the bytes and a bytes-per-page floor. It says nothing about billed tokens;
 * the token reservation for visual input is visual-bound.mjs (context-window basis or refusal).
 */
export function mediaTokensUpperBound(m) {
  const pagesBound = Math.max(
    m.pageCount,
    m.scan && Number.isInteger(m.scan.pageObjects) ? m.scan.pageObjects : 0,
    Math.ceil(m.byteLength / MEDIA_LIMITS.bytesPerPageFloor),
  );
  return { pagesBound };
}

/** Whole-dossier limits over normalised records. Throws MediaError. */
export function assertMediaTotals(documents) {
  let n = 0;
  let bytes = 0;
  let pages = 0;
  for (const d of documents) {
    if (!d.media) continue;
    n += 1;
    bytes += d.media.byteLength;
    pages += d.media.pageCount;
  }
  if (n > MEDIA_LIMITS.maxMediaDocuments) throw new MediaError('too-many-media-documents', 'too many documents carry original visual bytes');
  if (bytes > MEDIA_LIMITS.maxTotalBytes) throw new MediaError('total-too-large', 'the original PDFs together exceed the supported visual size');
  if (pages > MEDIA_LIMITS.maxTotalPages) throw new MediaError('total-too-many-pages', 'the original PDFs together exceed the supported page limit');
}

/**
 * Early admission estimate of the provider request size for a dossier with media. The provider adapter
 * measures the real serialized request before any dispatch and stays authoritative.
 */
export function estimateMediaWireBytes(documents) {
  let text = 0;
  let b64 = 0;
  for (const d of documents) {
    text += Buffer.byteLength(d.text, 'utf8');
    if (d.provenance !== undefined) text += Buffer.byteLength(JSON.stringify(d.provenance), 'utf8');
    if (d.media) b64 += d.media.dataBase64.length;
  }
  return Math.ceil(text * MEDIA_LIMITS.wireEscapeFactor) + b64 + MEDIA_LIMITS.wireSlackBytes;
}
