// Rule / exception relation stage (first vertical).
//
// One bounded provider stage that receives, as typed DATA, the cited propositions of the review and the
// candidate passages the host retrieved from the CURRENT sources (propositions.mjs, retrieval.mjs), together with
// the complete original sources and the usual source tools. The model judges, for each candidate it addresses,
// whether the counterpart passage is an exception to, a limitation of, a different-scope neighbour of, unrelated
// to, or an uncertain relation with the rule, and says which actor / event / plan / service / version / period
// conditions it relied on.
//
// Two verifications stay separate and are never merged:
//   1. The JUDGMENT (relation kind, scope verdict, conditions, alternatives, abstention) is the MODEL's. It is
//      retained verbatim in `relations` and attributed to the model.
//   2. The HOST checks identity, references, spans and structure only (`relationValidation`): that the cited
//      spans resolve against the current sources (id, version, hash, offsets, literal), that proposition and
//      candidate references exist in what was supplied, that required parts are present and consistent. It never
//      certifies that the relation is right, that one passage prevails, that anything is valid or in force, or any
//      legal truth. A resolved citation proves where text is, not what it means.
//
// `presentation` is what a reader is shown, derived conservatively from both checks:
//   linked                  the model says exception/limitation, the same scope, with evidence on both sides, and
//                           the host found no structural problem. Still an attributed reading.
//   linked-with-conditions  as above, but the model attached material conditions or alternative readings.
//   not-linked              the model says different scope or unrelated.
//   uncertain               the model abstained, said uncertain, said the scope is unclear, or the relation conflicts
//                           with another relation over the same two passages. Nothing is conceded.
//   rejected-structure      a structural problem (missing evidence, citation that does not resolve, unknown
//                           reference, a scope verdict that contradicts the relation). Retained, not validated.
//
// PROVENANCE of a judgment (record `provenance` of each validation item) is a third, separate fact. A candidate id
// is a pointer, never proof that its passage was read: the host credits a candidate as judged only when the
// relation's own counterpart citation overlaps that candidate's passage AND its rule citation overlaps the cited
// text of the proposition that asked for the candidate (identity, version, hash and offsets; never prose equality).
// A relation that names candidates it did not cite is kept as the model's attributed judgment with provenance
// `unbound` (a linking presentation is lowered to `uncertain`), and the candidate stays "not evaluated". A relation
// that names no candidate (a link the model found beyond the retrieved pair) keeps its judgment with provenance
// `not-from-candidate`: nothing says which retrieved passage it consumed. Proposition references are checked the
// same way: a known ref whose proposition cites different text than the side cites is recorded as unlinked.
// Whether a judgment is relevant or true is never decided by the host.
// Absence of a relation record is "not evaluated", never "zero relations".

import { fileURLToPath } from 'node:url';
import { loadProcedure } from './global-reader.mjs';
import { runReviewStage } from './review-stage.mjs';
import { attachVisualEvidence, evidenceKey, resolveEvidence } from './visual-evidence.mjs';
import { buildPropositions, digestOf } from './propositions.mjs';
import { retrieveCandidates } from './retrieval.mjs';
import { buildEvidenceCatalog, normalizeEvidenceRefs } from './evidence-refs.mjs';

export const RELATION_STAGE = 'directed-relations';
export const RELATION_POLICY_ID = 'ht-relations/2';
export const RELATION_INPUT_NAME = 'relation_candidates';
export const RELATION_PROCEDURE_PATH = fileURLToPath(new URL('./procedures/relations.v1.json', import.meta.url));
export const RELATION_KINDS = Object.freeze(['exception', 'limitation', 'different-scope', 'unrelated', 'uncertain']);
export const SCOPE_VERDICTS = Object.freeze(['same', 'different', 'unclear']);
const LINKING = new Set(['exception', 'limitation']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim() !== '';
const clone = (v) => (v === undefined ? undefined : structuredClone(v));

// ── what the stage is given ─────────────────────────────────────────────────

/** Retained results that carry proposition sources: the final reconciliation (or, without one, the finding stages), plus the blind inventory. */
function relationGroups(results) {
  const groups = [];
  const rec = isObject(results) ? results.reconcile : undefined;
  if (isObject(rec) && Array.isArray(rec.claims) && rec.claims.length > 0) {
    groups.push({ taskId: 'reconcile', role: 'reconcile', kind: 'claim', items: rec.claims });
  } else if (isObject(results)) {
    for (const id of Object.keys(results).sort()) {
      const o = results[id];
      if (isObject(o) && ['global', 'executor', 'specialist', 'omission'].includes(o.role) && Array.isArray(o.claims) && o.claims.length > 0) {
        groups.push({ taskId: id, role: o.role, kind: 'claim', items: o.claims });
      }
    }
  }
  const inv = isObject(results) ? results.inventory : undefined;
  if (isObject(inv) && Array.isArray(inv.observations) && inv.observations.length > 0) {
    groups.push({ taskId: 'inventory', role: 'inventory', kind: 'observation', items: inv.observations });
  }
  return groups;
}

const textsOf = (notes) => notes.map((n) => ({ text: n.text, evidence: n.evidence.filter((e) => e.status === 'resolved') }));

/**
 * Host step of the stage, run by the engine on the normal route: proposition ledger -> candidate retrieval ->
 * the typed input handed to the provider. Deterministic and free of provider calls.
 */
export function prepareRelationWork({ dossier, results }) {
  const ledger = buildPropositions({ dossier, groups: relationGroups(results) });
  const retrieval = retrieveCandidates({ dossier, propositions: ledger.propositions });
  return shapeWork({ ledger, retrieval, policy: RELATION_POLICY_ID });
}

/**
 * Shared shaping of a proposition ledger and its retrieval into the typed stage input and the retained record.
 * `extraInput` / `extraRecord` are merged last (anchor variant only); with neither, the output is exactly what the
 * later relation stage has always received.
 */
function shapeWork({ ledger, retrieval, policy, extraInput, extraRecord }) {
  const candidates = retrieval.candidates;
  const propositions = ledger.propositions.map((p) => ({
    ref: p.ref,
    origin: { taskId: p.origin.taskId, role: p.origin.role, kind: p.origin.kind },
    attribution: p.attribution,
    anchored: p.hostCheck.anchored,
    statement: p.statement,
    actor: textsOf(p.actor),
    scope: textsOf(p.scope),
    conditions: textsOf(p.conditions),
    exceptions: textsOf(p.exceptions),
    evidence: p.evidence.filter((e) => e.status === 'resolved'),
    counterEvidence: p.counterEvidence.filter((e) => e.status === 'resolved'),
  }));
  const input =
    candidates.length === 0
      ? null
      : {
          policy,
          propositions,
          candidates: candidates.map((c) => ({
            candidateId: c.candidateId,
            ruleRef: c.ruleRef,
            passage: c.passage,
            cues: c.cues,
            matchedTerms: c.matchedTerms,
            lane: c.lane,
            viaReference: c.viaReference,
            citedByPropositions: c.citedByPropositions,
          })),
          retrieval: {
            method: retrieval.trace.method,
            semantics: retrieval.trace.semantics,
            limits: retrieval.trace.limits,
            selection: retrieval.trace.selection,
            references: {
              edgeCount: retrieval.trace.references.edgeCount,
              resolved: retrieval.trace.references.resolved,
              ambiguous: retrieval.trace.references.ambiguous,
              unresolved: retrieval.trace.references.unresolved,
              edges: retrieval.trace.references.edges.map((e) => ({
                edgeId: e.edgeId,
                propositionRef: e.propositionRef,
                label: e.label,
                referenceKind: e.referenceKind,
                origin: e.origin,
                requiredVersion: e.requiredVersion,
                link: e.link,
                resolution: e.resolution,
                reason: e.reason,
                destinationsFound: e.destinationsFound,
                destinations: e.destinations.map((d) => ({ kind: d.kind, documentId: d.documentId, title: d.title, version: d.version, hash: d.hash, versionCheck: d.versionCheck })),
                rejectedDestinationsCount: e.rejectedDestinationsCount,
                rejectedDestinations: e.rejectedDestinations,
                candidatesSelected: e.candidatesSelected,
              })),
            },
            digest: retrieval.trace.digest,
          },
          accounting: {
            candidateIds: candidates.map((c) => c.candidateId),
            rule:
              'Every candidateId above must end in exactly one of two places: in the candidateIds of a relation whose counterpart evidence is that candidate\'s passage and whose rule evidence is the text of the proposition it was retrieved for (ruleRef), or in coverage.skipped as {"candidateId": ..., "reason": ...} or, for several candidates with the same reason, {"candidateIds": [...], "reason": ...}. A candidate in neither counts as not evaluated. To cite a candidate\'s passage or a proposition\'s quoted text without copying offsets, put {"ref": "<candidateId>"} or {"ref": "<proposition ref>"} as an evidence entry: the host replaces it with the exact verified span. You still decide the relation, scope and conditions.',
          },
          note:
            'Candidates are a bounded selection of passages of the supplied sources: a lexical selection plus the targets of explicit references found in the quotes of a proposition (viaReference). A candidate is not proof of a relation, of a shared actor, event, plan, service, period or version, and a missing candidate is not proof of absence. A reference edge shows that a quoted text names a part such as an annex, not that the part covers the same case; when several destinations carry the label (resolution "ambiguous") the host chose none, and a label with no destination is "unresolved". When a reference names a version (requiredVersion), only a destination that verifiably carries it is offered; if none does, the edge is "unresolved" with its reason and the rejected destinations are listed, never substituted; a version qualifier that is explicit but that the host does not understand also leaves the edge unresolved (reason "version-qualifier-not-understood"). An edge whose referenceKind is "document-title-name" names a supplied document by its title instead of a part label; several documents with that name make it "ambiguous". An edge whose link.kind is "back-reference-to-rule-clause" was found in a sentence outside the rule\'s cited text that quotes the rule\'s clause label; link keeps the exact quotes of that chain and is a documentary link, not a finding about scope. The complete sources and tools remain available.',
          ...(extraInput ?? {}),
        };
  const reason =
    candidates.length > 0
      ? null
      : ledger.counts.anchored === 0
        ? 'no-anchored-propositions'
        : 'no-candidate-passages-retrieved';
  const inputDigest = input === null ? null : digestOf(input);
  return {
    ledger,
    retrieval,
    candidates,
    input,
    inputDigest,
    reason,
    // Retained in the task record: what was read, what was retrieved and exactly what was (or was not) sent.
    record: {
      policy,
      propositionPolicy: ledger.policy,
      retrievalPolicy: retrieval.policy,
      sentToProvider: input !== null,
      inputDigest,
      propositions: {
        counts: ledger.counts,
        omittedByLimit: ledger.omitted,
        excluded: ledger.excluded.slice(0, 20),
        excludedCount: ledger.excluded.length,
        digest: ledger.digest,
        items: propositions,
      },
      candidates: candidates.map((c) => ({
        candidateId: c.candidateId,
        ruleRef: c.ruleRef,
        passage: c.passage,
        rank: c.rank,
        score: c.score,
        matchedTerms: c.matchedTerms,
        cues: c.cues,
        lane: c.lane,
        viaReference: c.viaReference,
        citedByPropositions: c.citedByPropositions,
      })),
      retrieval: retrieval.trace,
      ...(extraRecord ?? {}),
    },
  };
}

// ── rule anchors for the reconciliation (before the final reading) ───────────

export const ANCHOR_POLICY_ID = 'ht-rule-anchors/1';
/** Name of the typed stage_input the reconciliation receives (DATA). Absent when there is nothing to send. */
export const ANCHOR_INPUT_NAME = 'rule_counterpart_candidates';

const hasResolvedSpan = (p) => p.evidence.some((e) => e.status === 'resolved' && e.kind === 'span');
const ANCHOR_NOTE =
  'Anchors are observations of the blind inventory (a model reading, attributed) whose cited text the host re-checked against the CURRENT sources. The host did not decide which observation is material: it took them in inventory order up to the stated limits. A missing inventory, a partial inventory, no anchor, no candidate or a candidate limit never shows that no exception exists.';

/**
 * Host step of the reconciliation: anchors from the REAL blind-inventory observations (claim-shaped, with their
 * supportingEvidence) and their verified current evidence -> candidate counterparts retrieved by the generic
 * mechanisms (BM25 triage + explicit reference edges) -> the typed `rule_counterpart_candidates` input and a
 * retained record of what was included, excluded and sent.
 *
 * Reads ONLY the retained inventory result. It never reads a historical output, a later relation record or any
 * oracle, and it never feeds anything back into the blind inventory or the global reading. Deterministic, no
 * provider call. `input` is null when there is nothing to send; the record then says why.
 *
 * @param {{ dossier: object, results: object, inventoryComplete?: boolean }} args
 */
export function prepareAnchorWork({ dossier, results, inventoryComplete }) {
  const inv = isObject(results) ? results.inventory : undefined;
  const present = isObject(inv) && Array.isArray(inv.observations);
  const source = {
    taskId: 'inventory',
    present,
    status: isObject(inv) && typeof inv.status === 'string' ? inv.status : null,
    complete: inventoryComplete === true,
    digest: isObject(inv) && typeof inv.inventoryDigest === 'string' ? inv.inventoryDigest : null,
    observations: present ? inv.observations.length : 0,
    unverifiedObservationIds: isObject(inv) && Array.isArray(inv.unverifiedObservationIds) ? inv.unverifiedObservationIds.filter((x) => typeof x === 'string') : [],
    note: ANCHOR_NOTE,
  };
  if (!present || inv.observations.length === 0) {
    const reason = present ? 'inventory-has-no-observations' : 'no-inventory';
    return {
      ledger: null,
      retrieval: null,
      candidates: [],
      input: null,
      inputDigest: null,
      reason,
      record: { policy: ANCHOR_POLICY_ID, sentToProvider: false, inputDigest: null, source, anchors: { refs: [], included: [], excluded: [], omittedByPropositionLimit: 0, skippedByQueryLimit: [] } },
    };
  }
  const ledger = buildPropositions({ dossier, groups: [{ taskId: 'inventory', role: 'inventory', kind: 'observation', items: inv.observations }] });
  // Retrieval only queries propositions whose citation resolved to an exact TEXT span. One that rests only on page
  // evidence stays in the ledger (and may be cited as a counterpart's neighbour) but is not used as a query.
  const usable = ledger.propositions.map((p) => (p.hostCheck.anchored && !hasResolvedSpan(p) ? { ...p, hostCheck: { ...p.hostCheck, anchored: false } } : p));
  const anchoredCount = usable.filter((p) => p.hostCheck.anchored).length;
  const view = { ...ledger, propositions: usable, counts: { ...ledger.counts, anchored: anchoredCount, unanchored: usable.length - anchoredCount } };
  const retrieval = retrieveCandidates({ dossier, propositions: usable });
  const queriedRefs = new Set(retrieval.trace.queries.map((q) => q.propositionRef));
  const skippedByQueryLimit = retrieval.trace.propositions.skippedByQueryLimit;
  const included = [];
  const excluded = [];
  ledger.propositions.forEach((p) => {
    const row = { ref: p.ref, itemId: p.origin.itemId, resolvedSpans: p.evidence.filter((e) => e.status === 'resolved' && e.kind === 'span').length };
    if (queriedRefs.has(p.ref)) included.push(row);
    else if (skippedByQueryLimit.includes(p.ref)) excluded.push({ ...row, reason: 'beyond-query-limit' });
    else if (!p.hostCheck.anchored) excluded.push({ ...row, reason: 'no-resolved-citation' });
    else if (!hasResolvedSpan(p)) excluded.push({ ...row, reason: 'page-evidence-only' });
    else excluded.push({ ...row, reason: 'not-queried' });
  });
  for (const e of ledger.excluded) excluded.push({ ref: null, itemId: e.origin.itemId, index: e.origin.index, reason: e.reason });
  const anchors = {
    refs: ledger.propositions.map((p) => p.ref),
    included,
    excluded,
    omittedByPropositionLimit: ledger.omitted,
    skippedByQueryLimit,
  };
  const work = shapeWork({
    ledger: view,
    retrieval,
    policy: ANCHOR_POLICY_ID,
    extraInput: {
      anchorSource: {
        origin: 'blind-inventory',
        inventoryDigest: source.digest,
        inventoryComplete: source.complete,
        inventoryStatus: source.status,
        note: ANCHOR_NOTE,
      },
    },
    extraRecord: { source, anchors },
  });
  return { ...work, anchors, source };
}

// ── validation of what the model returned (structure and citations only) ────

function checkList(dossier, list, label, issues, out) {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    issues.push({ code: 'relation-evidence-malformed', message: `${label}: evidence is not an array` });
    return;
  }
  list.forEach((entry, i) => {
    let r;
    try {
      r = resolveEvidence(dossier, entry);
    } catch (e) {
      r = { status: 'unavailable', reason: String(e?.message ?? e) };
    }
    if (r.status === 'resolved') {
      out.resolved += 1;
      if (r.kind === 'span' && isObject(r.span) && Array.isArray(out.spans)) out.spans.push(r.span);
      try {
        out.keys.push(evidenceKey(entry));
      } catch {
        /* a resolved entry always has a key; defensive only */
      }
    } else {
      out.unresolved += 1;
      issues.push({ code: 'relation-evidence-unresolved', message: `${label} #${i + 1}: ${r.reason ?? 'unavailable'}` });
    }
  });
}

function checkNested(dossier, list, label, issues, out) {
  if (list === undefined) return;
  if (!Array.isArray(list)) {
    issues.push({ code: 'relation-notes-malformed', message: `${label} is not an array` });
    return;
  }
  list.forEach((n, i) => {
    if (isObject(n)) {
      for (const k of ['evidence', 'counterEvidence']) checkList(dossier, n[k], `${label} #${i + 1} ${k}`, issues, out);
    }
  });
}

function validateSide(dossier, raw, name, label, propRefs, issues, ev) {
  if (!isObject(raw)) {
    issues.push({ code: 'relation-side-missing', message: `${label}: ${name} is missing or not an object` });
    return { present: false, refKnown: null, ref: null, keys: [], spans: [] };
  }
  let refKnown = null;
  let ref = null;
  if (raw.propositionRef !== undefined && raw.propositionRef !== null) {
    if (typeof raw.propositionRef !== 'string' || !propRefs.has(raw.propositionRef)) {
      refKnown = false;
      issues.push({ code: 'relation-unknown-proposition-ref', message: `${label}: ${name}.propositionRef does not name a supplied proposition` });
    } else {
      refKnown = true;
      ref = raw.propositionRef;
    }
  }
  if (!isNonEmptyString(raw.statement)) issues.push({ code: 'relation-side-statement-missing', message: `${label}: ${name}.statement is missing` });
  const side = { resolved: 0, unresolved: 0, keys: [], spans: [] };
  checkList(dossier, raw.evidence, `${label} ${name}.evidence`, issues, side);
  ev.resolved += side.resolved;
  ev.unresolved += side.unresolved;
  return { present: true, refKnown, ref, keys: side.keys, spans: side.spans, resolved: side.resolved };
}

// ── provenance: which retrieved pair a judgment actually consumed (identity and offsets only) ──

const sameText = (a, b) => a.documentId === b.documentId && a.version === b.version && a.hash === b.hash;
const spansOverlap = (a, b) => sameText(a, b) && a.start < b.end && b.start < a.end;
const spanEntries = (list) => (Array.isArray(list) ? list : []).filter((e) => isObject(e) && e.status === 'resolved' && e.kind === 'span');

/** How a side's proposition reference relates to the text the side cites. A reference never replaces a citation. */
function refBinding(side, propSpans) {
  if (side.refKnown === null) return 'no-reference';
  if (side.refKnown === false) return 'unknown-reference';
  const target = propSpans.get(side.ref) ?? [];
  if (target.length === 0) return 'proposition-has-no-citation';
  if (side.spans.length === 0) return 'side-has-no-citation';
  return side.spans.some((s) => target.some((t) => spansOverlap(s, t))) ? 'cited-text-overlaps-proposition' : 'cited-text-elsewhere';
}

function candidateBinding(cand, rule, counterpart, propSpans) {
  const ruleText = propSpans.get(cand.ruleRef) ?? [];
  const passage = isObject(cand.passage) ? cand.passage : null;
  const cp = passage === null || counterpart.spans.length === 0 ? 'no-citation' : counterpart.spans.some((s) => spansOverlap(s, passage)) ? 'overlaps-candidate-passage' : 'does-not-overlap-candidate-passage';
  const rl = rule.spans.length === 0 || ruleText.length === 0 ? 'no-citation' : rule.spans.some((s) => ruleText.some((t) => spansOverlap(s, t))) ? 'overlaps-asking-proposition' : 'does-not-overlap-asking-proposition';
  return { candidateId: cand.candidateId, counterpart: cp, rule: rl, bound: cp === 'overlaps-candidate-passage' && rl === 'overlaps-asking-proposition' };
}

/**
 * Host structure check of the `relations` the model returned. Returns the model's list verbatim plus one
 * validation item per relation (same index). Never drops, repairs or reorders a relation.
 */
export function validateRelations(dossier, out, supplied, stageIssues) {
  const propRefs = new Set((supplied.propositions ?? []).map((p) => p.ref));
  const candidateIds = new Set((supplied.candidates ?? []).map((c) => c.candidateId));
  const candidateById = new Map((supplied.candidates ?? []).map((c) => [c.candidateId, c]));
  const propSpans = new Map((supplied.propositions ?? []).map((p) => [p.ref, [...spanEntries(p.evidence), ...spanEntries(p.counterEvidence)]]));
  const result = { relations: [], relationValidation: null, relationCoverage: null };
  if (!Array.isArray(out.relations)) {
    stageIssues.push({ code: 'relations-malformed', message: 'relations is not an array' });
  } else {
    result.relations = clone(out.relations);
  }
  const items = [];
  const seen = new Set();
  const judged = new Set();
  const unverifiedLinks = [];
  result.relations.forEach((r, i) => {
    const issues = [];
    const provenanceIssues = [];
    const ev = { resolved: 0, unresolved: 0 };
    const id = isObject(r) && isNonEmptyString(r.id) ? r.id : null;
    const label = `relation ${id ?? `#${i + 1}`}`;
    if (!isObject(r)) {
      issues.push({ code: 'relation-malformed', message: `${label}: not an object` });
    } else {
      if (id === null) issues.push({ code: 'relation-id-missing', message: `${label}: id is missing` });
      else if (seen.has(id)) issues.push({ code: 'relation-id-duplicate', message: `${label}: duplicate id` });
      else seen.add(id);
      if (!RELATION_KINDS.includes(r.relation)) issues.push({ code: 'relation-kind-unknown', message: `${label}: relation must be one of ${RELATION_KINDS.join(', ')}` });
    }
    const rule = validateSide(dossier, isObject(r) ? r.rule : undefined, 'rule', label, propRefs, issues, ev);
    const counterpart = validateSide(dossier, isObject(r) ? r.counterpart : undefined, 'counterpart', label, propRefs, issues, ev);
    let scopeVerdict = null;
    let abstained = false;
    let conditionCount = 0;
    let candidatesKnown = null;
    const judgedHere = [];
    let candidatesMalformed = false;
    if (isObject(r)) {
      if (r.scope !== undefined) {
        if (!isObject(r.scope)) issues.push({ code: 'relation-scope-malformed', message: `${label}: scope is not an object` });
        else {
          if (SCOPE_VERDICTS.includes(r.scope.verdict)) scopeVerdict = r.scope.verdict;
          else issues.push({ code: 'relation-scope-verdict-unknown', message: `${label}: scope.verdict must be one of ${SCOPE_VERDICTS.join(', ')}` });
          if (!isNonEmptyString(r.scope.explanation)) issues.push({ code: 'relation-scope-explanation-missing', message: `${label}: scope.explanation is missing` });
          checkList(dossier, r.scope.evidence, `${label} scope.evidence`, issues, ev);
        }
      }
      checkNested(dossier, r.conditions, `${label} conditions`, issues, ev);
      checkNested(dossier, r.alternativeReadings, `${label} alternativeReadings`, issues, ev);
      checkList(dossier, r.counterEvidence, `${label} counterEvidence`, issues, ev);
      conditionCount = Array.isArray(r.conditions) ? r.conditions.length : 0;
      abstained = r.abstention !== undefined && r.abstention !== null && (isObject(r.abstention) ? isNonEmptyString(r.abstention.reason) || Object.keys(r.abstention).length > 0 : true);
      if (r.candidateIds !== undefined) {
        if (!Array.isArray(r.candidateIds) || !r.candidateIds.every((c) => typeof c === 'string')) {
          candidatesKnown = false;
          candidatesMalformed = true;
          issues.push({ code: 'relation-candidates-malformed', message: `${label}: candidateIds is not a list of strings` });
        } else {
          candidatesKnown = r.candidateIds.every((c) => candidateIds.has(c));
          for (const c of r.candidateIds) {
            if (candidateIds.has(c)) judgedHere.push(c);
            else issues.push({ code: 'relation-unknown-candidate', message: `${label}: candidateIds names "${c}", which was not supplied` });
          }
        }
      }
      if (LINKING.has(r.relation)) {
        if (rule.present && rule.resolved === 0) issues.push({ code: 'relation-rule-unanchored', message: `${label}: no citation of the rule resolves` });
        if (counterpart.present && counterpart.resolved === 0) issues.push({ code: 'relation-counterpart-unanchored', message: `${label}: no citation of the counterpart resolves` });
        if (!isObject(r.scope)) issues.push({ code: 'relation-scope-missing', message: `${label}: an ${r.relation} needs a scope judgment` });
        if (scopeVerdict === 'different') issues.push({ code: 'relation-scope-contradicts-relation', message: `${label}: the scope verdict says different but the relation is ${r.relation}` });
      }
      if (rule.keys.length > 0 && counterpart.keys.length > 0 && counterpart.keys.every((k) => rule.keys.includes(k))) {
        issues.push({ code: 'relation-same-passage', message: `${label}: the counterpart cites only text the rule already cites` });
      }
    }
    // Provenance: which retrieved pair this judgment actually consumed. Identity and offsets only.
    let provenance = null;
    let boundHere = [];
    if (isObject(r)) {
      const named = [...new Set(judgedHere)];
      const rows = named.map((cid) => candidateBinding(candidateById.get(cid), rule, counterpart, propSpans));
      boundHere = rows.filter((x) => x.bound).map((x) => x.candidateId);
      let state;
      if (candidatesMalformed) state = 'unbound';
      else if (rows.length === 0) state = Array.isArray(r.candidateIds) && r.candidateIds.length > 0 ? 'unbound' : 'not-from-candidate';
      else if (boundHere.length === rows.length) state = 'bound';
      else if (boundHere.length > 0) state = 'partly-bound';
      else state = 'unbound';
      provenance = {
        state,
        scope: 'identity-and-offsets-only',
        candidates: rows,
        ruleProposition: refBinding(rule, propSpans),
        counterpartProposition: refBinding(counterpart, propSpans),
      };
      for (const row of rows.filter((x) => !x.bound)) {
        provenanceIssues.push({
          code: 'relation-candidate-not-consumed',
          message: `${label}: names ${row.candidateId}, but its counterpart citation is ${row.counterpart} and its rule citation is ${row.rule}; the candidate is not counted as judged`,
        });
        unverifiedLinks.push({ relationId: id, candidateId: row.candidateId, counterpart: row.counterpart, rule: row.rule });
      }
      for (const [name, b] of [['rule', provenance.ruleProposition], ['counterpart', provenance.counterpartProposition]]) {
        if (b === 'cited-text-elsewhere' || b === 'proposition-has-no-citation') {
          provenanceIssues.push({ code: 'relation-proposition-evidence-unlinked', message: `${label}: ${name}.propositionRef names a proposition whose cited text is not the text this side cites (${b}); the reference is kept but not trusted` });
        }
      }
    }
    items.push({
      index: i,
      id,
      kind: isObject(r) && typeof r.relation === 'string' ? r.relation : null,
      scopeVerdict,
      abstained,
      conditionCount,
      ruleRefKnown: rule.refKnown,
      counterpartRefKnown: counterpart.refKnown,
      candidateIdsKnown: candidatesKnown,
      namedCandidateIds: judgedHere,
      judgedCandidateIds: boundHere,
      provenance,
      evidence: { resolved: ev.resolved, unresolved: ev.unresolved },
      ruleKeys: rule.keys,
      counterpartKeys: counterpart.keys,
      issues,
      provenanceIssues,
    });
  });

  // Several relations over the same two passages that disagree on whether they are linked are ambiguous.
  const groups = new Map();
  for (const it of items) {
    if (it.ruleKeys.length === 0 || it.counterpartKeys.length === 0 || it.issues.length > 0) continue;
    const key = `${[...it.ruleKeys].sort().join('|')}=>${[...it.counterpartKeys].sort().join('|')}`;
    groups.set(key, [...(groups.get(key) ?? []), it]);
  }
  for (const group of groups.values()) {
    const polarity = new Set(group.map((g) => (LINKING.has(g.kind) ? 'linked' : 'other')));
    const kinds = new Set(group.map((g) => g.kind));
    if (group.length > 1 && (polarity.size > 1 || kinds.size > 1)) {
      for (const g of group) {
        g.conflictsWith = group.filter((x) => x !== g).map((x) => x.id);
        g.issues.push({ code: 'relation-conflict', message: `relation ${g.id}: another relation over the same two passages reaches a different kind` });
      }
    }
  }

  for (const it of items) {
    const structural = it.issues.filter((x) => x.code !== 'relation-conflict');
    it.structure = structural.length === 0 ? 'valid' : 'invalid';
    if (it.structure === 'valid') for (const c of it.judgedCandidateIds) judged.add(c);
    if (it.structure === 'invalid') it.presentation = 'rejected-structure';
    else if (it.conflictsWith !== undefined || it.abstained || it.kind === 'uncertain' || it.scopeVerdict === 'unclear') it.presentation = 'uncertain';
    else if (it.kind === 'different-scope' || it.kind === 'unrelated' || it.scopeVerdict === 'different') it.presentation = 'not-linked';
    else if (LINKING.has(it.kind) && it.scopeVerdict === 'same') it.presentation = it.conditionCount > 0 ? 'linked-with-conditions' : 'linked';
    else it.presentation = 'uncertain';
    // A relation that names a retrieved pair it did not cite cannot be presented as a link: nothing is conceded from it.
    if ((it.presentation === 'linked' || it.presentation === 'linked-with-conditions') && it.provenance !== null && it.provenance.state === 'unbound') it.presentation = 'uncertain';
    delete it.ruleKeys;
    delete it.counterpartKeys;
    // Provenance notes are shown with the issues but never decide `structure`.
    it.issues.push(...it.provenanceIssues);
    delete it.provenanceIssues;
    for (const x of it.issues) stageIssues.push({ code: x.code, message: x.message });
  }

  // Candidates the model neither judged (structurally valid relation) nor skipped with a stated reason are not evaluated.
  const skipped = [];
  const cov = isObject(out.coverage) ? out.coverage : null;
  if (out.coverage !== undefined && cov === null) stageIssues.push({ code: 'relation-coverage-malformed', message: 'coverage is not an object' });
  if (cov !== null && Array.isArray(cov.skipped)) {
    const seenSkip = new Set();
    for (const s of cov.skipped) {
      if (!isObject(s) || !isNonEmptyString(s.reason)) continue;
      // Compact form: one reason for several candidates. Each id is still checked against what was supplied.
      const named = typeof s.candidateId === 'string' ? [s.candidateId] : Array.isArray(s.candidateIds) ? s.candidateIds.filter((x) => typeof x === 'string') : [];
      for (const id of named) {
        if (candidateIds.has(id) && !seenSkip.has(id)) {
          seenSkip.add(id);
          skipped.push({ candidateId: id, reason: s.reason });
        }
      }
    }
  }
  const accounted = new Set([...judged, ...skipped.map((s) => s.candidateId)]);
  const unaccounted = [...candidateIds].filter((c) => !accounted.has(c));
  if (unaccounted.length > 0) {
    stageIssues.push({
      code: 'relation-candidates-unaccounted',
      message: `${unaccounted.length} supplied candidate(s) were neither judged by a structurally valid relation nor skipped with a reason: ${unaccounted.slice(0, 10).join(', ')}`,
    });
  }
  result.relationValidation = {
    scope: 'structure-and-citations-only',
    note: 'The host checked identities, references, citations and structure. It did not check that any relation, scope verdict or condition is right, and it certifies no priority, validity or legal effect.',
    items,
  };
  result.relationCoverage = {
    candidates: { total: candidateIds.size, ids: [...candidateIds] },
    judged: [...judged].sort(),
    skipped,
    unverifiedLinks,
    unaccounted,
    state: unaccounted.length === 0 ? 'all-accounted' : 'some-not-evaluated',
  };
  return result;
}

// ── one bounded correction of a structurally invalid reply ───────────────────
//
// A reply that ends normally (a `final` output, not truncated) but fails ONLY the host's accounting and consistency
// checks (a candidate named but not cited, a candidate neither judged nor skipped, two verdicts over the same two
// passages, a malformed candidate list or duplicate id) gets exactly ONE correction request. Never for a transport
// error, an unknown outcome, a truncated or non-`end_turn` stop, a cancellation, a refused budget, an unknown
// citation or any other class of problem, and never for a valid reply.
//
// The request carries the same procedure (the engine's pre-dispatch guard still verifies it), the same sources and
// the same `relation_candidates`, plus one small `relation_repair` DATA input: the exact affected ids and pairs, the
// allowed rule and counterpart references of each affected candidate, and the ids the first reply already settled.
// Relations of the first reply that are structurally valid and uncontested are KEPT verbatim by the host; the reply
// replaces only the rest. The merged ledger is validated again with exactly the same checks; the correction never
// relaxes them. The model's own verdict, uncertainty or reasoned skip is required for every affected candidate. The
// host adds nothing and drops a contradiction only by retaining it in `relationRepair.initial`.

export const RELATION_REPAIR_POLICY_ID = 'ht-relation-repair/1';
/** Name of the typed stage_input that carries the correction feedback (DATA). */
export const RELATION_REPAIR_INPUT_NAME = 'relation_repair';
const REPAIR_TRIGGERS = new Set([
  'relation-candidates-unaccounted',
  'relation-candidate-not-consumed',
  'relation-conflict',
  'relation-unknown-candidate',
  'relation-candidates-malformed',
  'relation-id-duplicate',
  'relation-id-missing',
  'relations-malformed',
  'relation-coverage-malformed',
]);
const REPAIR_COMPANIONS = new Set(['relation-proposition-evidence-unlinked']);
const MAX_RECORDED_ISSUES = 50;

const unknownAttempt = (a) => {
  const m = isObject(a) && isObject(a.metadata) ? a.metadata : {};
  return m.outcomeKnown === false || m.outcome === 'unknown' || (isObject(m.retention) && m.retention.bookingSaved === false);
};
const issueRow = (i) => ({ code: i.code, message: String(i.message ?? '').slice(0, 300) });

/** Why this reply may not be corrected (null = it may). Pure. */
function repairBlocked({ stage, issues, signal }) {
  if (signal?.aborted) return 'cancelled';
  if (stage.truncated === true) return 'truncated';
  const attempts = Array.isArray(stage.providerAttempts) ? stage.providerAttempts : [];
  if (attempts.some(unknownAttempt)) return 'outcome-unknown';
  const last = attempts[attempts.length - 1];
  const m = isObject(last) && isObject(last.metadata) ? last.metadata : {};
  if (m.truncated === true || (typeof m.stopReason === 'string' && m.stopReason !== 'end_turn')) return 'not-end-turn';
  if (issues.length === 0) return 'valid';
  if (!issues.every((i) => REPAIR_TRIGGERS.has(i.code) || REPAIR_COMPANIONS.has(i.code))) return 'not-structural';
  if (!issues.some((i) => REPAIR_TRIGGERS.has(i.code))) return 'not-structural';
  return null;
}

/** What to keep from the first reply and what to ask about, from the host's own validation. Pure. */
function planRepair({ v, issues, input }) {
  const items = v.relationValidation.items;
  const idCount = new Map();
  for (const it of items) if (it.id !== null) idCount.set(it.id, (idCount.get(it.id) ?? 0) + 1);
  const kept = items.filter((it) => it.structure === 'valid' && it.issues.length === 0 && it.id !== null && idCount.get(it.id) === 1);
  const keptIdx = new Set(kept.map((it) => it.index));
  const dropped = items.filter((it) => !keptIdx.has(it.index));
  const settledByRelation = new Set(kept.flatMap((it) => it.judgedCandidateIds));
  const cov = v.relationCoverage;
  const order = input.candidates.map((c) => c.candidateId);
  const want = new Set([...cov.unaccounted, ...cov.unverifiedLinks.map((u) => u.candidateId), ...dropped.flatMap((it) => it.namedCandidateIds)]);
  const address = order.filter((c) => want.has(c) && !settledByRelation.has(c));
  const ruleRefOf = new Map(input.candidates.map((c) => [c.candidateId, c.ruleRef]));
  const conflicts = [];
  const seenGroup = new Set();
  for (const it of items) {
    if (it.conflictsWith === undefined) continue;
    const ids = [it.id, ...it.conflictsWith].map(String).sort();
    const key = ids.join('|');
    if (seenGroup.has(key)) continue;
    seenGroup.add(key);
    const members = items.filter((x) => ids.includes(String(x.id)) && x.conflictsWith !== undefined);
    conflicts.push({ relations: ids, kinds: members.map((x) => x.kind), candidates: [...new Set(members.flatMap((x) => x.namedCandidateIds))] });
  }
  const main = new Set(['relation-candidates-unaccounted', 'relation-candidate-not-consumed', 'relation-conflict', 'relation-proposition-evidence-unlinked']);
  const other = issues.filter((i) => !main.has(i.code)).slice(0, 10).map(issueRow);
  const keptSkips = cov.skipped.map((s) => s.candidateId);
  const feedback = {
    policy: RELATION_REPAIR_POLICY_ID,
    problems: {
      unaccounted: cov.unaccounted,
      notConsumed: cov.unverifiedLinks.map((u) => ({ relation: u.relationId, candidate: u.candidateId, counterpart: u.counterpart, rule: u.rule })),
      conflicts,
      other,
    },
    // [candidateId, ruleRef]: cite the candidate as {"ref": candidateId} and the rule as {"ref": ruleRef}.
    address: address.map((c) => [c, ruleRefOf.get(c) ?? null]),
    settled: [...new Set([...settledByRelation, ...keptSkips.filter((c) => !address.includes(c))])],
    usedRelationIds: kept.map((it) => it.id),
    needsNewRelation: address.length === 0 && conflicts.length > 0,
  };
  return { feedback, kept, dropped, keptIdx, address, conflicts };
}

const namedIds = (rels) => rels.flatMap((r) => (isObject(r) && Array.isArray(r.candidateIds) ? r.candidateIds.filter((c) => typeof c === 'string') : []));

/** Merge the first reply's kept relations with the correction; returns the output to validate and the merge issues. */
function mergeRepair({ firstOut, plan, replyOut, v }) {
  const issues = [];
  const reply = isObject(replyOut) ? replyOut : {};
  if (reply.relations !== undefined && !Array.isArray(reply.relations)) issues.push({ code: 'relations-malformed', message: 'correction: relations is not an array' });
  if (reply.coverage !== undefined && !isObject(reply.coverage)) issues.push({ code: 'relation-coverage-malformed', message: 'correction: coverage is not an object' });
  const newRels = Array.isArray(reply.relations) ? reply.relations : [];
  const keptRels = plan.kept.map((it) => v.relations[it.index]);
  const replySkips = isObject(reply.coverage) && Array.isArray(reply.coverage.skipped) ? reply.coverage.skipped : [];
  const skippedIds = (list) =>
    list.flatMap((s) => (isObject(s) ? (typeof s.candidateId === 'string' ? [s.candidateId] : Array.isArray(s.candidateIds) ? s.candidateIds.filter((x) => typeof x === 'string') : []) : []));
  const replyNamed = new Set([...namedIds(newRels), ...skippedIds(replySkips)]);
  // First-reply skips stay, except for a candidate the correction now addresses (one place per candidate).
  const keptSkips = v.relationCoverage.skipped.filter((s) => !replyNamed.has(s.candidateId));
  const settledByKept = new Set(plan.kept.flatMap((it) => it.judgedCandidateIds));
  const doubled = [...new Set(namedIds(newRels).filter((c) => settledByKept.has(c)))];
  if (doubled.length > 0) issues.push({ code: 'relation-repair-double-counted', message: `the correction names ${doubled.slice(0, 10).join(', ')}, already judged by a relation of the first reply that was kept` });
  const missed = plan.address.filter((c) => !replyNamed.has(c));
  if (missed.length > 0) issues.push({ code: 'relation-repair-not-addressed', message: `the correction does not address ${missed.length} affected candidate(s): ${missed.slice(0, 10).join(', ')}` });
  if (plan.feedback.needsNewRelation && newRels.length === 0) issues.push({ code: 'relation-repair-conflict-unresolved', message: 'the correction gives no relation for the conflicting relations that were set aside' });
  const firstSkipped = isObject(firstOut.coverage) ? firstOut.coverage : {};
  const merged = {
    ...firstOut,
    ...Object.fromEntries(Object.entries(reply).filter(([k]) => !['relations', 'coverage', 'missingPremises'].includes(k))),
    relations: [...keptRels, ...newRels],
    coverage: { ...firstSkipped, skipped: [...keptSkips, ...replySkips] },
  };
  const mp = [...(Array.isArray(firstOut.missingPremises) ? firstOut.missingPremises : []), ...(Array.isArray(reply.missingPremises) ? reply.missingPremises : [])];
  if (mp.length > 0 || firstOut.missingPremises !== undefined || reply.missingPremises !== undefined) merged.missingPremises = mp;
  return { merged, issues };
}

// ── the stage ───────────────────────────────────────────────────────────────

/**
 * @param {{dossier:object, context?:unknown, procedurePath?:string, provider:Function, maxToolRounds?:number,
 *          signal?:AbortSignal, input:object, allowRepair?:boolean}} args  `input` is the typed `relation_candidates` value from prepareRelationWork.
 *          `allowRepair: false` disables the single correction request (the engine sets it for local replays).
 */
export async function runRelationReview({ dossier, context, procedurePath = RELATION_PROCEDURE_PATH, provider, maxToolRounds, signal, input, allowRepair = true }) {
  const result = {
    status: 'failed',
    stage: RELATION_STAGE,
    procedure: null,
    relations: [],
    relationValidation: null,
    relationCoverage: null,
    missingPremises: [],
    extra: {},
    truncated: false,
    toolRounds: 0,
    providerCalls: 0,
    toolTranscript: [],
    issues: [],
    error: undefined,
  };
  if (!isObject(input) || !Array.isArray(input.candidates) || input.candidates.length === 0 || !Array.isArray(input.propositions)) {
    result.issues.push({ code: 'relation-input-missing', message: 'no relation candidates supplied' });
    return result;
  }
  const loaded = await loadProcedure(procedurePath);
  if (!loaded.ok) {
    result.issues.push({ code: loaded.code, message: loaded.message });
    return result; // the provider is never called
  }
  result.procedure = loaded.meta;
  const args = {
    stage: RELATION_STAGE,
    procedure: loaded.procedure,
    dossier,
    context,
    provider,
    signal,
    stageInputs: [{ name: RELATION_INPUT_NAME, value: clone(input) }],
  };
  if (maxToolRounds !== undefined) args.maxToolRounds = maxToolRounds;
  const stage = await runReviewStage(args);
  result.truncated = stage.truncated;
  result.toolRounds = stage.toolRounds;
  result.providerCalls = stage.providerCalls;
  result.toolTranscript = stage.transcript;
  result.issues.push(...stage.issues);
  result.error = stage.error;
  if (stage.providerAttempts) result.providerAttempts = stage.providerAttempts;
  if (stage.status !== 'final') {
    result.status = stage.status;
    return result;
  }
  const catalog = buildEvidenceCatalog(input);
  const normalized = normalizeEvidenceRefs(dossier, stage.final, { catalog });
  let out = normalized.output;
  const issues = result.issues;
  if (normalized.record !== null) result.evidenceReferences = normalized.record;
  issues.push(...normalized.issues);
  if (stage.truncated) issues.push({ code: 'truncated', message: 'provider output was truncated; later parts may not have been read' });
  const supplied = { propositions: input.propositions, candidates: input.candidates };
  let v = validateRelations(dossier, out, supplied, issues);

  // One bounded correction for a known structural failure of a normally ended reply.
  const blocked = allowRepair ? repairBlocked({ stage, issues, signal }) : 'disabled';
  if (blocked === null) {
    const firstIssues = issues.map(issueRow);
    const plan = planRepair({ v, issues, input });
    const record = {
      policy: RELATION_REPAIR_POLICY_ID,
      attempted: true,
      outcome: 'not-repaired',
      trigger: [...new Set(issues.map((i) => i.code))],
      initial: {
        issues: firstIssues.slice(0, MAX_RECORDED_ISSUES),
        issueCount: firstIssues.length,
        relationCoverage: { state: v.relationCoverage.state, unaccounted: v.relationCoverage.unaccounted, unverifiedLinks: v.relationCoverage.unverifiedLinks },
        relations: v.relationValidation.items.map((it) => ({
          id: it.id,
          kind: it.kind,
          structure: it.structure,
          presentation: it.presentation,
          candidates: it.namedCandidateIds,
          ...(it.conflictsWith !== undefined ? { conflictsWith: it.conflictsWith } : {}),
        })),
      },
      request: { address: plan.address, kept: plan.kept.map((it) => it.id), settled: plan.feedback.settled.length },
    };
    result.relationRepair = record;
    const firstCalls = stage.providerCalls;
    const rstage = await runReviewStage({
      ...args,
      maxToolRounds: 0,
      stageInputs: [...args.stageInputs, { name: RELATION_REPAIR_INPUT_NAME, value: plan.feedback }],
    });
    // Aggregate every paid attempt of both requests; renumber the second request's attempts after the first's.
    result.providerCalls = firstCalls + rstage.providerCalls;
    result.toolRounds += rstage.toolRounds;
    result.toolTranscript = [...result.toolTranscript, ...rstage.transcript];
    if (rstage.providerAttempts) {
      result.providerAttempts = [...(result.providerAttempts ?? []), ...rstage.providerAttempts.map((a) => ({ ...a, attempt: a.attempt + firstCalls }))];
    }
    record.calls = rstage.providerCalls;
    const providerError = rstage.issues.some((i) => i.code === 'provider-error');
    const lastMeta = rstage.providerAttempts?.[rstage.providerAttempts.length - 1]?.metadata;
    if (providerError && (lastMeta?.outcomeKnown !== true || signal?.aborted)) {
      // Dispatched with an unknown outcome (or cancelled in flight): never retried, never turned into a result.
      record.outcome = 'failed';
      record.reason = 'provider-error';
      result.status = 'failed';
      result.issues = rstage.issues.map((i) => ({ ...i }));
      result.error = rstage.error;
      fillFrom(result, v, out);
      return result;
    }
    if (rstage.status !== 'final' || rstage.truncated === true) {
      record.outcome = 'not-repaired';
      record.reason = rstage.status !== 'final' ? rstage.issues.map((i) => i.code).filter(Boolean)[0] ?? rstage.status : 'truncated';
    } else {
      const rnorm = normalizeEvidenceRefs(dossier, rstage.final, { catalog });
      if (rnorm.record !== null) record.evidenceReferences = rnorm.record;
      const { merged, issues: mergeIssues } = mergeRepair({ firstOut: out, plan, replyOut: rnorm.output, v });
      const second = [...rnorm.issues, ...mergeIssues];
      const v2 = validateRelations(dossier, merged, supplied, second);
      const judged = new Set(v2.relationCoverage.judged);
      const both = v2.relationCoverage.skipped.map((s) => s.candidateId).filter((c) => judged.has(c));
      if (both.length > 0) second.push({ code: 'relation-repair-judged-and-skipped', message: `candidate(s) both judged and skipped: ${[...new Set(both)].slice(0, 10).join(', ')}` });
      issues.length = 0;
      issues.push(...second);
      v = v2;
      out = merged;
      record.outcome = issues.length === 0 ? 'repaired' : 'still-invalid';
    }
  }
  fillFrom(result, v, out);
  attachVisualEvidence(dossier, result, { relations: result.relations, missingPremises: result.missingPremises, extra: result.extra }, issues);
  result.status = issues.length === 0 ? 'complete' : 'partial';
  return result;
}

/** Copy the validated reply into the result. */
function fillFrom(result, v, out) {
  const issues = result.issues;
  result.relations = v.relations;
  result.relationValidation = v.relationValidation;
  result.relationCoverage = v.relationCoverage;
  if (out.missingPremises !== undefined) {
    if (Array.isArray(out.missingPremises)) result.missingPremises = clone(out.missingPremises);
    else issues.push({ code: 'missing-premises-malformed', message: 'missingPremises is not an array' });
  }
  result.extra = {};
  for (const [k, val] of Object.entries(out)) {
    if (!['relations', 'coverage', 'missingPremises'].includes(k)) result.extra[k] = clone(val);
  }
  if (isObject(out.coverage)) result.extra.coverage = clone(out.coverage);
}
