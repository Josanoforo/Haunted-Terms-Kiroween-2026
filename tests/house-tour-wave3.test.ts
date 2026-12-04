// @vitest-environment jsdom
/**
 * Wave 3 tour: lighting the lantern reveals one verbatim quoted line, "what remains unclear" is a quoted gap
 * (not an error), reduced motion swaps at once, and the twelve resident quote controls stay intact.
 * Loads the real landing/house-tour.html with residents.js and house-tour.js. No network, no timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'landing', f), 'utf8')
const html = read('house-tour.html')
const css = read('house-tour.css')
const residentsJs = read('residents.js')
const tourJs = read('house-tour.js')

type Resident = { slug: string; clause: string; exception: string; question: string; source: string; evidence: [string, string][] }

function load(hash: string, reduce = false) {
  document.documentElement.className = 'js'
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script src="residents.js">'))
  history.replaceState(null, '', hash || '#')
  const scroll = vi.fn()
  Element.prototype.scrollIntoView = scroll
  window.scrollTo = vi.fn() as never
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) { this.removeAttribute('open'); this.dispatchEvent(new Event('close')) }
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes('reduce'), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as never
  new Function(residentsJs)()
  new Function(tourJs)()
  return { scroll }
}
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const residents = () => (window as unknown as { HauntedResidents: Resident[] }).HauntedResidents
const go = (hash: string) => { history.replaceState(null, '', hash); window.dispatchEvent(new HashChangeEvent('hashchange')) }

beforeEach(() => { localStorage.setItem('ht-tour-neighbour-seen', '1'); localStorage.setItem('ht-house-sound', 'off') })
afterEach(() => { document.body.innerHTML = '' })

describe('lantern', () => {
  it('stays dark when a door is chosen and offers to be lit', () => {
    load('#changes')
    expect($('lantern').dataset.state).toBe('dark')
    expect($<HTMLButtonElement>('light').hidden).toBe(false)
    expect($('lantern-answer').hidden).toBe(true)
    expect($<HTMLImageElement>('lantern-img').alt).toMatch(/unlit/)
  })

  it('lights on a click, swapping to the lit frame at once and quoting one verbatim line', () => {
    load('#changes')
    $('light').click()
    const landlord = residents().find((r) => r.slug === 'landlord')!
    expect($('lantern').dataset.state).toBe('lit')
    expect($('lantern').classList.contains('is-lit')).toBe(true)
    expect($<HTMLImageElement>('lantern-img').alt).toMatch(/lit iron lantern/)
    expect($<HTMLImageElement>('lantern-lit').getAttribute('src')).toBe('assets/house-tour/lit.webp')
    expect($<HTMLImageElement>('lantern-img').getAttribute('src')).toBe('assets/house-tour/dark.webp')
    expect($('lantern-answer').hidden).toBe(false)
    expect($('light').hidden).toBe(true)
    const quote = $('lantern-quote').textContent!
    expect(quote.startsWith('“') && quote.endsWith('”')).toBe(true)
    expect(landlord.clause).toContain(quote.slice(1, -1))
    expect($('lantern-quote').textContent).toBe(`“${landlord.evidence[0][1]}”`)
    expect($('lantern-q').textContent).toBe(landlord.question)
    expect($('lantern-cite').textContent).toContain(landlord.source)
    expect(document.activeElement).toBe($('lantern-q'))
  })

  it('shows a verbatim quote for every door', () => {
    for (const [hash, slug] of [['#changes', 'landlord'], ['#liability', 'lodger'], ['#claims', 'hush']] as const) {
      load(hash)
      $('light').click()
      const r = residents().find((x) => x.slug === slug)!
      expect(r.clause).toContain($('lantern-quote').textContent!.slice(1, -1))
    }
  })

  it('uses no timer or script animation for the swap, and CSS removes the fade under reduced motion', () => {
    const timers = vi.spyOn(window, 'setTimeout')
    load('#changes', true)
    timers.mockClear()
    $('light').click()
    expect($('lantern').dataset.state).toBe('lit') // synchronous
    // jsdom schedules its own selectionchange event on focus; the page itself schedules nothing.
    expect(timers.mock.calls.filter((c) => !String(c[0]).includes('selectionchange'))).toEqual([])
    expect(css).toMatch(/prefers-reduced-motion:reduce\)\{[^@]*transition:none!important/)
    expect(css).toMatch(/\.lantern \.lantern-lit\{[^}]*opacity:0;transition:opacity/)
    const scroll = (Element.prototype.scrollIntoView as unknown as ReturnType<typeof vi.fn>)
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }))
    timers.mockRestore()
  })

  it('scrolls smoothly when motion is allowed', () => {
    load('#changes', false)
    $('light').click()
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'smooth' }))
  })

  it('goes dark again when another door is chosen', () => {
    load('#changes')
    $('light').click()
    go('#liability')
    expect($('lantern').dataset.state).toBe('dark')
    expect($('lantern-answer').hidden).toBe(true)
    expect($('light').hidden).toBe(false)
  })
})

describe('what remains unclear', () => {
  it('shows one gap sentence from the same resident sample, as prose and is not framed as a failure', () => {
    load('#changes')
    $('light').click()
    expect($('unclear').hidden).toBe(true)
    expect($('unclear-btn').getAttribute('aria-expanded')).toBe('false')
    $('unclear-btn').click()
    expect($('unclear').hidden).toBe(false)
    expect($('unclear-btn').getAttribute('aria-expanded')).toBe('true')
    const landlord = residents().find((r) => r.slug === 'landlord')!
    // Editorial reading from the sample's own `exception` text: shown as prose, never as a quotation.
    const gap = $('unclear-quote').textContent!
    expect(gap).toBe('This clause does not specify any refund for amounts already paid.')
    expect(landlord.exception).toContain(gap)
    expect(landlord.clause).not.toContain(gap)
    expect($('unclear-quote').closest('blockquote')).toBeNull()
    expect(gap).not.toMatch(/[“”]/)
    expect(document.activeElement).toBe($('unclear-title'))
    const note = $('unclear').textContent!
    expect(note).toMatch(/editorial reading/)
    expect(note).toMatch(/not text quoted/)
    expect(note).toMatch(/not an error/)
    expect(note).toMatch(/nothing failed/)
    expect($('unclear').querySelector('[role="alert"], .alert, .error')).toBeNull()
    $('unclear-btn').click()
    expect($('unclear').hidden).toBe(true)
  })

  it('uses a gap sentence for every door', () => {
    for (const hash of ['#changes', '#liability', '#claims']) {
      load(hash)
      $('light').click()
      $('unclear-btn').click()
      expect($('unclear-quote').textContent).toMatch(/\b(?:not|No)\b/)
    }
  })
})

describe('regressions', () => {
  it('keeps the twelve resident quote controls and opens the exact highlighted clause', () => {
    load('#changes')
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.open-original')]
    expect(buttons).toHaveLength(12)
    for (const slug of ['landlord', 'sleeper', 'lodger', 'llorona', 'hush', 'neighbour']) {
      const r = residents().find((x) => x.slug === slug)!
      const quotes = [...document.querySelectorAll(`#reveal-${slug} blockquote`)].map((b) => b.textContent)
      expect(quotes).toEqual(r.evidence.map((e) => `“${e[1]}”`))
    }
    buttons[0].click()
    const mark = document.querySelector('#original-text mark') as HTMLElement
    expect(mark.textContent).toBe(residents()[0].evidence[0][1])
    expect($('original-text').textContent).toBe(residents()[0].clause)
  })

  it('keeps the direct Try your contract entry and avoids exit or escape framing', () => {
    const links = [...html.matchAll(/<a [^>]*href="reader\.html"[^>]*>([^<]*)/g)].map((m) => m[1])
    expect(links.length).toBeGreaterThan(0)
    expect(links.every((t) => /try your contract/i.test(t))).toBe(true)
    const visible = html.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ')
    expect(visible).not.toMatch(/\b(escape|exit|leave the house|break free|get out|way out)\b/i)
    expect(tourJs.replace(/early-exit/g, '').replace(/'Escape'/g, '')).not.toMatch(/\b(escape|exit|get out|way out)\b/i)
  })
})
