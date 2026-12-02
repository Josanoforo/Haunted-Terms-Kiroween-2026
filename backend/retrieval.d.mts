import type { Dossier } from './source-dossier.mjs';
import type { Proposition } from './propositions.mjs';

export const RETRIEVAL_POLICY_ID: 'ht-passage-retrieval/2';
export const RETRIEVAL_METHOD: 'lexical-bm25-over-source-passages+explicit-reference-edges';
export const REFERENCE_POLICY_ID: 'ht-reference-edges/2';
export const RETRIEVAL_LIMITS: {
  readonly maxPassageChars: number;
  readonly minHeadingChars: number;
  readonly maxPassages: number;
  readonly maxQueries: number;
  readonly perQuery: number;
  readonly maxPairs: number;
  readonly maxLiteralChars: number;
  readonly minMatchedTerms: number;
  readonly maxQueryTerms: number;
  readonly maxMatchedTermsListed: number;
  readonly maxReferencesPerQuery: number;
  readonly maxLinkedReferencesPerQuery: number;
  readonly maxAbstentionsListed: number;
  readonly maxDestinationsPerReference: number;
  readonly perDestination: number;
  readonly perQueryReference: number;
  readonly maxReferencePairs: number;
  readonly maxEdgesListed: number;
};

export interface Passage {
  id: string;
  documentId: string;
  version: string;
  hash: string;
  start: number;
  end: number;
  text: string;
}

export function segmentPassages(dossier: Dossier, limits?: Partial<typeof RETRIEVAL_LIMITS>): { passages: Passage[]; truncated: boolean; notIndexed: number };
/** Letter-bearing tokens of three or more characters (accent- and case-folded). Pure numbers are not tokens. */
export function tokenize(s: string): string[];

/** Exact text of an explicit reference found by the host inside a span a proposition cites. */
export interface ReferenceOrigin {
  documentId: string;
  version: string;
  hash: string;
  start: number;
  end: number;
  literal: string;
}

/** An explicit version qualifier written next to a reference. It is never dropped: when not understood, nothing is certified. */
export interface RequiredVersion {
  literal: string;
  value: string;
  /** Folded identifier; null when the qualifier is conflicting or not understood. */
  normalized: string | null;
  /** false when the marker is followed by something that is not a version identifier (a token with a digit, or one uppercase letter). */
  understood: boolean;
  position: string;
  conflicting: boolean;
  start: number;
  end: number;
}

export type VersionCheckStatus = 'matches' | 'version-mismatch' | 'no-version-identity';
export interface VersionCheck {
  status: VersionCheckStatus;
  evidence: { source: string; literal: string; normalized: string } | null;
}

export type ReferenceReason =
  | 'no-destination-for-label'
  | 'several-destinations-carry-label'
  | 'version-requirement-ambiguous'
  | 'version-qualifier-not-understood'
  | 'required-version-not-found'
  | 'several-destinations-match-version';

export interface ReferenceLinkInside {
  kind: 'inside-cited-span';
}
export interface ReferenceLinkBack {
  kind: 'back-reference-to-rule-clause';
  ruleClause: { label: string; documentId: string; version: string; hash: string; heading: ReferenceOrigin };
  ruleCitation: ReferenceOrigin;
  clauseMention: ReferenceOrigin;
  sentence: ReferenceOrigin;
  semantics: string;
}
export type ReferenceLink = ReferenceLinkInside | ReferenceLinkBack;

export interface ReferenceDestination {
  /** 'document-title': a supplied document whose title carries the label or name. 'heading': a passage that begins with the part label. */
  kind: 'document-title' | 'heading';
  documentId: string;
  title: string;
  version: string;
  hash: string;
  heading: { start: number; end: number } | null;
  versionCheck: VersionCheck | null;
  regionPassages: number;
  takenPassages: number;
  omittedByLimit: number;
  selectedBy: 'lexical-score-then-document-order' | 'document-order';
}

export interface RejectedDestination {
  kind: 'document-title' | 'heading';
  documentId: string;
  title: string;
  reason: VersionCheckStatus | 'version-requirement-ambiguous' | 'version-qualifier-not-understood';
  versionsFound: string[];
}

export interface ReferenceEdge {
  edgeId: string;
  propositionRef: string;
  label: string;
  /** Folded part label (e.g. `annex a`) or, for a document named by its title, `title <folded name>`. */
  key: string;
  /** 'part-label' = "Annex B"; 'document-title-name' = a supplied document's title written out. */
  referenceKind: 'part-label' | 'document-title-name';
  origin: ReferenceOrigin;
  requiredVersion: RequiredVersion | null;
  link: ReferenceLink;
  /** 'ambiguous' = several destinations carry the label; the host keeps them all (up to the limit) and chooses none. */
  resolution: 'single' | 'ambiguous' | 'unresolved';
  reason: ReferenceReason | null;
  destinationsFound: number;
  destinationsOmitted: number;
  rejectedDestinationsCount: number;
  rejectedDestinations: RejectedDestination[];
  destinations: ReferenceDestination[];
  /** Candidates of the final selection that this edge produced. */
  candidatesSelected: number;
}

/** How a reference candidate was reached. Never proof that the destination covers the same scope as the rule. */
export interface CandidateReference {
  edgeId: string;
  label: string;
  origin: ReferenceOrigin;
  requiredVersion: RequiredVersion | null;
  link: ReferenceLink;
  resolution: 'single' | 'ambiguous' | 'unresolved';
  destination: {
    kind: 'document-title' | 'heading';
    documentId: string;
    title: string;
    version: string;
    hash: string;
    heading: { start: number; end: number } | null;
    versionCheck: VersionCheck | null;
    selectedBy: string;
  };
}

export interface RetrievedCandidate {
  /** `cand:<n>`, stable for this retrieval output. */
  candidateId: string;
  /** The proposition that asked for this candidate. */
  ruleRef: string;
  /** A verified span of the CURRENT sources. */
  passage: { documentId: string; version: string; hash: string; start: number; end: number; literal: string };
  rank: number;
  score: number;
  matchedTerms: string[];
  /** listed-by-the-rule-reading | relation-connective | mentions-rule-clause-label | rule-mentions-clause-label | explicit-reference-target. Ranking cues only. */
  cues: string[];
  /** 'reference' = reached through an explicit reference edge (possibly with no shared words); 'lexical' = BM25 selection. */
  lane: 'reference' | 'lexical';
  /** The reference edges that led to this passage (empty for a lexical candidate). */
  viaReference: CandidateReference[];
  /** Other propositions whose own citations overlap this passage. */
  citedByPropositions: string[];
  hostCheck: { scope: 'span-resolves-in-current-sources'; verified: true };
}

export interface RetrievalTrace {
  policy: 'ht-passage-retrieval/2';
  method: 'lexical-bm25-over-source-passages+explicit-reference-edges';
  semantics: string;
  corpus: {
    documents: { documentId: string; version: string; hash: string; passages: number }[];
    passages: number;
    indexingTruncated: boolean;
    passagesNotIndexed: number;
  };
  limits: {
    maxQueries: number;
    perQuery: number;
    maxPairs: number;
    maxLiteralChars: number;
    minMatchedTerms: number;
    maxReferencesPerQuery: number;
    maxLinkedReferencesPerQuery: number;
    maxDestinationsPerReference: number;
    perDestination: number;
    perQueryReference: number;
    maxReferencePairs: number;
  };
  propositions: { total: number; anchored: number; queried: number; skippedByQueryLimit: string[] };
  queries: {
    propositionRef: string;
    anchorSpans: number;
    queryTerms: number;
    topTerms: string[];
    consideredPassages: number;
    keptPassages: number;
    droppedByPerQueryLimit: number;
    referenceEdges: string[];
    referenceLinks: {
      ruleClauses: { documentId: string; label: string; passagesWithThisLabel: number; unique: boolean }[];
      referringPassagesScanned: number;
      linked: number;
      beyondLimit: number;
      /** Why a separate-sentence link was NOT made (listed up to maxAbstentionsListed; the rest are counted). */
      abstentions: { reason: string; [key: string]: unknown }[];
      abstentionsNotListed: number;
    };
    referenceKept: number;
    referenceBeyondEdgeLimit: number;
    referenceDroppedByPerQueryLimit: number;
  }[];
  references: {
    policy: 'ht-reference-edges/2';
    note: string;
    edgeCount: number;
    resolved: number;
    ambiguous: number;
    unresolved: number;
    linkedBySeparateSentence: number;
    versionRequired: number;
    /** Edges that produced at least one candidate of the final selection. */
    edgesUsed: number;
    droppedByBudget: number;
    edges: ReferenceEdge[];
    edgesNotListed: number;
  };
  selection: { candidates: number; literalChars: number; droppedByBudget: number; rejectedUnverified: number; referenceCandidates: number };
  digest: string;
}

export function retrieveCandidates(args: {
  dossier: Dossier;
  propositions: Proposition[];
  limits?: Partial<typeof RETRIEVAL_LIMITS>;
}): { policy: 'ht-passage-retrieval/2'; candidates: RetrievedCandidate[]; trace: RetrievalTrace };
