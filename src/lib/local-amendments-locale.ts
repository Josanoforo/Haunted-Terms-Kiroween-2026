/**
 * local-amendments-locale.ts — bilingual (es/en) labels of the local amendments card.
 *
 * Only interface wording lives here. Quoted contract text, titles, versions and date wording are
 * shown exactly as they appear in the sources and never pass through this catalog.
 * Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'

const M = {
  'am.heading': { es: 'Reemplazos expresos entre fuentes', en: 'Express replacements across sources' },
  'am.scope': {
    es: 'Método limitado, solo por palabras: busca una oración que diga con un verbo explícito que algo se reemplaza, sustituye o enmienda, y la liga con un pasaje de otra fuente solo cuando nombra la misma referencia (por ejemplo, un número de cláusula) y comparte palabras distintivas, o, si no nombra ninguna referencia, comparte varias palabras distintivas con una oración de otra fuente. Dos números iguales no bastan. Si la liga es débil o ambigua, no muestra nada. No dice qué texto prevalece, si algo está vigente para ti, si se cumple una condición ni qué derechos tienes. No es una lectura semántica completa ni asesoría legal.',
    en: 'Limited, wording-only method: it looks for a sentence that says, with an explicit verb, that something is replaced, superseded or amended, and links it to a passage in another source only when it names the same reference (for example a clause number) and shares distinctive words, or, when it names no reference, shares several distinctive words with a sentence of another source. Two equal numbers are not enough. If the link is weak or ambiguous it shows nothing. It does not say which text prevails, whether anything is in force for you, whether a condition is met or what rights you have. It is not a comprehensive semantic reading or legal advice.',
  },
  'am.none': {
    es: 'No se encontró ningún reemplazo expreso con suficiente seguridad. Que no aparezca aquí no significa que no exista: revisa los temas de abajo.',
    en: 'No express replacement was found with enough confidence. Not appearing here does not mean it does not exist: review the topics below.',
  },
  'am.limited': {
    es: 'Para mantener la lectura ágil se alcanzó un límite (pasajes, oraciones largas o coincidencias); pueden faltar reemplazos.',
    en: 'To keep the read fast a limit was reached (passages, long sentences or matches); some replacements may be missing.',
  },
  'am.item': { es: 'Reemplazo {n}', en: 'Replacement {n}' },
  'am.intro': {
    es: 'Una fuente contiene una oración que dice que algo se reemplaza o enmienda, y otra fuente contiene el pasaje que parece ser lo reemplazado.',
    en: 'One source has a sentence saying something is replaced or amended, and another source has the passage that appears to be the replaced term.',
  },
  'am.terms': { es: 'Palabras de la fuente que anclan la coincidencia', en: 'Source words anchoring the match' },
  'am.anchor.reference': {
    es: 'Ligado por una referencia nombrada en la oración y el inicio del pasaje de la otra fuente.',
    en: 'Linked by a reference named in the sentence and the start of the other source passage.',
  },
  'am.anchor.wording': {
    es: 'Ligado solo por palabras compartidas, porque la oración no nombra una referencia. Es la liga más débil de este método: confirma en el texto original.',
    en: 'Linked only by shared words, because the sentence names no reference. This is the weakest link of this method: confirm in the original text.',
  },
  'am.sentence': { es: 'Oración que reemplaza (cita)', en: 'Replacing sentence (quote)' },
  'am.target': { es: 'Pasaje que parece ser lo reemplazado (cita)', en: 'Passage that appears to be replaced (quote)' },
  'am.targets.unresolved': {
    es: 'Hay varios pasajes posibles. Esta lectura no elige cuál es el reemplazado ni establece prioridad entre ellos; se muestran todos.',
    en: 'Several passages are possible. This read does not choose which one is replaced and sets no priority between them; all are shown.',
  },
  'am.targets.truncated': {
    es: 'Hay más candidatos de los que se muestran.',
    en: 'There are more candidates than shown.',
  },
  'am.candidate': { es: 'Candidato {n}', en: 'Candidate {n}' },

  'am.scopeHeading': { es: 'Alcance del reemplazo según la redacción', en: 'Replacement scope as worded' },
  'am.refs': { es: 'Referencia nombrada', en: 'Reference named' },
  'am.noRefs': { es: 'La oración no nombra una referencia a una cláusula o anexo.', en: 'The sentence names no clause or annex reference.' },
  'am.part': { es: 'Redacción que señala una parte', en: 'Wording pointing to a part' },
  'am.noPart': { es: 'No se detectó redacción que señale solo una parte.', en: 'No wording pointing to only a part was detected.' },
  'am.limit': { es: 'Palabras de alcance limitado', en: 'Limiting words' },
  'am.narrow': {
    es: 'La oración trae condición, exclusión o palabras de alcance limitado. Se muestra tal como está escrita y no debe leerse como un reemplazo universal.',
    en: 'The sentence carries condition, exclusion or limiting wording. It is shown as written and must not be read as a universal replacement.',
  },
  'am.notNarrow': {
    es: 'No se detectó redacción limitante en esa oración, pero el alcance real se considera desconocido: lee el párrafo completo. Tampoco debe leerse como un reemplazo universal.',
    en: 'No limiting wording was detected in that sentence, but the real scope is treated as unknown: read the whole paragraph. It must not be read as a universal replacement either.',
  },
  'am.preserved': {
    es: 'Frases del mismo párrafo que dicen que algo no cambia (texto de la fuente)',
    en: 'Sentences in the same paragraph saying something stays unchanged (source text)',
  },
  'am.noPreserved': {
    es: 'No se encontró una frase explícita que diga qué parte queda sin cambios.',
    en: 'No explicit sentence saying which part stays unchanged was found.',
  },
  'am.quals': {
    es: 'Otras frases del mismo párrafo con condición, exclusión o plazo (texto de la fuente)',
    en: 'Other sentences in the same paragraph with condition, exclusion or deadline wording (source text)',
  },

  'am.eff.heading': { es: 'Redacción de fecha de efecto en la fuente', en: 'Effective-date wording in the source' },
  'am.eff.date': { es: 'Con fecha escrita', en: 'With a written date' },
  'am.eff.nodate': { es: 'Sin fecha escrita', en: 'No written date' },
  'am.eff.note': {
    es: 'Es solo lo que dice la fuente. Esta lectura no usa el reloj ni decide si el reemplazo está vigente para ti ni desde cuándo.',
    en: 'This is only what the source says. This read does not use the clock and does not decide whether the replacement is in force for you or since when.',
  },
  'am.eff.unknown': {
    es: 'No se encontró una fecha de efecto escrita cerca. La vigencia queda desconocida.',
    en: 'No written effective date was found nearby. Whether it is in force remains unknown.',
  },
  'am.eff.several': {
    es: 'Hay más de una redacción de fecha; esta lectura no decide cuál rige.',
    en: 'There is more than one date wording; this read does not decide which governs.',
  },

  'am.competing': {
    es: 'Otras oraciones de reemplazo apuntan al mismo pasaje. Esta lectura no decide su orden ni cuál prevalece:',
    en: 'Other replacing sentences point at the same passage. This read does not decide their order or which prevails:',
  },
  'am.caveat': {
    es: 'Esto solo conecta textos por su redacción. No dice si el reemplazo te aplica, si está vigente, si sus condiciones se cumplen ni cuál texto prevalece; no es asesoría legal.',
    en: 'This only connects texts by their wording. It does not say whether the replacement applies to you, is in force, has its conditions met or which text prevails; it is not legal advice.',
  },
  'am.full': { es: 'Mostrar el párrafo original completo', en: 'Show the full original paragraph' },
} as const

export type AmendmentsKey = keyof typeof M

function fill(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

/** Interface text in the chosen language. Parameter values are inserted literally. */
export function am(lang: Lang, key: AmendmentsKey, params?: Readonly<Record<string, string | number>>): string {
  return fill(M[key][lang], params)
}
