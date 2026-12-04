// @vitest-environment jsdom
/**
 * Wave 2, the hall remembers: per-room reading progress from passages actually opened, resume of the last
 * passage, separation by source and topic, reset on a new read. Synthetic English sample; local only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/preact'
import { buildLocalRead } from '../lib/local-read'
import { LocalReadPanel } from '../components/LocalReadPanel'
import type { LocalSourceView } from '../components/LocalSourceViewer'

const PAY = 'The tenant must pay the invoice within ten days.'
const PAY2 = 'Late fees are added to every unpaid invoice after the due date.'
const TERM = 'Either party may terminate this agreement with thirty days written notice.'
const BOTH = 'The tenant must pay all fees within ten days or the landlord may terminate this agreement.'
const A = `${PAY}\n\n${PAY2}\n\n${TERM}\n\n${BOTH}`
const B = `${PAY}\n\nThe garden gate is painted green.`

function setup(texts: Array<[string, string]> = [['a', A], ['b', B]]) {
  const docs = texts.map(([id, text]) => ({ id, title: `Lease ${id.toUpperCase()}`, version: '1', fingerprint: `f${id}`, text }))
  const read = buildLocalRead(docs as never[])
  const sources: LocalSourceView[] = docs.map((d) => ({ id: d.id, title: d.title, text: d.text, extractedPdf: false }))
  return { read, sources }
}

function stubMotion(reduce: boolean) {
  const spy = vi.fn()
  Element.prototype.scrollIntoView = spy
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never
  return spy
}

const tick = () => new Promise((r) => setTimeout(r, 10))
const door = (t: string) => document.querySelector(`[data-ht-door="${t}"]`) as HTMLElement
const group = (t: string) => document.getElementById(`local-read-group-${t}`) as HTMLDetailsElement
const passages = (t: string) => Array.from(group(t).querySelectorAll<HTMLDetailsElement>(':scope > div > details.local-read__passage'))
function openPassage(d: HTMLDetailsElement) {
  d.open = true
  fireEvent(d, new Event('toggle'))
}

beforeEach(() => stubMotion(false))
afterEach(() => cleanup())

describe('hall progress', () => {
  it('starts every room unvisited; an auto-opened group is not progress', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const doors = Array.from(document.querySelectorAll<HTMLElement>('li.house-door[data-ht-door]'))
    expect(doors.length).toBeGreaterThan(1)
    for (const d of doors) expect(d.getAttribute('data-ht-progress')).toBe('unvisited')
    // At least one group is expanded by default, yet its status is still "Not visited yet".
    const expanded = document.querySelector('details.local-read__group[open]') as HTMLElement
    expect(expanded).not.toBeNull()
    expect(expanded.querySelector('[data-ht-group-status]')?.textContent).toBe('Not visited yet')
  })

  it('counts only opened passages: partly read, then read; the expanded group is a separate state', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const total = read.groups.find((g) => g.topic === 'payments')!.passages.length
    expect(total).toBeGreaterThan(1)
    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    expect(door('payments').getAttribute('data-active')).toBe('true')
    expect(door('payments').getAttribute('data-ht-progress')).toBe('unvisited')

    openPassage(passages('payments')[0])
    expect(door('payments').getAttribute('data-ht-progress')).toBe('partly')
    expect(door('payments').querySelector('[data-ht-door-status]')?.textContent).toBe(`Partly read: 1 of ${total} passages opened`)
    expect(group('payments').querySelector('[data-ht-group-status]')?.textContent).toMatch(/^Partly read/)
    expect(door('payments').querySelector('a')?.getAttribute('aria-label')).toContain('Partly read')

    // Collapsing the group keeps progress; being collapsed is not "unvisited".
    group('payments').open = false
    fireEvent(group('payments'), new Event('toggle'))
    expect(door('payments').getAttribute('data-active')).toBe('false')
    expect(door('payments').getAttribute('data-ht-progress')).toBe('partly')

    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    for (const p of passages('payments')) openPassage(p)
    expect(door('payments').getAttribute('data-ht-progress')).toBe('read')
    expect(door('payments').querySelector('[data-ht-door-status]')?.textContent).toMatch(/^Read: all/)
  })

  it('resumes the last inspected passage with focus, scrolling and its text open', async () => {
    const spy = stubMotion(true)
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    await tick()
    const list = passages('payments')
    expect(list.length).toBeGreaterThan(1)
    openPassage(list[1])
    const lastKey = list[1].getAttribute('data-ht-passage')
    group('payments').open = false
    fireEvent(group('payments'), new Event('toggle'))
    await tick()
    spy.mockClear()

    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    await tick()
    const back = passages('payments').find((p) => p.getAttribute('data-ht-passage') === lastKey)!
    expect(back.open).toBe(true)
    expect(document.activeElement).toBe(back.querySelector('summary'))
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ block: 'center', behavior: 'auto' }))
    // The other passages stay collapsed and every passage is still reachable.
    expect(passages('payments').length).toBe(list.length)
  })

  it('returning from the source viewer counts the passage and lands on it even if the button is gone', async () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    await tick()
    const p = passages('payments')[0]
    openPassage(p)
    const key = p.getAttribute('data-ht-passage')
    const btn = p.querySelector('[data-ht-open-original]') as HTMLElement
    fireEvent.click(btn)
    expect(door('payments').getAttribute('data-ht-progress')).toBe('partly')
    // Simulate the trigger vanishing while the viewer is open.
    btn.remove()
    fireEvent.click(screen.getAllByRole('button', { name: 'Back to the passage' })[0])
    await tick()
    expect(document.querySelector('[data-ht-local-original]')).toBeNull()
    expect(document.activeElement).toBe(passages('payments').find((x) => x.getAttribute('data-ht-passage') === key)!.querySelector('summary'))
  })

  it('opening in the original from a room counts for that room only', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const p = read.passages.find((x) => x.topics.length > 1)
    expect(p).toBeDefined()
    const [t1, t2] = p!.topics
    fireEvent.click(door(t1).querySelector('a') as HTMLElement)
    const el = passages(t1).find((x) => x.getAttribute('data-ht-passage') === p!.key)!
    openPassage(el)
    expect(door(t1).getAttribute('data-ht-progress')).not.toBe('unvisited')
    expect(door(t2).getAttribute('data-ht-progress')).toBe('unvisited')
  })

  it('treats the same quote in two sources separately', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const pay = read.groups.find((g) => g.topic === 'payments')!.passages
    const same = pay.filter((p) => p.text === PAY)
    expect(same.map((p) => p.docId).sort()).toEqual(['a', 'b'])
    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    const els = passages('payments').filter((e) => same.some((p) => p.key === e.getAttribute('data-ht-passage')))
    openPassage(els[0])
    const status = group('payments').querySelector('[data-ht-group-status]')!.textContent
    expect(status).toBe(`Partly read: 1 of ${pay.length} passages opened`)
    expect(els[1].open).toBe(false)
  })

  it('shows progress for a source-level coverage opening under the same topic', () => {
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    const row = document.querySelector('[data-coverage-source="a"] [data-coverage-topic="payments"] details') as HTMLDetailsElement
    row.open = true
    fireEvent(row, new Event('toggle'))
    const inner = row.querySelector('details.local-read__passage') as HTMLDetailsElement
    openPassage(inner)
    expect(door('payments').getAttribute('data-ht-progress')).toBe('partly')
  })

  it('resets on a new read and on an edited text', () => {
    const first = setup()
    const { rerender } = render(<LocalReadPanel read={first.read} lang="en" sources={first.sources} />)
    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    openPassage(passages('payments')[0])
    expect(door('payments').getAttribute('data-ht-progress')).toBe('partly')

    // Same ids and offsets, edited wording: a new read object starts from nothing.
    const edited = setup([['a', A.replace('ten days', 'twelve days')], ['b', B]])
    rerender(<LocalReadPanel read={edited.read} lang="en" sources={edited.sources} />)
    expect(door('payments').getAttribute('data-ht-progress')).toBe('unvisited')
    // Re-running the identical text is also a new read.
    const again = setup()
    rerender(<LocalReadPanel read={again.read} lang="en" sources={again.sources} />)
    expect(door('payments').getAttribute('data-ht-progress')).toBe('unvisited')
  })

  it('keeps every passage reachable, never stores or sends anything, and has no empty-topic door', () => {
    const fetchSpy = vi.fn()
    ;(globalThis as { fetch?: unknown }).fetch = fetchSpy
    const setItem = vi.spyOn(Storage.prototype, 'setItem')
    const { read, sources } = setup()
    render(<LocalReadPanel read={read} lang="en" sources={sources} />)
    fireEvent.click(door('payments').querySelector('a') as HTMLElement)
    openPassage(passages('payments')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Open all topics' }))
    const total = read.groups.filter((g) => g.passages.length > 0).reduce((n, g) => n + g.passages.length, 0)
    expect(document.querySelectorAll('#local-read-topics-heading ~ details.local-read__group details.local-read__passage').length).toBe(total)
    for (const g of read.groups.filter((x) => x.passages.length === 0)) expect(door(g.topic)).toBeNull()
    // Empty topics stay visible in the coverage list.
    expect(document.querySelectorAll('[data-coverage-topic]').length).toBeGreaterThan(0)
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(setItem).not.toHaveBeenCalled()
  })
})
