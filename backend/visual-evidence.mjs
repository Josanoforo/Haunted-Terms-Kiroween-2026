// Attributable page evidence from the ORIGINAL PDF bytes of a source (K15 SM5b).
//
// Pure, synchronous, dependency-free apart from ./source-dossier.mjs. No network, file or environment access.
//
// Why this exists. A source document may carry its original PDF bytes (source-media.mjs, SM5a). The provider
// sees the rendered pages through a native document block. Some meaning can be visible on a page without a
// faithful span of the canonical extracted text (a scanned-in table, a stamp, a footnote the text layer lost
// or reordered). This module lets a model cite that page, and lets the host check ONLY the real associations.
//
// A page evidence reference is an ADDITIVE evidence entry. It may appear wherever a source span may appear
// (claim supporting/counter evidence, interpretation evidence, qualifiers, applicability, assessments,
// disputes, resolutions, inventory observations). Source spans are unchanged and are never produced by this
// module: a page reference never carries UTF-16 offsets or a literal quote.
//
//   {
//     kind: 'page-evidence',                       required
//     documentId, version, hash,                   required: the canonical text identity of the document
//     mediaIdentity, bytesSha256,                  required: the original byte / media identity
//     page: integer >= 1,                          required: page number in the PDF page order
//     observation: string,                         required: what the model sees on that page (model-attributed
//                                                  visible transcription or meaning; never host-verified)
//     relationToText?: string,                     optional, open vocabulary (e.g. the model says the visible
//                                                  page and the extracted text agree / differ / has no counterpart)
//     region?: { space, box:[x0,y0,x1,y1], approximate:true, note? },
//                                                  optional. `space` names the coordinate space the MODEL used
//                                                  ('page-fraction' = 0..1 from the top-left corner of the
//                                                  rendered page; 'pdf-user-space' = the page `view` units; any
//                                                  other non-empty label is kept as stated). The region is ALWAYS
//                                                  approximate and is never converted or checked against pixels.
//     ...                                          unknown fields are kept verbatim
//   }
//
// What the host verifies (and only this): the reference names a document of the dossier at the supplied
// version and text hash; that document really carries retained original bytes; the media identity and the byte
// SHA-256 are those retained bytes; the page number lies within the stated page count; the optional region is
// well formed and marked approximate. Page metadata (count, view, rotation, size) comes from client
// extraction plus a server raw-object LOWER-BOUND scan, not a full independent PDF parse.
//
// What the host does NOT verify: the rendered pixels, that the observation matches the page, that the visible
// page and the extracted text agree or which prevails, that a region contains what the model says, or any
// legal meaning. Those stay model-attributed. A page reference is never literal verified text.

import { resolveSpan } from './source-dossier.mjs'

export const PAGE_EVIDENCE_KIND = 'page-evidence'
export const PAGE_EVIDENCE_SCHEMA = 'ht-page-evidence/1'
export const VISUAL_EVIDENCE_POLICY = 'ht-visual-evidence/1'
export const VISUAL_EVIDENCE_RECORD_SCHEMA = 'ht-visual-evidence-record/1'

/** Where evidence entries live inside a stage output (used only to tell validated slots from free-form fields). */
export const EVIDENCE_SLOT_KEYS = Object.freeze(['supportingEvidence', 'counterEvidence', 'evidence'])

const MAX_OBSERVATION_CHARS = 4000
const MAX_REFERENCES_LISTED = 200
const MAX_WALK_NODES = 50_000
const MAX_WALK_DEPTH = 40
const SHA256_RE = /^[0-9a-f]{64}$/
// A page reference must not look like a verified text span.
const TEXT_SPAN_FIELDS = ['start', 'end', 'literal']

/** What the host checked and what it did not, attached to every resolved page reference. */
const VERIFICATION = Object.freeze({
  level: 'identity-and-page-range',
  hostChecked: Object.freeze([
    'document-id',
    'document-version',
    'canonical-text-hash',
    'original-bytes-sha256',
    'media-identity',
    'page-within-stated-page-count',
    'region-shape',
  ]),
  notChecked: Object.freeze([
    'rendered-pixels',
    'observation-matches-page',
    'visible-page-and-extracted-text-agreement',
    'region-contents',
    'page-metadata-exactness',
    'legal-meaning',
  ]),
  pageMetadata: 'client-extracted; page count lower-bounded by a server raw-object scan; not a full independent PDF parse',
  observation: 'model-attributed',
  region: 'model-attributed and approximate; no provider-to-PDF transform is applied',
  literalText: false,
})

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
const isFiniteNum = (v) => typeof v === 'number' && Number.isFinite(v)

const unavailable = (reason) => Object.freeze({ status: 'unavailable', reason })

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const k of Object.keys(v)) deepFreeze(v[k])
  }
  return v
}

/** true when the value is shaped as a page evidence reference (it still has to resolve). */
export function isPageEvidence(v) {
  return isObject(v) && v.kind === PAGE_EVIDENCE_KIND
}

function assertDossier(dossier) {
  // resolveSpan asserts the dossier is a createDossier product (throws otherwise).
  resolveSpan(dossier, null)
}

function regionProblem(region) {
  if (!isObject(region)) return 'region must be an object { space, box, approximate }'
  if (!nonEmpty(region.space) || region.space.length > 64) return 'region.space must name the coordinate space (non-empty string, at most 64 characters)'
  if (!Array.isArray(region.box) || region.box.length !== 4 || !region.box.every(isFiniteNum)) return 'region.box must be four finite numbers [x0, y0, x1, y1]'
  if (region.box.some((n) => Math.abs(n) > 1_000_000)) return 'region.box values are out of range'
  if (region.approximate !== true) return 'region.approximate must be true: the host cannot verify an exact region'
  if (region.note !== undefined && typeof region.note !== 'string') return 'region.note must be a string'
  if (region.space === 'page-fraction') {
    const [x0, y0, x1, y1] = region.box
    if ([x0, y0, x1, y1].some((n) => n < 0 || n > 1) || !(x1 > x0) || !(y1 > y0)) {
      return "region.box in space 'page-fraction' must satisfy 0 <= x0 < x1 <= 1 and 0 <= y0 < y1 <= 1"
    }
  }
  return null
}

/**
 * Resolve a page evidence reference against the current dossier.
 * Returns { status:'resolved', page } or { status:'unavailable', reason }. Stale, wrong or unretained
 * identities and invalid page/region associations are 'unavailable' (never repaired). Throws only when the
 * dossier is not a createDossier product.
 */
export function resolvePageEvidence(dossier, ref) {
  assertDossier(dossier)
  if (!isPageEvidence(ref)) return unavailable(`page evidence must be an object with kind '${PAGE_EVIDENCE_KIND}'`)
  for (const f of ['documentId', 'version', 'hash', 'mediaIdentity']) {
    if (!nonEmpty(ref[f])) return unavailable(`page evidence ${f} must be a non-empty string`)
  }
  if (typeof ref.bytesSha256 !== 'string' || !SHA256_RE.test(ref.bytesSha256)) return unavailable('page evidence bytesSha256 must be a SHA-256 hex string')
  if (!Number.isSafeInteger(ref.page) || ref.page < 1) return unavailable('page evidence page must be an integer >= 1')
  if (!nonEmpty(ref.observation)) return unavailable('page evidence needs a non-empty observation (what the model sees on that page)')
  if (ref.observation.length > MAX_OBSERVATION_CHARS) return unavailable(`page evidence observation is longer than ${MAX_OBSERVATION_CHARS} characters`)
  if (ref.relationToText !== undefined && typeof ref.relationToText !== 'string') return unavailable('page evidence relationToText must be a string')
  for (const f of TEXT_SPAN_FIELDS) {
    if (ref[f] !== undefined) return unavailable(`page evidence cannot carry '${f}': it is not a text span; cite a text span separately when one exists`)
  }
  if (ref.verification !== undefined) return unavailable("page evidence cannot carry 'verification': it is assigned by the host")
  if (ref.region !== undefined) {
    const why = regionProblem(ref.region)
    if (why !== null) return unavailable(`page evidence ${why}`)
  }

  const doc = dossier.documents.find((d) => d.id === ref.documentId)
  if (!doc) return unavailable(`document ${JSON.stringify(ref.documentId)} is not in the dossier`)
  if (doc.version !== ref.version) return unavailable(`version mismatch for ${JSON.stringify(ref.documentId)}: page evidence is stale or from another version`)
  if (doc.hash !== ref.hash) return unavailable(`hash mismatch for ${JSON.stringify(ref.documentId)}: canonical text differs`)
  const media = doc.media
  if (media === undefined) return unavailable(`document ${JSON.stringify(ref.documentId)} has no retained original visual bytes`)
  if (media.identity !== ref.mediaIdentity) return unavailable(`media identity mismatch for ${JSON.stringify(ref.documentId)}: the original bytes differ (stale or wrong original)`)
  if (media.bytesSha256 !== ref.bytesSha256) return unavailable(`original byte hash mismatch for ${JSON.stringify(ref.documentId)}`)
  if (ref.page > media.pageCount) return unavailable(`page ${ref.page} is outside the ${media.pageCount} stated page(s) of ${JSON.stringify(ref.documentId)}`)
  const meta = Array.isArray(media.pages) ? media.pages[ref.page - 1] : undefined

  const page = {
    schema: PAGE_EVIDENCE_SCHEMA,
    kind: PAGE_EVIDENCE_KIND,
    documentId: doc.id,
    version: doc.version,
    hash: doc.hash,
    mediaIdentity: media.identity,
    bytesSha256: media.bytesSha256,
    pageNumber: ref.page,
    pageCount: media.pageCount,
    pageMetadata: {
      attribution: 'client-extracted',
      view: meta && Array.isArray(meta.view) ? [...meta.view] : null,
      rotation: meta ? meta.rotation : null,
      width: meta ? meta.width : null,
      height: meta ? meta.height : null,
      scanPageObjectsLowerBound: media.scan && Number.isInteger(media.scan.pageObjects) ? media.scan.pageObjects : null,
    },
    observation: ref.observation,
    ...(typeof ref.relationToText === 'string' ? { relationToText: ref.relationToText } : {}),
    ...(ref.region !== undefined ? { region: { space: ref.region.space, box: [...ref.region.box], approximate: true, ...(typeof ref.region.note === 'string' ? { note: ref.region.note } : {}) } } : {}),
    verification: VERIFICATION,
  }
  return Object.freeze({ status: 'resolved', page: deepFreeze(page) })
}

/**
 * Resolve ONE evidence entry: a text span (exactly as resolveSpan does, unchanged) or a page evidence reference.
 * Resolved: { status:'resolved', kind:'span'|'page', documentId, span? | page? }. Otherwise { status:'unavailable', reason }.
 */
export function resolveEvidence(dossier, entry) {
  if (isPageEvidence(entry)) {
    const r = resolvePageEvidence(dossier, entry)
    return r.status === 'resolved' ? Object.freeze({ status: 'resolved', kind: 'page', documentId: r.page.documentId, page: r.page }) : r
  }
  const r = resolveSpan(dossier, entry)
  return r.status === 'resolved' ? Object.freeze({ status: 'resolved', kind: 'span', documentId: r.span.documentId, span: r.span }) : r
}

function canonicalText(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalText).join(',')}]`
  if (isObject(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalText(v[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/**
 * Location key of an evidence entry (used to notice dropped evidence). A span is keyed exactly as before
 * (document, hash, start, end); a page reference by document, media identity, page and region.
 */
export function evidenceKey(entry) {
  if (isPageEvidence(entry)) {
    return `page|${entry.documentId}|${entry.mediaIdentity}|${entry.page}|${entry.region === undefined ? '' : canonicalText(entry.region)}`
  }
  return isObject(entry) ? `${entry.documentId}|${entry.hash}|${entry.start}|${entry.end}` : canonicalText(entry)
}

/**
 * Every page evidence reference found anywhere in a stage output (including unknown, free-form fields),
 * resolved against the dossier. Returns null when the dossier carries no original bytes and the output
 * cites no page (text-only stages keep their previous shape). `unresolvedOutsideSlots` lists references that
 * did not resolve AND sit in a place the stage validators do not inspect (their issue is added by the caller;
 * references in the validated evidence slots already produced a structural issue there).
 */
export function summarizeVisualEvidence(dossier, output) {
  assertDossier(dossier)
  const originals = dossier.documents
    .filter((d) => d.media !== undefined)
    .map((d) => ({ documentId: d.id, mediaIdentity: d.media.identity, bytesSha256: d.media.bytesSha256, pageCount: d.media.pageCount }))
  const found = []
  let nodes = 0
  let walkTruncated = false
  const walk = (value, path, inSlot, depth) => {
    if (walkTruncated) return
    if (++nodes > MAX_WALK_NODES || depth > MAX_WALK_DEPTH) {
      walkTruncated = true
      return
    }
    if (Array.isArray(value)) {
      value.forEach((x, i) => walk(x, `${path}[${i}]`, inSlot, depth + 1))
    } else if (isObject(value)) {
      if (isPageEvidence(value)) {
        found.push({ path, inSlot, ref: value })
        return
      }
      for (const k of Object.keys(value)) walk(value[k], path === '' ? k : `${path}.${k}`, EVIDENCE_SLOT_KEYS.includes(k), depth + 1)
    }
  }
  walk(output, '', false, 0)
  if (originals.length === 0 && found.length === 0) return null

  const references = []
  const unresolvedOutsideSlots = []
  const pages = new Set()
  let resolved = 0
  let unresolved = 0
  for (const f of found) {
    let r
    try {
      r = resolvePageEvidence(dossier, f.ref)
    } catch (e) {
      r = unavailable(String(e && e.message ? e.message : e))
    }
    if (r.status === 'resolved') {
      resolved += 1
      pages.add(`${r.page.documentId}|${r.page.pageNumber}`)
    } else {
      unresolved += 1
      if (!f.inSlot) unresolvedOutsideSlots.push({ path: f.path, reason: r.reason })
    }
    if (references.length < MAX_REFERENCES_LISTED) {
      references.push({
        path: f.path,
        status: r.status,
        ...(r.status === 'resolved'
          ? { documentId: r.page.documentId, page: r.page.pageNumber, mediaIdentity: r.page.mediaIdentity, hasRegion: r.page.region !== undefined }
          : { documentId: typeof f.ref.documentId === 'string' ? f.ref.documentId.slice(0, 200) : null, page: Number.isSafeInteger(f.ref.page) ? f.ref.page : null, reason: r.reason }),
        inValidatedSlot: f.inSlot,
      })
    }
  }
  return {
    summary: {
      schema: VISUAL_EVIDENCE_RECORD_SCHEMA,
      policy: VISUAL_EVIDENCE_POLICY,
      semantic: 'model-attributed; the host checks document, version, text hash, original byte identity and page range only, never what a page shows',
      verification: JSON.parse(JSON.stringify(VERIFICATION)),
      originals,
      counts: { references: found.length, resolved, unresolved, distinctPages: pages.size },
      references,
      referencesTruncated: found.length > references.length || walkTruncated,
    },
    unresolvedOutsideSlots,
  }
}

/** Stage helper: attach the summary to a result object and add issues for unverifiable free-form references. Mutates `result`/`issues`. */
export function attachVisualEvidence(dossier, result, output, issues) {
  let s
  try {
    s = summarizeVisualEvidence(dossier, output)
  } catch (e) {
    issues.push({ code: 'visual-evidence-summary-failed', message: String(e && e.message ? e.message : e) })
    return
  }
  if (s === null) return
  result.visualEvidence = s.summary
  for (const u of s.unresolvedOutsideSlots) {
    issues.push({ code: 'visual-evidence-invalid', message: `${u.path}: ${u.reason}` })
  }
}
