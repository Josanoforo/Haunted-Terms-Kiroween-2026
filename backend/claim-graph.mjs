// Conditional claim graph and conservative invalidation (K15 S2).
//
// Pure, synchronous, dependency-free (node:crypto and ./source-dossier.mjs
// only). No network, file or environment access.
//
// The graph records WHAT a claim was derived from, never whether it is true.
// Open fields (actor, scope, conditions, exceptions, counterEvidence,
// missingPremises and any unknown field) are copied verbatim. Nothing here
// sets, infers or upgrades a "supported" status, and "unchanged" from
// invalidateClaims means only "no tracked input changed", never "still true".
//
// Tracked inputs per claim:
//   - every source cited as supporting/counter evidence (implicit dependency,
//     regardless of sourceDependencies or dependenciesComplete);
//   - every explicit sourceDependencies entry (validated against the dossier);
//   - each tracked source's title, version, text hash and canonical
//     provenance/extraction fingerprint;
//   - the opaque context identity (canonical JSON digest, key-order insensitive;
//     omitted and present are distinct);
//   - upstream claims named in dependsOnClaimIds (staleness propagates).
// dependenciesComplete === true declares that all relevant sources are
// enumerated and that dossier order and unrelated sources are irrelevant. It
// is a declaration, not a proof. Absent/false: any dossier change (membership,
// order, version, hash, title, provenance of any document) marks the claim stale.

import { createHash } from 'node:crypto';
import { resolveSpan } from './source-dossier.mjs';
import { resolveEvidence } from './visual-evidence.mjs';
import { collectEvidenceSpans } from './interpretation.mjs';

const SCHEMA = 'ht-claim-graph/1';
const INTERPRETATION_TRACKING_SCHEMA = 'ht-interpretation-tracking/1';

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

/** Canonical JSON: object keys sorted, no whitespace. Input must be JSON-safe. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function digestOf(tag, value) {
  return sha256Hex(`${tag}\n${canonicalJson(value)}`);
}

function assertDossierLike(dossier) {
  // resolveSpan asserts the dossier is a createDossier product (throws otherwise).
  resolveSpan(dossier, null);
}

function readOptions(options) {
  if (options === undefined) return { hasContext: false };
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('options, when given, must be an object { context? }');
  }
  if (options.context === undefined) return { hasContext: false };
  const context = copyJson(options.context, 'context');
  return { hasContext: true, digest: digestOf('ht-claim-context/1', context) };
}

function docFingerprint(doc) {
  return Object.freeze({
    documentId: doc.id,
    title: doc.title,
    version: doc.version,
    hash: doc.hash,
    provenanceDigest: doc.provenance === undefined ? null : digestOf('ht-claim-provenance/1', doc.provenance),
    // SM5a: original visual bytes. Present only for a document that carries them, so text-only
    // fingerprints are unchanged; a different set of original bytes is a tracked change.
    ...(doc.media === undefined ? {} : { mediaIdentity: doc.media.identity }),
  });
}

function sameFingerprint(a, b) {
  return (
    a.documentId === b.documentId &&
    a.title === b.title &&
    a.version === b.version &&
    a.hash === b.hash &&
    a.provenanceDigest === b.provenanceDigest &&
    a.mediaIdentity === b.mediaIdentity
  );
}

function changedFields(prev, next) {
  const fields = [];
  if (prev.title !== next.title) fields.push('title');
  if (prev.version !== next.version) fields.push('version');
  if (prev.hash !== next.hash) fields.push('hash');
  if (prev.provenanceDigest !== next.provenanceDigest) fields.push('provenance');
  if (prev.mediaIdentity !== next.mediaIdentity) fields.push('visual');
  return fields;
}

/** Throws on a dependency cycle (including self-dependency). */
function assertAcyclic(ids, depsOf) {
  const state = new Map(); // 1 visiting, 2 done
  const visit = (id, trail) => {
    const s = state.get(id);
    if (s === 2) return;
    if (s === 1) {
      const cycle = [...trail.slice(trail.indexOf(id)), id].join(' -> ');
      throw new TypeError(`claim dependency cycle: ${cycle}`);
    }
    state.set(id, 1);
    for (const dep of depsOf(id)) visit(dep, [...trail, id]);
    state.set(id, 2);
  };
  for (const id of ids) visit(id, []);
}

function readEvidence(dossier, claimId, field, list, required) {
  if (list === undefined) {
    if (required) throw new TypeError(`claim ${JSON.stringify(claimId)}: ${field} must be an array`);
    return [];
  }
  if (!Array.isArray(list)) {
    throw new TypeError(`claim ${JSON.stringify(claimId)}: ${field} must be an array of spans`);
  }
  return list.map((span, i) => {
    const r = resolveEvidence(dossier, span);
    if (r.status !== 'resolved') {
      throw new TypeError(`claim ${JSON.stringify(claimId)}: ${field}[${i}] is not a valid source span or page evidence: ${r.reason}`);
    }
    return r.documentId;
  });
}

/**
 * Build an immutable, JSON-safe claim graph from a dossier and claims.
 * Throws TypeError on structural failure (bad dossier, empty/duplicate claim
 * ids, unknown claim dependency, cycle, invalid span or source dependency,
 * non-JSON-safe data). Missing premises and unsupplied documents are NOT
 * failures: they are preserved as domain uncertainty.
 */
export function buildClaimGraph(dossier, claims, options) {
  assertDossierLike(dossier);
  if (!Array.isArray(claims)) throw new TypeError('claims must be an array');
  const ctx = readOptions(options);

  const copies = [];
  const ids = new Set();
  claims.forEach((raw, i) => {
    const where = `claims[${i}]`;
    if (!isPlainObject(raw)) throw new TypeError(`${where}: claim must be an object`);
    if (!isNonEmptyString(raw.id)) throw new TypeError(`${where}: id must be a non-empty string`);
    if (raw.id === '__proto__') throw new TypeError(`${where}: forbidden id __proto__`);
    if (ids.has(raw.id)) throw new TypeError(`${where}: duplicate claim id ${JSON.stringify(raw.id)}`);
    ids.add(raw.id);
    if (!isNonEmptyString(raw.assertion)) {
      throw new TypeError(`${where}: assertion must be a non-empty string`);
    }
    copies.push(copyJson(raw, where));
  });

  const docsById = new Map(dossier.documents.map((d) => [d.id, d]));
  const tracking = copies.map((claim) => {
    const label = JSON.stringify(claim.id);
    const sourceIds = new Set();
    for (const id of readEvidence(dossier, claim.id, 'supportingEvidence', claim.supportingEvidence, true)) {
      sourceIds.add(id);
    }
    for (const id of readEvidence(dossier, claim.id, 'counterEvidence', claim.counterEvidence, false)) {
      sourceIds.add(id);
    }

    if (claim.sourceDependencies !== undefined) {
      if (!Array.isArray(claim.sourceDependencies)) {
        throw new TypeError(`claim ${label}: sourceDependencies must be an array`);
      }
      claim.sourceDependencies.forEach((dep, i) => {
        const w = `claim ${label}: sourceDependencies[${i}]`;
        if (!isPlainObject(dep)) throw new TypeError(`${w} must be an object`);
        if (!isNonEmptyString(dep.documentId) || !isNonEmptyString(dep.version) || !isNonEmptyString(dep.hash)) {
          throw new TypeError(`${w} requires non-empty documentId, version and hash`);
        }
        const doc = docsById.get(dep.documentId);
        if (!doc) throw new TypeError(`${w}: document ${JSON.stringify(dep.documentId)} is not in the dossier`);
        if (doc.version !== dep.version) throw new TypeError(`${w}: version does not match the dossier`);
        if (doc.hash !== dep.hash) throw new TypeError(`${w}: hash does not match the dossier`);
        sourceIds.add(dep.documentId);
      });
    }

    let dependsOnClaimIds = [];
    if (claim.dependsOnClaimIds !== undefined) {
      if (!Array.isArray(claim.dependsOnClaimIds) || !claim.dependsOnClaimIds.every(isNonEmptyString)) {
        throw new TypeError(`claim ${label}: dependsOnClaimIds must be an array of non-empty strings`);
      }
      for (const dep of claim.dependsOnClaimIds) {
        if (!ids.has(dep)) throw new TypeError(`claim ${label}: depends on unknown claim ${JSON.stringify(dep)}`);
      }
      dependsOnClaimIds = [...new Set(claim.dependsOnClaimIds)];
    }

    if (claim.dependenciesComplete !== undefined && typeof claim.dependenciesComplete !== 'boolean') {
      throw new TypeError(`claim ${label}: dependenciesComplete, when given, must be a boolean`);
    }

    // Dossier order keeps the tracked source list deterministic.
    const sources = dossier.documents.filter((d) => sourceIds.has(d.id)).map(docFingerprint);
    return Object.freeze({
      claimId: claim.id,
      dependenciesComplete: claim.dependenciesComplete === true,
      dependsOnClaimIds: Object.freeze(dependsOnClaimIds),
      sources: Object.freeze(sources),
    });
  });

  const depMap = new Map(tracking.map((t) => [t.claimId, t.dependsOnClaimIds]));
  assertAcyclic([...ids], (id) => depMap.get(id));

  const graph = {
    schema: SCHEMA,
    claims: Object.freeze(copies),
    dossier: Object.freeze({
      identity: dossier.identity,
      documents: Object.freeze(dossier.documents.map(docFingerprint)),
    }),
    tracking: Object.freeze(tracking),
  };
  if (ctx.hasContext) graph.context = Object.freeze({ digest: ctx.digest });
  return Object.freeze(graph);
}

function assertGraph(graph) {
  const bad = (m) => {
    throw new TypeError(`graph is not a valid claim graph: ${m}`);
  };
  if (!isPlainObject(graph) || graph.schema !== SCHEMA) bad('unknown schema');
  if (!Array.isArray(graph.claims) || !Array.isArray(graph.tracking)) bad('claims/tracking must be arrays');
  if (graph.claims.length !== graph.tracking.length) bad('claims and tracking differ in length');
  if (!isPlainObject(graph.dossier) || !Array.isArray(graph.dossier.documents)) bad('missing dossier record');
  if (graph.context !== undefined && !(isPlainObject(graph.context) && isNonEmptyString(graph.context.digest))) {
    bad('context record must be { digest }');
  }
  const ids = new Set();
  graph.claims.forEach((c, i) => {
    const t = graph.tracking[i];
    if (!isPlainObject(c) || !isNonEmptyString(c.id)) bad(`claims[${i}] has no id`);
    if (ids.has(c.id)) bad(`duplicate claim id ${JSON.stringify(c.id)}`);
    ids.add(c.id);
    if (!isPlainObject(t) || t.claimId !== c.id) bad(`tracking[${i}] does not match claims[${i}]`);
    if (typeof t.dependenciesComplete !== 'boolean') bad(`tracking[${i}].dependenciesComplete`);
    if (!Array.isArray(t.dependsOnClaimIds) || !Array.isArray(t.sources)) bad(`tracking[${i}] lists`);
  });
  for (const t of graph.tracking) {
    for (const dep of t.dependsOnClaimIds) {
      if (!ids.has(dep)) bad(`claim ${JSON.stringify(t.claimId)} depends on unknown claim ${JSON.stringify(dep)}`);
    }
  }
  assertAcyclic([...ids], (id) => graph.tracking.find((t) => t.claimId === id).dependsOnClaimIds);
}

/** Describe how the whole dossier changed (membership, order, per-document fields). */
function dossierChange(prevDocs, nextDocs) {
  const prevIds = prevDocs.map((d) => d.documentId);
  const nextIds = nextDocs.map((d) => d.documentId);
  const nextById = new Map(nextDocs.map((d) => [d.documentId, d]));
  const added = nextIds.filter((id) => !prevIds.includes(id));
  const removed = prevIds.filter((id) => !nextIds.includes(id));
  const changed = [];
  for (const prev of prevDocs) {
    const next = nextById.get(prev.documentId);
    if (next && !sameFingerprint(prev, next)) {
      changed.push(Object.freeze({ documentId: prev.documentId, fields: Object.freeze(changedFields(prev, next)) }));
    }
  }
  const prevCommon = prevIds.filter((id) => nextIds.includes(id));
  const nextCommon = nextIds.filter((id) => prevIds.includes(id));
  const reordered = prevCommon.some((id, i) => id !== nextCommon[i]);
  if (added.length === 0 && removed.length === 0 && changed.length === 0 && !reordered) return null;
  return Object.freeze({
    added: Object.freeze(added),
    removed: Object.freeze(removed),
    reordered,
    changed: Object.freeze(changed),
  });
}

/**
 * Compare a previously built graph with the next dossier (and context).
 * Returns { staleClaimIds, unchangedClaimIds, reasons } where the two id lists
 * are an exclusive, complete partition of the graph's claim ids in graph order
 * and reasons maps each stale id to a non-empty array of machine-readable
 * reasons. Reason codes:
 *   context-changed      { was, now }               ('absent' | 'present')
 *   source-removed       { documentId }
 *   source-changed       { documentId, fields }     (title|version|hash|provenance)
 *   dossier-changed      { added, removed, reordered, changed }
 *                        (only for claims with incomplete dependencies)
 *   upstream-stale       { claimId }
 * Unchanged means only that no tracked input changed; it is not verification.
 */
export function invalidateClaims(graph, nextDossier, options) {
  assertGraph(graph);
  assertDossierLike(nextDossier);
  const ctx = readOptions(options);

  const nextDocs = nextDossier.documents.map(docFingerprint);
  const nextById = new Map(nextDocs.map((d) => [d.documentId, d]));

  const prevHasContext = graph.context !== undefined;
  const contextChanged =
    prevHasContext !== ctx.hasContext || (prevHasContext && graph.context.digest !== ctx.digest);
  const contextReason = Object.freeze({
    code: 'context-changed',
    was: prevHasContext ? 'present' : 'absent',
    now: ctx.hasContext ? 'present' : 'absent',
  });

  const wholeChange = dossierChange(graph.dossier.documents, nextDocs);

  const direct = new Map();
  for (const t of graph.tracking) {
    const reasons = [];
    if (contextChanged) reasons.push(contextReason);
    for (const prev of t.sources) {
      const next = nextById.get(prev.documentId);
      if (!next) {
        reasons.push(Object.freeze({ code: 'source-removed', documentId: prev.documentId }));
      } else if (!sameFingerprint(prev, next)) {
        reasons.push(
          Object.freeze({
            code: 'source-changed',
            documentId: prev.documentId,
            fields: Object.freeze(changedFields(prev, next)),
          }),
        );
      }
    }
    if (!t.dependenciesComplete && wholeChange) {
      reasons.push(Object.freeze({ code: 'dossier-changed', ...wholeChange }));
    }
    direct.set(t.claimId, reasons);
  }

  // Transitive propagation through dependsOnClaimIds (fixed point).
  const stale = new Set([...direct].filter(([, r]) => r.length > 0).map(([id]) => id));
  for (let grew = true; grew; ) {
    grew = false;
    for (const t of graph.tracking) {
      if (!stale.has(t.claimId) && t.dependsOnClaimIds.some((d) => stale.has(d))) {
        stale.add(t.claimId);
        grew = true;
      }
    }
  }

  const reasons = {};
  const staleClaimIds = [];
  const unchangedClaimIds = [];
  for (const t of graph.tracking) {
    if (!stale.has(t.claimId)) {
      unchangedClaimIds.push(t.claimId);
      continue;
    }
    staleClaimIds.push(t.claimId);
    const list = [...direct.get(t.claimId)];
    for (const dep of t.dependsOnClaimIds) {
      if (stale.has(dep)) list.push(Object.freeze({ code: 'upstream-stale', claimId: dep }));
    }
    reasons[t.claimId] = Object.freeze(list);
  }

  return Object.freeze({
    staleClaimIds: Object.freeze(staleClaimIds),
    unchangedClaimIds: Object.freeze(unchangedClaimIds),
    reasons: Object.freeze(reasons),
  });
}

// ---------------------------------------------------------------------------
// Interpretation tracking (SM1). Same principle as the claim graph: record WHAT an
// interpretation was derived from, never whether it is true. An interpretation depends on every
// source cited anywhere in it (provision, qualifiers, distinctions, alternatives, unresolved items,
// counterevidence), on the context identity and on the claims it refines. Because an interpretation
// also rests on what was NOT supplied (an absent policy, amendment or schedule), any change of the
// dossier as a whole (membership, order, any document fingerprint) makes it stale; there is no
// "dependencies complete" declaration for interpretations.

/**
 * Build an immutable, JSON-safe tracking record for structurally valid interpretations.
 * Throws TypeError on a bad dossier, missing/duplicate id or an invalid span.
 */
export function trackInterpretations(dossier, interpretations, options) {
  assertDossierLike(dossier);
  if (!Array.isArray(interpretations)) throw new TypeError('interpretations must be an array');
  const ctx = readOptions(options);
  const ids = new Set();
  const items = interpretations.map((interp, i) => {
    const where = `interpretations[${i}]`;
    if (!isPlainObject(interp)) throw new TypeError(`${where}: interpretation must be an object`);
    if (!isNonEmptyString(interp.id)) throw new TypeError(`${where}: id must be a non-empty string`);
    if (ids.has(interp.id)) throw new TypeError(`${where}: duplicate interpretation id ${JSON.stringify(interp.id)}`);
    ids.add(interp.id);
    const sourceIds = new Set();
    for (const { path, span } of collectEvidenceSpans(interp)) {
      const r = resolveEvidence(dossier, span);
      if (r.status !== 'resolved') {
        throw new TypeError(`${where}: ${path} is not a valid source span or page evidence: ${r.reason}`);
      }
      sourceIds.add(r.documentId);
    }
    const claimIds = Array.isArray(interp.claimIds) ? [...new Set(interp.claimIds.filter(isNonEmptyString))] : [];
    return Object.freeze({
      interpretationId: interp.id,
      claimIds: Object.freeze(claimIds),
      sources: Object.freeze(dossier.documents.filter((d) => sourceIds.has(d.id)).map(docFingerprint)),
    });
  });
  const tracking = {
    schema: INTERPRETATION_TRACKING_SCHEMA,
    dossier: Object.freeze({
      identity: dossier.identity,
      documents: Object.freeze(dossier.documents.map(docFingerprint)),
    }),
    items: Object.freeze(items),
  };
  if (ctx.hasContext) tracking.context = Object.freeze({ digest: ctx.digest });
  return Object.freeze(tracking);
}

/**
 * Compare a tracking record with the next dossier (and context). `options.staleClaimIds` names
 * claims known to be stale; interpretations that refine them become stale too.
 * Returns { staleInterpretationIds, unchangedInterpretationIds, reasons } with the same reason
 * codes as invalidateClaims. Unchanged means only that no tracked input changed.
 */
export function invalidateInterpretations(tracking, nextDossier, options) {
  const bad = (m) => {
    throw new TypeError(`tracking is not a valid interpretation tracking record: ${m}`);
  };
  if (!isPlainObject(tracking) || tracking.schema !== INTERPRETATION_TRACKING_SCHEMA) bad('unknown schema');
  if (!Array.isArray(tracking.items) || !isPlainObject(tracking.dossier) || !Array.isArray(tracking.dossier.documents)) {
    bad('missing items or dossier record');
  }
  assertDossierLike(nextDossier);
  const ctx = readOptions(options);
  const staleClaims = new Set(
    options && Array.isArray(options.staleClaimIds) ? options.staleClaimIds.filter(isNonEmptyString) : [],
  );

  const nextDocs = nextDossier.documents.map(docFingerprint);
  const nextById = new Map(nextDocs.map((d) => [d.documentId, d]));
  const prevHasContext = tracking.context !== undefined;
  const contextChanged =
    prevHasContext !== ctx.hasContext || (prevHasContext && tracking.context.digest !== ctx.digest);
  const wholeChange = dossierChange(tracking.dossier.documents, nextDocs);

  const staleInterpretationIds = [];
  const unchangedInterpretationIds = [];
  const reasons = {};
  for (const item of tracking.items) {
    const list = [];
    if (contextChanged) {
      list.push(
        Object.freeze({
          code: 'context-changed',
          was: prevHasContext ? 'present' : 'absent',
          now: ctx.hasContext ? 'present' : 'absent',
        }),
      );
    }
    for (const prev of item.sources) {
      const next = nextById.get(prev.documentId);
      if (!next) list.push(Object.freeze({ code: 'source-removed', documentId: prev.documentId }));
      else if (!sameFingerprint(prev, next)) {
        list.push(
          Object.freeze({
            code: 'source-changed',
            documentId: prev.documentId,
            fields: Object.freeze(changedFields(prev, next)),
          }),
        );
      }
    }
    if (wholeChange) list.push(Object.freeze({ code: 'dossier-changed', ...wholeChange }));
    for (const c of item.claimIds) {
      if (staleClaims.has(c)) list.push(Object.freeze({ code: 'upstream-stale', claimId: c }));
    }
    if (list.length === 0) unchangedInterpretationIds.push(item.interpretationId);
    else {
      staleInterpretationIds.push(item.interpretationId);
      reasons[item.interpretationId] = Object.freeze(list);
    }
  }
  return Object.freeze({
    staleInterpretationIds: Object.freeze(staleInterpretationIds),
    unchangedInterpretationIds: Object.freeze(unchangedInterpretationIds),
    reasons: Object.freeze(reasons),
  });
}
