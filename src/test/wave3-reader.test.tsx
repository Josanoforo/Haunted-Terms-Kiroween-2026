// @vitest-environment jsdom
/**
 * Wave 3 reader: route through the results, amber spotlight in the original, exact ranges, and the way back.
 * Fixtures are synthetic. Local only: no network, no provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { buildLocalRead } from '../lib/local-read'
import { LocalReadPanel } from '../components/LocalReadPanel'
import type { LocalSourceView } from '../components/LocalSourceViewer'

const SENTENCE = 'The renter must pay the invoice within ten days.'
// The same sentence twice: only the exact offsets can tell the occurrences apart.
const TEXT = `${SENTENCE}\n\nThe landlord may enter with notice.\n\n${SENTENCE}`

function setup(text = TEXT) {
  const doc = { id: 'd0', title: 'Lease A', version: '1', fingerprint: 'f0', text }
  const read = buildLocalRead([doc as never])
  const sources: LocalSourceView[] = [{ id: 'd0', title: 'Lease A', text, extractedPdf: false }]
  return { read, sources, text }
}

function stubMotion(reduce: boolean) {
  const spy = vi.fn()
  Element.prototype.scrollIntoView = spy
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never
  return spy
}

/** Opens every passage of the first open topic and returns its "Open in original" buttons. */
function openButtons(): HTMLElement[] {
  for (const d of Array.from(document.querySelectorAll<HTMLDetailsElement>('details.local-read__passage'))) {
    d.open = true
    fireEvent(d, new Event('toggle'))
  }
  return Array.from(document.querySelectorAll<HTMLElement>('[data-ht-open-original]'))
}

beforeEach(() => stubMotion(false))
afterEach(() => cleanup())

describe('results route', () => {
  it('names the active source and the open topic near the top, before the topic list', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const route = document.querySelector('[data-ht-route="results"]') as HTMLElement
    expect(route).not.toBeNull()
    expect(route.textContent).toContain('Lease A')
    expect(route.textContent).toMatch(/Open topic:/)
    const topics = document.getElementById('local-read-topics-heading') as HTMLElement
    expect(route.compareDocumentPosition(topics) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('follows the topics that are opened and closed', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const route = document.querySelector('[data-ht-route="results"]') as HTMLElement
    fireEvent.click(screen.getByRole('button', { name: 'Close all topics' }))
    expect(route.textContent).toContain('none open yet')
  })
})

describe('original viewer', () => {
  it('shows the route, spotlights the exact occurrence in amber and keeps the offsets', () => {
    const { read, sources, text } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const buttons = openButtons()
    expect(buttons.length).toBeGreaterThan(0)
    const passage = read.passages.find((p) => p.start > 0 && p.text === SENTENCE)
    expect(passage).toBeDefined()
    // Open the second occurrence by its aria-label (character range).
    const label = `characters ${passage!.start.toLocaleString('en-US')}–${passage!.end.toLocaleString('en-US')}`
    const trigger = buttons.find((b) => b.getAttribute('aria-label')?.includes(label)) as HTMLElement
    expect(trigger).toBeDefined()
    fireEvent.click(trigger)

    const viewer = document.querySelector('[data-ht-local-original]') as HTMLElement
    const mark = viewer.querySelector('mark[data-ht-selected]') as HTMLElement
    expect(mark.className).toContain('local-read__spotlight')
    expect(mark.textContent).toBe(SENTENCE)
    // The highlighted text sits at the selected offsets, not at the first identical sentence.
    const region = viewer.querySelector('.local-read__text') as HTMLElement
    const pre = document.createRange()
    pre.selectNodeContents(region)
    pre.setEndBefore(mark)
    expect(pre.toString().length).toBe(passage!.start)
    expect(region.textContent).toBe(text)

    const route = viewer.querySelector('[data-ht-route="original"]') as HTMLElement
    expect(route.textContent).toContain('Lease A')
    expect(route.textContent).toMatch(/Topic:/)
    expect(route.textContent).toContain(`Position ${passage!.start.toLocaleString('en-US')}–${passage!.end.toLocaleString('en-US')}`)
    expect(route.querySelector('[aria-current="location"]')).not.toBeNull()
    // Heading takes focus; the way back is present.
    expect(document.activeElement?.id).toBe('lr-orig-h')
    expect(screen.getAllByRole('button', { name: 'Back to the passage' }).length).toBeGreaterThan(0)
  })

  it('scrolls to the passage instantly when reduced motion is on, and smoothly otherwise', () => {
    for (const [reduce, behavior] of [[true, 'auto'], [false, 'smooth']] as const) {
      cleanup()
      const spy = stubMotion(reduce)
      const { read, sources } = setup()
      render(<LocalReadPanel read={read} lang="en" sources={sources} />)
      fireEvent.click(openButtons()[0])
      expect(spy).toHaveBeenCalledWith(expect.objectContaining({ block: 'center', behavior }))
    }
  })

  it('returns focus to the control that opened the original', async () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const trigger = openButtons()[0]
    trigger.focus()
    fireEvent.click(trigger)
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to the passage' })[0])
    await new Promise((r) => setTimeout(r, 5))
    expect(document.activeElement).toBe(trigger)
    expect(document.querySelector('[data-ht-local-original]')).toBeNull()
  })

  it('highlights nothing when the offsets do not match the literal', () => {
    const { read, sources } = setup()
    const bad = { ...sources[0], text: 'Different words entirely. ' + sources[0].text }
    render(<LocalReadPanel read={read} lang="en" sources={[bad]} />)
    fireEvent.click(openButtons()[0])
    expect(document.querySelector('mark[data-ht-selected]')).toBeNull()
    expect(screen.getByRole('alert').textContent).toMatch(/could not be confirmed/)
  })
})
