// Cited propositions (first vertical: proposition ledger).
//
// A proposition is a statement that a model reading of the ORIGINAL sources produced (a claim of a finding stage
// or an observation of the blind inventory), re-expressed with the pieces a rule/exception comparison needs:
// the statement, who it is about, its scope, its conditions and its stated exceptions, each with the source
// citations the model gave. This module does not read meaning. It:
//   - copies what the model said (statement, actor, scope, conditions, exceptions) as ATTRIBUTED text,
//   - re-checks every citation against the CURRENT dossier (document id, version, hash, UTF-16 span and literal,
//     or page-evidence identities) and records the result next to the citation,
//   - gives every proposition a reference (`<taskId>::<id>`) that points back to the exact retained record.
// A reference never replaces a citation: the cited spans travel with the proposition.
//
// What the host does NOT do: it never decides that two propositions share an actor, event, plan, service or
// version, never ranks them by importance, never decides priority, validity or legal truth. Missing data stays
// missing (null / empty list), never invented.
//
// Pure and synchronous: no network, file or environment access.

import { createHash } from 'node:crypto';
import { resolveEvidence } from './visual-evidence.mjs';

export const PROPOSITION_POLICY_ID = 'ht-propositions/1';
export const PROPOSITION_SCHEMA = 'ht-proposition/1';

/** Bounds of one ledger. Anything beyond them is counted (never silently ignored). */
export const PROPOSITION_LIMITS = Object.freeze({
  maxPropositions: 40,
  maxNotes: 6,
  maxEvidence: 6,
  maxStatementChars: 1200,
  maxNoteChars: 600,
});

const NOTE_TEXT_KEYS = ['statement', 'text', 'description', 'summary', 'premise', 'reason', 'name', 'title', 'value'];
const NOTE_EVIDENCE_KEYS = ['evidence', 'sourceSpan', 'evidenceSpans', 'spans'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';

/** Canonical JSON (sorted keys, undefined skipped). */
export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonicalJson(x))).join(',')}]`;
  if (isObject(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export const digestOf = (v) => createHash('sha256').update(canonicalJson(v), 'utf8').digest('hex');

function clip(s, max) {
  if (s.length <= max) return { text: s, clipped: false };
  let end = max;
  const last = s.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: s.slice(0, end), clipped: true };
}

/**
 * Check a list (or one entry) of cited evidence against the CURRENT dossier. Each result keeps what the host
 * established: a resolved text span (exact literal from the source), a resolved page reference (identities and
 * page range only) or an unavailable entry with the reason. Never repaired, never searched for elsewhere.
 */
export function checkEvidenceList(dossier, raw, maxEntries) {
  if (raw === undefined || raw === null) return { entries: [], omitted: 0 };
  const list = Array.isArray(raw) ? raw : [raw];
  const entries = [];
  for (const item of list.slice(0, maxEntries)) {
    let r;
    try {
      r = resolveEvidence(dossier, item);
    } catch (e) {
      r = { status: 'unavailable', reason: String(e?.message ?? e).slice(0, 200) };
    }
    if (r.status === 'resolved' && r.kind === 'span') {
      const { documentId, version, hash, start, end, literal } = r.span;
      entries.push({ status: 'resolved', kind: 'span', documentId, version, hash, start, end, literal });
    } else if (r.status === 'resolved' && r.kind === 'page') {
      entries.push({
        status: 'resolved',
        kind: 'page-evidence',
        documentId: r.page.documentId,
        version: r.page.version,
        hash: r.page.hash,
        mediaIdentity: r.page.mediaIdentity,
        bytesSha256: r.page.bytesSha256,
        page: r.page.pageNumber,
        observation: r.page.observation,
      });
    } else {
      entries.push({
        status: 'unavailable',
        reason: String(r.reason ?? 'unavailable').slice(0, 200),
        ...(isObject(item) && typeof item.literal === 'string' ? { claimedLiteral: clip(item.literal, 400).text } : {}),
      });
    }
  }
  return { entries, omitted: Math.max(0, list.length - entries.length) };
}

/** A note (string or object) of a model record, as attributed text plus its checked citations. */
function readNote(dossier, raw, limits) {
  if (typeof raw === 'string') {
    const c = clip(raw, limits.maxNoteChars);
    return isNonEmptyString(raw) ? { text: c.text, ...(c.clipped ? { clipped: true } : {}), evidence: [] } : null;
  }
  if (!isObject(raw)) return null;
  const key = NOTE_TEXT_KEYS.find((k) => typeof raw[k] === 'string' && raw[k].trim() !== '');
  const evidence = [];
  for (const k of NOTE_EVIDENCE_KEYS) {
    if (raw[k] !== undefined) evidence.push(...checkEvidenceList(dossier, raw[k], limits.maxEvidence).entries);
  }
  if (key === undefined && evidence.length === 0) return null;
  const c = key === undefined ? { text: null, clipped: false } : clip(raw[key], limits.maxNoteChars);
  return { text: c.text, ...(c.clipped ? { clipped: true } : {}), evidence: evidence.slice(0, limits.maxEvidence) };
}

function readNotes(dossier, raw, limits) {
  if (raw === undefined || raw === null) return { notes: [], omitted: 0 };
  const list = Array.isArray(raw) ? raw : [raw];
  const notes = [];
  for (const item of list) {
    const n = readNote(dossier, item, limits);
    if (n !== null) notes.push(n);
  }
  return { notes: notes.slice(0, limits.maxNotes), omitted: Math.max(0, notes.length - limits.maxNotes) };
}

/**
 * Build the proposition ledger from retained model records.
 *
 * @param {{
 *   dossier: object,
 *   groups: { taskId: string, role: string, kind: 'claim' | 'observation', items: unknown[] }[],
 *   limits?: Partial<typeof PROPOSITION_LIMITS>,
 * }} args
 */
export function buildPropositions({ dossier, groups, limits: override } = {}) {
  const limits = { ...PROPOSITION_LIMITS, ...(override ?? {}) };
  const propositions = [];
  const excluded = [];
  let omitted = 0;
  const usedRefs = new Set();
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!isObject(group) || !isNonEmptyString(group.taskId) || !Array.isArray(group.items)) continue;
    group.items.forEach((item, index) => {
      const origin = { taskId: group.taskId, role: group.role, kind: group.kind, itemId: null, index };
      if (!isObject(item)) {
        excluded.push({ origin, reason: 'not-an-object' });
        return;
      }
      const itemId = isNonEmptyString(item.id) ? item.id : null;
      origin.itemId = itemId;
      const statementRaw = typeof item.assertion === 'string' ? item.assertion : typeof item.statement === 'string' ? item.statement : '';
      if (statementRaw.trim() === '') {
        excluded.push({ origin, reason: 'no-statement' });
        return;
      }
      if (propositions.length >= limits.maxPropositions) {
        omitted += 1;
        return;
      }
      let ref = `${group.taskId}::${itemId ?? `#${index + 1}`}`;
      for (let k = 2; usedRefs.has(ref); k += 1) ref = `${group.taskId}::${itemId ?? `#${index + 1}`}~${k}`;
      usedRefs.add(ref);
      const statement = clip(statementRaw, limits.maxStatementChars);
      const supporting = checkEvidenceList(dossier, item.supportingEvidence ?? item.evidence, limits.maxEvidence);
      const counter = checkEvidenceList(dossier, item.counterEvidence, limits.maxEvidence);
      const actor = readNotes(dossier, item.actor, limits);
      const scope = readNotes(dossier, item.scope, limits);
      const conditions = readNotes(dossier, item.conditions, limits);
      const exceptions = readNotes(dossier, item.exceptions, limits);
      const resolved = supporting.entries.filter((e) => e.status === 'resolved').length;
      propositions.push({
        schema: PROPOSITION_SCHEMA,
        ref,
        origin,
        // Everything below is the MODEL's reading, copied as attributed text. The host only checked the citations.
        attribution: 'model-reading',
        statement: statement.text,
        ...(statement.clipped ? { statementClipped: true } : {}),
        actor: actor.notes,
        scope: scope.notes,
        conditions: conditions.notes,
        exceptions: exceptions.notes,
        evidence: supporting.entries,
        counterEvidence: counter.entries,
        hostCheck: {
          scope: 'citations-only',
          anchored: resolved > 0,
          evidenceResolved: resolved,
          evidenceUnresolved: supporting.entries.length - resolved,
          omittedEntries: supporting.omitted + counter.omitted + actor.omitted + scope.omitted + conditions.omitted + exceptions.omitted,
        },
      });
    });
  }
  const anchored = propositions.filter((p) => p.hostCheck.anchored).length;
  return {
    policy: PROPOSITION_POLICY_ID,
    propositions,
    excluded,
    omitted,
    counts: { propositions: propositions.length, anchored, unanchored: propositions.length - anchored },
    limits: { ...limits },
    digest: digestOf(propositions),
  };
}
