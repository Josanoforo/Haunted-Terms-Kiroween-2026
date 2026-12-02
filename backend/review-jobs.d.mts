import type { Dossier, JsonValue } from './source-dossier.mjs';

export type TaskSideEffect = 'local' | 'provider';

export interface TaskDefinition {
  id: string;
  kind: string;
  /** Ids of tasks that must be completed (or partial) first. Defaults to []. */
  dependsOn?: readonly string[];
  sideEffect: TaskSideEffect;
  /** JSON-safe, immutable, part of the job identity. */
  payload?: JsonValue;
}

export interface CreateJobInput {
  /** A dossier made by createDossier. Provenance/extraction metadata is part of identity. */
  dossier: Dossier;
  /** Part of identity when given; absent is distinct from `{}` and is never fabricated. */
  context?: JsonValue;
  strategy: string;
  procedureVersion: string;
  /** Part of identity when given. */
  model?: JsonValue;
  tasks: readonly TaskDefinition[];
  /** Any other key (e.g. a label) is ignored and never changes identity. */
  [extra: string]: unknown;
}

export type TaskState =
  | 'queued'
  | 'running'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'cancelled'
  | 'outcome-unknown';

export type JobState = TaskState;

export interface TaskError {
  readonly code: string;
  readonly message: string;
  /** true: definite failure; false: the provider may have completed the work. */
  readonly outcomeKnown: boolean;
}

export interface TaskView {
  readonly id: string;
  readonly kind: string;
  readonly dependsOn: readonly string[];
  readonly sideEffect: TaskSideEffect;
  readonly state: TaskState;
  readonly payload?: JsonValue;
  /** Retained output; present for completed and partial tasks. */
  readonly result?: JsonValue;
  /**
   * Useful output retained from a failed or outcome-unknown task (thrown as
   * `error.partialOutput`). It never makes the task completed or satisfied.
   */
  readonly partialResult?: JsonValue;
  readonly error?: TaskError;
  /** A local task that was running when its scheduler died; it will rerun. */
  readonly interrupted?: boolean;
  /** Unsatisfied dependencies of a queued/cancelled task. */
  readonly blockedBy?: readonly string[];
}

export interface JobView {
  readonly id: string;
  /** SHA-256 hex of the canonical semantic inputs. */
  readonly identity: string;
  readonly state: JobState;
  readonly tasks: readonly TaskView[];
  /** Explicit incomplete/uncertain conditions, e.g. 'partial-results'. */
  readonly conditions: readonly string[];
  readonly cancelRequested: boolean;
  readonly strategy: string;
  readonly procedureVersion: string;
  readonly context?: JsonValue;
  readonly model?: JsonValue;
  readonly revision: number;
  /** Always 'none': a finished graph does not certify semantic accuracy. */
  readonly semanticAssurance: 'none';
}

export interface WorkerContext {
  readonly jobId: string;
  readonly dossier: Dossier;
  readonly context?: JsonValue;
  readonly strategy: string;
  readonly procedureVersion: string;
  /** Retained outputs of completed/partial tasks by task id. */
  readonly results: Readonly<Record<string, JsonValue>>;
  /** Aborted when cancel() is called in this process; the worker may ignore it. */
  readonly signal: AbortSignal;
}

export interface WorkerResult {
  output: JsonValue;
  partial?: boolean;
  nextTasks?: readonly TaskDefinition[];
}

/**
 * Throw an error with `outcomeKnown: true` for a definite failure (e.g. before
 * provider dispatch). Any other throw from a provider task is outcome-unknown.
 * A thrown error may carry a JSON-safe `partialOutput`; it is retained as the task's
 * `partialResult` without making the task completed.
 */
export type Worker = (task: Readonly<TaskDefinition>, ctx: WorkerContext) => Promise<WorkerResult> | WorkerResult;

export type JobEvent = {
  type: 'task-committed' | 'task-failed' | 'task-outcome-unknown';
  jobId: string;
  taskId: string;
  state: TaskState;
};

export type PersistPhase = 'create' | 'reconcile' | 'task-start' | 'task-result' | 'task-failure';

export interface ReviewJobsOptions {
  directory: string;
  worker?: Worker;
  /** Awaited AFTER the durable commit. May call cancel() reentrantly. */
  onEvent?: (event: JobEvent) => unknown;
  /** Awaited BEFORE each write; throwing simulates/forces a write failure. */
  beforePersist?: (info: { jobId: string; phase: PersistPhase; taskId?: string }) => unknown;
}

export type ReviewJobErrorCode =
  | 'invalid-input'
  | 'invalid-task-graph'
  | 'invalid-worker-result'
  | 'invalid-dynamic-tasks'
  | 'job-not-found'
  | 'record-corrupt'
  | 'record-unreadable'
  | 'storage-unavailable'
  | 'persist-failed'
  | 'job-locked'
  | 'lock-failed'
  /** A recovery guard (<id>.lock.recover) exists that cannot be proven live; an operator must inspect it. Never auto-removed. */
  | 'lock-recovery-needed'
  | 'worker-not-configured'
  | 'event-hook-failed';

export class ReviewJobError extends Error {
  readonly code: ReviewJobErrorCode;
  constructor(code: ReviewJobErrorCode, message: string, options?: { cause?: unknown });
}

export interface JobInputView {
  readonly id: string;
  readonly identity: string;
  /** Rebuilt with createDossier and hash-verified; a real Dossier. */
  readonly dossier: Dossier;
  readonly strategy: string;
  readonly procedureVersion: string;
  readonly context?: JsonValue;
  readonly model?: JsonValue;
  /** The initial tasks, not the dynamic ones. */
  readonly tasks: readonly TaskDefinition[];
}

export interface ReviewJobs {
  /** Creates, or attaches to the identical durable job. Never overwrites. */
  create(input: CreateJobInput): Promise<JobView>;
  /** Read-only, validated original input (dossier rebuilt and hash-checked). */
  getInput(id: string): Promise<JobInputView>;
  /** Read-only; throws record-corrupt / record-unreadable / job-not-found, never a fresh job. */
  /** Recovery probe: the stored job this input identifies, or null. Writes nothing. */
  find(input: CreateJobInput): Promise<JobView | null>;
  get(id: string): Promise<JobView>;
  /** Runs ready tasks sequentially. Joins a run already active in this process. */
  run(id: string): Promise<JobView>;
  /** Same scheduler as run; never retries failed or outcome-unknown tasks. */
  resume(id: string): Promise<JobView>;
  /** Stops new stages; retained outputs are kept; safe to call from onEvent. */
  cancel(id: string): Promise<JobView>;
}

export function createReviewJobs(options: ReviewJobsOptions): Promise<ReviewJobs>;
