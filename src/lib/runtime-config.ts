/**
 * runtime-config.ts — optional page configuration written by the release gateway into the served HTML.
 *
 * The gateway inserts ONE inert data element into <head>:
 *   <script type="application/json" id="ht-runtime-config">{"schema":"ht-runtime/1",...}</script>
 * It is JSON data, never executed. The ordinary build (`npm run dev`, `npm run build`, the local zip) has
 * no such element, so readRuntimeConfig() returns null and every default stays as before:
 * English, Entry screen first, review endpoint from the VITE_HT_ANALYSIS_ENDPOINT build setting.
 *
 * Fields (all required, anything else makes the whole element ignored):
 *   review: 'same-origin' → the durable review API is the page's own origin (/review-jobs).
 *           'off'         → no remote review at all, even if the build carried an endpoint.
 *           'private'     → private dossier mode: the page's own origin stores and returns dossiers only
 *                            (POST create, GET state/source/original). Paid AI review is unavailable; the
 *                            page offers "Save private dossier" and never starts a run.
 *   lang:   'en' | 'es'   → accepted for compatibility with older pages; the interface is always English.
 *   entry:  'dossier'     → open directly on the dossier input (local read + optional review).
 *
 * Nothing here reads storage, the URL or contract text. Only the first matching element in <head> counts,
 * so imported text (always rendered as text nodes in <body>) can never supply a configuration.
 */

import type { Lang } from './locale'

export const RUNTIME_CONFIG_ELEMENT_ID = 'ht-runtime-config'
export const RUNTIME_CONFIG_SCHEMA = 'ht-runtime/1'

export interface RuntimeConfig {
  readonly review: 'same-origin' | 'off' | 'private'
  readonly lang: Lang
  readonly entry: 'dossier'
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Strict structural check. Unknown keys or values make the configuration invalid (null). */
export function parseRuntimeConfig(raw: unknown): RuntimeConfig | null {
  if (!isObj(raw)) return null
  const keys = Object.keys(raw).sort().join(',')
  if (keys !== 'entry,lang,review,schema') return null
  if (raw.schema !== RUNTIME_CONFIG_SCHEMA) return null
  const review = raw.review
  const lang = raw.lang
  if (review !== 'same-origin' && review !== 'off' && review !== 'private') return null
  if (lang !== 'en' && lang !== 'es') return null
  if (raw.entry !== 'dossier') return null
  // English is the only interface language: an older configuration naming 'es' stays valid (so review and
  // private modes keep working) but no longer selects a language.
  return { review, lang: 'en', entry: 'dossier' }
}

/** The gateway-written configuration of this page, or null when absent or invalid (ordinary app). */
export function readRuntimeConfig(): RuntimeConfig | null {
  try {
    if (typeof document === 'undefined' || !document.head) return null
    const el = document.head.querySelector(`script#${RUNTIME_CONFIG_ELEMENT_ID}[type="application/json"]`)
    if (!el) return null
    return parseRuntimeConfig(JSON.parse(el.textContent ?? ''))
  } catch {
    return null
  }
}

/**
 * Review endpoint chosen by the page configuration.
 *   undefined → no page configuration: the caller uses its build setting (unchanged default behaviour).
 *   null      → remote review explicitly off for this page.
 *   string    → this page's own http(s) origin.
 */
export function runtimeReviewEndpoint(): string | null | undefined {
  const config = readRuntimeConfig()
  if (config === null) return undefined
  if (config.review === 'off') return null
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : ''
    return /^https?:\/\//i.test(origin) ? origin : null
  } catch {
    return null
  }
}

/** True only on a page the gateway configured for private dossier mode. */
export function isPrivateDossierPage(): boolean {
  return readRuntimeConfig()?.review === 'private'
}

/**
 * Fresh private-save readiness. A private page asks /readyz (field `privateDossier`); a same-origin gateway
 * page asks /readyz/private-save (storage only). Any other page ('off', no configuration) answers 'unavailable'
 * without a request: saving is never offered there. Never cached; any failure is 'unknown'.
 */
export async function checkPrivateDossierReadiness(): Promise<'available' | 'unavailable' | 'unknown'> {
  const config = readRuntimeConfig()
  if (config === null || config.review === 'off') return 'unavailable'
  const base = runtimeReviewEndpoint()
  if (typeof base !== 'string') return 'unavailable'
  // Private-only page: /readyz field `privateDossier`. Connected (same-origin) page: the separate storage
  // readiness route, which does not depend on paid review, the ledger or the provider. /readyz is not changed.
  const connected = config.review === 'same-origin'
  try {
    const response = await fetch(base + (connected ? '/readyz/private-save' : '/readyz'), { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!response.ok) return 'unknown'
    const body = (await response.json()) as { privateDossier?: unknown; privateSave?: unknown } | null
    const state = connected ? body?.privateSave : body?.privateDossier
    return state === 'available' || state === 'unavailable' ? state : 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Fresh paid-review readiness of a gateway page (GET /readyz). Only pages configured with
 * review 'same-origin' are asked; every other page answers 'available' without any request, so the
 * ordinary app and its tests are unchanged. Never cached: each call asks again, so a positive seen
 * earlier (for example at mount) can never authorize a later upload. Any failure is 'unknown'.
 */
export async function checkReviewReadiness(): Promise<'available' | 'unavailable' | 'unknown'> {
  const base = runtimeReviewEndpoint()
  if (typeof base !== 'string') return 'available'
  try {
    const response = await fetch(base + '/readyz', { cache: 'no-store', signal: AbortSignal.timeout(5000) })
    if (!response.ok) return 'unknown'
    const state = ((await response.json()) as { paidReview?: unknown } | null)?.paidReview
    return state === 'available' || state === 'unavailable' ? state : 'unknown'
  } catch {
    return 'unknown'
  }
}
