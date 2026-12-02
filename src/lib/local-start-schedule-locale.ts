/**
 * local-start-schedule-locale.ts — bilingual (es/en) labels of the start-schedule check card.
 * Only interface wording lives here; quoted contract text is never passed through this catalog.
 * Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'

const M = {
  'ss.heading': { es: 'Dos horarios excluyentes para un mismo inicio', en: 'Two exclusive schedules for one start' },
  'ss.intro': {
    es: 'Estos tres pasajes dicen, con sus propias palabras: (1) el evento solo puede ocurrir una vez por cada activador; (2) y (3) su inicio solo puede darse dentro de una ventana de horas, con el mismo día y la misma base horaria.',
    en: 'These three passages say, in their own words: (1) the event can happen only once per trigger; (2) and (3) its start can happen only inside a window of hours, with the same day and the same time basis.',
  },
  'ss.restriction': { es: 'Pasaje 1: una ocurrencia por activador', en: 'Passage 1: one occurrence per trigger' },
  'ss.first': { es: 'Pasaje 2: primera ventana', en: 'Passage 2: first window' },
  'ss.second': { es: 'Pasaje 3: segunda ventana', en: 'Passage 3: second window' },
  'ss.context': {
    es: 'Pasaje de contexto: nombra el evento y vincula los dos horarios',
    en: 'Context passage: names the event and links the two schedules',
  },
  'ss.cite': { es: 'Fuente', en: 'Source' },
  'ss.result': {
    es: 'Si ambas ventanas se refieren al mismo inicio, con el día y la base horaria que indican los pasajes, un solo inicio no puede caer en las dos: la primera termina a las {firstEnds} y la segunda empieza a las {nextStarts}.',
    en: 'If both windows refer to the same start, with the day and time basis the passages state, one start cannot fall in both: the first ends at {firstEnds} and the second begins at {nextStarts}.',
  },
  'ss.priority': {
    es: 'Esta comparación no decide cuál ventana prevalece, ni cuál aplica, ni qué consecuencias tendría. Compara solo horas escritas; no es una lectura completa ni asesoría legal. Lee los pasajes completos antes de sacar conclusiones.',
    en: 'This comparison does not decide which window prevails, which one applies, or what consequences it would have. It compares written hours only; it is not a comprehensive reading or legal advice. Read the full passages before drawing conclusions.',
  },
  'ss.limited': {
    es: 'Se alcanzó un límite de análisis; pueden faltar coincidencias.',
    en: 'An analysis limit was reached; some matches may be missing.',
  },
} as const

export type StartScheduleKey = keyof typeof M

export function ss(lang: Lang, key: StartScheduleKey, vars: Record<string, string | number> = {}): string {
  return M[key][lang].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? `{${k}}`))
}
