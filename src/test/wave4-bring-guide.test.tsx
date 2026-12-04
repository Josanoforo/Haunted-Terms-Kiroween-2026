// @vitest-environment jsdom
/**
 * Wave 4 "Bring a guide": consent invitation and the returned job beside the local read.
 * Synthetic text and envelopes only. fetch is a spy that must never be called: the component calls only
 * the injected onPrepare, which stands in for the existing create/run action. No provider, no network.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { useRef, useState } from 'preact/hooks'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { DossierInput } from '../components/DossierInput'
import { ReviewJobScreen } from '../components/ReviewJobScreen'
import { buildLocalRead } from '../lib/local-read'
import { buildReviewView } from '../lib/review-evidence'
import {
  GUIDE_QUESTION_PREFIX,
  compareGuide,
  composeExplanation,
  guideLantern,
  questionRoom,
  snapshotBindsTo,
  type GuideSnapshot,
} from '../lib/guide'
import { emptyDraft, type DraftSource, type ReviewDraft, type ReviewEnvelope, type ReviewTaskState } from '../lib/review-types'

const PAY = 'The renter must pay the invoice within ten days.'
const GATE = 'The garden gate is painted green.'
const TEXT_A = `${PAY}\n\n${GATE}`
const TEXT_B = 'Late fees are added to every unpaid invoice after the due date.'

let HASH_A = ''
beforeAll(async () => {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TEXT_A))
  HASH_A = Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('')
})

const src = (id: string, title: string, text: string, included: boolean): DraftSource => ({ id, title, version: '1', text, included, origin: { kind: 'paste' } })

function draftWith(sources: DraftSource[], explanation = ''): ReviewDraft {
  const d = emptyDraft()
  return { ...d, sources, activeId: sources[0]?.id ?? null, nextSeq: sources.length + 1, context: { ...d.context, explanation } }
}

interface Harness {
  onPrepare: ReturnType<typeof vi.fn>
  /** The explanation the draft held at the moment each send was requested. */
  explanationAtSend: string[]
  draft: () => ReviewDraft
}

function mount(opts: { sources?: DraftSource[]; explanation?: string; configured?: boolean; remoteOff?: boolean; privateMode?: boolean; pendingSend?: boolean; availability?: 'available' | 'unavailable' } = {}): Harness {
  const h: Harness = { onPrepare: vi.fn(), explanationAtSend: [], draft: () => ({}) as ReviewDraft }
  const initial = draftWith(opts.sources ?? [src('a', 'Lease A', TEXT_A, true), src('b', 'Side letter B', TEXT_B, false)], opts.explanation ?? '')
  function Wrap() {
    const ref = useRef<ReviewDraft>(initial)
    const [draft, setState] = useState<ReviewDraft>(initial)
    h.draft = () => ref.current
    h.onPrepare.mockImplementation((g?: GuideSnapshot) => {
      h.explanationAtSend.push(ref.current.context.explanation)
      return opts.pendingSend === false ? Promise.resolve(g) : new Promise(() => {})
    })
    return (
      <DossierInput
        draft={draft}
        setDraft={(u) => {
          // Same contract as the real hook: the ref is current synchronously.
          const next = u(ref.current)
          ref.current = next
          setState(next)
        }}
        problems={[]}
        error={null}
        pending={null}
        configured={opts.configured ?? true}
        hasHandle={false}
        handleProblem={null}
        onPrepare={h.onPrepare as never}
        onReconnect={() => {}}
        onDiscardHandle={() => {}}
        onBack={() => {}}
        remoteOff={opts.remoteOff}
        privateMode={opts.privateMode}
        availability={opts.availability ?? 'available'}
        lang="en"
        catalog={{} as never}
      />
    )
  }
  render(<Wrap />)
  return h
}

const tick = () => new Promise((r) => setTimeout(r, 10))
const runBtn = (): HTMLButtonElement => document.querySelector('[data-ht-scene-action="run"]') as HTMLButtonElement
const openBtn = (): HTMLButtonElement | null => document.querySelector('[data-ht-guide-open]')
const invite = (): HTMLElement | null => document.querySelector('[data-ht-guide-invite]')
const sendBtn = (): HTMLButtonElement => document.querySelector('[data-ht-action="guide-send"]') as HTMLButtonElement
const cancelBtn = (): HTMLButtonElement => document.querySelector('[data-ht-action="guide-cancel"]') as HTMLButtonElement

async function readAndOpenPassage(): Promise<void> {
  fireEvent.click(runBtn())
  await waitFor(() => expect(document.querySelector('[data-ht-scene]')?.getAttribute('data-ht-stage')).toBe('read'))
  fireEvent.click((document.querySelector('[data-ht-door="payments"]') as HTMLElement).querySelector('a') as HTMLElement)
  await tick()
  const d = document.querySelector('#local-read-group-payments details.local-read__passage') as HTMLDetailsElement
  d.open = true
  fireEvent(d, new Event('toggle'))
}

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

describe('the invitation (consent)', () => {
  it('opens from a real local finding, lists exact titles and the disclosure, and sends nothing', async () => {
    const h = mount({ explanation: 'I rent a flat.' })
    expect(openBtn()).toBeNull() // no local finding yet: no entry
    await readAndOpenPassage()
    const open = openBtn()
    expect(open).not.toBeNull()
    expect(open!.textContent).toBe('Bring a guide')

    fireEvent.click(open!)
    const dlg = invite()!
    expect(dlg).not.toBeNull()
    expect(dlg.getAttribute('role')).toBe('dialog')
    expect(dlg.querySelector('h2')?.textContent).toBe('Bring a guide into the house')
    expect(dlg.querySelector('[data-ht-guide-anchor]')?.textContent).toBe(PAY)
    expect(dlg.querySelector('[data-ht-guide-lantern]')?.getAttribute('data-ht-guide-lantern')).toBe('dark')
    const sent = Array.from(dlg.querySelectorAll('[data-ht-guide-sent] [data-ht-guide-source]')).map((n) => n.textContent)
    const notSent = Array.from(dlg.querySelectorAll('[data-ht-guide-not-sent] [data-ht-guide-source]')).map((n) => n.textContent)
    expect(sent).toEqual(['Lease A'])
    expect(notSent).toEqual(['Side letter B'])
    expect(dlg.querySelector('[data-ht-guide-context]')?.textContent).toContain('I rent a flat.')
    const disclosure = dlg.querySelector('[data-ht-guide-disclosure]')!.textContent!
    expect(disclosure).toMatch(/server receives the selected sources in full/)
    expect(disclosure).toMatch(/keeps a copy/)
    expect(disclosure).toMatch(/external AI provider/)
    expect(sendBtn().textContent).toBe('Send selected sources for AI review')
    expect(dlg.textContent).toMatch(/not the private save/)

    expect(h.onPrepare).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('cancel and Escape close it, return focus to the entry and send nothing', async () => {
    const h = mount()
    await readAndOpenPassage()
    const open = openBtn()!
    fireEvent.click(open)
    fireEvent.click(cancelBtn())
    expect(invite()).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(openBtn()))
    fireEvent.click(openBtn()!)
    fireEvent.keyDown(invite() as HTMLElement, { key: 'Escape' })
    expect(invite()).toBeNull()
    expect(h.onPrepare).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('only the final button sends, once, with only the selected source and the question in the explanation', async () => {
    const h = mount({ explanation: 'I rent a flat.' })
    await readAndOpenPassage()
    fireEvent.click(openBtn()!)
    fireEvent.input(document.getElementById('guide-question') as HTMLTextAreaElement, { target: { value: '  Can they raise the fee?  ' } })
    expect(h.onPrepare).not.toHaveBeenCalled()

    fireEvent.click(sendBtn())
    fireEvent.click(sendBtn()) // double click: the single submission guard
    await tick()
    expect(h.onPrepare).toHaveBeenCalledTimes(1)
    const snap = h.onPrepare.mock.calls[0][0] as GuideSnapshot
    expect(snap.sent).toEqual([{ id: 'a', title: 'Lease A' }])
    expect(snap.notSent).toEqual([{ id: 'b', title: 'Side letter B' }])
    expect(snap.views.map((v) => v.id)).toEqual(['a'])
    expect(snap.question).toBe('Can they raise the fee?')
    expect(snap.anchor!.text).toBe(PAY)
    // The question rode in the allowed explanation for this one request only, then the draft was restored.
    expect(h.explanationAtSend[0]).toBe(`I rent a flat.\n\n${GUIDE_QUESTION_PREFIX}Can they raise the fee?`)
    expect(h.draft().context.explanation).toBe('I rent a flat.')
    expect(sendBtn().disabled).toBe(true)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('every selected source is sent and listed, and none is dropped', async () => {
    const h = mount({ sources: [src('a', 'Lease A', TEXT_A, true), src('b', 'Side letter B', TEXT_B, true)] })
    await readAndOpenPassage()
    fireEvent.click(openBtn()!)
    expect(Array.from(document.querySelectorAll('[data-ht-guide-sent] [data-ht-guide-source]')).map((n) => n.getAttribute('data-ht-guide-source'))).toEqual(['a', 'b'])
    fireEvent.click(sendBtn())
    await tick()
    const snap = h.onPrepare.mock.calls[0][0] as GuideSnapshot
    expect(snap.sent.map((s) => s.id)).toEqual(['a', 'b'])
    expect(snap.notSent).toEqual([])
  })

  it('no question: the explanation is untouched', async () => {
    const h = mount({ explanation: 'I rent a flat.' })
    await readAndOpenPassage()
    fireEvent.click(openBtn()!)
    fireEvent.click(sendBtn())
    await tick()
    expect(h.explanationAtSend[0]).toBe('I rent a flat.')
    expect((h.onPrepare.mock.calls[0][0] as GuideSnapshot).question).toBe('')
  })

  it('refuses a question that does not fit beside the existing explanation', async () => {
    const h = mount({ explanation: 'x'.repeat(1990) })
    await readAndOpenPassage()
    fireEvent.click(openBtn()!)
    fireEvent.input(document.getElementById('guide-question') as HTMLTextAreaElement, { target: { value: 'This question is too long to fit.' } })
    expect(document.querySelector('[data-ht-guide-invite] [role="alert"]')?.textContent).toMatch(/too long/)
    expect(sendBtn().disabled).toBe(true)
    expect(h.onPrepare).not.toHaveBeenCalled()
  })

  it('keeps private save distinct: no private save action inside the invitation', async () => {
    mount()
    await readAndOpenPassage()
    fireEvent.click(openBtn()!)
    expect(invite()!.querySelector('[data-ht-action="save-private-dossier"]')).toBeNull()
  })

  it('stays honest on a page that sends nothing: no entry, a plain note', async () => {
    const h = mount({ configured: false, remoteOff: true })
    await readAndOpenPassage()
    expect(openBtn()).toBeNull()
    const note = document.querySelector('[data-ht-guide-unavailable="off"]')
    expect(note?.textContent).toMatch(/sends nothing/)
    expect(h.onPrepare).not.toHaveBeenCalled()
  })

  it('offers no guide on the private-dossier page', async () => {
    mount({ privateMode: true })
    await readAndOpenPassage()
    expect(openBtn()).toBeNull()
    expect(document.querySelector('[data-ht-guide-unavailable="private"]')).not.toBeNull()
  })

  it('cannot send while AI review is reported unavailable', async () => {
    const h = mount({ availability: 'unavailable' })
    await readAndOpenPassage()
    fireEvent.click(openBtn()!)
    expect(sendBtn().disabled).toBe(true)
    expect(document.querySelector('[data-ht-guide-blocked]')).not.toBeNull()
    expect(h.onPrepare).not.toHaveBeenCalled()
  })
})

describe('pure helpers', () => {
  it('composes the question inside the explanation limit', () => {
    expect(composeExplanation('', 'Why?')).toBe(`${GUIDE_QUESTION_PREFIX}Why?`)
    expect(composeExplanation('  note ', '')).toBe('note')
    expect(questionRoom('')).toBe(2000 - GUIDE_QUESTION_PREFIX.length)
    expect(questionRoom('x'.repeat(5000))).toBe(0)
  })
})

// ── The returned job ─────────────────────────────────────────────────────────

type Claim = { id: string; assertion: string; supportingEvidence: unknown[] }
const span = (literal: string, start: number) => ({ documentId: 'a', version: '1', hash: HASH_A, start, end: start + literal.length, literal })

function envelope(opts: { state: ReviewTaskState; scheduler?: boolean; claims?: Claim[]; text?: string; docTitle?: string; jobId?: string }): ReviewEnvelope {
  const text = opts.text ?? TEXT_A
  const result = opts.claims !== undefined ? { claims: opts.claims } : undefined
  return {
    job: {
      id: opts.jobId ?? 'job-1',
      identity: 'id-1',
      state: opts.state,
      tasks: [{ id: 't1', kind: 'global-review', dependsOn: [], sideEffect: 'provider', state: opts.state, ...(result !== undefined ? { result } : {}) }],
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
      dossier: { identity: 'dos-1', documents: [{ id: 'a', title: opts.docTitle ?? 'Lease A', text, version: '1', hash: HASH_A, length: text.length }] },
    },
    active: { scheduler: opts.scheduler === true, schedulerScope: 'this-process', action: opts.scheduler === true ? 'run' : null, since: null, runningTaskIds: opts.scheduler === true ? ['t1'] : [], cancelRequested: false },
  } as unknown as ReviewEnvelope
}

function snapshot(over: Partial<GuideSnapshot> = {}): GuideSnapshot {
  const read = buildLocalRead([{ id: 'a', title: 'Lease A', version: '1', fingerprint: 'fa', text: TEXT_A } as never])
  const p = read.passages.find((x) => x.text === PAY)!
  return {
    jobId: 'job-1',
    anchor: { key: p.key, docId: 'a', docTitle: 'Lease A', number: p.number, total: p.total, start: p.start, end: p.end, text: p.text },
    sent: [{ id: 'a', title: 'Lease A' }],
    notSent: [{ id: 'b', title: 'Side letter B' }],
    question: 'Can they raise the fee?',
    read,
    views: [{ id: 'a', title: 'Lease A', text: TEXT_A }],
    ...over,
  }
}

const claims = (): Claim[] => [
  { id: 'c1', assertion: 'Payment is due within ten days.', supportingEvidence: [span(PAY, 0)] },
  { id: 'c2', assertion: 'The gate colour is stated.', supportingEvidence: [span(GATE, PAY.length + 2)] },
  { id: 'c3', assertion: 'Something is said about interest.', supportingEvidence: [{ documentId: 'a', version: '1', hash: HASH_A, start: 0, end: 20, literal: 'This quote is not there' }] },
  { id: 'c4', assertion: 'payment is due within ten days.', supportingEvidence: [span(PAY, 0)] },
]

describe('comparison with what the local read located', () => {
  it('relates verified quotes to local passages, folds exact repeats and never claims novelty', () => {
    const env = envelope({ state: 'completed', claims: claims() })
    const cmp = compareGuide(snapshot(), env, buildReviewView(env))
    expect(cmp.entries).toHaveLength(3) // c4 repeats c1 (same wording ignoring case, same quote)
    const [c1, c2, c3] = cmp.entries
    expect(c1.relation.kind).toBe('same')
    expect(c1.duplicates).toBe(1)
    expect(c1.overlapsAnchor).toBe(true)
    expect(c2.relation.kind).toBe('none') // the gate paragraph is only segmented text: no topic, so not a local finding
    expect(c2.overlapsAnchor).toBe(false)
    expect(c3.relation).toEqual({ kind: 'cannot', why: 'no-cite' })
    expect(c3.unlocated).toBe(1)
    expect(c3.citations).toHaveLength(0)
  })

  it('reports no overlap only against passages the local read really located', () => {
    const env = envelope({ state: 'completed', claims: claims() })
    const s = snapshot()
    const read = s.read!
    const topical = { ...read, passages: read.passages.filter((p) => p.topics.length > 0) }
    const cmp = compareGuide({ ...s, read: topical }, env, buildReviewView(env))
    expect(cmp.entries.find((e) => e.assertion === 'The gate colour is stated.')!.relation.kind).toBe('none')
  })

  describe('strict relation to topic-classified passages', () => {
    const FEE = 'Late fees apply to unpaid invoices.'
    const P1 = `${PAY} ${FEE}`
    const T = `${P1}\n\n${GATE}\n\n${TEXT_B}`
    const at = (s: string): number => T.indexOf(s)
    const q = (literal: string) => ({ ...span(literal, at(literal)) })
    const relate = (...quotes: string[]) => {
      const env = envelope({ state: 'completed', text: T, claims: [{ id: 'k', assertion: 'An observation.', supportingEvidence: quotes.map(q) }] })
      const read = buildLocalRead([{ id: 'a', title: 'Lease A', version: '1', fingerprint: 'fa', text: T } as never])
      const snap = snapshot({ read, views: [{ id: 'a', title: 'Lease A', text: T }] })
      return compareGuide(snap, env, buildReviewView(env)).entries[0]
    }

    it('fixture: the two payment paragraphs are classified and the gate paragraph is not', () => {
      const read = buildLocalRead([{ id: 'a', title: 'Lease A', version: '1', fingerprint: 'fa', text: T } as never])
      expect(read.passages.find((p) => p.text === P1)!.topics.length).toBeGreaterThan(0)
      expect(read.passages.find((p) => p.text === TEXT_B)!.topics.length).toBeGreaterThan(0)
      expect(read.passages.find((p) => p.text === GATE)!.topics).toHaveLength(0)
    })

    it('exact start and end of a classified passage is same', () => {
      expect(relate(P1).relation.kind).toBe('same')
    })

    it('every quote exact on classified passages is same', () => {
      expect(relate(P1, TEXT_B).relation.kind).toBe('same')
    })

    it('a shorter quote contained in a classified passage is overlap, not same', () => {
      expect(relate(PAY).relation.kind).toBe('overlap')
    })

    it('a mix of exact and contained quotes is overlap', () => {
      expect(relate(P1, FEE).relation.kind).toBe('overlap')
    })

    it('an exact quote beside one that only hits unclassified text is overlap', () => {
      expect(relate(P1, GATE).relation.kind).toBe('overlap')
    })

    it('text the local read only segmented without a topic is none', () => {
      expect(relate(GATE).relation).toEqual({ kind: 'none' })
    })

    it('a quote in another source never matches by offset alone', () => {
      const env = envelope({ state: 'completed', text: T, claims: [{ id: 'k', assertion: 'x', supportingEvidence: [q(P1)] }] })
      const read = buildLocalRead([{ id: 'z', title: 'Other', version: '1', fingerprint: 'fz', text: T } as never])
      const snap = snapshot({ read, views: [{ id: 'a', title: 'Lease A', text: T }] })
      expect(compareGuide(snap, env, buildReviewView(env)).entries[0].relation).toEqual({ kind: 'none' })
    })

    it('stays correct and fast on a long document', () => {
      const paras = Array.from({ length: 3000 }, (_, i) => (i % 2 === 0 ? `The renter must pay invoice ${i} within ten days.` : `The garden gate ${i} is painted green.`))
      const long = paras.join('\n\n')
      const target = paras[2000]
      const start = long.indexOf(target)
      const env = envelope({
        state: 'completed',
        text: long,
        claims: [{ id: 'k', assertion: 'x', supportingEvidence: [{ documentId: 'a', version: '1', hash: HASH_A, start, end: start + target.length, literal: target }] }],
      })
      const read = buildLocalRead([{ id: 'a', title: 'Lease A', version: '1', fingerprint: 'fa', text: long } as never])
      const snap = snapshot({ read, views: [{ id: 'a', title: 'Lease A', text: long }] })
      const t0 = Date.now()
      const e = compareGuide(snap, env, buildReviewView(env)).entries[0]
      expect(Date.now() - t0).toBeLessThan(1000)
      expect(e.relation.kind).toBe('same')
      if (e.relation.kind === 'same') expect(e.relation.passages).toHaveLength(1)
    })
  })

  it('cannot compare when the source sent differs from the one the local read used', () => {
    const env = envelope({ state: 'completed', claims: claims() })
    const s = snapshot()
    const cmp = compareGuide({ ...s, views: [{ id: 'a', title: 'Lease A', text: `${TEXT_A} ` }] }, env, buildReviewView(env))
    expect(cmp.entries[0].relation).toEqual({ kind: 'cannot', why: 'source' })
  })

  it('binds only to the job and the exact sources it created', () => {
    const env = envelope({ state: 'completed', claims: claims() })
    expect(snapshotBindsTo(snapshot(), env)).toBe(true)
    expect(snapshotBindsTo(snapshot({ jobId: null }), env)).toBe(false)
    expect(snapshotBindsTo(snapshot({ jobId: 'other' }), env)).toBe(false)
    expect(snapshotBindsTo(snapshot(), envelope({ state: 'completed', docTitle: 'Renamed' }))).toBe(false)
    expect(snapshotBindsTo(snapshot(), envelope({ state: 'completed', text: `${TEXT_A}!` }))).toBe(false)
  })

  it('the second lantern is lit only when the server reports running or completed', () => {
    expect(guideLantern(null, false).state).toBe('dark')
    expect(guideLantern(envelope({ state: 'queued' }), false).state).toBe('dark')
    expect(guideLantern(envelope({ state: 'running' }), false).state).toBe('dark') // no live scheduler seen
    expect(guideLantern(envelope({ state: 'running', scheduler: true }), false)).toEqual({ state: 'lit', why: 'running' })
    expect(guideLantern(envelope({ state: 'completed' }), false)).toEqual({ state: 'lit', why: 'reviewed' })
    expect(guideLantern(envelope({ state: 'failed' }), false).state).toBe('dark')
    expect(guideLantern(envelope({ state: 'completed' }), true).state).toBe('dark') // a saved copy is never "now"
  })
})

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
const compare = (): HTMLElement | null => document.querySelector('[data-ht-guide-compare]')

describe('the returned job screen', () => {
  it('shows the guide\'s observations with verified citations beside the local read, honestly', () => {
    render(screenFor(envelope({ state: 'completed', claims: claims() }), { guide: snapshot() }))
    const panel = compare()!
    expect(panel).not.toBeNull()
    expect(panel.querySelector('[data-ht-guide-lantern]')?.getAttribute('data-ht-guide-lantern')).toBe('lit')
    expect(panel.querySelector('[data-ht-guide-anchor-card]')?.textContent).toContain(PAY)
    expect(panel.querySelector('[data-ht-guide-question]')?.textContent).toContain('Can they raise the fee?')
    const entries = Array.from(panel.querySelectorAll('[data-ht-guide-entry]'))
    expect(entries).toHaveLength(3)
    expect(entries[0].textContent).toContain('Payment is due within ten days.')
    expect(entries[0].querySelector('[data-ht-guide-cite]')?.textContent).toContain(PAY)
    expect(entries[0].querySelector('[data-ht-guide-relation]')?.textContent).toMatch(/exactly the same start and end/)
    expect(entries[0].querySelector('[data-ht-guide-anchor-hit]')).not.toBeNull()
    expect(entries[0].textContent).toMatch(/Reported again by 1 other/)
    // A quote that cannot be located is not shown as evidence, and nothing is compared for it.
    expect(entries[2].querySelector('[data-ht-guide-cite]')).toBeNull()
    expect(entries[2].textContent).toContain('1 cited quote(s) could not be located')
    expect(entries[2].textContent).not.toContain('This quote is not there')
    expect(entries[2].querySelector('[data-ht-guide-relation]')?.textContent).toMatch(/Cannot compare/)
    // Novelty is never claimed.
    for (const e of entries) expect(e.querySelector('[data-ht-guide-novelty]')?.textContent).toMatch(/cannot be established/)
    expect(panel.textContent).not.toMatch(/\bnew\b/i)
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('lights the lantern only for a backend-confirmed running or completed job', () => {
    const lantern = () => compare()!.querySelector('[data-ht-guide-lantern]')!.getAttribute('data-ht-guide-lantern')
    const { rerender } = render(screenFor(envelope({ state: 'queued' }), { guide: snapshot() }))
    expect(lantern()).toBe('dark')
    expect(compare()!.querySelector('[data-ht-guide-empty]')?.textContent).toMatch(/has not produced observations yet/)
    rerender(screenFor(envelope({ state: 'running', scheduler: true }), { guide: snapshot() }))
    expect(lantern()).toBe('lit')
    rerender(screenFor(envelope({ state: 'failed' }), { guide: snapshot() }))
    expect(lantern()).toBe('dark')
  })

  it('says so when the review finished with no observations', () => {
    render(screenFor(envelope({ state: 'completed', claims: [] }), { guide: snapshot() }))
    expect(compare()).not.toBeNull()
    expect(compare()!.querySelector('[data-ht-guide-entry]')).toBeNull()
    expect(compare()!.querySelector('[data-ht-guide-empty]')).not.toBeNull()
  })

  it('shows nothing for another job, a retained copy or no guide', () => {
    render(screenFor(envelope({ state: 'completed', claims: claims(), jobId: 'job-9' }), { guide: snapshot() }))
    expect(compare()).toBeNull()
    cleanup()
    render(screenFor(envelope({ state: 'completed', claims: claims() })))
    expect(compare()).toBeNull()
    expect(screen.queryByText('Bring a guide into the house')).toBeNull()
  })
})


// ── The module button itself opens the invitation (no local finding invented) ─

const moduleBtn = (): HTMLButtonElement => document.querySelector('[data-ht-guide-module]') as HTMLButtonElement

describe('the main AI review module button', () => {
  it('opens the unanchored invitation BEFORE any local read, sends nothing and says no baseline exists', async () => {
    const h = mount({ explanation: 'I rent a flat.' })
    expect(moduleBtn().textContent).toBe('Bring a guide')
    fireEvent.click(moduleBtn())
    expect(h.onPrepare).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    const dlg = invite()!
    expect(dlg).not.toBeNull()
    expect(dlg.querySelector('[data-ht-guide-anchor]')).toBeNull() // no first finding invented
    expect(dlg.querySelector('[data-ht-guide-unanchored]')).not.toBeNull()
    expect(dlg.querySelector('[data-ht-guide-baseline]')?.getAttribute('data-ht-guide-baseline')).toBe('none')
    expect(dlg.textContent).toMatch(/cannot be compared with one/)
    expect(Array.from(dlg.querySelectorAll('[data-ht-guide-sent] [data-ht-guide-source]')).map((n) => n.textContent)).toEqual(['Lease A'])

    fireEvent.click(sendBtn())
    fireEvent.click(sendBtn())
    await tick()
    expect(h.onPrepare).toHaveBeenCalledTimes(1)
    const snap = h.onPrepare.mock.calls[0][0] as GuideSnapshot
    expect(snap.anchor).toBeNull()
    expect(snap.read).toBeNull()
    expect(snap.sent).toEqual([{ id: 'a', title: 'Lease A' }])
    expect(snap.views).toEqual([{ id: 'a', title: 'Lease A', text: TEXT_A }])
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('cancel returns focus to the module button and sends nothing', async () => {
    const h = mount()
    fireEvent.click(moduleBtn())
    fireEvent.click(cancelBtn())
    expect(invite()).toBeNull()
    await waitFor(() => expect(document.activeElement).toBe(moduleBtn()))
    expect(h.onPrepare).not.toHaveBeenCalled()
  })

  it('after a local read it still opens unanchored, and the current read is the baseline', async () => {
    const h = mount()
    fireEvent.click(runBtn())
    await waitFor(() => expect(document.querySelector('[data-ht-scene]')?.getAttribute('data-ht-stage')).toBe('read'))
    fireEvent.click(moduleBtn())
    const dlg = invite()!
    expect(dlg.querySelector('[data-ht-guide-anchor]')).toBeNull()
    expect(dlg.querySelector('[data-ht-guide-baseline]')?.getAttribute('data-ht-guide-baseline')).toBe('ready')
    expect(h.onPrepare).not.toHaveBeenCalled()
    fireEvent.click(sendBtn())
    await tick()
    const snap = h.onPrepare.mock.calls[0][0] as GuideSnapshot
    expect(snap.anchor).toBeNull()
    expect(snap.read).not.toBeNull()
  })

  it('the invitation stays open when the local read is stale; its baseline becomes unavailable', async () => {
    mount()
    fireEvent.click(runBtn())
    await waitFor(() => expect(document.querySelector('[data-ht-scene]')?.getAttribute('data-ht-stage')).toBe('read'))
    fireEvent.click(moduleBtn())
    fireEvent.input(document.getElementById('review-source-text') as HTMLTextAreaElement, { target: { value: `${TEXT_A} edited` } })
    await tick()
    expect(invite()).not.toBeNull()
    expect(invite()!.querySelector('[data-ht-guide-baseline]')?.getAttribute('data-ht-guide-baseline')).toBe('none')
  })

  it('no ordinary action starts a job without the confirmation: the only onPrepare caller is the invitation send', async () => {
    const h = mount()
    fireEvent.click(moduleBtn())
    expect(h.onPrepare).not.toHaveBeenCalled()
    expect(document.querySelectorAll('[data-ht-action="guide-send"]')).toHaveLength(1)
    expect(sendBtn().textContent).toBe('Send selected sources for AI review')
  })

  it('keeps no outdated or unsupported copy', async () => {
    mount()
    fireEvent.click(moduleBtn())
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/shown to anyone else/i)
    expect(text).not.toMatch(/Review documents/)
    expect(text).not.toMatch(/This button does send/)
    expect(document.querySelector('[data-ht-guide-disclosure]')!.textContent).toMatch(/question/)
  })
})

// ── Comparison citations open the original ───────────────────────────────────

describe('citations inside the comparison panel', () => {
  it('each verified citation opens the original at its exact offsets, with its own stable trigger, and focus returns', async () => {
    const env = envelope({ state: 'completed', claims: claims() })
    render(screenFor(env, { guide: snapshot({ anchor: null, read: null }) }))
    const panel = compare()!
    expect(panel.querySelector('[data-ht-guide-anchor]')).toBeNull()
    expect(panel.querySelector('[data-ht-guide-baseline="none"]')).not.toBeNull()
    const entries = Array.from(panel.querySelectorAll('[data-ht-guide-entry]'))
    expect(entries.map((e) => e.getAttribute('data-ht-guide-entry'))).toEqual(['cannot', 'cannot', 'cannot'])
    expect(entries[0].textContent).toMatch(/no current local read was available/)
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('button[data-ht-guide-cite-open]'))
    expect(buttons).toHaveLength(2) // c1 and c2 verified; c3 is unlocated and offers none
    const keys = buttons.map((b) => b.getAttribute('data-fr-key'))
    expect(new Set(keys).size).toBe(2)
    for (const k of keys) expect(document.querySelectorAll(`[data-fr-key="${k}"]`)).toHaveLength(1) // unique in the whole screen
    expect(buttons[0].textContent).toBe('Open in original')
    expect(buttons[0].getAttribute('aria-label')).toBe(`Open in original: Lease A, characters 0 to ${PAY.length}`)

    buttons[1].focus()
    fireEvent.click(buttons[1])
    const reader = await screen.findByRole('button', { name: /Back to the review/i })
    // The reader shows the exact verified passage of the right source.
    expect(document.body.textContent).toContain(GATE)
    fireEvent.click(reader)
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector(`[data-fr-key="${keys[1]}"]`)))
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('CardCitation of an ordinary finding stays: its trigger key is distinct from the comparison triggers', () => {
    render(screenFor(envelope({ state: 'completed', claims: claims() }), { guide: snapshot() }))
    const cardKeys = Array.from(document.querySelectorAll('.ev-cite button[data-fr-key]')).map((b) => b.getAttribute('data-fr-key'))
    const guideKeys = Array.from(document.querySelectorAll('[data-ht-guide-compare] button[data-fr-key]')).map((b) => b.getAttribute('data-fr-key'))
    expect(guideKeys.length).toBeGreaterThan(0)
    for (const k of guideKeys) expect(cardKeys).not.toContain(k)
    expect(guideKeys.every((k) => k!.startsWith('guide:'))).toBe(true)
  })
})
