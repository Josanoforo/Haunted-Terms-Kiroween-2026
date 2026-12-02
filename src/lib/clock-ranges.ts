/**
 * clock-ranges.ts — pure, browser-only detection and comparison of explicit clock ranges quoted in
 * source passages.
 *
 * SCOPE: arithmetic over displayed times only. It never translates or alters source text, never
 * decides which clause governs, never states a legal conflict or applicability, and assumes nothing
 * about the day, time zone or calendar: the caller states that assumption next to every result.
 *
 * Supported (case-insensitive) ONLY: 24-hour HH:MM pairs (two-digit hour 00-23, minutes 00-59) with
 * an explicit range connector:
 *   from HH:MM to HH:MM · between HH:MM and HH:MM · entre [las] HH:MM y [las] HH:MM ·
 *   de|desde [las] HH:MM a|hasta [las] HH:MM · HH:MM-HH:MM (hyphen, en dash or em dash).
 * The article (la/las) is optional on either Spanish endpoint and stays inside the exact literal.
 * Only forward same-day ranges (end later than start). Not detected: AM/PM, other formats, equal or
 * backwards (overnight) ranges, chained times, times that touch letters, seconds, decimals or an
 * offset (so ISO timestamps are never read as a clock), ranges whose own sentence contains a
 * negation word anywhere (before or after the range), and times not joined by a connector above.
 * The literal is only a clock expression found in the text: it is never presented as an allowed or
 * available schedule.
 */

import type { LocalReadPassage } from './local-read'

const T =
  '(?<![\\p{L}\\p{N}:.,])(?:[01]\\d|2[0-3]):[0-5]\\d(?![\\p{L}\\p{N}:])(?!\\.\\d)(?!,\\d)(?![+\\u2212]\\d)(?!\\s*[ap]\\.?\\s?m(?![\\p{L}\\p{N}]))'
const W = '(?<![\\p{L}\\p{N}])'
const A = '(?:(?:las|la)\\s+)?'

const RANGE_RE = new RegExp(
  [
    `${W}from\\s+${T}\\s+to\\s+${T}`,
    `${W}between\\s+${T}\\s+and\\s+${T}`,
    `${W}entre\\s+${A}${T}\\s+y\\s+${A}${T}`,
    `${W}(?:de|desde)\\s+${A}${T}\\s+(?:a|hasta)\\s+${A}${T}`,
    `${T}\\s*[-\u2013\u2014]\\s*${T}`,
  ].join('|'),
  'giu',
)
const TIME_RE = new RegExp(T, 'gu')
const TRAILING_CHAIN_RE = new RegExp(`^\\s*(?:to|hasta|[-\\u2013\\u2014])\\s*${T}`, 'iu')
const LEADING_CHAIN_RE = new RegExp(`${T}\\s*(?:to|hasta|[-\\u2013\\u2014])\\s*$`, 'iu')
const NEGATIONS = new Set([
  'not', 'no', 'never', 'nor', 'neither', 'cannot', 'none', 'nobody', 'except', 'excluding', 'outside', 'without',
  'prohibited', 'forbidden', 'unavailable',
  'nunca', 'jam\u00e1s', 'ni', 'ning\u00fan', 'ninguna', 'ninguno', 'nadie', 'salvo', 'excepto', 'fuera', 'sin', 'tampoco',
  'prohibido', 'prohibida', 'proh\u00edbe', 'prohibe',
])
const SENTENCE_BREAK_RE = /[!?;\n]|\.(?=\s|$)/g

export interface ClockRange {
  /** Offsets of the exact matched range inside the text that was scanned (UTF-16). */
  readonly start: number
  readonly end: number
  /** Exact slice of the scanned text. */
  readonly literal: string
  /** Minutes since 00:00. `from` < `to` always. */
  readonly from: number
  readonly to: number
}

/** True when any word of the range's own sentence (before or after the range) is a negation word. */
function negated(text: string, start: number, end: number): boolean {
  let from = 0
  let to = text.length
  for (const m of text.matchAll(SENTENCE_BREAK_RE)) {
    const i = m.index ?? 0
    if (i < start) from = i + 1
    else if (i >= end) {
      to = i
      break
    }
  }
  const around = `${text.slice(from, start)} ${text.slice(end, to)}`
  for (const m of around.matchAll(/[\p{L}'\u2019]+/gu)) {
    const w = m[0].toLowerCase()
    if (NEGATIONS.has(w) || w.endsWith("n't") || w.endsWith('n\u2019t')) return true
  }
  return false
}

function minutesOf(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
}

/** Find the supported, unambiguous clock ranges in `text`, in order of appearance. */
export function findClockRanges(text: string): ClockRange[] {
  const out: ClockRange[] = []
  for (const m of text.matchAll(RANGE_RE)) {
    const start = m.index ?? 0
    const literal = m[0]
    const end = start + literal.length
    const times: string[] = []
    for (const t of literal.matchAll(TIME_RE)) times.push(t[0])
    if (times.length !== 2) continue
    const from = minutesOf(times[0])
    const to = minutesOf(times[1])
    if (to <= from) continue
    if (TRAILING_CHAIN_RE.test(text.slice(end, end + 40))) continue
    if (LEADING_CHAIN_RE.test(text.slice(Math.max(0, start - 40), start))) continue
    if (negated(text, start, end)) continue
    out.push({ start, end, literal, from, to })
  }
  return out
}

/** One detected range in a specific passage of a specific source. */
export interface ClockOccurrence {
  /** Unique per source and location, so repeated identical ranges stay distinct. */
  readonly key: string
  readonly passage: LocalReadPassage
  /** Offsets of the matched range in the canonical source text. */
  readonly start: number
  readonly end: number
  /** Offsets inside `passage.text`. */
  readonly localStart: number
  readonly localEnd: number
  readonly literal: string
  readonly from: number
  readonly to: number
}

/** Occurrences over unique passages (pass each passage once, never the per-topic groups). */
export function clockOccurrences(passages: readonly LocalReadPassage[]): ClockOccurrence[] {
  const out: ClockOccurrence[] = []
  const seen = new Set<string>()
  for (const p of passages) {
    if (seen.has(p.key)) continue
    seen.add(p.key)
    for (const r of findClockRanges(p.text)) {
      out.push({
        key: `${p.docId}:${p.start + r.start}-${p.start + r.end}`,
        passage: p,
        start: p.start + r.start,
        end: p.start + r.end,
        localStart: r.start,
        localEnd: r.end,
        literal: r.literal,
        from: r.from,
        to: r.to,
      })
    }
  }
  return out
}

export type ClockComparison =
  | { readonly kind: 'separate'; readonly gap: number; readonly firstEnds: number; readonly nextStarts: number }
  | { readonly kind: 'touch'; readonly at: number }
  | { readonly kind: 'overlap'; readonly from: number; readonly to: number; readonly minutes: number }

/** Compare two forward ranges on one abstract clock day. */
export function compareClockRanges(
  a: { readonly from: number; readonly to: number },
  b: { readonly from: number; readonly to: number },
): ClockComparison {
  const [first, next] = a.from <= b.from ? [a, b] : [b, a]
  const lo = Math.max(a.from, b.from)
  const hi = Math.min(a.to, b.to)
  if (lo < hi) return { kind: 'overlap', from: lo, to: hi, minutes: hi - lo }
  if (lo === hi) return { kind: 'touch', at: lo }
  return { kind: 'separate', gap: lo - hi, firstEnds: first.to, nextStarts: next.from }
}

export function formatClock(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}
