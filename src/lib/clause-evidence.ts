/**
 * clause-evidence.ts — reusable, clause-level evidence predicates for the local read.
 *
 * SCOPE: wording evidence only. Each predicate looks at ONE clause (a sentence, split further at
 * semicolons) and says which kinds of words it contains. Nothing here reads the contract's meaning,
 * decides which clause governs, links two clauses, or knows any document, customer, plan name or
 * number. Texts are never altered: every result is an exact slice (or offsets) of the clause scanned.
 *
 * Evidence kinds
 *   - time        a number plus a unit of time ("30 calendar days", "two weeks"). Never monetary.
 *   - notice      a notice-giving word (notice, notify, aviso, notificar ...).
 *   - monetary    a currency amount, or a payment word that names money (fee, charge, pay, refund ...).
 *   - weak payment cue (renew, subscription, purchase ...) names an event, not money. It is payment
 *                 evidence only when the clause has other monetary evidence or no timing role.
 *   - override    wording that sets one rule against another (instead of, notwithstanding, shorter
 *                 notice, "is shortened to" ...) in the SAME clause, backed by one of several credible
 *                 evidence pathways (see overrideEvidence). A subgroup or rule mention alone never
 *                 makes an exception, and no other clause is consulted.
 *
 * Pure and synchronous. English and Spanish wording; the Spanish is source-language support, not UI.
 */

const L = '(?<![\\p{L}\\p{N}])'
const R = '(?![\\p{L}\\p{N}])'

export const NUMBER_WORD =
  '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty|sixty|ninety|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte|treinta|cuarenta|sesenta|noventa)'
export const TIME_UNIT =
  '(?:(?:calendar|business|working)\\s+)?(?:days?|weeks?|months?|years?|hours?|d[i\u00ed]as?|semanas?|meses|mes|a[\u00f1n]os?|horas?)'

// ─── Clause splitting ────────────────────────────────────────────────────────

export interface ClauseSpan {
  /** Offsets in the same coordinate system as the sentence that was split. */
  readonly start: number
  readonly end: number
  readonly text: string
}

/** Split one sentence at semicolons into trimmed clauses. A sentence without one is one clause. */
export function splitClauses(sentence: ClauseSpan): ClauseSpan[] {
  const out: ClauseSpan[] = []
  let from = 0
  const push = (a: number, b: number): void => {
    let s = a
    let e = b
    while (s < e && /\s/.test(sentence.text[s])) s += 1
    while (e > s && /\s/.test(sentence.text[e - 1])) e -= 1
    if (e > s) out.push({ start: sentence.start + s, end: sentence.start + e, text: sentence.text.slice(s, e) })
  }
  for (let i = 0; i < sentence.text.length; i += 1) {
    if (sentence.text[i] === ';') {
      push(from, i + 1)
      from = i + 1
    }
  }
  push(from, sentence.text.length)
  return out
}

// ─── Time, notice, money ─────────────────────────────────────────────────────

const TIME_QUANTITY_RE = new RegExp(`${L}${NUMBER_WORD}\\s*(?:\\(\\s*\\d+\\s*\\)\\s*)?-?\\s*${TIME_UNIT}${R}`, 'iu')
const NOTICE_RE = new RegExp(
  `${L}(?:notices?${R}|notif(?:y|ies|ied|ying|ication|ications)${R}|avis(?:o|os|ar|a|ado|an)${R}|preaviso|notific(?:ar|a|aci[o\u00f3]n|aciones|ado|an)${R})`,
  'iu',
)
const NOTICE_PERIOD_RE = new RegExp(
  `${L}(?:notice|notification|aviso|preaviso)\\s+(?:period|term|window|requirement|time|periodo|plazo)${R}|${L}(?:period|term|window|plazo|periodo)\\s+(?:of|for|de)\\s+(?:written\\s+)?(?:notice|notification|aviso)${R}`,
  'iu',
)
/** A currency amount, symbol-first ("$5", "EUR 5") or symbol-last ("5 USD", "5 dollars"), as one literal. */
const AMOUNT_SOURCE =
  `[$\u20ac\u00a3]\\s?\\d[\\d.,]*|${L}(?:usd|mxn|eur|gbp)\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?(?:usd|mxn|eur|gbp|pesos?|d[o\u00f3]lares|d[o\u00f3]lar|dollars?|euros?)${R}`

export interface LiteralSpan {
  /** Offsets inside the scanned text. */
  readonly start: number
  readonly end: number
  /** Exact slice of the scanned text. */
  readonly text: string
}

/** Every currency amount of `text`, as exact literals with offsets. */
export function amountLiterals(text: string): LiteralSpan[] {
  return [...text.matchAll(new RegExp(AMOUNT_SOURCE, 'giu'))].map((m) => {
    const lit = m[0].replace(/[.,]+$/, '')
    return { start: m.index ?? 0, end: (m.index ?? 0) + lit.length, text: lit }
  })
}

export function hasTimeQuantity(clause: string): boolean {
  return TIME_QUANTITY_RE.test(clause)
}
export function hasNoticeWord(clause: string): boolean {
  return NOTICE_RE.test(clause)
}
export function hasNoticePeriod(clause: string): boolean {
  return NOTICE_PERIOD_RE.test(clause)
}
export function hasMoneyAmount(clause: string): boolean {
  return amountLiterals(clause).length > 0
}

// ─── Scoped override / qualification ─────────────────────────────────────────

/** Substitution markers: the wording after them must itself be rule-like ("instead of calling" is not). */
const SUBSTITUTION_WORDING = [
  `instead\\s+of`, `in\\s+lieu\\s+of`, `in\\s+place\\s+of`, `rather\\s+than`,
  `en\\s+lugar\\s+del?`, `en\\s+vez\\s+del?`,
]
/** Precedence markers: one rule giving way to, or displacing, another. */
const PRECEDENCE_WORDING = [
  `notwithstanding`, `regardless\\s+of`, `irrespective\\s+of`, `despite`,
  `takes?\\s+(?:precedence|priority)`, `has\\s+(?:precedence|priority)`, `prevails?`, `controls?\\s+over`, `governs?\\s+over`,
  `supersed(?:es|ed|e|ing)`, `overrid(?:es|e|den|ing)`, `displac(?:es|ed|e|ing)`, `replac(?:es|ed|e|ing)`,
  `by\\s+way\\s+of\\s+exception`, `as\\s+an\\s+exception`, `(?:an\\s+)?exception\\s+to`, `in\\s+derogation`, `in\\s+departure\\s+from`,
  `in\\s+(?:the\\s+event\\s+of\\s+)?(?:any\\s+)?(?:conflict|inconsistency)`, `to\\s+the\\s+extent\\s+(?:of\\s+any\\s+)?(?:conflict|inconsistent)\\w*`,
  `no\\s+obstante`, `a\\s+pesar\\s+del?`, `independientemente\\s+de`, `prevalec\\w+`, `prima\\s+sobre`, `tiene\\s+prioridad`,
  `por\\s+excepci[o\u00f3]n`, `como\\s+excepci[o\u00f3]n`, `en\\s+derogaci[o\u00f3]n`, `sin\\s+perjuicio\\s+de`,
]
/** Contrast of a specific provision against the general one. Needs an explicit pointer to the general rule. */
const CONTRAST_WORDING = [`by\\s+contrast`, `in\\s+contrast`, `contrasts?\\s+(?:with|to)`, `contrasting`, `whereas`, `on\\s+the\\s+other\\s+hand`, `conversely`, `en\\s+cambio`, `por\\s+el\\s+contrario`]
/** An explicitly modified default: a comparative modifier on a rule parameter. */
const COMPARATIVE_WORDING = [
  `(?:shorter|longer|reduced|extended|lower|higher|different|alternative|alternate|modified|special|separate|expedited|accelerated|abbreviated|shortened|lengthened|increased|decreased)\\s+(?:[\\p{L}'\u2019-]+\\s+){0,2}(?:notice|period|term|terms|window|deadline|timeframe|delay|fee|fees|rate|price|charge)`,
  `(?:m[a\u00e1]s|menos)\\s+(?:corto|breve|largo)\\s+(?:[\\p{L}'\u2019-]+\\s+){0,2}(?:aviso|plazo|periodo)`,
  `(?:plazo|aviso|periodo|tarifa)\\s+(?:reducido|menor|mayor|distinto|diferente|especial|ampliado)`,
]
const wordingRe = (parts: readonly string[]): RegExp => new RegExp(`${L}(?:${parts.join('|')})${R}`, 'giu')
const SUBSTITUTION_RE = wordingRe(SUBSTITUTION_WORDING)
const PRECEDENCE_RE = wordingRe(PRECEDENCE_WORDING)
const CONTRAST_RE = wordingRe(CONTRAST_WORDING)
const COMPARATIVE_RE = wordingRe(COMPARATIVE_WORDING)

/**
 * Scope: a restrictive phrase that names who or what a provision covers. Only function words are
 * listed; the scoped thing may be any word ("for Zorblax holders"), but not a bare quantity ("for 30 days").
 */
const SCOPE_RE = new RegExp(
  `${L}(?:with\\s+respect\\s+to|in\\s+respect\\s+of|in\\s+the\\s+case\\s+of|as\\s+to|applicable\\s+to|applies\\s+to|apply\\s+to|limited\\s+to|available\\s+to|(?:only|solely)\\s+for|for|under|who|whose|where|respecto\\s+(?:de|a)|en\\s+el\\s+caso\\s+de|aplicable\\s+a|aplica\\s+a|aplican\\s+a|solo\\s+para|para|bajo|quienes?)\\s+(?!${NUMBER_WORD}${R})[\\p{L}\\p{N}]`,
  'iu',
)
/** A pointer to the general or earlier rule, inside the clause itself. */
const GENERAL_RULE_RE = new RegExp(
  [
    `${L}the\\s+default${R}`,
    `${L}(?:general|standard|default|ordinary|usual|normal|regular|baseline)\\s+(?:[\\p{L}\\p{N}'\u2019-]+\\s+){0,3}(?:rule|period|notice|term|terms|provision|requirement|timeframe|deadline|rate|fee)${R}`,
    `${L}(?:preceding|foregoing|previous|above|prior)\\s+(?:section|clause|paragraph|sentence|provision|rule|subsection)${R}`,
    `${L}the\\s+foregoing${R}`,
    `${L}anything\\s+(?:to\\s+the\\s+contrary|herein)${R}`,
    `${L}any\\s+(?:other|contrary)\\s+(?:provision|term)s?${R}`,
    `${L}(?:section|clause|paragraph|article|subsection)\\s+\\d+(?:\\.\\d+)*`,
    `${L}(?:stated|set\\s+(?:out|forth)|described|provided|specified|mentioned)\\s+(?:above|elsewhere|herein)${R}`,
    `${L}(?:regla|plazo|periodo|aviso)\\s+general${R}`,
    `${L}(?:cl[a\u00e1]usula|secci[o\u00f3]n|art[i\u00ed]culo)\\s+(?:anterior|\\d+)`,
    `${L}lo\\s+anterior${R}`,
  ].join('|'),
  'iu',
)
/** Wording that makes a clause a provision (a rule that applies), not a narration. */
const NORMATIVE_RE = new RegExp(
  `${L}(?:shall|must|will|should|may(?!\\s+\\d)|applies|apply|applicable|governs?|controls?|prevails?|supersed\\w+|overrid\\w+|replac\\w+|precedence|priority|required|entitled|permitted|suffices?|used|applied|deemed|sufficient|is\\s+(?:due|owed|payable)|deber[a\u00e1]n?|debe[n]?|podr[a\u00e1]n?|puede[n]?|aplica[n]?|aplicar[a\u00e1]|rige|prevalece\\w*|tendr[a\u00e1]n?|bastar[a\u00e1]|basta)${R}`,
  'iu',
)
/** Contract-structure nouns: what a rule is about, not who it is about. */
const RULE_OBJECT_RE = new RegExp(
  `${L}(?:rules?|provisions?|periods?|terms?|deadlines?|notice|fees?|rates?|prices?|charges?|sections?|clauses?|paragraphs?|obligations?|requirements?|limits?|regla|reglas|plazo|plazos|periodo|aviso|tarifa|cl[a\u00e1]usula|secci[o\u00f3]n)${R}`,
  'iu',
)

/**
 * A subgroup named as the subject, without a scope function word ("Trial users shall ..."). Only generic
 * role nouns are listed, never a particular plan, customer or program name.
 */
const SUBJECT_GROUP_RE = new RegExp(
  `${L}(?:users?|customers?|members?|subscribers?|holders?|accounts?|clients?|participants?|licensees?|tenants?|employees?|students?|buyers?|consumers?|residents?|plans?|tiers?|cohorts?|groups?|programs?|programmes?|categories|usuarios?|clientes?|miembros?|suscriptores?|titulares?|planes|plan)${R}`,
  'iu',
)
const CHANGE_PARTICIPLE =
  `(?:shortened|extended|reduced|lengthened|increased|decreased|abbreviated|expedited|accelerated|amended|modified|adjusted|changed|waived|cut|halved|doubled)`
/**
 * Present-tense passive change of an operative period ("the notice period is shortened to 10 days").
 * A past or perfect form is narration of what happened and does not qualify.
 */
const PASSIVE_CHANGE_RE = new RegExp(
  `${L}(?:period|term|notice|window|deadline|timeframe|delay|plazo|periodo|aviso)\\s+(?:[\\p{L}\\p{N}'\u2019-]+\\s+){0,5}?(?:(?:is|are|will\\s+be|shall\\s+be|be)\\s+(?:hereby\\s+)?${CHANGE_PARTICIPLE}|se\\s+(?:reduce|acorta|ampl[i\u00ed]a|extiende|prolonga)|(?:es|ser[a\u00e1])\\s+(?:reducido|acortado|ampliado|extendido))${R}(?:\\s+(?:to|from|by|a|en))?`,
  'giu',
)

/** Distinct normalised time quantities, or distinct currency amounts, in one clause. */
function distinctValues(literals: readonly string[]): number {
  return new Set(literals.map((t) => t.toLowerCase().replace(/\(\s*\d+\s*\)/g, '').replace(/[^\p{L}\p{N}]/gu, '').replace(/s$/, ''))).size
}
function hasContrastingQuantities(clause: string): boolean {
  const times = [...clause.matchAll(new RegExp(TIME_QUANTITY_RE.source, 'giu'))].map((m) => m[0])
  return distinctValues(times) >= 2 || distinctValues(amountLiterals(clause).map((a) => a.text)) >= 2
}

const isRuleLike = (text: string): boolean =>
  hasTimeQuantity(text) || hasMoneyAmount(text) || RULE_OBJECT_RE.test(text) || GENERAL_RULE_RE.test(text)

/** The clause names who or what it covers (scope phrase or subgroup subject) or points to a general rule. */
export function hasScopeOrGeneralRule(clause: string): boolean {
  return SCOPE_RE.test(clause) || SUBJECT_GROUP_RE.test(clause) || GENERAL_RULE_RE.test(clause)
}

export interface OverrideEvidence {
  /** The override wording, exact slices of the clause with offsets inside the clause, in order. */
  readonly wording: readonly LiteralSpan[]
  readonly scoped: boolean
  readonly referencesGeneralRule: boolean
  /** The clause itself gives a notice period or term. */
  readonly noticePeriod: boolean
}

function allMatches(re: RegExp, clause: string): LiteralSpan[] {
  return [...clause.matchAll(re)].map((m) => ({ start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, text: m[0] }))
}

/** The words after a marker up to the next comma, semicolon, colon or full stop (at most 80 characters). */
function objectWindow(clause: string, from: number): string {
  const rest = clause.slice(from, from + 80)
  const cut = rest.search(/[,;:.]/)
  return cut === -1 ? rest : rest.slice(0, cut)
}

/**
 * Scoped override evidence in one clause, or null. Each pathway is sufficient on its own and uses
 * only this clause:
 *   A. marker wording (precedence; substitution whose own object is rule-like; contrast, which needs
 *      a pointer to the general rule or contrasting quantities; a comparative on a rule parameter),
 *      plus a scope (function-word phrase or subgroup subject) or a pointer to the general rule, plus
 *      normative wording, plus something rule-like.
 *   B. substitution, precedence or contrast wording plus normative wording plus contrasting
 *      quantities (two different durations or amounts): the substitution itself is the evidence, so
 *      no scope word is needed.
 *   C. a present-tense passive change of an operative period ("the notice period is shortened to ...")
 *      with a time quantity and a scope or pointer to the general rule; no separate normative word.
 */
export function overrideEvidence(clause: string): OverrideEvidence | null {
  const scoped = SCOPE_RE.test(clause) || SUBJECT_GROUP_RE.test(clause)
  const referencesGeneralRule = GENERAL_RULE_RE.test(clause)
  const normative = NORMATIVE_RE.test(clause)
  const contrasting = hasContrastingQuantities(clause)
  const anchored = scoped || referencesGeneralRule
  const ruleLike = isRuleLike(clause)
  const substitution = allMatches(SUBSTITUTION_RE, clause).filter((w) => isRuleLike(objectWindow(clause, w.end)))
  const precedence = ruleLike ? allMatches(PRECEDENCE_RE, clause) : []
  const contrast = referencesGeneralRule || contrasting ? allMatches(CONTRAST_RE, clause) : []
  const wording: LiteralSpan[] = []
  if (normative && anchored) {
    wording.push(...substitution, ...precedence, ...contrast, ...allMatches(COMPARATIVE_RE, clause))
  }
  if (wording.length === 0 && normative && contrasting) wording.push(...substitution, ...precedence, ...contrast)
  if (wording.length === 0 && anchored && hasTimeQuantity(clause)) wording.push(...allMatches(PASSIVE_CHANGE_RE, clause))
  if (wording.length === 0) return null
  wording.sort((a, b) => a.start - b.start)
  return { wording, scoped, referencesGeneralRule, noticePeriod: hasNoticePeriod(clause) }
}

// ─── Composed labels ─────────────────────────────────────────────────────────

export type ClauseEvidenceKind = 'time' | 'notice' | 'monetary' | 'override'

/**
 * Independent evidence kinds of one clause. A genuinely mixed clause carries several (for example
 * `notice` + `monetary`: "we will notify you of any fee change 30 days ahead"). `strongPaymentCue` is
 * true when the caller's payment vocabulary (money and financial-event words, never renewal or
 * subscription alone) matched in this clause; currency amounts count here as well.
 */
export function clauseEvidence(clause: string, strongPaymentCue: boolean): ClauseEvidenceKind[] {
  const out: ClauseEvidenceKind[] = []
  if (hasTimeQuantity(clause)) out.push('time')
  if (hasNoticeWord(clause)) out.push('notice')
  if (strongPaymentCue || hasMoneyAmount(clause)) out.push('monetary')
  if (overrideEvidence(clause)) out.push('override')
  return out
}
