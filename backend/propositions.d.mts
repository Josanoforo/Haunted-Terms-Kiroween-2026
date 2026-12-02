import type { Dossier } from './source-dossier.mjs';

export const PROPOSITION_POLICY_ID: 'ht-propositions/1';
export const PROPOSITION_SCHEMA: 'ht-proposition/1';
export const PROPOSITION_LIMITS: {
  readonly maxPropositions: number;
  readonly maxNotes: number;
  readonly maxEvidence: number;
  readonly maxStatementChars: number;
  readonly maxNoteChars: number;
};

/** A citation as the host re-checked it against the CURRENT dossier. */
export type CheckedEvidence =
  | { status: 'resolved'; kind: 'span'; documentId: string; version: string; hash: string; start: number; end: number; literal: string }
  | {
      status: 'resolved';
      kind: 'page-evidence';
      documentId: string;
      version: string;
      hash: string;
      mediaIdentity: string;
      bytesSha256: string;
      page: number;
      observation: string;
    }
  | { status: 'unavailable'; reason: string; claimedLiteral?: string };

export interface PropositionNote {
  text: string | null;
  clipped?: true;
  evidence: CheckedEvidence[];
}

export interface Proposition {
  schema: 'ht-proposition/1';
  /** `<taskId>::<id>` of the retained record this proposition was read from. A reference never replaces a citation. */
  ref: string;
  origin: { taskId: string; role: string; kind: 'claim' | 'observation'; itemId: string | null; index: number };
  attribution: 'model-reading';
  statement: string;
  statementClipped?: true;
  actor: PropositionNote[];
  scope: PropositionNote[];
  conditions: PropositionNote[];
  exceptions: PropositionNote[];
  evidence: CheckedEvidence[];
  counterEvidence: CheckedEvidence[];
  hostCheck: {
    scope: 'citations-only';
    anchored: boolean;
    evidenceResolved: number;
    evidenceUnresolved: number;
    omittedEntries: number;
  };
}

export interface PropositionLedger {
  policy: 'ht-propositions/1';
  propositions: Proposition[];
  excluded: { origin: { taskId: string; role: string; kind: string; itemId: string | null; index: number }; reason: string }[];
  /** Propositions beyond the bound (counted, not read). */
  omitted: number;
  counts: { propositions: number; anchored: number; unanchored: number };
  limits: { [key: string]: number };
  digest: string;
}

export function canonicalJson(v: unknown): string;
export function digestOf(v: unknown): string;
export function checkEvidenceList(dossier: Dossier, raw: unknown, maxEntries: number): { entries: CheckedEvidence[]; omitted: number };
export function buildPropositions(args: {
  dossier: Dossier;
  groups: { taskId: string; role: string; kind: 'claim' | 'observation'; items: unknown[] }[];
  limits?: Partial<{ maxPropositions: number; maxNotes: number; maxEvidence: number; maxStatementChars: number; maxNoteChars: number }>;
}): PropositionLedger;
