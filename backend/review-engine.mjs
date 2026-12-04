// Durable review engine (K15 S7).
//
// Composes the existing pieces; it owns no storage and no semantics:
//   review-jobs.mjs      durable atomic task scheduling (the only store)
//   global-reader.mjs    global original-source reader
//   directed-review.mjs  specialist / omission / challenge / reconciliation / adviser / executor
//   review-stage.mjs     the shared source-tool loop (reached through the stages above)
//
// Strategies (all use the same injected provider and the same configured model):
//   baseline          global reading only
//   coordinated       global -> specialists named by the global output -> omission -> challenge
//                     -> reconciliation
//   recursive         coordinated, plus specialists may propose child tasks that really run
//   adviser-executor  adviser -> executor (receives the advice as DATA) -> omission -> challenge
//                     -> reconciliation
//
// Truthfulness rules:
//   - A task is `completed` only when its stage is technically complete. A truncated, malformed,
//     invalid-span, depth/task-limit or no-progress outcome is `partial` (or failed/unknown),
//     never completed. Missing references and unresolved disputes are domain uncertainty and may
//     coexist with a technically completed task. Nothing here claims semantic correctness.
//   - A provider call whose outcome is not known is `outcome-unknown` and is never dispatched
//     again by resume.
//   - Procedure files are frozen as byte-exact private snapshots bound to the job identity
//     (procedureVersion carries their digest). Resume uses the snapshot, never the live file.
//   - Provider requests come from the real stages; the engine records what was actually sent
//     (digests and identities, never the contract text or the procedure text) per stage.
//   - Diagnostics (error messages) carry codes only: no contract text, prompts or procedures.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createReviewJobs } from './review-jobs.mjs';
import { GLOBAL_STAGE, loadProcedure, parseProcedureBytes, runGlobalReview } from './global-reader.mjs';
import { DEFAULT_MAX_TOOL_ROUNDS, TOOL_DEFINITIONS, carryStageSession } from './review-stage.mjs';
import { buildClaimGraph } from './claim-graph.mjs';
import { APPLICABILITY_POLICY_ID } from './applicability.mjs';
import { VISUAL_EVIDENCE_POLICY } from './visual-evidence.mjs';
import { buildTaskKey, createTaskCache } from './review-cache.mjs';
import { ANCHOR_INPUT_NAME, ANCHOR_POLICY_ID, RELATION_POLICY_ID, prepareAnchorWork, prepareRelationWork, runRelationReview } from './relation-review.mjs';
import { PROPOSITION_POLICY_ID } from './propositions.mjs';
import { REFERENCE_POLICY_ID, RETRIEVAL_POLICY_ID } from './retrieval.mjs';
import {
  REVISION_TASK_ID,
  buildRevisionTaskResult,
  candidateObligations,
  revisionExecutionView,
  unavailableRevisionTaskResult,
  verifyExecutionPlan,
  verifyPlanPredecessor,
} from './revision-candidates.mjs';
import {
  INVESTIGATION_POLICY_ID,
  buildRegistry as buildInvestigationRegistry,
  classifyProposal as classifyInvestigationProposal,
  computeBasis,
  investigationView,
  normalizeInvestigationMeta,
  normalizeOutcome,
  recordVerificationAdmitted,
  settledSummaryForSpecialist,
} from './investigation.mjs';
import {
  OBLIGATION_POLICY_ID,
  extractDisputes,
  extractFromClaims,
  extractFromInterpretations,
  extractPremises,
  investigationObligations,
  mergeObligationInputs,
} from './review-obligations.mjs';
import {
  INVENTORY_STAGE,
  reconcileReview,
  runAdviser,
  runChallengeReview,
  runExecutor,
  runInventory,
  runOmissionReview,
  runSpecialist,
  runWorkReuseReview,
} from './directed-review.mjs';
import {
  APPLIED_ROLE,
  WORK_REUSE_KIND,
  WORK_REUSE_POLICY_ID,
  WORK_REUSE_ROLE,
  WORK_REUSE_TASK_ID,
  appliedDecisionsOf,
  approvedReuseFor,
  buildAppliedRecord,
  eligiblePriorWork,
  gateSpecialistTasks,
  priorWorkStillBound,
} from './work-reuse.mjs';
import {
  RUNTIME_SKILLS_POLICY_ID,
  SKILL_IDS,
  activationAllowsReuse,
  activationFrom,
  composeProcedure,
  loadSkillFile,
  parseSkillBytes,
  selectRuntimeProcedures,
  selectionIdentity,
  skillFileOfId,
  skillIdOfKey,
  skillKey,
} from './runtime-procedures.mjs';

export const ENGINE_ID = 'ht-review-engine/1';
export const STRATEGIES = Object.freeze(['baseline', 'coordinated', 'recursive', 'adviser-executor']);
export const DEFAULT_MAX_DEPTH = 3;
export const DEFAULT_MAX_TASKS = 16;
// Policy 2: a claimless task is not "no progress". Non-progress is a duplicate or cyclic task
// fingerprint (same question and source focus as an already accepted task) or an explicit
// depth/task bound. The claim-count stop of policy 1 was removed.
// Policy 3 (S8c): explicit unknown outcomes / unsaved bookings force an outcome-unknown task even
// when a final payload parsed; a booking-failure payload is validated and retained as
// partialResult; an optional exact durable task cache (cacheDirectory) may skip provider calls.
// Policy 4 (SM3): coordinated / recursive / adviser-executor jobs run a BLIND source inventory
// (task `inventory`) before the comparison (`omission`). Jobs frozen under policy 3 had no blind
// inventory; the policy id is part of every job identity, so this engine neither attaches new jobs
// to them nor runs/resumes them (explicit `incompatible-engine`); their retained records stay
// readable through get() with their historical, non-blind provenance.
// Policy 5 (SM4a): interpretations may carry applicability scenarios/questions checked against the
// separately supplied context (see applicability.mjs); records add `interpretationApplicability`.
// Policy ids are part of every job identity and the output policy and applicability policy are part of
// every task cache key, so jobs/cached results frozen under policy 4 are neither attached to nor run
// or replayed by this engine (explicit `incompatible-engine`); their retained records stay readable.
// Policy 6 (SM5b): evidence entries may be page evidence from the original PDF bytes (visual-evidence.mjs),
// stage records may carry `visualEvidence`, and the procedures/tools describe how to cite it. Jobs frozen
// under policy 5 are neither attached to nor run or resumed by this engine (explicit `incompatible-engine`);
// cached task results frozen under policy 5 are not replayed (the policy, output and visual-evidence policy
// ids are part of every task key). Their retained records stay readable.
// Policy 12 (first vertical: cited propositions and rule / exception verification): coordinated / recursive /
// adviser-executor jobs end with one more provider task, `relations` (after `reconcile`). The host first builds a
// ledger of cited propositions from the retained reconciliation (or finding stages) and the blind inventory,
// retrieves candidate passages from the CURRENT sources for each anchored proposition (retrieval.mjs; a lexical
// triage that proves neither a shared scope nor an absence), and hands exactly those propositions and candidates to
// the provider as the typed `relation_candidates` stage input, next to the complete sources and the usual tools. The
// model's relation judgments are retained verbatim and attributed; the host adds only a structure-and-citations
// check (`relationValidation`, relation-review.mjs). Nothing is retrieved or asked when there is nothing to retrieve:
// the record then states `relationState: 'not-evaluated'` (never "zero relations"). The task never reads or writes
// the exact task cache (no new reuse); a known provider failure leaves the earlier findings untouched and retains
// a partial `relations` record, an unknown outcome is never retried. The baseline strategy (global reading only)
// has no such task. Jobs frozen under policy 11 are neither attached to nor run by this engine (explicit
// `incompatible-engine`); cached results do not replay (policy ids are in every task key); retained records stay readable.
const POLICY_ID = 'ht-engine-policy/14';
const OUTPUT_POLICY_ID = 'ht-engine-record/14';
const RELATIONS_TASK_ID = 'relations';
// Policy 14 (rule anchors before reconciliation): the `reconcile` task now receives, as DATA and BEFORE it drafts the
// final reading, the candidate counterparts of rule anchors. The anchors are the REAL observations of the retained
// blind inventory (claim-shaped, with their supportingEvidence) whose citations the host re-checked against the
// current sources (relation-review.mjs prepareAnchorWork); the candidates come from the existing generic retrieval
// (lexical triage + explicit reference edges). Which observation is material stays the model's attributed reading:
// the host takes anchors in inventory order up to stated limits and records included / excluded with reasons. The
// reconciler may accept, limit, discard or leave uncertain each relation (`ruleRelations`, same kinds as the later
// relation stage); the host checks identities, citations and structure only, and keeps those findings apart from the
// reconciliation's own issues, so a retrieval or relation problem never makes the final reading partial or drops
// another finding. No new provider call: it is the existing reconciliation stage. The record `ruleAnchors` retains the
// inventory source, the anchors, the digest of exactly what was sent and the state ('evaluated' | 'not-evaluated' |
// 'unavailable'); zero anchors, zero candidates or a partial inventory never mean "no exception". The strategies that
// receive it are the ones with a blind inventory and a reconciliation (coordinated, recursive, adviser-executor); the
// baseline strategy has neither. The later `relations` task is unchanged and remains a separate, later interpretation.
// Jobs frozen under policy 13 are neither attached to nor run by this engine (explicit `incompatible-engine`); cached
// results do not replay; retained records stay readable (a record without `ruleAnchors` shows it as not recorded).
// Policy 13 (first vertical, correction): the relation stage's retrieval adds explicit reference edges (a cited text
// that names an annex or schedule reaches that destination even with no shared words; ambiguity and unresolved labels
// are recorded, never chosen) and its validation binds each judgment to the candidate it actually cited: a candidate
// id alone no longer counts a passage as judged. Relation records add `provenance` per validation item and
// `relationCoverage.unverifiedLinks`; candidates carry `lane` and `viaReference`. Jobs frozen under policy 12 are
// neither attached to nor run by this engine (explicit `incompatible-engine`); cached results do not replay; retained
// records stay readable (an older record without `provenance` shows its provenance as not recorded).
// Policy 11 (K16.5): actual runtime question-specific procedures. The frozen procedure snapshot of a coordinated /
// recursive job also freezes the approved catalog of runtime skills (backend/procedures/skills/, runtime-procedures.mjs)
// byte for byte. A specialist task that REQUESTS approved ids (`procedures` on its proposal, chosen by the global
// reader or a parent specialist from the catalog described in their procedure) gets those frozen procedures
// composed into its ONE procedure message after the general specialist procedure; the engine verifies the composed
// text before every dispatch. A missing / unrecognized / unavailable / malformed request falls back to the general
// specialist procedure (the whole sources and every tool stay as before). The selection, the composition and the
// ACTUAL activation (derived from the requests handed to the provider) are recorded in the specialist's
// `runtimeProcedures`. The global reader, the blind inventory and the other stages are never composed. Specialist
// task keys carry the selected skill identities; the snapshot digest (part of every task key and job identity)
// covers every frozen skill byte, so changed selected content or policy cannot replay an older result. Jobs frozen
// under policy 10 are neither attached to nor run by this engine (explicit `incompatible-engine`); cached results
// do not replay; retained records stay readable.
// Policy 10 (K16.4c): validated reuse of EARLIER directed work. In a coordinated / recursive revision job whose
// linked previous job holds eligible completed specialist work (work-reuse.mjs), the specialists the CURRENT
// global reading proposes wait for one extra task, `work-reuse`: a single batched stage that asks the CURRENT
// original sources whether any eligible earlier investigation covers a materially equivalent question and
// purpose (explicit per-target decisions with current-source quotations and an explicit statement that the
// changed scope was considered). Only a valid approval whose earlier work is still bound to the retained
// previous job lets a specialist task end WITHOUT a provider dispatch (role `work-reuse-applied`, an
// attributable current-use decision); reject, qualify, unknown, invalid, missing, truncated or unavailable
// decisions leave the specialist to run. The earlier conclusions remain PENDING historical candidates for the
// omission, challenge and reconciliation stages (the candidate statement says its earlier specialist was not
// re-run). This is NOT an exact cache hit and never relabels one. The gate is applied after the global result
// is produced or restored, so the global stage keeps its source-derived task key and cached next tasks; the
// global reading and the blind inventory still receive nothing historical. Jobs frozen under policy 9 are
// neither attached to nor run by this engine (explicit `incompatible-engine`); cached results do not replay
// (policy ids are in every task key); retained records stay readable.
// Policy 9 (K16.4a): a revision job freezes the ACYCLIC execution plan of its explicitly linked previous job in
// a local `revision` task (job identity includes the plan identity, never the sealed record digest). The
// global reading and the blind inventory read the current sources with NO candidate data (their requests are
// checked source-only before dispatch, their task keys carry no `revision` result). Historical candidates are
// handed as pending obligations to omission, challenge and reconciliation only; the reconciliation's
// continuity record links, supersedes, resolves or leaves them pending. The settle step reopens earlier
// pending/blocked investigations when the changed scope could supply what blocked them. Jobs frozen under
// policy 8 are neither attached to nor run by this engine (explicit `incompatible-engine`); cached results do
// not replay (policy ids are in every task key); retained records stay readable.
// Policy 8 (K16.2): conditions, exceptions, missing premises, disputes, applicability scenarios, sourced
// alternative readings, unresolved items, questions and pending investigations are carried through the
// stages as obligations with stable refs, verbatim originals and origins (review-obligations.mjs). The
// engine hands that ledger to omission, challenge and reconciliation as DATA (never to the blind
// inventory); reconciliation records per-obligation continuity (`obligationContinuity`): verbatim,
// model-attributed link / sourced resolution, or conservatively retained as UNLINKED (uncertain linkage,
// not demonstrated loss). A specialist's investigation outcome may carry per-input results, and a generic
// outcome no longer discharges the other inputs of a multi-input verification. Jobs frozen under policy 7
// are neither attached to nor run by this engine (explicit `incompatible-engine`); cached results do not
// replay (policy ids and the obligation policy are in every task key); retained records stay readable.
// Policy 7 (K16.1): proposed investigations may carry a model-attributed reason, affected consequence,
// expected resolution, answerability and named missing inputs (investigation.mjs). The engine admits
// answerable work, settles questions blocked by a named missing input (retained as optional requests,
// not errors) and does not commission them again under an unchanged evidence/capability basis; a
// supplied-but-unsearched document is verified once before absence is accepted. Specialists report an
// optional `investigation` outcome that is retained and read by later planning. Unannotated proposals
// are admitted as before. Jobs frozen under policy 6 are neither attached to nor run by this engine
// (explicit `incompatible-engine`), cached results do not replay (policy ids are in every task key);
// their retained records stay readable.
/** Isolation policy of the inventory stage; part of job identity and of the inventory task cache identity. */
const INVENTORY_POLICY_ID = 'ht-blind-inventory/1';
const INVENTORY_ISOLATION = Object.freeze({
  policy: INVENTORY_POLICY_ID,
  visibleInputs: Object.freeze(['frozen-inventory-procedure', 'all-original-sources-with-provenance', 'original-pdf-bytes-of-those-sources-when-supplied', 'separate-user-context', 'source-tools', 'own-tool-round-transcript']),
  priorFindingsVisible: false,
  freshStageSession: true,
  enforcedBy: 'engine pre-dispatch request check on the first request and every tool round',
  providerContract:
    'The engine hands the injected provider only requests that passed the check. The production semantic adapter treats each stage run as a fresh conversation and binds any opaque continuation to that stage run, its prefix fingerprint and its tool calls, releasing it when the stage ends. Behaviour inside an arbitrary injected provider is not verified here.',
});
/** Scoped to the reconcile task-cache identity only (not a job, engine or procedure-snapshot version). */
const RECONCILE_HOST_POLICY_ID = 'ht-reconcile-host/source-restoration-1';
const CACHE_RESULT_SCHEMA = 'ht.task-cache-result/1';
/** Accounting / provenance keys: never part of a prior-result content digest (a restored task keeps the same digest). */
const PROVENANCE_KEYS = new Set(['providerAttempts', 'requestTrace', 'providerCalls', 'providerSummary', 'retentionWarnings', 'reuse', 'originalProvenance']);
const CLAIM_ROLES = new Set(['global', 'specialist', 'executor', 'omission', 'reconcile']);
const FINDING_ROLES = new Set(['global', 'specialist', 'executor']);
const TOOLS_DIGEST = createHash('sha256').update(JSON.stringify(TOOL_DEFINITIONS)).digest('hex');
const MAX_DIAGNOSTICS = 50;
const PV_PREFIX = 'ht-engine-procedures/1:';
const SNAPSHOT_SCHEMA = 'ht-procedure-snapshot/1';
const DIGEST_RE = /^[0-9a-f]{64}$/;

/** Runtime procedure files by role key. Explicit names only; nothing is globbed. */
const PROCEDURE_FILES = Object.freeze({
  global: 'global-reader.v1.json',
  specialist: 'specialist.v1.json',
  omission: 'omission.v1.json',
  inventory: 'inventory.v1.json',
  challenge: 'challenger.v1.json',
  reconciliation: 'reconciliation.v1.json',
  adviser: 'adviser.v1.json',
  executor: 'executor.v1.json',
  workReuse: 'work-reuse.v1.json',
  relations: 'relations.v1.json',
});

/** Task kind -> procedure key (kinds without a provider stage have no entry). */
const KIND_TO_KEY = Object.freeze({
  global: 'global',
  specialist: 'specialist',
  adviser: 'adviser',
  executor: 'executor',
  omission: 'omission',
  inventory: 'inventory',
  challenge: 'challenge',
  reconcile: 'reconciliation',
  [WORK_REUSE_KIND]: 'workReuse',
  relations: 'relations',
});

const STRATEGY_PROCEDURES = Object.freeze({
  baseline: ['global'],
  coordinated: ['global', 'specialist', 'inventory', 'omission', 'challenge', 'reconciliation', 'workReuse', 'relations'],
  recursive: ['global', 'specialist', 'inventory', 'omission', 'challenge', 'reconciliation', 'workReuse', 'relations'],
  'adviser-executor': ['adviser', 'executor', 'inventory', 'omission', 'challenge', 'reconciliation', 'relations'],
});

export class ReviewEngineError extends Error {
  constructor(code, message, options) {
    super(message, options && options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ReviewEngineError';
    this.code = code;
  }
}

// ---------------------------------------------------------------- helpers

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const jsonSafe = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const short = (s) => String(s).slice(0, 120);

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

function knownFailure(code, message, cause) {
  const e = new ReviewEngineError(code, message, { cause });
  e.outcomeKnown = true;
  return e;
}

// -------------------------------------------------------- task definitions

const globalTask = () => ({ id: 'global', kind: 'global', sideEffect: 'provider', payload: { depth: 0 } });
const settleTask = (round, dependsOn) => ({ id: `settle-${round}`, kind: 'settle', sideEffect: 'local', dependsOn, payload: { round } });
const tailTasks = (afterId, withRevision = false) => [
  // The inventory only waits for the earlier stages (scheduling order); nothing they produced is
  // given to it. The comparison (omission) cannot start until the inventory is durably retained.
  { id: 'inventory', kind: 'inventory', sideEffect: 'provider', dependsOn: [afterId] },
  // K16.4a: in a revision job the comparison also waits for the (local) revision task that holds the
  // pending historical candidates; the inventory itself never depends on it.
  { id: 'omission', kind: 'omission', sideEffect: 'provider', dependsOn: withRevision ? ['inventory', REVISION_TASK_ID] : ['inventory'] },
  { id: 'challenge', kind: 'challenge', sideEffect: 'provider', dependsOn: ['omission'] },
  { id: 'reconcile', kind: 'reconcile', sideEffect: 'provider', dependsOn: ['challenge'] },
  // First vertical: rule / exception relations over the cited propositions of the final reading. It reads the
  // retained reconciliation (and the blind inventory) and changes none of them.
  { id: RELATIONS_TASK_ID, kind: 'relations', sideEffect: 'provider', dependsOn: ['reconcile'] },
];

/** The local task that carries the frozen execution plan; first in the graph so it is verified before any spend. */
const revisionTask = (plan) => ({ id: REVISION_TASK_ID, kind: 'revision', sideEffect: 'local', payload: { plan } });

function initialTasks(strategy, plan) {
  const lead = plan === undefined ? [] : [revisionTask(plan)];
  if (strategy === 'adviser-executor') {
    return [
      ...lead,
      { id: 'adviser', kind: 'adviser', sideEffect: 'provider', payload: { depth: 0 } },
      { id: 'executor', kind: 'executor', sideEffect: 'provider', dependsOn: ['adviser'], payload: { depth: 0 } },
      ...tailTasks('executor', plan !== undefined),
    ];
  }
  return [...lead, globalTask()];
}

// -------------------------------------------------------- claim merging

const ROLE_RANK = { global: 0, executor: 0, specialist: 1, omission: 2 };
function compareTasks([ia, a], [ib, b]) {
  const ra = ROLE_RANK[a.role] ?? 9;
  const rb = ROLE_RANK[b.role] ?? 9;
  if (ra !== rb) return ra - rb;
  const na = Number((/(\d+)$/.exec(ia) ?? [])[1] ?? -1);
  const nb = Number((/(\d+)$/.exec(ib) ?? [])[1] ?? -1);
  if (na !== nb) return na - nb;
  return ia < ib ? -1 : ia > ib ? 1 : 0;
}

/**
 * Claims of the given stage roles in a deterministic order. Original ids are kept; only a
 * colliding id is renamed (and recorded in `origins`). Claims are otherwise passed verbatim,
 * including malformed ones, so downstream stages report them instead of the engine hiding them.
 */
function mergeClaims(results, roles) {
  const sources = Object.entries(results)
    .filter(([, o]) => isObject(o) && roles.includes(o.role))
    .sort(compareTasks);
  const used = new Set();
  const claims = [];
  const origins = [];
  for (const [taskId, out] of sources) {
    const list = Array.isArray(out.claims) ? out.claims : [];
    const assigned = list.map((c) => {
      if (!isObject(c) || !isNonEmptyString(c.id)) return undefined;
      let nid = c.id;
      if (used.has(nid)) {
        nid = `${taskId}~${c.id}`;
        for (let k = 2; used.has(nid); k++) nid = `${taskId}~${c.id}~${k}`;
      }
      used.add(nid);
      return nid;
    });
    const idMap = new Map();
    list.forEach((c, i) => {
      if (assigned[i] !== undefined) idMap.set(c.id, assigned[i]);
    });
    list.forEach((c, i) => {
      const nid = assigned[i];
      if (nid === undefined) {
        claims.push(c);
        return;
      }
      let copy = c;
      let depOrigins;
      if (nid !== c.id || Array.isArray(c.dependsOnClaimIds)) {
        copy = { ...c, id: nid };
        if (Array.isArray(c.dependsOnClaimIds)) {
          // dependsOnClaimIds names are local to the claim's own stage graph. A local name follows
          // its (possibly renamed) claim; a name that is not local is namespaced to this stage so
          // it can never be mistaken for a same-named claim of another stage (no invented
          // cross-stage precedence). The original names are kept in `origins`.
          copy.dependsOnClaimIds = c.dependsOnClaimIds.map((d) => {
            if (typeof d !== 'string') return d;
            return idMap.has(d) ? idMap.get(d) : `${taskId}~unresolved~${d}`;
          });
          if (copy.dependsOnClaimIds.some((d, k) => d !== c.dependsOnClaimIds[k])) depOrigins = c.dependsOnClaimIds;
        }
      }
      claims.push(copy);
      origins.push({
        claimId: nid,
        taskId,
        ...(nid !== c.id ? { originalId: c.id } : {}),
        ...(depOrigins ? { originalDependsOnClaimIds: jsonSafe(depOrigins) } : {}),
      });
    });
  }
  return { claims, origins };
}

/**
 * SM1: interpretations of the given stage roles, ids made unique across stages exactly like claims
 * (original ids kept; only a collision is renamed and recorded in `origins`). claimIds follow the
 * claims they name through `claimOrigins`; a name that is not a claim of the interpretation's own
 * stage is namespaced so it can never be mistaken for a same-named claim of another stage.
 * Malformed entries are passed on verbatim so the next stage reports them.
 */
function mergeInterpretations(results, roles, claimOrigins) {
  const sources = Object.entries(results)
    .filter(([, o]) => isObject(o) && roles.includes(o.role))
    .sort(compareTasks);
  const used = new Set();
  const interpretations = [];
  const origins = [];
  for (const [taskId, out] of sources) {
    const list = Array.isArray(out.interpretations) ? out.interpretations : [];
    const claimMap = new Map(claimOrigins.filter((x) => x.taskId === taskId).map((x) => [x.originalId ?? x.claimId, x.claimId]));
    for (const it of list) {
      if (!isObject(it) || !isNonEmptyString(it.id)) {
        interpretations.push(it);
        continue;
      }
      let nid = it.id;
      if (used.has(nid)) {
        nid = `${taskId}~${it.id}`;
        for (let k = 2; used.has(nid); k++) nid = `${taskId}~${it.id}~${k}`;
      }
      used.add(nid);
      let copy = it;
      if (nid !== it.id || Array.isArray(it.claimIds)) {
        copy = { ...it, id: nid };
        if (Array.isArray(it.claimIds)) {
          copy.claimIds = it.claimIds.map((c) => (typeof c !== 'string' ? c : claimMap.has(c) ? claimMap.get(c) : `${taskId}~unresolved~${c}`));
        }
      }
      interpretations.push(copy);
      origins.push({
        interpretationId: nid,
        taskId,
        ...(nid !== it.id ? { originalId: it.id } : {}),
        ...(Array.isArray(it.claimIds) && copy.claimIds.some((c, k) => c !== it.claimIds[k]) ? { originalClaimIds: jsonSafe(it.claimIds) } : {}),
      });
    }
  }
  return { interpretations, origins };
}

/**
 * K16.2: the obligations the retained results carry, with stable refs, verbatim originals and origins
 * (stage task, owner, field). Built ONLY from retained task results (never from similarity), in a
 * deterministic order. Stage-level missing premises of the finding stages are included (they were not
 * visible downstream before), and so are investigations still pending or blocked. The blind inventory
 * never receives this ledger. Items are DATA: nothing here judges what an obligation means.
 */
function buildObligationLedger(results, roles, merged, mergedI, { includeChallenge }) {
  const taskOfClaim = new Map(merged.origins.map((o) => [o.claimId, o.taskId]));
  const taskOfInterpretation = new Map(mergedI.origins.map((o) => [o.interpretationId, o.taskId]));
  const lists = [extractFromClaims(merged.claims, taskOfClaim), extractFromInterpretations(mergedI.interpretations, taskOfInterpretation)];
  const stages = Object.entries(results)
    .filter(([, o]) => isObject(o) && roles.includes(o.role))
    .sort(compareTasks);
  for (const [taskId, o] of stages) {
    if (Array.isArray(o.missingPremises)) {
      lists.push(extractPremises(o.missingPremises, { taskId, role: o.role, ownerKind: 'stage', ownerId: taskId, field: 'missingPremises' }));
    }
  }
  const ch = results.challenge;
  if (includeChallenge && isObject(ch)) {
    lists.push(extractDisputes(ch.disputes, { taskId: 'challenge', role: 'challenge' }));
    lists.push(extractPremises(ch.missingPremises, { taskId: 'challenge', role: 'challenge', ownerKind: 'stage', ownerId: 'challenge', field: 'missingPremises' }));
  }
  lists.push(investigationObligations(buildInvestigationRegistry(results)));
  // K16.4a: historical candidates of a revision job (pending DATA; empty for an ordinary fresh job).
  // K16.4c: a candidate whose earlier specialist was validated against the current sources and not re-run says so.
  lists.push(candidateObligations(results[REVISION_TASK_ID], appliedDecisionsOf(results)));
  return mergeObligationInputs(...lists);
}

// -------------------------------------------------------- task proposals

const TEXT_KEYS = ['question', 'description', 'task', 'objective'];

/** Bounded retained summary of a proposal's attributed annotation (what the model said, not certified). */
function investigationSummary(meta) {
  return jsonSafe({
    ...(meta.reason ? { reason: meta.reason } : {}),
    ...(meta.consequence ? { consequence: meta.consequence } : {}),
    ...(meta.expectedResolution ? { expectedResolution: meta.expectedResolution } : {}),
    answerability: meta.answerability,
    availableSources: meta.availableSources,
    missingInputs: (meta.missingInputs ?? []).map(({ kind, label, description, request, searchedSupplied, fingerprint }) => ({
      kind, ...(label ? { label } : {}), description, ...(request ? { request } : {}), searchedSupplied, fingerprint,
    })),
    attributionComplete: meta.attributionComplete,
  });
}

function focusDocumentIds(focus) {
  if (focus === undefined) return [];
  const ids = [];
  for (const f of Array.isArray(focus) ? focus : [focus]) {
    if (typeof f === 'string') ids.push(f);
    else if (isObject(f) && typeof f.documentId === 'string') ids.push(f.documentId);
  }
  return ids;
}

function normalizeProposal(raw, index, docIds) {
  const bad = (reason, id) => ({ ok: false, index, reason, ...(isNonEmptyString(id) ? { id: short(id) } : {}) });
  if (!isObject(raw)) return bad('invalid-proposal');
  if (!isNonEmptyString(raw.id)) return bad('invalid-proposal');
  if (raw.kind !== undefined && raw.kind !== 'specialist') return bad('unsupported-kind', raw.id);
  const text = TEXT_KEYS.map((k) => raw[k]).find(isNonEmptyString);
  if (text === undefined) return bad('invalid-proposal', raw.id);
  let deps = [];
  if (raw.dependsOn !== undefined) {
    if (!Array.isArray(raw.dependsOn) || !raw.dependsOn.every(isNonEmptyString)) return bad('invalid-proposal', raw.id);
    deps = [...new Set(raw.dependsOn)];
  }
  if (focusDocumentIds(raw.sourceFocus).some((d) => !docIds.has(d))) return bad('unknown-source-focus', raw.id);
  // K16.1: model-attributed reason / consequence / answerability, bounded and normalized (never certified).
  const meta = normalizeInvestigationMeta(raw, docIds);
  // Identity of the proposed work: question + focus, plus the attributed consequence and expected
  // resolution when the proposer gave them (two proposals with the same generic question but a different
  // material purpose are different investigations; equal purposes still share one task). Unannotated
  // proposals, and annotated ones naming neither, keep the legacy question+focus key.
  const attr = (v) => (isNonEmptyString(v) ? v.trim().replace(/\s+/g, ' ').toLowerCase() : null);
  const purpose = meta.annotated ? { consequence: attr(meta.consequence), expectedResolution: attr(meta.expectedResolution) } : null;
  const hasPurpose = purpose !== null && (purpose.consequence !== null || purpose.expectedResolution !== null);
  const key = sha256(canonical({ text: text.trim().replace(/\s+/g, ' ').toLowerCase(), focus: raw.sourceFocus ?? null, ...(hasPurpose ? { purpose } : {}) }));
  return { ok: true, index, id: raw.id, key, deps, question: text.trim().slice(0, 400), meta, raw: jsonSafe(raw) };
}

/** Every task ever accepted, recovered from the retained outputs (the durable record). */
function acceptedRegistry(results) {
  const out = [];
  for (const o of Object.values(results)) {
    if (isObject(o) && isObject(o.plan) && Array.isArray(o.plan.accepted)) out.push(...o.plan.accepted);
  }
  return out.sort((a, b) => a.n - b.n);
}

/**
 * Turns proposed child tasks into scheduled specialist tasks, deterministically.
 * Everything not scheduled is retained with an explicit reason (deferred = a bound or
 * strategy stopped it; rejected = structurally unusable or a duplicate).
 */
function planChildren({ proposals, parentId, parentDepth, results, docIds, limits, allow, basis }) {
  // settled: proposals deliberately NOT run and not an error (blocked by a named missing input, already
  // blocked under unchanged evidence/capability, duplicate of accepted work, or depending on such work).
  const plan = { accepted: [], rejected: [], deferred: [], settled: [], stopping: [] };
  const issues = [];
  const nextTasks = [];
  if (proposals === undefined) return { plan, issues, nextTasks };
  if (!Array.isArray(proposals)) {
    issues.push({ code: 'tasks-malformed', message: 'task proposals are not an array' });
    return { plan, issues, nextTasks };
  }

  const registry = acceptedRegistry(results);
  const investigations = buildInvestigationRegistry(results);
  const keyToTask = new Map(registry.map((a) => [a.key, a.taskId]));
  let count = registry.length;

  const resolved = new Map(); // proposed id -> {status, taskId?}
  const valid = [];
  const ids = new Map();
  for (const e of proposals.map((raw, i) => normalizeProposal(raw, i, docIds))) {
    if (!e.ok) {
      plan.rejected.push({ index: e.index, ...(e.id ? { id: e.id } : {}), reason: e.reason });
    } else if (ids.has(e.id)) {
      plan.rejected.push({ index: e.index, id: short(e.id), reason: 'duplicate-id' });
    } else {
      ids.set(e.id, e);
      valid.push(e);
    }
  }
  const reject = (e, reason, extra) => {
    plan.rejected.push({ index: e.index, id: short(e.id), reason, ...(extra ?? {}) });
    resolved.set(e.id, { status: 'rejected' });
  };
  const defer = (e, reason, extra) => {
    plan.deferred.push({ index: e.index, id: short(e.id), reason, ...(extra ?? {}) });
    resolved.set(e.id, { status: 'deferred' });
  };

  const settle = (e, status, extra) => {
    plan.settled.push({
      index: e.index,
      id: short(e.id),
      question: e.question,
      status,
      basis,
      ...(e.meta.annotated ? { investigation: investigationSummary(e.meta) } : {}),
      ...(extra ?? {}),
    });
    resolved.set(e.id, { status: 'settled' });
  };

  for (const e of valid) {
    if (e.deps.includes(e.id)) reject(e, 'dependency-cycle');
    else if (e.deps.some((d) => !ids.has(d))) reject(e, 'unknown-dependency');
  }
  // Cycles among the remaining proposals.
  const color = new Map();
  const onCycle = new Set();
  const visit = (id, stack) => {
    color.set(id, 1);
    stack.push(id);
    for (const d of ids.get(id).deps) {
      if (!ids.has(d) || resolved.get(d)?.status === 'rejected') continue;
      if (color.get(d) === 1) for (const x of stack.slice(stack.indexOf(d))) onCycle.add(x);
      else if (color.get(d) === undefined) visit(d, stack);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const e of valid) if (!resolved.has(e.id) && color.get(e.id) === undefined) visit(e.id, []);
  for (const id of onCycle) if (!resolved.has(id)) reject(ids.get(id), 'dependency-cycle');

  // Process in dependency order (stable by proposal order).
  let todo = valid.filter((e) => !resolved.has(e.id));
  while (todo.length > 0) {
    const e = todo.find((x) => x.deps.every((d) => resolved.has(d)));
    if (!e) break; // unreachable once cycles are removed; the rest stays unresolved below
    todo = todo.filter((x) => x !== e);
    const states = e.deps.map((d) => resolved.get(d));
    if (states.some((s) => s.status === 'rejected')) {
      reject(e, 'dependency-not-scheduled');
      continue;
    }
    if (states.some((s) => s.status === 'deferred')) {
      defer(e, 'dependency-deferred');
      continue;
    }
    if (states.some((s) => s.status === 'settled')) {
      // Its prerequisite was settled without a run (blocked); this is retained, not an error.
      settle(e, 'dependency-settled');
      continue;
    }
    if (!allow.ok) {
      defer(e, allow.reason);
      continue;
    }
    const existing = keyToTask.get(e.key);
    if (existing !== undefined) {
      plan.rejected.push({ index: e.index, id: short(e.id), reason: 'duplicate-task', duplicateOf: existing });
      // Also retained as an explicit settled alternative (same question and focus already accepted).
      plan.settled.push({ index: e.index, id: short(e.id), question: e.question, status: 'duplicate', duplicateOf: existing, basis });
      resolved.set(e.id, { status: 'accepted', taskId: existing });
      continue;
    }
    const verdict = classifyInvestigationProposal(e.meta, { basis, registry: investigations });
    if (verdict.decision === 'settle') {
      settle(e, verdict.status, { blockedBy: verdict.blockedBy, ...(verdict.verifiedBy ? { verifiedBy: verdict.verifiedBy } : {}) });
      continue;
    }
    const childDepth = parentDepth + 1;
    if (childDepth > limits.maxDepth) {
      defer(e, 'depth-limit', { depth: childDepth, maxDepth: limits.maxDepth });
      continue;
    }
    if (count >= limits.maxTasks) {
      defer(e, 'task-limit', { maxTasks: limits.maxTasks });
      continue;
    }
    count += 1;
    const taskId = `specialist-${count}`;
    // The verification is recorded only now that the task is really scheduled (after the depth and task
    // limits), so a proposal refused by a limit never leaves a false "verified" state behind.
    if (verdict.verifies) recordVerificationAdmitted(investigations, { verifies: verdict.verifies, basis, taskId });
    const dependsOn = [...new Set(e.deps.map((d) => resolved.get(d).taskId))];
    keyToTask.set(e.key, taskId);
    resolved.set(e.id, { status: 'accepted', taskId });
    const admitted = {
      admission: verdict.admission,
      ...(verdict.verifies ? { verifies: verdict.verifies } : {}),
      basis,
      ...(e.meta.annotated ? { investigation: investigationSummary(e.meta) } : {}),
      // K16.4a: an earlier investigation reopened by a revision keeps its origin visible.
      ...(isObject(e.raw?.historical) ? { historical: e.raw.historical } : {}),
    };
    plan.accepted.push({
      taskId, n: count, key: e.key, depth: childDepth, parentTaskId: parentId, proposedId: short(e.id), dependsOn,
      question: e.question,
      ...admitted,
    });
    nextTasks.push({
      id: taskId,
      kind: 'specialist',
      sideEffect: 'provider',
      dependsOn,
      payload: {
        depth: childDepth,
        parentTaskId: parentId,
        proposedId: e.id,
        key: e.key,
        proposal: e.raw,
        // Only present for an annotated proposal; an unannotated (legacy) one keeps its old payload shape.
        ...(e.meta.annotated ? { admission: admitted } : {}),
      },
    });
  }
  for (const e of todo) reject(e, 'dependency-unresolved');

  const reasons = new Set();
  for (const d of plan.deferred) reasons.add(d.reason);
  for (const r of plan.rejected) if (r.reason !== 'duplicate-task') reasons.add(r.reason);
  plan.stopping = [...reasons];
  for (const d of plan.deferred) issues.push({ code: d.reason, message: `task proposal #${d.index} was not scheduled` });
  for (const r of plan.rejected) {
    if (r.reason !== 'duplicate-task') issues.push({ code: r.reason, message: `task proposal #${r.index} was rejected` });
  }
  return { plan, issues, nextTasks };
}

// ---------------------------------------------------------- stage helpers

function checkDocumentMap(dossier, documentMap) {
  const issues = [];
  if (!Array.isArray(documentMap)) {
    issues.push({ code: 'document-map-malformed', message: 'documentMap is not an array' });
    return issues;
  }
  const byId = new Map(dossier.documents.map((d) => [d.id, d]));
  const seen = new Set();
  documentMap.forEach((entry, i) => {
    const doc = isObject(entry) ? byId.get(entry.documentId) : undefined;
    if (!doc) {
      issues.push({ code: 'document-map-unknown-source', message: `documentMap[${i}] does not name a supplied document` });
    } else if (seen.has(doc.id)) {
      issues.push({ code: 'document-map-duplicate', message: `document "${doc.id}" appears more than once` });
    } else if (entry.version !== doc.version || entry.hash !== doc.hash) {
      issues.push({ code: 'source-mismatch', message: `documentMap identity for "${doc.id}" does not match the supplied version/hash` });
    } else if (entry.coverage !== 'examined') {
      issues.push({ code: 'coverage-unknown', message: `source "${doc.id}" is not declared examined` });
      seen.add(doc.id);
    } else {
      seen.add(doc.id);
    }
  });
  for (const d of dossier.documents) {
    if (!seen.has(d.id)) issues.push({ code: 'document-map-missing-source', message: `supplied document "${d.id}" is not covered by documentMap` });
  }
  return issues;
}

const attemptsOf = (stage) => (Array.isArray(stage.providerAttempts) ? stage.providerAttempts : []);
const metaOf = (a) => (isObject(a) && isObject(a.metadata) ? a.metadata : {});

/** Attempts whose outcome or spend booking the provider adapter did NOT confirm. */
function unknownAttempts(stage) {
  return attemptsOf(stage).filter((a) => {
    const m = metaOf(a);
    return m.outcomeKnown === false || m.outcome === 'unknown' || (isObject(m.retention) && m.retention.bookingSaved === false);
  });
}

function triState(list, pick) {
  const v = list.map(pick);
  if (v.length === 0) return null;
  if (v.every((x) => x === true)) return true;
  if (v.some((x) => x === false)) return false;
  return null;
}

/** Retained summary of what the provider adapter reported (no contract text, no prompts). */
function providerSummary(stage) {
  const attempts = attemptsOf(stage);
  if (attempts.length === 0) return undefined;
  const bad = new Set(unknownAttempts(stage));
  return {
    attempts: attempts.length,
    allOutcomesKnown: triState(attempts, (a) => metaOf(a).outcomeKnown),
    bookingSaved: triState(attempts, (a) => metaOf(a).retention?.bookingSaved),
    rawSaved: triState(attempts, (a) => metaOf(a).retention?.rawSaved),
    unknownAttempts: attempts
      .filter((a) => bad.has(a))
      .map((a) => {
        const m = metaOf(a);
        return {
          attempt: a.attempt,
          outcome: a.outcome,
          ...(typeof m.code === 'string' ? { code: m.code.slice(0, 80) } : {}),
          ...(typeof m.requestId === 'string' ? { requestId: m.requestId } : {}),
          outcomeKnown: m.outcomeKnown ?? null,
          bookingSaved: m.retention?.bookingSaved ?? null,
          rawSaved: m.retention?.rawSaved ?? null,
        };
      }),
  };
}

/** Persistent warnings for attempts that completed but whose raw provider result was not retained. */
function retentionWarningsOf(stage) {
  const bad = new Set(unknownAttempts(stage));
  return attemptsOf(stage)
    .filter((a) => !bad.has(a) && metaOf(a).retention?.rawSaved === false)
    .map((a) => ({
      attempt: a.attempt,
      code: 'raw-not-retained',
      ...(typeof metaOf(a).requestId === 'string' ? { requestId: metaOf(a).requestId } : {}),
    }));
}

/** Attempts as recorded, minus the (possibly large) partial payload, which is replaced by a digest. */
function sanitizeAttempts(attempts) {
  return attempts.map((a) => {
    const m = metaOf(a);
    if (!('partialOutput' in m)) return a;
    const { partialOutput, ...rest } = m;
    return {
      ...a,
      metadata: {
        ...rest,
        partialOutputDigest: sha256(canonical(partialOutput)),
        partialOutputRetention: rest.payloadKind === 'final' ? 'validated-in-stage-record' : 'not-retained',
      },
    };
  });
}

function outcomeKnownOf(stage) {
  // Any attempt the adapter flagged unknown (or unbooked) makes the task outcome unknown.
  if (unknownAttempts(stage).length > 0) return false;
  const codes = stage.issues.map((i) => i.code);
  if (!codes.includes('provider-error')) return true; // never dispatched, or a received (bad) response
  const attempts = attemptsOf(stage);
  const last = attempts[attempts.length - 1];
  // Known only when the provider (or the engine's pre-dispatch guard) EXPLICITLY declared
  // outcomeKnown === true, whether it returned an error response or threw. Absent or false
  // means the outcome is unknown and the task is never dispatched again by resume.
  return last?.metadata?.outcomeKnown === true;
}

/**
 * A real adapter whose booking could not be saved answers kind:'error' with the parsed payload
 * as `partialOutput`. When that payload is a final output, replay it through the SAME stage
 * (local replay provider; no provider call, no tool execution) so the existing validators check
 * it. Tool-call or text payloads are never treated as a final output.
 */
async function salvageUnknownPayload(invoke, stage) {
  if (stage.status !== 'failed' || !stage.issues.some((i) => i.code === 'provider-error')) return stage;
  const attempts = attemptsOf(stage);
  const m = metaOf(attempts[attempts.length - 1]);
  if (m.outcomeKnown !== false || m.payloadKind !== 'final' || !isObject(m.partialOutput)) return stage;
  let replay;
  try {
    replay = await invoke(async () => ({
      kind: 'final',
      output: structuredClone(m.partialOutput),
      ...(typeof m.stopReason === 'string' ? { stopReason: m.stopReason } : {}),
    }));
  } catch {
    return stage;
  }
  if (!isObject(replay) || (replay.status !== 'complete' && replay.status !== 'partial')) return stage;
  const { providerAttempts: _a, providerCalls: _c, toolRounds: _r, toolTranscript: _t, error: _e, ...validated } = replay;
  return {
    ...validated,
    // Still a failed task: the original outcome is unknown. Only the validated pieces are kept.
    status: 'failed',
    providerCalls: stage.providerCalls,
    toolRounds: stage.toolRounds,
    toolTranscript: stage.toolTranscript,
    providerAttempts: stage.providerAttempts,
    error: stage.error,
    issues: [...stage.issues, ...replay.issues],
    unknownPayload: { source: 'provider-partialOutput', validatedByStage: true, validatedStatus: replay.status },
  };
}

function stageFailure(stage, record) {
  const codes = stage.issues.map((i) => i.code);
  // 'aborted' is raised only before dispatch; it never overrides an explicit provider outcome.
  const aborted = codes.includes('aborted') && !codes.includes('provider-error');
  // Codes only: no contract text, prompt or procedure text in a diagnostic.
  const e = new Error(`${stage.stage} ${stage.status}: ${codes.join(',') || 'no-detail'}`);
  e.code = aborted ? 'cancelled' : (codes[0] ?? 'stage-failed');
  e.outcomeKnown = aborted ? true : outcomeKnownOf(stage);
  e.partialOutput = record;
  return e;
}

/** A stage that produced a validated result whose provider outcome or booking was not confirmed. */
function unknownOutcomeFailure(stage, record) {
  const first = metaOf(unknownAttempts(stage)[0]);
  const e = new Error(`${stage.stage} outcome-unknown: provider outcome or spend booking not confirmed`);
  e.code = typeof first.code === 'string' && first.code ? first.code.slice(0, 80) : 'outcome-unknown';
  e.outcomeKnown = false;
  e.partialOutput = record;
  return e;
}

/**
 * Why a request to the provider is NOT a source-only request (null = it is one). Used for the global reader
 * (`global-review`) and the blind inventory (SM3). Checked for the first request and for every tool round:
 * only the stage's frozen procedure, ALL original sources with their identities and provenance, the
 * separate user context and the stage's own tool rounds may be present. No stage_input of any kind, no other
 * message kind, no source subset: so no prior finding, historical candidate or summary can reach these stages.
 */
function sourceOnlyViolation(request, dossier, context, stageName) {
  if (!isObject(request) || !Array.isArray(request.messages)) return 'request-shape';
  if (request.stage !== stageName) return 'stage-name';
  const m = request.messages;
  if (m.some((x) => !isObject(x))) return 'message-shape';
  const docs = dossier.documents;
  const ctxExpected = context === undefined ? 0 : 1;
  const head = 1 + docs.length + ctxExpected;
  if (m.length < head) return 'missing-head';
  for (let i = 0; i < head; i++) {
    const x = m[i];
    if (i === 0) {
      if (x.kind !== 'procedure') return 'procedure';
    } else if (i <= docs.length) {
      const d = docs[i - 1];
      if (
        x.kind !== 'source' || x.documentId !== d.id || x.version !== d.version || x.hash !== d.hash ||
        x.title !== d.title || x.text !== d.text || canonical(x.provenance) !== canonical(d.provenance) ||
        (x.media === undefined ? null : x.media.identity) !== (d.media === undefined ? null : d.media.identity)
      ) return 'sources';
    } else if (x.kind !== 'context' || canonical(x.value) !== canonical(context)) {
      return 'context';
    }
  }
  for (let i = head; i < m.length; i++) {
    if (m[i].kind !== 'assistant_tool_calls' && m[i].kind !== 'tool_result') return 'foreign-message';
  }
  const allowed = new Set(TOOL_DEFINITIONS.map((t) => t.name));
  if (Array.isArray(request.tools) && request.tools.some((t) => !isObject(t) || !allowed.has(t.name))) return 'tools';
  return null;
}

/** A retained inventory record that may stand as a COMPLETED blind inventory. */
function inventoryIsComplete(rec) {
  return (
    isObject(rec) && rec.role === 'inventory' && rec.status === 'complete' && rec.truncated === false &&
    Array.isArray(rec.issues) && rec.issues.length === 0 && rec.claimGraphValid === true && Array.isArray(rec.observations)
  );
}

const inventoryDigestOf = (stage) =>
  sha256(canonical({ observations: stage.observations ?? [], missingPremises: stage.missingPremises ?? [], documentMap: stage.extra?.documentMap ?? null }));

/**
 * Host step of the reconciliation: anchors from the retained blind inventory and the candidate counterparts the
 * generic retrieval finds for them. Reads only `results.inventory`. A host failure here never stops the
 * reconciliation: it runs without candidates and the record says so.
 */
function prepareReconcileAnchors(ctx) {
  try {
    return prepareAnchorWork({ dossier: ctx.dossier, results: ctx.results, inventoryComplete: inventoryIsComplete(ctx.results.inventory) });
  } catch {
    return { failed: true, input: null, inputDigest: null, candidates: [], reason: null, record: null };
  }
}

/**
 * What the reconcile task retains about its rule anchors: the inventory source and the anchors (in `record`), the
 * digest of exactly what was sent, and the state. 'not-evaluated' means nothing was sent (and why); it is never
 * "no exception". Identity and structure only: nothing here says a relation is right.
 */
function ruleAnchorsRecord(strategy, work, stage) {
  const sent = work.input !== null;
  const stageFailed = stage.status === 'failed' || stage.status === 'incomplete';
  let state = 'evaluated';
  let unavailableCode = null;
  if (work.failed === true) {
    state = 'unavailable';
    unavailableCode = 'rule-anchor-preparation-failed';
  } else if (!sent) {
    state = 'not-evaluated';
  } else if (stageFailed) {
    state = 'unavailable';
    unavailableCode = `reconcile-${stage.status}`;
  } else if (stage.ruleRelationValidation === undefined) {
    state = 'unavailable';
    unavailableCode = 'rule-relations-not-validated';
  }
  return {
    policy: ANCHOR_POLICY_ID,
    propositionPolicy: PROPOSITION_POLICY_ID,
    retrievalPolicy: RETRIEVAL_POLICY_ID,
    strategy,
    state,
    reason: sent || work.failed === true ? null : work.reason,
    unavailableCode,
    inputName: ANCHOR_INPUT_NAME,
    sentToReconciliation: sent,
    dispatched: sent && Number(stage.providerCalls) > 0,
    inputDigest: work.inputDigest,
    candidateIds: work.candidates.map((c) => c.candidateId),
    hostCheck: {
      scope: 'identity-and-digest-only',
      stageDigestMatches: sent ? stage.ruleCandidatesInput?.digest === work.inputDigest : null,
    },
    record: work.record,
  };
}

function traceOf(seq, request) {
  const m = Array.isArray(request.messages) ? request.messages : [];
  const procedure = m.find((x) => x.kind === 'procedure');
  const context = m.find((x) => x.kind === 'context');
  return {
    seq,
    stage: request.stage,
    procedure: procedure ? { id: procedure.id, version: procedure.version, instructionsDigest: sha256(String(procedure.instructions)) } : null,
    sources: m.filter((x) => x.kind === 'source').map((x) => ({
      documentId: x.documentId,
      version: x.version,
      hash: x.hash,
      // SM5a: which original visual bytes accompanied this source (identity only, never the bytes).
      ...(isObject(x.media) ? { mediaIdentity: x.media.identity, mediaBytesSha256: x.media.bytesSha256 } : {}),
    })),
    contextDigest: context ? sha256(canonical(context.value)) : null,
    stageInputs: m.filter((x) => x.kind === 'stage_input').map((x) => ({ name: x.name, digest: sha256(canonical(x.value)) })),
    toolCallRounds: m.filter((x) => x.kind === 'assistant_tool_calls').length,
    toolResults: m.filter((x) => x.kind === 'tool_result').length,
    toolNames: Array.isArray(request.tools) ? request.tools.map((t) => t.name) : [],
    messagesDigest: sha256(canonical(m)),
  };
}

function buildRecord({ task, role, stage, env, engineIssues, extra }) {
  const { claimGraph, providerAttempts, ...rest } = stage;
  const summary = providerSummary(stage);
  const warnings = retentionWarningsOf(stage);
  return jsonSafe({
    engine: ENGINE_ID,
    taskId: task.id,
    role,
    model: env.model,
    ...rest,
    ...(providerAttempts ? { providerAttempts: sanitizeAttempts(providerAttempts) } : {}),
    ...(summary ? { providerSummary: summary } : {}),
    ...(warnings.length > 0 ? { retentionWarnings: warnings } : {}),
    claimGraphValid: claimGraph !== null && claimGraph !== undefined,
    issues: [...stage.issues, ...engineIssues],
    requestTrace: env.trace,
    ...extra,
  });
}

const SERVING_SNAPSHOT_RE = /^-\d{8}$/;

/**
 * Strict reuse eligibility, decided ONLY from host-validated facts and the adapter's explicit
 * metadata. Nothing the model said (validated/cache flags inside its output) is consulted.
 */
function strictlyReusable({ stage, role, record, result, env }) {
  if (result.partial === true || stage.status !== 'complete' || stage.truncated !== false) return false;
  if (stage.error !== undefined || record.issues.length > 0) return false;
  if (CLAIM_ROLES.has(role) && (record.claimGraphValid !== true || !Array.isArray(record.claims))) return false;
  if (role === 'inventory' && !(record.claimGraphValid === true && Array.isArray(record.observations) && record.isolation?.policy === INVENTORY_POLICY_ID)) return false;
  if (role === 'challenge' && !(Array.isArray(record.unverifiedDisputeIds) && record.unverifiedDisputeIds.length === 0)) return false;
  if (role === WORK_REUSE_ROLE && !(Array.isArray(record.decisions) && isObject(record.decisionValidation) && Array.isArray(record.decisionValidation.items))) return false;
  // K16.5: a specialist whose selected runtime procedures were not actually handed to the provider is never replayed.
  if (role === 'specialist' && !activationAllowsReuse(record.runtimeProcedures)) return false;
  // SM2: a challenge that did not give every target a valid assessment is technically complete but
  // semantically incomplete; it is never replayed from the cache as if it were done.
  if (role === 'challenge' && !['complete', 'no-targets'].includes(record.assessmentCoverage?.semanticCoverage)) return false;
  const attempts = attemptsOf(stage);
  if (attempts.length === 0 || attempts.length !== stage.providerCalls) return false;
  return attempts.every((a) => {
    const m = metaOf(a);
    const serving = m.servingModel;
    const servingOk =
      typeof serving === 'string' &&
      (serving === env.model || (serving.startsWith(env.model) && SERVING_SNAPSHOT_RE.test(serving.slice(env.model.length))));
    return (
      m.outcomeKnown === true &&
      m.dispatched === true &&
      m.model === env.model &&
      servingOk &&
      m.servingModelMatchesRequested === true &&
      isObject(m.retention) &&
      m.retention.bookingSaved === true &&
      m.retention.rawSaved === true
    );
  });
}

function finish({ task, role, stage, env, engineIssues = [], extra = {}, nextTasks }) {
  const record = buildRecord({ task, role, stage, env, engineIssues, extra });
  if (stage.status === 'failed' || stage.status === 'incomplete') {
    if (stage.unknownPayload) {
      record.stageStatus = record.status;
      record.status = 'outcome-unknown';
    }
    throw stageFailure(stage, record);
  }
  if (unknownAttempts(stage).length > 0) {
    // A useful parsed payload never overrides an unconfirmed outcome or booking.
    record.stageStatus = record.status;
    record.status = 'outcome-unknown';
    throw unknownOutcomeFailure(stage, record);
  }
  const result = { output: record };
  if (stage.status !== 'complete' || engineIssues.length > 0) result.partial = true;
  if (nextTasks && nextTasks.length > 0) result.nextTasks = nextTasks;
  if (env.cacheKey !== undefined && strictlyReusable({ stage, role, record, result, env })) {
    env.queueCache(result);
  }
  return result;
}

// --------------------------------------------------------------- snapshots

const digestOfEntries = (entries) =>
  sha256(canonical(entries.map((e) => ({ key: e.key, file: e.file, id: e.id, version: e.version, contentHash: e.contentHash }))));

/** File name a snapshot key may carry: a role procedure (explicit map) or an approved runtime skill. Nothing else. */
const frozenFileOf = (key) => (Object.hasOwn(PROCEDURE_FILES, key) ? PROCEDURE_FILES[key] : skillFileOfId(skillIdOfKey(key)));

/** The composed procedure of a specialist for given skill ids, from the VERIFIED snapshot only. */
function composeFromSnapshot(snap, ids) {
  const base = snap.procedures.get('specialist');
  const skills = ids.map((id) => snap.skills.get(id));
  if (!base || skills.some((s) => s === undefined)) throw knownFailure('runtime-procedure-unavailable', 'a selected runtime procedure is not frozen in this job');
  return composeProcedure({ id: base.id, version: base.version, instructions: base.instructions }, skills);
}

// ------------------------------------------------------------------ engine

/**
 * @param {{directory:string, provider:Function, procedureDirectory:string, model:string,
 *          maxDepth?:number, maxTasks?:number, providerId?:string}} options
 */
export async function createReviewEngine(options = {}) {
  if (!isObject(options)) throw new ReviewEngineError('invalid-input', 'createReviewEngine requires an options object');
  const { directory, provider, procedureDirectory, model } = options;
  if (!isNonEmptyString(directory)) throw new ReviewEngineError('invalid-input', 'directory is required');
  if (typeof provider !== 'function') throw new ReviewEngineError('invalid-input', 'provider must be a function');
  if (!isNonEmptyString(procedureDirectory)) throw new ReviewEngineError('invalid-input', 'procedureDirectory is required');
  if (!isNonEmptyString(model)) throw new ReviewEngineError('invalid-input', 'model must be a non-empty string');
  const maxDepth = options.maxDepth === undefined ? DEFAULT_MAX_DEPTH : options.maxDepth;
  const maxTasks = options.maxTasks === undefined ? DEFAULT_MAX_TASKS : options.maxTasks;
  if (!Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 32) throw new ReviewEngineError('invalid-input', 'maxDepth must be an integer from 0 to 32');
  if (!Number.isInteger(maxTasks) || maxTasks < 0 || maxTasks > 256) throw new ReviewEngineError('invalid-input', 'maxTasks must be an integer from 0 to 256');
  if (options.providerId !== undefined && !isNonEmptyString(options.providerId)) {
    throw new ReviewEngineError('invalid-input', 'providerId, when given, must be a non-empty string');
  }

  const limits = Object.freeze({ maxDepth, maxTasks });
  if (options.cacheDirectory !== undefined && !isNonEmptyString(options.cacheDirectory)) {
    throw new ReviewEngineError('invalid-input', 'cacheDirectory, when given, must be a non-empty string');
  }
  /** Optional exact durable task cache (S8a). Absent = every provider stage runs as before. */
  const cache = options.cacheDirectory === undefined ? null : createTaskCache({ directory: options.cacheDirectory });
  /** In-memory cache diagnostics per job (codes only; never contract text, prompts or keys). */
  const cacheDiagnostics = new Map();
  /** Eligible results waiting for their durable task commit before being written to the cache. */
  const pendingCache = new Map();
  const noteCache = (jobId, entry) => {
    const list = cacheDiagnostics.get(jobId) ?? [];
    list.push(entry);
    if (list.length > MAX_DIAGNOSTICS) list.shift();
    cacheDiagnostics.set(jobId, list);
  };
  /** Part of every job identity: model, limits, policy and (optional) provider label. */
  const modelIdentity = jsonSafe({
    model,
    policy: POLICY_ID,
    isolation: INVENTORY_POLICY_ID,
    investigation: INVESTIGATION_POLICY_ID,
    obligations: OBLIGATION_POLICY_ID,
    workReuse: WORK_REUSE_POLICY_ID,
    runtimeProcedures: RUNTIME_SKILLS_POLICY_ID,
    relations: RELATION_POLICY_ID,
    ruleAnchors: { policy: ANCHOR_POLICY_ID, propositions: PROPOSITION_POLICY_ID, retrieval: RETRIEVAL_POLICY_ID, references: REFERENCE_POLICY_ID },
    limits: { maxDepth, maxTasks, maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS },
    ...(options.providerId !== undefined ? { providerId: options.providerId } : {}),
  });
  const modelIdentityText = canonical(modelIdentity);

  const liveDirectory = resolve(procedureDirectory);
  const snapshotRoot = join(resolve(directory), 'procedure-snapshots');
  await mkdir(snapshotRoot, { recursive: true, mode: 0o700 }).catch((e) => {
    throw new ReviewEngineError('storage-unavailable', `cannot use snapshot directory: ${e && e.code}`, { cause: e });
  });

  // ---- procedure snapshots

  /** Verify a snapshot byte-for-byte against its manifest. Never writes. */
  async function verifySnapshot(digest) {
    if (typeof digest !== 'string' || !DIGEST_RE.test(digest)) {
      throw new ReviewEngineError('incompatible-engine', 'job procedure identity is not recognized');
    }
    const dir = join(snapshotRoot, digest);
    let text;
    try {
      text = await readFile(join(dir, 'manifest.json'), 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') throw new ReviewEngineError('procedure-snapshot-missing', 'the frozen procedure snapshot of this job is missing', { cause: e });
      throw new ReviewEngineError('procedure-snapshot-corrupt', 'the frozen procedure snapshot cannot be read', { cause: e });
    }
    const corrupt = (why) => new ReviewEngineError('procedure-snapshot-corrupt', `the frozen procedure snapshot is corrupt: ${why}`);
    let manifest;
    try {
      manifest = JSON.parse(text);
    } catch {
      throw corrupt('manifest is not valid JSON');
    }
    if (!isObject(manifest) || manifest.schema !== SNAPSHOT_SCHEMA || manifest.digest !== digest || !Array.isArray(manifest.entries)) {
      throw corrupt('manifest shape');
    }
    const entries = manifest.entries;
    const wellFormed = entries.every(
      (e) =>
        isObject(e) &&
        isNonEmptyString(e.key) &&
        frozenFileOf(e.key) === e.file &&
        isNonEmptyString(e.id) &&
        isNonEmptyString(e.version) &&
        typeof e.contentHash === 'string' &&
        DIGEST_RE.test(e.contentHash),
    );
    if (!wellFormed || entries.length === 0 || digestOfEntries(entries) !== digest) throw corrupt('manifest digest');
    const fingerprints = new Map();
    const procedures = new Map();
    const skills = new Map();
    for (const e of entries) {
      const skillId = skillIdOfKey(e.key);
      if (skillId !== undefined) {
        // K16.5: an approved runtime skill, verified byte for byte like every other frozen procedure.
        if (e.id !== skillId) throw corrupt(`${e.file} id`);
        const parsed = await loadSkillFile(join(dir, e.file), skillId);
        if (!parsed.ok) throw corrupt(`${e.file}: ${parsed.code}`);
        if (parsed.contentHash !== e.contentHash || parsed.skill.version !== e.version) throw corrupt(`${e.file} does not match its manifest`);
        skills.set(skillId, Object.freeze({ ...parsed.skill, contentHash: parsed.contentHash }));
        continue;
      }
      const loaded = await loadProcedure(join(dir, e.file));
      if (!loaded.ok) throw corrupt(`${e.file}: ${loaded.code}`);
      const m = loaded.meta;
      if (m.contentHash !== e.contentHash || m.id !== e.id || m.version !== e.version) throw corrupt(`${e.file} does not match its manifest`);
      // Decoded identity of what the verified snapshot will actually send to a provider.
      fingerprints.set(e.key, { id: m.id, version: m.version, instructionsDigest: sha256(String(loaded.procedure.instructions)) });
      procedures.set(e.key, Object.freeze({ id: m.id, version: m.version, contentHash: m.contentHash, instructions: loaded.procedure.instructions }));
    }
    const frozen = entries.map((e) => ({ key: e.key, file: e.file, id: e.id, version: e.version, contentHash: e.contentHash }));
    // Frozen runtime skills in catalog order (the only source of selectable content for this job).
    const frozenSkills = SKILL_IDS.filter((id) => skills.has(id)).map((id) => skills.get(id));
    return {
      digest,
      entries: frozen,
      fingerprints,
      procedures,
      skills,
      skillList: frozenSkills,
      pathOf(key) {
        const entry = frozen.find((e) => e.key === key);
        if (!entry) throw new ReviewEngineError('procedure-snapshot-corrupt', `snapshot has no ${key} procedure`);
        return join(dir, entry.file);
      },
    };
  }

  /** The live bytes of the strategy's procedures (and approved skills). Reads only. */
  async function readLiveProcedures(strategy) {
    const live = [];
    for (const key of STRATEGY_PROCEDURES[strategy]) {
      const file = PROCEDURE_FILES[key];
      let bytes;
      try {
        bytes = await readFile(join(liveDirectory, file));
      } catch (e) {
        throw new ReviewEngineError('procedure-unavailable', `cannot read procedure file ${file}: ${e && e.code}`, { cause: e });
      }
      live.push({ key, file, bytes, hash: sha256(bytes) });
    }
    // K16.5: the approved runtime skills are frozen with the specialist's procedure (coordinated / recursive).
    // They are optional resources: an approved skill whose live file is missing or malformed is simply not frozen,
    // so a request for it falls back to the general procedure with an explicit 'unavailable' record. The snapshot
    // digest covers exactly what was frozen.
    if (STRATEGY_PROCEDURES[strategy].includes('specialist')) {
      for (const id of SKILL_IDS) {
        const file = skillFileOfId(id);
        let bytes;
        try {
          bytes = await readFile(join(liveDirectory, file));
        } catch {
          continue;
        }
        if (!parseSkillBytes(bytes, id).ok) continue;
        live.push({ key: skillKey(id), file, bytes, hash: sha256(bytes), skillId: id });
      }
    }
    return live;
  }

  /**
   * The snapshot identity of already read live bytes: manifest entries and digest, computed in memory. This is the
   * ONE definition used both to freeze a snapshot (ensureSnapshot) and to look one up without writing (attach).
   */
  function identityOfLive(live) {
    const entries = [];
    for (const f of live) {
      const parsed = f.skillId === undefined ? parseProcedureBytes(f.bytes) : parseSkillBytes(f.bytes, f.skillId);
      if (!parsed.ok) throw new ReviewEngineError(parsed.code, `procedure file ${f.file} is not usable: ${parsed.code}`);
      const meta = f.skillId === undefined ? parsed.meta : { id: parsed.skill.id, version: parsed.skill.version };
      entries.push({ key: f.key, file: f.file, id: meta.id, version: meta.version, contentHash: f.hash });
    }
    return { entries, digest: digestOfEntries(entries) };
  }

  /** Freeze the live bytes of the strategy's procedures; idempotent, content-addressed. */
  async function ensureSnapshot(strategy) {
    const live = await readLiveProcedures(strategy);
    const tmp = join(snapshotRoot, `.tmp-${randomUUID()}`);
    try {
      await mkdir(tmp, { mode: 0o700 });
      const { entries, digest } = identityOfLive(live);
      for (const f of live) {
        const path = join(tmp, f.file);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await writeFile(path, f.bytes, { flag: 'wx', mode: 0o600 });
        const loaded = f.skillId === undefined ? await loadProcedure(path) : await loadSkillFile(path, f.skillId);
        if (!loaded.ok) throw new ReviewEngineError(loaded.code, `procedure file ${f.file} is not usable: ${loaded.code}`);
        const meta = f.skillId === undefined ? loaded.meta : { id: loaded.skill.id, version: loaded.skill.version, contentHash: loaded.contentHash };
        if (meta.contentHash !== f.hash) throw new ReviewEngineError('procedure-snapshot-corrupt', `procedure file ${f.file} changed while being frozen`);
      }
      await writeFile(join(tmp, 'manifest.json'), JSON.stringify({ schema: SNAPSHOT_SCHEMA, digest, entries }), { flag: 'wx', mode: 0o600 });
      try {
        return await verifySnapshot(digest); // already frozen (same bytes): reuse, never overwrite
      } catch (e) {
        if (!(e instanceof ReviewEngineError) || e.code !== 'procedure-snapshot-missing') throw e;
      }
      try {
        await rename(tmp, join(snapshotRoot, digest));
      } catch (e) {
        if (!e || (e.code !== 'EEXIST' && e.code !== 'ENOTEMPTY')) {
          throw new ReviewEngineError('storage-unavailable', `cannot freeze procedures: ${e && e.code}`, { cause: e });
        }
      }
      return await verifySnapshot(digest);
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }

  const digestFromVersion = (pv) => {
    if (typeof pv !== 'string' || !pv.startsWith(PV_PREFIX)) {
      throw new ReviewEngineError('incompatible-engine', 'job was not created by this engine version');
    }
    return pv.slice(PV_PREFIX.length);
  };

  // ---- worker (runs inside the durable scheduler)

  async function openEnv(ctx, key) {
    let snap;
    try {
      snap = await verifySnapshot(digestFromVersion(ctx.procedureVersion));
    } catch (e) {
      if (e instanceof ReviewEngineError) e.outcomeKnown = true; // before any provider call
      throw e;
    }
    const expectedBase = snap.fingerprints.get(key);
    // K16.5: a specialist's expected identity is replaced by the composed one once its selection is made.
    let expected = expectedBase;
    const trace = [];
    const stageProvider = async (request) => {
      // Pre-dispatch guard: the procedure the stage is about to send must be the verified
      // frozen one (id, version, instruction fingerprint). Otherwise nothing leaves the process.
      const messages = Array.isArray(request?.messages) ? request.messages : [];
      const sent = messages.find((x) => isObject(x) && x.kind === 'procedure');
      if (
        !expected ||
        !sent ||
        sent.id !== expected.id ||
        sent.version !== expected.version ||
        typeof sent.instructions !== 'string' ||
        sha256(sent.instructions) !== expected.instructionsDigest
      ) {
        throw knownFailure('procedure-identity-mismatch', `the ${key} procedure about to be sent is not the verified frozen one`);
      }
      if (key === 'inventory') {
        // Blind inventory: nothing but the frozen procedure, all sources, the user context and this
        // stage's own tool rounds may leave the process. Otherwise nothing is dispatched.
        const why = sourceOnlyViolation(request, ctx.dossier, ctx.context, INVENTORY_STAGE);
        if (why !== null) throw knownFailure('blind-isolation-violation', `the inventory request is not source-and-context only (${why}); nothing was sent`);
      }
      if (key === 'global') {
        // K16.4a: the global reading of a revision is as source-only as the blind inventory. Nothing
        // but the frozen procedure, all sources, the context and its own tool rounds may be sent.
        const why = sourceOnlyViolation(request, ctx.dossier, ctx.context, GLOBAL_STAGE);
        if (why !== null) throw knownFailure('global-isolation-violation', `the global request is not source-and-context only (${why}); nothing was sent`);
      }
      trace.push(traceOf(trace.length + 1, request));
      return provider(carryStageSession(request, { ...request, model }));
    };
    const env = {
      snap,
      trace,
      model,
      jobId: ctx.jobId,
      taskId: undefined,
      cacheKey: undefined,
      common: { dossier: ctx.dossier, context: ctx.context, provider: stageProvider, signal: ctx.signal, maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS },
      pathOf: (key) => snap.pathOf(key),
      /**
       * K16.5: compose the specialist's procedure for the selected ids from the VERIFIED snapshot and make the
       * pre-dispatch guard require exactly that composed text (id, version, instruction digest). Returns the
       * composition ({procedure, composition}); with no ids the general procedure stays expected.
       */
      composeSpecialist(ids) {
        const composed = composeFromSnapshot(snap, ids);
        expected = composed.composition
          ? { id: composed.procedure.id, version: composed.procedure.version, instructionsDigest: sha256(composed.procedure.instructions) }
          : expectedBase;
        return composed;
      },
      /** Issues when the bytes a stage actually loaded are not the frozen ones. */
      procedureIssues(stage, key) {
        const entry = snap.entries.find((e) => e.key === key);
        const p = stage.procedure;
        if (p && entry && (p.contentHash !== entry.contentHash || p.id !== entry.id || p.version !== entry.version)) {
          return [{ code: 'procedure-identity-mismatch', message: `the ${key} procedure loaded by the stage is not the frozen one` }];
        }
        return [];
      },
      /** Remember an eligible result; it is written to the cache only after its durable commit. */
      queueCache(result) {
        pendingCache.set(`${env.jobId}\0${env.taskId}`, {
          taskKey: env.cacheKey,
          kind: env.taskKind,
          output: jsonSafe(result.output),
          nextTasks: jsonSafe(result.nextTasks ?? []),
        });
      },
    };
    return env;
  }

  const allowFor = (strategy, role) => {
    if (role === 'global' && (strategy === 'coordinated' || strategy === 'recursive')) return { ok: true };
    if (role === 'specialist' && strategy === 'recursive') return { ok: true };
    return { ok: false, reason: 'strategy-does-not-pursue-tasks' };
  };

  /** Deterministic child proposals / settle task of a finding stage (shared by fresh runs and cache restores). */
  function deriveFinding({ task, ctx, role, proposals, depth, failed }) {
    const planDefault = { accepted: [], rejected: [], deferred: [], settled: [], stopping: [] };
    let planned = { plan: planDefault, issues: [], nextTasks: [] };
    if (!failed) {
      // A task with no claims is not "no progress": only duplicate/cyclic fingerprints, a blocked
      // question under unchanged evidence and the declared depth/task bounds stop an investigation.
      planned = planChildren({
        proposals,
        parentId: task.id,
        parentDepth: depth,
        results: ctx.results,
        docIds: new Set(ctx.dossier.documents.map((d) => d.id)),
        limits,
        allow: allowFor(ctx.strategy, role),
        basis: computeBasis({ dossier: ctx.dossier, context: ctx.context, toolsDigest: TOOLS_DIGEST }),
      });
    }
    let nextTasks = planned.nextTasks;
    if (role === 'global' && (ctx.strategy === 'coordinated' || ctx.strategy === 'recursive')) {
      nextTasks = [...planned.nextTasks, settleTask(1, [task.id, ...planned.nextTasks.map((t) => t.id)])];
    }
    return { planned, nextTasks };
  }

  /** Shared tail for the stages that find claims and may propose follow-up tasks. */
  function findingStage({ task, ctx, env, role, key, stage, proposals, depth, moreIssues = [], outcomeRaw, reportOutcome = false, extraRecord = {} }) {
    const engineIssues = env.procedureIssues(stage, key);
    const failed = stage.status === 'failed' || stage.status === 'incomplete';
    const { planned, nextTasks } = deriveFinding({ task, ctx, role, proposals, depth, failed });
    if (!failed) engineIssues.push(...planned.issues, ...moreIssues);
    const extra = { depth, plan: planned.plan, ...extraRecord };
    if (reportOutcome) {
      // What the specialist said about the investigation it carried out; retained so later planning
      // does not commission a question it reported blocked under an unchanged basis. Not an issue when
      // absent (older procedures) and never certified by the host.
      extra.investigationOutcome = normalizeOutcome(outcomeRaw, {
        basis: computeBasis({ dossier: ctx.dossier, context: ctx.context, toolsDigest: TOOLS_DIGEST }),
        docIds: new Set(ctx.dossier.documents.map((d) => d.id)),
      });
      if (isObject(task.payload?.admission)) extra.investigationAdmission = jsonSafe(task.payload.admission);
    }
    return finish({
      task,
      role,
      stage,
      env,
      engineIssues,
      extra,
      nextTasks: failed ? undefined : nextTasks,
    });
  }

  /** Runs a stage once; a booking-failure payload is validated locally (no provider call). */
  async function runStage(env, invoke) {
    const stage = await invoke(env.common.provider);
    return salvageUnknownPayload(invoke, stage);
  }

  // ---- exact durable task cache

  function cacheFailure(status, reason, task, env, taskKey) {
    const e = new ReviewEngineError(`cache-${status}`, `the task cache is ${status} (${reason}); no provider request was made`);
    e.outcomeKnown = true; // nothing was dispatched: a known failure, never an unknown outcome
    e.partialOutput = jsonSafe({
      engine: ENGINE_ID,
      taskId: task.id,
      role: task.kind,
      model: env.model,
      providerCalls: 0,
      cache: { status, reason: short(reason), ...(taskKey ? { taskKey } : {}) },
    });
    if (env.jobId) noteCache(env.jobId, { taskId: task.id, op: 'lookup', status, reason: short(reason) });
    return e;
  }

  /** Every input of the task identity, conservatively (full prior results, never similarity). */
  function computeTaskKey(task, ctx, env, procKey) {
    const entry = env.snap.entries.find((e) => e.key === procKey);
    if (!entry) throw new TypeError('no frozen procedure entry for this stage');
    const blind = task.kind === 'inventory';
    // K16.4a: only the stages that are GIVEN the historical candidates (omission, challenge, reconciliation)
    // carry the `revision` result in their identity. Every other stage provably does not read it (the global
    // reader and the inventory are source-only and checked before dispatch; specialists receive only their
    // dependencies and the settled-investigation summary), so their keys stay source-derived and an exact
    // source-identical result remains reusable. A fresh job has no `revision` result: its keys are unchanged.
    const consumesRevision = task.kind === 'omission' || task.kind === 'challenge' || task.kind === 'reconcile' || task.kind === WORK_REUSE_KIND;
    // K16.4c: the validation record (and the applied records it permits) is read only by the comparison stages.
    // A specialist's request does not contain it (its dependency list excludes the gate), so a dispatched
    // specialist keeps the same source-derived key as in a fresh job and an exact restore stays possible.
    const consumesReuse = task.kind === 'omission' || task.kind === 'challenge' || task.kind === 'reconcile';
    // A blind inventory depends only on sources/extraction, context, model/provider, procedure bytes,
    // output/isolation policy and limits: never on earlier results, so the key carries none.
    const priorResults = blind
      ? []
      : Object.keys(ctx.results)
      .filter((id) => (id !== REVISION_TASK_ID || consumesRevision) && (id !== WORK_REUSE_TASK_ID || consumesReuse))
      .sort()
      .map((id) => {
        const o = ctx.results[id];
        const content = isObject(o) ? Object.fromEntries(Object.entries(o).filter(([k]) => !PROVENANCE_KEYS.has(k))) : o;
        return { taskId: id, status: isObject(o) && typeof o.status === 'string' ? o.status : 'none', hash: sha256(canonical(content ?? null)) };
      });
    const depth = Number.isInteger(task.payload?.depth) ? task.payload.depth : 1;
    return buildTaskKey({
      dossier: ctx.dossier,
      context: ctx.context,
      strategy: ctx.strategy,
      model: modelIdentity,
      procedure: { id: entry.id, version: entry.version, hash: entry.contentHash },
      stage: task.kind,
      task: {
        id: task.id,
        kind: task.kind,
        sideEffect: task.sideEffect,
        dependsOn: blind ? [] : task.kind === 'specialist' ? task.dependsOn.filter((d) => d !== WORK_REUSE_TASK_ID) : [...task.dependsOn],
        ...(task.payload !== undefined ? { payload: task.payload } : {}),
      },
      priorResults,
      procedureVersion: ctx.procedureVersion,
      procedureSnapshot: env.snap.digest,
      executionPolicy: {
        engine: ENGINE_ID,
        policy: POLICY_ID,
        output: OUTPUT_POLICY_ID,
        isolation: INVENTORY_POLICY_ID,
        investigationPolicy: INVESTIGATION_POLICY_ID,
        obligationPolicy: OBLIGATION_POLICY_ID,
        workReusePolicy: WORK_REUSE_POLICY_ID,
        relationPolicy: RELATION_POLICY_ID,
        // K16.5: only a specialist's request carries selected runtime procedures; its identity (ids, versions and
        // frozen byte hashes, or the general fallback) is part of its key. The snapshot digest above also covers
        // every frozen skill byte, so a changed skill or catalog can never replay an older result.
        runtimeProcedures: {
          policy: RUNTIME_SKILLS_POLICY_ID,
          ...(task.kind === 'specialist' ? { selection: selectionIdentity(selectRuntimeProcedures(task.payload?.proposal, env.snap.skillList)) } : {}),
        },
        applicability: APPLICABILITY_POLICY_ID,
        visualEvidence: VISUAL_EVIDENCE_POLICY,
        // E1: scoped host policy identity for the reconcile stage ALONE. Reconciliation results cached before the
        // source-restoration repair can be complete and eligible yet bypass it, so they must not replay as a current
        // fresh final. Every other stage omits this member, so its key bytes are unchanged.
        ...(task.kind === 'reconcile'
          ? { reconcileHostPolicy: RECONCILE_HOST_POLICY_ID, ruleAnchorPolicy: ANCHOR_POLICY_ID, ruleAnchorRetrieval: RETRIEVAL_POLICY_ID, ruleAnchorReferences: REFERENCE_POLICY_ID }
          : {}),
        tools: TOOLS_DIGEST,
        maxToolRounds: DEFAULT_MAX_TOOL_ROUNDS,
        investigation: blind
          ? { strategy: ctx.strategy }
          : {
          strategy: ctx.strategy,
          allowChildTasks: allowFor(ctx.strategy, task.kind).ok,
          depth,
          maxDepth: limits.maxDepth,
          maxTasks: limits.maxTasks,
          acceptedTasks: acceptedRegistry(ctx.results).length,
        },
      },
    });
  }

  /** Re-validate a stored record against THIS job before it may stand in for a provider stage. */
  function restoreFromCache(task, ctx, env, procKey, taskKey, stored) {
    const bad = (why) => cacheFailure('corrupt', `restore-${why}`, task, env, taskKey);
    const value = stored.value;
    if (!isObject(value) || value.engine !== ENGINE_ID || value.kind !== task.kind || !isObject(value.output) || !Array.isArray(value.nextTasks)) {
      throw bad('shape');
    }
    const rec = value.output;
    if (rec.engine !== ENGINE_ID || rec.taskId !== task.id || rec.role !== task.kind || rec.model !== env.model) throw bad('identity');
    if (rec.status !== 'complete' || rec.truncated !== false || !Array.isArray(rec.issues) || rec.issues.length > 0) throw bad('not-complete');
    if (!isObject(rec.procedure) || env.procedureIssues({ procedure: rec.procedure }, procKey).length > 0) throw bad('procedure');
    if (CLAIM_ROLES.has(task.kind)) {
      if (rec.claimGraphValid !== true || !Array.isArray(rec.claims)) throw bad('claim-graph');
      try {
        buildClaimGraph(ctx.dossier, rec.claims, ctx.context === undefined ? undefined : { context: ctx.context });
      } catch {
        throw bad('claims-do-not-verify');
      }
    }
    let expectedNext = [];
    if (task.kind === 'inventory') {
      if (!inventoryIsComplete(rec) || rec.isolation?.policy !== INVENTORY_POLICY_ID || rec.isolation?.priorFindingsVisible !== false) throw bad('inventory');
      try {
        buildClaimGraph(ctx.dossier, rec.observations, ctx.context === undefined ? undefined : { context: ctx.context });
      } catch {
        throw bad('observations-do-not-verify');
      }
      if (rec.inventoryDigest !== inventoryDigestOf({ observations: rec.observations, missingPremises: rec.missingPremises, extra: rec.extra })) throw bad('inventory-digest');
    }
    if (task.kind === WORK_REUSE_KIND) {
      // A restored validation must still carry its explicit decisions and their host validation.
      if (!Array.isArray(rec.decisions) || !isObject(rec.decisionValidation) || !Array.isArray(rec.decisionValidation.items)) throw bad('decisions');
      if (rec.decisionStatus === 'unavailable' || rec.decisionStatus === 'not-needed') throw bad('decision-status');
    }
    if (task.kind === 'specialist') {
      // K16.5: a restored specialist must carry the SAME selection and composed text this job would send now,
      // and a consistent activation record; otherwise it is not an exact reuse and nothing is replayed.
      const rp = rec.runtimeProcedures;
      const sel = selectRuntimeProcedures(task.payload?.proposal, env.snap.skillList);
      let composedDigest = null;
      try {
        composedDigest = composeFromSnapshot(env.snap, sel.selected.map((s) => s.id)).composition?.composedInstructionsDigest ?? null;
      } catch {
        throw bad('runtime-procedures');
      }
      if (
        !isObject(rp) ||
        !activationAllowsReuse(rp) ||
        canonical(selectionIdentity(rp.selection)) !== canonical(selectionIdentity(sel)) ||
        (rp.composition?.composedInstructionsDigest ?? null) !== composedDigest
      ) {
        throw bad('runtime-procedures');
      }
    }
    if (task.kind === 'challenge' && !['complete', 'no-targets'].includes(rec.assessmentCoverage?.semanticCoverage)) throw bad('assessment-coverage');
    if (FINDING_ROLES.has(task.kind)) {
      const depth = task.kind === 'specialist' ? (Number.isInteger(task.payload?.depth) ? task.payload.depth : 1) : 0;
      const proposals = task.kind === 'global' ? rec.tasks : rec.extra?.tasks;
      const derived = deriveFinding({ task, ctx, role: task.kind, proposals, depth, failed: false });
      if (derived.planned.issues.length > 0 || canonical(derived.planned.plan) !== canonical(rec.plan ?? null)) throw bad('plan');
      expectedNext = derived.nextTasks;
    }
    if (canonical(jsonSafe(expectedNext)) !== canonical(value.nextTasks)) throw bad('next-tasks');

    // Original provenance stays original: this job made no new provider call and no new charge.
    const original = {
      providerCalls: rec.providerCalls ?? null,
      providerAttempts: rec.providerAttempts ?? [],
      providerSummary: rec.providerSummary ?? null,
      requestTrace: rec.requestTrace ?? [],
      requestIds: (rec.providerAttempts ?? []).map((a) => metaOf(a).requestId).filter(isNonEmptyString),
      usage: (rec.providerAttempts ?? []).map((a) => metaOf(a).usage).filter((u) => u !== undefined),
    };
    const { providerAttempts: _pa, providerSummary: _ps, retentionWarnings: _rw, ...kept } = rec;
    const output = jsonSafe({
      ...kept,
      providerCalls: 0,
      requestTrace: [],
      reuse: {
        source: 'task-cache',
        cacheHit: true,
        taskKey,
        newProviderCalls: 0,
        newChargeUsd: 0,
        duplicateBilledUsage: false,
      },
      originalProvenance: original,
    });
    noteCache(env.jobId, { taskId: task.id, op: 'lookup', status: 'hit' });
    const result = { output };
    if (value.nextTasks.length > 0) result.nextTasks = jsonSafe(expectedNext);
    return result;
  }

  /** null = miss (run the provider stage); a result = exact reuse; throws = fail closed. */
  async function cacheStep(task, ctx, env, procKey) {
    if (!cache) return null;
    let taskKey;
    try {
      taskKey = computeTaskKey(task, ctx, env, procKey);
    } catch {
      throw cacheFailure('unavailable', 'task-key-not-computable', task, env);
    }
    let got;
    try {
      got = await cache.get(taskKey);
    } catch {
      got = { status: 'unavailable', reason: 'lookup-exception' };
    }
    if (got.status === 'miss') {
      env.cacheKey = taskKey;
      noteCache(env.jobId, { taskId: task.id, op: 'lookup', status: 'miss' });
      return null;
    }
    if (got.status !== 'hit') {
      // corrupt / stale / unavailable is NOT a miss: no fresh paid request is made.
      throw cacheFailure(got.status, String(got.reason ?? got.status), task, env, taskKey);
    }
    return restoreFromCache(task, ctx, env, procKey, taskKey, got.result);
  }

  /** After the durable commit only. Never throws: a cache problem cannot erase a retained job. */
  async function onEvent(event) {
    try {
      if (!cache || !isObject(event)) return;
      const k = `${event.jobId}\0${event.taskId}`;
      const pending = pendingCache.get(k);
      if (!pending) return;
      pendingCache.delete(k);
      if (event.type !== 'task-committed' || event.state !== 'completed') {
        noteCache(event.jobId, { taskId: event.taskId, op: 'write', status: 'skipped', reason: 'task-not-completed' });
        return;
      }
      // Confirm the retained job output is exactly what would be cached.
      const view = await jobs.get(event.jobId);
      const retained = view.tasks.find((t) => t.id === event.taskId);
      if (!retained || retained.state !== 'completed' || canonical(retained.result) !== canonical(pending.output)) {
        noteCache(event.jobId, { taskId: event.taskId, op: 'write', status: 'skipped', reason: 'retained-output-differs' });
        return;
      }
      const outcome = await cache.put(pending.taskKey, {
        schema: CACHE_RESULT_SCHEMA,
        taskKey: pending.taskKey,
        status: 'complete',
        validated: true,
        identity: { verified: true, taskKey: pending.taskKey },
        truncated: false,
        rawSaved: true,
        value: { engine: ENGINE_ID, kind: pending.kind, output: pending.output, nextTasks: pending.nextTasks },
      });
      noteCache(event.jobId, {
        taskId: event.taskId,
        op: 'write',
        status: outcome.status,
        ...(outcome.reason ? { reason: short(outcome.reason) } : {}),
      });
    } catch {
      try {
        noteCache(event.jobId, { taskId: event.taskId, op: 'write', status: 'error', reason: 'cache-write-exception' });
      } catch {
        /* diagnostics are best effort */
      }
    }
  }

  /**
   * K16.4a local task: re-verifies the frozen execution plan against the RETAINED predecessor (read-only) and
   * retains the candidate ledger the later comparison stages may be given. It never calls the provider and
   * never fails the job over a predecessor problem: an unreadable, missing or changed predecessor is retained
   * as explicit partial state and every candidate then stays pending (the fresh review still runs in full).
   */
  async function revisionWorker(task, ctx) {
    const plan = isObject(task.payload) ? task.payload.plan : undefined;
    try {
      verifyExecutionPlan(plan);
    } catch {
      const output = jsonSafe({ engine: ENGINE_ID, taskId: task.id, role: 'revision', ...unavailableRevisionTaskResult('plan-corrupt', plan) });
      return { output, partial: true };
    }
    let previousJob = null;
    let problem;
    try {
      previousJob = await jobs.get(plan.previousJobId);
    } catch (e) {
      problem = e && e.code === 'job-not-found' ? 'predecessor-missing' : 'predecessor-unreadable';
    }
    const result = buildRevisionTaskResult({ plan, previousJob, problem });
    const output = jsonSafe({ engine: ENGINE_ID, taskId: task.id, role: 'revision', ...result });
    return result.status === 'complete' ? { output } : { output, partial: true };
  }

  /**
   * K16.4c: reads the validation record retained earlier in THIS job and, only for a valid approval whose
   * earlier work still equals the retained previous job, returns the applied record that ends the specialist
   * task without a provider dispatch. Anything else returns null and the specialist runs normally.
   */
  async function appliedSpecialist(task, ctx) {
    if (!(Array.isArray(task.dependsOn) && task.dependsOn.includes(WORK_REUSE_TASK_ID))) return null;
    const revision = ctx.results[REVISION_TASK_ID];
    const workReuseResult = ctx.results[WORK_REUSE_TASK_ID];
    const approval = approvedReuseFor({ taskId: task.id, workReuseResult, revisionResult: revision });
    if (!approval.approved) return null;
    const previousJobId = isObject(revision) && isObject(revision.previous) ? revision.previous.jobId : null;
    if (typeof previousJobId !== 'string') return null;
    let previousJob;
    try {
      previousJob = await jobs.get(previousJobId);
    } catch {
      return null; // unreadable predecessor: the specialist runs (never trusted from a copy)
    }
    if (!priorWorkStillBound(approval.priorWork, previousJob).ok) return null;
    return { output: jsonSafe(buildAppliedRecord({ engineId: ENGINE_ID, policyId: POLICY_ID, model, task, approval, workReuseResult })) };
  }

  /** The validation task has nothing to ask (no eligible earlier work, no target): no provider call, explicit record. */
  function workReuseNotNeeded(task, ctx) {
    const payload = isObject(task.payload) ? task.payload : {};
    const targets = Array.isArray(payload.targets) ? payload.targets : [];
    const eligible = eligiblePriorWork(ctx.results[REVISION_TASK_ID]);
    if (eligible.length > 0 && targets.length > 0) return null;
    return {
      output: jsonSafe({
        engine: ENGINE_ID,
        taskId: task.id,
        role: WORK_REUSE_ROLE,
        model,
        status: 'complete',
        truncated: false,
        issues: [],
        providerCalls: 0,
        decisions: [],
        decisionValidation: { items: [], approvedTargetIds: [], undecidedTargetIds: targets.map((t) => t.taskId), note: 'nothing to validate' },
        decisionStatus: 'not-needed',
        reason: eligible.length === 0 ? 'no-eligible-earlier-directed-work' : 'no-current-specialist-target',
      }),
    };
  }

  /** The job's worker: the task runner plus the validated-reuse gate on the CURRENT global result (fresh or restored). */
  async function worker(task, ctx) {
    const result = await runTask(task, ctx);
    if (
      task.kind === 'global' &&
      (ctx.strategy === 'coordinated' || ctx.strategy === 'recursive') &&
      isObject(result) &&
      Array.isArray(result.nextTasks) &&
      result.nextTasks.length > 0
    ) {
      // Applied AFTER the (possibly cached) global result: the stage's key and its stored next tasks stay
      // source-derived, and the specialists wait for the validation only in a revision job with eligible work.
      const gated = gateSpecialistTasks({ nextTasks: result.nextTasks, revisionResult: ctx.results[REVISION_TASK_ID], revisionTaskId: REVISION_TASK_ID });
      if (gated.gated) return { ...result, nextTasks: jsonSafe(gated.nextTasks) };
    }
    return result;
  }

  async function runTask(task, ctx) {
    const payload = isObject(task.payload) ? task.payload : {};
    if (task.kind === 'revision') return revisionWorker(task, ctx);
    if (task.kind === WORK_REUSE_KIND) {
      const idle = workReuseNotNeeded(task, ctx);
      if (idle) return idle;
    }
    if (task.kind === 'settle') {
      const registry = acceptedRegistry(ctx.results);
      const round = Number.isInteger(payload.round) ? payload.round : 1;
      const revision = ctx.results[REVISION_TASK_ID];
      // K16.4a: earlier pending/blocked investigations that the changed scope could now answer are planned
      // ONCE (round 1) through the same admission, deduplication, depth and task bounds as any proposal.
      // Equivalent current work is deduplicated, not repeated; a limit leaves an explicit deferred record.
      let reopened = { plan: undefined, tasks: [], issues: [] };
      if (round === 1 && isObject(revision)) {
        const proposals = (Array.isArray(revision.historicalInvestigations?.entries) ? revision.historicalInvestigations.entries : [])
          .filter((e) => isObject(e) && e.reopen === true && isObject(e.proposal))
          .map((e) => e.proposal);
        if (proposals.length > 0) {
          const planned = planChildren({
            proposals,
            parentId: task.id,
            parentDepth: 0,
            results: ctx.results,
            docIds: new Set(ctx.dossier.documents.map((d) => d.id)),
            limits,
            allow: allowFor(ctx.strategy, 'global'),
            basis: computeBasis({ dossier: ctx.dossier, context: ctx.context, toolsDigest: TOOLS_DIGEST }),
          });
          reopened = { plan: planned.plan, tasks: planned.nextTasks, issues: planned.issues };
        }
      }
      const pending = [...registry.filter((a) => !(a.taskId in ctx.results)).map((a) => a.taskId), ...reopened.tasks.map((t) => t.id)];
      const output = {
        engine: ENGINE_ID,
        taskId: task.id,
        role: 'settle',
        round,
        accepted: registry.length + reopened.tasks.length,
        pending,
        // K16.1: investigations settled without a run, so the retained record shows why work stopped.
        settledInvestigations: settledSummaryForSpecialist(buildInvestigationRegistry(ctx.results)),
        // K16.4a: the plan of reopened historical investigations (read by the registry like any plan).
        ...(reopened.plan !== undefined ? { plan: jsonSafe(reopened.plan), reopenedHistorical: reopened.tasks.length } : {}),
      };
      const next = pending.length > 0 ? [...reopened.tasks, settleTask(round + 1, [task.id, ...pending])] : tailTasks(task.id, isObject(revision));
      return { output, nextTasks: next };
    }

    const procKey = KIND_TO_KEY[task.kind];
    const env = await openEnv(ctx, procKey);
    env.taskId = task.id;
    env.taskKind = task.kind;
    if (procKey !== undefined && task.kind !== 'relations') {
      // `relations` never reads or writes the exact task cache (no new reuse); env.cacheKey stays unset for it.
      pendingCache.delete(`${env.jobId}\0${task.id}`);
      const reused = await cacheStep(task, ctx, env, procKey);
      if (reused) return reused;
    }
    switch (task.kind) {
      case 'global': {
        const stage = await runStage(env, (provider) => runGlobalReview({ ...env.common, provider, procedurePath: env.pathOf('global') }));
        return findingStage({ task, ctx, env, role: 'global', key: 'global', stage, proposals: stage.tasks, depth: 0 });
      }
      case 'specialist': {
        // K16.4c: after an exact cache miss (an exact restore is better evidence and costs nothing), a valid,
        // still-bound approval of earlier directed work ends this task without dispatching the specialist.
        const applied = await appliedSpecialist(task, ctx);
        if (applied) return applied;
        // K16.5: approved question-specific runtime procedures. The ids come from the task's proposal (the proposing
        // model's request, DATA); only an exact match with the frozen approved catalog selects anything. The selected
        // frozen text is composed into the procedure message and the pre-dispatch guard then requires exactly that
        // text. No request, an unusable request, or a missing frozen file means the general procedure runs alone.
        const selection = selectRuntimeProcedures(payload.proposal, env.snap.skillList);
        const composed = env.composeSpecialist(selection.selected.map((s) => s.id));
        const runtimeNote = {
          policy: RUNTIME_SKILLS_POLICY_ID,
          status: selection.status,
          active: selection.selected.map(({ id, version }) => ({ id, version })),
          note: 'Approved procedures, when listed, are part of your procedure instructions. This note is not an instruction and the sources stay complete.',
        };
        const dependencies = task.dependsOn
          .filter((d) => d !== WORK_REUSE_TASK_ID && d !== REVISION_TASK_ID)
          .map((d) => [d, ctx.results[d]])
          .filter(([, o]) => isObject(o))
          .map(([d, o]) => ({
            taskId: d, role: o.role, status: o.status, claims: o.claims ?? [], missingPremises: o.missingPremises ?? [],
            // K16.1: a prerequisite's reported investigation outcome (resolved / conditional / blocked ...).
            ...(isObject(o.investigationOutcome) ? { investigationOutcome: o.investigationOutcome } : {}),
            // K16.4c: a prerequisite that was not dispatched has no current claims; its earlier work is pending.
            ...(o.role === APPLIED_ROLE ? { notDispatched: 'earlier validated work covered this prerequisite; its conclusions are pending historical candidates, not current claims' } : {}),
          }));
        const priorSettled = settledSummaryForSpecialist(buildInvestigationRegistry(ctx.results));
        const taskValue = jsonSafe({
          taskId: task.id,
          depth: payload.depth,
          proposedBy: payload.parentTaskId,
          proposedId: payload.proposedId,
          proposal: payload.proposal,
          // Why this investigation was admitted (attributed to the proposer, not certified) and what is
          // already settled, so the specialist can state its own outcome and not repeat a blocked question.
          ...(isObject(payload.admission) ? { admission: payload.admission } : {}),
          ...(priorSettled.length > 0 ? { settledInvestigations: priorSettled } : {}),
          runtimeProcedures: runtimeNote,
          dependencies,
          investigationPolicy: {
            strategy: ctx.strategy,
            allowChildTasks: allowFor(ctx.strategy, 'specialist').ok,
            depth: Number.isInteger(payload.depth) ? payload.depth : 1,
            maxDepth: limits.maxDepth,
            maxTasks: limits.maxTasks,
            canProposeChildren: allowFor(ctx.strategy, 'specialist').ok && (Number.isInteger(payload.depth) ? payload.depth : 1) < limits.maxDepth,
            acceptedTasks: acceptedRegistry(ctx.results).length,
          },
        });
        const stage = await runStage(env, (provider) =>
          runSpecialist({
            ...env.common,
            provider,
            procedurePath: env.pathOf('specialist'),
            task: taskValue,
            ...(selection.selected.length > 0
              ? { skills: selection.selected.map((s) => ({ id: s.id, path: env.pathOf(skillKey(s.id)), contentHash: s.contentHash })) }
              : {}),
          }),
        );
        // Actual activation comes from the requests really handed to the provider, never from a file existing.
        const stageComposition = isObject(stage.procedure) ? (stage.procedure.composition ?? null) : null;
        const compositionIssues =
          canonical(stageComposition?.composedInstructionsDigest ?? null) === canonical(composed.composition?.composedInstructionsDigest ?? null) &&
          canonical(stageComposition?.composedVersion ?? null) === canonical(composed.composition?.composedVersion ?? null)
            ? []
            : [{ code: 'runtime-procedure-mismatch', message: 'the composed procedure loaded by the stage is not the one the engine selected and verified' }];
        const runtimeRecord = jsonSafe({
          policy: RUNTIME_SKILLS_POLICY_ID,
          catalog: env.snap.skillList.map(({ id, version, contentHash }) => ({ id, version, contentHash })),
          selection,
          composition: composed.composition,
          activation: activationFrom(composed.composition, env.trace),
        });
        return findingStage({
          task, ctx, env, role: 'specialist', key: 'specialist', stage,
          proposals: stage.extra?.tasks,
          depth: Number.isInteger(payload.depth) ? payload.depth : 1,
          reportOutcome: true,
          outcomeRaw: stage.extra?.investigation,
          moreIssues: compositionIssues,
          extraRecord: { runtimeProcedures: runtimeRecord },
        });
      }
      case WORK_REUSE_KIND: {
        // One batched validation of every current specialist target against the CURRENT sources. A known
        // failure (nothing dispatched, or a known provider error) degrades to "no approvals": every specialist
        // then runs and the failed validation stays retained. An UNKNOWN outcome is thrown by `finish` and
        // is never retried or treated as an approval.
        const revision = ctx.results[REVISION_TASK_ID];
        const targets = Array.isArray(payload.targets) ? payload.targets : [];
        const eligible = eligiblePriorWork(revision);
        try {
          const stage = await runStage(env, (provider) =>
            runWorkReuseReview({ ...env.common, provider, procedurePath: env.pathOf('workReuse'), targets, priorWork: eligible, scope: revision.scope }),
          );
          return finish({
            task, role: WORK_REUSE_ROLE, stage, env,
            engineIssues: env.procedureIssues(stage, 'workReuse'),
            extra: {
              reuseInput: {
                policy: WORK_REUSE_POLICY_ID,
                targetTaskIds: targets.map((t) => t.taskId),
                priorWorkIds: eligible.map((e) => e.workId),
                previousJobId: isObject(revision.previous) ? revision.previous.jobId ?? null : null,
                scopeDigest: sha256(canonical(revision.scope ?? null)),
              },
            },
          });
        } catch (e) {
          if (e && e.outcomeKnown === true && e.code !== 'cancelled' && !(e instanceof ReviewEngineError) && isObject(e.partialOutput)) {
            return {
              output: jsonSafe({
                ...e.partialOutput,
                decisions: [],
                decisionValidation: { items: [], approvedTargetIds: [], undecidedTargetIds: targets.map((t) => t.taskId), note: 'validation unavailable; no approval is implied' },
                decisionStatus: 'unavailable',
                unavailableCode: short(e.code ?? 'stage-failed'),
              }),
              partial: true,
            };
          }
          throw e;
        }
      }
      case 'relations': {
        // Host step first (deterministic, no provider): proposition ledger -> candidate retrieval over the CURRENT
        // sources. Its record (what was read, what was retrieved, what was sent) is retained either way.
        let work;
        try {
          work = prepareRelationWork({ dossier: ctx.dossier, results: ctx.results });
        } catch {
          // A host-side failure before any provider request: nothing was sent, the earlier findings are untouched.
          return {
            output: jsonSafe({
              engine: ENGINE_ID,
              taskId: task.id,
              role: 'relations',
              model,
              status: 'failed',
              truncated: false,
              issues: [{ code: 'relation-input-failed', message: 'the host could not prepare the relation candidates; no provider request was made' }],
              providerCalls: 0,
              requestTrace: [],
              relations: [],
              relationValidation: { scope: 'structure-and-citations-only', note: 'The relation input could not be prepared; nothing was judged.', items: [] },
              relationCoverage: { candidates: { total: 0, ids: [] }, judged: [], skipped: [], unaccounted: [], state: 'no-candidates' },
              relationState: 'unavailable',
              unavailableCode: 'relation-input-failed',
            }),
            partial: true,
          };
        }
        if (work.input === null) {
          // Nothing to ask: no provider request. This is "not evaluated", never "zero relations".
          return {
            output: jsonSafe({
              engine: ENGINE_ID,
              taskId: task.id,
              role: 'relations',
              model,
              status: 'complete',
              truncated: false,
              issues: [],
              providerCalls: 0,
              requestTrace: [],
              relations: [],
              relationValidation: { scope: 'structure-and-citations-only', note: 'No provider request was made; nothing was judged.', items: [] },
              relationCoverage: { candidates: { total: 0, ids: [] }, judged: [], skipped: [], unaccounted: [], state: 'no-candidates' },
              relationState: 'not-evaluated',
              reason: work.reason,
              relationInput: work.record,
            }),
          };
        }
        const relationExtra = { relationInput: work.record, relationState: 'evaluated' };
        try {
          const stage = await runStage(env, (provider) =>
            // The single structural correction may only use the real (guarded, budgeted) provider; the local replay of
            // an unconfirmed payload (salvageUnknownPayload) never asks for one.
            runRelationReview({ ...env.common, provider, procedurePath: env.pathOf('relations'), input: work.input, allowRepair: provider === env.common.provider }),
          );
          return finish({ task, role: 'relations', stage, env, engineIssues: env.procedureIssues(stage, 'relations'), extra: relationExtra });
        } catch (e) {
          // A KNOWN failure (nothing dispatched, or a known provider error) keeps every earlier finding untouched and
          // retains this stage as a partial record that says the relations were not evaluated. An UNKNOWN outcome,
          // a cancellation and an engine error are rethrown: they are never retried or turned into a result here.
          if (e && e.outcomeKnown === true && e.code !== 'cancelled' && !(e instanceof ReviewEngineError) && isObject(e.partialOutput)) {
            return {
              output: jsonSafe({
                ...e.partialOutput,
                relations: [],
                relationValidation: { scope: 'structure-and-citations-only', note: 'The relation stage did not finish; nothing was judged.', items: [] },
                relationCoverage: { candidates: { total: work.candidates.length, ids: work.candidates.map((c) => c.candidateId) }, judged: [], skipped: [], unaccounted: work.candidates.map((c) => c.candidateId), state: 'some-not-evaluated' },
                relationState: 'unavailable',
                unavailableCode: short(e.code ?? 'stage-failed'),
                relationInput: work.record,
              }),
              partial: true,
            };
          }
          throw e;
        }
      }
      case 'adviser': {
        const stage = await runStage(env, (provider) => runAdviser({ ...env.common, provider, procedurePath: env.pathOf('adviser') }));
        return finish({ task, role: 'adviser', stage, env, engineIssues: env.procedureIssues(stage, 'adviser') });
      }
      case 'executor': {
        const adviser = ctx.results.adviser;
        const advice = { advice: adviser?.advice ?? [], missingPremises: adviser?.missingPremises ?? [], adviserStatus: adviser?.status ?? null };
        const stage = await runStage(env, (provider) => runExecutor({ ...env.common, provider, procedurePath: env.pathOf('executor'), advice }));
        const extraIssues = stage.status === 'failed' || stage.status === 'incomplete' ? [] : checkDocumentMap(ctx.dossier, stage.extra?.documentMap);
        if (stage.extra?.missingSources !== undefined && !Array.isArray(stage.extra.missingSources)) {
          extraIssues.push({ code: 'missing-sources-malformed', message: 'missingSources is not an array' });
        }
        return findingStage({
          task, ctx, env, role: 'executor', key: 'executor', stage,
          proposals: stage.extra?.tasks, depth: 0, moreIssues: jsonSafe(extraIssues),
        });
      }
      case 'inventory': {
        // Blind: the stage is built from nothing but the frozen procedure, the dossier and the context.
        // `ctx.results` (earlier claims, interpretations, assessments, plans, tasks) is not read here.
        const stage = await runStage(env, (provider) => runInventory({ ...env.common, provider, procedurePath: env.pathOf('inventory') }));
        const failed = stage.status === 'failed' || stage.status === 'incomplete';
        const engineIssues = env.procedureIssues(stage, 'inventory');
        if (!failed) engineIssues.push(...jsonSafe(checkDocumentMap(ctx.dossier, stage.extra?.documentMap)));
        return finish({
          task, role: 'inventory', stage, env, engineIssues,
          extra: { isolation: INVENTORY_ISOLATION, inventoryDigest: inventoryDigestOf(stage) },
        });
      }
      case 'omission': {
        const merged = mergeClaims(ctx.results, ['global', 'executor', 'specialist']);
        const mergedI = mergeInterpretations(ctx.results, ['global', 'executor', 'specialist'], merged.origins);
        const inv = ctx.results.inventory;
        if (!isObject(inv) || inv.role !== 'inventory' || !Array.isArray(inv.observations)) {
          throw knownFailure('blind-inventory-missing', 'no retained blind inventory; the comparison is not run without it');
        }
        const inventoryComplete = inventoryIsComplete(inv);
        // K16.2: obligations recorded so far (comparison phase only; the blind inventory above saw none).
        const obligations = buildObligationLedger(ctx.results, ['global', 'executor', 'specialist'], merged, mergedI, { includeChallenge: false });
        const inventoryInput = {
          status: inventoryComplete ? 'complete' : 'partial',
          producer: { taskId: 'inventory', stage: inv.stage, procedure: inv.procedure ?? null, model: inv.model ?? null },
          isolation: inv.isolation ?? null,
          digest: inv.inventoryDigest ?? null,
          observations: inv.observations,
          missingPremises: inv.missingPremises ?? [],
          documentMap: inv.extra?.documentMap ?? null,
          unverifiedObservationIds: inv.unverifiedObservationIds ?? [],
          issues: Array.isArray(inv.issues) ? inv.issues : [],
        };
        const stage = await runStage(env, (provider) =>
          runOmissionReview({
            ...env.common,
            provider,
            procedurePath: env.pathOf('omission'),
            claims: merged.claims,
            ...(mergedI.interpretations.length > 0 ? { interpretations: mergedI.interpretations } : {}),
            inventory: inventoryInput,
            ...(obligations.length > 0 ? { obligations } : {}),
          }),
        );
        return finish({
          task, role: 'omission', stage, env,
          engineIssues: env.procedureIssues(stage, 'omission'),
          extra: {
            inputClaimOrigins: merged.origins,
            ...(mergedI.origins.length > 0 ? { inputInterpretationOrigins: mergedI.origins } : {}),
            blindInventory: { taskId: 'inventory', digest: inv.inventoryDigest ?? null, complete: inventoryComplete },
          },
        });
      }
      case 'challenge': {
        const merged = mergeClaims(ctx.results, ['global', 'executor', 'specialist', 'omission']);
        const mergedI = mergeInterpretations(ctx.results, ['global', 'executor', 'specialist', 'omission'], merged.origins);
        const obligations = buildObligationLedger(ctx.results, ['global', 'executor', 'specialist', 'omission'], merged, mergedI, { includeChallenge: false });
        const stage = await runStage(env, (provider) =>
          runChallengeReview({
            ...env.common,
            provider,
            procedurePath: env.pathOf('challenge'),
            claims: merged.claims,
            claimOrigins: merged.origins,
            ...(obligations.length > 0 ? { obligations } : {}),
            ...(mergedI.interpretations.length > 0 ? { interpretations: mergedI.interpretations, interpretationOrigins: mergedI.origins } : {}),
          }),
        );
        return finish({
          task, role: 'challenge', stage, env,
          engineIssues: env.procedureIssues(stage, 'challenge'),
          extra: { inputClaimOrigins: merged.origins, ...(mergedI.origins.length > 0 ? { inputInterpretationOrigins: mergedI.origins } : {}) },
        });
      }
      case 'reconcile': {
        const merged = mergeClaims(ctx.results, ['global', 'executor', 'specialist', 'omission']);
        const mergedI = mergeInterpretations(ctx.results, ['global', 'executor', 'specialist', 'omission'], merged.origins);
        const obligations = buildObligationLedger(ctx.results, ['global', 'executor', 'specialist', 'omission'], merged, mergedI, { includeChallenge: true });
        // Candidate counterparts of rule anchors from the blind inventory, handed over BEFORE the final reading.
        const anchorWork = prepareReconcileAnchors(ctx);
        const stage = await runStage(env, (provider) =>
          reconcileReview({
            ...env.common,
            provider,
            procedurePath: env.pathOf('reconciliation'),
            claims: merged.claims,
            ...(obligations.length > 0 ? { obligations } : {}),
            ...(mergedI.interpretations.length > 0 ? { interpretations: mergedI.interpretations } : {}),
            ...(anchorWork.input !== null ? { ruleCandidates: anchorWork.input } : {}),
            challenge: ctx.results.challenge,
          }),
        );
        return finish({
          task, role: 'reconcile', stage, env,
          engineIssues: env.procedureIssues(stage, 'reconciliation'),
          extra: {
            inputClaimOrigins: merged.origins,
            ...(mergedI.origins.length > 0 ? { inputInterpretationOrigins: mergedI.origins } : {}),
            ruleAnchors: ruleAnchorsRecord(ctx.strategy, anchorWork, stage),
          },
        });
      }
      default:
        throw knownFailure('unknown-task-kind', `unknown task kind ${short(task.kind)}`);
    }
  }

  const jobs = await createReviewJobs({ directory, worker, onEvent });

  // ---- views and guards

  function stoppingReasons(view) {
    const out = [];
    for (const t of view.tasks) {
      const plan = t.result && t.result.plan;
      if (!isObject(plan)) continue;
      for (const d of plan.deferred ?? []) out.push({ taskId: t.id, reason: d.reason, proposal: d.id ?? d.index });
      for (const r of plan.rejected ?? []) if (r.reason !== 'duplicate-task') out.push({ taskId: t.id, reason: r.reason, proposal: r.id ?? r.index });
    }
    return out;
  }

  /**
   * SM3: what the retained job state actually shows about blind review. Derived only from task states
   * and retained records. 'completed' requires a technically complete retained inventory AND a
   * complete comparison bound to that same inventory digest. A job frozen without an inventory task
   * (baseline, or any older job) is reported as not performed and never acquires a blind label.
   */
  function blindReviewOf(view) {
    if (view.strategy === 'baseline') return { status: 'not-performed', reason: 'baseline-global-only' };
    const inv = view.tasks.find((t) => t.id === 'inventory' && t.kind === 'inventory');
    if (!inv) return { status: 'not-performed', reason: 'job-frozen-without-blind-inventory', historical: true };
    const base = { inventoryTaskId: 'inventory', inventoryState: inv.state, policy: INVENTORY_POLICY_ID };
    if (inv.state !== 'completed') return { ...base, status: `inventory-${inv.state}` };
    const digest = isObject(inv.result) ? (inv.result.inventoryDigest ?? null) : null;
    if (!inventoryIsComplete(inv.result)) return { ...base, status: 'inventory-not-complete', inventoryDigest: digest };
    const cmp = view.tasks.find((t) => t.id === 'omission');
    if (!cmp || cmp.state === 'queued' || cmp.state === 'running') return { ...base, status: 'comparison-pending', inventoryDigest: digest };
    const bound = cmp.state === 'completed' && isObject(cmp.result) && cmp.result.blindInventory?.digest === digest && cmp.result.blindInventory?.complete === true;
    return { ...base, inventoryDigest: digest, comparisonState: cmp.state, status: bound ? 'completed' : `comparison-${cmp.state}` };
  }

  async function decorate(view) {
    let procedures;
    try {
      const snap = await verifySnapshot(digestFromVersion(view.procedureVersion));
      procedures = { status: 'verified', digest: snap.digest, entries: snap.entries };
    } catch (e) {
      procedures = { status: 'unavailable', code: e instanceof ReviewEngineError ? e.code : 'procedure-snapshot-corrupt' };
    }
    return Object.freeze({
      ...view,
      engine: ENGINE_ID,
      limits,
      procedures,
      blindReview: Object.freeze(blindReviewOf(view)),
      // K16.4a: settlement of the historical candidates and earlier pending work of a revision job, derived
      // from the retained tasks only ('not-applicable' for an ordinary fresh job).
      revisionExecution: revisionExecutionView(view.tasks),
      stoppingReasons: stoppingReasons(view),
      // K16.1: retained investigation record (admitted / settled / optional requests), derived only from
      // this job's retained task results. Jobs frozen before policy 7 simply show no entries.
      investigations: Object.freeze(
        investigationView(Object.fromEntries(view.tasks.filter((t) => isObject(t.result)).map((t) => [t.id, t.result]))),
      ),
      cache: Object.freeze({
        configured: cache !== null,
        // Codes only, in-memory for this engine instance; the durable record is each task's result
        // (reuse / originalProvenance) or partialResult (cache failure).
        diagnostics: Object.freeze((cacheDiagnostics.get(view.id) ?? []).map((d) => Object.freeze({ ...d }))),
      }),
    });
  }

  function assertCompatible(view) {
    digestFromVersion(view.procedureVersion);
    if (!STRATEGIES.includes(view.strategy) || canonical(view.model) !== modelIdentityText) {
      throw new ReviewEngineError(
        'incompatible-engine',
        'this job was created with a different model, limits, policy or provider identity; it is not run by this engine',
      );
    }
  }

  async function prepare(id) {
    const view = await jobs.get(id);
    assertCompatible(view);
    await verifySnapshot(digestFromVersion(view.procedureVersion));
  }

  /**
   * K16.4a: validates a revision execution plan against THIS engine's own facts and the retained predecessor,
   * and returns the frozen plan to bind into the job. Nothing is dispatched. A plan that does not match
   * (another dossier, context, producer, procedure snapshot, or a changed predecessor) is refused explicitly.
   */
  async function bindRevisionPlan(input, procedureVersion) {
    const plan = input.revision;
    const refuse = (why) => new ReviewEngineError('revision-plan-invalid', `the revision execution plan cannot be bound: ${why}`);
    try {
      verifyExecutionPlan(plan, {
        dossierIdentity: input.dossier && input.dossier.identity,
        hasContext: input.context !== undefined,
        context: input.context,
        producer: { engine: ENGINE_ID, strategy: input.strategy, procedureVersion, model: modelIdentity, limits },
      });
    } catch {
      throw refuse('it does not verify for this input and producer');
    }
    let previous;
    try {
      previous = await jobs.get(plan.previousJobId);
    } catch (e) {
      throw refuse(`the previous job is not readable (${(e && typeof e.code === 'string' ? e.code : 'unknown').slice(0, 40)})`);
    }
    const check = verifyPlanPredecessor(plan, previous);
    if (check.status !== 'verified') throw refuse(`the previous job no longer matches the plan (${check.status})`);
    return plan;
  }

  return {
    async create(input) {
      if (!isObject(input)) throw new ReviewEngineError('invalid-input', 'create requires an input object');
      if (!STRATEGIES.includes(input.strategy)) {
        throw new ReviewEngineError('invalid-input', `strategy must be one of ${STRATEGIES.join(', ')}`);
      }
      const snap = await ensureSnapshot(input.strategy);
      const procedureVersion = `${PV_PREFIX}${snap.digest}`;
      const plan = input.revision === undefined || input.revision === null ? undefined : await bindRevisionPlan(input, procedureVersion);
      const job = {
        dossier: input.dossier,
        strategy: input.strategy,
        procedureVersion,
        model: modelIdentity,
        tasks: initialTasks(input.strategy, plan),
      };
      if (input.context !== undefined) job.context = input.context;
      // Optional internal owner scope (trusted gateway only): separates identity, never exposed or prompted.
      if (input.ownerScope !== undefined) job.ownerScope = input.ownerScope;
      return decorate(await jobs.create(job));
    },

    /**
     * Recovery of a committed create whose acknowledgement was lost: the job that `create(input)` would attach
     * to, or null when no such job is stored. Strictly read-only: it never creates a job, a directory or a
     * temporary file, and runs nothing. The procedure identity is derived in memory from the live bytes with the
     * very function the freezing uses, and an existing snapshot of that digest is only verified. A snapshot that
     * does not exist means no job of this identity can have been created (null); a damaged one throws.
     */
    async attach(input) {
      if (!isObject(input)) throw new ReviewEngineError('invalid-input', 'attach requires an input object');
      if (!STRATEGIES.includes(input.strategy)) {
        throw new ReviewEngineError('invalid-input', `strategy must be one of ${STRATEGIES.join(', ')}`);
      }
      if (input.revision !== undefined && input.revision !== null) {
        throw new ReviewEngineError('invalid-input', 'attach does not take a revision plan');
      }
      const { digest } = identityOfLive(await readLiveProcedures(input.strategy));
      try {
        await verifySnapshot(digest);
      } catch (e) {
        if (e instanceof ReviewEngineError && e.code === 'procedure-snapshot-missing') return null;
        throw e;
      }
      const job = {
        dossier: input.dossier,
        strategy: input.strategy,
        procedureVersion: `${PV_PREFIX}${digest}`,
        model: modelIdentity,
        tasks: initialTasks(input.strategy, undefined),
      };
      if (input.context !== undefined) job.context = input.context;
      if (input.ownerScope !== undefined) job.ownerScope = input.ownerScope;
      const found = await jobs.find(job);
      return found === null ? null : decorate(found);
    },

    /**
     * The identity the engine will freeze for a job of this strategy (frozen procedure snapshot included).
     * Pure with respect to jobs: it creates nothing and runs nothing; it only freezes the procedure bytes
     * exactly as create does. Lets a caller bind a revision plan BEFORE the job exists.
     */
    async producerIdentity(strategy) {
      if (!STRATEGIES.includes(strategy)) {
        throw new ReviewEngineError('invalid-input', `strategy must be one of ${STRATEGIES.join(', ')}`);
      }
      const snap = await ensureSnapshot(strategy);
      return jsonSafe({ engine: ENGINE_ID, strategy, procedureVersion: `${PV_PREFIX}${snap.digest}`, model: modelIdentity, limits });
    },

    /** Read-only: never runs a provider. */
    async get(id) {
      return decorate(await jobs.get(id));
    },

    /** Validated original input (the dossier is rebuilt and hash-checked by the job store). */
    getInput(id) {
      return jobs.getInput(id);
    },

    async run(id) {
      await prepare(id);
      return decorate(await jobs.run(id));
    },

    /** Same scheduler: committed stages are not repeated; unknown outcomes are not retried. */
    async resume(id) {
      await prepare(id);
      return decorate(await jobs.resume(id));
    },

    /** Schedules no new stage; retained outputs are kept. */
    async cancel(id) {
      return decorate(await jobs.cancel(id));
    },
  };
}
