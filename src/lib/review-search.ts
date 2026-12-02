/**
 * review-search.ts — K15 S10b/S10c: literal search of the retained original and the verified-citation tour.
 *
 * Pure and browser-safe: no I/O, no clock, no network, no model. Nothing here reads meaning.
 *
 * Search is LITERAL: not a regular expression, not fuzzy, not semantic. The query and an indexed VIEW of the
 * original are folded the same way (per code point: NFD, lower case, combining marks removed), the query is
 * looked for in that folded view, and every match is mapped back to an exact UTF-16 range of the ORIGINAL
 * text. The original string is never changed and the folded view never claims to be the original.
 *   - composed (é) and decomposed (e + U+0301) Spanish text fold to the same letters, so both match;
 *   - a match always starts and ends on a code point boundary of the original (no surrogate pair is split),
 *     and a combining mark that follows the last matched letter is included in the range;
 *   - occurrences may overlap ("aa" in "aaa" gives two hits);
 *   - whitespace is literal (no collapsing): a query matches only where the original has that whitespace;
 *   - boundaries are code points, not grapheme clusters: a query for the first emoji of a ZWJ sequence
 *     matches that code point only.
 * An empty query (nothing searchable after folding) is a different outcome from a genuine zero-match result,
 * and a missing scope / unknown / unavailable source is "unavailable", never zero matches.
 *
 * The tour orders VERIFIED citations (supporting and counter-evidence) by document order, then offset. It is
 * a reading aid, never a ranking. A citation that did not verify has no location and is only counted.
 */

import { recheckReaderTarget, type ReaderTarget, type ReviewView, type SourceMark, type SourceMarkRole } from './review-evidence'
import type { ReviewInputDocument } from './review-types'

/** Upper bound of hits kept (highlighting cost); when more exist the result says so. */
export const MAX_SEARCH_HITS = 2000

const COMBINING = /\p{M}/gu

/** Fold of ONE code point: NFD, lower case, NFD again, combining marks removed. May be '' (a lone mark). */
export function foldCodePoint(cp: string): string {
  return cp.normalize('NFD').toLowerCase().normalize('NFD').replace(COMBINING, '')
}

/** Fold of a whole query, code point by code point (so context-sensitive lower casing never differs from the index). */
export function foldQuery(query: string): string {
  let out = ''
  let i = 0
  while (i < query.length) {
    const code = query.codePointAt(i) as number
    const n = code > 0xffff ? 2 : 1
    out += foldCodePoint(query.slice(i, i + n))
    i += n
  }
  return out
}

/** The query has nothing to search for: empty, whitespace only, or only combining marks. */
export function isEmptyQuery(query: string): boolean {
  return query.trim() === '' || foldQuery(query) === ''
}

export interface SearchIndex {
  readonly textLength: number
  /** The folded view. NOT the original text; only used to find where matches are. */
  readonly folded: string
  /** For each UTF-16 unit of `folded`: start of the original code point that produced it. */
  readonly starts: readonly number[]
  /** For each unit of `folded`: end of that original code point, including trailing combining marks. */
  readonly ends: readonly number[]
  /** For each unit of `folded`: it is the first unit produced by its original code point. */
  readonly first: readonly boolean[]
}

export function buildSearchIndex(text: string): SearchIndex {
  const starts: number[] = []
  const ends: number[] = []
  const first: boolean[] = []
  const parts: string[] = []
  const cache = new Map<string, string>()
  let lastFrom = -1
  let units = 0
  let i = 0
  while (i < text.length) {
    const code = text.codePointAt(i) as number
    const n = code > 0xffff ? 2 : 1
    let folded: string
    if (code < 0x80) {
      folded = code >= 65 && code <= 90 ? String.fromCharCode(code + 32) : text.charAt(i)
    } else {
      const ch = text.slice(i, i + n)
      const hit = cache.get(ch)
      if (hit === undefined) {
        folded = foldCodePoint(ch)
        cache.set(ch, folded)
      } else {
        folded = hit
      }
    }
    if (folded.length === 0) {
      // A combining mark of its own: it belongs to the letter before it.
      if (lastFrom >= 0) for (let k = lastFrom; k < units; k += 1) ends[k] = i + n
    } else {
      lastFrom = units
      for (let k = 0; k < folded.length; k += 1) {
        starts.push(i)
        ends.push(i + n)
        first.push(k === 0)
      }
      units += folded.length
      parts.push(folded)
    }
    i += n
  }
  return { textLength: text.length, folded: parts.join(''), starts, ends, first }
}

export interface RangeHit {
  /** UTF-16 offsets into the ORIGINAL text. */
  start: number
  end: number
}

/** All matches of an already folded, non-empty query in an index, in offset order, overlaps included. */
export function findInIndex(index: SearchIndex, foldedQuery: string, maxHits: number = MAX_SEARCH_HITS): { hits: RangeHit[]; truncated: boolean } {
  const hits: RangeHit[] = []
  if (foldedQuery === '') return { hits, truncated: false }
  const { folded, starts, ends, first } = index
  let from = 0
  let truncated = false
  while (from <= folded.length - foldedQuery.length) {
    const at = folded.indexOf(foldedQuery, from)
    if (at < 0) break
    const endUnit = at + foldedQuery.length
    if (first[at] === true && (endUnit >= folded.length || first[endUnit] === true)) {
      if (hits.length >= maxHits) {
        truncated = true
        break
      }
      hits.push({ start: starts[at] as number, end: ends[endUnit - 1] as number })
    }
    from = at + 1
  }
  return { hits, truncated }
}

// ─── Scope and multi-source search ───────────────────────────────────────────

export type SearchScope = { kind: 'document'; documentId: string } | { kind: 'all' }

/** `text` null = this source cannot be searched (not readable / not verified yet). It is never "zero matches". */
export interface SearchSource {
  id: string
  text: string | null
}

export interface SearchHit {
  documentId: string
  start: number
  end: number
}

export type SearchUnavailableReason = 'no-scope' | 'unknown-document' | 'no-sources' | 'source-unavailable'

export type SearchOutcome =
  | { status: 'unavailable'; reason: SearchUnavailableReason }
  | { status: 'empty-query' }
  | {
      status: 'results'
      /** Deterministic order: supplied source order, then start, then end. */
      hits: SearchHit[]
      perDocument: { documentId: string; count: number }[]
      truncated: boolean
      /** Sources of the scope that could not be searched (their absence of hits means nothing). */
      unavailableSources: string[]
      /** Every source of the scope was searched. */
      complete: boolean
    }

export interface SearchOptions {
  /** Index provider (lets the caller cache). Default builds a fresh one. */
  getIndex?: (id: string, text: string) => SearchIndex
  maxHits?: number
}

export function searchSources(sources: readonly SearchSource[], scope: SearchScope | null, query: string, options: SearchOptions = {}): SearchOutcome {
  if (scope === null) return { status: 'unavailable', reason: 'no-scope' }
  let inScope: readonly SearchSource[]
  if (scope.kind === 'document') {
    const one = sources.find((s) => s.id === scope.documentId)
    if (one === undefined) return { status: 'unavailable', reason: 'unknown-document' }
    if (one.text === null) return { status: 'unavailable', reason: 'source-unavailable' }
    inScope = [one]
  } else {
    if (sources.length === 0) return { status: 'unavailable', reason: 'no-sources' }
    if (sources.every((s) => s.text === null)) return { status: 'unavailable', reason: 'source-unavailable' }
    inScope = sources
  }
  if (isEmptyQuery(query)) return { status: 'empty-query' }
  const folded = foldQuery(query)
  const max = options.maxHits !== undefined ? options.maxHits : MAX_SEARCH_HITS
  const getIndex = options.getIndex ?? ((_id: string, text: string) => buildSearchIndex(text))
  const hits: SearchHit[] = []
  const perDocument: { documentId: string; count: number }[] = []
  const unavailableSources: string[] = []
  let truncated = false
  for (const s of inScope) {
    if (s.text === null) {
      unavailableSources.push(s.id)
      continue
    }
    const room = max - hits.length
    if (room <= 0) {
      // Not searched because the limit was already reached; this is disclosed as truncation, not as zero.
      truncated = true
      continue
    }
    const found = findInIndex(getIndex(s.id, s.text), folded, room)
    for (const h of found.hits) hits.push({ documentId: s.id, start: h.start, end: h.end })
    perDocument.push({ documentId: s.id, count: found.hits.length })
    if (found.truncated) truncated = true
  }
  return { status: 'results', hits, perDocument, truncated, unavailableSources, complete: unavailableSources.length === 0 }
}

/** Search navigation with wrap-around. count 0 => null. From no current hit: next = first, previous = last. */
export function stepHit(count: number, current: number | null, direction: 1 | -1): number | null {
  if (!Number.isInteger(count) || count <= 0) return null
  if (current === null || current < 0 || current >= count) return direction === 1 ? 0 : count - 1
  return (current + direction + count) % count
}

export function encodeScope(scope: SearchScope | null): string {
  if (scope === null) return ''
  return scope.kind === 'all' ? 'all' : `doc:${scope.documentId}`
}

export function decodeScope(value: string): SearchScope | null {
  if (value === 'all') return { kind: 'all' }
  if (value.startsWith('doc:') && value.length > 4) return { kind: 'document', documentId: value.slice(4) }
  return null
}

// ─── Verified-citation tour ──────────────────────────────────────────────────

export interface TourStep {
  /** The mark key (owner + role + position); unique across the envelope. */
  key: string
  documentId: string
  start: number
  end: number
  role: SourceMarkRole
  ownerKey: string
}

/**
 * Every verified mark (support AND counter), ordered by position of its document in the dossier, then start,
 * then end, then role (support first), then key. Deterministic; carries no importance or severity.
 */
export function buildTourSteps(marks: readonly SourceMark[], documentOrder: readonly string[]): TourStep[] {
  const rank = (id: string): number => {
    const i = documentOrder.indexOf(id)
    return i < 0 ? Number.MAX_SAFE_INTEGER : i
  }
  const roleRank = (r: SourceMarkRole): number => (r === 'support' ? 0 : 1)
  return marks
    .map((m) => ({ key: m.key, documentId: m.documentId, start: m.start, end: m.end, role: m.role, ownerKey: m.ownerKey }))
    .sort(
      (a, b) =>
        rank(a.documentId) - rank(b.documentId) ||
        a.start - b.start ||
        a.end - b.end ||
        roleRank(a.role) - roleRank(b.role) ||
        (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    )
}

/**
 * Where the reader is in the tour. A remembered step key wins when that step matches the target (several
 * steps can share one range); otherwise the first step with the same document, range and role.
 */
export function tourPosition(
  steps: readonly TourStep[],
  target: Pick<ReaderTarget, 'documentId' | 'start' | 'end' | 'role'> | null,
  preferredKey: string | null,
): number | null {
  if (target === null) return null
  const matches = (s: TourStep): boolean =>
    s.documentId === target.documentId && s.start === target.start && s.end === target.end && (target.role === null || target.role === s.role)
  if (preferredKey !== null) {
    const i = steps.findIndex((s) => s.key === preferredKey)
    if (i >= 0 && matches(steps[i] as TourStep)) return i
  }
  const j = steps.findIndex(matches)
  return j >= 0 ? j : null
}

/** Tour navigation WITHOUT wrap-around. null = there is no such step. From no position: next = first, previous = last. */
export function stepTour(steps: readonly TourStep[], position: number | null, direction: 1 | -1): number | null {
  if (steps.length === 0) return null
  if (position === null || position < 0 || position >= steps.length) return direction === 1 ? 0 : steps.length - 1
  const next = position + direction
  return next < 0 || next >= steps.length ? null : next
}

/** The reader target of a tour step, re-verified against the documents; null if it no longer verifies. */
export function readerTargetForStep(step: TourStep, docs: readonly ReviewInputDocument[], navKey: string | null): ReaderTarget | null {
  const doc = docs.find((d) => d.id === step.documentId)
  if (doc === undefined) return null
  if (step.end > doc.text.length || step.start < 0 || step.end <= step.start) return null
  const target: ReaderTarget = {
    documentId: doc.id,
    version: doc.version,
    hash: doc.hash,
    start: step.start,
    end: step.end,
    literal: doc.text.slice(step.start, step.end),
    role: step.role,
    navKey,
  }
  return recheckReaderTarget(target, docs).status === 'verified' ? target : null
}

/**
 * How many cited quotes of claims and disputes could NOT be located. They are counted, never given a position.
 * SM5c: a reference to a PAGE of an original PDF is not a quote and is not counted here (it never had a text
 * location to find); page references are reported by their own section of the evidence.
 */
export function countUnlocatedCitations(view: ReviewView): number {
  let n = 0
  const count = (spans: readonly { status: string; page?: unknown }[]): void => {
    for (const s of spans) if (s.status !== 'verified' && s.page === undefined) n += 1
  }
  for (const stage of view.stages) {
    for (const c of stage.claims) {
      count(c.supporting)
      count(c.counter)
    }
    for (const d of stage.disputes) {
      count(d.supporting)
      count(d.counter)
    }
  }
  return n
}
