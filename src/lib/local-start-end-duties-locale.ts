/**
 * local-start-end-duties-locale.ts — bilingual (es/en) labels of the start/end duties card.
 * Only interface wording lives here; quoted contract text is never passed through this catalog.
 * Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'

const M = {
  'sd.heading': { es: 'Un documento al iniciar y otro al terminar', en: 'One document at the start and another at the end' },
  'sd.intro': {
    es: 'Estos dos pasajes de la misma fuente piden, con sus propias palabras, dos documentos distintos para el mismo evento: uno cuando empieza y otro cuando termina.',
    en: 'These two passages from the same source ask, in their own words, for two different documents for the same event: one when it starts and one when it ends.',
  },
  'sd.startTitle': { es: 'Pasaje 1: al iniciar', en: 'Passage 1: at the start' },
  'sd.endTitle': { es: 'Pasaje 2: al terminar', en: 'Passage 2: at the end' },
  'sd.startTrigger': { es: 'Frase que marca el inicio', en: 'Phrase that marks the start' },
  'sd.endTrigger': { es: 'Frase que marca el final', en: 'Phrase that marks the end' },
  'sd.result': {
    es: 'Con estos momentos escritos, se pueden enviar ambos documentos: uno cuando empieza y otro cuando termina, porque son momentos distintos.',
    en: 'Under these stated timings, one can send both documents: one when it starts and one when it ends, because they are different moments.',
  },
  'sd.caveat': {
    es: 'Esta comparación no decide si estas obligaciones son compatibles en general, no dispensa ninguna de las dos y no impone ningún cobro. Si un pasaje menciona una copia gratuita, aparece tal como está escrito en el texto. Lee los pasajes completos antes de sacar conclusiones; no es asesoría legal.',
    en: 'This comparison does not decide whether these obligations are compatible in general, does not waive either of them and does not impose a fee. If a passage mentions a free copy, it appears exactly as written in the text. Read the full passages before drawing conclusions; it is not legal advice.',
  },
  'sd.limited': {
    es: 'Se alcanzó un límite de análisis; pueden faltar coincidencias.',
    en: 'An analysis limit was reached; some matches may be missing.',
  },
} as const

export type StartEndDutiesKey = keyof typeof M

export function sd(lang: Lang, key: StartEndDutiesKey): string {
  return M[key][lang]
}
