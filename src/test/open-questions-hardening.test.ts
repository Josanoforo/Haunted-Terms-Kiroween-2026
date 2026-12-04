/**
 * Hardening of the automatic "no explicit answer" check (open-questions.ts).
 * Adjacent answers, plain number words and ISO codes, included schedules, incomplete coverage, scale.
 * Synthetic fixtures only; no network.
 */
import { describe, expect, it } from 'vitest'
import { buildLocalRead } from '../lib/local-read'
import { findOpenQuestions } from '../lib/open-questions'

function scan(...docs: { title: string; text: string }[]) {
  const read = buildLocalRead(docs.map((d, i) => ({ id: `d${i}`, title: d.title, version: '1', fingerprint: `f${i}`, text: d.text }) as never))
  return { read, scan: findOpenQuestions(read) }
}
const one = (text: string, title = 'Lease') => scan({ title, text }).scan

describe('positive control', () => {
  it('still raises the question, with source title and exact offsets', () => {
    const text = 'The renter must keep the unit clean.\n\nThe provider charges a restoration fee.'
    const { read, scan: s } = scan({ title: 'Lease', text })
    expect(s.suppressed).toBeNull()
    expect(s.limited).toBe(false)
    expect(s.questions).toHaveLength(1)
    const q = s.questions[0]
    expect(q.term).toBe('restoration fee')
    const t = q.literals[0]
    expect(t.role).toBe('trigger')
    expect(t.passage.docTitle).toBe('Lease')
    expect(t.text).toBe('The provider charges a restoration fee.')
    expect(text.slice(t.start, t.end)).toBe(t.text)
    expect(s.examined.map((e) => e.title)).toEqual(['Lease'])
    expect(read.passages).toHaveLength(2)
  })
})

describe('an answer next to the fee, with no repeated fee noun', () => {
  it.each([
    ['plain number words', 'A restoration fee is charged. It is thirteen dollars.'],
    ['label and ISO prefix', 'A restoration fee is charged.\nAmount: CHF 18.'],
    ['labelled sentence and ISO code', 'A restoration fee is charged. The amount is CAD 14.'],
    ['ISO suffix', 'A restoration fee is charged. It comes to 14 CAD.'],
    ['number word with ISO code', 'A restoration fee is charged. It is fourteen CHF.'],
    ['amount in the next paragraph', 'A restoration fee is charged.\n\nThe amount is CAD 14.'],
    ['amount before the fee', 'The amount is CAD 14. A restoration fee is charged.'],
    ['other currency symbol', 'A restoration fee is charged. It is ¥1500.'],
  ])('%s', (_name, text) => {
    expect(one(text).questions).toHaveLength(0)
  })

  it('an answer for a different fee does not hide this one', () => {
    const s = one('A restoration fee is charged.\n\nThe reconnection fee is CHF 30.')
    expect(s.questions.map((q) => q.term)).toEqual(['restoration fee'])
  })
})

describe('included sources that may answer', () => {
  it('a schedule document by title', () => {
    expect(scan({ title: 'Lease', text: 'A restoration fee is charged.' }, { title: 'Fee schedule', text: 'Other terms apply.' }).scan.questions).toHaveLength(0)
  })
  it('a schedule document that lists the amount without repeating the fee noun', () => {
    const s = scan({ title: 'Lease', text: 'A restoration fee is charged.' }, { title: 'Terms update', text: 'Restoration of a damaged unit: CHF 120.' }).scan
    expect(s.questions).toHaveLength(0)
  })
  it('a second source that names the same fee with an amount', () => {
    const s = scan({ title: 'Lease', text: 'A restoration fee is charged.' }, { title: 'Terms update', text: 'The restoration fee is thirteen dollars.' }).scan
    expect(s.questions).toHaveLength(0)
    expect(s.suppressed).toBeNull()
  })
  it('a schedule mention reports why automatic questions were withheld', () => {
    const s = one('A restoration fee is charged. See the fee schedule.')
    expect(s.questions).toHaveLength(0)
    expect(s.suppressed).toBe('schedule')
  })
  it('an unrelated included source does not hide the question', () => {
    const s = scan({ title: 'Lease', text: 'The provider charges a restoration fee.' }, { title: 'House rules', text: 'Quiet hours start at night.' }).scan
    expect(s.questions).toHaveLength(1)
    expect(s.questions[0].literals[0].passage.docTitle).toBe('Lease')
  })
})

describe('incomplete coverage withholds the absence claim', () => {
  const longTail = `${'The tenant acknowledges the following terms and conditions, '.repeat(40)}including a restoration fee of CHF 18.`

  it('a long sentence that may hold an amount is not silently dropped', () => {
    expect(longTail.length).toBeGreaterThan(1500)
    const s = one(`The provider charges a restoration fee.\n\n${longTail}`)
    expect(s.questions).toHaveLength(0)
    expect(s.suppressed).toBe('coverage')
    expect(s.limited).toBe(true)
    expect(s.skippedSentences).toBe(1)
  })

  it('a long sentence next to the fee withholds it even when it names no amount', () => {
    const filler = `${'The tenant acknowledges the following terms and conditions, '.repeat(30)}and nothing else.`
    const s = one(`The provider charges a restoration fee.\n${filler}`)
    expect(filler.length).toBeGreaterThan(1500)
    expect(s.skippedSentences).toBe(1)
    expect(s.questions).toHaveLength(0)
  })

  it('a long sentence with nothing relevant is counted but does not block a far-away question', () => {
    const filler = `${'The tenant acknowledges the following terms and conditions, '.repeat(30)}and nothing else.`
    const s = one(`${filler}\n\nPlain paragraph.\n\nThe provider charges a restoration fee.`)
    expect(s.skippedSentences).toBe(1)
    expect(s.suppressed).toBeNull()
    expect(s.questions).toHaveLength(1)
  })

  it('two files: an unreadable one is reported and nothing is claimed about the readable one', () => {
    const s = scan({ title: 'Lease', text: 'The provider charges a restoration fee.' }, { title: 'Scan.pdf', text: '' }).scan
    expect(s.unreadable.map((u) => u.title)).toEqual(['Scan.pdf'])
    expect(s.examined.map((e) => e.title)).toEqual(['Lease'])
    expect(s.questions).toHaveLength(0)
    expect(s.suppressed).toBe('coverage')
    expect(s.limited).toBe(true)
  })

  it('two readable files with the fee in the second keep its source title and offsets', () => {
    const text = 'Quiet hours apply.\n\nThe provider charges a restoration fee.'
    const s = scan({ title: 'House rules', text: 'Quiet hours start at night.' }, { title: 'Lease', text }).scan
    expect(s.questions).toHaveLength(1)
    const t = s.questions[0].literals[0]
    expect(t.passage.docTitle).toBe('Lease')
    expect(text.slice(t.start, t.end)).toBe('The provider charges a restoration fee.')
  })
})

describe('scale', () => {
  it('many fee mentions are scanned in bounded time and capped', () => {
    const paragraphs = Array.from({ length: 4000 }, (_, i) => `The provider charges a type${i} fee.`).join('\n\n')
    const t0 = Date.now()
    const { scan: s } = scan({ title: 'Big', text: paragraphs })
    const ms = Date.now() - t0
    expect(s.questions.length).toBeLessThanOrEqual(12)
    expect(s.limited).toBe(true)
    expect(ms).toBeLessThan(5000)
  })

  it('many answered fee mentions stay linear', () => {
    const answered = Array.from({ length: 6000 }, (_, i) => `The provider charges a type${i} fee. It is ${i + 1} dollars.`).join('\n\n')
    const t0 = Date.now()
    const { scan: s } = scan({ title: 'Big', text: answered })
    expect(s.questions).toHaveLength(0)
    expect(Date.now() - t0).toBeLessThan(5000)
  })
})
