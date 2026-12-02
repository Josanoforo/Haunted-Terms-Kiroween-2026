/**
 * local-relations-locale.ts — bilingual (es/en) labels of the local relationship summaries.
 *
 * Only interface wording lives here. Quoted contract text, titles, versions, channel wording and
 * anchor words are shown exactly as they appear in the sources and never pass through this catalog.
 * Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'

const M = {
  'rel.heading': { es: 'Relaciones entre pasajes', en: 'Relations between passages' },
  'rel.scope': {
    es: 'Busca solo dos tipos de relación, de forma conservadora y con palabras de la propia redacción: (1) un cargo y una enmienda de otra fuente que dice que ese cargo se renuncia o lo asume otra parte, y (2) dos cláusulas que hacen exclusivos canales de presentación distintos para la misma solicitud y la misma población. Si la coincidencia es débil o ambigua, no muestra nada. No dice cuál cláusula prevalece, si las condiciones se cumplen ni si algo te aplica. No es una lectura semántica completa ni asesoría legal.',
    en: 'It looks for only two kinds of relation, conservatively and using the wording of the sources: (1) a fee and an amendment in another source that says the fee is waived or borne by another party, and (2) two clauses that make different submission channels exclusive for the same request and the same population. If a match is weak or ambiguous it shows nothing. It does not say which clause prevails, whether conditions are met or whether anything applies to you. It is not a comprehensive semantic reading or legal advice.',
  },
  'rel.none': {
    es: 'No se encontró ninguna de estas relaciones con suficiente seguridad. Que no aparezca aquí no significa que no exista: revisa los temas de abajo.',
    en: 'None of these relations was found with enough confidence. Not appearing here does not mean it does not exist: review the topics below.',
  },
  'rel.limited': {
    es: 'Para mantener la lectura ágil se omitieron oraciones muy largas o coincidencias adicionales; pueden faltar relaciones.',
    en: 'To keep the read fast, very long sentences or additional matches were left out; some relations may be missing.',
  },
  'rel.terms': { es: 'Palabras de la fuente que anclan la coincidencia', en: 'Source words anchoring the match' },

  'rel.fee.heading': { es: 'Un cargo y una enmienda que lo menciona', en: 'A fee and an amendment that mentions it' },
  'rel.fee.item': { es: 'Cargo y enmienda {n}', en: 'Fee and amendment {n}' },
  'rel.fee.intro': {
    es: 'Una fuente establece un cargo y otra fuente, que parece una enmienda, dice que ese mismo cargo se renuncia o lo asume alguien.',
    en: 'One source sets a fee and another source, which reads like an amendment, says that same fee is waived or borne by someone.',
  },
  'rel.fee.rule': { es: 'Regla del cargo (cita)', en: 'Fee rule (quote)' },
  'rel.fee.amend': { es: 'Enmienda (oración completa, cita)', en: 'Amendment (whole sentence, quote)' },
  'rel.fee.bearer': { es: 'Redacción sobre quién lo asume (cita)', en: 'Wording on who bears it (quote)' },
  'rel.fee.noBearer': {
    es: 'La oración de la enmienda no dice de forma explícita quién asume el cargo.',
    en: 'The amendment sentence does not say explicitly who bears the fee.',
  },
  'rel.fee.cond': {
    es: 'La oración de la enmienda trae redacción de condición o excepción. Se muestra tal como está escrita: esta lectura no sabe si se cumple ni a quién le aplica, y no debe leerse como una exención general.',
    en: 'The amendment sentence carries condition or exception wording. It is shown as written: this read does not know whether it is met or whom it applies to, and it must not be read as a general exemption.',
  },
  'rel.fee.noCond': {
    es: 'No se detectó redacción de condición en esa oración, pero las condiciones se consideran desconocidas: lee el párrafo completo. Tampoco debe leerse como una exención general.',
    en: 'No condition wording was detected in that sentence, but conditions are treated as unknown: read the whole paragraph. It must not be read as a general exemption either.',
  },
  'rel.fee.caveat': {
    es: 'Esto solo conecta dos textos que nombran el mismo cargo. No dice si la enmienda te aplica, si sus condiciones se cumplen ni cuál texto prevalece.',
    en: 'This only connects two texts that name the same fee. It does not say whether the amendment applies to you, whether its conditions are met or which text prevails.',
  },

  'rel.chan.heading': { es: 'Canales de presentación exclusivos que no coinciden', en: 'Exclusive submission channels that differ' },
  'rel.chan.item': { es: 'Canales {n}', en: 'Channels {n}' },
  'rel.chan.intro': {
    es: 'Dos cláusulas parecen hacer exclusivo un canal distinto para la misma solicitud y la misma población.',
    en: 'Two clauses appear to make a different channel exclusive for the same request and the same population.',
  },
  'rel.chan.first': { es: 'Primera cláusula (cita)', en: 'First clause (quote)' },
  'rel.chan.second': { es: 'Segunda cláusula (cita)', en: 'Second clause (quote)' },
  'rel.chan.channels': { es: 'Canal(es) en la redacción', en: 'Channel wording' },
  'rel.chan.population': { es: 'Población o sujeto en la redacción', en: 'Population or subject wording' },
  'rel.chan.scoped': {
    es: 'Coinciden por un identificador explícito de alcance en ambas cláusulas.',
    en: 'They match by an explicit scope identifier present in both clauses.',
  },
  'rel.chan.conflict': {
    es: 'Si ambas cláusulas aplican, los canales entran en conflicto: una dice que la solicitud va solo por un canal y la otra solo por otro. Esta lectura no resuelve cuál prevalece, y no debe entenderse que presentar la solicitud por ambos canales a la vez funcione.',
    en: 'If both clauses apply, the channels conflict: one says the request goes only through one channel and the other only through another. This read does not resolve which prevails, and it must not be taken to mean that filing through both channels at once works.',
  },

  'rel.quals': {
    es: 'Otras frases del mismo párrafo con condición, exclusión o plazo (texto de la fuente)',
    en: 'Other sentences in the same paragraph with condition, exclusion or deadline wording (source text)',
  },
  'rel.full': { es: 'Mostrar el párrafo original completo', en: 'Show the full original paragraph' },
  'rel.cite': { es: 'Cita de la oración', en: 'Sentence citation' },
} as const

export type RelationsKey = keyof typeof M

function fill(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

/** Interface text in the chosen language. Parameter values are inserted literally. */
export function rl(lang: Lang, key: RelationsKey, params?: Readonly<Record<string, string | number>>): string {
  return fill(M[key][lang], params)
}
