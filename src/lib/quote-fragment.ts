/**
 * quote-fragment.ts — fragment detection for verbatim quotes (1g rule 5).
 *
 * A grounded literal is an EXACT source slice; it is never edited. But when it
 * does not begin at a sentence start, or does not end in terminal punctuation,
 * it is a FRAGMENT of the source sentence. The UI then renders an ellipsis "…"
 * OUTSIDE the quotation marks on the open side(s) and gives the quote the
 * accessible cue "Fragmento del texto / Text fragment". This module only
 * CLASSIFIES; it returns flags and never mutates the literal.
 */
export interface QuoteFragment {
  readonly openFragment: boolean
  readonly closeFragment: boolean
  readonly isFragment: boolean
}

// Terminal punctuation that marks a clean sentence end (allowing a trailing
// closing quote/paren/bracket after it).
const TERMINAL_END = /[.!?…](["'”’)\]]*)$/u
// A clean start: an uppercase/opening-punctuation/quote/number/•, i.e. the quote
// begins at something that can start a sentence or list item.
const CLEAN_START = /^(["'“‘(\[¿¡•]|\p{Lu}|\d)/u

export function classifyQuoteFragment(literal: string): QuoteFragment {
  const s = literal.trim()
  if (s.length === 0) return { openFragment: false, closeFragment: false, isFragment: false }
  const openFragment = !CLEAN_START.test(s)
  const closeFragment = !TERMINAL_END.test(s)
  return { openFragment, closeFragment, isFragment: openFragment || closeFragment }
}
