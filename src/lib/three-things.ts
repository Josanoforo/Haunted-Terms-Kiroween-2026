/**
 * three-things.ts — D7 / O3.1 pure logic for "My three things".
 *
 * The person chooses up to three findings. No ordering, no score, no
 * model-proposed variant (D7: «Elige la persona»). Each thing carries the
 * finding id and the person's optional one-line restatement. These helpers are
 * pure so the state hook and tests share one source of truth.
 */

export interface ThreeThing {
  readonly findingId: string
  readonly restatement: string
}

export const MAX_THREE_THINGS = 3

/** True when the finding is already chosen. */
export function isChosen(items: readonly ThreeThing[], findingId: string): boolean {
  return items.some((t) => t.findingId === findingId)
}

/**
 * Toggle a finding in/out of the chosen set. Adding is refused (returns the set
 * unchanged) once MAX_THREE_THINGS are chosen. Removing always works. Order is
 * insertion order and carries NO meaning (not a ranking).
 */
export function toggleThing(items: readonly ThreeThing[], findingId: string): readonly ThreeThing[] {
  if (isChosen(items, findingId)) return items.filter((t) => t.findingId !== findingId)
  if (items.length >= MAX_THREE_THINGS) return items // full — adding a 4th is refused
  return [...items, { findingId, restatement: '' }]
}

/** Set the one-line restatement for a chosen finding (no-op if not chosen). */
export function setRestatement(items: readonly ThreeThing[], findingId: string, restatement: string): readonly ThreeThing[] {
  return items.map((t) => (t.findingId === findingId ? { ...t, restatement } : t))
}

/** Drop any chosen thing whose finding id is no longer present (e.g. after a
 *  reopen onto a different analysis). Keeps only ids in `validIds`. */
export function pruneToFindings(items: readonly ThreeThing[], validIds: readonly string[]): readonly ThreeThing[] {
  const set = new Set(validIds)
  return items.filter((t) => set.has(t.findingId))
}

export function canAddMore(items: readonly ThreeThing[]): boolean {
  return items.length < MAX_THREE_THINGS
}
