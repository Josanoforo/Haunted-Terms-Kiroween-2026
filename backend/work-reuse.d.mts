import type { JsonValue } from './source-dossier.mjs';

export const WORK_REUSE_POLICY_ID: 'ht-work-reuse/1';
/** Id and kind of the engine task that asks the CURRENT sources whether earlier directed work may stand in. */
export const WORK_REUSE_TASK_ID: 'work-reuse';
export const WORK_REUSE_KIND: 'work-reuse';
/** Role of the validation stage record. */
export const WORK_REUSE_ROLE: 'work-reuse';
/** Role of the record of a specialist task that was not dispatched because validated earlier work covers it. */
export const APPLIED_ROLE: 'work-reuse-applied';
export const APPLIED_SCHEMA: 'ht-work-reuse-applied/1';
export const REUSE_VERDICTS: readonly ['approve', 'reject', 'qualify', 'unknown'];
export const MAX_PRIOR_WORK: number;
export const MAX_LISTED_INELIGIBLE: number;
export const MAX_PRIOR_CLAIMS: number;

type Obj = { [key: string]: unknown };

export interface PriorWorkEntry {
  /** Stable id: digest of (previous job id, task id, retained result digest). */
  workId: string;
  /** Host rules only (complete, issue-free, answered, producer-compatible, support not mechanically stale). NOT validity for the current sources. */
  eligible: boolean;
  reasons: string[];
  question: string | null;
  origin: {
    jobId: string;
    jobIdentity: string | null;
    taskId: string;
    role: 'specialist';
    resultDigest: string;
    proposedId: string | null;
    procedure?: { id: string | null; version: string | null; contentHash: string | null } | null;
    model?: unknown;
    engine?: string | null;
  };
  // Present only when eligible:
  sourceFocus?: unknown;
  /** Model-attributed purpose the earlier investigation was admitted for (never certified). */
  attributedPurpose?: { reason?: string; consequence?: string; expectedResolution?: string };
  outcome?: { status: 'resolved' | 'conditional' | 'conflicting'; summary?: string; examinedSources: string[] };
  /** The earlier input the work was produced from (identities only). */
  input?: { dossierIdentity: string | null; documents: { documentId: string; version: string; hash: string }[]; context: unknown };
  claimCandidates?: { candidateId: string; claimId: string; label: string | null; hostState: string; mechanical: string | null }[];
  /** Earlier claims with previous-dossier coordinates removed. */
  claimItems?: unknown[];
  claimItemsOmitted?: number;
  missingPremises?: unknown[];
}

export interface PriorDirectedWork {
  status: 'evaluated' | 'unavailable';
  policy: typeof WORK_REUSE_POLICY_ID;
  reason?: string;
  /** Eligible entries first, then (bounded) ineligible entries with their reasons. */
  entries: PriorWorkEntry[];
  omitted: number;
  eligibleCount: number;
}

export function collectPriorDirectedWork(args: { plan: Obj; previousJob: Obj; redact: (v: unknown) => unknown }): PriorDirectedWork;
export function eligiblePriorWork(revisionResult: unknown): PriorWorkEntry[];
export function priorWorkForStage(entries: readonly PriorWorkEntry[]): Obj[];
export function scopeForStage(scope: unknown): { changed: boolean; documents: { added: unknown[]; removed: unknown[]; changed: unknown[]; reordered: boolean }; context: Obj };
export function requiredAcknowledgement(scope: unknown): { documentIds: string[]; contextChanged: boolean };

export interface ReuseTarget {
  taskId: string;
  proposedId: string | null;
  question: string | null;
  sourceFocus: unknown;
  attributedPurpose: { reason?: string; consequence?: string; expectedResolution?: string };
}

/** Adds the `work-reuse` task and makes the global-proposed specialists wait for it (unchanged list when nothing to ask). */
export function gateSpecialistTasks(args: {
  nextTasks: readonly Obj[];
  revisionResult: unknown;
  revisionTaskId: string;
  globalTaskId?: string;
}): { nextTasks: Obj[]; gated: boolean };

export interface ReuseDecisionItem {
  index: number;
  targetTaskId: string | null;
  priorWorkId: string | null;
  verdict: 'approve' | 'reject' | 'qualify' | 'unknown' | null;
  structure: 'valid' | 'invalid';
  issues: string[];
}

export function validateReuseDecisions(args: {
  raw: unknown;
  targets: readonly ReuseTarget[];
  priorWork: readonly PriorWorkEntry[];
  required: { documentIds: readonly string[]; contextChanged: boolean };
  checkSpans: (list: unknown, label: string, issues: { code: string; message: string }[]) => boolean;
  issues: { code: string; message: string }[];
}): { decisions: Obj[]; items: ReuseDecisionItem[]; approvedTargetIds: string[]; undecidedTargetIds: string[] };

export function approvedReuseFor(args: { taskId: string; workReuseResult: unknown; revisionResult: unknown }):
  | { approved: true; decision: Obj; item: ReuseDecisionItem; priorWork: PriorWorkEntry }
  | { approved: false; reason: string };

export function priorWorkStillBound(priorWork: PriorWorkEntry, previousJob: unknown): { ok: boolean; reason?: string };

export function buildAppliedRecord(args: {
  engineId: string;
  policyId: string;
  model: string;
  task: { id: string; payload?: JsonValue };
  approval: { decision: Obj; item: ReuseDecisionItem; priorWork: PriorWorkEntry };
  workReuseResult: Obj;
}): Obj;

export function appliedDecisionsOf(results: unknown): Obj[];
export function currentUseSummary(applied: Obj): Obj;
export function currentUseByCandidate(applied: readonly Obj[]): Map<string, Obj>;

export interface WorkReuseView {
  policy: typeof WORK_REUSE_POLICY_ID;
  priorDirectedWork: { status: string; eligible: number; listed: number; omitted: number };
  /** not-applicable | no-gate | pending | decided | <task state>. */
  status: string;
  reason?: string;
  taskState?: string;
  validation?: { stageStatus: string; providerCalls: number | null; decisionStatus: string; undecidedTargetIds: string[] };
  targets?: {
    targetTaskId: string;
    question: string | null;
    verdict: string | null;
    decisionStructure: string;
    priorWorkId: string | null;
    /** 'approved' or the reason it is not. */
    approval: string;
    /** earlier-work-reused-specialist-not-run | specialist-ran | approved-but-specialist-ran | specialist-pending | specialist-<state>. */
    disposition: string;
    appliedDecisionDigest?: string;
  }[];
}

export function workReuseView(tasks: readonly Obj[] | null | undefined, revisionResult: unknown): WorkReuseView;
