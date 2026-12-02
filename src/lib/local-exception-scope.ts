/**
 * local-exception-scope.ts — local check for a favorable exception that the source makes depend on
 * several cumulative conditions (plan type, acquisition channel, elapsed days from an event).
 *
 * SCOPE: conservative pattern reading of original passages. It is NOT a semantic or legal reading.
 * It reports a case only when ONE passage contains (a) a favorable exception (fee waiver, refund,
 * credit, "no charge" and similar), (b) a positive conditional marker, and (c) exactly one plan type,
 * exactly one acquisition channel and exactly one "within N days of EVENT" limit, with no
 * alternatives ("or") and no "unless". Anything it cannot parse is skipped, never guessed.
 *
 * The reader's optional intent text is DATA that the reader wrote. It is never contract evidence.
 * `compareDeclaredFacts` only compares explicit, affirmative, first-person statements with the quoted
 * conditions. It never grants the benefit, never infers dates, time zones, start events or law.
 *
 * Pure and synchronous: no network, no storage. Passage texts are never altered or translated.
 */

import { sentencesOf, type LocalReadPassage } from './local-read'

// ─── Types ───────────────────────────────────────────────────────────────────

export type PlanKind = 'annual' | 'monthly' | 'quarterly' | 'weekly'
export type DayKind = 'calendar' | 'business' | 'unspecified'

/** Offsets inside `passage.text` (UTF-16, end exclusive). */
export interface ExceptionSpan {
  readonly start: number
  readonly end: number
}

export interface ExceptionPlan {
  readonly kind: PlanKind
  readonly span: ExceptionSpan
}

export interface ExceptionChannel {
  /** Normalised content words of the channel phrase (comparison only, never shown). */
  readonly tokens: readonly string[]
  /** From the acquisition verb to the end of the channel phrase. */
  readonly span: ExceptionSpan
}

export interface ExceptionDays {
  readonly limit: number
  readonly dayKind: DayKind
  readonly eventTokens: readonly string[]
  /** The whole limit expression, from "within" to the end of the event phrase. */
  readonly span: ExceptionSpan
  /** Only the event phrase. */
  readonly event: ExceptionSpan
}

export interface ExceptionOrdinary {
  readonly passage: LocalReadPassage
  readonly start: number
  readonly end: number
}

export interface LocalException {
  readonly key: string
  readonly passage: LocalReadPassage
  /** The exception sentence plus its directly attached continuation sentences. */
  readonly group: ExceptionSpan
  /** The favorable-exception wording, quoted exactly. */
  readonly trigger: ExceptionSpan
  /** The source wording looks discretionary ("may", "podrá"), not an obligation. */
  readonly discretionary: boolean
  readonly plan: ExceptionPlan
  readonly channel: ExceptionChannel
  readonly days: ExceptionDays
  readonly ordinary?: ExceptionOrdinary
}

export interface LocalExceptionResult {
  readonly exceptions: readonly LocalException[]
  /** An analysis limit was reached (too many cases or a passage was too long to scan). */
  readonly limited: boolean
}

export type FactStatus = 'consistent' | 'conflict' | 'unknown' | 'unclear'
export type FactReason = 'missing' | 'multiple' | 'unit' | 'event' | 'partial'

export interface FactCheck {
  readonly status: FactStatus
  readonly reason?: FactReason
  /** Exact slices of the reader's own text that were used (empty when none). */
  readonly declared: readonly string[]
}

export type ExceptionOutcome = 'not-provided' | 'consistent' | 'contradicted' | 'incomplete'

export interface ExceptionComparison {
  readonly outcome: ExceptionOutcome
  readonly plan: FactCheck
  readonly channel: FactCheck
  readonly days: FactCheck
  /** Exact reader clauses that mention a fact but were not taken as one (negated, hypothetical...). */
  readonly ignored: readonly string[]
  /** Only the first characters of the intent were read. */
  readonly truncated: boolean
}

export const MAX_EXCEPTIONS = 4
export const MAX_INTENT_CHARS = 4000
const MAX_PASSAGE_CHARS = 30000
const MAX_GROUP_SENTENCES = 5

// ─── Shared text helpers ─────────────────────────────────────────────────────

const L = '(?<![\\p{L}\\p{N}])'
const R = '(?![\\p{L}\\p{N}])'
const TOKEN = '[^\\s,;:.()\\[\\]]+'

function fold(s: string): string {
  return s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase()
}

const NUM_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fourteen: 14, fifteen: 15, twenty: 20, thirty: 30, forty: 40, sixty: 60, ninety: 90,
  uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12,
  catorce: 14, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, sesenta: 60, noventa: 90,
}

const STOP = new Set([
  'the', 'a', 'an', 'our', 'your', 'its', 'their', 'my', 'this', 'that', 'these', 'official', 'of', 'de', 'del', 'la', 'el', 'los', 'las',
  'un', 'una', 'su', 'sus', 'mi', 'tu', 'nuestro', 'nuestra', 'oficial', 'date', 'fecha', 'day', 'dia', 'dias', 'days', 'on', 'in', 'at',
  'from', 'through', 'via', 'by', 'to', 'en', 'con', 'por', 'para', 'and', 'y', 'or', 'o', 's', 'we', 'you', 'up', 'when', 'moment',
  'momento', 'time',
])

const CANON: Readonly<Record<string, string>> = {
  site: 'website', sitio: 'website', web: 'website', website: 'website', webpage: 'website', pagina: 'website', online: 'website',
  app: 'app', application: 'app', aplicacion: 'app', tienda: 'store', shop: 'store', store: 'store',
  revendedor: 'reseller', distribuidor: 'reseller', reseller: 'reseller', distributor: 'reseller',
  socio: 'partner', partner: 'partner',
  purchase: 'purchase', purchased: 'purchase', purchasing: 'purchase', buy: 'purchase', buying: 'purchase', bought: 'purchase',
  compra: 'purchase', comprar: 'purchase', compre: 'purchase', comprado: 'purchase',
  activation: 'activation', activated: 'activation', activate: 'activation', activacion: 'activation', activado: 'activation',
  sign: 'signup', signup: 'signup', signed: 'signup', registration: 'signup', registro: 'signup', enrollment: 'signup', enrolment: 'signup',
  subscription: 'subscription', subscribed: 'subscription', suscripcion: 'subscription',
  renewal: 'renewal', renewed: 'renewal', renew: 'renewal', renovacion: 'renewal', renovado: 'renewal',
  contratacion: 'contracting', contratar: 'contracting', contrate: 'contracting', contrataste: 'contracting',
  contratamos: 'contracting', contratado: 'contracting', contratada: 'contracting',
  delivery: 'delivery', entrega: 'delivery', order: 'order', pedido: 'order', orden: 'order',
}

/** Words that, alone, do not name a channel ("in writing", "in the event of"). */
const BAD_CHANNEL = new Set(['writing', 'notice', 'request', 'advance', 'full', 'cash', 'person', 'event', 'case', 'accordance', 'addition', 'connection', 'respect', 'point', 'period', 'effect'])
const DETERMINERS = new Set(['the', 'a', 'an', 'our', 'your', 'their', 'its', 'this', 'la', 'el', 'los', 'las', 'un', 'una', 'nuestro', 'nuestra', 'su', 'tu'])
const CUT = new Set([
  'and', 'or', 'but', 'y', 'o', 'pero', 'after', 'since', 'within', 'which', 'that', 'because', 'for', 'to', 'when', 'if', 'si', 'cuando',
  'que', 'para', 'porque', 'despues', 'hace', 'dentro', 'with', 'using', 'by', 'on', 'in', 'at', 'you', 'we', 'your', 'usted', 'nosotros',
])
const MONTHS = new Set([
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'setiembre', 'octubre', 'noviembre', 'diciembre',
])
const DAYWORDS = new Set([
  'today', 'yesterday', 'tomorrow', 'hoy', 'ayer', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo',
])

function tokensOf(s: string): string[] {
  const out = new Set<string>()
  for (const raw of fold(s).replace(/['\u2019]s(?![\p{L}])/gu, '').split(/[^\p{L}\p{N}]+/u)) {
    if (raw === '' || STOP.has(raw)) continue
    const singular = raw.length > 3 && raw.endsWith('s') ? raw.slice(0, -1) : raw
    out.add(CANON[raw] ?? CANON[singular] ?? singular)
  }
  return [...out].sort()
}

/** Cut a captured phrase at the first stop word, digit or month after its first token. */
function cutPhrase(raw: string): number | null {
  let last = 0
  let i = 0
  for (const m of raw.matchAll(/\S+/g)) {
    const tok = m[0]
    const f = fold(tok).replace(/[^\p{L}\p{N}]/gu, '')
    if (i === 0 && (/\d/.test(f) || MONTHS.has(f) || DAYWORDS.has(f))) return null
    if (i > 0 && (CUT.has(f) || /\d/.test(f) || MONTHS.has(f))) break
    last = (m.index ?? 0) + tok.length
    i += 1
  }
  return i === 0 ? null : last
}

const NEG_BEFORE = /(?:^|[^\p{L}])(?:not|no|non|never|without|other\s+than|except|excluding|sin|salvo|excepto|distinto\s+de|ni)\s+(?:\p{L}+\s+){0,2}$/iu

function negatedBefore(text: string, index: number): boolean {
  return NEG_BEFORE.test(text.slice(Math.max(0, index - 28), index))
}

// ─── Plan type ───────────────────────────────────────────────────────────────

const KINDS = 'annual|yearly|anual(?:es)?|monthly|mensual(?:es)?|quarterly|trimestral(?:es)?|weekly|semanal(?:es)?'
const PLAN_NOUN =
  'plans?|planes|subscriptions?|subscribers?|memberships?|contracts?|terms?|billing|licen[sc]es?|suscripci(?:[o\u00f3]n|ones)|suscriptor(?:es)?|membres[i\u00ed]as?|contratos?|licencias?|facturaci[o\u00f3]n'
const NOT_PREFIXED = '(?<!semi-?)(?<!bi-?)'
const PLAN_RES: readonly RegExp[] = [
  new RegExp(`${L}${NOT_PREFIXED}(?<k>${KINDS})${R}(?:[\\s-]+\\p{L}+){0,1}?[\\s-]+(?:${PLAN_NOUN})${R}`, 'giu'),
  new RegExp(`${L}(?:${PLAN_NOUN})${R}(?:\\s+\\p{L}+){0,2}?\\s+${NOT_PREFIXED}(?<k>${KINDS})${R}`, 'giu'),
  new RegExp(
    `${L}(?:pay(?:s|ing)?|paid|billed|charged|subscribed|pago|pagu[e\u00e9]|cobr\\p{L}*|suscrib\\p{L}*)${R}[^.;:\\n]{0,30}?${L}(?<k>annually|yearly|monthly|quarterly|weekly|anualmente|mensualmente|trimestralmente|semanalmente)${R}`,
    'giu',
  ),
]

function planKindOf(word: string): PlanKind | null {
  const w = fold(word)
  if (w.startsWith('annual') || w.startsWith('year') || w.startsWith('anual')) return 'annual'
  if (w.startsWith('month') || w.startsWith('mensual')) return 'monthly'
  if (w.startsWith('quarter') || w.startsWith('trimes')) return 'quarterly'
  if (w.startsWith('week') || w.startsWith('seman')) return 'weekly'
  return null
}

interface PlanHit {
  readonly kind: PlanKind
  readonly start: number
  readonly end: number
}

function findPlans(text: string): PlanHit[] {
  const out: PlanHit[] = []
  for (const re of PLAN_RES) {
    for (const m of text.matchAll(re)) {
      const kind = planKindOf(m.groups?.k ?? '')
      if (kind === null) continue
      const start = m.index ?? 0
      out.push({ kind, start, end: start + m[0].length })
    }
  }
  return out
}

// ─── Acquisition channel ─────────────────────────────────────────────────────

const CHANNEL_RE = new RegExp(
  `${L}(?:purchas|bought|buy|sign(?:ed|s|ing)?\\s+up|subscrib|acquir|regist|enrol|order|activat|joined|got|compr|adquir|contrat|suscrib|obtuv|obten)\\p{L}*${R}[^.;:,\\n]{0,40}?${L}(?<prep>through|via|from|on|at|in|a\\s+trav[e\u00e9]s\\s+del?|mediante|desde|en)${R}[ \\t]+(?<ch>(?:${TOKEN}[ \\t]*){1,7})`,
  'giu',
)

/**
 * Spanish "contratado por el portal web". "por" also introduces the agent of a passive verb
 * ("contratado por mi amigo"), so it is read as a channel only when a determiner follows AND the
 * phrase names a channel noun (portal, web, app, store, platform). It is a separate pattern so it
 * can never consume text that the main pattern would read ("por un año en la tienda").
 */
const CHANNEL_POR_RE = new RegExp(
  `${L}(?:compr|adquir|contrat|suscrib|obtuv|obten|regist|activ)\\p{L}*${R}(?:(?!${L}por${R})[^.;:,\\n]){0,40}?${L}por${R}[ \\t]+(?<ch>(?:${TOKEN}[ \\t]*){1,7})`,
  'giu',
)
const POR_CHANNEL_NOUNS = new Set(['portal', 'website', 'app', 'store', 'platform', 'plataforma'])

interface ChannelHit {
  readonly start: number
  readonly end: number
  readonly tokens: readonly string[]
}

function findPorChannels(text: string): ChannelHit[] {
  const out: ChannelHit[] = []
  for (const m of text.matchAll(CHANNEL_POR_RE)) {
    const ch = m.groups?.ch ?? ''
    const cut = cutPhrase(ch)
    if (cut === null) continue
    const phrase = ch.slice(0, cut)
    const first = phrase.split(/\s+/)[0] ?? ''
    if (!DETERMINERS.has(fold(first))) continue
    const tokens = tokensOf(phrase)
    if (!tokens.some((t) => POR_CHANNEL_NOUNS.has(t))) continue
    const index = m.index ?? 0
    const chStart = index + m[0].length - ch.length
    out.push({ start: index, end: chStart + cut, tokens })
  }
  return out
}

function findChannels(text: string): ChannelHit[] {
  const out: ChannelHit[] = findPorChannels(text)
  for (const m of text.matchAll(CHANNEL_RE)) {
    const ch = m.groups?.ch ?? ''
    const prep = fold(m.groups?.prep ?? '')
    const cut = cutPhrase(ch)
    if (cut === null) continue
    const phrase = ch.slice(0, cut)
    const first = phrase.split(/\s+/)[0] ?? ''
    if ((prep === 'on' || prep === 'in' || prep === 'at' || prep === 'en') && !DETERMINERS.has(fold(first)) && !/^\p{Lu}/u.test(first)) continue
    const tokens = tokensOf(phrase)
    if (tokens.length === 0 || tokens.every((t) => BAD_CHANNEL.has(t))) continue
    const index = m.index ?? 0
    const chStart = index + m[0].length - ch.length
    out.push({ start: index, end: chStart + cut, tokens })
  }
  return out
}

// ─── Elapsed-day limit ───────────────────────────────────────────────────────

const NUM_ALT = `\\d{1,4}|${Object.keys(NUM_WORDS).join('|')}`
const KIND_WORD = '(?:calendar|business|working|natural(?:es)?|h[a\u00e1]biles|laborables|corridos)'
const DAYS_CORE = `${L}(?<n>${NUM_ALT})${R}\\s*(?:\\(\\s*(?<p>\\d{1,4})\\s*\\)\\s*)?(?:-\\s*)?(?:(?<k1>${KIND_WORD})\\s+)?(?:days?|d[i\u00ed]as?)${R}(?:\\s+(?<k2>${KIND_WORD}))?`
const EVENT = `(?<ev>(?:${TOKEN}[ \\t]*){1,9})`

const LIMIT_RE = new RegExp(
  `${L}(?:within|no\\s+later\\s+than|not\\s+later\\s+than|not\\s+more\\s+than|up\\s+to|dentro\\s+de(?:\\s+los|\\s+las)?|en\\s+un\\s+plazo\\s+de|a\\s+m[a\u00e1]s\\s+tardar(?:\\s+en)?)\\s+(?:the\\s+(?:first|next)\\s+|los\\s+|las\\s+)?${DAYS_CORE}\\s+(?:(?:calendar|following|natural(?:es)?|siguientes?)\\s+)?(?:after|of|from|following|since|de|desde|despu[e\u00e9]s\\s+de|a\\s+partir\\s+de|contados?\\s+(?:a\\s+partir\\s+de|desde)|siguientes?\\s+a|posteriores?\\s+a|tras)\\s+${EVENT}`,
  'giu',
)

const USER_DAYS_RE = new RegExp(
  `${DAYS_CORE}\\s+(?:after|since|from|following|desde|despu[e\u00e9]s\\s+de|tras|a\\s+partir\\s+de)\\s+${EVENT}`,
  'giu',
)

const INEXACT_BEFORE =
  /(?:within|up\s+to|hasta|dentro\s+de|at\s+least|al\s+menos|more\s+than|m[a\u00e1]s\s+de|over|less\s+than|menos\s+de|about|around|approximately|aprox\p{L}*|almost|nearly|casi|cerca\s+de|maximum|m[a\u00e1]ximo|under|m[i\u00ed]nimo|minimum|roughly|some)\s*$/iu

function dayNumber(g: Record<string, string | undefined>): number | null {
  const raw = g.n ?? ''
  const v = /^\d+$/.test(raw) ? Number(raw) : NUM_WORDS[fold(raw)]
  if (v === undefined || !Number.isFinite(v)) return null
  if (g.p !== undefined && Number(g.p) !== v) return null
  return v
}

function dayKindOf(g: Record<string, string | undefined>): DayKind {
  const k = fold(`${g.k1 ?? ''} ${g.k2 ?? ''}`)
  if (/business|working|habil|laborabl/.test(k)) return 'business'
  if (/calendar|natural|corrid/.test(k)) return 'calendar'
  return 'unspecified'
}

interface DaysHit {
  readonly n: number
  readonly dayKind: DayKind
  readonly eventTokens: readonly string[]
  readonly start: number
  readonly end: number
  readonly eventStart: number
  readonly eventEnd: number
}

function daysFrom(text: string, re: RegExp, checkInexact: boolean): DaysHit[] {
  const out: DaysHit[] = []
  for (const m of text.matchAll(re)) {
    const g = (m.groups ?? {}) as Record<string, string | undefined>
    const n = dayNumber(g)
    const ev = g.ev ?? ''
    const cut = cutPhrase(ev)
    if (n === null || cut === null) continue
    const index = m.index ?? 0
    if (checkInexact) {
      const before = text.slice(Math.max(0, index - 18), index)
      if (INEXACT_BEFORE.test(before) || /[$\u20ac\u00a3\d.,]\s*$/.test(before)) continue
    }
    const eventTokens = tokensOf(ev.slice(0, cut))
    if (eventTokens.length === 0) continue
    const eventStart = index + m[0].length - ev.length
    out.push({ n, dayKind: dayKindOf(g), eventTokens, start: index, end: eventStart + cut, eventStart, eventEnd: eventStart + cut })
  }
  return out
}

// ─── Source side: find the exception groups ──────────────────────────────────

const L0 = '(?<![\\p{L}\\p{N}])'
const TRIGGER_RES: readonly RegExp[] = [
  new RegExp(`${L0}(?:waive[ds]?|waiving|waiver\\s+of)${R}`, 'iu'),
  new RegExp(`${L0}(?:refund(?:s|ed)?|reimburs\\p{L}*|credited|forgiven|forgive[sd]?|reversed)${R}`, 'iu'),
  new RegExp(`${L0}(?:exempt\\p{L}*|exim(?:e|en|ir|iremos|ir[a\u00e1]n?|iendo|ido|ida|idos|idas|imos|an?|[i\u00ed]a|[i\u00ed]an)|condon\\p{L}*|exonera\\p{L}*|reembols\\p{L}*|reintegr\\p{L}*|bonific\\p{L}*)${R}`, 'iu'),
  new RegExp(`${L0}(?:no\\s+(?:fee|charge|cost)s?|free\\s+of\\s+charge|at\\s+no\\s+(?:cost|charge)|without\\s+(?:any\\s+)?(?:fee|charge|cost|penalty)s?)${R}`, 'iu'),
  new RegExp(`${L0}(?:not\\s+be\\s+(?:charged|billed)|sin\\s+(?:costo|cargo|penalizaci[o\u00f3]n)|no\\s+se\\s+(?:cobrar|cargar)\\p{L}*)`, 'iu'),
]
/** Only verb-like triggers (indexes 0..2) are cancelled by a negation right before them. */
const VERB_TRIGGER_COUNT = 3
const NEGATOR_BEFORE_TRIGGER = /(?:^|[^\p{L}])(?:no|not|non|never|sin|nunca)[-\s]*$/iu
const USER_WAIVES = /(?:you|your|customer|user|subscriber|usted|t\u00fa)\s+(?:(?:hereby|expressly|irrevocably)\s+)*$/iu
const WAIVED_RIGHTS = /^\s*(?:any|all|your|the|todo|sus)?\s*(?:right|claim|objection|jury|class|immunity|derecho)/iu
const COND_MARK =
  /(?<![\p{L}\p{N}])(?:if|provided\s+that|provided|only\s+if|only\s+when|when|as\s+long\s+as|so\s+long\s+as|on\s+condition|conditional\s+on|subject\s+to|siempre\s+que|siempre\s+y\s+cuando|solo\s+si|s[o\u00f3]lo\s+si|cuando|en\s+caso\s+de\s+que|a\s+condici[o\u00f3]n\s+de\s+que)(?![\p{L}\p{N}])/iu
const UNLESS = /(?<![\p{L}\p{N}])(?:unless|a\s+menos\s+que|salvo\s+que)(?![\p{L}\p{N}])/iu
const DISJUNCTION =
  /(?<![\p{L}\p{N}])(?:or|o|u|and\/or|y\/o|either|alternatively|o\s+bien|cualquiera\s+de|any\s+of|any\s+one)(?![\p{L}\p{N}])/iu
const DISCRETION = /(?<![\p{L}\p{N}])(?:may|might|could|sole\s+discretion|our\s+discretion|podr[a\u00e1]|podremos|discreci[o\u00f3]n)(?![\p{L}\p{N}])/iu
const CONT_START = /^(?:[(\[]?[a-z0-9]{1,3}[)\]]\s|[-\u2022*\u2013\u2014]\s|(?:and|y|plus|adem[a\u00e1]s)(?![\p{L}])|\p{Ll})/u
const OPEN_END = /[:;,]\s*$/
const ORDINARY_RE =
  /non-?\s*refundable|not\s+refundable|(?:will|shall|must)\s+(?:be\s+)?(?:charged|paid|billed|retained)|(?:is|are)\s+(?:charged|payable|due|owed)|payable|no\s+(?:refunds?|credits?)|not\s+(?:be\s+)?refunded|forfeit|no\s+reembols|no\s+(?:es|son|ser[a\u00e1]n?)\s+reembolsable|se\s+cobrar|se\s+cobra|ser[a\u00e1]\s+cobrad|deber[a\u00e1]\s+pagar|ser[a\u00e1]\s+pagader/iu
const GENERIC = new Set(['plan', 'annual', 'monthly', 'quarterly', 'weekly', 'purchase', 'cancel', 'cancellation', 'website', 'app', 'customer', 'account', 'service', 'agreement', 'terms', 'order', 'subscription'])

function findTrigger(sentence: string): ExceptionSpan | null {
  for (let t = 0; t < TRIGGER_RES.length; t += 1) {
    const re = new RegExp(TRIGGER_RES[t].source, 'giu')
    for (const m of sentence.matchAll(re)) {
      const start = m.index ?? 0
      const end = start + m[0].length
      const before = sentence.slice(Math.max(0, start - 20), start)
      if (t < VERB_TRIGGER_COUNT && NEGATOR_BEFORE_TRIGGER.test(before.slice(-14))) continue
      if (t === 0 && (USER_WAIVES.test(before) || WAIVED_RIGHTS.test(sentence.slice(end, end + 24)))) continue
      return { start, end }
    }
  }
  return null
}

function distinctBy<T>(items: readonly T[], sig: (t: T) => string): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const it of items) {
    const s = sig(it)
    if (!seen.has(s)) {
      seen.add(s)
      out.push(it)
    }
  }
  return out
}

interface Sentence {
  readonly start: number
  readonly end: number
  readonly text: string
}

function ordinaryFor(
  passages: readonly LocalReadPassage[],
  passage: LocalReadPassage,
  sentences: readonly Sentence[],
  firstIndex: number,
  triggerSentence: string,
): ExceptionOrdinary | undefined {
  const subject = tokensOf(triggerSentence).filter((t) => t.length >= 3 && !GENERIC.has(t))
  const shares = (s: string): boolean => {
    const toks = tokensOf(s)
    return subject.some((t) => toks.includes(t))
  }
  const fromPassage = (p: LocalReadPassage, list: readonly Sentence[], upTo: number): ExceptionOrdinary | undefined => {
    for (let i = Math.min(upTo, list.length) - 1, seen = 0; i >= 0 && seen < 3; i -= 1, seen += 1) {
      const s = list[i]
      if (ORDINARY_RE.test(s.text) && shares(s.text)) return { passage: p, start: s.start, end: s.end }
    }
    return undefined
  }
  const own = fromPassage(passage, sentences, firstIndex)
  if (own !== undefined) return own
  const prev = passages.find((p) => p.docId === passage.docId && p.number === passage.number - 1)
  if (prev === undefined || prev.text.length > MAX_PASSAGE_CHARS) return undefined
  const prevSentences = sentencesOf(prev.text)
  return fromPassage(prev, prevSentences, prevSentences.length)
}

function analyseGroup(
  passages: readonly LocalReadPassage[],
  passage: LocalReadPassage,
  sentences: readonly Sentence[],
  first: number,
  last: number,
  trigger: ExceptionSpan,
): LocalException | null {
  const gs = sentences[first].start
  const ge = sentences[last].end
  const text = passage.text.slice(gs, ge)
  if (UNLESS.test(text) || !COND_MARK.test(text) || DISJUNCTION.test(text)) return null

  const plans = findPlans(text).filter((p) => !negatedBefore(text, p.start))
  if (plans.length === 0 || findPlans(text).length !== plans.length) return null
  if (distinctBy(plans, (p) => p.kind).length !== 1) return null

  const limits = daysFrom(text, LIMIT_RE, false)
  if (limits.length === 0) return null
  const distinctLimits = distinctBy(limits, (d) => `${d.n}|${d.dayKind}|${d.eventTokens.join(',')}`)
  if (distinctLimits.length !== 1) return null
  const limit = limits[0]
  if (limit.n < 1 || negatedBefore(text, limit.start)) return null

  const channels = findChannels(text).filter((c) => c.start < limit.start || c.start >= limit.end)
  if (channels.length === 0) return null
  if (channels.some((c) => negatedBefore(text, c.start))) return null
  if (distinctBy(channels, (c) => c.tokens.join(',')).length !== 1) return null
  const channel = channels[0]

  const plan = plans[0]
  const abs = (s: number): number => gs + s
  const triggerSentence = sentences[first].text
  const ordinary = ORDINARY_RE.test(triggerSentence) ? undefined : ordinaryFor(passages, passage, sentences, first, triggerSentence)
  return {
    key: `${passage.key}@${gs}`,
    passage,
    group: { start: gs, end: ge },
    trigger: { start: sentences[first].start + trigger.start, end: sentences[first].start + trigger.end },
    discretionary: DISCRETION.test(triggerSentence),
    plan: { kind: plan.kind, span: { start: abs(plan.start), end: abs(plan.end) } },
    channel: { tokens: channel.tokens, span: { start: abs(channel.start), end: abs(channel.end) } },
    days: {
      limit: limit.n,
      dayKind: limit.dayKind,
      eventTokens: limit.eventTokens,
      span: { start: abs(limit.start), end: abs(limit.end) },
      event: { start: abs(limit.eventStart), end: abs(limit.eventEnd) },
    },
    ...(ordinary !== undefined ? { ordinary } : {}),
  }
}

/** Find exceptions whose source requires plan type, acquisition channel and elapsed days together. */
export function findLocalExceptions(passages: readonly LocalReadPassage[]): LocalExceptionResult {
  const found: LocalException[] = []
  let limited = false
  for (const passage of passages) {
    if (passage.text.length > MAX_PASSAGE_CHARS) {
      limited = true
      continue
    }
    const sentences = sentencesOf(passage.text)
    let coveredUntil = -1
    for (let i = 0; i < sentences.length; i += 1) {
      if (i <= coveredUntil) continue
      const trigger = findTrigger(sentences[i].text)
      if (trigger === null) continue
      let last = i
      while (last + 1 < sentences.length && last - i + 1 < MAX_GROUP_SENTENCES) {
        const prev = sentences[last].text
        const next = sentences[last + 1].text
        if (OPEN_END.test(prev) || CONT_START.test(next)) last += 1
        else break
      }
      coveredUntil = last
      const ex = analyseGroup(passages, passage, sentences, i, last, trigger)
      if (ex === null) continue
      if (found.length >= MAX_EXCEPTIONS) {
        limited = true
        return { exceptions: found, limited }
      }
      found.push(ex)
    }
  }
  return { exceptions: found, limited }
}

// ─── Reader-declared facts ───────────────────────────────────────────────────

const SENT_END = /[.!?;]+(?=\s|$)|\n+/g
const CLAUSE_SPLIT = /[,:]|(?<![\p{L}\p{N}])(?:and|but|y|pero|while|though|although|aunque|however)(?![\p{L}\p{N}])/giu
const SENT_HYPO =
  /(?<![\p{L}\p{N}])(?:if|suppose|supposing|imagine|hypothetical\p{L}*|what\s+if|in\s+case|assuming|assume|pretend|si|supongamos|suponiendo|imagina|imaginemos|hipot[e\u00e9]tic\p{L}*|en\s+caso\s+de|asumiendo)(?![\p{L}\p{N}])/iu
const CLAUSE_HYPO =
  /(?<![\p{L}\p{N}])(?:would|could|might|may|maybe|perhaps|possibly|considering|consider|thinking|wondering|planning|plan\s+to|intend\p{L}*|want\p{L}*|wish\p{L}*|going\s+to|gonna|will|shall|should|hope|quiero|quisiera|voy\s+a|pienso|pensando|considero|considerando|planeo|podr[i\u00ed]a|pudiera|quiz[a\u00e1]s?|tal\s+vez|acaso|deber[i\u00ed]a|ojal[a\u00e1]|me\s+gustar[i\u00ed]a|espero)(?![\p{L}\p{N}])/iu
const CLAUSE_NEG =
  /(?<![\p{L}\p{N}])(?:not|no|never|neither|nor|without|cannot|nunca|ni|tampoco|sin|jam[a\u00e1]s|nadie)(?![\p{L}\p{N}])|n['\u2019]t(?![\p{L}])/iu
const THIRD_PERSON =
  /(?<![\p{L}\p{N}])(?:my\s+(?:friend|wife|husband|partner|brother|sister|mother|father|mom|dad|son|daughter|colleague|coworker|boss|neighbou?r|cousin|uncle|aunt)|someone|somebody|a\s+friend|he|she|they|his|her|their|him|them|mi\s+(?:amig[oa]|espos[oa]|pareja|herman[oa]|mam[a\u00e1]|pap[a\u00e1]|hij[oa]|colega|jefe|jefa|vecin[oa]|prim[oa]|t[i\u00ed][oa])|alguien|\u00e9l|ella|ellos|ellas)(?![\p{L}\p{N}])/iu

interface Clause {
  readonly start: number
  readonly text: string
  readonly established: boolean
}

function clausesOf(intent: string): Clause[] {
  const out: Clause[] = []
  let from = 0
  const sentences: { start: number; end: number }[] = []
  for (const m of intent.matchAll(SENT_END)) {
    const end = (m.index ?? 0) + m[0].length
    sentences.push({ start: from, end })
    from = end
  }
  sentences.push({ start: from, end: intent.length })
  for (const s of sentences) {
    const sentence = intent.slice(s.start, s.end)
    if (sentence.trim() === '') continue
    const question = /\?\s*$/.test(sentence.trim()) || sentence.includes('\u00bf')
    const bounds: { start: number; end: number }[] = []
    let cf = 0
    for (const m of sentence.matchAll(CLAUSE_SPLIT)) {
      bounds.push({ start: cf, end: m.index ?? 0 })
      cf = (m.index ?? 0) + m[0].length
    }
    bounds.push({ start: cf, end: sentence.length })
    let hypothetical = false
    for (const b of bounds) {
      const text = sentence.slice(b.start, b.end)
      if (text.trim() === '') continue
      if (SENT_HYPO.test(text)) hypothetical = true
      const established =
        !question && !hypothetical && !CLAUSE_HYPO.test(text) && !CLAUSE_NEG.test(text) && !THIRD_PERSON.test(text)
      out.push({ start: s.start + b.start, text, established })
    }
  }
  return out
}

interface Declared<T> {
  readonly value: T
  readonly text: string
}
interface DeclaredDays {
  readonly n: number
  readonly dayKind: DayKind
  readonly eventTokens: readonly string[]
  readonly text: string
}
interface DeclaredFacts {
  readonly plans: Declared<PlanKind>[]
  readonly channels: Declared<readonly string[]>[]
  readonly days: DeclaredDays[]
  readonly ignored: string[]
  readonly truncated: boolean
}

function parseDeclared(raw: string): DeclaredFacts {
  const truncated = raw.length > MAX_INTENT_CHARS
  const intent = truncated ? raw.slice(0, MAX_INTENT_CHARS) : raw
  const plans: Declared<PlanKind>[] = []
  const channels: Declared<readonly string[]>[] = []
  const days: DeclaredDays[] = []
  const ignored: string[] = []
  for (const clause of clausesOf(intent)) {
    const p = findPlans(clause.text)
    const c = findChannels(clause.text)
    const d = daysFrom(clause.text, USER_DAYS_RE, true)
    if (p.length + c.length + d.length === 0) continue
    if (!clause.established) {
      ignored.push(clause.text.trim())
      continue
    }
    for (const x of p) plans.push({ value: x.kind, text: clause.text.slice(x.start, x.end) })
    for (const x of c) channels.push({ value: x.tokens, text: clause.text.slice(x.start, x.end) })
    for (const x of d) days.push({ n: x.n, dayKind: x.dayKind, eventTokens: x.eventTokens, text: clause.text.slice(x.start, x.end) })
  }
  return { plans, channels, days, ignored, truncated }
}

const missing: FactCheck = { status: 'unknown', reason: 'missing', declared: [] }

function sharedAll(a: readonly string[], b: readonly string[]): 'equal' | 'subset' | 'partial' | 'none' {
  const inter = a.filter((t) => b.includes(t)).length
  if (inter === 0) return 'none'
  if (inter === a.length || inter === b.length) return 'subset'
  return 'partial'
}

function checkPlan(ex: LocalException, facts: DeclaredFacts): FactCheck {
  if (facts.plans.length === 0) return missing
  const declared = facts.plans.map((x) => x.text)
  if (distinctBy(facts.plans, (x) => x.value).length > 1) return { status: 'unclear', reason: 'multiple', declared }
  return { status: facts.plans[0].value === ex.plan.kind ? 'consistent' : 'conflict', declared }
}

function checkChannel(ex: LocalException, facts: DeclaredFacts): FactCheck {
  if (facts.channels.length === 0) return missing
  const declared = facts.channels.map((x) => x.text)
  if (distinctBy(facts.channels, (x) => x.value.join(',')).length > 1) return { status: 'unclear', reason: 'multiple', declared }
  const rel = sharedAll(facts.channels[0].value, ex.channel.tokens)
  if (rel === 'none') return { status: 'conflict', declared }
  if (rel === 'partial') return { status: 'unclear', reason: 'partial', declared }
  return { status: 'consistent', declared }
}

function checkDays(ex: LocalException, facts: DeclaredFacts): FactCheck {
  if (facts.days.length === 0) return missing
  const declared = facts.days.map((x) => x.text)
  if (distinctBy(facts.days, (x) => `${x.n}|${x.dayKind}|${x.eventTokens.join(',')}`).length > 1) {
    return { status: 'unclear', reason: 'multiple', declared }
  }
  const d = facts.days[0]
  if (sharedAll(d.eventTokens, ex.days.eventTokens) === 'none') return { status: 'unclear', reason: 'event', declared }
  const compatible =
    ex.days.dayKind === 'business' ? d.dayKind === 'business' : d.dayKind !== 'business'
  if (!compatible) return { status: 'unclear', reason: 'unit', declared }
  return { status: d.n <= ex.days.limit ? 'consistent' : 'conflict', declared }
}

/**
 * Compare the reader's own declared facts with the quoted conditions. The result never grants the
 * benefit: 'consistent' only means the declared facts appear consistent with the quoted wording.
 */
export function compareDeclaredFacts(ex: LocalException, intent: string | undefined): ExceptionComparison {
  const raw = intent ?? ''
  if (raw.trim() === '') {
    return { outcome: 'not-provided', plan: missing, channel: missing, days: missing, ignored: [], truncated: false }
  }
  const facts = parseDeclared(raw)
  const plan = checkPlan(ex, facts)
  const channel = checkChannel(ex, facts)
  const days = checkDays(ex, facts)
  const all = [plan, channel, days]
  const outcome: ExceptionOutcome = all.some((c) => c.status === 'conflict')
    ? 'contradicted'
    : all.every((c) => c.status === 'consistent')
      ? 'consistent'
      : 'incomplete'
  return { outcome, plan, channel, days, ignored: facts.ignored.slice(0, 3), truncated: facts.truncated }
}
