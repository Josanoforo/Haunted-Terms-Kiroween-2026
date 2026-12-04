/**
 * look-again-locale.ts — interface wording of the "Read the exception" reveal. English only: the reader
 * has no language choice. Quoted contract text, titles and versions never pass through this catalog.
 */

const M = {
  'la.toggle': 'Read the exception',
  'la.toggleHide': 'Hide the exception',
  'la.hint': 'The sources tie this rule to an exception in explicit words. Both sentences are quoted exactly.',
  'la.heading': 'Look again',
  'la.item': 'Exception {n} of {total}',
  'la.rule': 'The rule',
  'la.exception': 'The exception',
  'la.scope': 'Scope in the source',
  'la.kind.fee-amendment': 'Link: a different source says the same fee is waived.',
  'la.kind.inline-exception': 'Link: the exception sentence points back to the rule with its own words.',
  'la.scope.terms': 'Shared words',
  'la.scope.bearer': 'Who bears it, as written',
  'la.scope.pointer': 'Points back with',
  'la.scope.plan': 'Plan',
  'la.scope.channel': 'Channel',
  'la.scope.days': 'Time limit',
  'la.scope.conditional': 'The exception sentence carries its own condition or exclusion wording.',
  'la.scope.discretionary': 'The wording looks discretionary ("may"), not an obligation.',
  'la.caveat': 'This does not say the exception applies to you, that its conditions are met or which sentence prevails.',
  'la.cite': 'Citation',
} as const

export type LookAgainKey = keyof typeof M

export function la(key: LookAgainKey, params?: Readonly<Record<string, string | number>>): string {
  const template: string = M[key]
  return params === undefined ? template : template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole))
}
