/**
 * look-again.ts — links a local rule/fee passage to a qualifying exception, only where the K15 results
 * already tie the two sentences together with explicit wording. Nothing is searched for here and nothing
 * is inferred from topical closeness.
 *
 * Two sources of evidence, both reused as they are:
 *   (1) fee-amendment: findLocalRelations() pairs a fee sentence of one source with a sentence of a
 *       DIFFERENT source that says the same named fee is waived (r.waives; bearer-only wording is not linked) (anchored on the fee
 *       name, with agreeing amounts and scope identifiers).
 *   (2) inline exception: findLocalExceptions() found a favorable exception with plan, channel and day
 *       limits AND an ordinary rule before it, and the exception sentence points back to that rule with an
 *       explicit demonstrative ("This fee is waived when ..."). The demonstrative's noun must occur in the
 *       rule sentence. Without that pointer the pair is not linked.
 *
 * Every side carries absolute offsets in the canonical source text, so each can be opened in the original
 * on its own. It never says that an exception applies to the reader or that a condition is met.
 * Pure and synchronous: no network, no storage, no provider.
 */

import { sentencesOf, type LocalRead, type LocalReadPassage } from './local-read'
import { findLocalRelations, type LocalRelations } from './local-relations'
import { findLocalExceptions, type LocalExceptionResult } from './local-exception-scope'

export type LookAgainKind = 'fee-amendment' | 'inline-exception'
export type LookAgainScopeKind = 'terms' | 'bearer' | 'pointer' | 'plan' | 'channel' | 'days' | 'conditional' | 'discretionary'

export interface LookAgainSide {
  readonly passage: LocalReadPassage
  /** Offsets in the canonical source text (UTF-16, end exclusive). */
  readonly start: number
  readonly end: number
  /** Exact slice of the source at those offsets. */
  readonly text: string
}

export interface LookAgainScope {
  readonly kind: LookAgainScopeKind
  /** Exact source wording, or '' for the two flag kinds that carry no wording. */
  readonly text: string
}

export interface LookAgainLink {
  readonly key: string
  readonly kind: LookAgainKind
  readonly rule: LookAgainSide
  readonly exception: LookAgainSide
  readonly scope: readonly LookAgainScope[]
}

const L = '(?<![\\p{L}\\p{N}])'
// "This fee", "that charge", "the foregoing fee": a demonstrative that points back at an earlier noun.
const ANAPHOR_RE = new RegExp(`${L}(?:this|that|such|the\\s+(?:foregoing|above|aforementioned|preceding|said)|said)\\s+(\\p{L}+)`, 'iu')
const NOT_A_NOUN = new Set([
  'is', 'are', 'was', 'were', 'be', 'been', 'will', 'shall', 'may', 'can', 'could', 'would', 'should', 'must', 'does', 'do', 'has', 'have',
  'applies', 'apply', 'also', 'only', 'not', 'the', 'a', 'an', 'and', 'or', 'if', 'when', 'for', 'to', 'of', 'in', 'on', 'at', 'by',
])
const WORD_RE = /\p{L}+/gu
const MAX_LINKS_PER_RULE = 4

function sideOf(passage: LocalReadPassage, start: number, end: number): LookAgainSide | null {
  if (!(start >= 0 && end > start && end <= passage.text.length)) return null
  return { passage, start: passage.start + start, end: passage.start + end, text: passage.text.slice(start, end) }
}

/** The explicit pointer in the exception sentence, when its noun also occurs in the rule sentence. */
function pointerTo(exceptionSentence: string, triggerStart: number, ruleSentence: string): string | null {
  const m = ANAPHOR_RE.exec(exceptionSentence)
  if (m === null || m.index >= triggerStart) return null
  // The word right after the demonstrative is the noun that must point back into the rule sentence.
  const noun = m[1].toLowerCase()
  if (noun.length < 3 || NOT_A_NOUN.has(noun)) return null
  const ruleWords = new Set(ruleSentence.toLowerCase().match(WORD_RE) ?? [])
  return ruleWords.has(noun) ? m[0] : null
}

function pushLink(index: Map<string, LookAgainLink[]>, link: LookAgainLink): void {
  const key = link.rule.passage.key
  const list = index.get(key) ?? []
  if (list.length >= MAX_LINKS_PER_RULE || list.some((l) => l.key === link.key)) return
  list.push(link)
  index.set(key, list)
}

/**
 * Links keyed by the passage key of the RULE side. A passage that has no entry has no supported exception
 * and keeps its plain source reading.
 */
export function findLookAgain(
  read: LocalRead,
  parts?: { readonly relations?: LocalRelations; readonly exceptions?: LocalExceptionResult },
): ReadonlyMap<string, readonly LookAgainLink[]> {
  const index = new Map<string, LookAgainLink[]>()
  const relations = parts?.relations ?? findLocalRelations(read.passages)
  for (const r of relations.fee) {
    // Bearer-only wording ("is paid by the tenant") does not prove a change; it stays in the relations panel.
    if (!r.waives) continue
    const rule = sideOf(r.fee.passage, r.fee.start, r.fee.end)
    const exception = sideOf(r.amendment.passage, r.amendment.start, r.amendment.end)
    if (rule === null || exception === null) continue
    const scope: LookAgainScope[] = []
    if (r.sharedTerms.length > 0) scope.push({ kind: 'terms', text: r.sharedTerms.join(' · ') })
    if (r.bearerWording !== null) scope.push({ kind: 'bearer', text: r.bearerWording })
    if (r.amendmentConditional) scope.push({ kind: 'conditional', text: '' })
    pushLink(index, { key: `fee:${r.key}`, kind: 'fee-amendment', rule, exception, scope })
  }

  const found = parts?.exceptions ?? findLocalExceptions(read.passages)
  for (const ex of found.exceptions) {
    if (ex.ordinary === undefined) continue
    const rule = sideOf(ex.ordinary.passage, ex.ordinary.start, ex.ordinary.end)
    const exception = sideOf(ex.passage, ex.group.start, ex.group.end)
    if (rule === null || exception === null) continue
    const first = sentencesOf(ex.passage.text).find((s) => s.start === ex.group.start)
    if (first === undefined) continue
    const pointer = pointerTo(first.text, ex.trigger.start - first.start, rule.text)
    if (pointer === null) continue
    const slice = (s: { start: number; end: number }): string => ex.passage.text.slice(s.start, s.end)
    const scope: LookAgainScope[] = [
      { kind: 'pointer', text: pointer },
      { kind: 'plan', text: slice(ex.plan.span) },
      { kind: 'channel', text: slice(ex.channel.span) },
      { kind: 'days', text: slice(ex.days.span) },
    ]
    if (ex.discretionary) scope.push({ kind: 'discretionary', text: '' })
    pushLink(index, { key: `inline:${ex.key}`, kind: 'inline-exception', rule, exception, scope })
  }
  return index
}
