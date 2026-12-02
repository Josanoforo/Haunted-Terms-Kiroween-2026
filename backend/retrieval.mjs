// Host-side candidate retrieval over the CURRENT sources (first vertical: rule/exception evidence candidates).
//
// Input: the proposition ledger (propositions.mjs) and the dossier. Output: a bounded list of CANDIDATE source
// passages for each anchored proposition, each one a verified span of the current sources with its provenance
// (which proposition asked, rank, score, matched terms, cues, which other propositions already cite that text),
// plus a trace that explains how the selection was made.
//
// What retrieval is: a deterministic lexical selection (BM25 over the passages of the supplied sources,
// accent- and case-insensitive; no language list, no domain table, no legal rule). It is evidence TRIAGE for a
// later model judgment.
//
// What retrieval is NOT, and the host never claims:
//   - A match (shared words, a shared number, a shared clause label) is not proof that two passages concern the
//     same actor, event, plan, service, version or time. Pure numbers carry no weight in the score.
//   - A candidate limit is not proof of absence: a passage that is not selected may still matter. The complete
//     sources and the source tools stay available to the stage that receives these candidates.
//   - Structural cues (connectives such as "except" / "salvo", a mention of the rule's clause label, an exception
//     the rule's own reading listed) only raise a candidate's rank. They are recorded as cues and decide nothing.
//
// Second lane (policy 2): explicit reference edges. Words alone lose a rule whose text points to an annex that
// regulates the same object in other words. So, besides BM25, the host looks INSIDE the exact spans a proposition
// cites for an explicit reference to a numbered or lettered part of the supplied sources ("Annex B", "Schedule 2",
// "Anexo A" ...), and resolves it to destinations in the CURRENT sources:
//   - the origin is the exact text of the reference (document, version, hash, offsets, literal), found by the
//     host in the cited span and re-resolved against the sources. A valid citation alone never proves that the
//     cited text mentions anything: the mention itself must be found at those offsets;
//   - a destination is a supplied document whose title carries the same label, or a passage that BEGINS with the
//     same label (a heading), taken up to the next heading of any such label. Case matters for single letters, so
//     "anexo a este contrato" is not a reference to Annex A;
//   - when several destinations carry the label the edge is recorded as ambiguous and EVERY destination (up to a
//     stated limit) contributes candidates; the host never picks one, and never certifies that the destination
//     covers the same actor, event, plan, service, version or period. A label with no destination is recorded as
//     unresolved, never as "no exception";
//   - inside a destination, passages are taken by lexical score and then document order, up to stated limits. The
//     trace says which edges were found, how each resolved, how many passages were taken and how many were left out.
// The label vocabulary is structural (names of parts of a document), not a domain vocabulary. Reference candidates
// are in addition to, never instead of, the lexical candidates.
//
// Pure and synchronous: no network, file or environment access.

import { resolveSpan } from './source-dossier.mjs';
import { digestOf } from './propositions.mjs';

export const RETRIEVAL_POLICY_ID = 'ht-passage-retrieval/2';
export const RETRIEVAL_METHOD = 'lexical-bm25-over-source-passages+explicit-reference-edges';
export const REFERENCE_POLICY_ID = 'ht-reference-edges/2';

export const RETRIEVAL_LIMITS = Object.freeze({
  /** A passage never exceeds this many UTF-16 units; longer lines are split at sentence / whitespace boundaries. */
  maxPassageChars: 700,
  /** A line shorter than this (a heading) is joined with the next line when the result still fits. */
  minHeadingChars: 25,
  /** At most this many passages are indexed per dossier (the rest is counted as not indexed). */
  maxPassages: 6000,
  /** Anchored propositions used as queries. */
  maxQueries: 24,
  /** Candidates kept per query before the global budget. */
  perQuery: 4,
  /** Global budget: pairs (query, passage) and total candidate literal length. */
  maxPairs: 60,
  maxLiteralChars: 60000,
  /** A candidate needs at least this many distinct matching terms (or an explicit structural cue). */
  minMatchedTerms: 2,
  maxQueryTerms: 60,
  maxMatchedTermsListed: 12,
  /** Explicit reference edges looked for per proposition (in the order they appear in the cited spans). */
  maxReferencesPerQuery: 6,
  /** References found in a sentence separate from the rule's cited text, linked by an explicit clause mention. */
  maxLinkedReferencesPerQuery: 4,
  /** Abstentions of that lane listed per proposition (all are counted). */
  maxAbstentionsListed: 8,
  /** Destinations kept per edge when the label is ambiguous; the rest are counted, never silently chosen. */
  maxDestinationsPerReference: 4,
  /** Passages taken from each destination. */
  perDestination: 2,
  /** Reference candidates kept per proposition (taken round-robin across destinations). */
  perQueryReference: 12,
  /** Reserved part of the global budget for reference candidates (they count toward maxPairs). */
  maxReferencePairs: 24,
  /** Edges listed in the trace (all are counted). */
  maxEdgesListed: 60,
});

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ── passages ────────────────────────────────────────────────────────────────

const isHigh = (c) => c >= 0xd800 && c <= 0xdbff;
const isLow = (c) => c >= 0xdc00 && c <= 0xdfff;
const isSpace = (ch) => /\s/u.test(ch);

/** Split [start, end) of `text` into pieces of at most `max` units, preferring sentence then whitespace cuts. */
function splitRange(text, start, end, max) {
  const out = [];
  let from = start;
  while (end - from > max) {
    const lo = from + Math.floor(max / 2);
    const hi = from + max;
    let cut = -1;
    for (let k = hi; k >= lo; k -= 1) {
      if (isSpace(text[k] ?? '') && /[.;:!?]/u.test(text[k - 1] ?? '')) {
        cut = k;
        break;
      }
    }
    if (cut < 0) {
      for (let k = hi; k >= lo; k -= 1) {
        if (isSpace(text[k] ?? '')) {
          cut = k;
          break;
        }
      }
    }
    if (cut < 0) {
      cut = hi;
      if (isHigh(text.charCodeAt(cut - 1))) cut -= 1;
    }
    let pieceEnd = cut;
    while (pieceEnd > from && isSpace(text[pieceEnd - 1])) pieceEnd -= 1;
    if (pieceEnd > from) out.push([from, pieceEnd]);
    from = cut;
    while (from < end && isSpace(text[from])) from += 1;
  }
  if (from < end) out.push([from, end]);
  return out;
}

/**
 * Passages of every supplied source: non-empty lines (split further when long), with a short heading line joined
 * to the line that follows. Every passage is an exact [start, end) span of one document's text.
 */
export function segmentPassages(dossier, limits = RETRIEVAL_LIMITS) {
  const passages = [];
  let truncated = false;
  let notIndexed = 0;
  for (const doc of dossier.documents) {
    const text = doc.text;
    const pieces = [];
    for (const m of text.matchAll(/[^\n]+/g)) {
      const raw = m[0];
      const lead = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      if (trimmed === '') continue;
      const start = m.index + lead;
      for (const r of splitRange(text, start, start + trimmed.length, limits.maxPassageChars)) pieces.push(r);
    }
    const merged = [];
    for (let i = 0; i < pieces.length; i += 1) {
      const [s, e] = pieces[i];
      const next = pieces[i + 1];
      if (next !== undefined && e - s < limits.minHeadingChars && next[1] - s <= limits.maxPassageChars && /^\s*$/u.test(text.slice(e, next[0]))) {
        merged.push([s, next[1]]);
        i += 1;
      } else {
        merged.push([s, e]);
      }
    }
    for (const [s, e] of merged) {
      if (passages.length >= limits.maxPassages) {
        truncated = true;
        notIndexed += 1;
        continue;
      }
      passages.push({ id: `${doc.id}#${s}-${e}`, documentId: doc.id, version: doc.version, hash: doc.hash, start: s, end: e, text: text.slice(s, e) });
    }
  }
  return { passages, truncated, notIndexed };
}

// ── text normalisation ──────────────────────────────────────────────────────

const fold = (s) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();

/** Letter-bearing tokens of three or more characters. Pure numbers are deliberately not tokens. */
export function tokenize(s) {
  const out = [];
  for (const t of fold(s).match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (t.length >= 3 && /\p{L}/u.test(t)) out.push(t);
  }
  return out;
}

// Structural cues. Connectives that mark a limitation or an exception to something stated elsewhere, and a mention
// of a numbered clause. They raise rank only; they are neither a domain rule nor evidence of a relation.
const RELATION_CUE_PHRASES = [
  'except', 'unless', 'notwithstanding', 'provided that', 'subject to', 'without prejudice', 'other than', 'despite',
  'salvo', 'excepto', 'a menos que', 'no obstante', 'sin perjuicio', 'con excepcion', 'sujeto a', 'a pesar de',
];
const CUE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${RELATION_CUE_PHRASES.map((p) => p.replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{N}])`, 'u');
const LABEL_WORDS = 'section|sec|seccion|clausula|clause|article|articulo|art|paragraph|parrafo|apartado|numeral|chapter|capitulo|subsection|subseccion';
// What may follow a clause number at the start of a passage: a space, sentence or list punctuation ("4.2. Fees",
// "Clause 4.2: Fees", "4.2) Fees", "Art. 5.- Fees", "Section 4.2(a)"), an ordinal sign, or the end of the text.
const LABEL_END = '(?=[\\s.:;,)\\-–—º°ª(]|$)';
const LEAD_LABEL_RE = new RegExp(`^(?:(?:${LABEL_WORDS})\\.?\\s*(\\d{1,3}(?:\\.\\d{1,3})*)|(\\d{1,3}(?:\\.\\d{1,3})+)|(\\d{1,3})[.)])${LABEL_END}`, 'u');
const SIGN_LABEL_RE = new RegExp(`^\\s*§\\s*(\\d{1,3}(?:\\.\\d{1,3})*)${LABEL_END}`, 'u');
const MENTION_RE = new RegExp(`(?:(?:${LABEL_WORDS})\\.?\\s*(\\d{1,3}(?:\\.\\d{1,3})*))|(?:(?<![\\d.])(\\d{1,3}(?:\\.\\d{1,3})+)(?![\\d]))`, 'gu');

function leadLabel(foldedText) {
  const sign = SIGN_LABEL_RE.exec(foldedText);
  if (sign) return sign[1];
  const m = LEAD_LABEL_RE.exec(foldedText.replace(/^[\s§(]+/u, ''));
  return m ? (m[1] ?? m[2] ?? m[3] ?? null) : null;
}

function mentionedLabels(foldedText) {
  const out = new Set();
  for (const m of foldedText.matchAll(MENTION_RE)) out.add(m[1] ?? m[2]);
  return out;
}

// ── explicit references to a part of the sources ────────────────────────────

// Names of parts of a document (structural). Accented forms are written out so offsets stay those of the original text.
const PART_WORDS = 'annexe|annex|anexo|appendix|ap[eé]ndice|schedule|exhibit|attachment|addendum|adenda';
const REF_CORE = `(${PART_WORDS})\\.?\\s*(?:(?:no|num|n[º°o])\\.?\\s*)?(\\d{1,3}(?:\\.\\d{1,3})*|[IVXLCivxlc]{1,6}|\\p{L})(?![\\p{L}\\p{N}])`;
const REF_RE = new RegExp(`(?<![\\p{L}\\p{N}])${REF_CORE}`, 'giu');
const HEAD_RE = new RegExp(`^[\\s§(\\[#*_\\-–—]*${REF_CORE}`, 'iu');
/** A part identifier: digits, an uppercase letter, or an uppercase roman numeral ("anexo a este" is not Annex A). */
const VALID_PART_ID = /^(?:\p{Lu}|\d{1,3}(?:\.\d{1,3})*|[IVXLC]{2,6})$/u;

const partKey = (word, id) => `${fold(word)} ${id.toLowerCase()}`;

/** [{key, start, end, literal}] of the explicit part references inside `text` (offsets relative to `text`). */
function partReferences(text) {
  const out = [];
  for (const m of text.matchAll(REF_RE)) {
    if (!VALID_PART_ID.test(m[2])) continue;
    out.push({ key: partKey(m[1], m[2]), start: m.index, end: m.index + m[0].length, literal: m[0] });
  }
  return out;
}

/** The part label a passage BEGINS with (a heading), or null. */
function headingKey(text) {
  const m = HEAD_RE.exec(text);
  return m !== null && VALID_PART_ID.test(m[2]) ? partKey(m[1], m[2]) : null;
}

// ── references by the NAMED title of a supplied document ─────────────────────

// A text may name a supplied document by its title instead of by a part label ("the Fee Schedule", "el Anexo de
// Tarifas"). Only the titles the dossier itself holds are looked for: the title without a leading part label and
// without a version marker, at least two words, matched whole-word, case- and accent-insensitively. Several
// documents with the same name make the reference ambiguous (every one is kept, none is chosen). A mention that
// overlaps or abuts a part label is read as that part label alone.

const foldWithMap = (text) => {
  let f = '';
  const starts = [];
  const ends = [];
  let i = 0;
  for (const ch of text) {
    const g = ch.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
    const next = i + ch.length;
    if (g === '' && ends.length > 0) ends[ends.length - 1] = next;
    for (let k = 0; k < g.length; k += 1) {
      starts.push(i);
      ends.push(next);
    }
    f += g;
    i = next;
  }
  return { f, starts, ends };
};

const TITLE_LEAD_RE = new RegExp(`^[\\s§(\\[#*_\\-–—]*${REF_CORE}[\\s:.,;)\\]\\-–—]*`, 'iu');
const PART_GAP_RE = /^[\s,(:"“”'«»\-–—]*$/u;

/** Name tokens of a document title (leading part label and version markers removed), or null when too short to name it. */
function titleNameTokens(title) {
  let t = title.replace(QUAL_ANY_RE, ' ');
  const lead = TITLE_LEAD_RE.exec(t);
  if (lead !== null && VALID_PART_ID.test(lead[2])) t = t.slice(lead[0].length);
  const tokens = fold(t).match(/[\p{L}\p{N}]+/gu) ?? [];
  return tokens.length >= 2 && tokens.some((x) => /\p{L}/u.test(x)) ? tokens : null;
}

/** [{key, tokens, docIds, re}] for the titles of the supplied documents that can be named. */
function buildTitleIndex(dossier) {
  const byKey = new Map();
  for (const d of dossier.documents) {
    const tokens = titleNameTokens(typeof d.title === 'string' ? d.title : '');
    if (tokens === null) continue;
    const key = `title ${tokens.join(' ')}`;
    const row = byKey.get(key);
    if (row === undefined) {
      byKey.set(key, { key, tokens, docIds: [d.id], re: new RegExp(`(?<![\\p{L}\\p{N}])${tokens.join('[^\\p{L}\\p{N}]{1,3}')}(?![\\p{L}\\p{N}])`, 'gu') });
    } else {
      row.docIds.push(d.id);
    }
  }
  return [...byKey.values()];
}

/** [{key, start, end, literal, kind, titleDocIds?}] of the explicit references inside `text` (offsets relative to it). */
function referencesIn(text, titleIndex) {
  const out = partReferences(text).map((r) => ({ ...r, kind: 'part-label' }));
  if (titleIndex.length === 0) return out;
  const fm = foldWithMap(text);
  const named = [];
  for (const row of titleIndex) {
    row.re.lastIndex = 0;
    for (const m of fm.f.matchAll(row.re)) {
      const start = fm.starts[m.index];
      const end = fm.ends[m.index + m[0].length - 1];
      if (start === undefined || end === undefined) continue;
      named.push({ key: row.key, start, end, literal: text.slice(start, end), kind: 'document-title-name', titleDocIds: row.docIds });
    }
  }
  for (const n of named) {
    if (named.some((o) => o !== n && o.start <= n.start && n.end <= o.end && (o.end - o.start > n.end - n.start))) continue; // part of a longer title
    const clash = out.some(
      (p) => p.kind === 'part-label' && (n.start < p.end && p.start < n.end || (n.start >= p.end && PART_GAP_RE.test(text.slice(p.end, n.start))) || (p.start >= n.end && PART_GAP_RE.test(text.slice(n.end, p.start)))),
    );
    if (clash) continue;
    out.push(n);
  }
  return out.sort((a, b) => a.start - b.start);
}

// ── explicit version qualifier of a reference ───────────────────────────────

// A reference may name a concrete version of the part it points to ("Annex B, version 2", "Anexo B (v. 3)",
// "version 2 of Annex B", "Annex B dated 2025-01-01"). The qualifier is read ONLY from an explicit marker next to
// the label. It is part of the retained origin and of what a destination must verifiably satisfy. The host does not
// decide which version prevails: naming a version vs. the identity of a supplied document is a documentary check.
const VERSION_WORDS = 'version|versi[oó]n|revision|revisi[oó]n|rev|edition|edici[oó]n|ver';
const QUAL_VALUE = '([\\p{L}\\p{N}][\\p{L}\\p{N}._-]*)';
// The marker must be a whole word ("reverses" is not "rev"); a bare "v" counts only before a digit or a letter+digit.
const QUAL_CORE = `(?:(?:${VERSION_WORDS})(?![\\p{L}])\\.?|v\\.?(?=\\s*\\p{L}?\\d))\\s*(?:(?:no|num|n[º°o])\\.?\\s*)?${QUAL_VALUE}`;
const DATE_CORE = '(?:dated|de\\s+fecha|fechad[oa](?:\\s+el)?)\\s*(\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4})';
const QUAL_AFTER_RE = new RegExp(`^[\\s,(\\[–—-]*(?:(?:in|en)\\s+(?:the\\s+|la\\s+)?)?(?:${QUAL_CORE}|${DATE_CORE})`, 'iu');
const QUAL_BEFORE_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${QUAL_CORE}|${DATE_CORE})\\s+(?:of|de|del)\\s+(?:(?:the|this|el|la|este|esta)\\s+)?$`, 'iu');
const QUAL_ANY_RE = new RegExp(`(?<![\\p{L}\\p{N}])(?:${QUAL_CORE}|${DATE_CORE})`, 'giu');

const normalizeVersion = (v) =>
  fold(v)
    .replace(/^(?:version|revision|rev|edition|ver|v)\.?\s*/u, '')
    .replace(/[._-]+$/u, '');

/**
 * An explicit version identifier: a token that contains at least one digit ("2", "3.1", "U2", "2B", "2025-01-01"),
 * or a single uppercase letter ("B"). Any other token after an explicit version marker is a qualifier the host does
 * not understand.
 */
function isVersionIdentifier(v) {
  if (/^(?=[^\p{N}]*\p{N})[\p{L}\p{N}][\p{L}\p{N}._-]*$/u.test(v)) return true;
  return /^\p{L}$/u.test(v) && v === v.toUpperCase() && v !== v.toLowerCase();
}

/**
 * The captured value after an explicit version marker. `understood` is false when the marker is followed by
 * something that is not an identifier: the qualifier is still explicit, so it is never read as "no requirement".
 */
function cleanQualifier(m) {
  const raw = m[1] ?? m[2];
  if (raw === undefined) return null;
  const value = raw.replace(/[._-]+$/u, '');
  if (value === '') return null;
  return { raw, value, understood: isVersionIdentifier(value) };
}

/** Explicit version qualifier adjacent to the label occupying [start, end) of `text`, or null. */
function qualifierAround(text, start, end) {
  const out = [];
  const after = QUAL_AFTER_RE.exec(text.slice(end, end + 90));
  if (after !== null) {
    const c = cleanQualifier(after);
    if (c !== null) {
      const e = end + after[0].length - (c.raw.length - c.value.length);
      out.push({ position: 'after', start: end, end: e, value: c.value, understood: c.understood });
    }
  }
  const from = Math.max(0, start - 90);
  const before = QUAL_BEFORE_RE.exec(text.slice(from, start));
  if (before !== null) {
    const c = cleanQualifier(before);
    if (c !== null) out.push({ position: 'before', start: from + before.index, end: start, value: c.value, understood: c.understood });
  }
  if (out.length === 0) return null;
  const s = Math.min(...out.map((q) => q.start));
  const e = Math.max(...out.map((q) => q.end));
  const understood = out.every((q) => q.understood);
  const norms = [...new Set(out.filter((q) => q.understood).map((q) => normalizeVersion(q.value)))];
  return {
    start: s,
    end: e,
    conflicting: norms.length > 1,
    understood,
    value: out[0].value,
    normalized: understood && norms.length === 1 ? norms[0] : null,
    position: out.map((q) => q.position).join('+'),
    literal: text.slice(s, e),
  };
}

/** Normalised version identifiers named anywhere in a short text (a title or a heading). */
function qualifiersIn(text) {
  const out = [];
  for (const m of text.matchAll(QUAL_ANY_RE)) {
    const c = cleanQualifier(m);
    if (c !== null && c.understood) out.push({ literal: m[0], normalized: normalizeVersion(c.value) });
  }
  return out;
}

/**
 * Does a destination verifiably carry the version the reference names? Only identity the dossier itself holds counts:
 * a document's declared version label or the version in its title (document destinations), or the version written
 * in the heading line (heading destinations). A whole-document label never certifies a heading inside that document.
 */
function versionCheckFor(required, dest, docById) {
  const found = [];
  if (dest.kind === 'document-title') {
    const d = docById.get(dest.documentId);
    if (d !== undefined && d.version !== d.hash) found.push({ source: 'declared-version', literal: d.version, normalized: normalizeVersion(d.version) });
    for (const q of qualifiersIn(dest.title)) found.push({ source: 'title', ...q });
  } else if (typeof dest.headingText === 'string') {
    for (const q of qualifiersIn(dest.headingText.slice(0, 160))) found.push({ source: 'heading', ...q });
  }
  const hit = found.find((f) => f.normalized === required.normalized);
  if (hit !== undefined) return { status: 'matches', evidence: hit, found };
  return { status: found.length > 0 ? 'version-mismatch' : 'no-version-identity', evidence: null, found };
}

// ── references separated from the rule's cited sentence ─────────────────────

// A reference to a part may sit in a sentence of its own that explicitly names the rule's clause ("Section 4.2 is
// subject to Annex B"). It is linked to the rule ONLY when exact quotes prove every step: the cited rule text lies
// in a passage that begins with a clause label; the referring sentence names that same label with an explicit clause
// word; the sentence also names one part; both are in the same document; and the label identifies a single clause
// of that document. Physical nearness proves nothing and no text is taken because it is nearby.
const MENTION_RAW_RE = new RegExp(
  '(?<![\\p{L}\\p{N}])(?:section|secci[oó]n|sec|cl[aá]usula|clause|article|art[ií]culo|art|paragraph|p[aá]rrafo|apartado|numeral|chapter|cap[ií]tulo|subsection|subsecci[oó]n)\\.?\\s*(\\d{1,3}(?:\\.\\d{1,3})*)(?![\\d])',
  'giu',
);
const GLUE_RE = /^[\s,;:()[\]\-–—]*(?:(?:of|de|del|in|en|from|the|this|el|la|este|esta)[\s,]*)*$/iu;

// Abbreviations of clause words ("Sec. 4.2", "Art. 5", "Núm. 3"): the full stop after them does not end a sentence
// when a number follows.
const CLAUSE_ABBREVIATIONS = new Set(['sec', 'art', 'no', 'num', 'nro', 'para', 'parr', 'cl', 'cap', 'ch']);

function sentenceRanges(text) {
  const out = [];
  let s = 0;
  for (const m of text.matchAll(/[.;:!?]\s+/gu)) {
    if (m[0][0] === '.') {
      const word = /(\p{L}+)$/u.exec(text.slice(Math.max(0, m.index - 12), m.index));
      if (word !== null && CLAUSE_ABBREVIATIONS.has(fold(word[1])) && /^\d/u.test(text.slice(m.index + m[0].length))) continue;
    }
    out.push([s, m.index + 1]);
    s = m.index + m[0].length;
  }
  if (s < text.length) out.push([s, text.length]);
  return out;
}

const plainSpan = (s) => ({ documentId: s.documentId, version: s.version, hash: s.hash, start: s.start, end: s.end, literal: s.literal });

// ── ranking ─────────────────────────────────────────────────────────────────

const K1 = 1.2;
const B = 0.75;

const overlaps = (a, b) => a.documentId === b.documentId && a.start < b.end && b.start < a.end;
const round4 = (x) => Math.round(x * 10000) / 10000;

const spanOfPassage = (p) => ({ documentId: p.documentId, version: p.version, hash: p.hash, start: p.start, end: p.end, literal: p.text });

function resolvedSpans(list) {
  return (Array.isArray(list) ? list : []).filter((e) => isObject(e) && e.status === 'resolved' && e.kind === 'span');
}

function queryTextOf(p) {
  const parts = [p.statement];
  for (const n of [...p.actor, ...p.scope, ...p.conditions, ...p.exceptions]) if (typeof n.text === 'string') parts.push(n.text);
  for (const s of resolvedSpans(p.evidence)) parts.push(s.literal);
  return parts.join('\n');
}

/**
 * Select candidate passages for the anchored propositions of a ledger.
 *
 * @param {{ dossier: object, propositions: object[], limits?: object }} args
 * @returns {{ policy: string, candidates: object[], trace: object }}
 */
export function retrieveCandidates({ dossier, propositions, limits: override } = {}) {
  const limits = { ...RETRIEVAL_LIMITS, ...(override ?? {}) };
  const props = Array.isArray(propositions) ? propositions : [];
  const seg = segmentPassages(dossier, limits);
  const passages = seg.passages;

  // Inverted index with per-passage term frequency and folded text for cues.
  const lengths = [];
  const folded = [];
  const labelOf = [];
  const mentions = [];
  const cueOf = [];
  const headOf = [];
  const index = new Map(); // term -> Map(passageIdx -> tf)
  passages.forEach((p, i) => {
    const toks = tokenize(p.text);
    lengths.push(toks.length);
    const f = fold(p.text);
    folded.push(f);
    labelOf.push(leadLabel(f));
    mentions.push(mentionedLabels(f));
    cueOf.push(CUE_RE.test(f));
    headOf.push(headingKey(p.text));
    for (const t of toks) {
      let postings = index.get(t);
      if (postings === undefined) index.set(t, (postings = new Map()));
      postings.set(i, (postings.get(i) ?? 0) + 1);
    }
  });
  const N = passages.length;
  const avgLen = N === 0 ? 1 : Math.max(1, lengths.reduce((a, b) => a + b, 0) / N);
  const idf = (term) => {
    const df = index.get(term)?.size ?? 0;
    return Math.log(1 + (N - df + 0.5) / (df + 0.5));
  };

  const anchored = props.filter((p) => isObject(p) && p.hostCheck?.anchored === true);
  const queried = anchored.slice(0, limits.maxQueries);
  const skippedQueries = anchored.slice(limits.maxQueries).map((p) => p.ref);
  const queries = [];
  const perQuery = [];
  const docById = new Map(dossier.documents.map((d) => [d.id, d]));
  const titleIndex = buildTitleIndex(dossier);
  const passageRefMemo = new Map();
  const refsOfPassage = (i) => {
    let r = passageRefMemo.get(i);
    if (r === undefined) passageRefMemo.set(i, (r = referencesIn(passages[i].text, titleIndex)));
    return r;
  };
  const edges = [];
  let edgeSeq = 0;

  queried.forEach((prop, qOrder) => {
    const anchors = resolvedSpans(prop.evidence);
    const declared = [...prop.exceptions, ...prop.conditions].flatMap((n) => resolvedSpans(n.evidence));
    const terms = [...new Set(tokenize(queryTextOf(prop)))]
      .filter((t) => index.has(t))
      .map((t) => ({ t, w: idf(t) }))
      .sort((a, b) => b.w - a.w || (a.t < b.t ? -1 : 1))
      .slice(0, limits.maxQueryTerms);
    const ownLabels = new Set();
    const ruleMentions = new Set();
    passages.forEach((p, i) => {
      if (!anchors.some((a) => overlaps(a, p))) return;
      if (labelOf[i] !== null) ownLabels.add(labelOf[i]);
      for (const l of mentions[i]) ruleMentions.add(l);
    });
    const scored = new Map(); // passageIdx -> { score, matched:Set, cues:Set }
    for (const { t, w } of terms) {
      for (const [i, tf] of index.get(t)) {
        const norm = tf + K1 * (1 - B + (B * lengths[i]) / avgLen);
        const part = (w * tf * (K1 + 1)) / norm;
        let s = scored.get(i);
        if (s === undefined) scored.set(i, (s = { score: 0, matched: new Set(), cues: new Set() }));
        s.score += part;
        s.matched.add(t);
      }
    }
    const cuesFor = (i, cues) => {
      if (declared.some((d) => overlaps(d, passages[i]))) cues.add('listed-by-the-rule-reading');
      if (cueOf[i]) cues.add('relation-connective');
      if ([...ownLabels].some((l) => mentions[i].has(l))) cues.add('mentions-rule-clause-label');
      if (labelOf[i] !== null && ruleMentions.has(labelOf[i])) cues.add('rule-mentions-clause-label');
      return cues;
    };

    // Reference lane: explicit references found INSIDE the cited spans, resolved to destinations of the current
    // sources. Independent of word overlap; ambiguity is kept, never resolved by ranking.
    const found = [];
    let referencesBeyondLimit = 0;
    // Builds a found-reference entry for the label at [start, end) of `doc`. The retained origin is the exact text of
    // the label together with an explicit version qualifier next to it, when there is one.
    const makeFound = (doc, ref, start, end, link) => {
      if (found.some((f) => f.origin.documentId === doc.id && f.labelStart === start && f.labelEnd === end)) return null;
      // The label must stand alone in the document, not be the middle of a longer word cut by the cited span.
      if (/[\p{L}\p{N}]/u.test(doc.text[start - 1] ?? '') || /[\p{L}\p{N}]/u.test(doc.text[end] ?? '')) return null;
      // A document that names itself is not a reference to another part of the sources.
      if (ref.kind === 'document-title-name' && (ref.titleDocIds ?? []).every((id) => id === doc.id)) return null;
      const q = qualifierAround(doc.text, start, end);
      const oStart = q === null ? start : Math.min(start, q.start);
      const oEnd = q === null ? end : Math.max(end, q.end);
      const origin = { documentId: doc.id, version: doc.version, hash: doc.hash, start: oStart, end: oEnd, literal: doc.text.slice(oStart, oEnd) };
      // The mention itself is located by the host at these offsets; the citation that contains it is not what proves it.
      if (resolveSpan(dossier, origin).status !== 'resolved') return null;
      const requiredVersion =
        q === null
          ? null
          : { literal: q.literal, value: q.value, normalized: q.normalized, understood: q.understood, position: q.position, conflicting: q.conflicting, start: q.start, end: q.end };
      return { key: ref.key, kind: ref.kind, titleDocIds: ref.titleDocIds, origin, labelStart: start, labelEnd: end, requiredVersion, link };
    };
    for (const a of anchors) {
      const doc = docById.get(a.documentId);
      if (doc === undefined) continue;
      for (const r of referencesIn(doc.text.slice(a.start, a.end), titleIndex)) {
        const entry = makeFound(doc, r, a.start + r.start, a.start + r.end, { kind: 'inside-cited-span' });
        if (entry === null) continue;
        if (found.length >= limits.maxReferencesPerQuery) {
          referencesBeyondLimit += 1;
          continue;
        }
        found.push(entry);
      }
    }

    // Separate lane: a sentence outside the cited text that names the rule's clause and one part.
    const linkTrace = { ruleClauses: [], referringPassagesScanned: 0, linked: 0, beyondLimit: 0, abstentions: [], abstentionsNotListed: 0 };
    const abstain = (reason, extra) => {
      if (linkTrace.abstentions.length < limits.maxAbstentionsListed) linkTrace.abstentions.push({ reason, ...extra });
      else linkTrace.abstentionsNotListed += 1;
    };
    const clauses = [];
    const seenClause = new Set();
    const spanAbstained = new Set();
    passages.forEach((p, i) => {
      if (labelOf[i] === null) return;
      const citation = anchors.find((a) => overlaps(a, p));
      if (citation === undefined) return;
      // A citation that reaches several numbered clauses does not identify one: nothing is linked to any of them.
      const reached = passages.reduce((n, q, j) => (labelOf[j] !== null && overlaps(citation, q) ? n + 1 : n), 0);
      if (reached > 1) {
        const ak = `${citation.documentId}:${citation.start}-${citation.end}`;
        if (!spanAbstained.has(ak)) {
          spanAbstained.add(ak);
          abstain('rule-citation-spans-several-clauses', { documentId: citation.documentId, citationStart: citation.start, citationEnd: citation.end, clausesReached: reached });
        }
        return;
      }
      const k = `${p.documentId}\u0000${labelOf[i]}`;
      if (seenClause.has(k)) return;
      seenClause.add(k);
      const count = passages.reduce((n, q, j) => (q.documentId === p.documentId && labelOf[j] === labelOf[i] ? n + 1 : n), 0);
      linkTrace.ruleClauses.push({ documentId: p.documentId, label: labelOf[i], passagesWithThisLabel: count, unique: count === 1 });
      if (count !== 1) {
        abstain('rule-clause-label-not-unique-in-document', { documentId: p.documentId, label: labelOf[i], passagesWithThisLabel: count });
        return;
      }
      clauses.push({ documentId: p.documentId, label: labelOf[i], idx: i, citation });
    });
    if (anchors.length > 0 && linkTrace.ruleClauses.length === 0 && spanAbstained.size === 0) abstain('rule-clause-label-not-identified', {});
    if (clauses.length > 0) {
      passages.forEach((p, pi) => {
        const refs = refsOfPassage(pi);
        if (refs.length === 0) return;
        linkTrace.referringPassagesScanned += 1;
        const doc = docById.get(p.documentId);
        if (doc === undefined) return;
        for (const [ss, se] of sentenceRanges(p.text)) {
          // The rule's own cited text is handled by the inline lane; a sentence is never both.
          if (anchors.some((a) => a.documentId === p.documentId && a.start < p.start + se && p.start + ss < a.end)) continue;
          const sentRefs = refs.filter((r) => r.start >= ss && r.end <= se);
          if (sentRefs.length === 0) continue;
          const sentence = p.text.slice(ss, se);
          const mentions = [];
          for (const m of sentence.matchAll(MENTION_RAW_RE)) mentions.push({ label: m[1], start: ss + m.index, end: ss + m.index + m[0].length });
          for (const clause of clauses) {
            const named = mentions.filter((m) => m.label === clause.label);
            if (named.length === 0) continue;
            if (mentions.some((m) => m.label !== clause.label)) {
              abstain('sentence-names-other-clauses', { documentId: p.documentId, label: clause.label, passageStart: p.start });
              continue;
            }
            const free = named.filter((m) => sentRefs.every((r) => (m.end <= r.start ? GLUE_RE.test(p.text.slice(m.end, r.start)) : r.end <= m.start ? GLUE_RE.test(p.text.slice(r.end, m.start)) : true) === false));
            if (free.length === 0) {
              abstain('clause-mention-adjoins-the-part-reference', { documentId: p.documentId, label: clause.label, passageStart: p.start });
              continue;
            }
            if (p.documentId !== clause.documentId) {
              abstain('clause-label-named-in-another-document', { documentId: p.documentId, ruleDocumentId: clause.documentId, label: clause.label, passageStart: p.start });
              continue;
            }
            if (new Set(sentRefs.map((r) => r.key)).size > 1) {
              abstain('sentence-names-several-parts', { documentId: p.documentId, label: clause.label, passageStart: p.start });
              continue;
            }
            const ref = sentRefs[0];
            const spans = {
              ruleCitation: plainSpan(clause.citation),
              clauseMention: { documentId: doc.id, version: doc.version, hash: doc.hash, start: p.start + free[0].start, end: p.start + free[0].end, literal: p.text.slice(free[0].start, free[0].end) },
              sentence: { documentId: doc.id, version: doc.version, hash: doc.hash, start: p.start + ss, end: p.start + se, literal: sentence },
            };
            const verified = ['ruleCitation', 'clauseMention', 'sentence'].every((k) => resolveSpan(dossier, spans[k]).status === 'resolved');
            if (!verified) {
              abstain('chain-span-did-not-resolve', { documentId: p.documentId, label: clause.label, passageStart: p.start });
              continue;
            }
            const link = {
              kind: 'back-reference-to-rule-clause',
              ruleClause: { label: clause.label, documentId: doc.id, version: doc.version, hash: doc.hash, heading: spanOfPassage(passages[clause.idx]) },
              ...spans,
              semantics:
                'The sentence quoted here names this clause label with an explicit clause word and names the part. That is a documentary link by quotes; it is not a finding that the part regulates the same case.',
            };
            const entry = makeFound(doc, ref, p.start + ref.start, p.start + ref.end, link);
            if (entry === null) continue;
            if (linkTrace.linked >= limits.maxLinkedReferencesPerQuery) {
              linkTrace.beyondLimit += 1;
              continue;
            }
            linkTrace.linked += 1;
            found.push(entry);
          }
        }
      });
    }

    const propEdges = [];
    const refPicks = []; // { level, edgeOrder, destOrder, i, edge, dest }
    found.forEach((f, edgeOrder) => {
      const named = f.kind === 'document-title-name';
      const titleDocs = new Set();
      const all = [];
      for (const d of dossier.documents) {
        if (d.id === f.origin.documentId) continue;
        if (named ? !(f.titleDocIds ?? []).includes(d.id) : !partReferences(d.title).some((x) => x.key === f.key)) continue;
        titleDocs.add(d.id);
        all.push({ kind: 'document-title', documentId: d.id, title: d.title, version: d.version, hash: d.hash, idxs: passages.map((p, i) => (p.documentId === d.id ? i : -1)).filter((i) => i >= 0), heading: null, headingText: null });
      }
      if (!named) {
        passages.forEach((p, i) => {
          if (headOf[i] !== f.key || titleDocs.has(p.documentId) || overlaps(f.origin, p)) return;
          const idxs = [i];
          for (let j = i + 1; j < passages.length && passages[j].documentId === p.documentId && headOf[j] === null; j += 1) idxs.push(j);
          const d = docById.get(p.documentId);
          all.push({ kind: 'heading', documentId: p.documentId, title: d?.title ?? '', version: p.version, hash: p.hash, idxs, heading: { start: p.start, end: p.end }, headingText: p.text });
        });
      }
      // A reference that names a version needs a destination that verifiably carries it. A destination that carries
      // another version, or none, is rejected (kept in the record); it is never substituted for the named one. A
      // qualifier that is explicit but not understood is never read as "no requirement": nothing is certified.
      const req = f.requiredVersion;
      const rejected = [];
      let dests = all;
      let reason = null;
      if (req !== null) {
        dests = [];
        const blocked = req.conflicting ? 'version-requirement-ambiguous' : req.understood === false ? 'version-qualifier-not-understood' : null;
        for (const d of all) {
          if (blocked !== null) {
            rejected.push({ kind: d.kind, documentId: d.documentId, title: d.title, reason: blocked, versionsFound: [] });
            continue;
          }
          const c = versionCheckFor(req, d, docById);
          d.versionCheck = { status: c.status, evidence: c.evidence };
          if (c.status === 'matches') dests.push(d);
          else rejected.push({ kind: d.kind, documentId: d.documentId, title: d.title, reason: c.status, versionsFound: c.found.map((x) => x.normalized) });
        }
        if (blocked !== null) reason = blocked;
        else if (dests.length === 0) reason = all.length === 0 ? 'no-destination-for-label' : 'required-version-not-found';
        else if (dests.length > 1) reason = 'several-destinations-match-version';
      } else if (all.length === 0) reason = 'no-destination-for-label';
      else if (all.length > 1) reason = 'several-destinations-carry-label';
      const edge = {
        edgeId: `ref:${++edgeSeq}`,
        propositionRef: prop.ref,
        label: f.origin.literal,
        key: f.key,
        referenceKind: f.kind ?? 'part-label',
        origin: f.origin,
        requiredVersion: req,
        link: f.link,
        resolution: dests.length === 0 ? 'unresolved' : dests.length === 1 ? 'single' : 'ambiguous',
        reason,
        destinationsFound: dests.length,
        destinationsOmitted: Math.max(0, dests.length - limits.maxDestinationsPerReference),
        rejectedDestinationsCount: rejected.length,
        rejectedDestinations: rejected.slice(0, limits.maxDestinationsPerReference),
        destinations: [],
        candidatesSelected: 0,
      };
      dests.slice(0, limits.maxDestinationsPerReference).forEach((d, destOrder) => {
        const usable = d.idxs.filter((i) => !anchors.some((a) => overlaps(a, passages[i])) && !overlaps(f.origin, passages[i]));
        const ordered = [...usable].sort((x, y) => (scored.get(y)?.score ?? 0) - (scored.get(x)?.score ?? 0) || x - y);
        const taken = ordered.slice(0, limits.perDestination);
        edge.destinations.push({
          kind: d.kind,
          documentId: d.documentId,
          title: d.title,
          version: d.version,
          hash: d.hash,
          heading: d.heading,
          versionCheck: d.versionCheck ?? null,
          regionPassages: d.idxs.length,
          takenPassages: taken.length,
          omittedByLimit: Math.max(0, usable.length - taken.length),
          selectedBy: taken.some((i) => (scored.get(i)?.score ?? 0) > 0) ? 'lexical-score-then-document-order' : 'document-order',
        });
        taken.forEach((i, level) => refPicks.push({ level, edgeOrder, destOrder, i, edge, dest: edge.destinations[destOrder] }));
      });
      propEdges.push(edge);
      edges.push(edge);
    });
    refPicks.sort((a, b) => a.level - b.level || a.edgeOrder - b.edgeOrder || a.destOrder - b.destOrder);
    const refByPassage = new Map(); // passageIdx -> row
    let referenceDropped = 0;
    for (const pick of refPicks) {
      const via = {
        edgeId: pick.edge.edgeId,
        label: pick.edge.label,
        origin: pick.edge.origin,
        requiredVersion: pick.edge.requiredVersion,
        link: pick.edge.link,
        resolution: pick.edge.resolution,
        destination: {
          kind: pick.dest.kind,
          documentId: pick.dest.documentId,
          title: pick.dest.title,
          version: pick.dest.version,
          hash: pick.dest.hash,
          heading: pick.dest.heading,
          versionCheck: pick.dest.versionCheck,
          selectedBy: pick.dest.selectedBy,
        },
      };
      const existing = refByPassage.get(pick.i);
      if (existing !== undefined) {
        existing.via.push(via);
        continue;
      }
      if (refByPassage.size >= limits.perQueryReference) {
        referenceDropped += 1;
        continue;
      }
      const s = scored.get(pick.i) ?? { score: 0, matched: new Set(), cues: new Set() };
      const cues = cuesFor(pick.i, new Set(s.cues));
      cues.add('explicit-reference-target');
      refByPassage.set(pick.i, { i: pick.i, score: s.score, matched: [...s.matched].sort(), cues: [...cues].sort(), via: [via], lane: 'reference', qOrder, prop });
    }
    const refRows = [...refByPassage.values()].map((r, rank) => ({ ...r, rank: rank + 1 }));

    const consider = new Set(scored.keys());
    passages.forEach((p, i) => {
      if (declared.some((d) => overlaps(d, p))) consider.add(i);
    });
    const rows = [];
    for (const i of consider) {
      const p = passages[i];
      if (anchors.some((a) => overlaps(a, p))) continue; // the rule's own text is not its own counterpart
      if (refByPassage.has(i)) continue; // already carried by the reference lane, with its lexical score
      const s = scored.get(i) ?? { score: 0, matched: new Set(), cues: new Set() };
      cuesFor(i, s.cues);
      const explicit = s.cues.has('listed-by-the-rule-reading') || s.cues.has('mentions-rule-clause-label') || s.cues.has('rule-mentions-clause-label');
      const enough = s.matched.size >= limits.minMatchedTerms || (explicit && s.matched.size >= 1) || s.cues.has('listed-by-the-rule-reading');
      if (!enough) continue;
      const boosted = s.score * (1 + 0.25 * Math.min(2, s.cues.size)) + (s.cues.has('listed-by-the-rule-reading') ? 0.5 : 0);
      rows.push({ i, score: boosted, matched: [...s.matched].sort(), cues: [...s.cues].sort() });
    }
    rows.sort((a, b) => b.score - a.score || a.i - b.i);
    const kept = rows.slice(0, limits.perQuery);
    perQuery.push([...refRows, ...kept.map((r, rank) => ({ ...r, rank: rank + 1, qOrder, prop, lane: 'lexical', via: [] }))]);
    queries.push({
      propositionRef: prop.ref,
      anchorSpans: anchors.length,
      queryTerms: terms.length,
      topTerms: terms.slice(0, 8).map((x) => x.t),
      consideredPassages: rows.length,
      keptPassages: kept.length,
      droppedByPerQueryLimit: Math.max(0, rows.length - kept.length),
      referenceEdges: propEdges.map((e) => e.edgeId),
      referenceLinks: linkTrace,
      referenceKept: refRows.length,
      referenceBeyondEdgeLimit: referencesBeyondLimit,
      referenceDroppedByPerQueryLimit: referenceDropped,
    });
  });

  // Global budget. Reference candidates have a reserved share (they count toward maxPairs) so a long lexical list
  // cannot push out an explicit reference target; then the lexical lane fills the rest, round-robin by rank so every
  // proposition gets its best candidate before any gets its second.
  const lane = (name) => perQuery.flat().filter((r) => r.lane === name).sort((a, b) => a.rank - b.rank || a.qOrder - b.qOrder);
  const selected = [];
  let literalChars = 0;
  let droppedByBudget = 0;
  let referenceDroppedByBudget = 0;
  const take = (row, cap, isRef) => {
    const p = passages[row.i];
    if (selected.length >= cap || literalChars + p.text.length > limits.maxLiteralChars) {
      droppedByBudget += 1;
      if (isRef) referenceDroppedByBudget += 1;
      return;
    }
    selected.push(row);
    literalChars += p.text.length;
  };
  for (const row of lane('reference')) take(row, Math.min(limits.maxReferencePairs, limits.maxPairs), true);
  for (const row of lane('lexical')) take(row, limits.maxPairs, false);
  selected.sort((a, b) => a.qOrder - b.qOrder || (a.lane === b.lane ? 0 : a.lane === 'reference' ? -1 : 1) || a.rank - b.rank);

  const candidates = [];
  let rejectedUnverified = 0;
  for (const row of selected) {
    const p = passages[row.i];
    const span = spanOfPassage(p);
    // The host re-verifies every candidate against the current sources before it can travel anywhere.
    if (resolveSpan(dossier, span).status !== 'resolved') {
      rejectedUnverified += 1;
      continue;
    }
    const citedBy = props
      .filter((o) => isObject(o) && o.ref !== row.prop.ref && [...resolvedSpans(o.evidence), ...resolvedSpans(o.counterEvidence)].some((s) => overlaps(s, p)))
      .map((o) => o.ref)
      .slice(0, 6);
    for (const v of row.via) {
      const edge = edges.find((x) => x.edgeId === v.edgeId);
      if (edge !== undefined) edge.candidatesSelected += 1;
    }
    candidates.push({
      candidateId: `cand:${candidates.length + 1}`,
      ruleRef: row.prop.ref,
      passage: span,
      rank: row.rank,
      score: round4(row.score),
      matchedTerms: row.matched.slice(0, limits.maxMatchedTermsListed),
      cues: row.cues,
      lane: row.lane,
      viaReference: row.via,
      citedByPropositions: citedBy,
      hostCheck: { scope: 'span-resolves-in-current-sources', verified: true },
    });
  }

  const trace = {
    policy: RETRIEVAL_POLICY_ID,
    method: RETRIEVAL_METHOD,
    semantics:
      'Lexical triage plus the structural targets of explicit references. A match or a reference target is not proof of a shared actor, event, plan, service, version or time, an ambiguous label is not resolved by the host, and a candidate limit is not proof of absence.',
    corpus: {
      documents: dossier.documents.map((d) => ({ documentId: d.id, version: d.version, hash: d.hash, passages: passages.filter((p) => p.documentId === d.id).length })),
      passages: N,
      indexingTruncated: seg.truncated,
      passagesNotIndexed: seg.notIndexed,
    },
    limits: {
      maxQueries: limits.maxQueries,
      perQuery: limits.perQuery,
      maxPairs: limits.maxPairs,
      maxLiteralChars: limits.maxLiteralChars,
      minMatchedTerms: limits.minMatchedTerms,
      maxReferencesPerQuery: limits.maxReferencesPerQuery,
      maxLinkedReferencesPerQuery: limits.maxLinkedReferencesPerQuery,
      maxDestinationsPerReference: limits.maxDestinationsPerReference,
      perDestination: limits.perDestination,
      perQueryReference: limits.perQueryReference,
      maxReferencePairs: limits.maxReferencePairs,
    },
    propositions: { total: props.length, anchored: anchored.length, queried: queried.length, skippedByQueryLimit: skippedQueries },
    queries,
    references: {
      policy: REFERENCE_POLICY_ID,
      note:
        'An edge is an explicit reference the host found, either in a cited span or in a sentence that quotes the rule\'s clause label with an explicit clause word (edge.link keeps the exact chain of quotes). Its origin is the exact reference text, including an explicit version qualifier next to it. A destination is a supplied document whose title carries the same label or a passage that begins with it; when the reference names a version, only a destination that verifiably carries that version counts, and the others are listed as rejected with the reason. Ambiguous labels keep every destination up to the stated limit; the host chooses none and does not certify that a destination covers the same scope.',
      edgeCount: edges.length,
      resolved: edges.filter((x) => x.resolution === 'single').length,
      ambiguous: edges.filter((x) => x.resolution === 'ambiguous').length,
      unresolved: edges.filter((x) => x.resolution === 'unresolved').length,
      linkedBySeparateSentence: edges.filter((x) => x.link?.kind === 'back-reference-to-rule-clause').length,
      versionRequired: edges.filter((x) => x.requiredVersion !== null).length,
      edgesUsed: edges.filter((x) => x.candidatesSelected > 0).length,
      droppedByBudget: referenceDroppedByBudget,
      edges: edges.slice(0, limits.maxEdgesListed),
      edgesNotListed: Math.max(0, edges.length - limits.maxEdgesListed),
    },
    selection: { candidates: candidates.length, literalChars, droppedByBudget, rejectedUnverified, referenceCandidates: candidates.filter((c) => c.lane === 'reference').length },
  };
  trace.digest = digestOf({
    trace,
    candidates: candidates.map((c) => [c.candidateId, c.ruleRef, c.passage.documentId, c.passage.start, c.passage.end, c.viaReference.map((v) => v.edgeId)]),
  });
  return { policy: RETRIEVAL_POLICY_ID, candidates, trace };
}
