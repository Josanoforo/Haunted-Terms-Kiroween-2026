/**
 * provenance-label.ts — C-12 (Legal §3.1). A flag-gated provenance label.
 *
 * OFF (default): the current labels stay (prov.screen.* + the reconstructed/
 * replay sentences), unchanged.
 * ON: the §3.1 reader-facing wording, which states the analysis DATE and, for
 * REPLAY/RECONSTRUCTED, that nothing was sent to the model NOW. The technical
 * tokens LIVE/REPLAY/RECONSTRUCTED stay out of this user-facing prose (they
 * remain in evidence files and export meta only).
 *
 * Pure: takes the catalog + a resolver so it is testable without a DOM.
 */
import type { LocaleCatalog, LocaleKey } from './locale'
import { t, tStr } from './locale'

export type ProvenanceKind = 'live' | 'replay' | 'reconstructed' | 'synthetic'

/** The §3.1 label for a kind, with the analysis date substituted ({{s}}).
 *  SYNTHETIC has no date. Used only when the legal-labels flag is ON. */
export function legal31ProvenanceLabel(
  catalog: LocaleCatalog,
  kind: ProvenanceKind,
  dateStr: string,
): string {
  const key = `prov.legal31.${kind}` as LocaleKey
  if (kind === 'synthetic') return t(catalog, key)
  return tStr(catalog, key, dateStr)
}

/** C-12: read the Legal §3.1 provenance-labels flag from the URL (off by
 *  default). `?legalprov=1`, `?legalprov`, or `#legalprov`. Guarded for
 *  non-browser envs. */
export function readLegalProvenanceFlag(): boolean {
  try {
    const loc = typeof window !== 'undefined' ? window.location : null
    if (!loc) return false
    const q = new URLSearchParams(loc.search || '')
    return q.get('legalprov') === '1' || q.has('legalprov') || /(^|[#&])legalprov(=1)?($|&)/.test(loc.hash || '')
  } catch {
    return false
  }
}

/** K14/K13-F1: the sentence that names the contract's language. Only when the loaded reading carries its
 *  language (doc.lang), it differs from the interface language, and the reading is recorded (replay or
 *  reconstructed). No data, no sentence. */
export function contractLanguageNote(
  catalog: LocaleCatalog, uiLang: 'es' | 'en', sourceLang: 'es' | 'en' | null | undefined, kind: string | null | undefined,
): string | null {
  if (!sourceLang || sourceLang === uiLang) return null
  if (kind !== 'replay' && kind !== 'reconstructed') return null
  return tStr(catalog, 'prov.sourceLang.note', t(catalog, sourceLang === 'es' ? 'prov.sourceLang.name.es' : 'prov.sourceLang.name.en'))
}
