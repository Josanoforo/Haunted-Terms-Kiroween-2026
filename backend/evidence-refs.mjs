// Compact, host-verified evidence references.
//
// A model that must hand-copy {documentId, version, hash, start, end, literal} for every citation sometimes
// miscounts an offset, drops the version or hash, or emits a placeholder. Every one of those makes an otherwise
// good claim structurally invalid, and one invalid input claim keeps every later stage "partial". This module lets
// a stage cite more compactly and puts the exact-copy work on the host, without ever weakening what a citation is:
//
//   {documentId?, literal}   a LOCATOR. The literal is the model's verbatim quotation. When it occurs exactly once
//                            (in the named document, or in the whole dossier when none is named) the host fills in
//                            version, hash, start and end from the current sources. A literal that is absent,
//                            occurs more than once, or whose stated version/hash disagrees with the current source
//                            is left exactly as given and reported; the host never guesses among occurrences.
//   {ref}                    a REFERENCE to a span the host itself supplied in a typed stage input (a relation
//                            candidate passage, or the cited text of a proposition). The host replaces it by those
//                            exact spans, re-checked against the current sources.
//
// Never done here: no fuzzy or whitespace-insensitive matching, no filling of an empty or placeholder literal, no
// change to an entry that already resolves, no change to page evidence, no judgment of meaning. What the host did is
// recorded in the stage record (`evidenceReferences`), so a reader can tell a host-completed citation from one the
// model copied itself. Pure and synchronous.

import { resolveSpan } from './source-dossier.mjs'
import { EVIDENCE_SLOT_KEYS, isPageEvidence } from './visual-evidence.mjs'

export const EVIDENCE_REF_POLICY = 'ht-evidence-refs/1'

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNonEmptyString = (v) => typeof v === 'string' && v !== ''

const plain = (s) => ({ documentId: s.documentId, version: s.version, hash: s.hash, start: s.start, end: s.end, literal: s.literal })

function put(target, key, value) {
  // A model-chosen key such as "__proto__" must stay an own data property.
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
}

/**
 * Spans the host supplied in a relation-style input, by the identifier the model sees: a candidate id names the
 * candidate's passage, a proposition ref names the proposition's resolved text spans.
 * @param {{propositions?: object[], candidates?: object[]}} input
 * @returns {Map<string, object[]>}
 */
export function buildEvidenceCatalog(input) {
  const catalog = new Map()
  if (!isObject(input)) return catalog
  for (const c of Array.isArray(input.candidates) ? input.candidates : []) {
    if (isObject(c) && isNonEmptyString(c.candidateId) && isObject(c.passage)) catalog.set(c.candidateId, [plain(c.passage)])
  }
  for (const p of Array.isArray(input.propositions) ? input.propositions : []) {
    if (!isObject(p) || !isNonEmptyString(p.ref) || catalog.has(p.ref)) continue
    const spans = (Array.isArray(p.evidence) ? p.evidence : []).filter((e) => isObject(e) && e.status === 'resolved' && e.kind === 'span').map(plain)
    if (spans.length > 0) catalog.set(p.ref, spans)
  }
  return catalog
}

function tryResolve(dossier, entry) {
  try {
    return resolveSpan(dossier, entry)
  } catch (e) {
    return { status: 'unavailable', reason: String(e?.message ?? e) }
  }
}

/** Positions (UTF-16) of `literal` in `text`; stops after `limit` so a pathological quote stays cheap. */
function positions(text, literal, limit = 2) {
  const found = []
  let at = text.indexOf(literal)
  while (at !== -1 && found.length < limit) {
    found.push(at)
    at = text.indexOf(literal, at + 1)
  }
  return found
}

/**
 * Normalize every evidence list of a stage output (any depth) before validation.
 * @param {object} dossier
 * @param {unknown} output the parsed stage output (not modified)
 * @param {{catalog?: Map<string, object[]>}} [options]
 * @returns {{output: unknown, record: object|null, issues: {code: string, message: string}[]}}
 */
export function normalizeEvidenceRefs(dossier, output, options = {}) {
  const catalog = options.catalog instanceof Map ? options.catalog : new Map()
  const record = { policy: EVIDENCE_REF_POLICY, located: [], expanded: [], unresolved: [] }
  const issues = []

  function locate(entry, path) {
    const literal = entry.literal
    if (!isNonEmptyString(literal)) {
      record.unresolved.push({ path, code: 'evidence-literal-empty' })
      return entry
    }
    const named = isNonEmptyString(entry.documentId)
    const docs = named ? dossier.documents.filter((d) => d.id === entry.documentId) : dossier.documents
    if (named && docs.length === 0) return entry // the validator reports the unknown document
    // A stated version or hash that is not the current one is a stale citation, never a typo to repair.
    if (docs.length === 1 && ((isNonEmptyString(entry.version) && entry.version !== docs[0].version) || (isNonEmptyString(entry.hash) && entry.hash !== docs[0].hash))) return entry
    const hits = []
    for (const d of docs) for (const start of positions(d.text, literal, 2)) hits.push({ doc: d, start })
    if (hits.length === 0) {
      record.unresolved.push({ path, code: 'evidence-literal-not-found', documentId: named ? entry.documentId : null })
      return entry
    }
    if (hits.length > 1) {
      const where = named ? `document "${entry.documentId}"` : 'the supplied documents'
      record.unresolved.push({ path, code: 'evidence-locator-ambiguous', documentId: named ? entry.documentId : null })
      issues.push({ code: 'evidence-locator-ambiguous', message: `${path}: the quoted text occurs more than once in ${where}; the host did not choose an occurrence. Give start and end.` })
      return entry
    }
    const { doc, start } = hits[0]
    const span = { ...entry, documentId: doc.id, version: doc.version, hash: doc.hash, start, end: start + literal.length, literal }
    if (tryResolve(dossier, span).status !== 'resolved') {
      record.unresolved.push({ path, code: 'evidence-literal-not-locatable', documentId: doc.id })
      return entry
    }
    const hadOffsets = Number.isSafeInteger(entry.start) && Number.isSafeInteger(entry.end)
    record.located.push({ path, documentId: doc.id, start, end: span.end, reason: hadOffsets ? 'offsets-corrected' : 'offsets-absent' })
    return span
  }

  function expandList(list, path) {
    const out = []
    list.forEach((entry, i) => {
      const at = `${path}[${i}]`
      if (!isObject(entry) || isPageEvidence(entry)) return void out.push(entry)
      if (isNonEmptyString(entry.ref) && entry.literal === undefined && entry.start === undefined && entry.end === undefined) {
        const spans = catalog.get(entry.ref)
        const good = spans === undefined ? [] : spans.filter((s) => tryResolve(dossier, s).status === 'resolved')
        if (good.length === 0) {
          record.unresolved.push({ path: at, code: 'evidence-ref-unknown', ref: entry.ref.slice(0, 120) })
          issues.push({ code: 'evidence-ref-unknown', message: `${at}: "${entry.ref.slice(0, 120)}" does not name a span this stage was given; cite the text itself` })
          return void out.push(entry)
        }
        record.expanded.push({ path: at, ref: entry.ref, spans: good.length })
        for (const s of good) out.push({ ...s })
        return
      }
      if (tryResolve(dossier, entry).status === 'resolved') return void out.push(entry)
      out.push(locate(entry, at))
    })
    return out
  }

  function walk(value, path) {
    if (Array.isArray(value)) return value.map((v, i) => walk(v, `${path}[${i}]`))
    if (!isObject(value)) return value
    const copy = {}
    for (const [k, v] of Object.entries(value)) {
      put(copy, k, EVIDENCE_SLOT_KEYS.includes(k) && Array.isArray(v) ? expandList(v, `${path}.${k}`) : walk(v, `${path}.${k}`))
    }
    return copy
  }

  const next = walk(output, '$')
  const used = record.located.length + record.expanded.length + record.unresolved.length > 0
  return { output: next, record: used ? record : null, issues }
}
