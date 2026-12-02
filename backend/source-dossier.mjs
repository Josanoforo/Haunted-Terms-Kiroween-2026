// Immutable source dossier and exact evidence tools (K15 S1).
//
// Pure, synchronous, dependency-free (node:crypto only). No network, file or
// environment access. Callable from backend jobs and model source tools.
//
// Offsets are JavaScript UTF-16 code-unit offsets, half-open [start, end).
// Document hash = SHA-256 (hex) of the UTF-8 bytes of the exact text. Note: a
// text containing lone surrogates is encoded by UTF-8 as U+FFFD, so such
// texts hash like their replacement-character form; spans are still verified
// against the exact original string, never against the hash alone.

import { createHash } from 'node:crypto';
import { MediaError, assertMediaTotals, normalizeMedia } from './source-media.mjs';

/** Dossiers produced by createDossier; anything else is rejected. */
const KNOWN_DOSSIERS = new WeakSet();

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

/** Deep-copy a JSON-safe value (frozen). Throws TypeError if not JSON-safe. */
function copyJson(value, path) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError(`${path}: non-finite number is not JSON-safe`);
    return value;
  }
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item, i) => copyJson(item, `${path}[${i}]`)));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === '__proto__') throw new TypeError(`${path}: forbidden key __proto__`);
      out[key] = copyJson(value[key], `${path}.${key}`);
    }
    return Object.freeze(out);
  }
  throw new TypeError(`${path}: value is not JSON-safe`);
}

/**
 * Build an immutable dossier.
 * Input documents: { id, title, text, version?, provenance? }.
 * Throws TypeError on malformed input, empty or duplicate ids.
 */
export function createDossier(input) {
  if (!isPlainObject(input) || !Array.isArray(input.documents)) {
    throw new TypeError('createDossier requires { documents: [...] }');
  }
  if (input.documents.length === 0) {
    throw new TypeError('createDossier requires at least one document');
  }
  const seen = new Set();
  const documents = input.documents.map((raw, i) => {
    const where = `documents[${i}]`;
    if (!isPlainObject(raw)) throw new TypeError(`${where}: document must be an object`);
    const { id, title, text, version, provenance, media } = raw;
    if (!isNonEmptyString(id)) throw new TypeError(`${where}: id must be a non-empty string`);
    if (seen.has(id)) throw new TypeError(`${where}: duplicate document id ${JSON.stringify(id)}`);
    seen.add(id);
    if (!isNonEmptyString(title)) throw new TypeError(`${where}: title must be a non-empty string`);
    if (typeof text !== 'string') throw new TypeError(`${where}: text must be a string`);
    if (version !== undefined && !isNonEmptyString(version)) {
      throw new TypeError(`${where}: version, when given, must be a non-empty string`);
    }
    if (provenance !== undefined && !isPlainObject(provenance)) {
      throw new TypeError(`${where}: provenance, when given, must be a plain JSON object`);
    }
    const hash = sha256Hex(text);
    const doc = {
      id,
      title,
      text,
      length: text.length,
      hash,
      version: version === undefined ? hash : version,
    };
    if (provenance !== undefined) doc.provenance = copyJson(provenance, `${where}.provenance`);
    if (media !== undefined) {
      // Original visual bytes: re-verified against THIS document's text hash and provenance; nothing the
      // caller labelled is trusted (see source-media.mjs).
      try {
        doc.media = normalizeMedia(media, { documentHash: hash, provenance: doc.provenance });
      } catch (e) {
        if (e instanceof MediaError && e.at === undefined) throw new MediaError(e.code, e.message, where);
        throw e;
      }
    }
    return Object.freeze(doc);
  });
  assertMediaTotals(documents);

  // Identity binds order, ids, titles, versions and content hashes. A document with original visual
  // bytes also binds the media identity; a document without it keeps the identity it always had.
  const identity = sha256Hex(
    JSON.stringify([
      'ht-dossier/1',
      documents.map((d) => (d.media ? [d.id, d.title, d.version, d.hash, d.media.identity] : [d.id, d.title, d.version, d.hash])),
    ]),
  );
  const dossier = Object.freeze({ identity, documents: Object.freeze(documents) });
  KNOWN_DOSSIERS.add(dossier);
  return dossier;
}

function assertDossier(dossier) {
  if (dossier === null || typeof dossier !== 'object' || !KNOWN_DOSSIERS.has(dossier)) {
    throw new TypeError('dossier must be created by createDossier');
  }
}

function makeSpan(doc, start, end) {
  return Object.freeze({
    documentId: doc.id,
    version: doc.version,
    hash: doc.hash,
    start,
    end,
    literal: doc.text.slice(start, end),
  });
}

function isHigh(c) {
  return c >= 0xd800 && c <= 0xdbff;
}
function isLow(c) {
  return c >= 0xdc00 && c <= 0xdfff;
}

function unavailable(reason) {
  return Object.freeze({ status: 'unavailable', reason });
}

/**
 * Verify a span against the exact current source.
 * Returns { status: 'resolved', span } or { status: 'unavailable', reason }.
 * Throws only when the dossier itself is not a createDossier product.
 */
export function resolveSpan(dossier, span) {
  assertDossier(dossier);
  if (span === null || typeof span !== 'object' || Array.isArray(span)) {
    return unavailable('span must be an object');
  }
  const { documentId, version, hash, start, end, literal } = span;
  if (!isNonEmptyString(documentId)) return unavailable('span.documentId must be a non-empty string');
  if (!isNonEmptyString(version)) return unavailable('span.version must be a non-empty string');
  if (!isNonEmptyString(hash)) return unavailable('span.hash must be a non-empty string');
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) {
    return unavailable('span.start and span.end must be integers');
  }
  if (typeof literal !== 'string' || literal.length === 0) {
    return unavailable('span.literal must be a non-empty string');
  }
  const doc = dossier.documents.find((d) => d.id === documentId);
  if (!doc) return unavailable(`document ${JSON.stringify(documentId)} is not in the dossier`);
  if (doc.version !== version) {
    return unavailable(`version mismatch for ${JSON.stringify(documentId)}: span is stale or from another version`);
  }
  if (doc.hash !== hash) {
    return unavailable(`hash mismatch for ${JSON.stringify(documentId)}: source content differs`);
  }
  if (start < 0 || end <= start || end > doc.text.length) {
    return unavailable(`offsets [${start}, ${end}) are outside the document (length ${doc.text.length})`);
  }
  if (isLow(doc.text.charCodeAt(start)) && start > 0 && isHigh(doc.text.charCodeAt(start - 1))) {
    return unavailable('span start splits a surrogate pair');
  }
  if (end < doc.text.length && isLow(doc.text.charCodeAt(end)) && isHigh(doc.text.charCodeAt(end - 1))) {
    return unavailable('span end splits a surrogate pair');
  }
  if (doc.text.slice(start, end) !== literal) {
    return unavailable('literal does not match the source text at these offsets');
  }
  return Object.freeze({ status: 'resolved', span: makeSpan(doc, start, end) });
}

/**
 * Literal, case-sensitive search (no regex, no normalization). Returns a
 * frozen array of source-bound spans in dossier document order, then source
 * offset order. Overlapping occurrences are all reported. If documentId is
 * given, only that document is searched. An unknown documentId means the
 * requested scope is unavailable (nothing was inspected), so it throws; it is
 * never reported as [] (zero matches), which is reserved for an inspected
 * document that contains no match.
 * Throws TypeError on a bad dossier, empty/non-string query, a bad documentId,
 * or a documentId that is not in the dossier.
 */
export function search(dossier, options) {
  assertDossier(dossier);
  if (options === null || typeof options !== 'object') {
    throw new TypeError('search requires { query, documentId? }');
  }
  const { query, documentId } = options;
  if (!isNonEmptyString(query)) throw new TypeError('query must be a non-empty string');
  if (documentId !== undefined && !isNonEmptyString(documentId)) {
    throw new TypeError('documentId, when given, must be a non-empty string');
  }
  if (documentId !== undefined && !dossier.documents.some((d) => d.id === documentId)) {
    throw new TypeError(
      `documentId ${JSON.stringify(documentId)} is not in the dossier; the requested search scope is unavailable (not zero matches)`,
    );
  }
  const out = [];
  for (const doc of dossier.documents) {
    if (documentId !== undefined && doc.id !== documentId) continue;
    let from = 0;
    for (;;) {
      const at = doc.text.indexOf(query, from);
      if (at === -1) break;
      const end = at + query.length;
      const splits =
        (isLow(doc.text.charCodeAt(at)) && at > 0 && isHigh(doc.text.charCodeAt(at - 1))) ||
        (end < doc.text.length && isLow(doc.text.charCodeAt(end)) && isHigh(doc.text.charCodeAt(end - 1)));
      if (!splits) out.push(makeSpan(doc, at, end));
      from = at + 1;
    }
  }
  return Object.freeze(out);
}

function targetRef(doc) {
  return Object.freeze({ documentId: doc.id, title: doc.title, version: doc.version, hash: doc.hash });
}

/**
 * Resolve a reference made at a verified origin span to a document in the
 * dossier, by exact id or exact title (exactly one of the two).
 * Statuses: resolved | missing | ambiguous | unavailable (invalid origin or
 * invalid request). Never picks among duplicate titles and never infers
 * precedence from document order.
 */
export function followReference(dossier, request) {
  assertDossier(dossier);
  if (request === null || typeof request !== 'object') {
    return unavailable('request must be an object');
  }
  const { sourceSpan, targetDocumentId, targetTitle } = request;
  const origin = resolveSpan(dossier, sourceSpan);
  if (origin.status !== 'resolved') {
    return unavailable(`origin span is not verified: ${origin.reason}`);
  }
  const hasId = targetDocumentId !== undefined;
  const hasTitle = targetTitle !== undefined;
  if (hasId === hasTitle) {
    return unavailable('provide exactly one of targetDocumentId or targetTitle');
  }
  if (hasId) {
    if (!isNonEmptyString(targetDocumentId)) return unavailable('targetDocumentId must be a non-empty string');
    const doc = dossier.documents.find((d) => d.id === targetDocumentId);
    if (!doc) {
      return Object.freeze({
        status: 'missing',
        origin: origin.span,
        reason: `no document with id ${JSON.stringify(targetDocumentId)} in the dossier`,
      });
    }
    return Object.freeze({ status: 'resolved', origin: origin.span, target: targetRef(doc) });
  }
  if (!isNonEmptyString(targetTitle)) return unavailable('targetTitle must be a non-empty string');
  const matches = dossier.documents.filter((d) => d.title === targetTitle);
  if (matches.length === 0) {
    return Object.freeze({
      status: 'missing',
      origin: origin.span,
      reason: `no document titled ${JSON.stringify(targetTitle)} in the dossier`,
    });
  }
  if (matches.length > 1) {
    return Object.freeze({
      status: 'ambiguous',
      origin: origin.span,
      reason: `${matches.length} documents share the title ${JSON.stringify(targetTitle)}`,
      candidates: Object.freeze(matches.map(targetRef)),
    });
  }
  return Object.freeze({ status: 'resolved', origin: origin.span, target: targetRef(matches[0]) });
}
