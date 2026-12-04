/**
 * The assisted-review stylesheet is scoped to .review-screen, is static under reduced motion, and ReviewJobScreen
 * (not main.css) imports it. Behaviour is tested in src/test/review-atmosphere.test.tsx.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

describe('scoped stylesheet', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/review-atmosphere.css'), 'utf8')
  it('scopes every rule under .review-screen and respects reduced motion', () => {
    const selectors = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('{')
      .slice(0, -1)
      .map((s) => s.split('}').pop()!.trim())
      .filter((s) => s !== '' && !s.startsWith('@') && !/^(\d+%|from|to)(,|$)/.test(s))
    for (const sel of selectors) for (const part of sel.split(',')) expect(part.trim().startsWith('.review-screen')).toBe(true)
    expect(css).toContain('prefers-reduced-motion: reduce')
  })
  it('does not touch main.css or the local-read files', () => {
    const screenSrc = readFileSync(resolve(process.cwd(), 'src/components/ReviewJobScreen.tsx'), 'utf8')
    expect(screenSrc).toContain("import '../styles/review-atmosphere.css'")
    expect(css).not.toMatch(/local-read|house-scene|\.hs-/)
  })
})
