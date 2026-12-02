import type { Dossier } from './source-dossier.mjs';
import type { ClaimGraph, InterpretationTracking } from './claim-graph.mjs';
import type { InterpretationValidation } from './interpretation.mjs';
import type { ApplicabilityRecord } from './applicability.mjs';
import type { ProviderAttempt, StageIssue, StageProvider, ProviderMessage } from './review-stage.mjs';
import type { VisualEvidenceRecord } from './visual-evidence.mjs';

export const GLOBAL_STAGE: 'global-review';
export const DEFAULT_PROCEDURE_PATH: string;

export interface ProcedureMeta {
  id: string;
  version: string;
  /** SHA-256 hex of the procedure file bytes. */
  contentHash: string;
  /**
   * K16.5: present only when approved runtime procedures were composed into this stage's procedure message.
   * id/version/contentHash stay those of the general procedure file; the composition lists what was added.
   */
  composition?: import('./runtime-procedures.mjs').ProcedureComposition | null;
}

export type LoadProcedureResult =
  | { ok: true; procedure: { id: string; version: string; instructions: string }; meta: ProcedureMeta }
  | { ok: false; code: 'procedure-missing' | 'procedure-unavailable' | 'procedure-malformed'; message: string };

/** Validates the exact bytes of one procedure file in memory. Never throws; touches no file. */
export function parseProcedureBytes(raw: Uint8Array): LoadProcedureResult;
export function loadProcedure(procedurePath: string): Promise<LoadProcedureResult>;

export interface DocumentMapEntry {
  documentId: string;
  version: string;
  hash: string;
  coverage: 'examined' | 'unknown';
  [key: string]: unknown;
}

export interface GlobalReviewResult {
  status: 'complete' | 'partial' | 'incomplete' | 'failed';
  stage: 'global-review';
  procedure: ProcedureMeta | null;
  /** Only structurally valid entries matching supplied identities. */
  documentMap: DocumentMapEntry[];
  /** SM1, present only when the model returned `interpretations`: exactly as received. */
  interpretations?: { [key: string]: unknown }[];
  /** SM1: host structure-only validation, separate from the model's own assessments. */
  interpretationValidation?: InterpretationValidation;
  /** SM1: source/claim tracking of the structurally valid interpretations (null if not buildable). */
  interpretationTracking?: InterpretationTracking | null;
  /** SM4a: links between supplied / unknown / conflicting context and retained scenarios and questions (structure only; null if not buildable). */
  interpretationApplicability?: ApplicabilityRecord | null;
  /** All claims as received (unknown fields kept), including unverified ones. */
  claims: { [key: string]: unknown }[];
  tasks: unknown[];
  missingSources: unknown[];
  verifiedClaimIds: string[];
  unverifiedClaimIds: string[];
  /** Present only when every claim validated through the claim graph. */
  claimGraph: ClaimGraph | null;
  /** Unknown top-level output fields, retained. */
  extra: { [key: string]: unknown };
  /** SM5b: page evidence this stage retained (identities and statuses only). Absent for a text-only dossier that cites no page. */
  visualEvidence?: VisualEvidenceRecord;
  truncated: boolean;
  toolRounds: number;
  providerCalls: number;
  toolTranscript: ProviderMessage[];
  /** Provider-reported usage/request ids/retention/outcome, only when reported. */
  providerAttempts?: ProviderAttempt[];
  issues: StageIssue[];
  error?: { [key: string]: unknown };
}

export function runGlobalReview(args: {
  dossier: Dossier;
  context?: unknown;
  procedurePath: string;
  provider: StageProvider;
  maxToolRounds?: number;
  signal?: AbortSignal;
}): Promise<GlobalReviewResult>;
