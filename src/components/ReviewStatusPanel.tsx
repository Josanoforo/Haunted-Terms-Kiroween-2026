/**
 * ReviewStatusPanel — the atmospheric status panel of the assisted review screen.
 *
 * Presentation only. The kind is derived from the job record the screen already holds (job state,
 * whether a server process is really running it and this screen is following it, whether results are
 * retained). Nothing is timed, simulated or stored, and nothing here sends anything. The art is the
 * existing house still set (public/assets/house), decorative and aria-hidden; the real state is always
 * the live text inside the panel. All wording is passed in already localized by the caller.
 */

import type { ComponentChildren } from 'preact'
import { assetUrl } from '../lib/asset-url'

export type ReviewPanelKind = 'pending' | 'running' | 'completed' | 'partial' | 'error'

/** Which house still dresses which real state. */
export const REVIEW_PANEL_STILL: Record<ReviewPanelKind, 'threshold' | 'hall' | 'dark' | 'lit'> = {
  pending: 'hall', // created, nothing running: the corridor
  running: 'dark', // a server process is really running it and this screen follows it: unlit lantern
  completed: 'lit', // the job reports completed: lit lantern
  partial: 'hall', // unfinished or paused, with whatever was retained: the corridor
  error: 'threshold', // failed, cancelled or outcome unknown: the door ajar
}

export interface ReviewPanelFacts {
  jobState: string
  /** A server process or running task exists for this job AND this screen is still following it. */
  runningNow: boolean
  hasResults: boolean
  /** A saved copy never counts as running: its flags describe the moment it was saved. */
  retained: boolean
}

/** Pure: the panel kind that the reported facts support. */
export function reviewPanelKind(f: ReviewPanelFacts): ReviewPanelKind {
  if (f.jobState === 'failed' || f.jobState === 'cancelled' || f.jobState === 'outcome-unknown') return 'error'
  if (f.jobState === 'completed') return 'completed'
  if (f.jobState === 'partial') return 'partial'
  if (f.retained) return f.hasResults ? 'partial' : 'pending'
  if (f.runningNow) return 'running'
  if (f.jobState === 'running') return f.hasResults ? 'partial' : 'pending'
  return 'pending'
}

const stillUrl = (name: string): string => assetUrl(`assets/house/${name}.webp`)

export function ReviewStatusPanel({
  kind,
  stateText,
  line,
  label,
  children,
}: {
  kind: ReviewPanelKind
  /** The reported technical state, already localized (shown as a text chip). */
  stateText: string
  /** The status sentence (live region). */
  line: string
  /** Accessible name of the panel, already localized. */
  label: string
  children?: ComponentChildren
}) {
  const still = REVIEW_PANEL_STILL[kind]
  return (
    <section
      class={`rv-status rv-status--${kind}`}
      data-rv-status={kind}
      data-rv-still={still}
      aria-label={label}
      style={`--rv-still:url("${stillUrl(still)}")`}
    >
      <div class="rv-status__art" aria-hidden="true" />
      <div class="rv-status__body">
        <p class="rv-status__chip">{stateText}</p>
        <p class={`review-state-line rv-status__line${kind === 'running' ? ' review-state-line--active' : ''}`} role="status">{line}</p>
        {children}
      </div>
    </section>
  )
}
