import type { Dossier } from './source-dossier.mjs';
import type { ClaimGraph, ClaimInput, InterpretationTracking } from './claim-graph.mjs';
import type { InterpretationValidation } from './interpretation.mjs';
import type { ApplicabilityRecord } from './applicability.mjs';
import type { AssessmentCoverage, AssessmentProvenanceEntry, AssessmentValidation } from './semantic-assessment.mjs';
import type { ProcedureMeta } from './global-reader.mjs';
import type { ProviderAttempt, ProviderMessage, StageIssue, StageProvider } from './review-stage.mjs';
import type { VisualEvidenceRecord } from './visual-evidence.mjs';
import type { Obligation, ObligationContinuity, ObligationInputSummary } from './review-obligations.mjs';

export const SPECIALIST_STAGE: 'directed-specialist';
export const OMISSION_STAGE: 'directed-omission';
export const CHALLENGE_STAGE: 'directed-challenge';
export const RECONCILIATION_STAGE: 'directed-reconciliation';
export const ADVISER_STAGE: 'adviser';
export const EXECUTOR_STAGE: 'executor';
export const INVENTORY_STAGE: 'directed-inventory';
/** K16.4c: validation of earlier directed work against the CURRENT sources. */
export const WORK_REUSE_STAGE: 'directed-work-reuse';
export const WORK_REUSE_PROCEDURE_PATH: string;
export const INVENTORY_PROCEDURE_PATH: string;
export const SPECIALIST_PROCEDURE_PATH: string;
export const OMISSION_PROCEDURE_PATH: string;
export const CHALLENGE_PROCEDURE_PATH: string;
export const RECONCILIATION_PROCEDURE_PATH: string;
export const ADVISER_PROCEDURE_PATH: string;
export const EXECUTOR_PROCEDURE_PATH: string;

export type DirectedStage =
  | typeof SPECIALIST_STAGE
  | typeof OMISSION_STAGE
  | typeof CHALLENGE_STAGE
  | typeof RECONCILIATION_STAGE
  | typeof ADVISER_STAGE
  | typeof EXECUTOR_STAGE
  | typeof INVENTORY_STAGE
  | typeof WORK_REUSE_STAGE;

export interface Dispute {
  id: string;
  claimId?: string;
  /** An effective interpretation the dispute concerns (separate id namespace from claims). */
  interpretationId?: string;
  status?: string;
  counterEvidence?: unknown[];
  supportingEvidence?: unknown[];
  alternatives?: unknown[];
  /**
   * Reconciliation only. Present when the host re-attached verified input counterevidence the model-returned
   * dispute omitted (unresolved dispute, same id, no sourced resolution). The carried entries are appended to
   * `counterEvidence` unchanged, after the model's own entries.
   */
  hostCarriedCounterEvidence?: {
    by: 'host';
    stage: 'directed-reconciliation';
    source: 'input-history';
    count: number;
    evidenceKeys: string[];
    note: string;
  };
  [key: string]: unknown;
}

export interface DirectedInputProvenance {
  dossierIdentity?: string;
  documents: { documentId: string; version: string; hash: string }[];
  /** Digest of the user context, or null when none was supplied. */
  contextDigest: string | null;
  stageInputs: { name: string; digest: string }[];
}

export interface DirectedComparison {
  /** Entries as the model returned them (observationId, relation, claimIds?, interpretationIds?, ...). */
  entries: { [key: string]: unknown }[];
  accountedObservationIds: string[];
  unaccountedObservationIds: string[];
  invalidEntryIndexes: number[];
  allObservationsAddressed: boolean;
  /** A match is neither correctness nor proof of exhaustive coverage. */
  note: string;
}

export interface DirectedInventoryInput {
  /** 'complete' only when the retained inventory was technically complete; anything else makes the comparison partial. */
  status: string;
  digest?: string | null;
  observations: { [key: string]: unknown }[];
  [key: string]: unknown;
}

export interface DirectedResult {
  /** 'complete' is technical completeness only, never semantic truth. */
  status: 'complete' | 'partial' | 'incomplete' | 'failed';
  stage: DirectedStage;
  procedure: ProcedureMeta | null;
  /** Claims as received (unknown fields kept), including unverified ones. */
  claims: { [key: string]: unknown }[];
  disputes: Dispute[];
  missingPremises: unknown[];
  verifiedClaimIds: string[];
  unverifiedClaimIds: string[];
  unverifiedDisputeIds: string[];
  /** Disputes whose target is an interpretation (identity checked only); the dispute itself is unchanged. */
  disputeTargets?: { disputeId: string; kind: 'interpretation'; id: string; via: 'claimId' | 'interpretationId' }[];
  /** Reconcile only: bare-string dispute ids honored by exact identity as carried-by-reference (model-attributed, structure only). */
  disputeReferences?: { id: string; inputIndexes: number[]; mappedTo: 'carryOver.disputes'; attribution: { producer: 'model' }; verification: { structure: 'valid'; checked: string[]; semantic: 'not-evaluated' } }[];
  /** Citations the host completed or expanded from compact references (see evidence-refs.mjs). */
  evidenceReferences?: import('./evidence-refs.mjs').EvidenceReferenceRecord;
  /** Present only when every claim validated through the claim graph. */
  claimGraph: ClaimGraph | null;
  /** Unknown top-level output fields, retained. */
  extra: { [key: string]: unknown };
  /** SM5b: page evidence this stage retained (identities and statuses only). Absent for a text-only dossier that cites no page. */
  visualEvidence?: VisualEvidenceRecord;
  input: DirectedInputProvenance | null;
  /** Reconciliation only: provenance of the supplied challenge. */
  challenge?: { status: unknown; procedure: unknown; digest: string };
  /** Reconciliation only: the model's explicit sourced resolutions, as received. */
  resolutions?: unknown;
  /** Adviser only: the structured advice as received. Not a verified claim. */
  advice?: unknown[];
  /** Reconciliation only: the normalized claims/disputes/premises that came in. */
  inputHistory?: { claims: unknown[]; disputes: unknown[]; missingPremises: unknown[]; interpretations?: unknown[]; assessments?: unknown[]; obligations?: Obligation[] };
  /** K16.2, omission/challenge/reconciliation: compact record of the obligations this stage was given (refs + digest). */
  obligationInput?: ObligationInputSummary;
  /**
   * K16.2, reconciliation only. Per-obligation state computed from what the final output actually
   * contains: carried-verbatim, linked / superseded / resolved (model-attributed; the host verified only
   * that references exist and spans resolve), or retained as unlinked / link-invalid / declared-unresolved /
   * retained-with-owner / host-carried. 'Unlinked' is uncertain linkage, never demonstrated loss.
   */
  obligationContinuity?: ObligationContinuity;
  /** K16.2, reconciliation only: the model's continuity entries, as received. */
  continuity?: unknown;
  /** Reconciliation compact reply: what the host copied from earlier validated input because the reconciler named it (model-attributed, not a verification). */
  carryOver?: {
    attribution: { producer: 'model'; stage: string };
    hostCopied: { claims: string[]; disputes: string[]; interpretations: string[]; assessments: { targetKind: string; targetId: string }[]; missingPremises: string[] };
    note: string;
  };
  /** SM1, claim-producing and reconciliation stages, present only when the model returned (or reconciliation retained) interpretations. As received. */
  interpretations?: { [key: string]: unknown }[];
  /** SM1: host structure-only validation, separate from the model's own assessments. */
  interpretationValidation?: InterpretationValidation;
  /** SM1: source/claim tracking of the structurally valid interpretations (null if not buildable). */
  interpretationTracking?: InterpretationTracking | null;
  /** SM4a: links between supplied / unknown / conflicting context and retained scenarios and questions (structure only; null if not buildable). */
  interpretationApplicability?: ApplicabilityRecord | null;
  /**
   * SM2, challenge and reconciliation only. Model-attributed per-target judgments (verbatim, incl.
   * ones the host found malformed), the host's structure-only validation, which targets actually got a
   * valid assessment, and who produced each (own vs inherited, with the verdict it revises).
   * Technical `status` says nothing about this: read `assessmentCoverage.semanticCoverage`.
   */
  assessments?: { [key: string]: unknown }[];
  assessmentValidation?: AssessmentValidation;
  assessmentCoverage?: AssessmentCoverage;
  assessmentProvenance?: AssessmentProvenanceEntry[];
  /**
   * K16.4c, work-reuse stage only: the model's explicit per-target decisions as received, and the host's
   * structure-and-source-span validation of each (`decisionValidation.items[i]` describes `decisions[i]`).
   * A valid approval is a model attribution, never a certified equivalence.
   */
  decisions?: { [key: string]: unknown }[];
  decisionValidation?: {
    items: { index: number; targetTaskId: string | null; priorWorkId: string | null; verdict: string | null; structure: 'valid' | 'invalid'; issues: string[] }[];
    approvedTargetIds: string[];
    undecidedTargetIds: string[];
    note: string;
  };
  /** SM3 inventory only: claim-shaped, source-verified observations, kept apart from every finding list. */
  observations?: { [key: string]: unknown }[];
  verifiedObservationIds?: string[];
  unverifiedObservationIds?: string[];
  /** Observations whose statement arrived as `claim` and was renamed to `assertion` before the usual source checks. */
  observationNormalizations?: { id: string; from: 'claim'; to: 'assertion'; reason: 'observation-statement-alias' }[];
  /** Context reference paths of INPUT interpretations rewritten from the carrier form (same rule as the producing stage). */
  inputContextRefNormalizations?: import('./interpretation.mjs').ContextRefNormalization[];
  /** SM3 omission/comparison only, when an inventory was supplied: structure-only check of the model's comparison. */
  comparison?: DirectedComparison;
  /** SM3 omission only: whether a blind inventory took part in this comparison. */
  blindReview?: {
    performed: boolean;
    reason?: 'no-inventory-supplied' | 'inventory-malformed';
    inventoryStatus?: string;
    independentInventoryComplete?: boolean;
    digest?: string | null;
  };
  /**
   * Reconciliation only, when `ruleCandidates` were supplied: what was handed to the reconciler as the
   * `rule_counterpart_candidates` stage input (identities and digest, never a judgment). `dispatched` is false when
   * the stage never reached the provider.
   */
  ruleCandidatesInput?: { name: string; digest: string; candidateIds: string[]; propositionRefs: string[]; dispatched: boolean };
  /** Reconciliation only: the reconciler's relation judgments for those candidates, as received (attributed to the model). */
  ruleRelations?: unknown[];
  /** Host structure-and-citations check of `ruleRelations` (same shape as the later relation stage). */
  ruleRelationValidation?: ReturnType<typeof import('./relation-review.mjs').validateRelations>['relationValidation'];
  ruleRelationCoverage?: ReturnType<typeof import('./relation-review.mjs').validateRelations>['relationCoverage'];
  /** Host findings about the relation part only. Kept apart from `issues`: they never make the final reading partial. */
  ruleRelationIssues?: StageIssue[];
  ruleVisualEvidence?: VisualEvidenceRecord;
  truncated: boolean;
  toolRounds: number;
  providerCalls: number;
  toolTranscript: ProviderMessage[];
  /** Provider-reported usage/request ids/retention/outcome, only when reported. */
  providerAttempts?: ProviderAttempt[];
  issues: StageIssue[];
  error?: { [key: string]: unknown };
}

interface StageArgs {
  dossier: Dossier;
  context?: unknown;
  procedurePath?: string;
  provider: StageProvider;
  maxToolRounds?: number;
  signal?: AbortSignal;
}

export function runSpecialist(
  args: StageArgs & {
    task: unknown;
    /**
     * K16.5: approved runtime procedures chosen by the engine from the frozen catalog. Each is read from `path`
     * (a frozen snapshot file, never a source- or model-supplied path), checked against `contentHash` when given,
     * and composed into the procedure message after the general specialist procedure. Any failure to read or match
     * one stops the stage before a provider call. Absent or empty = the general procedure alone.
     */
    skills?: readonly { id: string; path: string; contentHash?: string }[];
  },
): Promise<DirectedResult>;
export function runAdviser(args: StageArgs): Promise<DirectedResult>;
export function runExecutor(args: StageArgs & { advice: { [key: string]: unknown } }): Promise<DirectedResult>;
export function runOmissionReview(
  args: StageArgs & {
    claims: readonly ClaimInput[];
    /** SM1 interpretations of the earlier claims, sent as DATA when non-empty. */
    interpretations?: readonly { [key: string]: unknown }[];
    /** SM3: the retained blind inventory; makes this call the comparison phase. */
    inventory?: DirectedInventoryInput;
    /** K16.2: obligations recorded by earlier stages, sent as DATA when non-empty (this stage is not the blind inventory). */
    obligations?: readonly Obligation[];
  },
): Promise<DirectedResult>;
/**
 * SM3 blind inventory: procedure + complete originals + separate context + own tool rounds only.
 * Any other field in `args` is ignored and never reaches the provider.
 */
export function runInventory(args: StageArgs): Promise<DirectedResult>;
/**
 * K16.4c: asks the CURRENT sources whether eligible earlier directed work covers a materially equivalent
 * current question and purpose, for every target in one call. Never given to the global reader or the blind
 * inventory. See work-reuse.mjs for the decision contract.
 */
export function runWorkReuseReview(
  args: StageArgs & {
    targets: readonly { taskId: string; [key: string]: unknown }[];
    priorWork: readonly { workId: string; eligible?: boolean; [key: string]: unknown }[];
    scope: unknown;
  },
): Promise<DirectedResult>;
export function runChallengeReview(
  args: StageArgs & {
    claims: readonly ClaimInput[];
    /** SM2: effective interpretations to assess next to the claims (sent as DATA when non-empty). */
    interpretations?: readonly { [key: string]: unknown }[];
    /** SM2: engine merge records ({claimId, taskId}); tag each target with the task that produced it. */
    claimOrigins?: readonly { [key: string]: unknown }[];
    interpretationOrigins?: readonly { [key: string]: unknown }[];
    /** K16.2: obligations recorded by earlier stages, sent as DATA when non-empty. */
    obligations?: readonly Obligation[];
  },
): Promise<DirectedResult>;
export function reconcileReview(
  args: StageArgs & {
    claims: readonly ClaimInput[];
    /** SM1: earlier interpretations, sent as DATA when non-empty; unresolved ones are retained. */
    interpretations?: readonly { [key: string]: unknown }[];
    /** K16.2: the engine's obligation ledger; merged with what is derived from the other inputs. */
    obligations?: readonly Obligation[];
    /** Typed `rule_counterpart_candidates` input from prepareAnchorWork; sent as DATA only when it has candidates. */
    ruleCandidates?: { propositions: { ref: string; [key: string]: unknown }[]; candidates: { candidateId: string; [key: string]: unknown }[]; [key: string]: unknown };
    challenge: DirectedResult | (Partial<DirectedResult> & { [key: string]: unknown });
  },
): Promise<DirectedResult>;

/** Renames an observation's `claim` string to `assertion` when `assertion` is absent; a differing pair is reported, never merged. */
export function normalizeObservationAliases(
  observations: unknown,
  issues: StageIssue[],
  codePrefix?: string,
): { observations: unknown; normalizations: { id: string; from: 'claim'; to: 'assertion'; reason: 'observation-statement-alias' }[] };
