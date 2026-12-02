import type { Dossier, JsonObject, JsonValue, SourceSpan } from './source-dossier.mjs';
import type { PageEvidenceInput } from './visual-evidence.mjs';

export interface SourceDependency {
  documentId: string;
  version: string;
  hash: string;
}

/** Input claim. Unknown fields are preserved verbatim (must be JSON-safe). */
export interface ClaimInput {
  id: string;
  assertion: string;
  actor?: JsonValue;
  scope?: JsonValue;
  conditions?: JsonValue;
  exceptions?: JsonValue;
  supportingEvidence: readonly (SourceSpan | PageEvidenceInput)[];
  counterEvidence?: readonly (SourceSpan | PageEvidenceInput)[];
  missingPremises?: JsonValue;
  dependsOnClaimIds?: readonly string[];
  sourceDependencies?: readonly SourceDependency[];
  /** Declaration only: all other relevant sources are enumerated and dossier order is irrelevant. */
  dependenciesComplete?: boolean;
  [key: string]: unknown;
}

export interface TrackedSource {
  readonly documentId: string;
  readonly title: string;
  readonly version: string;
  readonly hash: string;
  /** Digest of canonical provenance/extraction metadata, or null when none. */
  readonly provenanceDigest: string | null;
  /** Identity of the original visual bytes (SM5a); absent for a text-only document. */
  readonly mediaIdentity?: string;
}

export interface ClaimTracking {
  readonly claimId: string;
  readonly dependenciesComplete: boolean;
  readonly dependsOnClaimIds: readonly string[];
  /** Evidence sources plus explicit sourceDependencies, in dossier order. */
  readonly sources: readonly TrackedSource[];
}

export interface ClaimGraph {
  readonly schema: 'ht-claim-graph/1';
  /** Verbatim deep copies of the input claims, in input order. */
  readonly claims: readonly Readonly<JsonObject>[];
  /** Present only when a context was supplied; opaque digest, never the raw context. */
  readonly context?: { readonly digest: string };
  readonly dossier: {
    readonly identity: string;
    readonly documents: readonly TrackedSource[];
  };
  readonly tracking: readonly ClaimTracking[];
}

export interface ClaimOptions {
  /** Stable JSON-serializable identity (key order ignored). Omitted and present are distinct. */
  context?: JsonValue;
}

export type InvalidationReason =
  | { readonly code: 'context-changed'; readonly was: 'absent' | 'present'; readonly now: 'absent' | 'present' }
  | { readonly code: 'source-removed'; readonly documentId: string }
  | {
      readonly code: 'source-changed';
      readonly documentId: string;
      readonly fields: readonly ('title' | 'version' | 'hash' | 'provenance' | 'visual')[];
    }
  | {
      readonly code: 'dossier-changed';
      readonly added: readonly string[];
      readonly removed: readonly string[];
      readonly reordered: boolean;
      readonly changed: readonly {
        readonly documentId: string;
        readonly fields: readonly ('title' | 'version' | 'hash' | 'provenance' | 'visual')[];
      }[];
    }
  | { readonly code: 'upstream-stale'; readonly claimId: string };

export interface InvalidationResult {
  /** Graph claim order. Exclusive with unchangedClaimIds; together they cover every claim. */
  readonly staleClaimIds: readonly string[];
  /** No tracked input changed. This is mechanical reuse only, never semantic verification. */
  readonly unchangedClaimIds: readonly string[];
  readonly reasons: { readonly [claimId: string]: readonly InvalidationReason[] };
}

/**
 * Throws TypeError on structural failure: bad dossier, empty/duplicate claim id,
 * unknown claim dependency, cycle, invalid span or source dependency, non-JSON-safe data.
 */
export function buildClaimGraph(
  dossier: Dossier,
  claims: readonly ClaimInput[],
  options?: ClaimOptions,
): ClaimGraph;

/** Throws TypeError on a malformed graph or a dossier not made by createDossier. */
export function invalidateClaims(
  graph: ClaimGraph,
  nextDossier: Dossier,
  options?: ClaimOptions,
): InvalidationResult;

export interface InterpretationTrackingItem {
  readonly interpretationId: string;
  /** Claims this interpretation refines (upstream staleness). */
  readonly claimIds: readonly string[];
  /** Every source cited anywhere in the interpretation, in dossier order. */
  readonly sources: readonly TrackedSource[];
}

export interface InterpretationTracking {
  readonly schema: 'ht-interpretation-tracking/1';
  readonly context?: { readonly digest: string };
  readonly dossier: { readonly identity: string; readonly documents: readonly TrackedSource[] };
  readonly items: readonly InterpretationTrackingItem[];
}

export interface InterpretationInvalidationResult {
  readonly staleInterpretationIds: readonly string[];
  /** No tracked input changed; mechanical reuse only, never semantic verification. */
  readonly unchangedInterpretationIds: readonly string[];
  readonly reasons: { readonly [interpretationId: string]: readonly InvalidationReason[] };
}

/** Throws TypeError on a bad dossier, missing/duplicate id or an invalid span. Pass only structurally valid interpretations. */
export function trackInterpretations(
  dossier: Dossier,
  interpretations: readonly { [key: string]: unknown }[],
  options?: ClaimOptions,
): InterpretationTracking;

/** Any dossier-wide change (membership, order, any document fingerprint) makes every interpretation stale. */
export function invalidateInterpretations(
  tracking: InterpretationTracking,
  nextDossier: Dossier,
  options?: ClaimOptions & { staleClaimIds?: readonly string[] },
): InterpretationInvalidationResult;
