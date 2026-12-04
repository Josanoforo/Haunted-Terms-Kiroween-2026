import type { Dossier } from './source-dossier.mjs';
import type { ProviderAttempt, ProviderMessage, StageIssue, StageProvider } from './review-stage.mjs';
import type { ProcedureMeta } from './global-reader.mjs';
import type { Proposition, PropositionLedger } from './propositions.mjs';
import type { CandidateReference, ReferenceLink, ReferenceOrigin, ReferenceReason, RejectedDestination, RequiredVersion, RetrievalTrace, RetrievedCandidate, VersionCheck } from './retrieval.mjs';
import type { VisualEvidenceRecord } from './visual-evidence.mjs';

export const RELATION_STAGE: 'directed-relations';
export const RELATION_POLICY_ID: 'ht-relations/2';
/** Name of the typed stage_input the provider receives. */
export const RELATION_INPUT_NAME: 'relation_candidates';
export const RELATION_PROCEDURE_PATH: string;
export const RELATION_REPAIR_POLICY_ID: 'ht-relation-repair/1';
/** Name of the typed stage_input carrying the single correction feedback. */
export const RELATION_REPAIR_INPUT_NAME: 'relation_repair';
export const RELATION_KINDS: readonly ['exception', 'limitation', 'different-scope', 'unrelated', 'uncertain'];
export const SCOPE_VERDICTS: readonly ['same', 'different', 'unclear'];

export type RelationPresentation = 'linked' | 'linked-with-conditions' | 'not-linked' | 'uncertain' | 'rejected-structure';

/**
 * Which retrieved pair a judgment actually consumed, from identity and offsets only (never from meaning).
 * bound: every named candidate was cited; partly-bound: some; unbound: a candidate was named but none was cited
 * (a linking presentation is lowered to `uncertain` and the candidate stays not evaluated); not-from-candidate: no
 * candidate was named, so the link is the model's own finding beyond the retrieved pair (kept, provenance unverified).
 */
export interface RelationProvenance {
  state: 'bound' | 'partly-bound' | 'unbound' | 'not-from-candidate';
  scope: 'identity-and-offsets-only';
  candidates: {
    candidateId: string;
    counterpart: 'overlaps-candidate-passage' | 'does-not-overlap-candidate-passage' | 'no-citation';
    rule: 'overlaps-asking-proposition' | 'does-not-overlap-asking-proposition' | 'no-citation';
    bound: boolean;
  }[];
  ruleProposition: PropositionBinding;
  counterpartProposition: PropositionBinding;
}
export type PropositionBinding =
  | 'no-reference'
  | 'unknown-reference'
  | 'proposition-has-no-citation'
  | 'side-has-no-citation'
  | 'cited-text-overlaps-proposition'
  | 'cited-text-elsewhere';

/** The typed `relation_candidates` value handed to the provider (DATA). */
export interface RelationStageInput {
  policy: 'ht-relations/2';
  propositions: {
    ref: string;
    origin: { taskId: string; role: string; kind: string };
    attribution: 'model-reading';
    anchored: boolean;
    statement: string;
    actor: { text: string | null; evidence: unknown[] }[];
    scope: { text: string | null; evidence: unknown[] }[];
    conditions: { text: string | null; evidence: unknown[] }[];
    exceptions: { text: string | null; evidence: unknown[] }[];
    evidence: unknown[];
    counterEvidence: unknown[];
  }[];
  candidates: {
    candidateId: string;
    ruleRef: string;
    passage: RetrievedCandidate['passage'];
    cues: string[];
    matchedTerms: string[];
    lane: 'reference' | 'lexical';
    viaReference: CandidateReference[];
    citedByPropositions: string[];
  }[];
  retrieval: {
    method: string;
    semantics: string;
    limits: unknown;
    selection: unknown;
    references: {
      edgeCount: number;
      resolved: number;
      ambiguous: number;
      unresolved: number;
      edges: {
        edgeId: string;
        propositionRef: string;
        label: string;
        referenceKind: 'part-label' | 'document-title-name';
        origin: ReferenceOrigin;
        requiredVersion: RequiredVersion | null;
        link: ReferenceLink;
        resolution: 'single' | 'ambiguous' | 'unresolved';
        reason: ReferenceReason | null;
        destinationsFound: number;
        destinations: { kind: 'document-title' | 'heading'; documentId: string; title: string; version: string; hash: string; versionCheck: VersionCheck | null }[];
        rejectedDestinationsCount: number;
        rejectedDestinations: RejectedDestination[];
        candidatesSelected: number;
      }[];
    };
    digest: string;
  };
  note: string;
}

export interface RelationWork {
  ledger: PropositionLedger;
  retrieval: { policy: string; candidates: RetrievedCandidate[]; trace: RetrievalTrace };
  candidates: RetrievedCandidate[];
  /** null when nothing was retrieved: then no provider request is made and the review is recorded as not evaluated. */
  input: RelationStageInput | null;
  inputDigest: string | null;
  /** Why there is no input: 'no-anchored-propositions' | 'no-candidate-passages-retrieved' (null when there is one). */
  reason: string | null;
  /** The retained `relationInput` of the task record (what was read, retrieved and sent). */
  record: { [key: string]: unknown };
}

/** Proposition ledger -> candidate retrieval -> typed input. Deterministic, no provider call. */
export function prepareRelationWork(args: { dossier: Dossier; results: { [taskId: string]: unknown } }): RelationWork;

export const ANCHOR_POLICY_ID: 'ht-rule-anchors/1';
/** Name of the typed stage_input the reconciliation receives when it has candidate counterparts to consider. */
export const ANCHOR_INPUT_NAME: 'rule_counterpart_candidates';

export interface AnchorSelection {
  /** Every proposition ref built from the inventory observations (inventory order). */
  refs: string[];
  /** Anchors actually used as retrieval queries. */
  included: { ref: string; itemId: string | null; resolvedSpans: number }[];
  /**
   * Anchors not used, with the reason: 'beyond-query-limit' | 'no-resolved-citation' | 'page-evidence-only' | 'not-queried',
   * or (ref null) an observation that was not usable: 'not-an-object' | 'no-statement'.
   */
  excluded: { ref: string | null; itemId: string | null; index?: number; resolvedSpans?: number; reason: string }[];
  omittedByPropositionLimit: number;
  skippedByQueryLimit: string[];
}

export interface AnchorWork {
  ledger: PropositionLedger | null;
  retrieval: { policy: string; candidates: RetrievedCandidate[]; trace: RetrievalTrace } | null;
  candidates: RetrievedCandidate[];
  /** null when there is nothing to send to the reconciliation (the record then says why). */
  input: (Omit<RelationStageInput, 'policy'> & { policy: typeof ANCHOR_POLICY_ID; anchorSource: { [key: string]: unknown } }) | null;
  inputDigest: string | null;
  /** 'no-inventory' | 'inventory-has-no-observations' | 'no-anchored-propositions' | 'no-candidate-passages-retrieved' (null when there is an input). */
  reason: string | null;
  record: { [key: string]: unknown };
  anchors?: AnchorSelection;
  source?: { [key: string]: unknown };
}

/**
 * Anchors from the retained blind inventory's observations and their re-verified evidence, and the candidate
 * counterparts retrieved for them. Reads only `results.inventory`. Deterministic, no provider call.
 */
export function prepareAnchorWork(args: { dossier: Dossier; results: { [taskId: string]: unknown }; inventoryComplete?: boolean }): AnchorWork;

export interface RelationValidationItem {
  index: number;
  id: string | null;
  kind: string | null;
  scopeVerdict: 'same' | 'different' | 'unclear' | null;
  abstained: boolean;
  conditionCount: number;
  ruleRefKnown: boolean | null;
  counterpartRefKnown: boolean | null;
  candidateIdsKnown: boolean | null;
  /** Candidate ids the relation named and that were supplied (a pointer, not proof of consumption). */
  namedCandidateIds: string[];
  /** Only the named candidates whose passage the relation's counterpart citation overlaps and whose asking proposition the rule citation overlaps. */
  judgedCandidateIds: string[];
  /** null when the relation is not an object. */
  provenance: RelationProvenance | null;
  evidence: { resolved: number; unresolved: number };
  conflictsWith?: (string | null)[];
  /** Host structure check of THIS relation; says nothing about whether the model's judgment is right. */
  structure: 'valid' | 'invalid';
  presentation: RelationPresentation;
  issues: StageIssue[];
}

export function validateRelations(
  dossier: Dossier,
  out: { [key: string]: unknown },
  supplied: { propositions: { ref: string }[]; candidates: { candidateId: string }[] },
  stageIssues: StageIssue[],
): {
  relations: unknown[];
  relationValidation: { scope: 'structure-and-citations-only'; note: string; items: RelationValidationItem[] };
  relationCoverage: {
    candidates: { total: number; ids: string[] };
    judged: string[];
    skipped: { candidateId: string; reason: string }[];
    /** Candidates a relation NAMED but did not cite (not credited as judged; they stay in `unaccounted`). */
    unverifiedLinks: { relationId: string | null; candidateId: string; counterpart: string; rule: string }[];
    unaccounted: string[];
    state: 'all-accounted' | 'some-not-evaluated';
  };
};

export interface RelationReviewResult {
  status: 'complete' | 'partial' | 'incomplete' | 'failed';
  stage: 'directed-relations';
  procedure: ProcedureMeta | null;
  /** As received from the model (unknown fields kept). */
  relations: unknown[];
  relationValidation: ReturnType<typeof validateRelations>['relationValidation'] | null;
  relationCoverage: ReturnType<typeof validateRelations>['relationCoverage'] | null;
  missingPremises: unknown[];
  extra: { [key: string]: unknown };
  visualEvidence?: VisualEvidenceRecord;
  /** Citations the host completed or expanded from compact references (see evidence-refs.mjs). */
  evidenceReferences?: import('./evidence-refs.mjs').EvidenceReferenceRecord;
  /** Present only when the one bounded correction request was made: why, what the first reply failed, and the outcome. */
  relationRepair?: {
    policy: 'ht-relation-repair/1';
    attempted: true;
    outcome: 'repaired' | 'still-invalid' | 'not-repaired' | 'failed';
    reason?: string;
    trigger: string[];
    calls?: number;
    initial: { issues: StageIssue[]; issueCount: number; relationCoverage: { state: string; unaccounted: string[]; unverifiedLinks: unknown[] }; relations: { id: string | null; kind: string | null; structure: string; presentation: string; candidates: string[]; conflictsWith?: (string | null)[] }[] };
    request: { address: string[]; kept: (string | null)[]; settled: number };
    evidenceReferences?: import('./evidence-refs.mjs').EvidenceReferenceRecord;
  };
  truncated: boolean;
  toolRounds: number;
  providerCalls: number;
  toolTranscript: ProviderMessage[];
  providerAttempts?: ProviderAttempt[];
  issues: StageIssue[];
  error?: { [key: string]: unknown };
}

export function runRelationReview(args: {
  dossier: Dossier;
  context?: unknown;
  procedurePath?: string;
  provider: StageProvider;
  maxToolRounds?: number;
  signal?: AbortSignal;
  input: RelationStageInput;
  /** Default true. false disables the single correction request. */
  allowRepair?: boolean;
}): Promise<RelationReviewResult>;

export type { Proposition };
