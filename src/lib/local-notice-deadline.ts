/**
 * local-notice-deadline.ts — a scoped shorter notice deadline that replaces a general one (Exceptions only).
 *
 * SCOPE: sentence-level, conservative wording cues, independent of renewal. A sentence qualifies when it
 *   - is about a notice (notice word), names exactly one new duration, and is scoped (it names who or what it
 *     covers, or refers to the general rule);
 *   - that duration is shorter than every comparable duration of the ordinary notice rule it replaces; and
 *   - the ordinary rule is grounded: an earlier sentence of the passage (or the preceding paragraph of the same
 *     source) that is an unscoped notice rule with one duration and the same notice term ("delivery notice",
 *     "notice of delivery"), or the sentence itself says it substitutes ("instead of", "notwithstanding", ...).
 * A standalone notice deadline is never tagged. The result is Exceptions evidence only: nothing here says an
 * agreement may be ended or a renewal prevented, and nothing is translated or altered.
 *
 * Pure and synchronous: no network, no storage, no provider.
 */

import { hasNoticeWord, hasScopeOrGeneralRule } from './clause-evidence'
import {
  DURATION_CONTEXT_RE,
  MODIFIER_RE,
  PRICE_NOTICE_RE,
  REMINDER_RE,
  REPLACED_RE,
  durationsOf,
  hasRestrictedSubject,
  type Duration,
} from './local-renewal-notice'

const NOTICE_STOP = new Set(['the', 'a', 'an', 'any', 'such', 'that', 'this', 'written', 'prior', 'advance', 'further', 'final', 'formal', 'of', 'with', 'no', 'and', 'or', 'to', 'by', 'give', 'send', 'its', 'your', 'our', 'their'])
const KEY_BEFORE_RE = /(?<![\p{L}\p{N}])([\p{L}]+)\s+notices?(?![\p{L}\p{N}])/giu
const KEY_AFTER_RE = /(?<![\p{L}\p{N}])notices?\s+(?:of|about|for)\s+(?:(?:the|a|an|any|each)\s+)?([\p{L}]+)/giu

/** The words that say what the notice is about ("delivery notice", "notice of delivery"), lowercased. */
function noticeKeys(sentence: string): Set<string> {
  const keys = new Set<string>()
  for (const m of sentence.matchAll(KEY_BEFORE_RE)) if (!NOTICE_STOP.has(m[1].toLowerCase())) keys.add(m[1].toLowerCase().replace(/s$/, ''))
  for (const m of sentence.matchAll(KEY_AFTER_RE)) if (!NOTICE_STOP.has(m[1].toLowerCase())) keys.add(m[1].toLowerCase().replace(/s$/, ''))
  return keys
}

/** The one duration of a sentence that sits next to notice timing wording, or null when it is not a single clear value. */
function noticeDuration(sentence: string): Duration | null {
  const all = durationsOf(sentence)
  const near = all.filter((d) => DURATION_CONTEXT_RE.test(sentence.slice(Math.max(0, d.start - 30), d.end + 30)))
  const chosen = all.length === 1 ? all : near
  return chosen.length === 1 ? chosen[0] : null
}

export interface NoticeStandard {
  readonly keys: ReadonlySet<string>
  readonly duration: Duration
}

/** Ordinary notice rules of some sentences: unscoped, unmodified notice sentences with one clear duration. */
export function ordinaryNoticeRules(sentences: readonly { text: string }[]): NoticeStandard[] {
  const out: NoticeStandard[] = []
  for (const s of sentences) {
    if (!hasNoticeWord(s.text) || PRICE_NOTICE_RE.test(s.text) || REMINDER_RE.test(s.text)) continue
    if (hasScopeOrGeneralRule(s.text) || hasRestrictedSubject(s.text) || MODIFIER_RE.test(s.text)) continue
    const duration = noticeDuration(s.text)
    if (duration !== null) out.push({ keys: noticeKeys(s.text), duration })
  }
  return out
}

const INSTEAD_RE = /^(?:instead|alternatively|in\s+lieu\s+of|in\s+place\s+of)(?![\p{L}\p{N}])/iu
const PERMISSION_RE = /(?<![\p{L}\p{N}])(?:may|can|is\s+(?:permitted|allowed|entitled)\s+to|are\s+(?:permitted|allowed|entitled)\s+to)(?![\p{L}\p{N}])/iu

// Renewal or ending wording belongs to the renewal-notice evidence, which needs its own earlier rule.
const RENEWAL_CUE_RE = /(?<![\p{L}\p{N}])(?:renew\w*|non-?renew\w*|roll(?:s|ed)?\s+over|auto-?\w+|prevent\w*|stop\w*|cancel\w*|terminat\w*|end(?:s|ed)?|expir\w*|next\s+(?:\w+\s+)?(?:period|term|month|year|booking))(?![\p{L}\p{N}])/iu

export interface ScopedNoticeReplacement {
  /** Exact slice of the sentence (offsets inside the sentence) that grounds the Exceptions mark. */
  readonly literal: string
  readonly start: number
  readonly end: number
}

/** A scoped shorter deadline that replaces an ordinary one, or null. */
export function scopedNoticeReplacement(sentence: string, standards: readonly NoticeStandard[]): ScopedNoticeReplacement | null {
  if (!hasNoticeWord(sentence) || PRICE_NOTICE_RE.test(sentence) || REMINDER_RE.test(sentence)) return null
  if (!(hasScopeOrGeneralRule(sentence) || hasRestrictedSubject(sentence))) return null
  const all = durationsOf(sentence)
  const replaced = [...sentence.matchAll(REPLACED_RE)].flatMap((m) => {
    const from = (m.index ?? 0) + m[0].length - m[1].length
    return all.filter((d) => d.start >= from && d.end <= from + m[1].length)
  })
  const fresh = all.filter((d) => !replaced.some((r) => r.start === d.start))
  if (fresh.length !== 1) return null
  const next = fresh[0]
  const modifier = MODIFIER_RE.exec(sentence)
  if (standards.length === 0) {
    // No earlier ordinary rule to compare with: only an explicit scoped permission to give a timed notice
    // "instead" is evidence of an exception. No general duration is assumed and nothing is compared.
    if (modifier === null || !INSTEAD_RE.test(modifier[0]) || !PERMISSION_RE.test(sentence) || RENEWAL_CUE_RE.test(sentence) || replaced.length > 0) return null
    return { literal: modifier[0], start: modifier.index, end: modifier.index + modifier[0].length }
  }
  const keys = noticeKeys(sentence)
  const grounded = modifier !== null ? standards : standards.filter((s) => s.keys.size > 0 && [...s.keys].some((k) => keys.has(k)))
  if (grounded.length === 0) return null
  if (!grounded.every((s) => s.duration.kind === next.kind && next.hours < s.duration.hours)) return null
  if (!replaced.every((r) => grounded.some((s) => s.duration.kind === r.kind && s.duration.hours === r.hours))) return null
  if (modifier !== null) return { literal: modifier[0], start: modifier.index, end: modifier.index + modifier[0].length }
  // Without substitution wording the deadline phrase itself is the quote: timing words up to the duration.
  const lead = sentence.slice(Math.max(0, next.start - 20), next.start).match(/(?:at\s+least|not\s+less\s+than|no\s+fewer\s+than|no\s+later\s+than|within)\s+$/iu)
  const start = lead === null ? next.start : next.start - lead[0].length
  return { literal: sentence.slice(start, next.end), start, end: next.end }
}
