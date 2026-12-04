// @vitest-environment jsdom
/**
 * Assisted review atmosphere: the status panel reflects the REPORTED job state, and a finding's
 * citation still opens the original and returns. Synthetic envelopes only. No network, no provider:
 * fetch is replaced by a spy that must never be called.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { ReviewJobScreen } from '../components/ReviewJobScreen'
import { REVIEW_PANEL_STILL, reviewPanelKind } from '../components/ReviewStatusPanel'
import type { ReviewEnvelope, ReviewTaskState } from '../lib/review-types'

const TEXT = 'The renter must pay the invoice within ten days.\n\nThe landlord may enter with notice.'
const QUOTE = 'The renter must pay the invoice within ten days.'
let HASH = ''
beforeAll(async () => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TEXT))
  HASH = Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
})

function envelope(opts: {
  state: ReviewTaskState
  scheduler?: boolean
  withClaim?: boolean
  taskState?: ReviewTaskState
}): ReviewEnvelope {
  const taskState = opts.taskState ?? opts.state
  const result = opts.withClaim
    ? {
        claims: [
          {
            id: 'c1',
            assertion: 'Payment is due within ten days.',
            supportingEvidence: [{ documentId: 'd0', version: '1', hash: HASH, start: 0, end: QUOTE.length, literal: QUOTE }],
          },
        ],
      }
    : undefined
  return {
    job: {
      id: 'job-1',
      identity: 'id-1',
      state: opts.state,
      tasks: [
        {
          id: 't1',
          kind: 'global-review',
          dependsOn: [],
          sideEffect: 'provider',
          state: taskState,
          ...(result !== undefined ? { result } : {}),
        },
      ],
      conditions: [],
      cancelRequested: false,
      strategy: 'baseline',
      procedureVersion: 'p1',
      revision: 1,
      semanticAssurance: 'none',
    },
    input: {
      id: 'in-1',
      identity: 'in-id',
      strategy: 'baseline',
      dossier: { identity: 'dos-1', documents: [{ id: 'd0', title: 'Lease A', text: TEXT, version: '1', hash: HASH, length: TEXT.length }] },
    },
    active: {
      scheduler: opts.scheduler === true,
      schedulerScope: 'this-process',
      action: opts.scheduler === true ? 'run' : null,
      since: null,
      runningTaskIds: opts.scheduler === true ? ['t1'] : [],
      cancelRequested: false,
    },
  } as unknown as ReviewEnvelope
}

function screenFor(env: ReviewEnvelope, extra: Record<string, unknown> = {}) {
  const noop = () => {}
  return (
    <ReviewJobScreen
      envelope={env}
      handle={null}
      error={null}
      pending={null}
      monitoring={false}
      monitorStopped={null}
      handleNotSaved={false}
      onRun={noop}
      onResume={noop}
      onCancel={noop}
      onRefresh={noop}
      onStopFollowing={noop}
      onDiscardHandle={noop}
      onEditDraft={noop}
      onHome={noop}
      lang="en"
      catalog={{} as never}
      {...extra}
    />
  )
}

const panel = (): HTMLElement => document.querySelector('[data-rv-status]') as HTMLElement

let fetchSpy: ReturnType<typeof vi.fn>
beforeEach(() => {
  Element.prototype.scrollIntoView = () => {}
  fetchSpy = vi.fn(() => Promise.reject(new Error('no network in this test')))
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('review status panel kind (pure)', () => {
  const f = { hasResults: false, retained: false, runningNow: false }
  it('maps only what the job reports', () => {
    expect(reviewPanelKind({ ...f, jobState: 'queued' })).toBe('pending')
    expect(reviewPanelKind({ ...f, jobState: 'running', runningNow: true })).toBe('running')
    expect(reviewPanelKind({ ...f, jobState: 'completed' })).toBe('completed')
    expect(reviewPanelKind({ ...f, jobState: 'partial', hasResults: true })).toBe('partial')
    for (const s of ['failed', 'cancelled', 'outcome-unknown']) expect(reviewPanelKind({ ...f, jobState: s })).toBe('error')
  })
  it('does not call a stopped or saved job running', () => {
    expect(reviewPanelKind({ ...f, jobState: 'running', hasResults: true })).toBe('partial')
    expect(reviewPanelKind({ ...f, jobState: 'running' })).toBe('pending')
    expect(reviewPanelKind({ ...f, jobState: 'running', runningNow: false, retained: true, hasResults: true })).toBe('partial')
  })
  it('uses only existing house stills', () => {
    for (const still of Object.values(REVIEW_PANEL_STILL)) {
      expect(['threshold', 'hall', 'dark', 'lit']).toContain(still)
    }
  })
})

describe('review status panel (rendered from real state)', () => {
  it('pending: queued job with no process', () => {
    render(screenFor(envelope({ state: 'queued' })))
    expect(panel().getAttribute('data-rv-status')).toBe('pending')
    expect(panel().textContent).toContain('queued')
    expect(panel().textContent).toContain('Not processing')
  })

  it('running: live process, stated in words, dark still through assetUrl', () => {
    render(screenFor(envelope({ state: 'running', scheduler: true }), { monitoring: true }))
    expect(panel().getAttribute('data-rv-status')).toBe('running')
    expect(panel().textContent).toContain('Processing')
    expect(panel().getAttribute('style')).toContain('assets/house/dark.webp')
    expect(panel().querySelector('.rv-status__art')?.getAttribute('aria-hidden')).toBe('true')
  })

  it('a stopped follower is not shown as running', () => {
    render(screenFor(envelope({ state: 'running', scheduler: true }), { monitorStopped: 'connection' }))
    expect(panel().getAttribute('data-rv-status')).not.toBe('running')
  })

  it('completed, partial and error follow the reported state', () => {
    const { unmount } = render(screenFor(envelope({ state: 'completed', withClaim: true })))
    expect(panel().getAttribute('data-rv-status')).toBe('completed')
    expect(panel().getAttribute('style')).toContain('assets/house/lit.webp')
    unmount()
    const p = render(screenFor(envelope({ state: 'partial', withClaim: true, taskState: 'partial' })))
    expect(panel().getAttribute('data-rv-status')).toBe('partial')
    expect(panel().textContent).toContain('retained so far')
    p.unmount()
    render(screenFor(envelope({ state: 'failed', taskState: 'failed' })))
    expect(panel().getAttribute('data-rv-status')).toBe('error')
    expect(panel().textContent).toContain('failed')
  })

  it('a refresh to a new state changes the panel; nothing is sent by rendering', () => {
    const r = render(screenFor(envelope({ state: 'running', scheduler: true })))
    expect(panel().getAttribute('data-rv-status')).toBe('running')
    r.rerender(screenFor(envelope({ state: 'completed', withClaim: true })))
    expect(panel().getAttribute('data-rv-status')).toBe('completed')
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('findings, citation and original', () => {
  it('a verified quote opens the original at that quote and Back returns to the card control', async () => {
    render(screenFor(envelope({ state: 'completed', withClaim: true })))
    const card = document.querySelector('.ev-claim') as HTMLElement
    expect(card.getAttribute('data-rv-cited')).toBe('verified')
    const open = card.querySelector('button[data-fr-key]') as HTMLButtonElement
    expect(open.textContent).toContain('Open original')
    fireEvent.click(open)

    const room = document.querySelector('.fr-room') as HTMLElement
    expect(room).not.toBeNull()
    await waitFor(() => expect(room.getAttribute('data-rv-lit')).toBe('true'))
    const marked = room.querySelector('mark.fr-seg--current') as HTMLElement
    expect(marked.textContent).toBe(QUOTE)
    // Contract text stays literal source text in the page.
    expect((room.querySelector('.fr-text') as HTMLElement).textContent).toBe(TEXT)

    fireEvent.click(screen.getByRole('button', { name: 'Back to the review' }))
    expect(document.querySelector('.fr-room')).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.ev-claim button[data-fr-key]')))
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('a claim without a verified quote is marked as not cited', () => {
    const env = envelope({ state: 'completed', withClaim: true }) as unknown as { job: { tasks: Array<{ result: { claims: Array<{ supportingEvidence: Array<{ literal: string }> }> } }> } }
    env.job.tasks[0]!.result.claims[0]!.supportingEvidence[0]!.literal = 'not in the source'
    render(screenFor(env as unknown as ReviewEnvelope))
    expect(document.querySelector('.ev-claim')?.getAttribute('data-rv-cited')).toBe('none')
  })
})
