import type { StageIssue } from './review-stage.mjs';

export const APPLICABILITY_POLICY_ID: 'ht-applicability/1';
export const APPLICABILITY_RECORD_SCHEMA: 'ht-interpretation-applicability/1';
export const CONTEXT_STATUSES: readonly ['supplied', 'unknown', 'conflicting'];

export interface ContextRef {
  /** RFC 6901 JSON Pointer into the supplied context ('' = the whole value). */
  path?: string;
  /** Exact string that occurs in the context value (at `path` when given). */
  quote?: string;
  note?: string;
}

/** Model-authored scenario; unknown fields are kept verbatim. */
export interface ApplicabilityScenario {
  id: string;
  summary: string;
  possibleEffect?: string;
  /** What the SOURCE asserts (verbatim spans). Required, non-empty. */
  evidence: unknown[];
  /** What the USER stated (or did not): unverified, never a source assertion. */
  context: {
    status: 'supplied' | 'unknown' | 'conflicting';
    refs?: ContextRef[];
    missingFact?: string;
    note?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface ApplicabilityQuestion {
  id?: string;
  question: string;
  why: string;
  scenarioIds: string[];
  [key: string]: unknown;
}

export interface ApplicabilityRecord {
  schema: typeof APPLICABILITY_RECORD_SCHEMA;
  policy: typeof APPLICABILITY_POLICY_ID;
  contextSupplied: boolean;
  contextNature: string;
  semantic: string;
  counts: { interpretations: number; scenarios: number; supplied: number; unknown: number; conflicting: number; questions: number };
  items: {
    interpretationId: string;
    scenarios: {
      id: string;
      contextStatus: string | null;
      contextRefCount: number;
      missingFact?: string;
      sourceEvidenceCount: number;
      questionIndexes: number[];
    }[];
    questions: { index: number; id?: string; question: string; scenarioIds: string[] }[];
  }[];
}

export function resolvePointer(root: unknown, pointer: string): { found: boolean; value?: unknown };

export function validateApplicability(interpretation: unknown, options?: { context?: unknown }): StageIssue[];

export function buildApplicabilityRecord(
  interpretations: readonly { [key: string]: unknown }[],
  options?: { context?: unknown },
): ApplicabilityRecord;

export const CONTEXT_CARRIER_KEY: 'value';
/** Canonical context path for a carrier-form reference, or null unless its exact quote occurs at the real location. */
export function canonicalContextPath(ref: unknown, context: unknown): string | null;
export function normalizeContextRefPaths(
  interpretations: unknown,
  context: unknown,
): { interpretations: unknown; normalizations: import('./interpretation.mjs').ContextRefNormalization[] };
