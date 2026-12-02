export const INVESTIGATION_POLICY_ID: string
export const INPUT_KINDS: readonly string[]

export interface MissingInput {
  kind: string
  label?: string
  description: string
  request?: string
  searchedSupplied: boolean
  fingerprint: string
}

export interface InvestigationMeta {
  annotated: boolean
  reason?: string
  consequence?: string
  expectedResolution?: string
  answerability?: 'answerable' | 'blocked' | 'unrecognized' | 'unstated'
  availableSources?: string[]
  missingInputs?: MissingInput[]
  attributionComplete?: boolean
  malformedInputs?: boolean
}

export interface InvestigationOutcome {
  status: 'resolved' | 'conditional' | 'conflicting' | 'blocked' | 'inconclusive' | 'unreported'
  basis: string
  summary?: string
  examinedSources?: string[]
  blockedBy?: MissingInput[]
  attributed?: boolean
  malformed?: boolean
  reportedStatus?: string
  /**
   * K16.2: results attributed to individual verified inputs (by fingerprint). A generic `status` answers only
   * for a verification of exactly one input; it never discharges another input of a multi-input verification.
   */
  inputResults?: Array<{ fingerprint: string; status: 'resolved' | 'conditional' | 'conflicting' | 'blocked' | 'inconclusive'; summary?: string }>
  malformedInputResults?: boolean
}

/** `unattributed`: the verification ran but reported nothing attributable to this input; it stays unresolved. */
export type VerificationState = 'pending' | 'found' | 'absent' | 'unreported' | 'unattributed'

export interface InvestigationRegistry {
  blockers: Map<string, { basis: string; kind: string; description: string; request?: string; via: string; order?: number }>
  /**
   * Verification investigations that were really admitted, by missing-input fingerprint. `pending` = admitted,
   * no retained result yet (absence NOT established); `found` / `absent` = the attributed outcome said so;
   * `unreported` = it ran without a usable report. A proposal that was never admitted has no entry.
   */
  verifications: Map<string, { basis: string; taskId: string; state: VerificationState; status?: string; summary?: string; attribution?: 'input' | 'single-input' | 'named-blocker'; genericOutcomeStatus?: string; examinedSources?: string[] }>
  /** Provisional blockers later shown found by the verification attributed to that input (history kept). */
  superseded: Array<Record<string, unknown>>
  entries: Array<Record<string, unknown>>
}

export function computeBasis(args: { dossier: unknown; context?: unknown; toolsDigest?: string }): string
export function normalizeInvestigationMeta(raw: unknown, docIds: Set<string>): InvestigationMeta
export function normalizeOutcome(raw: unknown, args: { basis: string; docIds: Set<string> }): InvestigationOutcome
export function buildRegistry(results: Record<string, unknown>): InvestigationRegistry
export function recordVerificationAdmitted(
  registry: InvestigationRegistry,
  args: { verifies?: string[]; basis: string; taskId: string },
): void
export function classifyProposal(
  meta: InvestigationMeta,
  args: { basis: string; registry: InvestigationRegistry },
):
  | { decision: 'admit'; admission: string; verifies?: string[]; verifiedBy?: string[] }
  | { decision: 'settle'; status: 'blocked' | 'already-blocked' | 'verification-pending'; blockedBy: MissingInput[]; verifiedBy?: string[] }
export function settledSummaryForSpecialist(registry: InvestigationRegistry): Array<Record<string, unknown>>
export function investigationView(results: Record<string, unknown>): {
  policy: string
  entries: Array<Record<string, unknown>>
  optionalRequests: Array<Record<string, unknown>>
  supersededRequests: Array<Record<string, unknown>>
}
