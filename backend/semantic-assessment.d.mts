import type { Dossier } from './source-dossier.mjs';
import type { StageIssue } from './review-stage.mjs';

export const ASSESSMENT_VALIDATION_SCHEMA: 'ht-claim-assessment-validation/1';
export const ASSESSMENT_COVERAGE_SCHEMA: 'ht-assessment-coverage/1';
export const ASSESSMENT_VERDICTS: readonly ['source-supported', 'supported-under-conditions', 'contradicted', 'indeterminate'];
export const ASSESSMENT_TARGET_KINDS: readonly ['claim', 'interpretation'];

export type AssessmentVerdict = 'source-supported' | 'supported-under-conditions' | 'contradicted' | 'indeterminate';
export type AssessmentTargetKind = 'claim' | 'interpretation';

/** Model-authored; unknown fields are kept verbatim. Verdicts are model-attributed judgments. */
export interface AssessmentInput {
  targetKind: AssessmentTargetKind;
  targetId: string;
  verdict: AssessmentVerdict;
  explanation: string;
  evidence?: unknown[];
  counterEvidence?: unknown[];
  conditions?: { description: string; evidence?: unknown[]; [key: string]: unknown }[];
  alternativeReadings?: { summary: string; evidence?: unknown[]; [key: string]: unknown }[];
  missingPremises?: unknown[];
  checks?: { [key: string]: string | { note?: string; evidence?: unknown[]; [key: string]: unknown } };
  [key: string]: unknown;
}

export interface AssessmentTarget {
  kind: AssessmentTargetKind;
  id: string;
  /** Engine task that produced the item, when origins were supplied. */
  producedBy?: string;
}

export interface AssessmentValidationItem {
  index: number;
  targetKind: string | null;
  targetId: string | null;
  structure: 'valid' | 'invalid';
  issues: StageIssue[];
  sourceDocumentIds: string[];
}

export interface AssessmentValidation {
  schema: typeof ASSESSMENT_VALIDATION_SCHEMA;
  scope: 'structure-only';
  semantic: string;
  items: AssessmentValidationItem[];
}

export type AssessmentTargetState = 'assessed' | 'unassessed' | 'invalid' | 'conflicting' | 'unavailable';

/**
 * `semanticCoverage`: 'complete' = every target has a structurally valid assessment (NOT that the
 * verdicts are right); 'partial' / 'none' = some / no target has one; 'unavailable' = the producing
 * stage did not complete; 'no-targets'; 'unassessed' = a legacy / global-only record with no review.
 */
export interface AssessmentCoverage {
  schema: typeof ASSESSMENT_COVERAGE_SCHEMA;
  scope: 'target-identity-and-shape-only';
  semantic: string;
  producer?: { stage: string; procedure: unknown };
  semanticCoverage: 'complete' | 'partial' | 'none' | 'unavailable' | 'no-targets' | 'unassessed';
  counts: {
    targets: number | null;
    assessed?: number;
    unassessed?: number;
    invalid?: number;
    conflicting?: number;
    unavailable?: number;
    byVerdict?: { [verdict: string]: number };
  };
  targets: (AssessmentTarget & { state: AssessmentTargetState; assessmentIndex?: number; verdict?: string })[];
  unknownTargets: { index: number; targetKind: string | null; targetId: string | null }[];
  unavailableReason?: string;
  reason?: string;
}

export interface AssessmentProvenanceEntry {
  index: number;
  targetKind: string | null;
  targetId: string | null;
  origin: 'own' | 'inherited';
  producer: { stage: string; procedure: unknown } | null;
  /** Present when this stage's verdict differs from the inherited one. */
  revises?: { producer: unknown; verdict: unknown; sourced: boolean };
}

export function buildAssessmentTargets(input?: {
  claims?: unknown;
  interpretations?: unknown;
  claimOrigins?: unknown;
  interpretationOrigins?: unknown;
}): AssessmentTarget[];

export function collectAssessmentSpans(assessment: unknown): { path: string; span: unknown }[];

export function validateAssessments(
  dossier: Dossier,
  assessments: unknown,
  options?: { targets?: AssessmentTarget[] },
): { assessments: { [key: string]: unknown }[]; validation: AssessmentValidation; issues: StageIssue[] };

export function computeAssessmentCoverage(args: {
  targets: AssessmentTarget[];
  assessments: unknown[];
  validation: { items: AssessmentValidationItem[] };
  producer?: { stage: string; procedure: unknown };
  unavailable?: string;
}): AssessmentCoverage;

export function unavailableAssessmentCoverage(
  targets: AssessmentTarget[],
  reason: string,
  producer?: { stage: string; procedure: unknown },
): AssessmentCoverage;

export function describeAssessmentCoverage(record: unknown): AssessmentCoverage;

export function normalizeAssessmentOutput(args: {
  dossier: Dossier;
  raw: unknown;
  targets: AssessmentTarget[];
  producer: { stage: string; procedure: unknown };
  issues: StageIssue[];
  inherited?: { producer: { stage: string; procedure: unknown }; entries: { [key: string]: unknown }[] };
  resolvedIds?: Set<string>;
  /** Reconciliation compact reply: assessments the reconciler carried by reference (all, or by `${targetKind}\0${targetId}`). */
  carry?: { all: boolean; keys: Set<string> };
}): {
  assessments: { [key: string]: unknown }[];
  assessmentValidation: AssessmentValidation;
  assessmentCoverage: AssessmentCoverage;
  assessmentProvenance: AssessmentProvenanceEntry[];
  /** Inherited assessments the host copied because the reconciler carried them by reference. */
  carriedByReference: { targetKind: string; targetId: string }[];
};
