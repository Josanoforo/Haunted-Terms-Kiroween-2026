/**
 * local-exception-scope-locale.ts — bilingual (es/en) labels of the cumulative-exception card.
 * Only interface wording lives here; quoted contract text and the reader's own words are never
 * passed through this catalog. Neutral Mexican Spanish with "tú".
 */

import type { Lang } from './locale'

const M = {
  'xs.heading': {
    es: 'Una excepción que exige varias condiciones a la vez',
    en: 'An exception that requires several conditions at once',
  },
  'xs.intro': {
    es: 'Este pasaje describe una excepción a favor de quien contrata. Según su redacción, solo opera si se cumplen juntas todas las condiciones citadas abajo. Esta tarjeta no dice que la excepción te aplique.',
    en: 'This passage describes an exception in favor of the person who signs up. As written, it operates only if all the conditions quoted below hold together. This card does not say the exception applies to you.',
  },
  'xs.sourceHeading': { es: 'Del texto del contrato', en: 'From the contract text' },
  'xs.passage': { es: 'Pasaje completo (la excepción está marcada)', en: 'Full passage (the exception is marked)' },
  'xs.trigger': { es: 'Frase de la excepción', en: 'Exception wording' },
  'xs.ordinary': { es: 'Regla ordinaria citada', en: 'Ordinary rule quoted' },
  'xs.ordinaryNone': {
    es: 'No se encontró una regla ordinaria aparte junto a esta excepción. Lee el pasaje completo.',
    en: 'No separate ordinary rule was found next to this exception. Read the full passage.',
  },
  'xs.discretion': {
    es: 'La redacción parece dar una facultad (por ejemplo «may» o «podrá») y no una obligación. Lee las palabras exactas.',
    en: 'The wording looks like a permission (for example "may" or "podrá") rather than an obligation. Read the exact words.',
  },
  'xs.conditions': { es: 'Condiciones del texto, todas a la vez', en: 'Conditions in the text, all together' },
  'xs.cond.plan': { es: 'Tipo de plan', en: 'Plan type' },
  'xs.cond.channel': { es: 'Canal de contratación', en: 'Acquisition channel' },
  'xs.cond.days': { es: 'Plazo en días y evento desde el que se cuenta', en: 'Day limit and the event it is counted from' },
  'xs.cond.dayKind.business': { es: 'El texto habla de días hábiles.', en: 'The text speaks of business days.' },
  'xs.declaredHeading': {
    es: 'Lo que tú declaraste (no es evidencia del contrato)',
    en: 'What you declared (not contract evidence)',
  },
  'xs.declaredNone': {
    es: 'Si quieres comparar, escribe en el campo de uso previsto tu plan (por ejemplo anual o mensual), por qué canal contrataste y cuántos días pasaron desde el mismo evento que menciona el texto. Sin esos datos no se da nada por cumplido.',
    en: 'To compare, write in the intended-use field your plan (for example annual or monthly), the channel you signed up through and how many days passed since the same event the text mentions. Without those facts nothing is treated as met.',
  },
  'xs.fact.plan': { es: 'Plan', en: 'Plan' },
  'xs.fact.channel': { es: 'Canal', en: 'Channel' },
  'xs.fact.days': { es: 'Días transcurridos', en: 'Elapsed days' },
  'xs.status.consistent': { es: 'parece coincidir con la condición citada', en: 'appears consistent with the quoted condition' },
  'xs.status.conflict': { es: 'no coincide con la condición citada', en: 'does not match the quoted condition' },
  'xs.status.unknown': { es: 'no lo indicaste, sigue sin saberse', en: 'not stated, still unknown' },
  'xs.status.unclear': { es: 'no se puede comparar con certeza', en: 'cannot be compared with certainty' },
  'xs.reason.multiple': { es: 'declaraste más de un valor distinto', en: 'you declared more than one different value' },
  'xs.reason.unit': {
    es: 'los días son de otra clase (hábiles frente a naturales)',
    en: 'the days are of another kind (business versus calendar)',
  },
  'xs.reason.event': {
    es: 'contaste desde un evento distinto al que cita el texto',
    en: 'you counted from an event different from the one the text cites',
  },
  'xs.reason.partial': { es: 'el canal coincide solo en parte', en: 'the channel matches only in part' },
  'xs.yourText': { es: 'Tu texto', en: 'Your text' },
  'xs.sourceText': { es: 'Texto citado', en: 'Quoted text' },
  'xs.outcome.consistent': {
    es: 'Los hechos que declaraste parecen coherentes con las condiciones citadas. Son declaraciones tuyas, no están verificadas, y esto no significa que la excepción te aplique ni es una conclusión legal.',
    en: 'The facts you declared appear consistent with the quoted conditions. They are your own statements, not verified, and this does not mean the exception applies to you or amount to a legal conclusion.',
  },
  'xs.outcome.contradicted': {
    es: 'Al menos un hecho que declaraste no coincide con una condición citada. Con esos hechos no se aplica la excepción aquí. Las condiciones se exigen todas a la vez.',
    en: 'At least one fact you declared does not match a quoted condition. On those facts the exception is not applied here. The conditions are all required together.',
  },
  'xs.outcome.incomplete': {
    es: 'Falta información o no se puede comparar con certeza. No se da por cumplida ninguna condición que no declaraste de forma afirmativa.',
    en: 'Information is missing or cannot be compared with certainty. No condition you did not declare affirmatively is treated as met.',
  },
  'xs.ignoredHeading': {
    es: 'Estas frases tuyas no se tomaron como hechos (negadas, hipotéticas, preguntas o sobre otra persona):',
    en: 'These sentences of yours were not taken as facts (negated, hypothetical, questions or about someone else):',
  },
  'xs.truncated': {
    es: 'Solo se leyeron los primeros {n} caracteres de tu texto.',
    en: 'Only the first {n} characters of your text were read.',
  },
  'xs.caveat': {
    es: 'Es una lectura local por patrones de texto: puede no reconocer otras redacciones y solo mira un pasaje a la vez. No verifica tu situación, no decide si la excepción aplica, no calcula fechas y no es asesoría legal. Lee los pasajes completos.',
    en: 'This is a local text-pattern reading: it may not recognize other wordings and looks at one passage at a time. It does not verify your situation, does not decide whether the exception applies, does not calculate dates and is not legal advice. Read the full passages.',
  },
  'xs.limited': {
    es: 'Se alcanzó un límite de análisis; pueden faltar excepciones.',
    en: 'An analysis limit was reached; some exceptions may be missing.',
  },
} as const

export type ExceptionScopeKey = keyof typeof M

export function xs(lang: Lang, key: ExceptionScopeKey, params?: Readonly<Record<string, string | number>>): string {
  const raw: string = M[key][lang]
  if (params === undefined) return raw
  return raw.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}
