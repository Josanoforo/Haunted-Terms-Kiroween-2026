export const RUNTIME_SKILLS_POLICY_ID: 'ht-runtime-skills/1';
export const SKILL_KEY_PREFIX: 'skill:';
export const MAX_SELECTED_SKILLS: number;
/** Approved catalog ids, in catalog (and composition) order. */
export const SKILL_IDS: readonly string[];
export const COMPOSITION_HEADER: string;
export const COMPOSITION_FOOTER: string;

export interface RuntimeSkill {
  id: string;
  version: string;
  title: string;
  summary: string;
  instructions: string;
}
export interface FrozenRuntimeSkill extends RuntimeSkill {
  /** SHA-256 hex of the frozen file bytes. */
  contentHash: string;
}

export function skillKey(id: string): string;
export function skillIdOfKey(key: unknown): string | undefined;
export function skillFileOfId(id: unknown): string | undefined;

export type ParseSkillResult =
  | { ok: true; skill: RuntimeSkill; contentHash: string }
  | { ok: false; code: 'skill-malformed' | 'skill-unavailable'; message: string };
export function parseSkillBytes(bytes: Uint8Array, expectedId: string): ParseSkillResult;
export function loadSkillFile(path: string, expectedId: string): Promise<ParseSkillResult>;
export function catalogDigestOf(skills: readonly { id: string; version: string; contentHash: string }[]): string;

export interface RuntimeSelection {
  policy: typeof RUNTIME_SKILLS_POLICY_ID;
  /** 'selected' = approved frozen procedures supplement the general one; 'general' = the supported fallback (general procedure alone). */
  status: 'selected' | 'general';
  reason: string;
  catalogDigest: string;
  /** Requested ids as received (bounded, control characters removed). */
  requested: string[];
  selected: { id: string; version: string; contentHash: string; /** Model-attributed, retained only; never placed in the procedure text. */ attributedReason?: string }[];
  /** Ids that are not in the approved catalog. */
  unrecognized: string[];
  /** Approved ids that are not frozen in this job's snapshot. */
  unavailable: string[];
  limitedOut?: string[];
  ignored: number;
}
export function selectRuntimeProcedures(proposal: unknown, available: readonly { id: string; version: string; contentHash: string }[]): RuntimeSelection;
export function selectionIdentity(selection: Partial<RuntimeSelection> | null | undefined): {
  policy: string | null;
  status: string | null;
  selected: { id: string; version: string; contentHash: string }[];
};

export interface ProcedureComposition {
  policy: typeof RUNTIME_SKILLS_POLICY_ID;
  base: { id: string; version: string; instructionsDigest: string };
  procedures: { id: string; version: string; contentHash: string }[];
  composedVersion: string;
  composedInstructionsDigest: string;
  injectedAs: 'procedure-instructions';
}
export function composeProcedure(
  base: { id: string; version: string; instructions: string },
  skills: readonly FrozenRuntimeSkill[],
): { procedure: { id: string; version: string; instructions: string }; composition: ProcedureComposition | null };

export interface RuntimeActivation {
  status: 'not-applicable' | 'not-dispatched' | 'active-in-requests' | 'inconsistent';
  requests: number;
  requestsCarryingComposition?: number;
  evidence?: string;
}
export function activationFrom(
  composition: ProcedureComposition | null,
  trace: readonly { procedure?: { id?: string; version?: string; instructionsDigest?: string } | null }[],
): RuntimeActivation;
export function activationAllowsReuse(record: unknown): boolean;
