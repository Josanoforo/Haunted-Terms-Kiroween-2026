/**
 * Wave 3 reader styles: the amber spotlight is warm amber, static under reduced motion and readable in
 * forced-colors mode. (The behavioural tests are in src/test/wave3-reader.test.tsx.)
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const css = readFileSync(resolve(process.cwd(), 'src/styles/main.css'), 'utf8')

describe('amber spotlight styling', () => {
  it('is warm amber', () => {
    expect(css).toMatch(/\.local-read__spotlight\s*\{[^}]*background:\s*#FFC857/i)
  })
  it('does not animate under reduced motion', () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\)\s*\{\s*\.local-read__spotlight\s*\{\s*animation:\s*none/)
  })
  it('uses system colors in forced-colors mode', () => {
    expect(css).toMatch(/forced-colors: active\)\s*\{\s*\.local-read__spotlight\s*\{[^}]*Highlight/)
  })
})
