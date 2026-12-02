/**
 * original-view.ts — K15 SM5c: pure state of the "original PDF page" view.
 *
 * The view is local UI state: opening it, changing the page and closing it never call the model, the job API
 * or storage by themselves (reading the bytes is a separate, explicit, read-only request made by the view).
 * `seq` increases only on an actual navigation, so the component moves focus / re-renders on a navigation and
 * never on a poll, a language switch or a retry.
 */

import type { PageRef } from './review-evidence'

export interface OriginalViewState {
  readonly documentId: string
  /** 1-based page asked for. It is validated against the PDF when the page is drawn, never assumed. */
  readonly page: number
  /** The model's reference that led here, when the view was opened from a citation (null from the sources list). */
  readonly ref: PageRef | null
  /** Stable key of the control that opened the view (the same value is written on it as data-fr-key). */
  readonly returnKey: string | null
  readonly seq: number
}

export type OriginalViewAction =
  | { type: 'open'; documentId: string; page: number; ref?: PageRef | null; returnKey?: string | null }
  | { type: 'page'; page: number }
  | { type: 'close' }

export function originalViewReduce(state: OriginalViewState | null, action: OriginalViewAction): OriginalViewState | null {
  switch (action.type) {
    case 'open':
      return {
        documentId: action.documentId,
        page: Number.isInteger(action.page) && action.page >= 1 ? action.page : 1,
        ref: action.ref ?? null,
        returnKey: action.returnKey ?? null,
        seq: (state !== null ? state.seq : 0) + 1,
      }
    case 'page':
      if (state === null || !Number.isInteger(action.page) || action.page < 1) return state
      // Moving to another page ends the link with the model's reference: that reference described its own page.
      return { ...state, page: action.page, ref: state.ref !== null && state.ref.page === action.page ? state.ref : null, seq: state.seq + 1 }
    case 'close':
      return null
  }
}

/** The target of a page reference for the view. null when the reference is not linked to an original. */
export function openActionForRef(ref: PageRef, returnKey: string): OriginalViewAction | null {
  if (ref.link !== 'linked' || ref.documentId === null || ref.page === null) return null
  return { type: 'open', documentId: ref.documentId, page: ref.page, ref, returnKey }
}
