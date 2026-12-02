/**
 * anchor-text.ts — deterministic TEXT→paragraph anchoring (outcome O1, P-05 / 5.7).
 *
 * Some references the model reports are NAMES or LABELS rather than grounded
 * offsets: a missing/incorporated document ("Política de Privacidad"), or a
 * cross-reference locator ("cláusula 12", "Section 4.2"). These carry no
 * [start,end) span, so the offset-based `anchorFindingsToClauses` cannot place
 * them. This module locates such a reference by searching the SOURCE TEXT for
 * the literal needle and mapping the first match offset back to the paragraph
 * that contains it.
 *
 * Invariants (per analysis-architecture + product-principles):
 *  - DETERMINISTIC: same inputs → same output. No model call, no text mutation.
 *  - NEVER fabricates a location. If the needle is not found literally (after a
 *    conservative whitespace normalisation), the result is `null` — the caller
 *    marks the item "no localizado en el texto" / "not located in the text" and
 *    renders it as plain text rather than a working link. Items are NEVER
 *    dropped.
 *  - The match is a plain substring search over the IMMUTABLE source text; the
 *    paragraphs supplied MUST be the canonical segmentation of that same text
 *    (paragraph.text === sourceText.slice(start, end)).
 */

import type { ParagraphSpan } from '../types'

/**
 * Result of locating a textual reference within the rendered paragraphs.
 *
 * K13 (K1 D2): the range is NOT always the match itself.
 *  - `normalized: false` (exact match): `rangeStart`/`rangeEnd` are the exact UTF-16 offsets of the
 *    first literal occurrence of the needle in the source text (end exclusive).
 *  - `normalized: true` (case/whitespace-insensitive match): the needle was found only inside the
 *    NORMALISED text of a paragraph, so no exact character offset exists; `rangeStart`/`rangeEnd`
 *    are the BOUNDS OF THE WHOLE PARAGRAPH that contains it.
 * Use `paragraphIndex` to navigate. Do not use the range to highlight or slice the match unless
 * `normalized` is false. (These fields were called matchStart/matchEnd before K13; no caller read them.)
 */
export interface TextAnchor {
  /** 0-based paragraph index the needle was found in. */
  readonly paragraphIndex: number
  /** UTF-16 offset: the match START when `normalized` is false; the PARAGRAPH start when true. */
  readonly rangeStart: number
  /** UTF-16 offset (exclusive): the match END when `normalized` is false; the PARAGRAPH end when true. */
  readonly rangeEnd: number
  /** true when only a whitespace/case-normalised match was found: the range is then the paragraph's bounds, not the match. */
  readonly normalized: boolean
}

/**
 * Collapse runs of whitespace to a single space, trim, and lower-case. Used to
 * tolerate line-wrapping and capitalisation differences between a model-reported
 * reference and the source (e.g. a title the model capitalised differently, or
 * broken across two lines). Punctuation is NOT stripped.
 */
function normWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * Map a source offset to the paragraph that contains it. Paragraphs are
 * half-open [start, end); an offset exactly at a paragraph end belongs to the
 * NEXT paragraph that starts there, otherwise to the paragraph whose range
 * contains it. Returns -1 when the offset falls outside every paragraph (e.g.
 * inter-paragraph whitespace).
 */
function paragraphAtOffset(paragraphs: readonly ParagraphSpan[], offset: number): number {
  for (const p of paragraphs) {
    if (offset >= p.start && offset < p.end) return p.index
  }
  return -1
}

/**
 * Locate `needle` within `sourceText` and return the paragraph it lands in.
 *
 * Strategy (first match wins, deterministic):
 *  1. Exact substring search in the raw source. If found and the offset maps to
 *     a paragraph, return it (normalized:false; the range is the exact match).
 *  2. Otherwise, a case- and whitespace-insensitive search: both the needle and
 *     each paragraph's text are normalised with `normWs` (collapse whitespace,
 *     lower-case), and the first paragraph whose normalised text CONTAINS the
 *     normalised needle is returned (normalized:true; the range is that
 *     paragraph's bounds, NOT the match - the match has no exact offset here).
 *
 * Returns `null` when the needle is empty/whitespace, or cannot be located by
 * either strategy. The caller MUST treat `null` as "not located" and keep the
 * item as plain, unlinked text.
 */
export function findClauseForText(
  paragraphs: readonly ParagraphSpan[],
  sourceText: string,
  needle: string,
): TextAnchor | null {
  if (!needle || !needle.trim()) return null
  if (!sourceText || paragraphs.length === 0) return null

  // 1. Exact substring in the raw source.
  const exactIdx = sourceText.indexOf(needle)
  if (exactIdx >= 0) {
    const pIdx = paragraphAtOffset(paragraphs, exactIdx)
    if (pIdx >= 0) {
      return { paragraphIndex: pIdx, rangeStart: exactIdx, rangeEnd: exactIdx + needle.length, normalized: false }
    }
  }

  // 2. Whitespace-normalised containment, per paragraph, in document order.
  const normNeedle = normWs(needle)
  if (!normNeedle) return null
  for (const p of paragraphs) {
    if (normWs(p.text).includes(normNeedle)) {
      return { paragraphIndex: p.index, rangeStart: p.start, rangeEnd: p.end, normalized: true }
    }
  }

  return null
}

/** A located (or not-located) reference item, name preserved verbatim. */
export interface AnchoredReference {
  /** The reference text EXACTLY as supplied (never rewritten). */
  readonly label: string
  /** The paragraph index it anchors to, or null when not located. */
  readonly paragraphIndex: number | null
  /** Whitespace-normalised match (diagnostic); false for exact or not-located. */
  readonly normalized: boolean
}

/**
 * Anchor a list of textual references to clauses, preserving every item and its
 * order. Items that cannot be located keep `paragraphIndex: null`; nothing is
 * dropped or deduplicated (the caller decides presentation).
 */
export function anchorReferences(
  references: readonly string[],
  paragraphs: readonly ParagraphSpan[],
  sourceText: string,
): readonly AnchoredReference[] {
  return references.map((label) => {
    const hit = findClauseForText(paragraphs, sourceText, label)
    return {
      label,
      paragraphIndex: hit ? hit.paragraphIndex : null,
      normalized: hit ? hit.normalized : false,
    }
  })
}
