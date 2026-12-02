// Revision-candidate and reuse-decision contract (K16.3).
//
// Pure functions, no storage, no model call, no engine scheduling. The HTTP lineage layer
// (review-http.mjs) persists the record this module builds, inside the same private, atomic,
// never-overwriting lineage file that already holds `previousJobId` and the mechanical change impact.
//
// What a record is:
//   - HISTORICAL binding (immutable origin): the explicitly linked previous job, its retained FINAL stage
//     result (digest), the model/policy/procedure snapshot it was actually produced under, and the source
//     / text / provenance / media identities and context identity it was produced from.
//   - CURRENT binding: the identities of the job being created now. Stated separately; never merged.
//   - CANDIDATES: prior claims / interpretations of that one previous job, each with its own origin,
//     item digest, mechanical change status (from claim-graph / interpretation tracking), tracked source
//     dependencies, upstream claim dependencies, negative dependencies (missing premises / documents /
//     context / precedence / authority named by the previous review) and uncertainty.
//
// What a record is NOT: a current interpretation. Every candidate carries `currentValidity: 'pending'` and
// `acceptedAsCurrent: false`. A mechanically unchanged candidate is not semantically valid. Rejected
// candidates stay as history. Nothing here moves an old span into a new document version; coordinates
// belong to the previous job's dossier and are reachable only through that job.
//
// Isolation: candidates are exposed through the lineage envelope only. They are never an input to the
// global reader or to the blind source inventory, and nothing here is a global / cross-user memory: only
// the explicitly linked previous job is considered.

//
// K16.4a: the same module also owns the ACYCLIC execution-plan identity and the pure functions the review
// engine uses to consume a committed record (see "execution plan" below). Identity layering:
//   - plan identity (`executionPlan.identity`): digest of the immutable origin (the linked previous job, its
//     retained final result), the candidate semantic inputs, the scope, the producer/procedure identity and
//     the CURRENT dossier/context identities. It contains neither the current job id nor the sealed record
//     digest, so a job identity may include it without a circular hash.
//   - sealed record digest (`digest`): covers the whole record, including `binding.current.jobId/jobIdentity`.
//     It is never fed back into the job identity. `verifyExecutionRelation` checks the final relation.

import { createHash } from 'node:crypto';
import { buildRegistry } from './investigation.mjs';
import { refOf } from './review-obligations.mjs';
import { APPLIED_ROLE, appliedDecisionsOf, collectPriorDirectedWork, currentUseByCandidate, workReuseView } from './work-reuse.mjs';

export const REVISION_SCHEMA = 'ht-revision-candidates/1';
export const REVISION_POLICY_ID = 'ht-revision-policy/1';
export const EXECUTION_PLAN_SCHEMA = 'ht-revision-execution-plan/1';
export const REVISION_TASK_SCHEMA = 'ht-revision-task/1';
export const SETTLEMENT_POLICY_ID = 'ht-revision-settlement/1';
/** Id and kind of the local engine task that carries the frozen execution plan. */
export const REVISION_TASK_ID = 'revision';
export const MAX_CANDIDATES = 400;
/** Most pending candidates given to the current omission / challenge / reconciliation stages. */
export const MAX_PRESENTED_CANDIDATES = 80;
/** Most earlier pending/blocked investigations considered for reopening. */
export const MAX_HISTORICAL_INVESTIGATIONS = 12;
export const CANDIDATE_STATES = Object.freeze(['provisional', 'awaiting-current-source-revalidation', 'rejected']);

const MAX_LABEL = 300;
const MAX_NEGATIVE_ITEMS = 20;
const TEXT_KEYS = ['description', 'premise', 'text', 'question', 'summary', 'reason', 'request'];
const PROVENANCE_KEYS = new Set(['providerAttempts', 'requestTrace', 'providerCalls', 'providerSummary', 'retentionWarnings', 'reuse', 'originalProvenance']);

export class RevisionError extends Error {
  constructor(code) {
    super(code);
    this.name = 'RevisionError';
    this.code = code;
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const jsonCopy = (v) => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

/** Canonical JSON (sorted keys, undefined members skipped). */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`;
  if (isObject(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const digestOf = (v) => sha256(canonical(v));

// ------------------------------------------------------------------ identities

function describeDossier(dossier) {
  return {
    identity: dossier.identity,
    documents: dossier.documents.map((d) => ({
      documentId: d.id,
      title: d.title,
      version: d.version,
      hash: d.hash,
      length: d.length ?? null,
      provenanceDigest: d.provenance === undefined ? null : digestOf(d.provenance),
      mediaIdentity: d.media === undefined ? null : (d.media.identity ?? null),
      mediaBytesSha256: d.media === undefined ? null : (d.media.bytesSha256 ?? null),
    })),
  };
}

/** The context is private user data: only presence and an opaque digest are retained. */
function describeContext(context) {
  return context === undefined ? { present: false, digest: null } : { present: true, digest: digestOf(context) };
}

function diffDossiers(before, after) {
  const a = new Map(before.documents.map((d) => [d.documentId, d]));
  const b = new Map(after.documents.map((d) => [d.documentId, d]));
  const added = after.documents.filter((d) => !a.has(d.documentId)).map((d) => d.documentId);
  const removed = before.documents.filter((d) => !b.has(d.documentId)).map((d) => d.documentId);
  const common = (list, other) => list.documents.filter((d) => other.has(d.documentId)).map((d) => d.documentId);
  const orderA = common(before, b);
  const orderB = common(after, a);
  const reordered = orderA.length === orderB.length && orderA.some((id, i) => id !== orderB[i]);
  const changed = [];
  for (const id of orderA) {
    const x = a.get(id);
    const y = b.get(id);
    const fields = [];
    if (x.title !== y.title) fields.push('title');
    if (x.version !== y.version) fields.push('version');
    if (x.hash !== y.hash) fields.push('hash');
    if (x.provenanceDigest !== y.provenanceDigest) fields.push('provenance');
    if (x.mediaIdentity !== y.mediaIdentity || x.mediaBytesSha256 !== y.mediaBytesSha256) fields.push('visual');
    if (fields.length > 0) changed.push({ documentId: id, fields });
  }
  return { added, removed, reordered, changed };
}

function stageDigests(result) {
  if (!isObject(result)) return { resultDigest: digestOf(result ?? null), contentDigest: null };
  const content = {};
  for (const k of Object.keys(result)) if (!PROVENANCE_KEYS.has(k)) content[k] = result[k];
  return { resultDigest: digestOf(result), contentDigest: digestOf(content) };
}

function summarizeProcedures(procedures) {
  if (!isObject(procedures)) return { status: 'unavailable', code: 'procedure-identity-not-recorded' };
  if (procedures.status !== 'verified') return { status: 'unavailable', code: typeof procedures.code === 'string' ? procedures.code : 'procedure-snapshot-unavailable' };
  return {
    status: 'verified',
    digest: procedures.digest ?? null,
    entries: Array.isArray(procedures.entries)
      ? procedures.entries.map((e) => ({ key: e.key, file: e.file, id: e.id, version: e.version, contentHash: e.contentHash }))
      : [],
  };
}

function traceProcedures(record) {
  const seen = new Map();
  const trace = Array.isArray(record.requestTrace) ? record.requestTrace : isObject(record.requestTrace) ? [record.requestTrace] : [];
  for (const t of trace) {
    if (isObject(t) && isObject(t.procedure)) {
      const p = { id: t.procedure.id ?? null, version: t.procedure.version ?? null, instructionsDigest: t.procedure.instructionsDigest ?? null };
      seen.set(canonical(p), p);
    }
  }
  return [...seen.values()];
}

function describeFinalStage(final) {
  const { task, role } = final;
  const record = task.result;
  const base = { taskId: task.id, role, state: task.state, ...stageDigests(record) };
  if (!isObject(record)) return { ...base, producer: null };
  return {
    ...base,
    status: record.status ?? null,
    truncated: typeof record.truncated === 'boolean' ? record.truncated : null,
    claimGraphValid: record.claimGraphValid === true,
    issueCodes: (Array.isArray(record.issues) ? record.issues : []).map((i) => (isObject(i) && typeof i.code === 'string' ? i.code.slice(0, 80) : 'unknown')).slice(0, 50),
    producer: {
      engine: record.engine ?? null,
      model: record.model ?? null,
      stage: record.stage ?? null,
      procedure: isObject(record.procedure) ? jsonCopy(record.procedure) : null,
      requestProcedures: traceProcedures(record),
    },
  };
}

function compareProducers(previousJob, currentJob) {
  const differences = [];
  if (previousJob.engine !== currentJob.engine) differences.push('engine');
  if (previousJob.strategy !== currentJob.strategy) differences.push('strategy');
  if (previousJob.procedureVersion !== currentJob.procedureVersion) differences.push('procedure-version');
  if (canonical(previousJob.model ?? null) !== canonical(currentJob.model ?? null)) differences.push('model-or-policy-identity');
  if (canonical(previousJob.limits ?? null) !== canonical(currentJob.limits ?? null)) differences.push('limits');
  const snapshot = isObject(previousJob.procedures) && previousJob.procedures.status === 'verified';
  if (!snapshot) differences.push('historical-procedure-snapshot-unavailable');
  return { compatible: differences.length === 0, differences };
}

// ------------------------------------------------------------------ negative dependencies

/** Bounded, attributed description of model-reported missing / unresolved items (kept as data). */
function describeItems(value) {
  if (value === undefined || value === null) return { count: 0, items: [] };
  const list = (Array.isArray(value) ? value : [value]).filter(
    (v) => !(typeof v === 'string' && v.trim() === '') && !(isObject(v) && Object.keys(v).length === 0) && v !== null,
  );
  const items = list.slice(0, MAX_NEGATIVE_ITEMS).map((v) => {
    let text = null;
    if (typeof v === 'string') text = v;
    else if (isObject(v)) text = TEXT_KEYS.map((k) => v[k]).find((x) => typeof x === 'string' && x.trim() !== '') ?? null;
    return { description: text === null ? null : text.slice(0, MAX_LABEL), digest: digestOf(v) };
  });
  return { count: list.length, items };
}

function negativeEntries(kind, value, scope) {
  const d = describeItems(value);
  return { count: d.count, entries: d.items.map((i) => ({ scope, kind, ...i, via: 'model-attributed-previous-review' })) };
}

function jobLevelNegatives(previousJob, record) {
  const entries = [];
  let count = 0;
  const add = (kind, value) => {
    const r = negativeEntries(kind, value, 'previous-job');
    count += r.count;
    entries.push(...r.entries);
  };
  if (isObject(record)) {
    add('missing-premise', record.missingPremises);
    add('missing-source', record.missingSources);
  }
  const optional = isObject(previousJob.investigations) && Array.isArray(previousJob.investigations.optionalRequests) ? previousJob.investigations.optionalRequests : [];
  for (const r of optional) {
    if (!isObject(r)) continue;
    count += 1;
    if (entries.length < 100) {
      entries.push({
        scope: 'previous-job',
        kind: typeof r.kind === 'string' ? r.kind.slice(0, 60) : 'optional-request',
        description: typeof r.description === 'string' ? r.description.slice(0, MAX_LABEL) : null,
        digest: digestOf(r),
        via: 'model-attributed-previous-review',
      });
    }
  }
  return { count, entries: entries.slice(0, 100) };
}

// ------------------------------------------------------------------ candidates

const labelOf = (item) => {
  if (!isObject(item)) return null;
  const t = [item.assertion, item.summary].find((x) => typeof x === 'string' && x.trim() !== '');
  return t === undefined ? null : t.slice(0, MAX_LABEL);
};

function originMap(origins, idKey) {
  const m = new Map();
  if (Array.isArray(origins)) for (const o of origins) if (isObject(o) && typeof o[idKey] === 'string' && typeof o.taskId === 'string') m.set(o[idKey], o);
  return m;
}

function decide({ mechanical, producerOk, structureInvalid, scopeChanged, hasUncertainty, stageComplete, declaredComplete }) {
  const rejected = [];
  if (mechanical.status === 'stale') rejected.push('mechanically-stale');
  if (mechanical.status === 'unverifiable') rejected.push('mechanically-unverifiable');
  if (structureInvalid) rejected.push('previous-structure-invalid');
  if (!producerOk) rejected.push('producer-identity-incompatible');
  if (rejected.length > 0) return { state: 'rejected', reasons: rejected, freshScopeReview: true };
  const awaiting = [];
  if (scopeChanged) awaiting.push('global-scope-changed');
  if (hasUncertainty) awaiting.push('uncertain-dependencies');
  if (!stageComplete) awaiting.push('predecessor-stage-not-complete');
  if (declaredComplete === false) awaiting.push('dependency-completeness-undeclared');
  if (awaiting.length > 0) return { state: 'awaiting-current-source-revalidation', reasons: awaiting, freshScopeReview: true };
  return { state: 'provisional', reasons: [], freshScopeReview: false };
}

function makeCandidate(ctx, spec) {
  const itemDigest = digestOf(spec.item);
  const verdict = decide({
    mechanical: spec.mechanical,
    producerOk: ctx.producerOk,
    structureInvalid: spec.structureInvalid === true,
    scopeChanged: ctx.scopeChanged,
    hasUncertainty: spec.negatives.count > 0 || ctx.jobNegativeCount > 0,
    stageComplete: ctx.stageState === 'completed',
    declaredComplete: spec.declaredComplete,
  });
  const uncertainty = [];
  if (spec.negatives.count > 0) uncertainty.push('candidate-negative-dependencies');
  if (ctx.jobNegativeCount > 0) uncertainty.push('previous-job-negative-dependencies');
  if (ctx.stageState !== 'completed') uncertainty.push('predecessor-stage-not-complete');
  if (spec.declaredComplete === false) uncertainty.push('dependency-completeness-undeclared');
  return {
    candidateId: `rc_${digestOf({ previousJobId: ctx.previousJobId, taskId: ctx.taskId, kind: spec.kind, index: spec.index, itemDigest }).slice(0, 32)}`,
    kind: spec.kind,
    originalId: spec.originalId,
    label: labelOf(spec.item),
    state: verdict.state,
    reasons: verdict.reasons,
    requiresFreshScopeReview: verdict.freshScopeReview,
    currentValidity: 'pending',
    acceptedAsCurrent: false,
    origin: {
      jobId: ctx.previousJobId,
      taskId: ctx.taskId,
      stageRole: ctx.role,
      stageState: ctx.stageState,
      producedByTaskId: spec.producedByTaskId ?? ctx.taskId,
      resultDigest: ctx.resultDigest,
      path: spec.path,
      itemIndex: spec.index,
      itemDigest,
      coordinates: 'previous-job-dossier-only',
    },
    mechanical: spec.mechanical,
    dependencies: {
      sources: spec.sources,
      upstreamClaimIds: spec.upstreamClaimIds,
      dependenciesComplete: spec.declaredComplete ?? null,
      negative: spec.negatives.entries,
      negativeCount: spec.negatives.count,
    },
    uncertainty,
  };
}

const trackedCopy = (sources) => (Array.isArray(sources) ? jsonCopy(sources) : []);

function claimCandidates(ctx, impact, graph, record) {
  const stale = new Set(impact.staleClaimIds);
  const tracking = new Map(graph.tracking.map((t) => [t.claimId, t]));
  const origins = originMap(record.inputClaimOrigins, 'claimId');
  const out = [];
  record.claims.forEach((claim, index) => {
    if (!isObject(claim) || typeof claim.id !== 'string') return;
    const t = tracking.get(claim.id);
    out.push(
      makeCandidate(ctx, {
        kind: 'claim',
        originalId: claim.id,
        item: claim,
        path: 'claims',
        index,
        producedByTaskId: origins.get(claim.id)?.taskId,
        mechanical: stale.has(claim.id)
          ? { status: 'stale', reasons: jsonCopy(impact.reasons[claim.id] ?? []) }
          : { status: 'unchanged', reasons: [], note: 'mechanical-only-not-semantically-valid' },
        sources: trackedCopy(t?.sources),
        upstreamClaimIds: t ? [...t.dependsOnClaimIds] : [],
        declaredComplete: t ? t.dependenciesComplete : false,
        negatives: negativeEntries('missing-premise', claim.missingPremises, 'candidate'),
      }),
    );
  });
  return out;
}

function interpretationCandidates(ctx, impact, detail, record) {
  const stale = new Set(impact.staleInterpretationIds);
  const unchanged = new Set(impact.unchangedInterpretationIds);
  const unverifiable = new Map(impact.unverifiableInterpretations.map((u) => [u.interpretationId, u.reason]));
  const items = new Map(detail.tracking.items.map((t) => [t.interpretationId, t]));
  const origins = originMap(record.inputInterpretationOrigins, 'interpretationId');
  const out = [];
  detail.checked.validation.items.forEach((v) => {
    const raw = record.interpretations[v.index];
    const valid = v.structure === 'valid';
    const t = valid ? items.get(v.id) : undefined;
    let mechanical;
    if (!valid) mechanical = { status: 'unverifiable', reason: 'previous-interpretation-structure-invalid', reasons: [] };
    else if (stale.has(v.id)) mechanical = { status: 'stale', reasons: jsonCopy(impact.reasons[v.id] ?? []) };
    else if (unverifiable.has(v.id)) mechanical = { status: 'unverifiable', reason: unverifiable.get(v.id), reasons: [] };
    else if (unchanged.has(v.id)) mechanical = { status: 'unchanged', reasons: [], note: 'mechanical-only-not-semantically-valid' };
    else mechanical = { status: 'unverifiable', reason: 'interpretation-impact-not-reported', reasons: [] };
    const negatives = isObject(raw)
      ? (() => {
          const a = negativeEntries('unresolved-item', raw.unresolved, 'candidate');
          const b = negativeEntries('open-question', raw.questions, 'candidate');
          return { count: a.count + b.count, entries: [...a.entries, ...b.entries] };
        })()
      : { count: 0, entries: [] };
    out.push(
      makeCandidate(ctx, {
        kind: 'interpretation',
        originalId: typeof v.id === 'string' ? v.id : String(v.id),
        item: raw ?? null,
        path: 'interpretations',
        index: v.index,
        producedByTaskId: origins.get(v.id)?.taskId,
        structureInvalid: !valid,
        mechanical,
        sources: trackedCopy(t?.sources),
        upstreamClaimIds: t ? [...t.claimIds] : [],
        declaredComplete: undefined,
        negatives,
      }),
    );
  });
  return out;
}

// ------------------------------------------------------------------ record

function seal(rec) {
  return { ...rec, digest: digestOf(rec) };
}

/**
 * A committed-but-unavailable record: explicit reason, no candidates, never an invented eligibility.
 * `binding` may be partial (e.g. the build itself failed).
 */
export function unavailableRevisionRecord({ previousJobId, reason, current = null, previous = null }) {
  return seal({
    schema: REVISION_SCHEMA,
    policy: REVISION_POLICY_ID,
    status: 'unavailable',
    reason: typeof reason === 'string' ? reason.slice(0, 120) : 'revision-unavailable',
    previousJobId,
    currentOutput: 'pending',
    acceptedAsCurrent: false,
    binding: { previous, current },
    candidates: [],
    counts: { total: 0, byState: {}, byKind: {} },
    omittedCandidates: 0,
    reuseDecision: { mode: 'reuse-unavailable', executed: false, freshScopeReviewRequired: true, reasons: [typeof reason === 'string' ? reason.slice(0, 120) : 'revision-unavailable'] },
    isolation: ISOLATION,
  });
}

const ISOLATION = Object.freeze({
  linkedPreviousJobOnly: true,
  globalOrCrossUserMemory: false,
  blindInventoryReceivesCandidates: false,
  globalReaderReceivesCandidates: false,
});

/**
 * Builds the revision record for ONE explicitly linked previous job.
 *
 * @param {object} a
 * @param {string} a.previousJobId
 * @param {object} a.previousJob     engine view of the previous job (retained, historical)
 * @param {object} a.previousInput   validated frozen input of the previous job
 * @param {object} a.impact          the mechanical change impact computed for this revision
 * @param {object} a.detail          { final, graph, tracking, checked } retained by the impact computation
 * @param {object} a.currentJob      engine view of the job being created (current binding)
 * @param {object} a.current         { dossier, hasContext, context } of the current request
 */
export function buildRevisionRecord(args) {
  return evaluateRevision('record', args);
}

/**
 * K16.4a: the acyclic execution plan of ONE explicitly linked previous job, computed BEFORE the current job
 * exists. `producer` is the identity the engine will freeze for the current job
 * ({engine, strategy, procedureVersion, model, limits}); everything else is as for buildRevisionRecord
 * (without `currentJob`). Returns the plan, or {status:'unavailable', reason} when there is nothing that can
 * be bound (no previous final stage, nothing evaluable): the caller then creates an ordinary fresh job.
 */
export function buildExecutionPlan(args) {
  return evaluateRevision('plan', args);
}

const producerOf = (job) => ({
  engine: job.engine ?? null,
  strategy: job.strategy,
  procedureVersion: job.procedureVersion,
  model: jsonCopy(job.model),
  limits: jsonCopy(job.limits),
});

/**
 * Shared evaluation. `mode` 'record' needs `currentJob` (id, identity and producer facts) and returns a sealed
 * record; `mode` 'plan' needs `producer` and returns the execution plan. Both derive from the same facts, so
 * the record's `executionPlan.identity` equals the plan identity frozen in the job.
 */
function evaluateRevision(mode, { previousJobId, previousJob, previousInput, impact, detail, currentJob, producer: planProducer, current }) {
  const currentProducer = mode === 'record' ? producerOf(currentJob) : planProducer;
  const prevDossier = describeDossier(previousInput.dossier);
  const curDossier = describeDossier(current.dossier);
  const prevContext = describeContext(previousInput.context);
  const curContext = describeContext(current.hasContext ? current.context : undefined);
  const dossierDiff = diffDossiers(prevDossier, curDossier);
  const contextChanged = prevContext.present !== curContext.present || prevContext.digest !== curContext.digest;
  const scopeChanged = prevDossier.identity !== curDossier.identity || contextChanged;
  const producer = compareProducers(previousJob, currentProducer);
  const final = detail && detail.final && detail.final.task !== undefined ? detail.final : null;

  const previousBinding = {
    kind: 'historical-immutable-origin',
    jobId: previousJobId,
    jobIdentity: previousJob.identity,
    jobState: previousJob.state,
    engine: previousJob.engine ?? null,
    strategy: previousJob.strategy,
    procedureVersion: previousJob.procedureVersion,
    model: jsonCopy(previousJob.model),
    limits: jsonCopy(previousJob.limits),
    procedures: summarizeProcedures(previousJob.procedures),
    input: { identity: previousInput.identity, dossier: prevDossier, context: prevContext },
    finalStage: final === null ? null : describeFinalStage(final),
  };
  const currentBase = {
    kind: 'current-input-not-yet-reviewed',
    engine: currentProducer.engine ?? null,
    strategy: currentProducer.strategy,
    procedureVersion: currentProducer.procedureVersion,
    model: jsonCopy(currentProducer.model),
    limits: jsonCopy(currentProducer.limits),
    input: { dossier: curDossier, context: curContext },
  };
  const binding = {
    previous: previousBinding,
    current: mode === 'record' ? { ...currentBase, jobId: currentJob.id, jobIdentity: currentJob.identity } : currentBase,
  };
  const unavailable = (reason) =>
    mode === 'record'
      ? unavailableRevisionRecord({ previousJobId, reason, previous: binding.previous, current: binding.current })
      : { status: 'unavailable', reason: typeof reason === 'string' ? reason.slice(0, 120) : 'revision-unavailable' };

  if (final === null) {
    return unavailable(typeof impact.reason === 'string' ? impact.reason : 'previous-final-stage-unavailable');
  }

  const record = final.task.result;
  const stageState = final.task.state;
  const claimsOk = impact.status === 'available' && detail.graph !== undefined && isObject(record) && Array.isArray(record.claims);
  const interp = impact.interpretations;
  const interpOk = isObject(interp) && (interp.status === 'available' || interp.status === 'partial') && detail.tracking !== undefined && detail.checked !== undefined && isObject(record) && Array.isArray(record.interpretations);
  if (!claimsOk && !interpOk) {
    const reason = impact.status === 'unavailable' && typeof impact.reason === 'string' ? impact.reason : (isObject(interp) && typeof interp.reason === 'string' ? interp.reason : 'previous-analysis-not-evaluable');
    return unavailable(reason);
  }

  const negatives = jobLevelNegatives(previousJob, record);
  const ctx = {
    previousJobId,
    taskId: final.task.id,
    role: final.role,
    stageState,
    resultDigest: binding.previous.finalStage.resultDigest,
    producerOk: producer.compatible,
    scopeChanged,
    jobNegativeCount: negatives.count,
  };

  let all = [];
  if (claimsOk) all = all.concat(claimCandidates(ctx, impact, detail.graph, record));
  if (interpOk) all = all.concat(interpretationCandidates(ctx, interp, detail, record));
  const omitted = Math.max(0, all.length - MAX_CANDIDATES);
  const candidates = all.slice(0, MAX_CANDIDATES);

  const byState = {};
  const byKind = {};
  for (const c of candidates) {
    byState[c.state] = (byState[c.state] ?? 0) + 1;
    byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
  }
  const freshScopeReviewRequired = scopeChanged || !producer.compatible || negatives.count > 0 || stageState !== 'completed' || candidates.some((c) => c.requiresFreshScopeReview) || omitted > 0;
  const reasons = [];
  if (scopeChanged) reasons.push('global-scope-changed');
  if (!producer.compatible) reasons.push('producer-identity-incompatible');
  if (negatives.count > 0) reasons.push('previous-job-negative-dependencies');
  if (stageState !== 'completed') reasons.push('predecessor-stage-not-complete');
  if (omitted > 0) reasons.push('candidates-truncated');

  const scope = { changed: scopeChanged, dossier: dossierDiff, context: { changed: contextChanged, was: prevContext.present ? 'present' : 'absent', now: curContext.present ? 'present' : 'absent' } };
  const negativeDependencies = { count: negatives.count, entries: negatives.entries };
  const reuseDecision = { mode: 'candidates-pending-current-revalidation', executed: false, freshScopeReviewRequired, reasons };

  if (mode === 'plan') {
    const { jobState: _jobState, ...previous } = previousBinding;
    const body = {
      previous,
      current: currentBase,
      producer,
      scope,
      negativeDependencies,
      candidates,
      omittedCandidates: omitted,
      reuseDecision,
    };
    return jsonCopy({
      schema: EXECUTION_PLAN_SCHEMA,
      policy: REVISION_POLICY_ID,
      status: 'recorded',
      previousJobId,
      identity: identityOfPlanBody(body),
      ...body,
    });
  }

  const planIdentity = identityOfPlanBody({
    previous: previousBinding,
    current: currentBase,
    producer,
    scope,
    negativeDependencies,
    candidates,
    omittedCandidates: omitted,
    reuseDecision,
  });

  return seal({
    schema: REVISION_SCHEMA,
    policy: REVISION_POLICY_ID,
    status: 'recorded',
    previousJobId,
    currentOutput: 'pending',
    acceptedAsCurrent: false,
    binding,
    // The acyclic identity this record is bound to. The job identity includes THIS value, never `digest`.
    executionPlan: { schema: EXECUTION_PLAN_SCHEMA, identity: planIdentity },
    producerCompatibility: producer,
    scope,
    negativeDependencies,
    dimensions: {
      claims: claimsOk ? { status: 'evaluated', count: all.filter((c) => c.kind === 'claim').length } : { status: 'unavailable', reason: typeof impact.reason === 'string' ? impact.reason : 'claim-impact-unavailable' },
      interpretations: interpOk
        ? { status: interp.status === 'partial' ? 'partial' : 'evaluated', count: all.filter((c) => c.kind === 'interpretation').length }
        : { status: 'unavailable', reason: isObject(interp) && typeof interp.reason === 'string' ? interp.reason : 'interpretation-impact-unavailable' },
      obligations: {
        status: 'history-only',
        reason: 'obligation-level-candidates-not-planned',
        continuityDigest: isObject(record) && record.obligationContinuity !== undefined ? digestOf(record.obligationContinuity) : null,
        obligationInputDigest: isObject(record) && isObject(record.obligationInput) && typeof record.obligationInput.digest === 'string' ? record.obligationInput.digest : null,
      },
    },
    upstream: {
      inputClaimOriginsDigest: isObject(record) && record.inputClaimOrigins !== undefined ? digestOf(record.inputClaimOrigins) : null,
      inputInterpretationOriginsDigest: isObject(record) && record.inputInterpretationOrigins !== undefined ? digestOf(record.inputInterpretationOrigins) : null,
      blindInventory: isObject(record) && isObject(record.blindInventory) ? jsonCopy(record.blindInventory) : null,
    },
    candidates,
    counts: { total: candidates.length, byState, byKind },
    omittedCandidates: omitted,
    reuseDecision,
    isolation: ISOLATION,
  });
}

/**
 * Identity of an execution plan. Excludes the previous job's CURRENT state (`jobState`), the current job id
 * and identity and the sealed record digest; includes everything the candidate decisions and the frozen
 * execution depend on.
 */
function identityOfPlanBody(body) {
  const { jobState: _jobState, ...previous } = body.previous;
  return digestOf({
    schema: EXECUTION_PLAN_SCHEMA,
    policy: REVISION_POLICY_ID,
    previous,
    current: body.current,
    producer: body.producer,
    scope: body.scope,
    negativeDependencies: body.negativeDependencies,
    candidates: body.candidates,
    omittedCandidates: body.omittedCandidates,
    reuseDecision: body.reuseDecision,
  });
}

/** Recomputes the plan identity from a SEALED record's own contents (nothing is taken from `executionPlan`). */
function planIdentityOfRecord(rec) {
  const { jobId: _jobId, jobIdentity: _jobIdentity, ...current } = rec.binding.current;
  return identityOfPlanBody({
    previous: rec.binding.previous,
    current,
    producer: rec.producerCompatibility,
    scope: rec.scope,
    negativeDependencies: rec.negativeDependencies,
    candidates: rec.candidates,
    omittedCandidates: rec.omittedCandidates,
    reuseDecision: rec.reuseDecision,
  });
}

/**
 * Verifies an execution plan: shape, candidate invariants and that its identity is the recomputed digest of its
 * contents. `expect` binds it to the job about to be created: the current dossier identity, the context
 * (`hasContext` + `context`) and the producer the engine will freeze. Throws RevisionError('revision-corrupt').
 */
export function verifyExecutionPlan(plan, expect = {}) {
  const bad = () => {
    throw new RevisionError('revision-corrupt');
  };
  if (!isObject(plan) || plan.schema !== EXECUTION_PLAN_SCHEMA || plan.policy !== REVISION_POLICY_ID || plan.status !== 'recorded') bad();
  if (typeof plan.identity !== 'string' || typeof plan.previousJobId !== 'string') bad();
  if (!isObject(plan.previous) || !isObject(plan.current) || !isObject(plan.current.input) || !isObject(plan.scope) || !Array.isArray(plan.candidates)) bad();
  for (const c of plan.candidates) {
    if (!isObject(c) || !CANDIDATE_STATES.includes(c.state) || c.currentValidity !== 'pending' || c.acceptedAsCurrent !== false || !isObject(c.origin)) bad();
  }
  if (plan.previous.jobId !== plan.previousJobId) bad();
  const { identity, schema: _s, policy: _p, status: _st, previousJobId: _pj, ...body } = plan;
  if (identity !== identityOfPlanBody(body)) bad();
  if (expect.dossierIdentity !== undefined && plan.current.input.dossier?.identity !== expect.dossierIdentity) bad();
  if (expect.hasContext !== undefined) {
    const ctx = describeContext(expect.hasContext ? expect.context : undefined);
    if (canonical(plan.current.input.context ?? null) !== canonical(ctx)) bad();
  }
  if (expect.producer !== undefined) {
    const p = expect.producer;
    const c = plan.current;
    if (
      (c.engine ?? null) !== (p.engine ?? null) || c.strategy !== p.strategy || c.procedureVersion !== p.procedureVersion ||
      canonical(c.model ?? null) !== canonical(p.model ?? null) || canonical(c.limits ?? null) !== canonical(p.limits ?? null)
    ) bad();
  }
  return plan;
}

/**
 * Final relation check between a committed sealed record (or its public view) and the current job it was
 * committed for. Distinct from record integrity: it verifies that (1) the record verifies, (2) the plan
 * identity recomputed from the record's own contents equals the identity the record declares, (3) the
 * record names THIS job (id and identity), and (4) the job's frozen `revision` task carries that very plan.
 * Returns {status}: verified | revision-corrupt | not-applicable | plan-not-recorded | plan-mismatch |
 * job-mismatch | job-not-bound | plan-corrupt.
 */
export function verifyExecutionRelation(input, job) {
  let rev;
  try {
    rev = verifyRevisionRecord(input);
  } catch {
    return { status: 'revision-corrupt' };
  }
  if (rev.status !== 'recorded') return { status: 'not-applicable', reason: rev.reason ?? 'revision-unavailable' };
  const declared = rev.executionPlan;
  if (!isObject(declared) || typeof declared.identity !== 'string') return { status: 'plan-not-recorded' };
  let recomputed;
  try {
    recomputed = planIdentityOfRecord(rev);
  } catch {
    return { status: 'plan-mismatch', reason: 'record-not-evaluable' };
  }
  if (recomputed !== declared.identity) return { status: 'plan-mismatch', reason: 'record-differs-from-declared-plan' };
  if (!isObject(job) || rev.binding.current.jobId !== job.id || rev.binding.current.jobIdentity !== job.identity) return { status: 'job-mismatch' };
  const task = Array.isArray(job.tasks) ? job.tasks.find((t) => t.id === REVISION_TASK_ID && t.kind === 'revision') : undefined;
  if (task === undefined || !isObject(task.payload) || !isObject(task.payload.plan)) return { status: 'job-not-bound' };
  try {
    verifyExecutionPlan(task.payload.plan);
  } catch {
    return { status: 'plan-corrupt' };
  }
  if (task.payload.plan.identity !== declared.identity) return { status: 'job-not-bound', reason: 'job-carries-a-different-plan' };
  return { status: 'verified' };
}

// ------------------------------------------------------------------ integrity and views

/** The only two members the host adds around a sealed record in the public view (never sealed). */
const HOST_PROJECTION_KEYS = ['committed', 'consumableAsCandidates'];

/**
 * Public-to-sealed adapter. Accepts either a sealed record (returned as is) or the public view produced
 * by publicRevision for a recorded/unavailable revision. For the public view it removes EXACTLY the two
 * host projection members, after checking they are internally consistent (committed === true and
 * consumableAsCandidates === (status === 'recorded')). Any other member stays in the object, so the
 * full digest check in verifyRevisionRecord still rejects every other addition, removal or mutation.
 * The flags are host metadata and never authorize anything by themselves. Throws 'revision-corrupt'
 * when the projection is partial or inconsistent.
 */
export function sealedRevisionOf(view) {
  const bad = () => {
    throw new RevisionError('revision-corrupt');
  };
  if (!isObject(view)) bad();
  const present = HOST_PROJECTION_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(view, k));
  if (present.length === 0) return view;
  if (present.length !== HOST_PROJECTION_KEYS.length) bad();
  if (view.committed !== true || view.consumableAsCandidates !== (view.status === 'recorded')) bad();
  const { committed, consumableAsCandidates, ...sealed } = view;
  return sealed;
}

/**
 * Structural integrity of a persisted record, or of its public view (see sealedRevisionOf).
 * Returns the SEALED record. Throws RevisionError('revision-corrupt').
 */
export function verifyRevisionRecord(input) {
  const bad = () => {
    throw new RevisionError('revision-corrupt');
  };
  const rev = sealedRevisionOf(input);
  if (!isObject(rev) || rev.schema !== REVISION_SCHEMA || rev.policy !== REVISION_POLICY_ID) bad();
  if (rev.status !== 'recorded' && rev.status !== 'unavailable') bad();
  if (rev.currentOutput !== 'pending' || rev.acceptedAsCurrent !== false) bad();
  if (typeof rev.digest !== 'string') bad();
  const { digest, ...rest } = rev;
  if (digest !== digestOf(rest)) bad();
  if (!Array.isArray(rev.candidates)) bad();
  for (const c of rev.candidates) {
    if (!isObject(c) || !CANDIDATE_STATES.includes(c.state) || c.currentValidity !== 'pending' || c.acceptedAsCurrent !== false || !isObject(c.origin)) bad();
  }
  return rev;
}

/** Public view of a lineage record's revision section. Never throws; absence is an explicit status. */
export function publicRevision(stored) {
  if (!stored) {
    return { status: 'not-committed', committed: false, reason: 'no-lineage-record', consumableAsCandidates: false };
  }
  if (stored.previousJobId === null || stored.previousJobId === undefined) {
    return { status: 'not-applicable', committed: true, reason: 'no-previous-job-requested', consumableAsCandidates: false };
  }
  if (stored.revision === undefined || stored.revision === null) {
    return { status: 'unavailable', committed: true, reason: 'lineage-record-predates-revision-candidates', previousJobId: stored.previousJobId, consumableAsCandidates: false };
  }
  return { ...stored.revision, committed: true, consumableAsCandidates: stored.revision.status === 'recorded' };
}

/**
 * Gate K16.4 must consult before using candidates at all. Only a committed, verified, recorded revision
 * may be consumed, and even then only as PENDING candidate data (never as an accepted current output).
 * A job without a committed record (including an orphan created before the lineage commit failed) has no
 * candidates; an ordinary fresh job simply has nothing to consume and is not blocked.
 */
export function candidateConsumptionGate(view) {
  if (!isObject(view)) return { allowed: false, reason: 'revision-view-missing' };
  if (view.status === 'not-applicable') return { allowed: false, reason: 'fresh-job-no-candidates', blocksExecution: false };
  if (view.committed !== true) return { allowed: false, reason: view.reason ?? 'lineage-not-committed', blocksExecution: false };
  if (view.status !== 'recorded') return { allowed: false, reason: view.reason ?? 'reuse-unavailable', blocksExecution: false };
  // Flags are host metadata; a recorded view is only usable if its sealed record still verifies.
  try {
    verifyRevisionRecord(view);
  } catch {
    return { allowed: false, reason: 'revision-corrupt', blocksExecution: false };
  }
  return { allowed: true, reason: 'pending-candidates-only', asCurrent: false };
}

/**
 * Re-checks a persisted record against the retained predecessor (engine view of the previous job).
 * 'verified' = the final stage result digest and every candidate item digest still match the retained
 * record. Missing / changed predecessors are explicit; nothing is inferred.
 */
export function verifyPredecessorBinding(input, previousJob) {
  let rev;
  try {
    rev = verifyRevisionRecord(input);
  } catch {
    return { status: 'revision-corrupt' };
  }
  if (rev.status !== 'recorded') return { status: 'not-applicable', reason: rev.reason ?? 'revision-unavailable' };
  return checkPredecessor(rev.binding.previous, rev.candidates, previousJob);
}

/** Same check for an execution plan (the plan is verified separately by verifyExecutionPlan). */
export function verifyPlanPredecessor(plan, previousJob) {
  if (!isObject(plan) || !isObject(plan.previous) || !Array.isArray(plan.candidates)) return { status: 'revision-corrupt' };
  return checkPredecessor(plan.previous, plan.candidates, previousJob);
}

function checkPredecessor(bound, candidates, previousJob) {
  if (!isObject(previousJob) || !Array.isArray(previousJob.tasks)) return { status: 'predecessor-missing' };
  if (!isObject(bound) || !isObject(bound.finalStage)) return { status: 'predecessor-changed', reason: 'final-stage-not-bound' };
  if (previousJob.identity !== bound.jobIdentity) return { status: 'predecessor-changed', reason: 'job-identity-differs' };
  const task = previousJob.tasks.find((t) => t.id === bound.finalStage.taskId);
  if (task === undefined || !isObject(task.result)) return { status: 'predecessor-changed', reason: 'final-stage-result-missing' };
  if (stageDigests(task.result).resultDigest !== bound.finalStage.resultDigest) return { status: 'predecessor-changed', reason: 'final-stage-result-digest-differs' };
  for (const c of candidates) {
    const list = task.result[c.origin.path];
    if (!Array.isArray(list) || digestOf(list[c.origin.itemIndex] ?? null) !== c.origin.itemDigest) {
      return { status: 'predecessor-changed', reason: 'candidate-item-digest-differs', candidateId: c.candidateId };
    }
  }
  return { status: 'verified' };
}

// ------------------------------------------------------------------ K16.4a: consuming a plan in the engine
//
// Everything below is pure. The engine's local `revision` task calls buildRevisionTaskResult; the later
// omission / challenge / reconciliation stages receive candidateObligations as DATA (never the global
// reader or the blind inventory); revisionExecutionView derives the public settlement from the retained task
// records only (no volatile state, no model call, nothing is promoted by the host on its own judgement).

const STATE_RANK = { provisional: 0, 'awaiting-current-source-revalidation': 1 };
const normText = (s) => String(s).trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Copy of a historical item with every previous-dossier span coordinate removed. A quotation stays readable
 * as history; an old offset can never be mistaken for a position in the current sources.
 */
export function redactCoordinates(value) {
  if (Array.isArray(value)) return value.map(redactCoordinates);
  if (!isObject(value)) return value;
  if (typeof value.start === 'number' && typeof value.end === 'number' && ('literal' in value || 'documentId' in value)) {
    return {
      historicalQuote: typeof value.literal === 'string' ? value.literal : null,
      ...(typeof value.documentId === 'string' ? { documentId: value.documentId } : {}),
      ...(typeof value.version === 'string' ? { version: value.version } : {}),
      ...(typeof value.hash === 'string' ? { hash: value.hash } : {}),
      coordinates: 'removed-previous-dossier-only',
    };
  }
  const out = {};
  for (const k of Object.keys(value)) {
    if (k === '__proto__') continue;
    out[k] = redactCoordinates(value[k]);
  }
  return out;
}

/**
 * Earlier investigations that were left pending or blocked by a missing input, considered for the current
 * scope. An entry is REOPENED (a bounded, dependent specialist task is planned for it) when the changed scope
 * could supply what blocked it: a document was added or changed, the user context changed, or an earlier
 * verification never completed. Otherwise it is carried as a focused optional request and is NOT run again
 * (an unavailable input does not repeatedly generate the same work). Model-attributed, never certified.
 */
function historicalInvestigations(previousJob, previousJobId, scope) {
  const results = {};
  for (const t of previousJob.tasks) {
    if ((t.state === 'completed' || t.state === 'partial') && isObject(t.result)) results[t.id] = t.result;
  }
  let registry;
  try {
    registry = buildRegistry(results);
  } catch {
    return { status: 'unavailable', entries: [], omitted: 0 };
  }
  const added = scope.dossier.added.length > 0;
  const changed = scope.dossier.changed.length > 0;
  const contextChanged = scope.context.changed === true;
  const changedIds = [...scope.dossier.added, ...scope.dossier.changed.map((c) => c.documentId)];
  const entries = [];
  const seen = new Set();
  let omitted = 0;
  for (const e of registry.entries) {
    if (e.source !== 'settled' || !['blocked', 'already-blocked', 'verification-pending'].includes(e.status)) continue;
    if (typeof e.question !== 'string' || e.question.trim() === '') continue;
    const open = (Array.isArray(e.blockedBy) ? e.blockedBy : []).filter((b) => isObject(b) && !b.supersededBy);
    if (open.length === 0) continue;
    const key = normText(e.question);
    if (seen.has(key)) continue;
    seen.add(key);
    if (entries.length >= MAX_HISTORICAL_INVESTIGATIONS) {
      omitted += 1;
      continue;
    }
    const reasons = new Set();
    for (const b of open) {
      if (e.status === 'verification-pending' && b.kind === 'document') reasons.add('earlier-verification-never-completed');
      else if (b.kind === 'document' && added) reasons.add('document-added');
      else if (b.kind === 'document' && changed) reasons.add('source-changed');
      else if (b.kind === 'user-context' && contextChanged) reasons.add('context-changed');
    }
    const reopen = reasons.size > 0;
    const n = entries.length + 1;
    const inv = isObject(e.investigation) ? e.investigation : {};
    const blockedBy = open.map((b) => ({
      kind: b.kind,
      description: b.description,
      ...(typeof b.request === 'string' ? { request: b.request } : {}),
      ...(typeof b.fingerprint === 'string' ? { fingerprint: b.fingerprint } : {}),
    }));
    const entry = {
      proposalId: `hist-${n}`,
      question: e.question.slice(0, 400),
      previousStatus: e.status,
      previousTaskId: typeof e.taskId === 'string' ? e.taskId : null,
      blockedBy,
      reopen,
      reopenReasons: [...reasons],
    };
    if (reopen) {
      // The earlier attribution (reason, consequence, expected resolution) is kept so an equivalent current
      // proposal deduplicates against it. It is re-admitted as answerable: the changed sources / context are
      // read in full by the specialist, which reports a blocked outcome with typed inputs if still missing.
      const available = [...new Set([...(Array.isArray(inv.availableSources) ? inv.availableSources : []), ...changedIds].filter((d) => typeof d === 'string'))];
      entry.proposal = {
        id: entry.proposalId,
        question: entry.question,
        ...(typeof inv.reason === 'string' ? { reason: inv.reason } : {}),
        ...(typeof inv.consequence === 'string' ? { consequence: inv.consequence } : {}),
        ...(typeof inv.expectedResolution === 'string' ? { expectedResolution: inv.expectedResolution } : {}),
        answerability: 'answerable',
        availableSources: available,
        historical: {
          origin: 'previous-job-investigation',
          previousJobId,
          previousTaskId: entry.previousTaskId,
          previousStatus: e.status,
          reopenReasons: [...reasons],
          blockedBy,
        },
      };
    }
    entries.push(entry);
  }
  return { status: 'evaluated', entries, omitted };
}

/**
 * Result of the engine's local `revision` task: what the frozen plan says, re-verified against the retained
 * predecessor, plus the candidate ledger the later stages may be given. A predecessor that can no longer be
 * verified degrades to explicit pending candidates (never to invented eligibility, never to a failed job).
 *
 * @param {{plan:object, previousJob?:object|null, problem?:string}} a
 */
export function buildRevisionTaskResult({ plan, previousJob, problem }) {
  const verification = isObject(previousJob) ? checkPredecessor(plan.previous, plan.candidates, previousJob) : { status: typeof problem === 'string' ? problem : 'predecessor-missing' };
  const verified = verification.status === 'verified';
  const finalTask = verified ? previousJob.tasks.find((t) => t.id === plan.previous.finalStage.taskId) : undefined;
  const producerInfo = plan.previous.finalStage && plan.previous.finalStage.producer ? plan.previous.finalStage.producer : null;

  const budget = new Set(
    plan.candidates
      .map((c, i) => ({ c, i }))
      .filter((x) => x.c.state !== 'rejected')
      .sort((a, b) => (STATE_RANK[a.c.state] ?? 9) - (STATE_RANK[b.c.state] ?? 9) || a.i - b.i)
      .slice(0, MAX_PRESENTED_CANDIDATES)
      .map((x) => x.c.candidateId),
  );

  const candidates = plan.candidates.map((c) => {
    const entry = {
      candidateId: c.candidateId,
      kind: c.kind,
      originalId: c.originalId,
      label: c.label,
      hostState: c.state,
      reasons: c.reasons,
      origin: { taskId: c.origin.taskId, path: c.origin.path, itemIndex: c.origin.itemIndex, itemDigest: c.origin.itemDigest, producedByTaskId: c.origin.producedByTaskId },
      negativeCount: c.dependencies.negativeCount,
    };
    if (c.state === 'rejected') return { ...entry, presentation: 'rejected-by-host' };
    if (!verified) return { ...entry, presentation: 'item-unavailable', reason: `predecessor-${verification.status}` };
    if (!budget.has(c.candidateId)) return { ...entry, presentation: 'not-presented-budget' };
    const list = finalTask.result[c.origin.path];
    const item = Array.isArray(list) ? list[c.origin.itemIndex] : undefined;
    if (item === undefined || digestOf(item) !== c.origin.itemDigest) return { ...entry, presentation: 'item-unavailable', reason: 'item-digest-differs' };
    return {
      ...entry,
      presentation: 'presented',
      statement: {
        candidateId: c.candidateId,
        candidateKind: c.kind,
        historicalId: c.originalId,
        status: 'pending-historical-candidate',
        notice:
          'A conclusion of an EARLIER review of an EARLIER version of these sources. It is not a current finding and not evidence. Its quotations belong to the earlier version (their offsets were removed). Re-examine it against the CURRENT original sources.',
        hostState: c.state,
        hostReasons: c.reasons,
        producer: {
          jobId: plan.previousJobId,
          jobIdentity: plan.previous.jobIdentity,
          stageTaskId: c.origin.taskId,
          producedByTaskId: c.origin.producedByTaskId,
          stageRole: c.origin.stageRole,
          procedure: producerInfo ? producerInfo.procedure : null,
        },
        earlierSources: c.dependencies.sources.map((s) => ({ documentId: s.documentId, version: s.version, hash: s.hash })),
        negativeDependencies: c.dependencies.negative,
        uncertainty: c.uncertainty,
        historical: redactCoordinates(item),
      },
    };
  });

  const byPresentation = {};
  for (const c of candidates) byPresentation[c.presentation] = (byPresentation[c.presentation] ?? 0) + 1;

  return {
    schema: REVISION_TASK_SCHEMA,
    policy: SETTLEMENT_POLICY_ID,
    status: verified ? 'complete' : 'partial',
    planIdentity: plan.identity,
    previous: {
      jobId: plan.previousJobId,
      jobIdentity: plan.previous.jobIdentity,
      finalTaskId: plan.previous.finalStage ? plan.previous.finalStage.taskId : null,
      resultDigest: plan.previous.finalStage ? plan.previous.finalStage.resultDigest : null,
      producer: producerInfo,
    },
    predecessor: verification,
    scope: plan.scope,
    producerCompatibility: plan.producer,
    negativeDependencies: { count: plan.negativeDependencies ? plan.negativeDependencies.count : 0 },
    omittedCandidates: plan.omittedCandidates ?? 0,
    candidates,
    counts: { total: candidates.length, byPresentation },
    historicalInvestigations: verified ? historicalInvestigations(previousJob, plan.previousJobId, plan.scope) : { status: 'unavailable', entries: [], omitted: 0 },
    // K16.4c: completed earlier directed investigations (immutable bindings, question, attributed purpose,
    // outcome, candidates). Eligible entries may be ASKED about by the current work-reuse validation; none is
    // valid for the current sources by itself. Unavailable when the predecessor no longer verifies.
    priorDirectedWork: verified
      ? collectPriorDirectedWork({ plan, previousJob, redact: redactCoordinates })
      : { status: 'unavailable', policy: 'ht-work-reuse/1', reason: `predecessor-${verification.status}`, entries: [], omitted: 0, eligibleCount: 0 },
    reuse: {
      mode: 'candidates-pending-current-revalidation',
      evidenceOrigin: { kind: 'previous-job', jobId: plan.previousJobId },
      coordinates: 'previous-job-dossier-only',
      note: 'Historical candidates are considered provisionally by the current omission, challenge and reconciliation stages only. The global reading and the blind inventory read the current sources without them.',
    },
    isolation: {
      linkedPreviousJobOnly: true,
      globalReaderReceivesCandidates: false,
      blindInventoryReceivesCandidates: false,
      specialistsReceiveCandidates: false,
    },
  };
}

/**
 * Explicit retained record for a frozen plan that cannot be evaluated at run time (e.g. it no longer verifies).
 * No candidate is presented; nothing is invented.
 */
export function unavailableRevisionTaskResult(reason, plan) {
  return {
    schema: REVISION_TASK_SCHEMA,
    policy: SETTLEMENT_POLICY_ID,
    status: 'partial',
    planIdentity: isObject(plan) && typeof plan.identity === 'string' ? plan.identity : null,
    previous: { jobId: isObject(plan) && typeof plan.previousJobId === 'string' ? plan.previousJobId : null },
    predecessor: { status: typeof reason === 'string' ? reason.slice(0, 80) : 'unavailable' },
    omittedCandidates: 0,
    candidates: [],
    counts: { total: 0, byPresentation: {} },
    historicalInvestigations: { status: 'unavailable', entries: [], omitted: 0 },
    priorDirectedWork: { status: 'unavailable', policy: 'ht-work-reuse/1', reason: typeof reason === 'string' ? reason.slice(0, 80) : 'unavailable', entries: [], omitted: 0, eligibleCount: 0 },
    isolation: { linkedPreviousJobOnly: true, globalReaderReceivesCandidates: false, blindInventoryReceivesCandidates: false, specialistsReceiveCandidates: false },
  };
}

/**
 * Obligation items for the PRESENTED candidates of a retained `revision` task result. They use the
 * obligation-continuity machinery: the reconciliation links, supersedes or resolves each with current-source
 * evidence, or leaves it pending. The old item is DATA with its coordinates removed.
 */
export function candidateObligations(result, applied = []) {
  if (!isObject(result) || result.schema !== REVISION_TASK_SCHEMA || !Array.isArray(result.candidates)) return [];
  // K16.4c: a candidate whose earlier specialist was NOT re-run (validated against the current sources) says so.
  const useBy = currentUseByCandidate(Array.isArray(applied) ? applied : []);
  const out = [];
  for (const c of result.candidates) {
    if (!isObject(c) || c.presentation !== 'presented' || !isObject(c.statement)) continue;
    const use = useBy.get(c.candidateId);
    const statement = use === undefined ? c.statement : { ...c.statement, currentUse: use };
    out.push({
      ref: candidateRef(c.candidateId),
      kind: 'revision-candidate',
      digest: digestOf(statement),
      original: statement,
      origins: [{ taskId: REVISION_TASK_ID, role: 'revision', ownerKind: 'candidate', ownerId: c.candidateId, field: 'historical-candidate' }],
    });
  }
  return out;
}

const candidateRef = (candidateId) => refOf('revision-candidate', { candidateId });

function reconciliationUsability(tasks) {
  const t = tasks.find((x) => x.id === 'reconcile' && x.kind === 'reconcile');
  if (!t) return { usable: false, reason: 'strategy-has-no-reconciliation-stage' };
  const at = { taskId: t.id, state: t.state };
  if (t.state !== 'completed' && t.state !== 'partial') return { usable: false, ...at, reason: `reconciliation-${t.state}` };
  const r = t.result;
  if (!isObject(r)) return { usable: false, ...at, reason: 'reconciliation-result-unreadable' };
  if (r.truncated === true || (r.status !== 'complete' && r.status !== 'partial')) return { usable: false, ...at, reason: 'reconciliation-truncated-or-incomplete' };
  if (!isObject(r.obligationContinuity) || !Array.isArray(r.obligationContinuity.items)) return { usable: false, ...at, reason: 'reconciliation-without-continuity-record' };
  const items = new Map();
  for (const it of r.obligationContinuity.items) if (isObject(it) && typeof it.ref === 'string') items.set(it.ref, it);
  return { usable: true, ...at, reconciliationStatus: r.status, items };
}

function disposeCandidate(c, rec, useBy) {
  const base = {
    candidateId: c.candidateId,
    kind: c.kind,
    originalId: c.originalId,
    label: c.label,
    hostState: c.hostState,
    hostReasons: c.reasons,
    presentation: c.presentation,
    origin: c.origin,
    negativeCount: c.negativeCount,
    // The historical record itself is never a current interpretation, whatever its disposition.
    acceptedAsCurrent: false,
    // K16.4c: the earlier specialist behind this candidate was not re-run (validated against current sources).
    ...(useBy && useBy.has(c.candidateId) ? { validatedPriorWork: useBy.get(c.candidateId) } : {}),
  };
  const pending = (reason) => ({ ...base, disposition: 'pending', currentValidity: 'pending', reason });
  if (c.presentation === 'rejected-by-host') return { ...base, disposition: 'rejected', currentValidity: 'rejected', basis: 'host-mechanical', reason: Array.isArray(c.reasons) && c.reasons.length > 0 ? c.reasons[0] : 'rejected' };
  if (c.presentation === 'item-unavailable') return pending(c.reason ?? 'historical-item-unavailable');
  if (c.presentation === 'not-presented-budget') return pending('not-presented-to-current-review');
  if (!rec.usable) return pending(rec.reason);
  const item = rec.items.get(candidateRef(c.candidateId));
  if (!item) return pending('not-in-continuity-record');
  const cur = isObject(item.current) ? item.current : null;
  const rationale = cur
    ? {
        relation: cur.relation,
        to: Array.isArray(cur.to) ? cur.to.slice(0, 20) : [],
        ...(typeof cur.note === 'string' ? { note: cur.note } : {}),
        evidence: Array.isArray(cur.evidence) ? cur.evidence.slice(0, 10) : [],
        attribution: cur.attribution ?? null,
        host: 'verified-that-references-exist-and-spans-resolve; meaning-not-judged',
      }
    : { via: item.via ?? null, host: 'verified-that-references-exist-and-spans-resolve; meaning-not-judged' };
  const current = { taskId: rec.taskId, taskState: rec.state, reconciliationStatus: rec.reconciliationStatus, rationale };
  switch (item.state) {
    case 'linked':
      return { ...base, disposition: 'revalidated-linked', currentValidity: 'revalidated', current };
    case 'superseded':
      return { ...base, disposition: 'superseded', currentValidity: 'superseded', current };
    case 'resolved':
      return { ...base, disposition: 'resolved-by-current-evidence', currentValidity: 'resolved', current };
    case 'declared-unresolved':
      return pending('declared-unresolved-by-current-review');
    case 'link-invalid-retained':
      return pending('continuity-link-invalid');
    default:
      return pending('no-valid-revalidation');
  }
}

function pendingWorkOf(result, tasks) {
  const h = isObject(result.historicalInvestigations) ? result.historicalInvestigations : { entries: [] };
  const settleTasks = tasks.filter((t) => t.kind === 'settle' && isObject(t.result) && isObject(t.result.plan));
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  return (Array.isArray(h.entries) ? h.entries : []).map((e) => {
    const base = {
      proposalId: e.proposalId,
      question: e.question,
      previousStatus: e.previousStatus,
      previousTaskId: e.previousTaskId,
      blockedBy: e.blockedBy,
      reopenReasons: e.reopenReasons,
    };
    if (e.reopen !== true) {
      return { ...base, disposition: 'carried-blocked', open: false, reason: 'no-change-in-the-scope-could-supply-the-missing-input', request: 'optional-request-retained' };
    }
    for (const s of settleTasks) {
      const plan = s.result.plan;
      const accepted = (plan.accepted ?? []).find((a) => a.proposedId === e.proposalId);
      if (accepted) {
        const t = taskById.get(accepted.taskId);
        const done = t !== undefined && (t.state === 'completed' || t.state === 'partial');
        const outcome = done && isObject(t.result) && isObject(t.result.investigationOutcome) ? t.result.investigationOutcome.status ?? null : null;
        return { ...base, disposition: 'reopened', currentTaskId: accepted.taskId, taskState: t ? t.state : 'unknown', ...(outcome ? { outcome } : {}), open: !done };
      }
      const settled = (plan.settled ?? []).find((x) => x.id === e.proposalId);
      if (settled) return { ...base, disposition: settled.status === 'duplicate' ? 'already-pursued' : 'settled-without-run', status: settled.status, ...(settled.duplicateOf ? { currentTaskId: settled.duplicateOf } : {}), open: settled.status === 'verification-pending' };
      const dup = (plan.rejected ?? []).find((x) => x.id === e.proposalId);
      if (dup) return { ...base, disposition: dup.reason === 'duplicate-task' ? 'already-pursued' : 'rejected-proposal', reason: dup.reason, ...(dup.duplicateOf ? { currentTaskId: dup.duplicateOf } : {}), open: dup.reason !== 'duplicate-task' };
      const def = (plan.deferred ?? []).find((x) => x.id === e.proposalId);
      if (def) return { ...base, disposition: 'deferred', reason: def.reason, open: true };
    }
    return { ...base, disposition: 'not-yet-planned', reason: 'no-settlement-step-has-planned-it', open: true };
  });
}

function workOf(tasks) {
  const fresh = [];
  const reusedExact = [];
  const reusedValidated = [];
  for (const t of tasks) {
    if (t.sideEffect !== 'provider' || !isObject(t.result)) continue;
    const r = t.result;
    if (r.role === APPLIED_ROLE && isObject(r.appliedDecision)) {
      // K16.4c: the specialist was NOT dispatched because validated earlier work covers it. The validation
      // that allowed this was itself fresh work (listed under `fresh` with kind 'work-reuse').
      const a = r.appliedDecision;
      reusedValidated.push({
        taskId: t.id,
        kind: t.kind,
        origin: 'validated-prior-directed-work',
        newProviderCalls: 0,
        priorWork: { workId: a.priorWork.workId, jobId: a.priorWork.origin.jobId, taskId: a.priorWork.origin.taskId, resultDigest: a.priorWork.origin.resultDigest },
        validatedBy: { taskId: a.decidedBy.taskId, recordDigest: a.decidedBy.recordDigest },
      });
      continue;
    }
    if (isObject(r.reuse) && r.reuse.cacheHit === true) {
      const orig = isObject(r.originalProvenance) ? r.originalProvenance : {};
      reusedExact.push({
        taskId: t.id,
        kind: t.kind,
        origin: 'exact-task-cache',
        newProviderCalls: 0,
        newChargeUsd: 0,
        originalRequestIds: Array.isArray(orig.requestIds) ? orig.requestIds.slice(0, 20) : [],
      });
    } else {
      fresh.push({ taskId: t.id, kind: t.kind, origin: 'this-job', providerCalls: Number.isInteger(r.providerCalls) ? r.providerCalls : null });
    }
  }
  return {
    fresh,
    reusedExact,
    reusedValidated,
    note: 'Candidate revalidation happens inside the omission, challenge and reconciliation stages. Their input is larger, their calls are counted above as fresh or restored work, and no separate validation call and no zero cost is claimed. Original provider usage of restored tasks is history, not a new charge. Earlier directed work reused after validation (reusedValidated) avoided a specialist dispatch; the validation call that decided it (kind work-reuse) is fresh work counted under fresh, and a validation that did not approve is a cost with no avoided work.',
  };
}

/**
 * Public view of the incremental revision of a job, derived ONLY from its retained tasks. A candidate is
 * pending, rejected, superseded/contradicted, or linked to a current interpretation by the retained
 * reconciliation; an unusable reconciliation (not reached, failed, unknown, truncated) never promotes.
 * Nothing here judges meaning: dispositions copy the model-attributed, host-structure-checked continuity.
 */
export function revisionExecutionView(tasks) {
  const rev = Array.isArray(tasks) ? tasks.find((t) => t.id === REVISION_TASK_ID && t.kind === 'revision') : undefined;
  if (rev === undefined) return { policy: SETTLEMENT_POLICY_ID, status: 'not-applicable', reason: 'fresh-job-no-revision-plan' };
  const plan = isObject(rev.payload) && isObject(rev.payload.plan) ? rev.payload.plan : null;
  const base = {
    policy: SETTLEMENT_POLICY_ID,
    planIdentity: plan ? plan.identity : null,
    previousJobId: plan ? plan.previousJobId : null,
    revisionTaskState: rev.state,
  };
  const result = isObject(rev.result) && rev.result.schema === REVISION_TASK_SCHEMA ? rev.result : null;
  if (result === null) return { ...base, status: 'pending', reason: `revision-task-${rev.state}`, candidates: [], pendingWork: [], work: workOf(tasks) };

  const rec = reconciliationUsability(tasks);
  const useBy = currentUseByCandidate(appliedDecisionsOf(Object.fromEntries(tasks.filter((t) => isObject(t.result)).map((t) => [t.id, t.result]))));
  const candidates = result.candidates.map((c) => disposeCandidate(c, rec, useBy));
  const counts = {};
  for (const c of candidates) counts[c.disposition] = (counts[c.disposition] ?? 0) + 1;
  const pendingWork = pendingWorkOf(result, tasks);
  const workReuse = workReuseView(tasks, result);
  const open =
    candidates.some((c) => c.disposition === 'pending') ||
    pendingWork.some((w) => w.open === true) ||
    result.omittedCandidates > 0 ||
    workReuse.status === 'pending' ||
    (workReuse.targets ?? []).some((t) => t.disposition === 'specialist-pending');
  return {
    ...base,
    status: open ? 'pending' : 'settled',
    predecessor: result.predecessor,
    scope: result.scope,
    producerCompatibility: result.producerCompatibility,
    previous: result.previous,
    currentReconciliation: rec.usable
      ? { usable: true, taskId: rec.taskId, state: rec.state, status: rec.reconciliationStatus }
      : { usable: false, reason: rec.reason, ...(rec.taskId ? { taskId: rec.taskId, state: rec.state } : {}) },
    candidates,
    counts,
    omittedCandidates: result.omittedCandidates,
    pendingWork,
    workReuse,
    historicalInvestigations: { status: result.historicalInvestigations?.status ?? 'unavailable', omitted: result.historicalInvestigations?.omitted ?? 0 },
    work: workOf(tasks),
    isolation: result.isolation,
    semanticAssurance: 'none',
  };
}
