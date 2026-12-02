import type { EngineJobView } from './review-engine.mjs';
import type { JobInputView } from './review-jobs.mjs';
import type { ClaimGraph, InterpretationTracking, InvalidationReason } from './claim-graph.mjs';
import type { JsonValue } from './source-dossier.mjs';
import type { Dossier } from './source-dossier.mjs';

export const REVISION_SCHEMA: 'ht-revision-candidates/1';
export const REVISION_POLICY_ID: 'ht-revision-policy/1';
export const EXECUTION_PLAN_SCHEMA: 'ht-revision-execution-plan/1';
export const REVISION_TASK_SCHEMA: 'ht-revision-task/1';
export const SETTLEMENT_POLICY_ID: 'ht-revision-settlement/1';
export const REVISION_TASK_ID: 'revision';
export const MAX_PRESENTED_CANDIDATES: number;
export const MAX_HISTORICAL_INVESTIGATIONS: number;
export const MAX_CANDIDATES: number;
export const CANDIDATE_STATES: readonly ['provisional', 'awaiting-current-source-revalidation', 'rejected'];

export type CandidateState = 'provisional' | 'awaiting-current-source-revalidation' | 'rejected';

export class RevisionError extends Error {
  readonly code: 'revision-corrupt';
  constructor(code: 'revision-corrupt');
}

export interface DocumentIdentity {
  documentId: string;
  title: string;
  version: string;
  hash: string;
  length: number | null;
  provenanceDigest: string | null;
  mediaIdentity: string | null;
  mediaBytesSha256: string | null;
}

export interface DossierIdentity {
  identity: string;
  documents: DocumentIdentity[];
}

/** The context is private: only presence and an opaque digest are retained. */
export interface ContextIdentity {
  present: boolean;
  digest: string | null;
}

export interface FinalStageBinding {
  taskId: string;
  role: string;
  state: string;
  /** SHA-256 of the canonical retained result record (including provenance/accounting keys). */
  resultDigest: string;
  /** Same, excluding accounting/provenance keys. null when the retained result was not an object. */
  contentDigest: string | null;
  status?: string | null;
  truncated?: boolean | null;
  claimGraphValid?: boolean;
  issueCodes?: string[];
  /** The producer the stage record itself reported (historical, never inferred from the current engine). */
  producer: {
    engine: string | null;
    model: JsonValue;
    stage: string | null;
    procedure: JsonValue;
    requestProcedures: { id: string | null; version: string | null; instructionsDigest: string | null }[];
  } | null;
}

export interface HistoricalBinding {
  kind: 'historical-immutable-origin';
  jobId: string;
  jobIdentity: string;
  jobState: string;
  engine: string | null;
  strategy: string;
  procedureVersion: string;
  model: JsonValue;
  limits: JsonValue;
  procedures:
    | { status: 'verified'; digest: string | null; entries: { key: string; file: string; id: string; version: string; contentHash: string }[] }
    | { status: 'unavailable'; code: string };
  input: { identity: string; dossier: DossierIdentity; context: ContextIdentity };
  finalStage: FinalStageBinding | null;
}

export interface CurrentBinding {
  kind: 'current-input-not-yet-reviewed';
  jobId: string;
  jobIdentity: string;
  engine: string | null;
  strategy: string;
  procedureVersion: string;
  model: JsonValue;
  limits: JsonValue;
  input: { dossier: DossierIdentity; context: ContextIdentity };
}

export interface NegativeDependency {
  scope: 'candidate' | 'previous-job';
  /** e.g. missing-premise, missing-source, unresolved-item, open-question, or the kind the previous review gave an optional request. */
  kind: string;
  description: string | null;
  digest: string;
  via: 'model-attributed-previous-review';
}

export interface RevisionCandidate {
  candidateId: string;
  kind: 'claim' | 'interpretation';
  originalId: string;
  label: string | null;
  state: CandidateState;
  /** rejected: mechanically-stale | mechanically-unverifiable | previous-structure-invalid | producer-identity-incompatible.
   *  awaiting: global-scope-changed | uncertain-dependencies | predecessor-stage-not-complete | dependency-completeness-undeclared.
   *  provisional: none found (still pending). */
  reasons: string[];
  requiresFreshScopeReview: boolean;
  /** Always 'pending': no candidate is a current interpretation. */
  currentValidity: 'pending';
  acceptedAsCurrent: false;
  origin: {
    jobId: string;
    taskId: string;
    stageRole: string;
    stageState: string;
    producedByTaskId: string;
    resultDigest: string;
    path: 'claims' | 'interpretations';
    itemIndex: number;
    itemDigest: string;
    /** Spans/offsets of the item belong to the previous job's dossier only. */
    coordinates: 'previous-job-dossier-only';
  };
  mechanical: {
    status: 'stale' | 'unchanged' | 'unverifiable';
    reasons: InvalidationReason[];
    reason?: string;
    note?: string;
  };
  dependencies: {
    sources: { documentId: string; title: string; version: string; hash: string; provenanceDigest: string | null; mediaIdentity?: string }[];
    upstreamClaimIds: string[];
    dependenciesComplete: boolean | null;
    negative: NegativeDependency[];
    negativeCount: number;
  };
  uncertainty: string[];
}

export interface RevisionRecord {
  schema: typeof REVISION_SCHEMA;
  policy: typeof REVISION_POLICY_ID;
  status: 'recorded' | 'unavailable';
  reason?: string;
  previousJobId: string;
  currentOutput: 'pending';
  acceptedAsCurrent: false;
  binding: { previous: HistoricalBinding | null; current: CurrentBinding | null };
  /**
   * K16.4a: the ACYCLIC identity this record is bound to (recorded revisions built after K16.4a). The job identity
   * includes `executionPlan.identity`, never this record's `digest`. Absent on older records.
   */
  executionPlan?: { schema: typeof EXECUTION_PLAN_SCHEMA; identity: string };
  producerCompatibility?: { compatible: boolean; differences: string[] };
  scope?: {
    changed: boolean;
    dossier: { added: string[]; removed: string[]; reordered: boolean; changed: { documentId: string; fields: string[] }[] };
    context: { changed: boolean; was: 'absent' | 'present'; now: 'absent' | 'present' };
  };
  negativeDependencies?: { count: number; entries: NegativeDependency[] };
  dimensions?: {
    claims: { status: 'evaluated'; count: number } | { status: 'unavailable'; reason: string };
    interpretations: { status: 'evaluated' | 'partial'; count: number } | { status: 'unavailable'; reason: string };
    obligations: { status: 'history-only'; reason: string; continuityDigest: string | null; obligationInputDigest: string | null };
  };
  upstream?: { inputClaimOriginsDigest: string | null; inputInterpretationOriginsDigest: string | null; blindInventory: JsonValue };
  candidates: RevisionCandidate[];
  counts: { total: number; byState: { [state: string]: number }; byKind: { [kind: string]: number } };
  omittedCandidates: number;
  /** Nothing is executed by this card: `executed` is always false. */
  reuseDecision: { mode: 'candidates-pending-current-revalidation' | 'reuse-unavailable'; executed: false; freshScopeReviewRequired: boolean; reasons: string[] };
  isolation: {
    linkedPreviousJobOnly: true;
    globalOrCrossUserMemory: false;
    blindInventoryReceivesCandidates: false;
    globalReaderReceivesCandidates: false;
  };
  /** SHA-256 of the canonical record without this field. It is the reuse-plan identity K16.4 consumes. */
  digest: string;
}

export type PublicRevision =
  | { status: 'not-committed'; committed: false; reason: 'no-lineage-record'; consumableAsCandidates: false }
  | { status: 'not-applicable'; committed: true; reason: 'no-previous-job-requested'; consumableAsCandidates: false }
  | { status: 'unavailable'; committed: true; reason: 'lineage-record-predates-revision-candidates'; previousJobId: string; consumableAsCandidates: false }
  | (RevisionRecord & { committed: true; consumableAsCandidates: boolean });

export function unavailableRevisionRecord(args: {
  previousJobId: string;
  reason: string;
  current?: CurrentBinding | null;
  previous?: HistoricalBinding | null;
}): RevisionRecord;

export function buildRevisionRecord(args: {
  previousJobId: string;
  previousJob: EngineJobView;
  previousInput: JobInputView;
  impact: { [key: string]: unknown };
  detail: { final?: { task?: unknown; role?: string; reason?: string }; graph?: ClaimGraph; tracking?: InterpretationTracking; checked?: { interpretations: unknown[]; validation: { items: { index: number; id: string; structure: 'valid' | 'invalid' }[] } } };
  currentJob: EngineJobView;
  current: { dossier: Dossier; hasContext: boolean; context?: JsonValue };
}): RevisionRecord;

/**
 * Removes exactly the two host projection members (`committed`, `consumableAsCandidates`) from a public
 * view after checking they are consistent; returns a sealed record unchanged. Does not verify the digest.
 * Throws RevisionError('revision-corrupt') for a partial or inconsistent projection.
 */
export function sealedRevisionOf(view: unknown): unknown;

/**
 * Verifies a sealed record OR the public view of a recorded/unavailable revision (the two host members are
 * removed first; every other member is covered by the digest). Returns the SEALED record.
 * Throws RevisionError('revision-corrupt').
 */
export function verifyRevisionRecord(rev: unknown): RevisionRecord;

export function publicRevision(stored: { previousJobId: string | null; revision?: RevisionRecord | null } | null | undefined): PublicRevision;

export function candidateConsumptionGate(view: PublicRevision | null | undefined):
  | { allowed: true; reason: 'pending-candidates-only'; asCurrent: false }
  | { allowed: false; reason: string; blocksExecution?: false };

export function verifyPredecessorBinding(
  rev: unknown,
  previousJob: EngineJobView | null | undefined,
): { status: 'verified' | 'revision-corrupt' | 'predecessor-missing' | 'not-applicable' | 'predecessor-changed'; reason?: string; candidateId?: string };

// ------------------------------------------------------------------ K16.4a

/** The producer identity compared and frozen: what the engine will freeze for the current job. */
export interface ProducerIdentity {
  engine: string | null;
  strategy: string;
  procedureVersion: string;
  model: JsonValue;
  limits: JsonValue;
}

/**
 * The acyclic execution plan of ONE explicitly linked previous job. `identity` covers the immutable origin
 * (previous job identity, retained final result digest, producer), the candidate semantic inputs, the scope and
 * the CURRENT dossier/context/producer identities. It contains no current job id and no sealed-record digest, so
 * a job identity may include it. A plan carries no accepted/current output: every candidate is pending.
 */
export interface ExecutionPlan {
  schema: typeof EXECUTION_PLAN_SCHEMA;
  policy: typeof REVISION_POLICY_ID;
  status: 'recorded';
  previousJobId: string;
  /** SHA-256 of the canonical plan body. */
  identity: string;
  /** Historical binding without the previous job's volatile state. */
  previous: Omit<HistoricalBinding, 'jobState'> & { [key: string]: unknown };
  /** The current input and producer identity (no job id). */
  current: {
    kind: 'current-input-not-yet-reviewed';
    engine: string | null;
    strategy: string;
    procedureVersion: string;
    model: JsonValue;
    limits: JsonValue;
    input: { dossier: DossierIdentity; context: ContextIdentity };
  };
  producer: { compatible: boolean; differences: string[] };
  scope: NonNullable<RevisionRecord['scope']>;
  negativeDependencies: { count: number; entries: NegativeDependency[] };
  candidates: RevisionCandidate[];
  omittedCandidates: number;
  reuseDecision: RevisionRecord['reuseDecision'];
}

export function buildExecutionPlan(args: {
  previousJobId: string;
  previousJob: EngineJobView;
  previousInput: JobInputView;
  impact: { [key: string]: unknown };
  detail: { final?: { task?: unknown; role?: string; reason?: string }; graph?: ClaimGraph; tracking?: InterpretationTracking; checked?: { interpretations: unknown[]; validation: { items: { index: number; id: string; structure: 'valid' | 'invalid' }[] } } };
  producer: ProducerIdentity;
  current: { dossier: Dossier; hasContext: boolean; context?: JsonValue };
}): ExecutionPlan | { status: 'unavailable'; reason: string };

/** Throws RevisionError('revision-corrupt'). `expect` binds the plan to the job about to be created. */
export function verifyExecutionPlan(
  plan: unknown,
  expect?: { dossierIdentity?: string; hasContext?: boolean; context?: JsonValue; producer?: ProducerIdentity },
): ExecutionPlan;

/**
 * Final relation between a committed record (or its public view) and the job it was committed for: the record
 * verifies, its plan identity recomputes from its own contents, it names this job, and the job's frozen
 * `revision` task carries that plan. Distinct from record integrity.
 */
export function verifyExecutionRelation(
  rev: unknown,
  job: { id: string; identity: string; tasks: readonly { id: string; kind: string; payload?: JsonValue }[] } | null | undefined,
): {
  status: 'verified' | 'revision-corrupt' | 'not-applicable' | 'plan-not-recorded' | 'plan-mismatch' | 'job-mismatch' | 'job-not-bound' | 'plan-corrupt';
  reason?: string;
};

export function verifyPlanPredecessor(
  plan: unknown,
  previousJob: EngineJobView | null | undefined,
): { status: 'verified' | 'revision-corrupt' | 'predecessor-missing' | 'predecessor-changed'; reason?: string; candidateId?: string };

/** Copy of a historical item with previous-dossier span coordinates removed (quotations stay as history). */
export function redactCoordinates(value: unknown): unknown;

export interface HistoricalInvestigationEntry {
  proposalId: string;
  question: string;
  previousStatus: string;
  previousTaskId: string | null;
  blockedBy: { kind: string; description: string; request?: string; fingerprint?: string }[];
  /** true: a bounded specialist task is planned for it (settle step); false: carried as an optional request. */
  reopen: boolean;
  reopenReasons: string[];
  proposal?: { [key: string]: unknown };
}

/** Retained result of the engine's local `revision` task (plus `engine`, `taskId`, `role: 'revision'`). */
export interface RevisionTaskResult {
  schema: typeof REVISION_TASK_SCHEMA;
  policy: typeof SETTLEMENT_POLICY_ID;
  /** 'partial' = the predecessor could not be verified at run time (every candidate stays pending). */
  status: 'complete' | 'partial';
  planIdentity: string | null;
  previous: { jobId: string | null; jobIdentity?: string; finalTaskId?: string | null; resultDigest?: string | null; producer?: JsonValue };
  predecessor: { status: string; reason?: string; candidateId?: string };
  scope?: ExecutionPlan['scope'];
  producerCompatibility?: ExecutionPlan['producer'];
  negativeDependencies?: { count: number };
  omittedCandidates: number;
  candidates: {
    candidateId: string;
    kind: 'claim' | 'interpretation';
    originalId: string;
    label: string | null;
    hostState: CandidateState;
    reasons: string[];
    origin: { taskId: string; path: 'claims' | 'interpretations'; itemIndex: number; itemDigest: string; producedByTaskId: string };
    negativeCount: number;
    /** presented = given to omission / challenge / reconciliation as a pending obligation. */
    presentation: 'presented' | 'rejected-by-host' | 'item-unavailable' | 'not-presented-budget';
    reason?: string;
    /** Present only when presented: the historical item with its coordinates removed. */
    statement?: { [key: string]: unknown };
  }[];
  counts: { total: number; byPresentation: { [presentation: string]: number } };
  historicalInvestigations: { status: 'evaluated' | 'unavailable'; entries: HistoricalInvestigationEntry[]; omitted: number };
  /**
   * K16.4c: completed earlier directed investigations of the linked previous job with their immutable bindings
   * (job, task, result digest, procedure, model, previous input) and host eligibility. Eligible entries may be
   * asked about by the current work-reuse validation; none is valid for the current sources by itself.
   */
  priorDirectedWork: import('./work-reuse.mjs').PriorDirectedWork;
  reuse?: { mode: string; evidenceOrigin: { kind: 'previous-job'; jobId: string }; coordinates: 'previous-job-dossier-only'; note: string };
  isolation: { linkedPreviousJobOnly: true; globalReaderReceivesCandidates: false; blindInventoryReceivesCandidates: false; specialistsReceiveCandidates: false };
}

export function buildRevisionTaskResult(args: { plan: ExecutionPlan; previousJob?: EngineJobView | null; problem?: string }): RevisionTaskResult;
export function unavailableRevisionTaskResult(reason: string, plan?: unknown): RevisionTaskResult;

/**
 * Obligation items (kind 'revision-candidate') for the presented candidates of a retained revision task result.
 * K16.4c: `applied` are the retained applied-decision records of specialists that were not dispatched; a candidate
 * produced by such earlier work carries a `currentUse` note in its statement (still pending, never accepted).
 */
export function candidateObligations(result: unknown, applied?: readonly { [key: string]: unknown }[]): {
  ref: string;
  kind: 'revision-candidate';
  digest: string;
  original: { [key: string]: unknown };
  origins: { [key: string]: unknown }[];
}[];

export type CandidateDisposition =
  | 'rejected'
  | 'pending'
  | 'revalidated-linked'
  | 'superseded'
  | 'resolved-by-current-evidence';

export interface CandidateSettlement {
  candidateId: string;
  kind: 'claim' | 'interpretation';
  originalId: string;
  label: string | null;
  hostState: CandidateState;
  hostReasons: string[];
  presentation: string;
  origin: { [key: string]: unknown };
  negativeCount: number;
  /** The historical record is never a current interpretation, whatever its disposition. */
  acceptedAsCurrent: false;
  /** K16.4c: present when the earlier specialist behind this candidate was not re-run after current-source validation. */
  validatedPriorWork?: { [key: string]: unknown };
  disposition: CandidateDisposition;
  currentValidity: 'pending' | 'rejected' | 'revalidated' | 'superseded' | 'resolved';
  basis?: 'host-mechanical';
  /** Why it stays pending, or why it was rejected. */
  reason?: string;
  /** The retained current reconciliation that attributes the link, supersession or resolution. */
  current?: {
    taskId: string;
    taskState: string;
    reconciliationStatus?: string;
    rationale: { relation?: string; to?: string[]; note?: string; evidence?: unknown[]; attribution?: unknown; via?: string | null; host: string };
  };
}

export interface RevisionExecutionView {
  policy: typeof SETTLEMENT_POLICY_ID;
  /** 'settled' only when no candidate is pending, no reopened work is open and no candidate was omitted. */
  status: 'not-applicable' | 'pending' | 'settled';
  reason?: string;
  planIdentity?: string | null;
  previousJobId?: string | null;
  revisionTaskState?: string;
  predecessor?: RevisionTaskResult['predecessor'];
  scope?: RevisionTaskResult['scope'];
  producerCompatibility?: RevisionTaskResult['producerCompatibility'];
  previous?: RevisionTaskResult['previous'];
  currentReconciliation?: { usable: boolean; taskId?: string; state?: string; status?: string; reason?: string };
  candidates?: CandidateSettlement[];
  counts?: { [disposition: string]: number };
  omittedCandidates?: number;
  /** Earlier pending / blocked investigations: reopened (with the current task), deduplicated, settled or carried. */
  pendingWork?: {
    proposalId: string;
    question: string;
    previousStatus: string;
    previousTaskId: string | null;
    blockedBy: { kind: string; description: string }[];
    reopenReasons: string[];
    disposition: 'reopened' | 'already-pursued' | 'settled-without-run' | 'rejected-proposal' | 'deferred' | 'carried-blocked' | 'not-yet-planned';
    open: boolean;
    reason?: string;
    status?: string;
    outcome?: string;
    currentTaskId?: string;
    taskState?: string;
    request?: string;
  }[];
  historicalInvestigations?: { status: string; omitted: number };
  /** Fresh work of this job and exact restores separately; original usage of a restore is history, not a new charge. */
  work?: {
    fresh: { taskId: string; kind: string; origin: 'this-job'; providerCalls: number | null }[];
    reusedExact: { taskId: string; kind: string; origin: 'exact-task-cache'; newProviderCalls: 0; newChargeUsd: 0; originalRequestIds: string[] }[];
    /**
     * K16.4c: specialists NOT dispatched because validated earlier directed work covers them. The validation call
     * itself is fresh work (kind 'work-reuse'); it is a cost even when it avoids nothing.
     */
    reusedValidated: {
      taskId: string;
      kind: string;
      origin: 'validated-prior-directed-work';
      newProviderCalls: 0;
      priorWork: { workId: string; jobId: string; taskId: string; resultDigest: string };
      validatedBy: { taskId: string; recordDigest: string };
    }[];
    note: string;
  };
  /** K16.4c: per-target settlement of the work-reuse validation, from retained tasks only. */
  workReuse?: import('./work-reuse.mjs').WorkReuseView;
  isolation?: RevisionTaskResult['isolation'];
  semanticAssurance?: 'none';
}

export function revisionExecutionView(tasks: readonly { id: string; kind: string; state: string; sideEffect?: string; payload?: JsonValue; result?: JsonValue }[] | null | undefined): RevisionExecutionView;
