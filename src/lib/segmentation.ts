/**
 * Paragraph segmentation for Haunted Terms — S1
 *
 * Spec: ING-1 — segment text into traceable clauses without inventing words.
 *
 * Convention: offsets are UTF-16 code-unit indices (String.prototype.slice compatible).
 *
 * Algorithm:
 *   1. Primary split: one or more blank lines (\n\n+).
 *   2. Fallback: single newlines, when no blank lines exist.
 *   3. Trim leading/trailing whitespace from each segment; discard empty segments.
 *   4. Paragraphs longer than MAX_PARAGRAPH_LENGTH are split at surrogate-safe
 *      boundaries (never in the middle of a surrogate pair).
 *   5. Every ParagraphSpan.text MUST equal source.slice(start, end) exactly.
 *
 * Long-paragraph splitting IS implemented (step 4). The split is structural only
 * and does not imply semantic clause boundaries.
 */

import type { ParagraphSpan } from '../types'

/**
 * Maximum paragraph length in UTF-16 code units before structural splitting.
 * Long paragraphs will be split at surrogate-safe boundaries.
 */
export const MAX_PARAGRAPH_LENGTH = 4000

/**
 * Advance `pos` backwards until it is not in the middle of a surrogate pair.
 * A high surrogate (0xD800–0xDBFF) at pos-1 means pos is the low surrogate;
 * back up by 1 to keep the pair together.
 */
function surrogateSafeSplitPoint(text: string, pos: number): number {
  if (pos <= 0 || pos >= text.length) return pos
  const prev = text.charCodeAt(pos - 1)
  if (prev >= 0xD800 && prev <= 0xDBFF) {
    // pos-1 is a high surrogate; pos is its low surrogate — step back
    return pos - 1
  }
  return pos
}

/**
 * Segment `text` into non-overlapping paragraph spans.
 * Returns an empty array for empty/whitespace-only input.
 *
 * @param text - Immutable source text (UTF-16 string)
 */
export function segmentParagraphs(text: string, options?: { readonly keepLongParagraphs?: boolean }): readonly ParagraphSpan[] {
  // Default (original reader) behavior is unchanged; only callers that opt in keep long paragraphs whole.
  const maxLength = options?.keepLongParagraphs === true ? Number.POSITIVE_INFINITY : MAX_PARAGRAPH_LENGTH
  if (!text || !text.trim()) return []

  const spans: ParagraphSpan[] = []
  // Primary split: one or more blank lines
  const chunks = text.split(/\n{2,}/)

  // If primary split produces a single chunk, try single-newline split
  const segments = chunks.length > 1 ? chunks : text.split(/\n/)

  let cursor = 0

  for (const raw of segments) {
    // Find the raw segment's position in the original string starting from cursor
    const rawStart = text.indexOf(raw, cursor)
    if (rawStart === -1) {
      // Shouldn't happen with a correct split, but skip rather than corrupt
      continue
    }

    const trimmed = raw.trim()
    if (!trimmed) {
      cursor = rawStart + raw.length
      continue
    }

    // Find the trimmed content offsets within the original string
    const leadingWhitespace = raw.length - raw.trimStart().length
    const start = rawStart + leadingWhitespace
    const end = start + trimmed.length

    // Invariant check: text.slice(start, end) === trimmed
    const extracted = text.slice(start, end)
    if (extracted !== trimmed) {
      // Guard against encoding bugs — skip rather than corrupt the span list
      cursor = rawStart + raw.length
      continue
    }

    if (trimmed.length <= maxLength) {
      spans.push({ index: spans.length, start, end, text: trimmed })
    } else {
      // Split at MAX_PARAGRAPH_LENGTH boundaries, snapping back to avoid
      // splitting a surrogate pair (Finding 2 — Central review 2026-11-04).
      let localStart = start
      while (localStart < end) {
        let localEnd = Math.min(localStart + MAX_PARAGRAPH_LENGTH, end)
        // Snap back if we'd split a surrogate pair
        localEnd = surrogateSafeSplitPoint(text, localEnd)
        // Guard: if snap-back would produce zero-length, advance one full
        // code point (2 code units for a surrogate pair)
        if (localEnd <= localStart) {
          localEnd = Math.min(localStart + 2, end)
        }
        const sliceText = text.slice(localStart, localEnd)
        spans.push({ index: spans.length, start: localStart, end: localEnd, text: sliceText })
        localStart = localEnd
      }
    }

    cursor = rawStart + raw.length
  }

  return spans
}
