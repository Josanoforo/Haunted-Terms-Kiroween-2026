/**
 * useLocale — interface language for Haunted Terms
 *
 * English is the only public interface language. There is no language
 * selector, no browser-language detection and no stored preference:
 *   - A value left in localStorage under 'haunted-terms:locale' by an older
 *     version (for example 'es') is neither read nor rewritten, so it can
 *     never change the interface, and inaccessible storage cannot affect it.
 *   - A gateway page configuration naming another language is ignored.
 *
 * The archived Spanish catalog stays in lib/locale.ts for historical payloads
 * and bilingual input support; it is not reachable from this hook.
 *
 * Contract literals, hash values, and paragraph spans must never be passed
 * through this module. Those are ingested text and are never translated.
 */

import { type Lang, type LocaleCatalog, CATALOGS } from '../lib/locale'

/** The single interface language of every public entry. */
export const INTERFACE_LANG: Lang = 'en'

export interface UseLocaleResult {
  /** Current interface language code. Always 'en'. */
  lang: Lang
  /** Typed catalog for the interface language. */
  catalog: LocaleCatalog
}

/** useLocale — the English interface language and its catalog. Stateless: it reads no storage. */
export function useLocale(): UseLocaleResult {
  return { lang: INTERFACE_LANG, catalog: CATALOGS[INTERFACE_LANG] }
}
