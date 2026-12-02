/**
 * previous-review.ts — K16.6a: pure rules for opening the EARLIER review a current review is linked to.
 *
 * The current review's own retained link record decides WHICH earlier job may be opened and which earlier
 * documents (id + version + SHA-256) that record cites. Nothing else does: no id, URL or path is ever taken
 * from contract or model text, and nothing is guessed from the current documents or context.
 *
 * Boundaries kept here:
 *   - Pure: no I/O, no clock, no network. The read itself is review-client's readEarlier (a plain GET).
 *   - An earlier review is HISTORY. This module never promotes anything of it to a current finding.
 *   - The identity checks are structure and identity only (job id, cited document id/version/hash). They are
 *     not a check of meaning and not a legal statement.
 */

import type { RevisionPanelView } from './review-revision'
import type { ReviewEnvelope } from './review-types'

const JOB_ID_RE = /^rj_[0-9a-f]{32}$/

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** An earlier document the current review's link record cites: its identity as of the earlier review. */
export interface PreviousAnchor {
  readonly documentId: string
  readonly version: string
  readonly hash: string
}

export type PreviousRefusal = 'invalid-id' | 'self' | 'conflicting-link' | 'relation-not-verified'

export type PreviousTarget =
  /** The current review has no link to an earlier one. */
  | { readonly status: 'none' }
  /** A link is claimed, but it is not trustworthy enough to open anything. */
  | { readonly status: 'refused'; readonly reason: PreviousRefusal }
  | { readonly status: 'ok'; readonly jobId: string; readonly anchors: readonly PreviousAnchor[] }

/**
 * Which earlier review (if any) may be opened from this current envelope. Requires one consistent job id
 * across every place the current envelope names it, a well-formed id different from this job, and a link
 * relation the server verified. Otherwise the link is shown as claimed but not opened.
 */
export function previousReviewTarget(env: ReviewEnvelope, panel: RevisionPanelView): PreviousTarget {
  const ids = new Set<string>()
  if (panel.lineage.previousJobId !== null) ids.add(panel.lineage.previousJobId)
  if (panel.execution.previousJobId !== null) ids.add(panel.execution.previousJobId)
  const impact: unknown = env.changeImpact
  if (isObj(impact) && typeof impact.previousJobId === 'string') ids.add(impact.previousJobId)
  if (ids.size === 0) return { status: 'none' }
  if (ids.size > 1) return { status: 'refused', reason: 'conflicting-link' }
  const jobId = [...ids][0]
  if (!JOB_ID_RE.test(jobId)) return { status: 'refused', reason: 'invalid-id' }
  if (jobId === env.job.id) return { status: 'refused', reason: 'self' }
  const relation = panel.lineage.relation
  if (relation === null || relation.status !== 'verified') return { status: 'refused', reason: 'relation-not-verified' }

  const anchors: PreviousAnchor[] = []
  const seen = new Set<string>()
  const take = (sources: readonly { documentId: string | null; version: string | null; hash: string | null }[]): void => {
    for (const s of sources) {
      if (s.documentId === null || s.version === null || s.hash === null) continue
      const k = `${s.documentId}\u0000${s.version}\u0000${s.hash}`
      if (seen.has(k)) continue
      seen.add(k)
      anchors.push({ documentId: s.documentId, version: s.version, hash: s.hash })
    }
  }
  for (const c of panel.lineage.candidates) take(c.sources)
  for (const c of panel.execution.candidates) take(c.sources)
  return { status: 'ok', jobId, anchors }
}

/**
 * Checks a fetched earlier envelope against the link record. Returns null when it is the review the current
 * one cites, else a short machine detail naming the first failed check. The envelope's own internal
 * consistency (hashes, lengths, dossier and original-bytes identities) was already verified by the client.
 */
export function checkPreviousEnvelope(prior: ReviewEnvelope, currentJobId: string, target: Extract<PreviousTarget, { status: 'ok' }>): string | null {
  if (prior.job.id !== target.jobId || prior.input.id !== target.jobId) return 'job-id'
  if (prior.job.id === currentJobId) return 'self'
  for (const a of target.anchors) {
    const d = prior.input.dossier.documents.find((x) => x.id === a.documentId)
    if (d === undefined) return `anchor-missing:${a.documentId}`
    if (d.version !== a.version || d.hash !== a.hash) return `anchor:${a.documentId}`
  }
  return null
}
