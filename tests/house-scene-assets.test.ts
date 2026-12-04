/** The house scene stills are the existing house-tour stills, copied unchanged into the reader's public assets. */
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('house scene stills', () => {
  it('are byte-identical to the house-tour stills', () => {
    for (const n of ['threshold', 'hall', 'dark', 'lit']) {
      const a = resolve(process.cwd(), `public/assets/house/${n}.webp`)
      expect(existsSync(a)).toBe(true)
      expect(readFileSync(a).equals(readFileSync(resolve(process.cwd(), `landing/assets/house-tour/${n}.webp`)))).toBe(true)
    }
  })
})
