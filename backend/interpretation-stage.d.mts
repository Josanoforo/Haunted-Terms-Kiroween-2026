import type { Dossier } from './source-dossier.mjs';
import type { StageIssue } from './review-stage.mjs';
import type { InterpretationTracking } from './claim-graph.mjs';
import type { InterpretationValidation } from './interpretation.mjs';
import type { ApplicabilityRecord } from './applicability.mjs';

export function normalizeInterpretationOutput(args: {
  dossier: Dossier;
  context?: unknown;
  raw: unknown;
  claims: unknown[];
  /** Receives interpretation issues (codes prefixed `interpretation`). */
  issues: StageIssue[];
}): {
  /** Exactly as received (verbatim copies), including structurally invalid ones. */
  interpretations: { [key: string]: unknown }[];
  /** Host structure-only validation, separate from the model's own assessment fields. */
  interpretationValidation: InterpretationValidation;
  /** Tracking of the structurally valid interpretations; null if it could not be built. */
  interpretationTracking: InterpretationTracking | null;
  /** SM4a: scenario/question links to supplied / unknown / conflicting context (structure only). */
  interpretationApplicability: ApplicabilityRecord | null;
};
