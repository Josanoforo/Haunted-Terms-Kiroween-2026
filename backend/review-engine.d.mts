import type { Dossier, JsonValue } from './source-dossier.mjs';
import type { JobInputView, JobView } from './review-jobs.mjs';
import type { StageProvider, ProviderRequest } from './review-stage.mjs';
import type { ExecutionPlan, RevisionExecutionView } from './revision-candidates.mjs';

export const ENGINE_ID: 'ht-review-engine/1';
/**
 * Policy 12 (corrected in 13): coordinated / recursive / adviser-executor jobs end with a provider task `relations` (after `reconcile`).
 * Its retained record carries `relationInput` (propositions read, candidates retrieved from the current sources with
 * their trace, input digest, whether a request was sent), the model's `relations` verbatim, `relationValidation`
 * (host structure-and-citations check only, with a conservative `presentation` per relation), `relationCoverage`
 * and `relationState` ('evaluated' | 'not-evaluated' | 'unavailable'). A job or record without this task means
 * "not evaluated", never "zero relations". The baseline strategy has no such task.
 */
export const STRATEGIES: readonly ['baseline', 'coordinated', 'recursive', 'adviser-executor'];
export const DEFAULT_MAX_DEPTH: number;
export const DEFAULT_MAX_TASKS: number;

export type ReviewStrategy = 'baseline' | 'coordinated' | 'recursive' | 'adviser-executor';

/** The provider receives the stage request plus the engine's configured `model`. */
export type EngineProvider = (request: ProviderRequest & { model: string }) => ReturnType<StageProvider>;

export interface ReviewEngineOptions {
  /** Job store directory (also holds the private procedure snapshots). */
  directory: string;
  provider: EngineProvider;
  /** Directory with the runtime procedure files (explicit file names, never globbed). */
  procedureDirectory: string;
  /** The one model used by every stage of every strategy. Part of every job identity. */
  model: string;
  /** Deepest child-task depth that may be scheduled (global's proposals are depth 1). Default 3. */
  maxDepth?: number;
  /** Most specialist tasks (initial and dynamic) one job may schedule. Default 16. */
  maxTasks?: number;
  /** Optional label of the provider/adapter; part of the identity when given. */
  providerId?: string;
  /** Optional trusted directory of the exact durable task cache (S8a). Absent = no reuse, no writes. */
  cacheDirectory?: string;
}

export interface CreateEngineJobInput {
  dossier: Dossier;
  /** Separate from the sources; part of identity when given. */
  context?: JsonValue;
  strategy: ReviewStrategy;
  /**
   * K16.4a: the acyclic execution plan (buildExecutionPlan) of an explicitly linked previous job. When given it
   * is verified against this engine's producer identity, this dossier/context and the retained predecessor,
   * then frozen into the job as a local `revision` task: the job identity includes the PLAN identity (never the
   * sealed record digest). Absent = an ordinary fresh job. A plan that does not match is refused with
   * `revision-plan-invalid` and nothing is created.
   */
  revision?: ExecutionPlan | null;
  /** Any other key (e.g. a label) is ignored and never changes identity. */
  [extra: string]: unknown;
}

export interface ProcedureSnapshotEntry {
  /** A role procedure key, or `skill:<id>` for an approved runtime skill frozen with the specialist procedure (K16.5). */
  readonly key: string;
  readonly file: string;
  readonly id: string;
  readonly version: string;
  /** SHA-256 hex of the frozen file bytes. */
  readonly contentHash: string;
}

export interface StoppingReason {
  readonly taskId: string;
  /** e.g. depth-limit, task-limit, strategy-does-not-pursue-tasks, dependency-cycle, ... */
  readonly reason: string;
  readonly proposal?: string | number;
}

/**
 * The job view plus engine facts. `state` is technical only: a completed job may still have
 * missing sources and unresolved disputes, and never certifies semantic correctness
 * (`semanticAssurance` is always 'none'). Task `result` / `partialResult` hold the stage
 * records (status, procedure id/version/contentHash, requestTrace, issues, claims, plan, ...).
 *
 * K16.2 (policy 8): omission / challenge / reconcile task records carry `obligationInput` (refs + digest of the
 * obligations they were given), and a reconcile record carries `obligationContinuity` (per-obligation state:
 * carried-verbatim, model-attributed linked / superseded / resolved, or retained as unlinked / link-invalid /
 * declared-unresolved / retained-with-owner / host-carried) plus `inputHistory.obligations` (verbatim
 * originals). Links and resolutions are model-attributed: the host verified only that references exist and
 * spans resolve. 'Unlinked' is uncertain linkage, never demonstrated loss of meaning. A specialist's
 * `investigationOutcome` may carry `inputResults` (per verified input); the blind inventory never sees any of it.
 */
export interface EngineJobView extends JobView {
  readonly engine: 'ht-review-engine/1';
  readonly limits: { readonly maxDepth: number; readonly maxTasks: number };
  readonly procedures:
    | { readonly status: 'verified'; readonly digest: string; readonly entries: readonly ProcedureSnapshotEntry[] }
    | { readonly status: 'unavailable'; readonly code: string };
  /** Every proposal that was deferred by a bound or rejected, with the reason. */
  readonly stoppingReasons: readonly StoppingReason[];
  /**
   * K16.1: retained investigation record derived from this job's task results only. `entries` are
   * admitted work (with the model-attributed reason / consequence / expected resolution and why it
   * was admitted), settled alternatives (status blocked | already-blocked | duplicate |
   * dependency-settled; not errors) and specialist outcomes (resolved | conditional | conflicting |
   * blocked | inconclusive | unreported). `optionalRequests` list missing documents, user context,
   * authority or capability as optional requests. Model-attributed, never certified legal truth.
   * Jobs frozen before policy 7 show no entries; nothing crosses jobs.
   */
  readonly investigations: {
    readonly policy: string;
    readonly entries: readonly Record<string, unknown>[];
    readonly optionalRequests: readonly {
      readonly kind: string;
      readonly description: string;
      readonly request?: string;
      readonly via: string;
    }[];
  };
  /**
   * K16.4a: settlement of a revision job's historical candidates and earlier pending work, derived ONLY from
   * the retained tasks. `status: 'not-applicable'` for an ordinary fresh job. Candidates are pending, rejected,
   * superseded, resolved or linked to the current reconciliation; nothing is promoted when the reconciliation
   * is unusable. Dispositions copy model-attributed, host-structure-checked continuity, never certified meaning.
   * K16.4c: `workReuse` shows, per current specialist target, whether validated earlier directed work let the
   * specialist end without a dispatch (`earlier-work-reused-specialist-not-run`) or why it ran; `work.reusedValidated`
   * lists the avoided dispatches and the validation call that decided them is fresh work (kind `work-reuse`).
   */
  readonly revisionExecution: RevisionExecutionView;
  /**
   * SM3: what the retained state shows about blind review, from task states and records only.
   * 'completed' = a technically complete retained inventory AND a complete comparison bound to the
   * same inventory digest. Other statuses: 'not-performed' (baseline, or a job frozen without an
   * inventory task: historical, never relabeled), 'inventory-<task state>', 'inventory-not-complete',
   * 'comparison-pending', 'comparison-<task state>'. Never a claim of semantic completeness.
   */
  readonly blindReview: {
    readonly status: string;
    readonly reason?: 'baseline-global-only' | 'job-frozen-without-blind-inventory';
    readonly historical?: boolean;
    readonly inventoryTaskId?: 'inventory';
    readonly inventoryState?: string;
    readonly comparisonState?: string;
    readonly inventoryDigest?: string | null;
    readonly policy?: string;
  };
  /**
   * Exact task-cache state. `diagnostics` are in-memory codes for this engine instance (never
   * contract text, prompts or keys). A task restored from the cache carries `reuse` (zero new
   * provider calls / charge) and `originalProvenance` (original request ids and usage) in its result.
   */
  readonly cache: {
    readonly configured: boolean;
    readonly diagnostics: readonly {
      readonly taskId: string;
      readonly op: 'lookup' | 'write';
      /** lookup: hit | miss | corrupt | stale | unavailable. write: stored | unchanged | not-reusable | conflict | unavailable | skipped | error. */
      readonly status: string;
      readonly reason?: string;
    }[];
  };
}

export type ReviewEngineErrorCode =
  | 'invalid-input'
  | 'storage-unavailable'
  | 'procedure-unavailable'
  | 'procedure-missing'
  | 'procedure-malformed'
  | 'procedure-snapshot-missing'
  | 'procedure-snapshot-corrupt'
  /** The job was created with another model, limits, policy, provider label or engine version. */
  | 'incompatible-engine'
  /** Cache present but not a miss; no provider request was made (fail closed). Task result code. */
  | 'cache-corrupt'
  | 'cache-stale'
  | 'cache-unavailable'
  | 'unknown-task-kind'
  /** K16.4a: the revision execution plan does not verify for this input/producer or the predecessor changed. */
  | 'revision-plan-invalid';

export class ReviewEngineError extends Error {
  readonly code: ReviewEngineErrorCode;
  constructor(code: ReviewEngineErrorCode, message: string, options?: { cause?: unknown });
}

export interface ReviewEngine {
  /** Freezes the strategy's procedure bytes, then creates or attaches to the identical job. */
  create(input: CreateEngineJobInput): Promise<EngineJobView>;
  /** The job `create(input)` would attach to, or null when none is stored. Never creates or runs anything. */
  attach(input: CreateEngineJobInput): Promise<EngineJobView | null>;
  /**
   * K16.4a: the producer identity the engine freezes for a job of this strategy
   * ({engine, strategy, procedureVersion, model, limits}). Creates no job and runs nothing.
   */
  producerIdentity(strategy: ReviewStrategy): Promise<{
    engine: 'ht-review-engine/1';
    strategy: ReviewStrategy;
    procedureVersion: string;
    model: JsonValue;
    limits: { maxDepth: number; maxTasks: number };
  }>;
  /** Read-only; never runs a provider. Throws the job store's errors for corrupt/missing jobs. */
  get(id: string): Promise<EngineJobView>;
  /** Validated original input (dossier rebuilt and hash-checked). */
  getInput(id: string): Promise<JobInputView>;
  /** Runs ready stages sequentially from the frozen procedures. */
  run(id: string): Promise<EngineJobView>;
  /** Same scheduler: committed stages are not repeated and unknown outcomes are not retried. */
  resume(id: string): Promise<EngineJobView>;
  /** Schedules no new stage; retained outputs are kept. */
  cancel(id: string): Promise<EngineJobView>;
}

export function createReviewEngine(options: ReviewEngineOptions): Promise<ReviewEngine>;
