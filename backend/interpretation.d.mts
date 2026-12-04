import type { Dossier, SourceSpan } from './source-dossier.mjs';
import type { StageIssue } from './review-stage.mjs';
import type { ApplicabilityQuestion, ApplicabilityScenario } from './applicability.mjs';
import type { PageEvidenceInput } from './visual-evidence.mjs';

export const INTERPRETATION_SCHEMA: 'ht-interpretation/1';
export const INTERPRETATION_VALIDATION_SCHEMA: 'ht-interpretation-validation/1';

/** A verbatim source span, or (SM5b) attributable page evidence from the original PDF bytes. */
export type EvidenceEntry = SourceSpan | PageEvidenceInput;

/** Model-authored. Unknown fields are kept verbatim. See interpretation.mjs for the full contract. */
export interface InterpretationInput {
  id: string;
  summary: string;
  possibleEffect?: string;
  claimIds?: string[];
  provision: { evidence: EvidenceEntry[]; actor?: unknown; action?: unknown; note?: unknown; [key: string]: unknown };
  qualifiers?: { id?: string; kind: string; relatesTo?: string[]; evidence?: EvidenceEntry[]; status?: string; materiality?: unknown; [key: string]: unknown }[];
  distinctions?: { category: string; description: string; evidence?: EvidenceEntry[]; [key: string]: unknown }[];
  alternativeReadings?: { summary: string; evidence?: EvidenceEntry[]; [key: string]: unknown }[];
  unresolved?: { description: string; kind?: string; evidence?: EvidenceEntry[]; [key: string]: unknown }[];
  counterEvidence?: EvidenceEntry[];
  /** SM4a: scenarios tied to source evidence and to supplied / unknown / conflicting user context. */
  applicability?: ApplicabilityScenario[];
  /** SM4a: optional non-blocking questions naming the scenarios an answer would distinguish. */
  questions?: ApplicabilityQuestion[];
  /** Model-attributed; never produced or altered by the host. */
  assessment?: { [key: string]: unknown };
  [key: string]: unknown;
}

export interface ContextRefNormalization {
  interpretationId: string;
  scenarioId: string;
  refIndex: number;
  /** Carrier-form path as the model wrote it (for example /value/explanation). */
  from: string;
  /** Canonical path into the supplied context (for example /explanation). */
  to: string;
  reason: 'context-carrier-path';
}

export interface InterpretationValidationItem {
  /** Position in the received list. */
  index: number;
  id: string;
  structure: 'valid' | 'invalid';
  issues: StageIssue[];
  /** Host-detected broken references (claim ids, qualifier relations). */
  unresolvedReferences: { kind: 'claim' | 'qualifier'; ref: string }[];
  sourceDocumentIds: string[];
  contextRefNormalizations?: ContextRefNormalization[];
}

export interface InterpretationValidation {
  schema: typeof INTERPRETATION_VALIDATION_SCHEMA;
  /** Shape, identities, referenced ids and evidence entries (spans / page evidence) only. Never semantic truth. */
  scope: 'structure-only';
  semantic: string;
  items: InterpretationValidationItem[];
  validIds: string[];
  invalidIds: string[];
  /** Context reference paths rewritten from the message-carrier form, each only because its exact quote occurs there. */
  contextRefNormalizations: ContextRefNormalization[];
}

/** Every evidence entry (span or page evidence) the interpretation carries, with its location. */
export function collectEvidenceSpans(interpretation: unknown): { path: string; span: unknown }[];

export function validateInterpretations(
  dossier: Dossier,
  interpretations: unknown,
  /** `context` is the separately supplied user context (undefined = none); applicability refs are checked against it. */
  options?: { knownClaimIds?: Set<string>; context?: unknown },
): { interpretations: { [key: string]: unknown }[]; validation: InterpretationValidation; issues: StageIssue[] };
