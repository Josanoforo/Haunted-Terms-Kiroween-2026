export const EVIDENCE_REF_POLICY: 'ht-evidence-refs/1'

export interface EvidenceReferenceRecord {
  policy: typeof EVIDENCE_REF_POLICY
  /** Citations the host completed from a verbatim literal that occurs exactly once. */
  located: { path: string; documentId: string; start: number; end: number; reason: 'offsets-absent' | 'offsets-corrected' }[]
  /** Citations replaced by spans the host itself supplied (candidate passages, proposition citations). */
  expanded: { path: string; ref: string; spans: number }[]
  /** Entries left exactly as given because the host could not complete them without guessing. */
  unresolved: { path: string; code: string; documentId?: string | null; ref?: string }[]
}

export function buildEvidenceCatalog(input: { propositions?: object[]; candidates?: object[] }): Map<string, object[]>

export function normalizeEvidenceRefs(
  dossier: object,
  output: unknown,
  options?: { catalog?: Map<string, object[]> },
): { output: unknown; record: EvidenceReferenceRecord | null; issues: { code: string; message: string }[] }
