import type { IncomingMessage, ServerResponse } from 'node:http';
import type { JsonValue } from './source-dossier.mjs';
import type { EngineJobView, ReviewEngine, ReviewStrategy } from './review-engine.mjs';
import type { InvalidationReason } from './claim-graph.mjs';
import type { PublicSourceMedia } from './source-media.mjs';
import type { PublicRevision } from './revision-candidates.mjs';

export type ReviewRoute =
  | { kind: 'create'; methods: ['POST'] }
  | { kind: 'get'; id: string; methods: ['GET'] }
  /** SM5c: GET /review-jobs/<id>/sources/<index>/original. Read-only; raw original PDF bytes of one source. */
  | { kind: 'original'; id: string; index: number; methods: ['GET'] }
  | { kind: 'run' | 'resume' | 'cancel'; id: string; methods: ['POST'] };

/** Exact raw-path whitelist (no normalisation). null = not a review route. */
export function matchReviewRoute(rawPath: string | null): ReviewRoute | null;

export interface PublicReviewInput {
  id: string;
  identity: string;
  strategy: ReviewStrategy;
  dossier: {
    identity: string;
    documents: {
      id: string;
      title: string;
      text: string;
      version: string;
      hash: string;
      length: number;
      provenance?: JsonValue;
      media?: PublicSourceMedia;
      /** SM5b: identities a stage result cites to reference pages of this original (never bytes). Present with `media`. */
      pageEvidence?: {
        policy: 'ht-visual-evidence/1';
        referenceKind: 'page-evidence';
        documentId: string;
        version: string;
        hash: string;
        mediaIdentity: string;
        bytesSha256: string;
        pageCount: number;
        pageMetadata: string;
      };
    }[];
  };
  context?: JsonValue;
}

export type ChangeImpactClaims =
  | {
      status: 'available';
      staleClaimIds: string[];
      /** Mechanical reuse only; never a semantic freshness certification. */
      unchangedClaimIds: string[];
      reasons: { [claimId: string]: InvalidationReason[] };
    }
  | { status: 'unavailable'; reason: string };

/** SM4a. Independent of the claim dimension. Every list is mechanical, never a freshness certification. */
export type InterpretationImpact =
  | {
      /** 'partial': the previous final stage was itself partial, so the lists may be incomplete. */
      status: 'available' | 'partial';
      previousStage: { taskId: string; role: string; state: string };
      /** Tracking is always rebuilt from the previous job's frozen input; a legacy record has no stored tracking. */
      trackingSource: 'rebuilt-from-frozen-input' | 'rebuilt-legacy-record';
      /** 'unavailable': claim staleness could not be propagated, so interpretations that refine claims are unverifiable. */
      upstreamClaimImpact: 'evaluated' | 'unavailable';
      /** Every retained interpretation id (valid ones, plus invalid ones under their label). */
      interpretationIds: string[];
      staleInterpretationIds: string[];
      /** No tracked source/context/upstream claim changed. Not "still true". */
      unchangedInterpretationIds: string[];
      /** Neither stale nor unchanged: structurally invalid before, or upstream claim impact unavailable. */
      unverifiableInterpretations: {
        interpretationId: string;
        reason: 'previous-interpretation-structure-invalid' | 'upstream-claim-impact-unavailable';
      }[];
      reasons: { [interpretationId: string]: InvalidationReason[] };
      mechanicalOnly: true;
    }
  | {
      status: 'unavailable';
      /** e.g. previous-final-stage-not-complete, previous-final-stage-missing, previous-final-result-unreadable,
       *  previous-interpretations-not-recorded (legacy, or the model returned none), previous-interpretations-malformed,
       *  previous-interpretation-tracking-invalid, previous-interpretation-tracking-rebuild-failed,
       *  change-impact-computation-failed. */
      reason: string;
    };

/**
 * Top-level status/reason/staleClaimIds/unchangedClaimIds/reasons are the claim dimension (unchanged
 * meaning). `interpretations` and `previousFinal` are absent on records stored before SM4a: absent means
 * "not evaluated", never "nothing stale".
 */
export type ChangeImpact = ChangeImpactClaims & {
  previousJobId?: string;
  previousFinal?: { taskId: string; role: string; state: string };
  interpretations?: InterpretationImpact;
};

export interface ReviewActive {
  /** A scheduler started through this HTTP layer is still running in THIS process. */
  scheduler: boolean;
  schedulerScope: 'this-process';
  action: 'run' | 'resume' | null;
  since: string | null;
  runningTaskIds: string[];
  cancelRequested: boolean;
  /** Last background failure code of this process (codes only). */
  lastFailure?: { action: string; code: string; at: string };
}

export interface ReviewEnvelope {
  job: EngineJobView;
  input: PublicReviewInput;
  active: ReviewActive;
  changeImpact?: ChangeImpact;
  /**
   * K16.3: revision candidates / reuse decision of the explicitly linked previous job. Always present.
   * Candidates are PENDING data (`currentOutput: 'pending'`, never accepted as current). 'not-committed' =
   * no verified private lineage record (an orphan after a failed commit, or a job created outside this API);
   * 'not-applicable' = an ordinary fresh job; 'unavailable' = a lineage record that predates this contract.
   */
  revision: PublicRevision;
  /**
   * K16.4a: present when the committed record declares an execution plan. 'verified' = the record, the plan
   * identity recomputed from it, this job and the plan frozen in the job agree (distinct from record integrity).
   */
  revisionRelation?: {
    status: 'verified' | 'revision-corrupt' | 'not-applicable' | 'plan-not-recorded' | 'plan-mismatch' | 'job-mismatch' | 'job-not-bound' | 'plan-corrupt';
    reason?: string;
  };
}

/**
 * K16.6: answer of POST /review-jobs/<id>/cancel when the cancellation WAS applied but the review view could not
 * be built afterwards (e.g. `lineage-corrupt`). HTTP 200. The cancellation is never blocked by, and never reported
 * as failed because of, the lineage; `envelope.part` says which part is unavailable. Nothing is fabricated.
 */
export interface ReviewCancelAcknowledgement {
  cancel: { schema: 'ht-cancel-ack/1'; applied: true; jobId: string; cancelRequested: boolean; jobState?: string };
  envelope: { available: false; part: 'lineage' | 'job-record' | 'unknown'; error: string; message: { es: string; en: string } };
}

export interface ReviewReadinessRefusal {
  status: number;
  error: string;
  message?: { es: string; en: string };
}

export interface ReviewHttpOptions {
  reviewEngineFactory?: (args: { cfg: object }) => Promise<ReviewEngine>;
  reviewReadiness?: () => Promise<ReviewReadinessRefusal | null> | ReviewReadinessRefusal | null;
  reviewDataDir?: string;
  reviewLineageDir?: string;
  ledgerPath?: string;
  rawDir?: string;
  providerDeps?: object;
  readLedger?: (path?: string) => object | null;
  log?: (fields: object) => void;
}

export interface ReviewHttp {
  handle(
    req: IncomingMessage,
    res: ServerResponse,
    info: { pathname: string | null; origin?: string | null; originAllowed?: boolean },
  ): Promise<boolean>;
  matchReviewRoute: typeof matchReviewRoute;
}

export function createReviewHttp(cfg: object, options?: ReviewHttpOptions): ReviewHttp;

export function buildProductionReviewEngine(
  cfg: object,
  options: { dataRoot: string; ledgerPath?: string; rawDir?: string; providerDeps?: object; env?: { [k: string]: string | undefined } },
): Promise<ReviewEngine>;
