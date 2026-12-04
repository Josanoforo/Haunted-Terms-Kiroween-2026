export const OBLIGATION_POLICY_ID: string
export const OBLIGATION_SCHEMA: string
export const OBLIGATION_KINDS: readonly string[]
export const LINK_RELATIONS: readonly string[]
export const CONTINUITY_STATES: readonly string[]

export interface ObligationOrigin {
  taskId?: string
  role?: string
  /** 'claim' | 'interpretation' | 'dispute' | 'stage' | 'plan' */
  ownerKind?: string
  ownerId?: string
  field?: string
  partId?: string
  [key: string]: unknown
}

/** A condition, exception, missing premise, dispute, scenario, sourced alternative, unresolved item, question or pending investigation. */
export interface Obligation {
  /** Stable reference derived from kind + exact identity; the same obligation has the same ref in every stage. */
  ref: string
  kind: string
  digest: string
  /** Verbatim original form, never rewritten. */
  original: unknown
  origins: ObligationOrigin[]
}

export type ContinuityState =
  | 'carried-verbatim'
  | 'linked'
  | 'superseded'
  | 'resolved'
  | 'unlinked-retained'
  | 'link-invalid-retained'
  | 'declared-unresolved'
  | 'retained-with-owner'
  | 'host-carried'
  /** K16.4a: a historical revision candidate with no valid revalidation; pending, never promoted. */
  | 'pending-candidate'

export interface ContinuityLinkEntry {
  index: number
  from: string | null
  relation: string | null
  to: string[]
  evidence?: unknown[]
  note?: string
  attribution?: { producer: 'model'; stage: string }
  /** Host verification is structural only; `semantic` is always not-evaluated. */
  verification: { structure: 'valid' | 'invalid'; checked?: string[]; semantic: 'not-evaluated' }
  reasons?: string[]
}

export interface ObligationContinuityItem extends Obligation {
  state: ContinuityState
  via?: 'resolution' | 'link'
  /** The model-attributed current form (link target, relation, spans, note). */
  current?: { relation: string; to: string[]; evidence?: unknown[]; note?: string; attribution?: { producer: 'model'; stage: string } }
  retained?: { code: string; where?: string; owner?: string }
  flags?: { [key: string]: unknown }
}

/** Retained on a reconciliation record as `obligationContinuity`. */
export interface ObligationContinuity {
  schema: string
  policy: string
  stage: string
  scope: 'structure-only'
  semantic: string
  inputs: number
  items: ObligationContinuityItem[]
  links: ContinuityLinkEntry[]
  summary: { counts: { [state: string]: number }; unresolvedRefs: string[] }
}

export interface ObligationInputSummary {
  policy: string
  count: number
  digest: string
  refs: string[]
}

export interface OutputIndex {
  claimsById: Map<string, { [key: string]: unknown }>
  disputeIds: Set<string>
  premiseKeys: Set<string>
  interpById: Map<string, { [key: string]: unknown }>
  targets: Set<string>
}

export interface ContinuityTracker {
  entries: ContinuityLinkEntry[]
  discharge(ref: string, aliases?: string[]): { state: 'resolved' | 'superseded' | 'linked'; via: 'resolution' | 'link'; link?: ContinuityLinkEntry } | null
  retain(ref: string, code: string): void
  retainOwner(ownerKind: string, ownerId: string): void
  flag(ref: string, key: string, value: unknown): void
  finalize(finalIndex: OutputIndex): ObligationContinuity
  hasItem(ref: string): boolean
}

export function premiseKey(p: unknown): string
export function refOf(kind: string, identity: unknown): string
export function premiseIdentity(p: unknown): string
export function disputeIdentity(d: { id: string }): { id: string }
export function applicabilityIdentity(ownerId: string, s: { id: string }): { owner: string; part: string }
export function alternativeIdentity(ownerId: string, a: unknown): { owner: string; v: string }
export function mergeObligationInputs(...lists: Array<readonly Obligation[] | undefined>): Obligation[]
export function extractPremises(premises: unknown, origin: ObligationOrigin): Obligation[]
export function extractFromClaims(claims: unknown, taskOf?: Map<string, string>): Obligation[]
export function extractFromInterpretations(interpretations: unknown, taskOf?: Map<string, string>): Obligation[]
export function extractDisputes(disputes: unknown, origin: ObligationOrigin): Obligation[]
/** `registry` is a K16.1 investigation registry (`buildRegistry`). */
export function investigationObligations(registry: unknown): Obligation[]
export function normalizeObligationInputs(raw: unknown): { items: Obligation[]; issues: { code: string; message: string }[] }
export function obligationStageView(items: readonly Obligation[]): Array<Pick<Obligation, 'ref' | 'kind' | 'original' | 'origins'>>
export function summarizeObligationInput(items: readonly Obligation[]): ObligationInputSummary
export function buildOutputIndex(args: { claims?: unknown; disputes?: unknown; premises?: unknown; interpretations?: unknown }): OutputIndex
export function createContinuityTracker(args: {
  stage: string
  inputs: readonly Obligation[]
  rawLinks: unknown
  outputIndex: OutputIndex
  resolved: Set<string>
  checkEvidence: (list: unknown, label: string, issues: { code: string; message: string }[], code: string) => boolean
  issues: { code: string; message: string }[]
}): ContinuityTracker
export const OWNER_TOKEN: '@owner'
