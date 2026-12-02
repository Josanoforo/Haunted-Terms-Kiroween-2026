/**
 * text-changed.ts — N+3 O3.3 (D10). "Text changed since you saved it".
 *
 * When a document is loaded whose LABEL matches a saved reading but whose
 * normalised source hash differs, the app says so plainly (ES/EN). There is no
 * diff and no other comparison feature — only this honest notice. Pure logic.
 */

export interface SavedSummary {
  readonly label: string
  readonly hash: string
}

/**
 * Returns true when a saved reading exists with the SAME label as the current
 * document but a DIFFERENT normalised hash — i.e. the same document was analysed
 * before and its text has since changed. A matching hash (same text) or no
 * matching label returns false.
 */
export function textChangedSinceSaved(
  currentLabel: string | undefined,
  currentHash: string | undefined,
  saved: readonly SavedSummary[],
): boolean {
  const label = (currentLabel ?? '').trim()
  const hash = (currentHash ?? '').trim()
  if (!label || !hash) return false
  let sameLabelDifferentHash = false
  for (const s of saved) {
    if ((s.label ?? '').trim() !== label) continue
    if (s.hash === hash) return false // an exact-text saved version exists → not "changed"
    sameLabelDifferentHash = true
  }
  return sameLabelDifferentHash
}

/**
 * C-3: reopen variant. When a SAVED reading is reopened, the notice shows if
 * ANOTHER saved version with the same label has a DIFFERENT normalised hash than
 * the reopened one — i.e. the same document was saved again with changed text.
 * Unlike the import check, an identical-hash sibling does NOT suppress it (the
 * reopened version's own entry is identical by construction); only a genuinely
 * different-hash sibling with the same label triggers it.
 */
export function textChangedOnReopen(
  reopenedLabel: string | undefined,
  reopenedHash: string | undefined,
  saved: readonly SavedSummary[],
): boolean {
  const label = (reopenedLabel ?? '').trim()
  const hash = (reopenedHash ?? '').trim()
  if (!label || !hash) return false
  return saved.some((s) => (s.label ?? '').trim() === label && s.hash && s.hash !== hash)
}
