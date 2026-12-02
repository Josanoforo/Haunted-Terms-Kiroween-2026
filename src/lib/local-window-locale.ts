/**
 * local-window-locale.ts — bilingual (es/en) labels of the ordinary-window / conditional-replacement summary.
 *
 * Only interface wording lives here. Quoted contract text, durations, condition wording and event words
 * are shown exactly as they appear in the sources and never pass through this catalog.
 * Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'

const M = {
  'win.heading': { es: 'Plazo ordinario y sustitución condicional', en: 'Ordinary window and conditional replacement' },
  'win.scope': {
    es: 'Busca una oración que, bajo una condición escrita, sustituye una duración por otra, y una oración ordinaria que dice la duración sustituida para el mismo hecho o derecho. Si no puede establecer que se trata de lo mismo, no muestra nada. No calcula fechas, no convierte unidades, no dice si la condición se cumple ni si algo te aplica, y no dice cuál texto prevalece. No es una lectura semántica completa ni asesoría legal.',
    en: 'It looks for a sentence that, under a written condition, replaces one duration with another, and an ordinary sentence that states the replaced duration for the same event or right. If it cannot establish that they concern the same thing, it shows nothing. It does not calculate dates, convert units, say whether the condition is met or whether anything applies to you, or say which text prevails. It is not a comprehensive semantic reading or legal advice.',
  },
  'win.limited': {
    es: 'Para mantener la lectura ágil se omitieron oraciones muy largas o coincidencias adicionales; pueden faltar relaciones de plazo.',
    en: 'To keep the read fast, very long sentences or additional matches were left out; some window relations may be missing.',
  },
  'win.item': { es: 'Plazo {n}', en: 'Window {n}' },
  'win.intro': {
    es: 'Una oración dice, bajo una condición, que una duración sustituye a otra, y otra oración dice esa duración sustituida para el mismo hecho o derecho.',
    en: 'One sentence says that, under a condition, one duration replaces another, and another sentence states the replaced duration for the same event or right.',
  },
  'win.ordinary': { es: 'Cláusula ordinaria (cita)', en: 'Ordinary clause (quote)' },
  'win.exception': { es: 'Cláusula con sustitución condicional (cita)', en: 'Clause with the conditional replacement (quote)' },
  'win.ordinaryDuration': { es: 'Duración en la cláusula ordinaria', en: 'Duration in the ordinary clause' },
  'win.trigger': { es: 'Condición, tal como está escrita', en: 'Condition, as written' },
  'win.replaced': { es: 'Duración que se sustituye', en: 'Duration being replaced' },
  'win.replacement': { es: 'Duración que la sustituye', en: 'Replacing duration' },
  'win.change.larger': {
    es: 'Con las mismas unidades, el número que sustituye es mayor que el sustituido.',
    en: 'In the same units, the replacing number is larger than the replaced one.',
  },
  'win.change.smaller': {
    es: 'Con las mismas unidades, el número que sustituye es menor que el sustituido.',
    en: 'In the same units, the replacing number is smaller than the replaced one.',
  },
  'win.change.incomparable': {
    es: 'Las duraciones usan unidades o tipos de día distintos, así que no se comparan ni se convierten.',
    en: 'The durations use different units or day types, so they are neither compared nor converted.',
  },
  'win.day.unstated': {
    es: 'Ninguna de las duraciones indica si son días hábiles o naturales.',
    en: 'None of the durations says whether they are business or calendar days.',
  },
  'win.day.partial': {
    es: 'Solo algunas de las duraciones indican si son días hábiles o naturales. Se muestran como están escritas y no se asume el tipo de día de las demás.',
    en: 'Only some of the durations say whether they are business or calendar days. They are shown as written and the day type of the others is not assumed.',
  },
  'win.day.consistent': {
    es: 'Las tres duraciones indican el mismo tipo de día.',
    en: 'The three durations state the same day type.',
  },
  'win.day.differs': {
    es: 'Las duraciones indican tipos de día distintos (hábiles y naturales). Léelas tal como están escritas.',
    en: 'The durations state different day types (business and calendar). Read them as written.',
  },
  'win.dir.before': { es: 'La redacción cuenta el plazo antes del hecho.', en: 'The wording counts the window before the event.' },
  'win.dir.after': { es: 'La redacción cuenta el plazo después del hecho.', en: 'The wording counts the window after the event.' },
  'win.dir.partial': {
    es: 'Alguna de las cláusulas no indica en qué sentido se cuenta; no se asume.',
    en: 'Some of the clauses do not say which way it is counted; this is not assumed.',
  },
  'win.ordCond': {
    es: 'La oración ordinaria también trae redacción de condición o excepción. Léela completa.',
    en: 'The ordinary sentence also carries condition or exception wording. Read it in full.',
  },
  'win.trigDef.event': {
    es: 'Hecho que nombran ambas duraciones, tal como está escrito',
    en: 'Event both durations name, as written',
  },
  'win.trigDef.title': {
    es: 'Definición de cuándo surte efecto ese hecho (evidencia opcional, cita)',
    en: 'Definition of when that event takes effect (optional evidence, quote)',
  },
  'win.trigDef.note': {
    es: 'Otra oración de las fuentes dice cuándo surte efecto ese mismo hecho. Se muestra tal como está escrita. No calcula fechas ni dice si el hecho ocurrió.',
    en: 'Another sentence in the sources says when that same event takes effect. It is shown as written. It does not calculate dates or say whether the event happened.',
  },
  'win.caveat': {
    es: 'Esto solo conecta dos textos que parecen hablar del mismo plazo. No calcula fechas, no dice si la condición se cumple, no dice si te aplica ni cuál texto prevalece.',
    en: 'This only connects two texts that appear to concern the same window. It does not calculate dates, say whether the condition is met, whether it applies to you, or which text prevails.',
  },
} as const

export type WindowKey = keyof typeof M

function fill(template: string, params?: Readonly<Record<string, string | number>>): string {
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}

/** Interface text in the chosen language. Parameter values are inserted literally. */
export function wl(lang: Lang, key: WindowKey, params?: Readonly<Record<string, string | number>>): string {
  return fill(M[key][lang], params)
}
