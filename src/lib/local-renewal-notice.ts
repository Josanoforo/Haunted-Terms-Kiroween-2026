/**
 * local-renewal-notice.ts — local Termination evidence for notices that prevent renewal.
 *
 * SCOPE: sentence-level, conservative wording cues (English and Spanish source wording; nothing is
 * translated or altered). It recognises two things and reports each as an exact slice of the sentence:
 *   1. an operative notice that prevents renewal: a notice, request or cancellation act whose object is
 *      the renewal itself (give notice of non-renewal, cancel before the agreement renews, opt out of
 *      automatic renewal, ...).
 *   2. an alternate notice deadline that explicitly modifies that operative notice: a sentence with
 *      modifying wording (notwithstanding, in lieu of, extended to ...), a time quantity, a notice or
 *      deadline word, and an identifiable renewal rule. The rule is identified either by preventive
 *      renewal wording in the same sentence, or by an earlier sentence of the same passage that is
 *      itself an operative renewal-preventing notice.
 *
 * Not evidence by themselves: a notice that only announces a coming renewal (reminder), a notice of a
 * price or fee change, routine communication wording, and nearby words such as "notice" and "renewal"
 * without a preventive act. Payments and Exceptions are computed elsewhere and stay independent.
 *
 * Pure and synchronous: no network, no storage, no provider.
 */

import { NUMBER_WORD, TIME_UNIT, hasNoticeWord, hasTimeQuantity } from './clause-evidence'

const L = '(?<![\\p{L}\\p{N}])'
const R = '(?![\\p{L}\\p{N}])'
const DET_EN = '(?:(?:the|a|an|any|such|its|your|our|their|this|that|each|every|next|upcoming|any\\s+further)\\s+)?'
const MOD_EN = '(?:(?:automatic|auto|next|upcoming|subsequent|successive|further|term|contract|subscription|agreement|scheduled|renewal)\\s+|-)*'
const DET_ES = '(?:(?:la|el|una|su|sus|cualquier|dicha|esta|cada|pr[o\u00f3]xima|siguiente)\\s+)?'
const MOD_ES = '(?:(?:autom[a\u00e1]tic[ao]|pr[o\u00f3]xim[ao]|siguiente|sucesiv[ao]|posterior|contrato|suscripci[o\u00f3]n)\\s+)*'

// The renewal itself as the object being prevented.
const RENEWAL_NOUN_EN = `(?:renewals?|auto-?renew\\w*|renewing|renewed)`
const RENEWAL_NOUN_ES = `(?:renovaci[o\u00f3]n(?:es)?|pr[o\u00f3]rrogas?|renovarse|renovarlo|renovarla|prorrogarse)`

// Verbs whose object is the renewal and which are preventive acts. "end", "terminate" and "extension"
// are deliberately absent here: they name closure of the agreement or of a period, not of a renewal.
const PREVENT_EN = [
  `(?:prevent|preventing|stop|stopping|avoid|avoiding|block|blocking|halt|preclude|forestall|decline|declining|refuse|opt(?:ing)?\\s+out\\s+of|turn(?:ing)?\\s+off|disabl(?:e|ing)|cancel(?:l?ing)?|discontinu(?:e|ing))\\s+${DET_EN}${MOD_EN}${RENEWAL_NOUN_EN}`,
  `(?:prevent|stop|avoid|block|halt|preclude)\\s+(?:it|this|that|the\\s+(?:agreement|contract|subscription|plan|term|membership|license|licence)|your\\s+\\w+)\\s+from\\s+(?:renewing|being\\s+renewed|auto-?renewing)`,
  `(?:prevent|stop|avoid|block|halt|preclude)(?:ing)?\\s+(?:the|an?|this|that|any|your|our)\\s+(?:[\\p{L}-]+\\s+){0,1}?(?:hire|rental|lease|tenancy)\\s+from\\s+(?:renewing|being\\s+renewed|auto-?renewing)`,
  `cancel(?:l?ation)?\\s+of\\s+${DET_EN}${MOD_EN}${RENEWAL_NOUN_EN}`,
  `notice\\s+of\\s+(?:the\\s+)?(?:intent(?:ion)?\\s+)?(?:not\\s+to\\s+)?non-?renewal`,
  `non-?renew\\w*`,
  `(?:intent(?:ion)?|decision|election|desire|wish)\\s+(?:not\\s+to|to\\s+not)\\s+(?:renew|extend)\\w*`,
  `not\\s+(?:to\\s+)?renew\\w*`,
  `(?:does|do|will|shall|would|wish(?:es)?\\s+to|want(?:s)?\\s+to)\\s+not\\s+(?:wish\\s+to\\s+)?(?:be\\s+)?(?:automatically\\s+)?renew(?:s|ed|al|ing)?`,
  // Cancel or terminate ahead of the renewal point.
  `(?:cancel|terminate|end|discontinue)\\b[^.;!?\\n]{0,60}?\\b(?:before|prior\\s+to|ahead\\s+of|no\\s+later\\s+than)\\s+(?:(?:the|each|any|its|your|that|every)\\s+)?(?:\\w+\\s+){0,2}?(?:renewal|renews?|renewing)\\b`,
  `(?:cancel|terminate|end)\\b[^.;!?\\n]{0,40}?\\bbefore\\s+(?:it|the\\s+(?:agreement|contract|subscription|plan|term|membership)|your\\s+\\w+)\\s+(?:auto-?)?renews`,
]
const PREVENT_ES = [
  `(?:evitar|impedir|detener|cancelar|rechazar|desactivar|oponerse\\s+a|optar\\s+por\\s+no|dar\\s+de\\s+baja|interrumpir)\\s+${DET_ES}${MOD_ES}${RENEWAL_NOUN_ES}`,
  `(?:evitar|impedir)\\s+que\\s+(?:se\\s+)?(?:renueve|prorrogue)\\w*`,
  `cancelaci[o\u00f3]n\\s+de\\s+${DET_ES}${MOD_ES}${RENEWAL_NOUN_ES}`,
  `(?:aviso|notificaci[o\u00f3]n|preaviso|comunicaci[o\u00f3]n)\\s+de\\s+(?:la\\s+)?(?:intenci[o\u00f3]n\\s+de\\s+)?no\\s+(?:renovaci[o\u00f3]n|renovar|prorrogar)\\w*`,
  `no\\s+renovaci[o\u00f3]n`,
  `(?:intenci[o\u00f3]n|voluntad|decisi[o\u00f3]n|deseo)\\s+de\\s+no\\s+(?:renovar|prorrogar)\\w*`,
  `(?:no\\s+(?:desea|desean|deseo|deseamos|quiera|quieran|quiere|quieren)\\s+(?:renovar|prorrogar)\\w*)`,
  `no\\s+(?:se\\s+)?(?:renovar|prorrogar)(?:[a\u00e1]|[a\u00e1]n|emos|\\p{L}*se)?`,
  `(?:cancelar|rescindir|terminar|darse\\s+de\\s+baja)\\b[^.;!?\\n]{0,60}?\\b(?:antes\\s+de|con\\s+anterioridad\\s+a|a\\s+m[a\u00e1]s\\s+tardar)\\s+(?:la\\s+|el\\s+|cada\\s+)?(?:\\p{L}+\\s+){0,2}?(?:renovaci[o\u00f3]n|renovarse|pr[o\u00f3]rroga)`,
]
const PREVENT_RE = new RegExp(`${L}(?:${[...PREVENT_EN, ...PREVENT_ES].join('|')})`, 'giu')

// The next contractual period as the object that a notice stops from beginning. A "next/further/another"
// word is required, so a bare "term" or "period" is never enough. Gaps are bounded.
const NEXT_ADJ = '(?:next|following|subsequent|successive|further|another|new|additional|renewal|upcoming|coming)'
const PERIOD_NOUN = '(?:terms?|periods?|cycles?|years?|months?)'
const NEXT_PERIOD = `(?:(?:the|a|an|any|that|its|each)\\s+)?${NEXT_ADJ}\\s+(?:[\\p{L}\\p{N}-]+\\s+){0,2}?${PERIOD_NOUN}(?![\\p{L}\\p{N}'\u2019])`
const BEGIN_EN = '(?:beginn?ing|begins?|start(?:ing|s)?|commenc(?:ing|es?)|taking\\s+effect|coming\\s+into\\s+(?:effect|force)|running|continuing)'
const BEGIN_BARE = '(?:begin|start|commence|take\\s+effect|come\\s+into\\s+(?:effect|force))'
// Purpose-first and trailing wording: "to stop the next term from beginning", "which prevents the next
// period from starting", "so that the next period does not begin". Used only together with a notice act.
const PERIOD_STOP = [
  `(?:prevent|prevents|preventing|stop|stops|stopping|avoid|avoids|avoiding|block|blocks|blocking|halt|halts|halting|preclude|precludes|forestall|forestalls)\\s+${NEXT_PERIOD}\\s+from\\s+${BEGIN_EN}`,
  // A preventive verb that directly governs the bounded next-period object is enough with a notice act.
  `(?:prevent|prevents|preventing|stop|stops|stopping|avoid|avoids|avoiding|block|blocks|blocking|halt|halts|halting|preclude|precludes|forestall|forestalls)\\s+${NEXT_PERIOD}`,
  `(?:so(?:\\s+that)?|in\\s+order\\s+that|such\\s+that|to\\s+ensure\\s+that)\\s+${NEXT_PERIOD}\\s+(?:(?:will|shall|does|do|would|can|may)\\s+)?not\\s+${BEGIN_BARE}`,
  `(?:so(?:\\s+that)?|in\\s+order\\s+that|such\\s+that|to\\s+ensure\\s+that)\\s+no\\s+${NEXT_ADJ}\\s+(?:[\\p{L}\\p{N}-]+\\s+){0,2}?${PERIOD_NOUN}\\s+(?:will\\s+|shall\\s+)?${BEGIN_EN}`,
]
const PERIOD_STOP_RE = new RegExp(`${L}(?:${PERIOD_STOP.join('|')})`, 'giu')
const PERIOD_STOP_SELF_NEGATED = /^(?:so|in\s+order|such\s+that|to\s+ensure)/iu

// A renewal word that only names a label, tag or heading ("a 'Non-Renewal' label") is not an act.
const LABEL_WORD = '(?:label(?:l?ed|l?ing|s)?|tag(?:ged|s)?|badge|banner|heading|titled|caption|status|column|field|code)'
const LABEL_BEFORE_RE = new RegExp(`${L}${LABEL_WORD}${R}[^.;!?\\n]{0,24}$`, 'iu')
const LABEL_AFTER_RE = new RegExp(`^["'\u201d\u2019\u00bb)\\]]?\\s*${LABEL_WORD}${R}`, 'iu')

/** True when the wording at [start, end) of the sentence is only an illustrative label, not a notice act. */
export function isIllustrativeRenewalLabel(sentence: string, start: number, end: number): boolean {
  if (LABEL_AFTER_RE.test(sentence.slice(end, end + 24))) return true
  const before = sentence.slice(Math.max(0, start - 40), start)
  return LABEL_BEFORE_RE.test(before) && /["'\u201c\u2018\u00ab]\s*$/u.test(before)
}

// A preventive verb is not operative when the sentence denies the act ("you may not cancel the renewal").
const DENIED_BEFORE =
  /(?:\b(?:not|never|cannot|without|unable\s+to|no\s+right\s+to)|n['\u2019]t)\s+(?:(?:be|been|being|automatically|ever|to|will|shall|have|has|able|permitted|entitled|allowed)\s+){0,3}$|(?<![\p{L}])(?:no|nunca|jam[a\u00e1]s|sin)\s+(?:(?:se|podr[a\u00e1]n?|puede[n]?|es|est[a\u00e1])\s+){0,3}$/iu
// "not to renew", "does not renew" and "no renovación" are themselves the preventive wording; the denial
// test applies only to verb-object forms.
const SELF_NEGATED = /^(?:non-?renew|not\s|(?:does|do|will|shall|would|wish|want)\w*\s+not|(?:intent|intention|decision|election|desire|wish)\w*\s+(?:not|to\s+not)|no\s|(?:intenci|voluntad|decisi|deseo|aviso|notificaci|preaviso|comunicaci)|notice\s+of)/iu

// Unless-notice wording: continuation is conditioned on a notice that has not been given.
const UNLESS_NOTICE_RE = new RegExp(
  `${L}(?:unless|until|except\\s+(?:if|where|as)|salvo\\s+(?:que|aviso|notificaci[o\u00f3]n)|a\\s+menos\\s+que|excepto\\s+(?:que|si))${R}[^.;!?\\n]{0,100}?${L}(?:(?:give|gives|given|deliver|delivers|delivered|send|sends|sent|provide|provides|provided|serve|serves|served|submit|submits|submitted|notify|notifies|notified|dar|d[e\u00e9]|da|enviar|env[i\u00ed]e|entregue|notifique|notifiquen|comunique|comuniquen|presente)\\s+(?:\\w+\\s+){0,4}?)?(?:notice|notif\\w*|written\\s+request|avis\\w*|preaviso|comunic\\w*)${R}`,
  'iu',
)
const RENEWAL_WORD_RE = new RegExp(
  `${L}(?:renew\\w*|auto-?renew\\w*|renovaci[o\u00f3]n\\w*|renovar\\w*|renovarse|pr[o\u00f3]rroga\\w*|prorrogar\\w*|(?:initial|current|then-current|existing)\\s+term|t[e\u00e9]rmino\\s+(?:inicial|vigente|actual))`,
  'iu',
)

// Notice-like acts: a notice, a notification, or a written request, or a cancel/opt-out act.
const DEADLINE_WORD_RE = new RegExp(
  `${L}(?:deadline|cut-?off|notice\\s+period|period\\s+of\\s+notice|prior\\s+notice|advance\\s+notice|plazo|fecha\\s+l[i\u00ed]mite|preaviso|antelaci[o\u00f3]n|anticipaci[o\u00f3]n)${R}`,
  'iu',
)
const TIMING_WORD_RE = new RegExp(
  `${L}(?:before|prior\\s+to|ahead\\s+of|no\\s+later\\s+than|at\\s+least|not\\s+less\\s+than|no\\s+fewer\\s+than|within|antes\\s+de|con\\s+(?:al\\s+menos\\s+)?\\d*\\s*\\p{L}*\\s*(?:anticipaci[o\u00f3]n|antelaci[o\u00f3]n)|a\\s+m[a\u00e1]s\\s+tardar|como\\s+m[i\u00ed]nimo|al\\s+menos)${R}`,
  'iu',
)
// A sentence that is about a change of price or fee, or a reminder, is not preventive evidence of its own.
export const PRICE_NOTICE_RE = new RegExp(
  `${L}(?:(?:notice|notif\\w*|inform\\w*|advise\\w*|avis\\w*|comunic\\w*)\\s+(?:to\\s+you\\s+)?(?:of|about|regarding|concerning|de|sobre)\\s+(?:any\\s+|an?\\s+|the\\s+|cualquier\\s+|un\\s+|el\\s+|los\\s+)?(?:(?:proposed|planned|upcoming|future|new|price|fee|rate|pricing|charge|tariff|tarifa|precio|cambios?)\\s+)*(?:price|fee|rate|pricing|charge|tariff|increase|change|changes|modification|precio|precios|tarifa|tarifas|cuota|cuotas|cargo|cargos|aumento|cambio|cambios|modificaci[o\u00f3]n)${R})|(?:price|fee|rate|pricing|tariff|precio|tarifa)\\s+(?:change|changes|increase|adjustment|cambios?|aumento|ajuste)`,
  'iu',
)
export const REMINDER_RE = new RegExp(
  `${L}(?:remind\\w*|reminder|recordatorio|recordar\\w*|(?:we|the\\s+\\w+|us)\\s+(?:will\\s+)?(?:send|email|notify|inform|tell)\\s+(?:you\\s+)?(?:\\w+\\s+){0,4}?(?:that|when|of|about)\\s+(?:your\\s+|the\\s+|it\\s+|this\\s+)?(?:\\w+\\s+){0,2}?(?:will\\s+)?(?:renew|is\\s+(?:about\\s+to|going\\s+to)\\s+renew|upcoming\\s+renewal|renewal\\s+is)|le\\s+(?:avisaremos|notificaremos|informaremos|recordaremos)\\s+(?:de|sobre|que)\\s+(?:la\\s+)?(?:pr[o\u00f3]xima\\s+)?(?:renovaci[o\u00f3]n|que\\s+se\\s+renovar))`,
  'iu',
)

// Modifying wording that explicitly changes a notice rule.
export const MODIFIER_RE = new RegExp(
  `${L}(?:notwithstanding|alternatively|in\\s+lieu\\s+of|instead(?:\\s+of)?|in\\s+place\\s+of|rather\\s+than|(?:is|are|shall\\s+be|will\\s+be|be)\\s+(?:hereby\\s+)?(?:extended|shortened|lengthened|increased|reduced|replaced|changed|modified|amended|adjusted|varied)|(?:replace|replaces|replaced|supersede|supersedes|superseded|override|overrides|overridden|modify|modifies|modified|amend|amends|amended|extend|extends|extended|shorten|shortens|shortened|lengthen|lengthens|lengthened)\\s+(?:the\\s+|that\\s+|such\\s+|this\\s+)?(?:\\w+\\s+){0,2}?(?:notice|deadline|period)|(?:longer|shorter|different|alternate|alternative|separate|special|extended|modified)\\s+(?:notice|deadline|period|time|window)|by\\s+way\\s+of\\s+exception|as\\s+an\\s+exception|no\\s+obstante|sin\\s+perjuicio\\s+de|en\\s+lugar\\s+d(?:e|el)|en\\s+vez\\s+d(?:e|el)|en\\s+sustituci[o\u00f3]n\\s+d(?:e|el)|por\\s+excepci[o\u00f3]n|(?:se\\s+)?(?:ampl[i\u00ed]a|ampliar[a\u00e1]|acorta|acortar[a\u00e1]|prolonga|prolongar[a\u00e1]|sustituye|sustituir[a\u00e1]|reemplaza|reemplazar[a\u00e1]|modifica|modificar[a\u00e1])\\w*|plazo\\s+(?:distinto|alternativo|diferente|especial|ampliado|reducido|mayor|menor)|(?:distinto|alternativo|diferente|especial|mayor|menor)\\s+plazo)${R}`,
  'iu',
)
// A reference back to the notice rule when the sentence does not restate it.
const ANAPHOR_RE = new RegExp(
  `${L}(?:such\\s+(?:notice|deadline|period)|that\\s+(?:notice|deadline|period)|the\\s+(?:foregoing|aforementioned|above|preceding|same)(?:\\s+(?:notice|deadline|period))?|(?:the\\s+)?(?:notice|deadline|period)\\s+(?:above|described\\s+above|stated\\s+above|referred\\s+to\\s+above|in\\s+the\\s+preceding\\s+sentence)|(?:the\\s+|that\\s+|such\\s+|this\\s+)?(?:notice|deadline)\\s+period|dicho\\s+(?:aviso|plazo|preaviso)|el\\s+(?:aviso|plazo|preaviso)\\s+(?:anterior|indicado|mencionado|previsto)|lo\\s+anterior|el\\s+plazo\\s+anterior)${R}`,
  'iu',
)

export interface RenewalNoticeEvidence {
  /** Exact slice of the sentence that makes it Termination evidence. */
  readonly literal: string
  /** Offsets inside the sentence text (UTF-16). */
  readonly start: number
  readonly end: number
  readonly kind: 'operative' | 'alternate-deadline'
  /** Index of the sentence (in the order given to renewalNoticeEvidence) that holds the evidence. */
  readonly sentence?: number
  /**
   * Alternate deadlines only: the evidence is tied to a rule that precedes it in the same document (an earlier
   * sentence of the passage, or the preceding paragraph), not only to wording inside its own sentence.
   */
  readonly anchored?: boolean
}

const NOTICE_ACT_RE = new RegExp(
  `${L}(?:notice|notif\\w*|inform\\w*|written\\s+request|request|avis\\w*|preaviso|comunic\\w*|solicit\\w*)${R}`,
  'iu',
)

/** Preventive wording of a sentence, as exact literals with sentence offsets, after the denial test. */
function preventiveMatches(sentence: string): { literal: string; start: number; end: number }[] {
  const out: { literal: string; start: number; end: number }[] = []
  const denied = (at: number, selfNegated: boolean): boolean => {
    if (selfNegated) return false
    const clauseBefore = sentence.slice(Math.max(0, at - 50), at).replace(/^[\s\S]*[;:,(]\s*/u, '')
    return DENIED_BEFORE.test(clauseBefore)
  }
  for (const m of sentence.matchAll(PREVENT_RE)) {
    const at = m.index ?? 0
    if (denied(at, SELF_NEGATED.test(m[0]))) continue
    if (isIllustrativeRenewalLabel(sentence, at, at + m[0].length)) continue
    out.push({ literal: m[0], start: at, end: at + m[0].length })
  }
  // Stopping the next period needs a notice act in the sentence; a price or fee notice is not one.
  if (NOTICE_ACT_RE.test(sentence)) {
    for (const m of sentence.matchAll(PERIOD_STOP_RE)) {
      const at = m.index ?? 0
      if (denied(at, PERIOD_STOP_SELF_NEGATED.test(m[0]))) continue
      if (isIllustrativeRenewalLabel(sentence, at, at + m[0].length)) continue
      out.push({ literal: m[0], start: at, end: at + m[0].length })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** True when the sentence only announces a coming renewal or a price/fee change and nothing preventive. */
export function isRenewalAnnouncementOnly(sentence: string): boolean {
  if (preventiveMatches(sentence).length > 0 || UNLESS_NOTICE_RE.test(sentence)) return false
  return REMINDER_RE.test(sentence) || PRICE_NOTICE_RE.test(sentence)
}

/**
 * Whether the sentence is an operative notice that prevents renewal: preventive renewal wording together with
 * a notice act, a notice timing or a deadline, or a bare cancel/opt-out act, or an unless-notice condition on
 * the renewal. Returns the evidence slices (first preventive phrase, or the unless-notice wording).
 */
export function operativeRenewalNotice(sentence: string): RenewalNoticeEvidence[] {
  const out: RenewalNoticeEvidence[] = []
  const prevent = preventiveMatches(sentence)
  if (prevent.length > 0) {
    const first = prevent[0]
    out.push({ literal: first.literal, start: first.start, end: first.end, kind: 'operative' })
    return out
  }
  const unless = UNLESS_NOTICE_RE.exec(sentence)
  if (unless !== null && RENEWAL_WORD_RE.test(sentence) && NOTICE_ACT_RE.test(unless[0]) && !PRICE_NOTICE_RE.test(sentence) && !REMINDER_RE.test(sentence)) {
    const at = unless.index
    out.push({ literal: unless[0], start: at, end: at + unless[0].length, kind: 'operative' })
  }
  return out
}

// A period that continues on its own unless a notice is given ("rolls over unless the renter gives notice").
const CONTINUES_RE = new RegExp(
  `${L}(?:roll(?:s|ed|ing)?\\s+over|renew\\w*|continu\\w*|extend\\w*|automatic\\w*|carr(?:y|ies|ied)\\s+(?:over|forward)|prorrog\\w*)${R}`,
  'iu',
)
/** A sentence that states a default continuation and the notice that stops it: a standard notice rule. */
export function continuesUnlessNotice(sentence: string): boolean {
  return UNLESS_NOTICE_RE.test(sentence) && CONTINUES_RE.test(sentence) && !PRICE_NOTICE_RE.test(sentence) && !REMINDER_RE.test(sentence)
}

// ─── Durations (used only to ground a replacement of the standard deadline of the preceding paragraph) ───

export interface Duration {
  readonly start: number
  readonly end: number
  /** Length in hours, with `kind` separating calendar time from business/working days. */
  readonly hours: number
  readonly kind: 'calendar' | 'business'
}
const WORD_VALUE: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15,
  twenty: 20, thirty: 30, forty: 40, sixty: 60, ninety: 90,
  uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12,
  quince: 15, veinte: 20, treinta: 30, cuarenta: 40, sesenta: 60, noventa: 90,
}
const UNIT_HOURS: readonly [RegExp, number][] = [
  [/^(?:hours?|horas?)$/i, 1],
  [/^(?:days?|d[i\u00ed]as?)$/i, 24],
  [/^(?:weeks?|semanas?)$/i, 168],
  [/^(?:months?|meses|mes)$/i, 720],
  [/^(?:years?|a[\u00f1n]os?)$/i, 8760],
]
const DURATION_RE = new RegExp(`${L}(${NUMBER_WORD})\\s*(?:\\(\\s*\\d+\\s*\\)\\s*)?-?\\s*(${TIME_UNIT})${R}`, 'giu')

export function durationsOf(text: string): Duration[] {
  const out: Duration[] = []
  for (const m of text.matchAll(DURATION_RE)) {
    const value = /^\d+$/.test(m[1]) ? Number(m[1]) : WORD_VALUE[m[1].toLowerCase()]
    const unitWord = m[2].replace(/^(?:calendar|business|working)\s+/i, '')
    const unit = UNIT_HOURS.find(([re]) => re.test(unitWord))
    if (value === undefined || unit === undefined) continue
    const at = m.index ?? 0
    out.push({ start: at, end: at + m[0].length, hours: value * unit[1], kind: /^(?:business|working)/i.test(m[2]) ? 'business' : 'calendar' })
  }
  return out
}

const DURATION_PATTERN = `${NUMBER_WORD}\\s*(?:\\(\\s*\\d+\\s*\\)\\s*)?-?\\s*${TIME_UNIT}`
// A duration the sentence names as the one being replaced: "instead of the 60 days", "reduced from 60 days to 30".
export const REPLACED_RE = new RegExp(
  `${L}(?:(?:instead\\s+of|in\\s+lieu\\s+of|in\\s+place\\s+of|rather\\s+than|replac\\w+|supersed\\w+|en\\s+lugar\\s+d(?:e|el)|en\\s+vez\\s+d(?:e|el)|sustitu\\w+|reemplaz\\w+)\\s+(?:(?:the|such|that|this|el|la|dicho)\\s+)?(?:[\\p{L}-]+\\s+){0,3}?|(?:from|de)\\s+)(${DURATION_PATTERN})`,
  'giu',
)
const STANDARD_WORD_RE = new RegExp(`${L}(?:standard|general|ordinary|usual|regular|default|normal|est[a\\u00e1]ndar|general|ordinario|habitual)\\s+(?:${DURATION_PATTERN}\\s+)?(?:notice|deadline|period|plazo|aviso|preaviso)${R}`, 'iu')
export const DURATION_CONTEXT_RE = new RegExp(
  `${L}(?:before|prior\\s+to|ahead\\s+of|in\\s+advance|no\\s+later\\s+than|at\\s+least|not\\s+less\\s+than|no\\s+fewer\\s+than|within|notice|antes|antelaci[o\\u00f3]n|anticipaci[o\\u00f3]n|preaviso)${R}`,
  'iu',
)

/**
 * The standard notice deadline(s) a paragraph establishes: durations of its sentences that are operative
 * renewal-preventing notices. When a sentence names several durations, only those next to notice timing
 * wording count; nothing is established if that is still not a single clear value per sentence.
 */
export function standardNoticeDeadlines(paragraphSentences: readonly { text: string }[]): readonly Duration[] {
  const out: Duration[] = []
  for (const s of paragraphSentences) {
    if (operativeRenewalNotice(s.text).length === 0 && !continuesUnlessNotice(s.text)) continue
    const all = durationsOf(s.text)
    const near = all.filter((d) => DURATION_CONTEXT_RE.test(s.text.slice(Math.max(0, d.start - 30), d.end + 30)))
    const chosen = all.length === 1 ? all : near
    if (chosen.length === 1) out.push(chosen[0])
  }
  return out
}

/**
 * Cross-paragraph rule: a shorter scoped deadline that replaces the standard deadline of the immediately
 * preceding paragraph. Needs an explicit modifier, a notice/deadline word, a reference to the renewal or
 * notice rule (renewal word, "such notice", "standard notice"), a new duration that is shorter than every
 * standard duration in a comparable unit, and, when the sentence names the replaced duration, agreement
 * of that duration with a standard one.
 */
function replacesStandardDeadline(sentence: string, standard: readonly Duration[]): boolean {
  if (standard.length === 0) return false
  if (PRICE_NOTICE_RE.test(sentence) || REMINDER_RE.test(sentence)) return false
  if (!(hasNoticeWord(sentence) || DEADLINE_WORD_RE.test(sentence))) return false
  if (!(RENEWAL_WORD_RE.test(sentence) || ANAPHOR_RE.test(sentence) || STANDARD_WORD_RE.test(sentence) || preventiveMatches(sentence).length > 0)) return false
  const all = durationsOf(sentence)
  const replaced = [...sentence.matchAll(REPLACED_RE)].flatMap((m) => {
    const lit = m[1]
    const from = (m.index ?? 0) + m[0].length - lit.length
    return durationsOf(sentence).filter((d) => d.start >= from && d.end <= from + lit.length)
  })
  const isReplaced = (d: Duration): boolean => replaced.some((r) => r.start === d.start)
  const fresh = all.filter((d) => !isReplaced(d))
  if (fresh.length !== 1) return false
  const next = fresh[0]
  const comparable = standard.every((d) => d.kind === next.kind)
  if (!comparable || !standard.every((d) => next.hours < d.hours)) return false
  return replaced.every((r) => standard.some((d) => d.kind === r.kind && d.hours === r.hours))
}

/**
 * Alternate notice deadline: the sentence changes the notice period or deadline with explicit modifying wording
 * and a time quantity, and the renewal rule it changes is identifiable. `earlierOperative` states that an
 * earlier sentence of the same passage is an operative renewal-preventing notice. `priorStandard` holds the
 * standard deadline(s) of the immediately preceding paragraph of the same source, when there is one.
 */
export function alternateNoticeDeadline(
  sentence: string,
  earlierOperative: boolean,
  priorStandard: readonly Duration[] = [],
  earlierStandard: readonly Duration[] = [],
): RenewalNoticeEvidence[] {
  const modifier = MODIFIER_RE.exec(sentence)
  if (modifier === null) return []
  if (!hasTimeQuantity(sentence)) return []
  if (!(hasNoticeWord(sentence) || DEADLINE_WORD_RE.test(sentence) || TIMING_WORD_RE.test(sentence))) return []
  const selfContained = preventiveMatches(sentence).length > 0 || (UNLESS_NOTICE_RE.test(sentence) && RENEWAL_WORD_RE.test(sentence))
  const viaEarlier = earlierOperative && (RENEWAL_WORD_RE.test(sentence) || ANAPHOR_RE.test(sentence)) && !PRICE_NOTICE_RE.test(sentence) && !REMINDER_RE.test(sentence)
  const viaPrevious = !earlierOperative && replacesStandardDeadline(sentence, priorStandard)
  if (!selfContained && !viaEarlier && !viaPrevious) return []
  const anchored = viaEarlier || viaPrevious || replacesStandardDeadline(sentence, [...priorStandard, ...earlierStandard])
  const at = modifier.index
  return [{ literal: modifier[0], start: at, end: at + modifier[0].length, kind: 'alternate-deadline', anchored }]
}

/**
 * Termination evidence of a passage's sentences, in order: operative renewal-preventing notices and alternate
 * notice deadlines that modify one. Literals are exact slices of the sentence texts. `previous` is the
 * immediately preceding paragraph of the same source (never another document); only its standard deadline
 * is used and nothing in it is reported.
 */
export function renewalNoticeEvidence(sentences: readonly { text: string }[], previous: readonly { text: string }[] = []): RenewalNoticeEvidence[] {
  const out: RenewalNoticeEvidence[] = []
  const priorStandard = standardNoticeDeadlines(previous)
  let earlierOperative = false
  const earlier: { text: string }[] = []
  sentences.forEach((s, sentence) => {
    const operative = operativeRenewalNotice(s.text)
    const alternate = alternateNoticeDeadline(s.text, earlierOperative, priorStandard, standardNoticeDeadlines(earlier))
    earlier.push(s)
    out.push(...[...operative, ...alternate].map((e) => ({ ...e, sentence })))
    if (operative.length > 0) earlierOperative = true
  })
  return out
}

// A sentence whose subject is narrowed by a restrictive phrase before the modal verb: "A <noun> assigned to ...
// may ...", "Any <noun> who ... shall ...". Generic structure only: a determiner, a head word, then a participle
// or relative marker, then the modal. No particular role or subject word is listed.
const RESTRICTED_SUBJECT_RE = new RegExp(
  `^[\\s("'\u201c]*(?:an?|any|each|every|the|those|all|these)\\s+(?:[\\p{L}\\p{N}'\\u2019-]+\\s+){0,3}?[\\p{L}\\p{N}'\\u2019-]+\\s+(?:(?:who|whom|whose|that|which|where|with|having|holding)|[\\p{L}]{3,}(?:ed|en|ing))\\s+(?:[\\p{L}\\p{N}'\\u2019,-]+\\s+){0,10}?(?:may|can|shall|must|will|should|could)${R}`,
  'iu',
)
/** True when the sentence's grammatical subject is narrowed by a restrictive phrase (a scoped subject). */
export function hasRestrictedSubject(sentence: string): boolean {
  return RESTRICTED_SUBJECT_RE.test(sentence)
}
