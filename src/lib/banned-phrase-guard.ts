/**
 * banned-phrase-guard.ts — N+3 O2.7 (DF-10). Runtime check of user-visible model
 * fields against a banned-phrase list. The guard NEVER rewrites or hides model
 * text; it records each hit (field, finding id, phrase, hedged flag) so an
 * affected card can show one fixed ES/EN line saying the wording comes from the
 * model and is not a legal conclusion.
 *
 * A hit is HEDGED when the phrase is negated ("no es inválida" / "is not
 * invalid") or clearly quotes/paraphrases the contract rather than asserting a
 * legal conclusion. Hedged and unhedged hits are recorded separately.
 */

/** Banned phrases on model-observation / reading surfaces. */
export const BANNED_ES: readonly string[] = [
  'advertencia', 'peligro', 'ilegal', 'nula', 'inválida', 'te protege',
  'no puedes reclamar nada', 'no te debe nada', 'no podrías reclamar nada',
  'en absoluto', 'en muchos lugares',
]
export const BANNED_EN: readonly string[] = [
  'warning', 'danger', 'illegal', 'void', 'invalid', 'protects you',
  'you cannot claim anything',
]
/** A statute/authority citation pattern (e.g. "Article 5", "Artículo 1234", "§ 5",
 *  "LFPC", "Ley Federal"). Reported as a banned "authority citation" hit. */
const AUTHORITY_RE = /\b(art[íi]culo|article|art\.|§|ley\s+federal|c[óo]digo\s+civil|statute|U\.S\.C\.|LFPC)\b/i

export interface BannedHit {
  readonly findingId: string | null
  readonly field: string
  readonly locale: 'es' | 'en'
  readonly phrase: string
  readonly hedged: boolean
  /** C-8: cross-language concept key, so ES "ilegal" and EN "illegal" (etc.)
   *  reconcile to one hedged verdict per finding across both locales. */
  readonly concept: string
}

/** C-8: map each ES/EN banned phrase (and the authority citation) to a shared
 *  cross-language concept key. Phrases not listed map to themselves. */
const CONCEPT_OF: Readonly<Record<string, string>> = {
  'advertencia': 'warning', 'warning': 'warning',
  'peligro': 'danger', 'danger': 'danger',
  'ilegal': 'illegal', 'illegal': 'illegal',
  'nula': 'void', 'inválida': 'void', 'void': 'void', 'invalid': 'void',
  'te protege': 'protects-you', 'protects you': 'protects-you',
  'no puedes reclamar nada': 'cannot-claim', 'no podrías reclamar nada': 'cannot-claim',
  'you cannot claim anything': 'cannot-claim',
  'no te debe nada': 'owes-nothing',
  'en absoluto': 'in-absolute', 'en muchos lugares': 'in-many-places',
  'authority-citation': 'authority-citation',
}
function conceptOf(phrase: string): string {
  return CONCEPT_OF[phrase.toLowerCase()] ?? phrase.toLowerCase()
}

// Negation markers immediately before the phrase → hedged.
const NEG_ES = /(no|ni|nunca|tampoco|sin|jamás)\s+(?:\w+\s+){0,3}$/i
const NEG_EN = /(not|no|never|without|neither|isn['’]?t|aren['’]?t|doesn['’]?t)\s+(?:\w+\s+){0,3}$/i
// Quoting/paraphrasing-the-contract markers → hedged. These are genuine
// attribution/quotation cues, NOT the mere word "clause/cláusula" (which appears
// in almost every finding and must not blanket-hedge real assertions).
const QUOTE_MARK = /(seg[úu]n el (contrato|texto)|the (contract|text) (says|states|provides)|"|“|”|«|»|donde (eso|ello) ser[íi]a|where that would be|lo que (la cl[áa]usula )?dice)/i

function phraseHits(text: string, phrase: string, locale: 'es' | 'en', findingId: string | null, field: string): BannedHit[] {
  const hits: BannedHit[] = []
  if (!text) return hits
  const low = text.toLowerCase()
  const p = phrase.toLowerCase()
  let from = 0
  // Word-ish boundary: the phrase is bounded by a non-letter (or string edge).
  while (true) {
    const idx = low.indexOf(p, from)
    if (idx < 0) break
    const before = low[idx - 1]
    const after = low[idx + p.length]
    const boundaryBefore = idx === 0 || !/\p{L}/u.test(before)
    const boundaryAfter = (idx + p.length) >= low.length || !/\p{L}/u.test(after)
    if (boundaryBefore && boundaryAfter) {
      const pre = text.slice(Math.max(0, idx - 40), idx)
      const neg = (locale === 'es' ? NEG_ES : NEG_EN).test(pre)
      const quoted = QUOTE_MARK.test(text)
      hits.push({ findingId, field, locale, phrase, hedged: neg || quoted, concept: conceptOf(phrase) })
    }
    from = idx + p.length
  }
  return hits
}

/** Scan one text field (one locale) for every banned phrase + authority citation. */
export function scanField(text: string | undefined, locale: 'es' | 'en', findingId: string | null, field: string): BannedHit[] {
  if (!text) return []
  const list = locale === 'es' ? BANNED_ES : BANNED_EN
  const hits: BannedHit[] = []
  for (const phrase of list) hits.push(...phraseHits(text, phrase, locale, findingId, field))
  if (AUTHORITY_RE.test(text)) {
    const quoted = QUOTE_MARK.test(text)
    hits.push({ findingId, field, locale, phrase: 'authority-citation', hedged: quoted, concept: 'authority-citation' })
  }
  return hits
}

type Bilingual = { es?: string; en?: string } | undefined
interface FindingLike {
  readonly id?: string
  readonly disadvantage?: Bilingual
  readonly plainLanguage?: Bilingual
  readonly illustrativeExample?: Bilingual
  readonly conditions?: Bilingual
  readonly uncertainty?: Bilingual
  readonly legalQualification?: Bilingual
  readonly benefitsOrAlternatives?: Bilingual
  readonly acceptingParty?: Bilingual
}
const USER_FIELDS: readonly (keyof FindingLike)[] = [
  'disadvantage', 'plainLanguage', 'illustrativeExample', 'conditions',
  'uncertainty', 'legalQualification', 'benefitsOrAlternatives', 'acceptingParty',
]

/** Scan every user-visible model field of a finding (both locales). C-8: after
 *  scanning, reconcile the hedged flag across LANGUAGES per concept within this
 *  finding — if the same concept is genuinely hedged (negated or quoted) in
 *  EITHER locale, it is hedged in both; otherwise unhedged in both. This stops a
 *  translation accident from classifying ES "ilegal" and EN "illegal"
 *  differently for the same finding. */
export function scanFinding(f: FindingLike): BannedHit[] {
  const hits: BannedHit[] = []
  const id = typeof f.id === 'string' ? f.id : null
  for (const field of USER_FIELDS) {
    const v = f[field] as Bilingual
    if (v && typeof v === 'object') {
      hits.push(...scanField(v.es, 'es', id, field as string))
      hits.push(...scanField(v.en, 'en', id, field as string))
    }
  }
  return reconcileHedgedByConcept(hits)
}

/** C-8: within one finding, a concept hedged in any locale is hedged in all. */
function reconcileHedgedByConcept(hits: BannedHit[]): BannedHit[] {
  const hedgedConcepts = new Set<string>()
  for (const h of hits) if (h.hedged) hedgedConcepts.add(h.concept)
  if (hedgedConcepts.size === 0) return hits
  return hits.map((h) => (h.hedged || !hedgedConcepts.has(h.concept) ? h : { ...h, hedged: true }))
}

export interface BannedScanResult {
  readonly hits: readonly BannedHit[]
  readonly unhedged: number
  readonly hedged: number
  /** Finding ids with at least one hit (for the per-card notice). */
  readonly affectedFindingIds: readonly string[]
}

/** Scan a whole analysis (array of findings + optional synthesis fields). */
export function scanAnalysis(findings: readonly FindingLike[], synthesis?: Record<string, Bilingual>): BannedScanResult {
  const hits: BannedHit[] = []
  for (const f of findings) hits.push(...scanFinding(f))
  if (synthesis) {
    for (const [field, v] of Object.entries(synthesis)) {
      if (v && typeof v === 'object') {
        hits.push(...scanField(v.es, 'es', null, 'synthesis.' + field))
        hits.push(...scanField(v.en, 'en', null, 'synthesis.' + field))
      }
    }
  }
  const affected = Array.from(new Set(hits.map((h) => h.findingId).filter((x): x is string => !!x)))
  return {
    hits,
    unhedged: hits.filter((h) => !h.hedged).length,
    hedged: hits.filter((h) => h.hedged).length,
    affectedFindingIds: affected,
  }
}
