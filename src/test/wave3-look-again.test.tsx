// @vitest-environment jsdom
/**
 * Wave 3 "Look again": the "Read the exception" reveal on a rule/fee card.
 * Linked only where K15 data explicitly ties the rule to an exception; synthetic fixtures; no network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { buildLocalRead } from '../lib/local-read'
import { findLookAgain } from '../lib/look-again'
import { findLocalRelations } from '../lib/local-relations'
import { LocalReadPanel } from '../components/LocalReadPanel'
import type { LocalSourceView } from '../components/LocalSourceViewer'

// Minimal positive fixture 1: English base plus amendment (two sources).
const BASE_FEE = 'The renter must pay a late fee of $25 for each overdue invoice.'
const AMEND_WAIVER = 'The late fee of $25 for each overdue invoice is waived for renters on a monthly plan.'
const BASE = `${BASE_FEE}\n\nThe landlord may enter with notice.`
const AMENDMENT = `${AMEND_WAIVER}`

// Minimal positive fixture 2: inline general rule plus an explicitly anaphoric exception.
const RULE = 'The annual plan fee is payable at purchase and is non-refundable.'
const EXCEPTION = 'This fee is waived when a customer on an annual plan buys through the website and cancels within 14 days of purchase.'
const INLINE = `${RULE}\n\n${EXCEPTION}`

// Same shape, but the exception sentence has no pointer back to the rule.
const UNPOINTED = 'A fee is waived when a customer on an annual plan buys through the website and cancels within 14 days of purchase.'

function setup(docs: { title: string; text: string }[]) {
  const sources: LocalSourceView[] = docs.map((d, i) => ({ id: `d${i}`, title: d.title, text: d.text, extractedPdf: false }))
  const read = buildLocalRead(docs.map((d, i) => ({ id: `d${i}`, title: d.title, version: '1', fingerprint: `f${i}`, text: d.text }) as never))
  return { read, sources }
}
const crossDoc = () => setup([{ title: 'Lease', text: BASE }, { title: 'Amendment 1', text: AMENDMENT }])
const inline = (text = INLINE) => setup([{ title: 'Plan terms', text }])

function stubMotion(reduce: boolean) {
  Element.prototype.scrollIntoView = vi.fn()
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never
}

function openAllPassages(): void {
  for (const d of Array.from(document.querySelectorAll<HTMLDetailsElement>('details.local-read__passage'))) {
    d.open = true
    fireEvent(d, new Event('toggle'))
  }
}
const toggles = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('[data-ht-look-again-toggle]'))

beforeEach(() => stubMotion(false))
afterEach(() => cleanup())

describe('look-again links (K15 evidence only)', () => {
  it('links a fee to a waiver in another source, with exact absolute offsets', () => {
    const { read, sources } = crossDoc()
    const links = [...findLookAgain(read).values()].flat()
    expect(links).toHaveLength(1)
    const [l] = links
    expect(l.kind).toBe('fee-amendment')
    expect(l.rule.text).toBe(BASE_FEE)
    expect(l.exception.text).toBe(AMEND_WAIVER)
    expect(sources[0].text.slice(l.rule.start, l.rule.end)).toBe(BASE_FEE)
    expect(sources[1].text.slice(l.exception.start, l.exception.end)).toBe(AMEND_WAIVER)
    expect(l.rule.passage.docId).not.toBe(l.exception.passage.docId)
  })

  it('links an inline rule to an exception that points back with "This fee"', () => {
    const { read, sources } = inline()
    const links = [...findLookAgain(read).values()].flat()
    expect(links).toHaveLength(1)
    const [l] = links
    expect(l.kind).toBe('inline-exception')
    expect(l.rule.text).toBe(RULE)
    expect(l.exception.text).toBe(EXCEPTION)
    expect(sources[0].text.slice(l.exception.start, l.exception.end)).toBe(EXCEPTION)
    expect(l.scope.map((s) => s.kind)).toEqual(expect.arrayContaining(['pointer', 'plan', 'channel', 'days']))
    expect(l.scope.find((s) => s.kind === 'pointer')?.text).toBe('This fee')
  })

  it('does not link an exception that lacks the pointer back, or an unrelated clause', () => {
    expect(findLookAgain(inline(`${RULE}\n\n${UNPOINTED}`).read).size).toBe(0)
    const unrelated = setup([{ title: 'Lease', text: `${BASE_FEE}\n\nThe landlord may enter with notice.` }, { title: 'Notes', text: 'The tenant may keep a pet with written consent.' }])
    expect(findLookAgain(unrelated.read).size).toBe(0)
    // Waiver of a different fee in another source: shared topic wording is not enough.
    const other = setup([{ title: 'Lease', text: BASE_FEE }, { title: 'Amendment 1', text: 'The parking fee of $25 for each vehicle is waived for renters on a monthly plan.' }])
    expect(findLookAgain(other.read).size).toBe(0)
  })

  it('does not link a bearer-only amendment that restates the same payer', () => {
    const same = setup([
      { title: 'Lease', text: 'The tenant must pay a USD 48 instrument calibration fee.' },
      { title: 'Amendment 1', text: 'The instrument calibration fee is paid by the tenant as originally required.' },
    ])
    expect(findLookAgain(same.read).size).toBe(0)
    // The comparison itself stays in the relations data, flagged as not a waiver.
    expect(findLocalRelations(same.read.passages).fee.every((r) => !r.waives)).toBe(true)
  })

  it('keeps a conditional affirmative waiver and does not link a denied waiver', () => {
    const cond = setup([
      { title: 'Lease', text: BASE_FEE },
      { title: 'Amendment 1', text: 'The late fee of $25 for each overdue invoice is waived if the renter pays within five days.' },
    ])
    const [l] = [...findLookAgain(cond.read).values()].flat()
    expect(l.scope.map((s) => s.kind)).toContain('conditional')
    const denied = setup([
      { title: 'Lease', text: BASE_FEE },
      { title: 'Amendment 1', text: 'The late fee of $25 for each overdue invoice is not waived for renters on a monthly plan.' },
    ])
    expect(findLookAgain(denied.read).size).toBe(0)
  })
})

describe('Read the exception reveal', () => {
  it('shows nothing on a card with no supported exception and keeps standalone reading', () => {
    const { read, sources } = setup([{ title: 'Lease', text: 'The renter must pay the invoice within ten days.\n\nThe landlord may enter with notice.' }])
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    openAllPassages()
    expect(toggles()).toHaveLength(0)
    expect(document.querySelector('[data-ht-look-again]')).toBeNull()
    expect(document.querySelectorAll('[data-ht-open-original]').length).toBeGreaterThan(0)
  })

  it('reveals both literal sentences, scope, titles and independent Open in original (cross-document)', () => {
    const { read, sources } = crossDoc()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    openAllPassages()
    const toggle = toggles()[0]
    expect(toggle.textContent).toBe('Read the exception')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // Closed: the exception sentence is not rendered inside the card.
    expect(document.querySelector('[data-ht-look-again-panel]')).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    const panel = document.querySelector('[data-ht-look-again-panel]') as HTMLElement
    expect(panel.querySelector('[data-ht-look-again-literal="rule"]')?.textContent).toBe(BASE_FEE)
    expect(panel.querySelector('[data-ht-look-again-literal="exception"]')?.textContent).toBe(AMEND_WAIVER)
    const titles = Array.from(panel.querySelectorAll('[data-ht-look-again-title]')).map((n) => n.textContent)
    expect(titles).toEqual(['Lease', 'Amendment 1'])
    expect(panel.querySelector('[data-ht-look-again-scope]')?.textContent).toMatch(/Shared words/)
    expect(panel.textContent).toMatch(/does not say the exception applies/)
    expect(panel.querySelectorAll('[data-ht-open-original]')).toHaveLength(2)
  })

  it('opens each side at its own offsets and returns focus to the control that opened it', async () => {
    const { read, sources } = crossDoc()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    openAllPassages()
    fireEvent.click(toggles()[0])
    const panel = document.querySelector('[data-ht-look-again-panel]') as HTMLElement
    const [ruleBtn, excBtn] = Array.from(panel.querySelectorAll<HTMLElement>('[data-ht-open-original]'))

    for (const [btn, doc, literal] of [[excBtn, 1, AMEND_WAIVER], [ruleBtn, 0, BASE_FEE]] as const) {
      btn.focus()
      fireEvent.click(btn)
      const viewer = document.querySelector('[data-ht-local-original]') as HTMLElement
      expect(viewer.getAttribute('data-ht-local-original')).toBe(`d${doc}`)
      const mark = viewer.querySelector('mark[data-ht-selected]') as HTMLElement
      expect(mark.textContent).toBe(literal)
      expect(viewer.querySelector('[data-ht-route="original"]')?.textContent).toContain(doc === 1 ? 'Amendment 1' : 'Lease')
      fireEvent.click(screen.getAllByRole('button', { name: 'Back to the passage' })[0])
      await new Promise((r) => setTimeout(r, 5))
      expect(document.activeElement).toBe(btn)
      expect(document.querySelector('[data-ht-local-original]')).toBeNull()
      // The reveal is still open after coming back.
      expect(document.querySelector('[data-ht-look-again-panel]')).not.toBeNull()
    }
  })

  it('works for an inline rule with an anaphoric exception and shows its scope', () => {
    const { read, sources } = inline()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    openAllPassages()
    fireEvent.click(toggles()[0])
    const panel = document.querySelector('[data-ht-look-again-panel]') as HTMLElement
    expect(panel.querySelector('[data-ht-look-again-item]')?.getAttribute('data-ht-look-again-item')).toBe('inline-exception')
    expect(panel.querySelector('[data-ht-look-again-literal="rule"]')?.textContent).toBe(RULE)
    expect(panel.querySelector('[data-ht-look-again-literal="exception"]')?.textContent).toBe(EXCEPTION)
    const scope = (k: string) => panel.querySelector(`[data-ht-look-again-scope-kind="${k}"]`)?.textContent ?? ''
    expect(scope('pointer')).toContain('This fee')
    expect(scope('plan')).toContain('annual plan')
    expect(scope('channel')).toContain('website')
    expect(scope('days')).toMatch(/14 days/)
    const buttons = Array.from(panel.querySelectorAll<HTMLElement>('[data-ht-open-original]'))
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[1])
    expect((document.querySelector('mark[data-ht-selected]') as HTMLElement).textContent).toBe(EXCEPTION)
  })

  it('closes with Escape and puts focus back on the toggle', () => {
    const { read, sources } = crossDoc()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    openAllPassages()
    const toggle = toggles()[0]
    fireEvent.click(toggle)
    fireEvent.keyDown(document.querySelector('[data-ht-look-again-panel]') as HTMLElement, { key: 'Escape' })
    expect(document.querySelector('[data-ht-look-again-panel]')).toBeNull()
    expect(document.activeElement).toBe(toggle)
  })

  it('does not write or send anything', () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const { read, sources } = crossDoc()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    openAllPassages()
    fireEvent.click(toggles()[0])
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
    setItem.mockRestore()
    vi.unstubAllGlobals()
  })

  it('keeps the existing comparisons usable', () => {
    const { read, sources } = crossDoc()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    expect(document.querySelector('.local-read__amendments')).not.toBeNull()
    expect(screen.getByText('Compare two time windows', { exact: false })).not.toBeNull()
    expect(document.querySelector('[data-ht-first-door-open]')).not.toBeNull()
  })

  it('has a static fallback for reduced motion and a one-column mobile layout', async () => {
    // Test-only file read (the project has no node typings); the path is relative to the project root.
    // @ts-expect-error node:fs has no type declarations here
    const { readFileSync } = await import('node:fs')
    const css: string = readFileSync('src/styles/main.css', 'utf8')
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.look-again__stage, \.look-again__page--exception \{ animation: none; \}/)
    expect(css).toMatch(/\.look-again__pages \{[^}]*grid-template-columns: minmax\(0, 1fr\)/)
  })
})
