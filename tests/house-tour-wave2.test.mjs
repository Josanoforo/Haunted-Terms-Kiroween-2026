/**
 * Wave 2 tour: the six encounters draw from landing/residents.js, the published fictional clauses.
 * Every evidence phrase must be verbatim in its clause, and each resident needs a wide asset in the tour page.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'

const landing = resolve(dirname(fileURLToPath(import.meta.url)), '../landing')
const sandbox = { window: {}, document: { getElementById: () => null } }
runInNewContext(readFileSync(resolve(landing, 'residents.js'), 'utf8'), sandbox)
const residents = sandbox.window.HauntedResidents
const html = readFileSync(resolve(landing, 'house-tour.html'), 'utf8')

describe('house tour wave 2 sources', () => {
  it('publishes six residents', () => {
    expect(residents.map(r => r.slug).sort()).toEqual(['hush', 'landlord', 'llorona', 'lodger', 'neighbour', 'sleeper'])
  })
  for (const slug of ['landlord', 'sleeper', 'lodger', 'llorona', 'hush', 'neighbour']) {
    it(`${slug}: verbatim evidence, source title and wide asset`, () => {
      const r = residents.find(x => x.slug === slug)
      expect(r.source).toMatch(/^Fictional /)
      expect(r.question.length).toBeGreaterThan(0)
      expect(r.evidence.length).toBeGreaterThan(0)
      for (const [, phrase] of r.evidence) expect(r.clause.includes(phrase)).toBe(true)
      expect(existsSync(resolve(landing, `assets/house-tour/${slug}.webp`))).toBe(true)
      expect(html).toContain(`assets/house-tour/${slug}.webp`)
      expect(html).toContain(`data-encounter="${slug}"`)
    })
  }
})
