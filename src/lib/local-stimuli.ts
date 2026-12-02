/**
 * local-stimuli.ts — load local-only stimulus fixtures without bundling them
 * into a shipped build (Outcome 1.2 / 2.6).
 *
 * The RECONSTRUCTED and REPLAY stimulus fixtures embed the full Dropbox contract
 * text. They live under `src/local-fixtures/` which is git-ignored and absent
 * from a clean clone. We discover them with Vite's `import.meta.glob`, which on
 * a clean clone (no files there) compiles to an EMPTY map — so the fixture text
 * never enters `dist/`, and the entry control is hidden with a localized note.
 *
 * On the test machine the files exist; the glob includes them and the app loads
 * the stimulus locally with no backend, key or network. Nothing here is a paste
 * of contract text — the text lives only in the ignored fixture files.
 */
import type { ReconstructedFixture } from './llm-reader'

// Eagerly import every JSON under the ignored local-fixtures dir. Empty on a
// clean clone. `import.meta.glob` MUST be referenced by its full name (Vite/
// vitest statically replace it at transform time), so it is called directly and
// the missing vite/client ImportMeta type is suppressed here.
// @ts-expect-error import.meta.glob is a Vite compile-time API (no vite/client types referenced)
const fixtures = import.meta.glob('../local-fixtures/*.json', { eager: true }) as Record<string, { default: unknown }>

function byName(suffix: string): unknown | null {
  for (const [path, mod] of Object.entries(fixtures)) {
    if (path.endsWith(suffix)) return (mod as { default: unknown }).default
  }
  return null
}

/** The RECONSTRUCTED Dropbox fixture, or null if not present on this machine. */
export function getReconstructedFixture(): ReconstructedFixture | null {
  return (byName('reconstructed-fixture.json') as ReconstructedFixture | null) ?? null
}

/** True when the RECONSTRUCTED stimulus is available locally. */
export function hasReconstructedStimulus(): boolean {
  return getReconstructedFixture() != null
}

/** A REPLAY fixture (same shape as RECONSTRUCTED), or null. Built by Outcome 3
 *  from a retained live raw result; absent until then. */
export function getReplayFixture(): ReconstructedFixture | null {
  return (byName('replay-fixture.json') as ReconstructedFixture | null) ?? null
}

/** True when the REPLAY stimulus is available locally. */
export function hasReplayStimulus(): boolean {
  return getReplayFixture() != null
}
