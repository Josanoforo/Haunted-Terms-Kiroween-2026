/**
 * review-card-citation — the one source citation shown beside the assertion of a result card.
 *
 * It only SELECTS among spans the validated review view already holds (SpanCheck, verified by checkSpan against
 * the retained source: id, version, hash, UTF-16 offsets, literal). It never reads text, matches by wording or
 * creates a location. Each card builds a short ordered list of groups; the first verified span of the first
 * group that has one is the citation.
 *
 * What counts is decided by the group's basis, which is also what the reader is told on screen:
 *   - 'support'      a list the review records as the direct source of this card's assertion
 *   - 'rule'         the quotes of the rule side of a relation
 *   - 'counterpart'  the quotes of the exception / limitation side of a relation
 *   - 'quoted'       quotes inside the card's own notes (actor, scope, conditions, ...); not labelled as support
 *   - 'alternative'  quotes inside alternative readings or missing-premise notes; not labelled as support
 * Counter-evidence and the quotes of a disagreement (objection) are never offered here, so an objection can
 * never be shown as support. A card with no verified span in any group gets no citation at all.
 */

import type { NoteView, SpanCheck } from './review-evidence'

export type CitationBasis = 'support' | 'rule' | 'counterpart' | 'quoted' | 'alternative'

export interface CitationGroup {
  basis: CitationBasis
  spans: readonly SpanCheck[]
}

export type VerifiedSpan = Extract<SpanCheck, { status: 'verified' }>

export interface CardCitation {
  basis: CitationBasis
  span: VerifiedSpan
}

/** Literal quotes up to this many UTF-16 code units are shown whole; longer ones as a marked preview. */
export const CITATION_PREVIEW_MAX = 240

export function pickCitation(groups: readonly CitationGroup[]): CardCitation | null {
  for (const g of groups) {
    for (const s of g.spans) {
      if (s.status === 'verified' && s.literal.length > 0) return { basis: g.basis, span: s }
    }
  }
  return null
}

/** The spans carried by a list of notes, in order. */
export function noteSpans(notes: readonly NoteView[]): SpanCheck[] {
  const out: SpanCheck[] = []
  for (const n of notes) out.push(...n.evidence)
  return out
}

/** The quote as shown: whole when short, else its first characters (never cutting a surrogate pair) and `truncated`. */
export function citationPreview(literal: string, max = CITATION_PREVIEW_MAX): { text: string; truncated: boolean } {
  if (literal.length <= max) return { text: literal, truncated: false }
  let end = max
  const last = literal.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return { text: literal.slice(0, end), truncated: true }
}

/** Stable focus-return key of a card's citation control. Distinct from every quote control key of the same card. */
export function citationKey(cardKey: string): string {
  return `${cardKey}#cite`
}

// ─── Per-card group builders (structural types only, so each view model keeps its own definition) ───

interface HasNotes {
  actor: NoteView[]
  scope: NoteView[]
  conditions: NoteView[]
  exceptions: NoteView[]
  missingPremises: NoteView[]
  alternatives: NoteView[]
}

/** A final or provisional claim. Its objections (disagreements) and its counter-evidence are not candidates. */
export function claimCitationGroups(c: HasNotes & { supporting: SpanCheck[] }): CitationGroup[] {
  return [
    { basis: 'support', spans: c.supporting },
    { basis: 'quoted', spans: noteSpans([...c.actor, ...c.scope, ...c.conditions, ...c.exceptions]) },
    { basis: 'alternative', spans: noteSpans([...c.alternatives, ...c.missingPremises]) },
  ]
}

/** A retained blind-inventory observation. */
export const observationCitationGroups = claimCitationGroups

export function interpretationCitationGroups(it: {
  provisionEvidence: SpanCheck[]
  actor: NoteView[]
  action: NoteView[]
  provisionNote: NoteView[]
  qualifiers: { note: NoteView }[]
  distinctions: { note: NoteView }[]
  alternatives: NoteView[]
  unresolved: { note: NoteView }[]
  embeddedAssessment: NoteView[]
}): CitationGroup[] {
  return [
    { basis: 'support', spans: it.provisionEvidence },
    {
      basis: 'quoted',
      spans: noteSpans([
        ...it.actor,
        ...it.action,
        ...it.provisionNote,
        ...it.qualifiers.map((q) => q.note),
        ...it.distinctions.map((d) => d.note),
        ...it.embeddedAssessment,
      ]),
    },
    { basis: 'alternative', spans: noteSpans([...it.alternatives, ...it.unresolved.map((u) => u.note)]) },
  ]
}

export function scenarioCitationGroups(sc: { sourceEvidence: SpanCheck[] }): CitationGroup[] {
  return [{ basis: 'support', spans: sc.sourceEvidence }]
}

export function relationCitationGroups(r: {
  rule: { evidence: SpanCheck[] }
  counterpart: { evidence: SpanCheck[] }
  scope: { evidence: SpanCheck[] }
  conditions: NoteView[]
  alternatives: NoteView[]
  missingPremises: NoteView[]
}): CitationGroup[] {
  return [
    { basis: 'rule', spans: r.rule.evidence },
    { basis: 'counterpart', spans: r.counterpart.evidence },
    { basis: 'quoted', spans: [...r.scope.evidence, ...noteSpans(r.conditions)] },
    { basis: 'alternative', spans: noteSpans([...r.alternatives, ...r.missingPremises]) },
  ]
}

/** An assessment of a claim or interpretation: its evidence is quoted for the verdict, which may be negative, so it is not 'support'. */
export function assessmentCitationGroups(b: { evidence: SpanCheck[]; conditions: NoteView[]; alternatives: NoteView[]; missingPremises: NoteView[] } | null): CitationGroup[] {
  if (b === null) return []
  return [
    { basis: 'quoted', spans: [...b.evidence, ...noteSpans(b.conditions)] },
    { basis: 'alternative', spans: noteSpans([...b.alternatives, ...b.missingPremises]) },
  ]
}

/** A sourced calculation: the quotes it was computed from. */
export function calcCitationGroups(c: {
  anchor: { span: SpanCheck } | null
  duration: { span: SpanCheck } | null
  convention: { span: SpanCheck } | null
  operands: { span: SpanCheck }[]
  basisSpans: SpanCheck[]
  qualification: SpanCheck[]
}): CitationGroup[] {
  return [
    {
      basis: 'quoted',
      spans: [
        ...c.operands.map((o) => o.span),
        ...(c.anchor ? [c.anchor.span] : []),
        ...(c.duration ? [c.duration.span] : []),
        ...(c.convention ? [c.convention.span] : []),
        ...c.basisSpans,
        ...c.qualification,
      ],
    },
  ]
}
