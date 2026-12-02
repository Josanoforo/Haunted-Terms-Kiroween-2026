/**
 * manifestation.ts — option T offset→clause anchoring (outcome 2).
 *
 * After a model analysis with status 'ok', each finding's `literal` is grounded
 * to [start,end) in the source. Each rendered clause (paragraph) carries its own
 * [start,end). This module maps findings to clauses by a deterministic OFFSET
 * lookup — no new analysis, no model call, no text mutation. A finding whose
 * span cannot be mapped to a rendered clause is reported as UNANCHORED (honest
 * non-anchoring), never drawn with an approximate mark.
 *
 * A finding's literal MAY cross clause boundaries; it is marked in each clause
 * part, but only the clause where the literal STARTS carries the badge + link.
 */

export interface AnchorFindingInput {
  readonly id: string
  readonly start: number
  readonly end: number
  /** document-order index (1-based) assigned at presentation */
  readonly n: number
  /** 'potentially-abusive' | 'practical-disadvantage' | undefined(=flagged) */
  readonly observationType?: string
}

export interface ClauseSpan {
  readonly index: number
  readonly start: number
  readonly end: number
}

/** A marked run inside one clause: [from,to) are offsets RELATIVE to the clause. */
export interface ClauseMark {
  readonly findingId: string
  readonly findingN: number
  readonly from: number
  readonly to: number
  /** true only in the clause where the finding's literal STARTS (badge + link). */
  readonly isStart: boolean
  readonly observationType?: string
}

export interface AnchorResult {
  /** per clause index → marks (document order within the clause). */
  readonly marksByClause: ReadonlyMap<number, readonly ClauseMark[]>
  /** finding ids that could not be mapped to any rendered clause. */
  readonly unanchored: readonly string[]
  /** count of anchored findings. */
  readonly anchoredCount: number
}

/**
 * Deterministic offset→clause mapping. Overlap of a finding [s,e) with a clause
 * [cs,ce) produces a mark clipped to the clause; the "start" clause is the one
 * containing the finding's `start`. A finding that overlaps no clause (e.g. its
 * span falls entirely in inter-paragraph whitespace, or beyond the rendered
 * text) is unanchored.
 */
export function anchorFindingsToClauses(
  findings: readonly AnchorFindingInput[],
  clauses: readonly ClauseSpan[],
): AnchorResult {
  const marksByClause = new Map<number, ClauseMark[]>()
  const unanchored: string[] = []
  let anchoredCount = 0
  for (const f of findings) {
    if (!(f.end > f.start)) { unanchored.push(f.id); continue }
    let anchoredThis = false
    let startClauseFound = false
    for (const c of clauses) {
      const from = Math.max(f.start, c.start)
      const to = Math.min(f.end, c.end)
      if (to <= from) continue // no overlap with this clause
      const isStart = f.start >= c.start && f.start < c.end
      if (isStart) startClauseFound = true
      const mark: ClauseMark = {
        findingId: f.id,
        findingN: f.n,
        from: from - c.start,
        to: to - c.start,
        isStart,
        observationType: f.observationType,
      }
      const list = marksByClause.get(c.index) ?? []
      list.push(mark)
      marksByClause.set(c.index, list)
      anchoredThis = true
    }
    // A finding is only honestly anchored if its START clause is among the
    // rendered clauses (so the badge + link have a home). Otherwise unanchored.
    if (anchoredThis && startClauseFound) anchoredCount++
    else {
      // roll back any partial marks for this finding (no start clause = no mark)
      for (const [idx, list] of marksByClause) {
        const filtered = list.filter((m) => m.findingId !== f.id)
        if (filtered.length) marksByClause.set(idx, filtered)
        else marksByClause.delete(idx)
      }
      unanchored.push(f.id)
    }
  }
  // Order marks within each clause by their start offset (document order).
  for (const [idx, list] of marksByClause) {
    marksByClause.set(idx, list.slice().sort((a, b) => a.from - b.from))
  }
  return { marksByClause, unanchored, anchoredCount }
}
