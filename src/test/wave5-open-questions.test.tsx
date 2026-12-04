// @vitest-environment jsdom
/**
 * Wave 5 "The room that stays dark": open questions grounded in the included sources.
 * Positive, answered/negative controls, reader question, failed extraction and incomplete/failed review.
 * Synthetic fixtures only; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { buildLocalRead } from '../lib/local-read'
import { copyText, findOpenQuestions } from '../lib/open-questions'
import { LocalReadPanel } from '../components/LocalReadPanel'
import { ReviewOpenPoints } from '../components/ReviewRevision'
import type { LocalSourceView } from '../components/LocalSourceViewer'

const NONE_FOUND = 'We didn’t find an explicit answer in these sources.'
const TRIGGER = 'A late fee will be charged on overdue invoices.'
const BASE = `The renter must pay the invoice within ten days.\n\n${TRIGGER} The landlord may enter with notice.`

function setup(docs: { title: string; text: string }[]) {
  const sources: LocalSourceView[] = docs.map((d, i) => ({ id: `d${i}`, title: d.title, text: d.text, extractedPdf: false }))
  const read = buildLocalRead(docs.map((d, i) => ({ id: `d${i}`, title: d.title, version: '1', fingerprint: `f${i}`, text: d.text }) as never))
  return { read, sources }
}
const panel = (docs: { title: string; text: string }[]) => {
  const s = setup(docs)
  render(<LocalReadPanel read={s.read} lang="en" sources={s.sources} />)
  return s
}
const room = (): HTMLElement => document.querySelector('[data-ht-room="questions"]') as HTMLElement

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = ((q: string) => ({ matches: q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('local check: fee charged with no amount, rate, schedule or formula', () => {
  it('raises one question that cites the triggering sentence at exact offsets', () => {
    const { read, sources } = setup([{ title: 'Lease', text: BASE }])
    const scan = findOpenQuestions(read)
    expect(scan.questions).toHaveLength(1)
    const q = scan.questions[0]
    expect(q.kind).toBe('fee-amount')
    expect(q.state).toBe('none-found')
    expect(q.term).toBe('late fee')
    expect(q.question).toBe('The sources say “late fee” is charged. What is the amount, rate or formula for it?')
    const [t] = q.literals
    expect(t.role).toBe('trigger')
    expect(t.text).toBe(TRIGGER)
    expect(sources[0].text.slice(t.start, t.end)).toBe(TRIGGER)
    expect(scan.examined.map((s) => s.title)).toEqual(['Lease'])
  })

  it('renders the room with sources examined, the qualified wording, the literal passage and a copy action', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    panel([{ title: 'Lease', text: BASE }])
    const r = room()
    expect(r.getAttribute('data-ht-room-state')).toBe('found')
    expect(r.querySelector('[data-ht-oq-sources]')?.textContent).toContain('Lease')
    expect(r.querySelector('[data-ht-oq-state="none-found"]')?.textContent).toBe(NONE_FOUND)
    expect(r.querySelector('[data-ht-oq-scope]')?.textContent).toMatch(/does not say that nothing exists outside these sources/)
    expect(r.querySelector('[data-ht-oq-literal="trigger"] blockquote')?.textContent).toBe(TRIGGER)
    expect(r.querySelector('[data-ht-oq-literal="trigger"] mark')?.textContent).toBe('late fee')
    fireEvent.click(r.querySelector('[data-ht-oq-copy]') as HTMLElement)
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const copied = writeText.mock.calls[0][0] as string
    expect(copied).toContain('Question: The sources say “late fee” is charged.')
    expect(copied).toContain(`“${TRIGGER}”`)
    expect(copied).toContain('Sources examined: Lease')
    expect(copied).toMatch(/characters \d+–\d+/)
    await waitFor(() => expect(r.querySelector('[data-ht-oq-live]')?.textContent).toBe('Copied question 1.'))
  })

  it('says copying failed when the browser refuses', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('no')) }, configurable: true })
    document.execCommand = vi.fn(() => false) as never
    panel([{ title: 'Lease', text: BASE }])
    fireEvent.click(room().querySelector('[data-ht-oq-copy]') as HTMLElement)
    await waitFor(() => expect(room().querySelector('[data-ht-oq-live]')?.textContent).toMatch(/Copying was not possible/))
  })

  it('opens the triggering passage in the original at its offsets and returns focus to the button', async () => {
    const { sources } = panel([{ title: 'Lease', text: BASE }])
    const btn = room().querySelector('[data-ht-oq-literal="trigger"] [data-ht-open-original]') as HTMLElement
    btn.focus()
    fireEvent.click(btn)
    const viewer = document.querySelector('[data-ht-local-original]') as HTMLElement
    expect(viewer).not.toBeNull()
    expect((viewer.querySelector('mark[data-ht-selected]') as HTMLElement).textContent).toBe(TRIGGER)
    expect(sources[0].text).toContain(TRIGGER)
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to the passage' })[0])
    await new Promise((r) => setTimeout(r, 5))
    expect(document.activeElement).toBe(btn)
    expect(document.querySelector('[data-ht-local-original]')).toBeNull()
  })

  it('has a door in the corridor that moves focus to the room', () => {
    panel([{ title: 'Lease', text: BASE }])
    const door = document.querySelector('[data-ht-door="questions"]') as HTMLElement
    expect(door.textContent).toBe('Open questions')
    fireEvent.click(door)
    expect(document.activeElement?.id).toBe('local-read-questions-heading')
  })
})

describe('controls: answered or not a fee obligation raises nothing', () => {
  const none = (docs: { title: string; text: string }[]) => findOpenQuestions(setup(docs).read).questions
  it('explicit amount in the same sentence', () => {
    expect(none([{ title: 'Lease', text: 'A late fee of $25 will be charged on overdue invoices.' }])).toHaveLength(0)
  })
  it('amount stated by another included source for the same fee', () => {
    expect(none([{ title: 'Lease', text: BASE }, { title: 'Terms update', text: 'The late fee is $25 per overdue invoice.' }])).toHaveLength(0)
  })
  it('amount in the same paragraph', () => {
    expect(none([{ title: 'Lease', text: `${TRIGGER} The late fee equals 5% of the invoice.` }])).toHaveLength(0)
  })
  it('rate, schedule or formula wording, and a fee-schedule mention or title', () => {
    expect(none([{ title: 'Lease', text: 'A late fee will be charged as set out in the fee schedule.' }])).toHaveLength(0)
    expect(none([{ title: 'Lease', text: 'A late fee will be charged at the then-current rate.' }])).toHaveLength(0)
    expect(none([{ title: 'Lease', text: BASE }, { title: 'Fee schedule', text: 'Other terms apply.' }])).toHaveLength(0)
    expect(none([{ title: 'Lease', text: `${TRIGGER} See the fee schedule.` }])).toHaveLength(0)
  })
  it('a fee that is not charged, or a different fee with an amount, does not answer or raise', () => {
    expect(none([{ title: 'Lease', text: 'No late fee will be charged on overdue invoices.' }])).toHaveLength(0)
    expect(none([{ title: 'Lease', text: 'The late fee is waived for the first month.' }])).toHaveLength(0)
    // A different fee's amount does not answer the late fee.
    expect(none([{ title: 'Lease', text: `${TRIGGER}\n\nThe reconnection fee is $30.` }])).toHaveLength(1)
  })
  it('shows the honest empty state, never the no-answer wording', () => {
    panel([{ title: 'Lease', text: 'A late fee of $25 will be charged on overdue invoices.' }])
    const r = room()
    expect(r.getAttribute('data-ht-room-state')).toBe('none')
    expect(r.querySelector('[data-ht-oq-auto-none]')?.textContent).toMatch(/does not mean nothing is open/)
    expect(r.textContent).not.toContain(NONE_FOUND)
  })
})

describe('reader question: written by the reader, never searched', () => {
  it('is added tied to the chosen passage and marked Not checked, never as no answer found', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const { read } = panel([{ title: 'Lease', text: 'A late fee of $25 will be charged on overdue invoices.\n\nThe renter must keep the unit clean.' }])
    const r = room()
    const select = r.querySelector('[data-ht-oq-passage]') as HTMLSelectElement
    fireEvent.change(select, { target: { value: read.passages[1].key } })
    fireEvent.input(r.querySelector('[data-ht-oq-text]') as HTMLTextAreaElement, { target: { value: '  What counts as   clean? ' } })
    fireEvent.submit(r.querySelector('[data-ht-oq-form]') as HTMLElement)
    const card = r.querySelector('[data-ht-question-kind="reader"]') as HTMLElement
    expect(card.getAttribute('data-ht-question-state')).toBe('unchecked')
    expect(card.querySelector('[data-ht-oq-question]')?.textContent).toContain('What counts as clean?')
    expect(card.querySelector('[data-ht-oq-state]')?.textContent).toBe('Not checked')
    expect(card.textContent).not.toContain(NONE_FOUND)
    expect(card.querySelector('[data-ht-oq-literal="asked"] blockquote')?.textContent).toBe('The renter must keep the unit clean.')
    expect(card.querySelector('[data-ht-open-original]')).not.toBeNull()
    fireEvent.click(card.querySelector('[data-ht-oq-copy]') as HTMLElement)
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    expect(writeText.mock.calls[0][0]).toContain('Status: Not checked.')
    // Without any automatic question, a reader question alone does not make the room "found by the check".
    expect(r.querySelector('[data-ht-oq-list="auto"]')).toBeNull()
  })

  it('refuses an empty question or a missing passage', () => {
    panel([{ title: 'Lease', text: BASE }])
    const r = room()
    fireEvent.submit(r.querySelector('[data-ht-oq-form]') as HTMLElement)
    expect(r.querySelector('[data-ht-oq-live]')?.textContent).toBe('Choose a passage and write a question first.')
    expect(r.querySelector('[data-ht-question-kind="reader"]')).toBeNull()
  })

  it('copyText carries the qualified no-answer wording only for the automatic check', () => {
    const { read } = setup([{ title: 'Lease', text: BASE }])
    const scan = findOpenQuestions(read)
    expect(copyText(scan.questions[0], scan)).toContain(NONE_FOUND)
  })
})

describe('failed extraction and incomplete or failed review', () => {
  it('a source with no readable text is reported as not examined, not as an empty answer', () => {
    panel([{ title: 'Scan.pdf', text: '' }])
    const r = room()
    expect(r.getAttribute('data-ht-room-state')).toBe('unreadable')
    expect(r.querySelector('[data-ht-oq-unreadable]')?.textContent).toContain('Scan.pdf')
    expect(r.querySelector('[data-ht-oq-failed]')?.textContent).toMatch(/no question was checked/)
    expect(r.textContent).not.toContain(NONE_FOUND)
    expect(r.querySelector('[data-ht-oq-form]')).toBeNull()
  })

  it('a readable source next to an unreadable one still names the unreadable one', () => {
    panel([{ title: 'Lease', text: BASE }, { title: 'Scan.pdf', text: '' }])
    const r = room()
    expect(r.querySelector('[data-ht-oq-unreadable]')?.textContent).toContain('Scan.pdf')
    expect(r.querySelector('[data-ht-oq-sources]')?.textContent).toContain('Lease')
  })

  const emptyPanel = { showQuestions: false, openCounts: { pendingEarlier: 0, unresolvedObligations: 0, optionalRequests: 0 } } as never
  const richPanel = {
    showQuestions: true,
    openCounts: { pendingEarlier: 0, unresolvedObligations: 0, optionalRequests: 0 },
    continuity: { status: 'not-recorded', taskId: null, inputs: null, counts: [], rows: [], unresolvedRefs: [], linksTotal: 0, linksInvalid: 0 },
    investigations: {
      status: 'recorded',
      rows: [{ key: 'k1', taskId: 't1', parentTaskId: null, question: 'Who pays the late fee?', admission: null, reason: null, consequence: null, expectedResolution: null, outcome: 'inconclusive', summary: null, examined: [], blockedBy: [], inputResults: [] }],
      settled: [],
      requests: [],
      supersededRequests: [],
    },
    procedures: { rows: [] },
    lineage: { relation: null },
  } as never

  it('a failed review with nothing retained says so and shows no question list', () => {
    render(<ReviewOpenPoints panel={emptyPanel} lang="en" review={{ state: 'failed', sources: ['Lease'] }} />)
    expect(document.querySelector('[data-ht-oq-review-status]')?.getAttribute('data-ht-oq-review-status')).toBe('failed')
    expect(document.body.textContent).toContain('Nothing below is a complete list of what is open.')
    expect(document.body.textContent).not.toContain(NONE_FOUND)
  })

  it('a completed review with nothing retained renders nothing', () => {
    const { container } = render(<ReviewOpenPoints panel={emptyPanel} lang="en" review={{ state: 'completed', sources: ['Lease'] }} />)
    expect(container.innerHTML).toBe('')
  })

  it('a partial review labels itself incomplete and offers to copy each retained question with its sources', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<ReviewOpenPoints panel={richPanel} lang="en" review={{ state: 'partial', sources: ['Lease', 'Addendum'] }} />)
    expect(document.querySelector('[data-ht-oq-review-status]')?.getAttribute('data-ht-oq-review-status')).toBe('incomplete')
    expect(document.querySelector('[data-ht-oq-review-sources]')?.textContent).toContain('Lease · Addendum')
    fireEvent.click(document.querySelector('[data-ht-oq-review-copy]') as HTMLElement)
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    const body = writeText.mock.calls[0][0] as string
    expect(body).toContain('Question: Who pays the late fee?')
    expect(body).toContain('state: partial')
    expect(body).toContain('Sources the review received: Lease; Addendum')
    expect(body).not.toContain(NONE_FOUND)
  })
})


describe('fee candidate selection uses the fee noun, not the verb "charges"', () => {
  const ask = (text: string) => findOpenQuestions(setup([{ title: 'Doc', text }]).read).questions
  it.each([
    ['The provider charges a restoration fee.', 'restoration fee'],
    ['The showroom charges an access surcharge.', 'access surcharge'],
    ['A delivery charge is payable on each order.', 'delivery charge'],
  ])('%s', (text, term) => {
    const qs = ask(text)
    expect(qs).toHaveLength(1)
    expect(qs[0].term).toBe(term)
    expect(qs[0].question).toBe(`The sources say “${term}” is charged. What is the amount, rate or formula for it?`)
  })
  it.each([
    'The provider charges customers every month.',
    'The provider charges the customer.',
    'There is no restoration fee.',
    'The provider charges a restoration fee of $40.',
  ])('raises nothing for: %s', (text) => {
    expect(ask(text).map((q) => q.term)).not.toContain('provider charges')
    expect(ask(text)).toHaveLength(0)
  })
})
