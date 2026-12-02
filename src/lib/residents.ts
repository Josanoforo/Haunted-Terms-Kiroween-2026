/**
 * Resident selection adapter — isolated, pure (03-manifestation, MAN-START-01)
 *
 * Maps an ALREADY-PRODUCED LC03 evidence state (W/H/U/N) + category to an
 * approved fixed identity crop, or null. It is deliberately NOT wired into the
 * live classification pipeline, which stays 'pending' (02-classification,
 * CLS-6).
 *
 * Portrait eligibility — W only (LEGAL-STAGED-01, DECISIONES.md 2026-11-04):
 *   A portrait is shown ONLY for a supported potentially-abusive warning
 *   (evidence state 'W'). H (grounded conditional harm), U (insufficient
 *   basis), N (no supported concern) and any pending / legacy / unknown runtime
 *   state are TEXT-ONLY: the adapter returns null for all of them. There is NO
 *   implicit "candidate → W" upgrade; the W evidence state must be supplied by
 *   the already-reviewed classification contract (Lc03State, src/types.ts), and
 *   only the synthetic-demonstration path can legitimately produce it.
 *
 * LC02 — La Llorona, art pending (BRAND-V13-02, DECISIONES.md 2026-11-04):
 *   LC02 (liability exemption or limit) resident is La Llorona. The original
 *   art is still in production; the former Housekeeper A assets move to RESERVE
 *   and must NOT be shown as LC02. Their files are PRESERVED on disk and their
 *   mapping metadata is kept (name, reserve id, focal, alt), but LC02 is marked
 *   portrait-INELIGIBLE: selectResident returns null for LC02 even on 'W',
 *   until approved final La Llorona art exists. No unapproved/placeholder asset
 *   is ever rendered for LC02.
 *
 * Guarantees:
 * - MAN-2: fixed identity crop only; NO severity field is read or produced.
 * - W-only: only evidence state 'W' can yield a portrait; H/U/N/unknown → null.
 * - LC00 and any unsupported/invalid category → null (LC00 is text-only).
 * - LC02 → null (art pending) even on 'W'; Housekeeper A files preserved as reserve.
 * - Reserve residents and the ambassador are NEVER selectable.
 * - MAN-5: no personalization input exists; output depends only on (category, state).
 * - Deterministic: same (category, state) ⇒ same result.
 *
 * Mapping data is the frozen Option A set
 * (coordinacion/00-central/brand/v1.2/cast-kit/manifest.json). Identity rasters
 * were copied to public/assets/residents/<id>/ preserving source SHA-256
 * (see runs/00-central/kiro-build-009-2026-11-04/asset-copy-log.json).
 */

import type {
  Lc03State,
  ResidentIdentity,
  ResidentImageSource,
  TaxonomyCode,
} from '../types'
import { assetUrl } from './asset-url'

/** Supported mapped categories (LC00 is text-only, never mapped). */
export type SupportedCategory = Exclude<TaxonomyCode, 'LC00'>

/**
 * The single evidence state that makes a portrait eligible (LEGAL-STAGED-01).
 * Kept as a named constant so the W-only gate is explicit and testable.
 */
export const PORTRAIT_ELIGIBLE_STATE: Lc03State = 'W'

/** Base public directory for copied identity assets (under the build's base path). */
const ASSET_BASE = assetUrl('assets/residents')

/** Ids that must NEVER be returned by the adapter (reserve + ambassador). */
export const NON_PRODUCT_IDS: readonly string[] = [
  '02-housekeeper-A-codex', // reserve — former LC02; LC02 is now La Llorona (art pending)
  '04-gleaners-B-codex', // reserve
  '08-knitter-A', // reserve
  '09-stairsitter-B', // reserve
  '10-reader-B', // ambassador (Devpost/README/about only)
]

const SIZES = [64, 128, 256] as const

function identitySources(id: string): readonly ResidentImageSource[] {
  return SIZES.map((size) => ({
    size,
    webp: `${ASSET_BASE}/${id}/${id}_L1_sq_${size}x${size}.webp`,
    png: `${ASSET_BASE}/${id}/${id}_L1_sq_${size}x${size}.png`,
  }))
}

/**
 * One category's resident metadata. `portraitEligible` is false when no
 * approved final art exists yet (LC02 / La Llorona). The metadata (name,
 * category) is still carried so the panel can render an honest text-only line.
 * `id`/`alt`/`focal`/`sources` describe the (possibly reserve) asset and are
 * preserved, but they are NEVER rendered while `portraitEligible` is false.
 */
interface ResidentEntry extends ResidentIdentity {
  readonly portraitEligible: boolean
}

/**
 * Frozen Option A mapping (category → resident). Alt text and focal points are
 * copied verbatim from the manifest `identity` role entries. No severity.
 *
 * LC02 keeps the reserve Housekeeper A asset metadata for provenance, but is
 * flagged portraitEligible: false (La Llorona art pending) so it never renders.
 */
const MAPPING: Readonly<Record<SupportedCategory, ResidentEntry>> = {
  LC01: {
    id: '01-landlord-B-codex',
    name: 'The Landlord',
    category: 'LC01',
    alt: 'Detail of The Landlord B: ring and keys.',
    focal: [0.48, 0.256],
    sources: identitySources('01-landlord-B-codex'),
    portraitEligible: true,
  },
  LC02: {
    // La Llorona — same proper name in Spanish and English (BRAND-V13-02).
    // Original art pending; the Housekeeper A files below are RESERVE only and
    // are preserved but never rendered while portraitEligible is false.
    id: '02-housekeeper-A-codex',
    name: 'La Llorona',
    category: 'LC02',
    alt: 'Detail of La Llorona (art pending).',
    focal: [0.39, 0.62],
    sources: identitySources('02-housekeeper-A-codex'),
    portraitEligible: false,
  },
  LC03: {
    id: '03-lodger-B-codex',
    name: 'The Lodger',
    category: 'LC03',
    alt: 'Detail of The Lodger B: amber eyes in the crack.',
    focal: [0.5, 0.58],
    sources: identitySources('03-lodger-B-codex'),
    portraitEligible: true,
  },
  LC04: {
    id: '05-sleeper-A-codex',
    name: 'The Sleeper',
    category: 'LC04',
    alt: 'Detail of The Sleeper A: closed lid.',
    focal: [0.5, 0.5],
    sources: identitySources('05-sleeper-A-codex'),
    portraitEligible: true,
  },
  LC05: {
    id: '07-hush-B',
    name: 'Hush',
    category: 'LC05',
    alt: 'Detail of Hush B: eye.',
    focal: [0.34, 0.17],
    sources: identitySources('07-hush-B'),
    portraitEligible: true,
  },
  LC06: {
    id: '06-neighbour-B',
    name: 'The Neighbour',
    category: 'LC06',
    alt: 'Detail of The Neighbour B: eye.',
    focal: [0.45, 0.36],
    sources: identitySources('06-neighbour-B'),
    portraitEligible: true,
  },
}

const SUPPORTED: readonly SupportedCategory[] = ['LC01', 'LC02', 'LC03', 'LC04', 'LC05', 'LC06']

/** Every valid Lc03 evidence state value (for input validation). */
const LC03_STATES: readonly Lc03State[] = ['W', 'H', 'U', 'N']

function isSupportedCategory(value: unknown): value is SupportedCategory {
  return typeof value === 'string' && (SUPPORTED as readonly string[]).includes(value)
}

function isLc03State(value: unknown): value is Lc03State {
  return typeof value === 'string' && (LC03_STATES as readonly string[]).includes(value)
}

/**
 * True iff the category has approved final art and may ever show a portrait.
 * LC02 (La Llorona) is false until its original art is approved; its reserve
 * Housekeeper A files are preserved but never rendered.
 */
export function isPortraitEligibleCategory(
  category: TaxonomyCode | string | null | undefined,
): category is SupportedCategory {
  return isSupportedCategory(category) && MAPPING[category].portraitEligible === true
}

/** The categories that currently have approved, renderable portrait art. */
export function getPortraitEligibleCategories(): readonly SupportedCategory[] {
  return SUPPORTED.filter((c) => MAPPING[c].portraitEligible)
}

// ─── Manifest-derived path validation ───────────────────────────────────────
//
// Build009 task3: the ManifestationPanel must NOT guess image paths. Every
// path it renders is validated against this allow-list. Build013 task3: the
// allow-list now contains ONLY the paths of portrait-ELIGIBLE categories, so
// the reserve Housekeeper A (LC02) paths are rejected even though the files
// still exist on disk. A path not present here is rejected, so a typo, an
// unapproved id, or a reserve asset can never reach an <img>.

/** Frozen set of every valid, portrait-eligible copied identity-asset public path. */
const VALID_ASSET_PATHS: ReadonlySet<string> = (() => {
  const paths = new Set<string>()
  for (const entry of Object.values(MAPPING)) {
    if (!entry.portraitEligible) continue // reserve/pending art is never renderable
    for (const size of SIZES) {
      paths.add(`${ASSET_BASE}/${entry.id}/${entry.id}_L1_sq_${size}x${size}.webp`)
      paths.add(`${ASSET_BASE}/${entry.id}/${entry.id}_L1_sq_${size}x${size}.png`)
    }
  }
  return paths
})()

/**
 * True iff `path` is one of the known portrait-eligible copied identity-asset
 * public paths. Use this to validate any src before rendering it; never trust a
 * derived or concatenated path directly. Reserve/pending-art paths (LC02) are
 * rejected.
 */
export function isValidAssetPath(path: string): boolean {
  return VALID_ASSET_PATHS.has(path)
}

/** The sorted list of every valid, portrait-eligible identity-asset public path. */
export function getValidAssetPaths(): readonly string[] {
  return Object.freeze([...VALID_ASSET_PATHS].sort())
}

// ─── Immutable copies ───────────────────────────────────────────────────────
//
// The exported MAPPING objects are shared module singletons. TypeScript marks
// them `readonly`, but that is compile-time only: a caller using `any`, JS, or
// a cast could mutate the shared alt text / focal point / source list and
// corrupt every later read. We therefore hand out deep-frozen deep copies so a
// caller can never mutate adapter-owned state. (Regression test in
// residents.test.ts.)

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
    Object.freeze(value)
  }
  return value
}

function cloneIdentity(r: ResidentEntry): ResidentIdentity {
  const copy: ResidentIdentity = {
    id: r.id,
    name: r.name,
    category: r.category,
    alt: r.alt,
    focal: [r.focal[0], r.focal[1]] as [number, number],
    sources: r.sources.map((s) => ({ size: s.size, webp: s.webp, png: s.png })),
  }
  return deepFreeze(copy)
}

/**
 * Select the approved identity crop for an already-reviewed LC03 evidence
 * result.
 *
 * Returns a ResidentIdentity ONLY when ALL of:
 *   - state === 'W' (the only portrait-eligible evidence state), AND
 *   - category is one of the supported mapped categories LC01..LC06, AND
 *   - the category is portrait-eligible (approved final art exists).
 *
 * Returns null for:
 *   - every non-W evidence state (H / U / N) and any unknown/invalid state,
 *   - LC00, and any unsupported or invalid category,
 *   - LC02 (La Llorona art pending) even on 'W'.
 *
 * Never returns reserve/ambassador assets. There is NO implicit upgrade of any
 * other state to 'W'.
 */
export function selectResident(
  category: TaxonomyCode | string | null | undefined,
  state: Lc03State | string | null | undefined,
): ResidentIdentity | null {
  if (!isLc03State(state)) return null
  if (state !== PORTRAIT_ELIGIBLE_STATE) return null
  if (!isSupportedCategory(category)) return null
  if (!MAPPING[category].portraitEligible) return null
  return cloneIdentity(MAPPING[category])
}

/**
 * The frozen Option A mapping, exposed as immutable deep copies for tests and
 * UI wiring. Includes every supported category (LC02 included, so the panel can
 * read its name for a text-only line), but LC02 carries reserve/pending art and
 * is never renderable (see isPortraitEligibleCategory / selectResident).
 */
export function getResidentMapping(): Readonly<Record<SupportedCategory, ResidentIdentity>> {
  const out = {} as Record<SupportedCategory, ResidentIdentity>
  for (const cat of SUPPORTED) {
    out[cat] = cloneIdentity(MAPPING[cat])
  }
  return deepFreeze(out)
}
