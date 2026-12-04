/**
 * guide.ts — "Bring a guide": pure helpers. Nothing here sends, stores or contacts anything.
 *
 * A snapshot records what the visitor saw and confirmed in the invitation (the local finding, the exact
 * source titles that were selected and not selected, the optional question) together with the local read
 * the finding came from. After the existing create/run returns a job, the comparison places each guide
 * observation next to what the local read already located. The only evidence used is a quote whose
 * location the review view verified against the returned source text, and a local passage on the same
 * source (same id, same text). Overlap of offsets is the only relation computed. "New" is never claimed.
 */

import type { LocalRead, LocalReadPassage } from './local-read'
import { REVIEW_LIMITS } from './review-client'
import type { ClaimView, ReviewView, SpanCheck, StageView } from './review-evidence'
import type { ReviewEnvelope } from './review-types'

export interface GuideSourceView {
  readonly id: string
  readonly title: string
  readonly text: string
}

export interface GuideSnapshot {
  /** Bound to the job once it exists; a snapshot without a matching job id is never shown. */
  readonly jobId: string | null
  /** The local finding asked from; null when opened from the module button (no finding is invented). */
  readonly anchor: {
    readonly key: string
    readonly docId: string
    readonly docTitle: string
    readonly number: number
    readonly total: number
    readonly start: number
    readonly end: number
    readonly text: string
  } | null
  /** Exact titles of the sources that were selected when the visitor confirmed. */
  readonly sent: readonly { readonly id: string; readonly title: string }[]
  /** Exact titles of sources that were switched off (not sent). */
  readonly notSent: readonly { readonly id: string; readonly title: string }[]
  /** The optional question as typed (trimmed). '' when none. */
  readonly question: string
  /** The current local read the sources were read with; null when none was run on these sources (baseline unavailable). */
  readonly read: LocalRead | null
  readonly views: readonly GuideSourceView[]
}

export const GUIDE_QUESTION_PREFIX = 'Question for the guide: '

/** The explanation the existing context field carries when a question is added. */
export function composeExplanation(existing: string, question: string): string {
  const base = existing.trim()
  const q = question.trim()
  if (q === '') return base
  return base === '' ? `${GUIDE_QUESTION_PREFIX}${q}` : `${base}\n\n${GUIDE_QUESTION_PREFIX}${q}`
}

/** How many characters of question fit beside the explanation already typed. */
export function questionRoom(existing: string): number {
  const used = composeExplanation(existing, 'x').length - 1
  return Math.max(0, REVIEW_LIMITS.maxExplanationChars - used)
}

export type GuideLantern = { state: 'lit'; why: 'running' | 'reviewed' } | { state: 'dark' }

/** Lit only when the server's own record says a review is running or completed. Never on a saved copy. */
export function guideLantern(env: ReviewEnvelope | null, retained: boolean): GuideLantern {
  if (env === null || retained) return { state: 'dark' }
  const running = env.job.state === 'running' && (env.active.scheduler === true || env.active.runningTaskIds.length > 0)
  if (running) return { state: 'lit', why: 'running' }
  if (env.job.state === 'completed') return { state: 'lit', why: 'reviewed' }
  return { state: 'dark' }
}

/** The snapshot belongs to exactly this job: same id, same sources, same texts. */
export function snapshotBindsTo(snap: GuideSnapshot, env: ReviewEnvelope): boolean {
  if (snap.jobId === null || snap.jobId !== env.job.id) return false
  const docs = env.input.dossier.documents
  if (docs.length !== snap.sent.length) return false
  return docs.every((d) => {
    const sent = snap.sent.find((s) => s.id === d.id)
    const view = snap.views.find((v) => v.id === d.id)
    return sent !== undefined && view !== undefined && sent.title === d.title && view.text === d.text
  })
}

type Verified = Extract<SpanCheck, { status: 'verified' }>

export type GuideRelation =
  | { kind: 'same'; passages: LocalReadPassage[] }
  | { kind: 'overlap'; passages: LocalReadPassage[] }
  | { kind: 'none' }
  | { kind: 'cannot'; why: 'no-cite' | 'source' | 'baseline' }

export interface GuideEntry {
  key: string
  taskId: string
  provisional: boolean
  assertion: string | null
  citations: Verified[]
  unlocated: number
  engineUnchecked: boolean
  objections: number
  relation: GuideRelation
  overlapsAnchor: boolean
  /** Other stages that reported the same wording with the same verified quotes (folded into this entry). */
  duplicates: number
}

export interface GuideComparison {
  entries: GuideEntry[]
  outcome: ReviewView['outcome']
  incomplete: boolean
  provisional: boolean
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number): boolean => aStart < bEnd && bStart < aEnd

/**
 * Only passages the local read classified under at least one topic count as "located". A passage with no
 * topic is only the segmentation of the text, not a discovery. Per document, the located passages are
 * sorted by start with a running maximum of their ends, so a quote finds its overlapping passages by binary
 * search instead of scanning every passage of the read.
 */
interface DocIndex {
  readonly passages: readonly LocalReadPassage[]
  readonly maxEnd: readonly number[]
}

const indexCache = new WeakMap<object, Map<string, DocIndex>>()

function locatedIndex(read: LocalRead): Map<string, DocIndex> {
  const cached = indexCache.get(read)
  if (cached !== undefined) return cached
  const byDoc = new Map<string, LocalReadPassage[]>()
  for (const p of read.passages) {
    if (p.topics.length === 0) continue
    const list = byDoc.get(p.docId)
    if (list === undefined) byDoc.set(p.docId, [p])
    else list.push(p)
  }
  const index = new Map<string, DocIndex>()
  for (const [id, list] of byDoc) {
    list.sort((a, b) => a.start - b.start || a.end - b.end)
    const maxEnd: number[] = []
    let m = -1
    for (const p of list) {
      m = Math.max(m, p.end)
      maxEnd.push(m)
    }
    index.set(id, { passages: list, maxEnd })
  }
  indexCache.set(read, index)
  return index
}

function overlappingLocated(idx: DocIndex | undefined, start: number, end: number): LocalReadPassage[] {
  if (idx === undefined) return []
  // First position whose running maximum end exceeds the quote start (monotone, so binary search is valid).
  let lo = 0
  let hi = idx.maxEnd.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (idx.maxEnd[mid] > start) hi = mid
    else lo = mid + 1
  }
  const out: LocalReadPassage[] = []
  for (let i = lo; i < idx.passages.length && idx.passages[i].start < end; i++) {
    const p = idx.passages[i]
    if (overlaps(p.start, p.end, start, end)) out.push(p)
  }
  return out
}

/**
 * 'same': every verified quote has exactly the start and end of a topic-classified local passage of the
 * same source. 'overlap': at least one quote overlaps such a passage without every quote matching exactly
 * (partial overlap, a quote inside or around a passage, or a mix). 'none': no quote overlaps one.
 * Location only; this never says whether the guide says something the local read did not.
 */
function relationOf(snap: GuideSnapshot, env: ReviewEnvelope, cites: readonly Verified[]): GuideRelation {
  if (cites.length === 0) return { kind: 'cannot', why: 'no-cite' }
  if (snap.read === null) return { kind: 'cannot', why: 'baseline' }
  const index = locatedIndex(snap.read)
  const found = new Map<string, LocalReadPassage>()
  let allExact = true
  for (const c of cites) {
    const sentDoc = env.input.dossier.documents.find((d) => d.id === c.documentId)
    const localView = snap.views.find((v) => v.id === c.documentId)
    if (sentDoc === undefined || localView === undefined || sentDoc.text !== localView.text) return { kind: 'cannot', why: 'source' }
    const hits = overlappingLocated(index.get(c.documentId), c.start, c.end)
    let exact = false
    for (const p of hits) {
      found.set(p.key, p)
      if (p.start === c.start && p.end === c.end) exact = true
    }
    if (!exact) allExact = false
  }
  const passages = Array.from(found.values()).sort((a, b) => a.docId.localeCompare(b.docId) || a.start - b.start)
  if (passages.length === 0) return { kind: 'none' }
  return allExact ? { kind: 'same', passages } : { kind: 'overlap', passages }
}

function entryOf(snap: GuideSnapshot, env: ReviewEnvelope, stage: StageView, claim: ClaimView, provisional: boolean): GuideEntry {
  const spans = [...claim.supporting]
  const citations = spans.filter((s): s is Verified => s.status === 'verified')
  const unlocated = spans.length - citations.length
  const a = snap.anchor
  return {
    key: claim.key,
    taskId: stage.taskId,
    provisional,
    assertion: claim.assertion,
    citations,
    unlocated,
    engineUnchecked: claim.engineUnchecked,
    objections: claim.objections?.length ?? 0,
    relation: relationOf(snap, env, citations),
    overlapsAnchor: a !== null && citations.some((c) => c.documentId === a.docId && overlaps(a.start, a.end, c.start, c.end)),
    duplicates: 0,
  }
}

const sig = (e: GuideEntry): string =>
  JSON.stringify([
    (e.assertion ?? '').replace(/\s+/g, ' ').trim().toLowerCase(),
    e.citations.map((c) => [c.documentId, c.start, c.end]).sort(),
  ])

/**
 * The guide's observations (final reading when usable, otherwise the provisional stage readings, flagged)
 * with their relation to the local read. Entries with the same wording and the same verified quotes are
 * folded into one. An entry with no verified quote is kept and marked as not comparable.
 */
export function compareGuide(snap: GuideSnapshot, env: ReviewEnvelope, view: ReviewView): GuideComparison {
  const stages: { stage: StageView; provisional: boolean }[] =
    view.final !== null && view.final.claims.length > 0
      ? [{ stage: view.final, provisional: false }]
      : view.provisional.map((stage) => ({ stage, provisional: true }))
  const entries: GuideEntry[] = []
  const seen = new Map<string, GuideEntry>()
  for (const { stage, provisional } of stages) {
    for (const claim of stage.claims) {
      const e = entryOf(snap, env, stage, claim, provisional)
      if (e.assertion === null && e.citations.length === 0) continue
      const k = sig(e)
      const prior = seen.get(k)
      if (prior !== undefined) {
        prior.duplicates += 1
        continue
      }
      seen.set(k, e)
      entries.push(e)
    }
  }
  return { entries, outcome: view.outcome, incomplete: view.incomplete, provisional: entries.some((e) => e.provisional) }
}
