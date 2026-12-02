/**
 * local-window.ts — ordinary window and conditional replacement, over a LocalRead.
 *
 * Finds one bounded relationship: a sentence that, under an explicit condition, replaces one numeric
 * duration with another ("if …, … 60 days … instead of 30", "si …, … 60 días … en lugar de 30") and a
 * corroborating ordinary sentence, in any source and in either order, that states the replaced
 * duration (the same number, unit and day type) for the same event or right.
 *
 * It is cue based, not a semantic reading. The replaced duration may be a standalone number
 * ("instead of 30"): it then takes the unit, day type and direction of the replacement and must end
 * its clause; amounts, percentages, ordinals, identifiers, lists and ranges are declined.
 * It never calculates dates, never says the condition is met
 * or that anyone is eligible, never converts units, never says which text prevails, and never moves an
 * exception to another event, plan or person. It abstains when:
 *   - the replacement wording, the condition wording or either duration is missing, a range, written
 *     in a form it cannot read, or there are other durations it cannot place;
 *   - the exception has a negation near the replacement, or the two sentences differ in negation;
 *   - the ordinary sentence has a different bound ("up to", "at least") or a conflicting day type
 *     (business / calendar) or direction (before / after the event);
 *   - the event words of the exception are not all present in the ordinary sentence, the populations
 *     named are disjoint, or explicit scope identifiers (plan X, level N) conflict or the ordinary
 *     sentence names one the exception does not;
 *   - more than one differently worded ordinary sentence fits equally well.
 *
 * Optional trigger-definition evidence: when the ordinary and the replacement clause both name the same
 * event ("after cancellation") and the supplied sources contain exactly one other sentence that
 * affirmatively says when that same event takes effect ("Cancellation takes effect when the provider
 * receives the notice."), that sentence is attached, quoted exactly, as `triggerDefinition`. The event
 * (including every scope word and any possessive actor word) must match exactly. Nothing is attached when
 * more than one sentence speaks about that event or a broader / narrower form of it, when a sentence
 * about it cannot be read as one plain affirmative definition (negation, condition, alternative,
 * duration), when the definition is not in a document that holds one of the two clauses, or when the
 * lookup cap was reached. No date is computed and nothing says the event has occurred.
 *
 * Pure and synchronous: no network, no storage. Every quote is an exact slice of the passage. Cost is
 * bounded: only sentences with a duration are examined, ordinary candidates are indexed by
 * unit and number, and sentences, buckets, exceptions and results are capped. `limited` discloses it.
 */

import { sentencesOf, type LocalReadPassage } from './local-read'
import type { RelationSide } from './local-relations'

/** A distinct sentence of the sources that states when the event both durations name takes effect. */
export interface TriggerDefinition {
  readonly side: RelationSide
  /** The event as written in the ordinary sentence's duration. */
  readonly event: string
}

/**
 * An explicit pointer sentence in an ordinary / replacement source that binds the effective time of the
 * same named event to a separate supplied document (exact title, and exact version when cited), and the
 * one plain definition sentence found in that document. The pointer alone defines nothing.
 */
export interface TriggerReference {
  /** The pointer sentence (its own source and UTF-16 offsets). */
  readonly reference: RelationSide
  /** The definition sentence in the cited document (its own source and UTF-16 offsets). */
  readonly definition: RelationSide
  /** The event as written in the pointer sentence. */
  readonly event: string
  /** The supplied document the pointer names. */
  readonly target: {
    readonly docId: string
    readonly title: string
    readonly version: string
    readonly versionIsFingerprint: boolean
  }
  /** The version the pointer cites, as written; null when it cites none. */
  readonly citedVersion: string | null
}

/**
 * A numbered clause's own plain definition of when the named notice is deemed received, for two durations
 * that both start after receipt of that notice. Both durations sit under the same standalone clause
 * heading; the definition (and, for a separate annex, the pointer) names the same clause and notice event.
 */
export interface ReceiptDefinition {
  /** The clause identifier as written in the definition. */
  readonly clause: string
  /** The notice event as written in the definition (or, for an annex, in the pointer). */
  readonly event: string
  /** The clause heading above the duration passage(s): one entry, or two when they differ. */
  readonly headings: readonly RelationSide[]
  /** The pointer sentence in a duration source; null when the definition is in the same document. */
  readonly reference: RelationSide | null
  /** The definition sentence. */
  readonly definition: RelationSide
  /** The supplied document the pointer names; null without a pointer. */
  readonly target: TriggerReference['target'] | null
  /** The version the pointer cites, as written; null when none. */
  readonly citedVersion: string | null
}

export interface WindowRelation {
  readonly kind: 'window-replacement'
  readonly key: string
  /** Sentence that states the ordinary duration. */
  readonly ordinary: RelationSide
  /** Sentence that replaces it under a condition. */
  readonly exception: RelationSide
  /** Duration wording as written in the ordinary sentence. */
  readonly ordinaryDuration: string
  /** The duration the exception says it replaces, as written. */
  readonly replacedDuration: string
  /** The duration the exception supplies, as written. */
  readonly replacementDuration: string
  /** Condition wording of the exception, exactly as written. */
  readonly trigger: string
  /** Numeric comparison of the two numbers; only when unit and day type allow it, never converted. */
  readonly change: 'larger' | 'smaller' | 'incomparable'
  /** Event words of the exception that also appear in the ordinary sentence, as written. */
  readonly sharedTerms: readonly string[]
  /** Day type (business / calendar) wording across the three durations. */
  readonly dayType: 'unstated' | 'partial' | 'consistent' | 'differs'
  /** Explicit before / after wording shared by the clauses, or null when no clause states one. */
  readonly direction: 'before' | 'after' | null
  /** Some clause does not state a direction while another does. */
  readonly directionPartial: boolean
  /** The ordinary sentence itself carries condition or exception wording. */
  readonly ordinaryConditional: boolean
  /** Optional: the one sentence that defines when the shared named event takes effect; absent or null when none qualifies. */
  readonly triggerDefinition?: TriggerDefinition | null
  /** Optional: when the definition is in a separate document named by an explicit pointer sentence. */
  readonly triggerReference?: TriggerReference | null
  /** Optional: a numbered clause's definition of when the named notice counts as received. */
  readonly receiptDefinition?: ReceiptDefinition | null
}

export interface LocalWindows {
  readonly windows: readonly WindowRelation[]
  /** A cap was reached: some relations may be missing. */
  readonly limited: boolean
}

const MAX_SENTENCE = 3000
const MAX_SENTENCES = 5000
const MAX_DURS = 8
const MAX_BUCKET = 40
const MAX_EXCEPTIONS = 40
const MAX_RESULTS = 12
const MAX_TRIGGER = 400

// ─── Text helpers ────────────────────────────────────────────────────────────

const L = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'

function norm(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

/** Light stem used only to compare event / population words of the same sentence pair. */
function stem(w: string): string {
  const s = w.length > 4 ? w.replace(/(?:es|s|e)$/, '') : w
  return s.slice(0, 6)
}

function has(re: RegExp, s: string): boolean {
  re.lastIndex = 0
  const r = re.test(s)
  re.lastIndex = 0
  return r
}

const ACUTE: Record<string, string> = { a: '\u00e1', e: '\u00e9', i: '\u00ed', o: '\u00f3', u: '\u00fa' }
const acc = (w: string): string => w.replace(/[aeiou]/g, (v) => `[${v}${ACUTE[v]}]`)

// ─── Numbers and durations ───────────────────────────────────────────────────

const WORD_VALUES: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11,
  doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24,
  veinticinco: 25, veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29,
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90,
  cien: 100, ciento: 100, doscientos: 200, trescientos: 300, cuatrocientos: 400, quinientos: 500,
  seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900,
}
const HUNDRED = 'hundred'
const THOUSANDS = ['thousand', 'mil']

const NUM_WORDS = [...Object.keys(WORD_VALUES), HUNDRED, ...THOUSANDS].sort((a, b) => b.length - a.length).map(acc).join('|')
const NUM = `(?:\\d+(?:[.,]\\d+)*|(?:${NUM_WORDS})(?:(?:\\s+y\\s+|\\s+and\\s+|[\\s-]+)(?:${NUM_WORDS}))*)`

const DUR_BODY =
  `${L}(${NUM})\\s*(?:\\(\\s*(\\d+)\\s*\\)\\s*)?-?\\s*(?:(business|working|calendar|banking)[\\s-]+)?` +
  `(days?|weeks?|months?|years?|hours?|d[i\u00ed]as?|semanas?|meses|mes|a[\u00f1n]os?|horas?)` +
  `(?:\\s+(h[a\u00e1]biles|laborables|naturales|calendario|corridos|inh[a\u00e1]biles))?${E}`
const DUR_RE = new RegExp(DUR_BODY, 'giu')
const DUR_TEST = new RegExp(DUR_BODY, 'iu')

type Unit = 'hour' | 'day' | 'week' | 'month' | 'year'
type DayKind = 'business' | 'calendar' | 'nonbusiness'
type Dir = 'before' | 'after' | 'mixed'

interface Dur {
  readonly start: number
  readonly end: number
  readonly literal: string
  readonly value: number
  readonly unit: Unit
  readonly kind: DayKind | null
  readonly bound: 'max' | 'min' | null
  readonly range: boolean
  readonly dir: Dir | null
  /** Explicit event this duration is counted from / to (own phrase, or the sentence's leading trigger). */
  readonly ev: EventRef | null
}

interface EventRef {
  readonly dir: 'before' | 'after'
  /** Sorted, stemmed content words of the event phrase; equal keys mean the same stated event. */
  readonly key: string
  /** The event phrase as written, trimmed. */
  readonly phrase: string
  /** Sorted possessive / actor pronouns of the phrase ("your", "our"); '' when none. */
  readonly poss: string
}

function wordsValue(phrase: string): number {
  const toks = norm(phrase).split(/[\s-]+/).filter((t) => t !== '' && t !== 'y' && t !== 'and')
  if (toks.length === 0) return Number.NaN
  let total = 0
  for (const t of toks) {
    if (t === HUNDRED) total = (total === 0 ? 1 : total) * 100
    else if (THOUSANDS.includes(t)) return Number.NaN
    else if (t in WORD_VALUES) total += WORD_VALUES[t]
    else return Number.NaN
  }
  return total
}

function valueOf(phrase: string, paren: string | undefined): number {
  let v = Number.NaN
  if (/^\d+$/.test(phrase)) v = Number(phrase)
  else if (!/^\d/.test(phrase)) v = wordsValue(phrase)
  if (paren !== undefined) v = v === Number(paren) ? v : Number.NaN
  return v
}

function unitOf(word: string): Unit {
  const n = norm(word)
  if (n.startsWith('day') || n.startsWith('dia')) return 'day'
  if (n.startsWith('week') || n.startsWith('semana')) return 'week'
  if (n.startsWith('month') || n.startsWith('mes')) return 'month'
  if (n.startsWith('year') || n.startsWith('ano')) return 'year'
  return 'hour'
}

function kindOf(pre: string | undefined, post: string | undefined): DayKind | null {
  const q = norm(post ?? pre ?? '')
  if (q === '') return null
  if (q === 'inhabiles') return 'nonbusiness'
  if (q === 'business' || q === 'working' || q === 'banking' || q === 'habiles' || q === 'laborables') return 'business'
  return 'calendar'
}

const BOUND_MAX = new RegExp(
  `(?:up\\s+to|at\\s+most|no\\s+more\\s+than|not\\s+more\\s+than|no\\s+later\\s+than|not\\s+later\\s+than|maximum(?:\\s+of)?|hasta|como\\s+m[a\u00e1]ximo|m[a\u00e1]ximo\\s+de|no\\s+m[a\u00e1]s\\s+de|a\\s+m[a\u00e1]s\\s+tardar(?:\\s+en)?)\\s*(?:de\\s+|of\\s+)?(?:the\\s+|los\\s+|las\\s+)?(?:\\p{L}+\\s+)?$`,
  'iu',
)
const BOUND_MIN = new RegExp(
  `(?:at\\s+least|no\\s+less\\s+than|not\\s+less\\s+than|minimum(?:\\s+of)?|al\\s+menos|como\\s+m[i\u00ed]nimo|m[i\u00ed]nimo\\s+de|no\\s+menos\\s+de)\\s*(?:de\\s+|of\\s+)?(?:the\\s+|los\\s+|las\\s+)?(?:\\p{L}+\\s+)?$`,
  'iu',
)
const RANGE_BEFORE = /\d\s*(?:-|\u2013|to|a|y|and|or|o)\s*$/iu

const AFTER_RE = /(?<![\p{L}])(?:after|following|upon|since|from|despu[e\u00e9]s|tras|posterior(?:es)?|a\s+partir|desde|contad[oa]s?)(?![\p{L}])/iu
const BEFORE_RE = /(?<![\p{L}])(?:before|prior|in\s+advance|ahead|antes|previ[oa]s?|anterior(?:es)?|anticipaci[o\u00f3]n)(?![\p{L}])/iu
const CUT_RE =
  /(?<![\p{L}])(?:if|when|whenever|unless|instead|in\s+place|in\s+lieu|rather|replac\p{L}*|si|cuando|en\s+lugar|en\s+vez|en\s+caso|sustitu\p{L}*|reemplaz\p{L}*)(?![\p{L}])|[.;:,]/iu

function dirOf(text: string, start: number, end: number): Dir | null {
  let pre = text.slice(Math.max(0, start - 26), start)
  const cut = Math.max(pre.lastIndexOf(','), pre.lastIndexOf(';'), pre.lastIndexOf(':'), pre.lastIndexOf('.'))
  if (cut >= 0) pre = pre.slice(cut + 1)
  let post = text.slice(end, end + 44)
  const m = CUT_RE.exec(post)
  if (m !== null) post = post.slice(0, m.index)
  const ctx = `${pre} ${post}`
  const a = AFTER_RE.test(ctx)
  const b = BEFORE_RE.test(ctx)
  return a && b ? 'mixed' : a ? 'after' : b ? 'before' : null
}

/** Durations of a sentence in order; at most MAX_DURS + 1 (so the caller can tell it overflowed). */
function findDurations(text: string): Dur[] {
  const out: Dur[] = []
  const lead = leadEvent(text)
  for (const m of text.matchAll(DUR_RE)) {
    const start = m.index ?? 0
    const end = start + m[0].length
    const before = text.slice(Math.max(0, start - 24), start)
    const dir = dirOf(text, start, end)
    out.push({
      start,
      end,
      literal: m[0],
      value: valueOf(m[1], m[2]),
      unit: unitOf(m[4]),
      kind: kindOf(m[3], m[5]),
      bound: BOUND_MAX.test(before) ? 'max' : BOUND_MIN.test(before) ? 'min' : null,
      range: RANGE_BEFORE.test(text.slice(Math.max(0, start - 12), start)),
      dir,
      ev: postEvent(text, end) ?? (dir === null ? lead : null),
    })
    if (out.length > MAX_DURS) break
  }
  return out
}

// ─── Cues ────────────────────────────────────────────────────────────────────

const REPL_RE = new RegExp(
  `${L}(?:instead\\s+of|in\\s+place\\s+of|in\\s+lieu\\s+of|rather\\s+than|replac(?:es|ing)|en\\s+lugar\\s+del?|en\\s+vez\\s+del?|en\\s+sustituci[o\u00f3]n\\s+del?|sustituyendo|reemplazando|sustituye|reemplaza)${E}`,
  'giu',
)

const COND_RE = new RegExp(
  `${L}(?:if|when|whenever|where|unless|provided\\s+that|in\\s+the\\s+event(?:\\s+that|\\s+of)?|in\\s+case(?:\\s+of|\\s+that)?|in\\s+the\\s+case\\s+of|as\\s+long\\s+as|si|cuando|siempre\\s+que|siempre\\s+y\\s+cuando|a\\s+menos\\s+que|salvo\\s+que|en\\s+caso\\s+de(?:\\s+que)?|en\\s+el\\s+supuesto(?:\\s+de)?|una\\s+vez\\s+que|de\\s+(?:ser|resultar|existir|haber))${E}`,
  'giu',
)

const FILL = new Set(
  `the a an of standard regular ordinary usual normal default period window term time limit original existing stated above applicable
   el la los las de del un una plazo periodo ordinario estandar habitual vigente aplicable original`.split(/\s+/),
)

const BENIGN_NEG =
  /(?<![\p{L}])(?:no|not)\s+(?:later|more|less|fewer|earlier)\s+than|(?<![\p{L}])no\s+(?:obstante|m[a\u00e1]s\s+(?:tarde|de)|menos\s+de)/giu
const NEG_RE = /(?<![\p{L}\p{N}])(?:not|no|never|cannot|nunca|tampoco|ning[u\u00fa]n[oa]?|nadie|without|sin)(?![\p{L}\p{N}])|n['\u2019]t(?![\p{L}])/iu

function hasNeg(text: string): boolean {
  return NEG_RE.test(text.replace(BENIGN_NEG, ' '))
}

const words = (s: string): string[] => s.split(/\s+/).filter(Boolean)
const stems = (list: string): Set<string> => new Set(words(list).map((w) => stem(norm(w))))

/** Events and rights a duration usually belongs to. A match requires the exception's event words to appear in the ordinary sentence. */
const HEADS = stems(
  `return returns returned refund refunds refunded cancel cancels cancelled canceled cancellation withdraw withdrawal rescind rescission
   warranty guarantee notice notices notify notified notification complain complaint claim claims appeal appeals dispute disputes
   object objection review repair repairs exchange deliver delivered delivery ship shipped shipment shipping pay pays paid payment renew
   renewal terminate terminated termination trial inspect inspection report reported cure remedy delete deleted deletion retain retention
   reject rejection accept acceptance
   devolver devolverse devolucion devoluciones reembolso reembolsos reembolsar cancelar cancelacion desistir desistimiento rescindir
   rescision garantia garantias aviso avisos notificar notificacion queja quejas reclamo reclamos reclamar reclamacion reclamaciones
   apelar apelacion disputa disputas objecion objetar revision revisar reparar reparacion cambio entrega entregar envio enviar pago pagos
   pagar renovar renovacion terminar terminacion prueba inspeccion reporte subsanar remedio eliminar eliminacion retener retencion
   rechazo rechazar aceptacion
   download retrieval retrieve collect collection pickup pick-up export receipt receive start begin commencement
   descarga descargar recuperar recuperacion recolectar recoleccion recoger recogida exportar exportacion
   recibo recibir recepcion inicio iniciar comienzo comenzar`,
)

/** Words that name the same activity or trigger event; compared as one head. */
const HEAD_GROUPS: readonly string[] = [
  'download descarga descargar',
  'retrieval retrieve recuperar recuperacion',
  'collect collection recolectar recoleccion',
  'pickup pick-up recoger recogida',
  'export exportar exportacion',
  'receipt receive recibo recibir recepcion',
  'start begin commencement inicio iniciar comienzo comenzar',
]
const CANON = new Map<string, string>()
for (const g of HEAD_GROUPS) {
  const ws = words(g)
  for (const w of ws) CANON.set(stem(norm(w)), stem(norm(ws[0])))
}

// ─── Explicit event phrases ──────────────────────────────────────────────────

const EV_CUE =
  '(?:after|following|upon|since|from|before|prior\\s+to|in\\s+advance\\s+of|ahead\\s+of|despu[e\u00e9]s\\s+(?:de|del)|antes\\s+(?:de|del)|tras|desde|a\\s+partir\\s+(?:de|del)|previo\\s+a|posterior\\s+a|anterior\\s+a)'
/** Ends an event phrase: punctuation, a digit, or a connector / condition / replacement word. */
const EV_STOP = new RegExp(
  '(?<![\\p{L}])(?:if|when|whenever|unless|instead|in\\s+place|in\\s+lieu|rather|replac\\p{L}*|and|or|but|that|which|who|where|then|provided|as|while|within|y|o|e|u|pero|que|cual|donde|si|cuando|en\\s+lugar|en\\s+vez|en\\s+caso|sustitu\\p{L}*|reemplaz\\p{L}*|siempre|salvo|mientras|como|dentro)(?![\\p{L}])|[.;:,()\\d]',
  'iu',
)
const EV_POST = new RegExp(`^\\s*(?:\\p{L}+\\s+){0,2}?(${EV_CUE})(?![\\p{L}])\\s*(.*)$`, 'isu')
const EV_LEAD = new RegExp(`^\\s*(${EV_CUE})(?![\\p{L}])\\s*(.*)$`, 'isu')
const EV_GLUE = new Set(
  words(
    `the a an of your my our their its his her this that these those any each every such same date day time moment
     el la los las de del un una su sus tu tus mi mis al en in on at to by with for por para con lo fecha dia momento`,
  ),
)

const POSS_WORDS = new Set(
  words('your our their his her my its tu tus su sus mi mis nuestro nuestra nuestros nuestras'),
)

function eventStems(phrase: string): Set<string> | null {
  const set = new Set<string>()
  for (const m of phrase.matchAll(/\p{L}[\p{L}'\u2019-]*/gu)) {
    const w = norm(m[0]).replace(/['\u2019]s$/, '')
    if (EV_GLUE.has(w) || FILL.has(w)) continue
    const s = stem(w)
    set.add(CANON.get(s) ?? s)
  }
  return set.size === 0 ? null : set
}

function eventKey(phrase: string): string | null {
  const set = eventStems(phrase)
  return set === null ? null : [...set].sort().join('|')
}

function possOf(phrase: string): string {
  const set = new Set<string>()
  for (const m of phrase.matchAll(/\p{L}+/gu)) {
    const w = norm(m[0])
    if (POSS_WORDS.has(w)) set.add(w)
  }
  return [...set].sort().join(' ')
}

function eventOf(cue: string, phrase: string): EventRef | null {
  const key = eventKey(phrase)
  if (key === null) return null
  const before = /^(?:before|prior|in|ahead|antes|previo|anterior)(?![\p{L}])/u.test(norm(cue).trim())
  return { dir: before ? 'before' : 'after', key, phrase: phrase.trim(), poss: possOf(phrase) }
}

/** The event named right after a duration ("30 days after account closure"), up to a connector or punctuation. */
function postEvent(text: string, end: number): EventRef | null {
  const rest = text.slice(end, end + 160)
  const stop = EV_STOP.exec(rest)
  const m = EV_POST.exec(stop === null ? rest : rest.slice(0, stop.index))
  return m === null ? null : eventOf(m[1], m[2])
}

/** A leading trigger ("After cancellation, ...") that ends at a comma. */
function leadEvent(text: string): EventRef | null {
  const stop = EV_STOP.exec(text)
  if (stop === null || text[stop.index] !== ',') return null
  const m = EV_LEAD.exec(text.slice(0, stop.index))
  return m === null ? null : eventOf(m[1], m[2])
}

const POPS = stems(
  `customer customers user users subscriber subscribers member members employee employees resident residents holder holders seller sellers
   buyer buyers merchant merchants student students patient patients tenant tenants consumer consumers client clients licensee licensees
   vendor vendors contractor contractors participant participants player players
   cliente clientes usuario usuarios suscriptor suscriptores miembro miembros empleado empleados residente residentes titular titulares
   socio socios vendedor vendedores comprador compradores comerciante comerciantes estudiante estudiantes paciente pacientes
   arrendatario arrendatarios consumidor consumidores licenciatario licenciatarios proveedores participante participantes jugador
   jugadores contratista contratistas
   you your we our us company provider usted ustedes nosotros nosotras empresa compania proveedor`,
)

const SCOPE_KINDS = ['plan', 'tier', 'level', 'nivel', 'region', 'regi\u00f3n', 'program', 'programa', 'package', 'paquete']
const SCOPE_RE = new RegExp(
  `${L}(${SCOPE_KINDS.map((k) => `[${k[0].toUpperCase()}${k[0]}]${k.slice(1)}`).join('|')})\\s+([\\p{Lu}\\p{N}][\\p{L}\\p{N}.\\-]*)`,
  'gu',
)

type Scope = Map<string, Set<string>>

const KIND_CANON: Readonly<Record<string, string>> = {
  plan: 'plan', tier: 'tier', level: 'level', nivel: 'level', region: 'region',
  program: 'program', programa: 'program', package: 'package', paquete: 'package',
}
const KIND_ALT = SCOPE_KINDS.map((k) => `[${k[0].toUpperCase()}${k[0]}]${k.slice(1)}`).join('|')
/** "Gold-plan", "Pro-tier": identifier compounded in front of the kind. */
const SCOPE_PREFIX_RE = new RegExp(`(?<![\\p{L}\\p{N}])([\\p{Lu}\\p{N}][\\p{L}\\p{N}.]*)-(${KIND_ALT})(?![\\p{L}\\p{N}])`, 'gu')
/** "Gold plan", "Pro tier": identifier before the kind (not when an identifier follows, which the main pattern reads). */
const SCOPE_SUFFIX_RE = new RegExp(
  `(?<![\\p{L}\\p{N}-])(\\p{Lu}[\\p{L}\\p{N}.]*)\\s+(${KIND_ALT})(?![\\p{L}\\p{N}])(?!\\s+[\\p{Lu}\\p{N}])`,
  'gu',
)
const NOT_IDENT = new Set(
  words(
    `the a an this that these those our your their its his her my any each every such same other another no all some one new
     current existing applicable paid free which whose under on in at for with without if when unless upon after before
     el la los las un una este esta estos estas cada dicho dicha otro otra su sus nuestro nuestra tu tus mi mis cualquier
     mismo misma del al de en por para con sin si cuando salvo tras antes`,
  ),
)

function scopeIds(text: string): Scope {
  const out: Scope = new Map()
  const add = (kindRaw: string, valueRaw: string): void => {
    const kind = KIND_CANON[norm(kindRaw)] ?? norm(kindRaw)
    const value = norm(valueRaw).replace(/[.\-]+$/, '').replace(/[-_]/g, '').replace(/^0+(?=\d)/, '')
    if (value === '') return
    const set = out.get(kind) ?? new Set<string>()
    set.add(value)
    out.set(kind, set)
  }
  for (const m of text.matchAll(SCOPE_RE)) add(m[1], m[2])
  for (const m of text.matchAll(SCOPE_PREFIX_RE)) if (!NOT_IDENT.has(norm(m[1]))) add(m[2], m[1])
  for (const m of text.matchAll(SCOPE_SUFFIX_RE)) if (!NOT_IDENT.has(norm(m[1]))) add(m[2], m[1])
  return out
}

interface Profile {
  readonly heads: ReadonlyMap<string, string>
  readonly pop: ReadonlySet<string>
  readonly scope: Scope
}

function profileOf(text: string): Profile {
  const heads = new Map<string, string>()
  const pop = new Set<string>()
  for (const m of text.matchAll(/\p{L}[\p{L}'\u2019-]*/gu)) {
    const s = stem(norm(m[0]))
    const g = CANON.get(s) ?? s
    if (HEADS.has(s) && !heads.has(g)) heads.set(g, m[0])
    if (POPS.has(s)) pop.add(s)
  }
  return { heads, pop, scope: scopeIds(text) }
}

// ─── Candidates ──────────────────────────────────────────────────────────────

interface Pos {
  readonly pi: number
  readonly passage: LocalReadPassage
  readonly start: number
  readonly end: number
  readonly text: string
}

interface Ordinary extends Pos, Profile {
  readonly durs: readonly Dur[]
  readonly neg: boolean
}

interface Exception extends Pos, Profile {
  readonly N: Dur
  readonly M: Dur
  readonly trigger: string
  readonly neg: boolean
}

function triggerRange(text: string, cueStart: number, N: Dur, M: Dur, cStart: number): [number, number] | null {
  const limit = Math.min(cStart, N.start, M.start)
  let end: number
  if (cueStart < limit) {
    let sep = -1
    for (let i = limit - 1; i > cueStart; i -= 1) {
      if (',;:'.includes(text[i])) {
        sep = i
        break
      }
    }
    end = sep > cueStart ? sep : limit
  } else {
    end = text.length
    for (let i = cueStart; i < text.length; i += 1) {
      if (',;:.'.includes(text[i])) {
        end = i
        break
      }
    }
    for (const d of [N, M]) if (d.start > cueStart && d.start < end) end = d.start
  }
  while (end > cueStart && /[\s.,;:]/.test(text[end - 1])) end -= 1
  if (end - cueStart < 3 || end - cueStart > MAX_TRIGGER) return null
  return [cueStart, end]
}

interface BareNumber {
  readonly start: number
  readonly end: number
  readonly value: number
}

const BARE_NUM_RE = new RegExp(NUM, 'iuy')
const AMBIGUOUS_WORDS = new Set(['one', 'un', 'una', 'uno', 'once'])
const IDENT_BEFORE = /(?:[#\u00a7$\u20ac\u00a3\u00a5@/\\_-]|\b(?:no|nro|num|n[u\u00fa]m|number|n[u\u00fa]mero|section|secci[o\u00f3]n|article|art[i\u00ed]culo|clause|cl[a\u00e1]usula|paragraph|p[a\u00e1]rrafo|plan|tier|level|nivel|version|versi[o\u00f3]n|id|ref|page|p[a\u00e1]gina|item|step|paso|v)\.?)\s*$/iu

/**
 * A standalone number at `pos` (just after the replacement cue) with no unit. It must be a plain
 * integer or a number word, end the clause (followed only by end, ".", ",", ";", ":" or ")"), and not
 * look like an identifier, amount, percentage, ordinal or part of a range or list.
 */
function bareNumberAt(text: string, pos: number): BareNumber | null {
  BARE_NUM_RE.lastIndex = pos
  const m = BARE_NUM_RE.exec(text)
  if (m === null) return null
  const start = pos
  const end = pos + m[0].length
  const lit = m[0]
  if (/^\d/.test(lit)) {
    if (!/^[1-9]\d*$/.test(lit)) return null
  } else if (AMBIGUOUS_WORDS.has(norm(lit))) return null
  const value = valueOf(lit, undefined)
  if (!Number.isFinite(value) || value <= 0) return null
  if (!/^\s*(?:$|[.,;:)])/.test(text.slice(end))) return null
  if (/^\s*[,;]\s*\d/.test(text.slice(end))) return null
  const before = text.slice(Math.max(0, start - 16), start)
  if (IDENT_BEFORE.test(before) || RANGE_BEFORE.test(before)) return null
  return { start, end, value }
}

function parseException(pos: Pos, durs: readonly Dur[]): Exception | null {
  const text = pos.text
  const cues = [...text.matchAll(REPL_RE)]
  if (cues.length !== 1) return null
  const cStart = cues[0].index ?? 0
  const cEnd = cStart + cues[0][0].length

  // The replaced value: the first number after the cue, past filler words only.
  let scanAt = cEnd
  for (;;) {
    const w = /^\s+(\p{L}+)/u.exec(text.slice(scanAt))
    if (w === null || !FILL.has(norm(w[1]))) break
    scanAt += w[0].length
  }
  scanAt += (/^\s*/.exec(text.slice(scanAt)) ?? [''])[0].length
  const first = durs.find((d) => d.start >= cEnd)
  let M: Dur | undefined
  let bare: BareNumber | null = null
  if (first !== undefined && first.start === scanAt) {
    M = first
  } else {
    bare = bareNumberAt(text, scanAt)
    if (bare === null) return null
  }
  const mEnd = M !== undefined ? M.end : (bare as BareNumber).end

  let N: Dur | undefined
  for (const d of durs) {
    if (d.end <= cStart && cStart - d.end <= 70 && !/[.;:]/.test(text.slice(d.end, cStart))) N = d
  }
  if (N === undefined) {
    N = durs.find((d) => d.start >= mEnd && d.start - mEnd <= 50 && !/[.;:]/.test(text.slice(mEnd, d.start)))
  }
  if (N === undefined) return null
  if (M === undefined) {
    // Standalone replaced number: unit, day kind and direction are those of the replacement N.
    const b = bare as BareNumber
    const pre = text.slice(Math.max(0, b.start - 24), b.start)
    M = {
      start: b.start,
      end: b.end,
      literal: text.slice(b.start, b.end),
      value: b.value,
      unit: N.unit,
      kind: N.kind,
      bound: BOUND_MAX.test(pre) ? 'max' : BOUND_MIN.test(pre) ? 'min' : null,
      range: false,
      dir: N.dir,
      ev: N.ev,
    }
  }
  if (N === M) return null
  for (const d of [N, M]) if (d.range || !Number.isFinite(d.value)) return null
  if (N.unit === M.unit && N.value === M.value && N.kind === M.kind) return null
  if (N.dir === 'mixed' || M.dir === 'mixed') return null
  if (N.dir !== null && M.dir !== null && N.dir !== M.dir) return null

  const cond = [...text.matchAll(COND_RE)].find((m) => {
    const i = m.index ?? 0
    return i < cStart || i >= M.end
  })
  if (cond === undefined) return null
  const range = triggerRange(text, cond.index ?? 0, N, M, cStart)
  if (range === null) return null
  const [ts, te] = range
  if (durs.some((d) => d !== N && d !== M && !(d.start >= ts && d.end <= te))) return null

  const outside = `${text.slice(0, ts)} ${text.slice(te)}`
  const lo = Math.min(N.start, M.start, cStart)
  const hi = Math.max(N.end, M.end, cEnd)
  if (hasNeg(text.slice(lo, hi))) return null
  const profile = profileOf(outside)
  if (profile.heads.size === 0) return null
  return { ...pos, ...profile, N, M, trigger: text.slice(ts, te), neg: hasNeg(outside) }
}

const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase()

/** The main clause of a conditional ordinary sentence: its own condition wording is left out. */
function consequentOf(text: string): string {
  const m = [...text.matchAll(COND_RE)][0]
  if (m === undefined) return text
  const idx = m.index ?? 0
  let cons: string
  if (text.slice(0, idx).trim() === '') {
    const sep = /[,;:]/.exec(text.slice(idx + m[0].length))
    if (sep === null) return text
    cons = text.slice(idx + m[0].length + (sep.index ?? 0) + 1)
  } else cons = text.slice(0, idx)
  return DUR_TEST.test(cons) ? cons : text
}

function scopeFits(e: Scope, c: Scope): boolean {
  for (const [k, cv] of c) {
    const ev = e.get(k)
    if (ev === undefined || ![...cv].some((x) => ev.has(x))) return false
  }
  for (const [k, ev] of e) {
    const cv = c.get(k)
    if (cv !== undefined && ![...ev].some((x) => cv.has(x))) return false
  }
  return true
}

interface Fit {
  readonly dO: Dur
}

function fitOf(e: Exception, c: Ordinary): Fit | null {
  if (c.durs.length > MAX_DURS || c.durs.some((d) => d.range || !Number.isFinite(d.value))) return null
  const dO = c.durs.find((d) => d.value === e.M.value && d.unit === e.M.unit)
  if (dO === undefined) return null
  if (c.durs.some((d) => d.value !== dO.value || d.unit !== dO.unit)) return null
  if (dO.bound !== e.M.bound) return null
  if (dO.kind !== null && e.M.kind !== null && dO.kind !== e.M.kind) return null
  const dirs = [dO.dir, e.M.dir, e.N.dir]
  if (dirs.includes('mixed')) return null
  if (new Set(dirs.filter((d) => d !== null)).size > 1) return null
  // Explicit event phrases must name the same event; one side stating none is not a conflict.
  const evs = [dO.ev, e.M.ev, e.N.ev].filter((x): x is EventRef => x !== null)
  if (evs.some((x) => x.dir !== evs[0].dir || x.key !== evs[0].key)) return null
  if (c.neg !== e.neg) return null
  for (const k of e.heads.keys()) if (!c.heads.has(k)) return null
  if (c.pop.size > 0 && e.pop.size > 0 && ![...e.pop].some((x) => c.pop.has(x))) return null
  if (!scopeFits(e.scope, c.scope)) return null
  return { dO }
}

function sideOf(c: Pos): RelationSide {
  return {
    passage: c.passage,
    start: c.start,
    end: c.end,
    text: c.text,
    qualifications: c.passage.marked.filter((s) => s.start !== c.start),
  }
}

// ─── Trigger definition (optional evidence) ──────────────────────────────────

const MAX_DEF_SENTENCES = 5000
const MAX_DEF_CANDIDATES = 60

/** Wording that says an event takes effect (English and Spanish). Must occur exactly once in a definition. */
const EFFECT_RE = new RegExp(
  '(?<![\\p{L}])(?:(?:shall|will)\\s+)?(?:takes?\\s+effect|becomes?\\s+effective|(?:is|are)\\s+(?:deemed\\s+|considered\\s+)?effective|(?:enters?|comes?)\\s+into\\s+(?:effect|force)' +
    '|surten?\\s+(?:sus\\s+)?efectos?|surtir[a\u00e1]n?\\s+(?:sus\\s+)?efectos?|entran?\\s+en\\s+(?:vigor|vigencia)|entrar[a\u00e1]n?\\s+en\\s+(?:vigor|vigencia)' +
    '|se\\s+(?:hace|har[a\u00e1]|vuelve|volver[a\u00e1]|considera|considerar[a\u00e1])\\s+efectiv[oa]|(?:es|ser[a\u00e1])\\s+efectiv[oa])(?![\\p{L}])',
  'giu',
)
/** The single word that must open what follows the effect wording. */
const DEF_TRIG_RE = new RegExp(
  '^\\s*(?:when|upon|once|as\\s+soon\\s+as|on\\s+the\\s+date\\s+(?:that|on\\s+which|when)|cuando|una\\s+vez\\s+que|en\\s+cuanto|tan\\s+pronto\\s+como|en\\s+el\\s+momento\\s+en\\s+que|desde\\s+que|a\\s+partir\\s+de\\s+que)(?![\\p{L}])',
  'iu',
)
const DEF_NESTED = /(?<![\p{L}])(?:when|whenever|upon|once|cuando|una\s+vez)(?![\p{L}])/iu
/** Alternatives, conditions, exceptions and contrasts: a definition with any of them is not plain. */
const DEF_BLOCK =
  /(?<![\p{L}])(?:or|either|whichever|earlier|earliest|later|latest|alternatively|otherwise|if|unless|provided|except|excluding|subject|only|until|but|however|although|though|o|u|ya\s+sea|salvo|excepto|si|siempre|sujeto|solo|s\u00f3lo|hasta|pero|aunque|primero|ocurra|ocurre)(?![\p{L}])|\//iu

interface ParsedDefinition {
  readonly stems: ReadonlySet<string>
  readonly poss: string
}

interface DefinitionCandidate {
  readonly pos: Pos
  /** Null when the sentence speaks of an effect but is not one plain affirmative definition. */
  readonly parsed: ParsedDefinition | null
  /** Every event-like word of the sentence, used only to notice unreadable statements about the same event. */
  readonly stems: ReadonlySet<string>
}

/** "<Event> takes effect when <something>": a plain affirmative definition, or null. */
function parseDefinition(text: string): ParsedDefinition | null {
  const found = [...text.matchAll(EFFECT_RE)]
  if (found.length !== 1) return null
  const at = found[0].index ?? 0
  const subject = text.slice(0, at).trim()
  const rest = text.slice(at + found[0][0].length)
  if (subject === '' || subject.length > 80 || EV_STOP.test(subject) || DEF_BLOCK.test(subject)) return null
  const trig = DEF_TRIG_RE.exec(rest)
  if (trig === null) return null
  const remainder = rest.slice(trig[0].length).replace(/[\s.]+$/, '')
  if (remainder.length > 300 || !/\p{L}{3}/u.test(remainder)) return null
  if (/\d/.test(remainder) || DEF_NESTED.test(remainder) || DEF_BLOCK.test(remainder)) return null
  if (hasNeg(text) || DUR_TEST.test(text)) return null
  const stemSet = eventStems(subject)
  return stemSet === null ? null : { stems: stemSet, poss: possOf(subject) }
}

/** Bounded scan for sentences that say something takes effect. `complete` is false when a cap was reached. */
function collectDefinitions(passages: readonly LocalReadPassage[]): { cands: DefinitionCandidate[]; complete: boolean } {
  const cands: DefinitionCandidate[] = []
  let seen = 0
  for (let pi = 0; pi < passages.length; pi += 1) {
    const passage = passages[pi]
    for (const s of sentencesOf(passage.text)) {
      seen += 1
      if (seen > MAX_DEF_SENTENCES) return { cands, complete: false }
      if (!has(EFFECT_RE, s.text)) continue
      if (s.text.length > MAX_SENTENCE || cands.length >= MAX_DEF_CANDIDATES) return { cands, complete: false }
      cands.push({
        pos: { pi, passage, start: s.start, end: s.end, text: s.text },
        parsed: parseDefinition(s.text),
        stems: eventStems(s.text) ?? new Set<string>(),
      })
    }
  }
  return { cands, complete: true }
}

const subsetOf = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].every((x) => b.has(x))

/**
 * The one sentence that defines when the event both durations name takes effect, or null. Both
 * duration clauses must state the same event; exactly one other sentence may speak of it (or of a
 * broader / narrower form of it) and it must be a plain definition of exactly that event.
 */
function definitionFor(
  cands: readonly DefinitionCandidate[],
  ordinary: Ordinary,
  exception: Exception,
  dO: Dur,
): TriggerDefinition | null {
  const evO = dO.ev
  const evE = exception.N.ev ?? exception.M.ev
  if (evO === null || evE === null) return null
  const evs = [dO.ev, exception.M.ev, exception.N.ev].filter((x): x is EventRef => x !== null)
  if (evs.some((x) => x.key !== evO.key || x.dir !== evO.dir || x.poss !== evO.poss)) return null
  const event = new Set(evO.key.split('|'))

  const relevant = cands.filter((c) => {
    const p = c.pos
    if (p.passage.key === ordinary.passage.key && p.start === ordinary.start) return false
    if (p.passage.key === exception.passage.key && p.start === exception.start) return false
    return c.parsed !== null
      ? subsetOf(c.parsed.stems, event) || subsetOf(event, c.parsed.stems)
      : subsetOf(event, c.stems)
  })
  if (relevant.length !== 1) return null
  const [only] = relevant
  const parsed = only.parsed
  if (parsed === null || parsed.stems.size !== event.size || !subsetOf(parsed.stems, event)) return null
  if (parsed.poss !== '' && parsed.poss !== evO.poss) return null
  const doc = only.pos.passage.docId
  if (doc !== ordinary.passage.docId && doc !== exception.passage.docId) return null
  return { side: sideOf(only.pos), event: evO.phrase }
}

// ─── Annex reference + definition (optional evidence) ────────────────────────

const MAX_REFS = 60

interface RefShape {
  readonly re: RegExp
  readonly event: number
  readonly target: number
}

/** Exact explicit pointer sentences: "The effective time of X is defined in T", "See T for when X takes effect" (and Spanish). */
const REF_SHAPES: readonly RefShape[] = [
  { re: /^\s*The\s+effective\s+(?:time|moment)\s+of\s+(.+?)\s+(?:is|are)\s+defined\s+in\s+(.+?)\s*\.?\s*$/isu, event: 1, target: 2 },
  { re: /^\s*See\s+(.+?)\s*,?\s*for\s+when\s+(.+?)\s+takes?\s+effect\s*\.?\s*$/isu, event: 2, target: 1 },
  { re: /^\s*El\s+momento\s+efectivo\s+(?:de|del)\s+(.+?)\s+se\s+define\s+en\s+(.+?)\s*\.?\s*$/isu, event: 1, target: 2 },
  { re: /^\s*Consulte\s+(.+?)\s*,?\s*para\s+determinar\s+cu[a\u00e1]ndo\s+surten?\s+efectos?\s+(.+?)\s*\.?\s*$/isu, event: 2, target: 1 },
]
const REF_PREFILTER = /^\s*(?:The\s+effective|See\s|El\s+momento|Consulte\s)/iu
const VERSION_SPEC = /^(?:\s*\(\s*(?:version|versi[o\u00f3]n)\s+([^()]+?)\s*\)|\s*,\s*(?:version|versi[o\u00f3]n)\s+([^,()]+?))$/iu

interface RefCandidate {
  readonly pos: Pos
  readonly eventKey: string
  readonly poss: string
  readonly event: string
  readonly target: string
}

interface DocInfo {
  readonly docId: string
  readonly title: string
  readonly version: string
  readonly versionIsFingerprint: boolean
}

function parseReference(pos: Pos): RefCandidate | null {
  if (!REF_PREFILTER.test(pos.text) || DUR_TEST.test(pos.text) || hasNeg(pos.text)) return null
  for (const shape of REF_SHAPES) {
    const m = shape.re.exec(pos.text)
    if (m === null) continue
    const event = m[shape.event].trim()
    if (event === '' || EV_STOP.test(event)) return null
    const key = eventKey(event)
    if (key === null) return null
    return { pos, eventKey: key, poss: possOf(event), event, target: m[shape.target].trim() }
  }
  return null
}

function collectReferences(passages: readonly LocalReadPassage[]): { refs: RefCandidate[]; complete: boolean } {
  const refs: RefCandidate[] = []
  let seen = 0
  for (let pi = 0; pi < passages.length; pi += 1) {
    const passage = passages[pi]
    for (const s of sentencesOf(passage.text)) {
      seen += 1
      if (seen > MAX_DEF_SENTENCES) return { refs, complete: false }
      if (!REF_PREFILTER.test(s.text)) continue
      if (s.text.length > MAX_SENTENCE) continue
      const r = parseReference({ pi, passage, start: s.start, end: s.end, text: s.text })
      if (r === null) continue
      if (refs.length >= MAX_REFS) return { refs, complete: false }
      refs.push(r)
    }
  }
  return { refs, complete: true }
}

function docsOf(passages: readonly LocalReadPassage[]): DocInfo[] {
  const map = new Map<string, DocInfo>()
  for (const p of passages) {
    if (!map.has(p.docId)) {
      map.set(p.docId, { docId: p.docId, title: p.docTitle, version: p.version, versionIsFingerprint: p.versionIsFingerprint })
    }
  }
  return [...map.values()]
}

const ws = (s: string): string => s.replace(/\s+/g, ' ').trim()

/** The one supplied document whose exact title (and exact cited version, when cited) the pointer names. */
function resolveTarget(chunk: string, docs: readonly DocInfo[]): { doc: DocInfo; cited: string | null } | null {
  const variants = [ws(chunk)]
  if (/[.]$/.test(variants[0])) variants.push(variants[0].slice(0, -1).trim())
  const hits: { doc: DocInfo; cited: string | null }[] = []
  for (const doc of docs) {
    const title = ws(doc.title)
    if (title === '') continue
    for (const v of variants) {
      if (!v.startsWith(title)) continue
      const rest = v.slice(title.length)
      let cited: string | null = null
      if (rest !== '') {
        const vm = VERSION_SPEC.exec(rest)
        if (vm === null) continue
        cited = ws(vm[1] ?? vm[2] ?? '')
        if (cited === '') continue
      }
      if (cited !== null && (doc.versionIsFingerprint || ws(doc.version) !== cited)) continue
      if (!hits.some((h) => h.doc.docId === doc.docId)) hits.push({ doc, cited })
      break
    }
  }
  return hits.length === 1 ? hits[0] : null
}

/** The event both durations name, only when every stated event agrees exactly. */
function anchoredEvent(exception: Exception, dO: Dur): EventRef | null {
  const evs = [dO.ev, exception.M.ev, exception.N.ev].filter((x): x is EventRef => x !== null)
  if (evs.length === 0 || dO.ev === null || (exception.N.ev ?? exception.M.ev) === null) return null
  const first = evs[0]
  return evs.every((x) => x.key === first.key && x.dir === first.dir && x.poss === first.poss) ? first : null
}

interface AnnexResult {
  /** A pointer naming the same event exists in a clause source, whether or not it resolved. */
  readonly pointed: boolean
  readonly reference: TriggerReference | null
}

function annexFor(
  cands: readonly DefinitionCandidate[],
  refs: readonly RefCandidate[],
  docs: readonly DocInfo[],
  ordinary: Ordinary,
  exception: Exception,
  ev: EventRef,
): AnnexResult {
  const clauseDocs = new Set([ordinary.passage.docId, exception.passage.docId])
  const mine = refs.filter(
    (r) => clauseDocs.has(r.pos.passage.docId) && r.eventKey === ev.key && r.poss === ev.poss,
  )
  if (mine.length === 0) return { pointed: false, reference: null }
  if (mine.length !== 1) return { pointed: true, reference: null }
  const ref = mine[0]
  const hit = resolveTarget(ref.target, docs)
  if (hit === null || clauseDocs.has(hit.doc.docId)) return { pointed: true, reference: null }

  const event = new Set(ev.key.split('|'))
  const relevant = cands.filter((c) => {
    const p = c.pos
    const same = (o: Pos): boolean => p.passage.key === o.passage.key && p.start === o.start
    if (same(ordinary) || same(exception) || same(ref.pos)) return false
    return c.parsed !== null
      ? subsetOf(c.parsed.stems, event) || subsetOf(event, c.parsed.stems)
      : subsetOf(event, c.stems)
  })
  if (relevant.length !== 1) return { pointed: true, reference: null }
  const [only] = relevant
  const parsed = only.parsed
  if (parsed === null || parsed.stems.size !== event.size || !subsetOf(parsed.stems, event)) return { pointed: true, reference: null }
  if (parsed.poss !== '' && parsed.poss !== ev.poss) return { pointed: true, reference: null }
  if (only.pos.passage.docId !== hit.doc.docId) return { pointed: true, reference: null }
  return {
    pointed: true,
    reference: {
      reference: sideOf(ref.pos),
      definition: sideOf(only.pos),
      event: ref.event,
      target: hit.doc,
      citedVersion: hit.cited,
    },
  }
}

// ─── Deemed-receipt definition for a numbered clause (optional evidence) ─────

const MAX_HEAD_SCAN = 200

const CL_ID = '[\\p{L}\\p{N}](?:[\\p{L}\\p{N}.\\-]*[\\p{L}\\p{N}])?'
const CLAUSE_LEAD_RE = new RegExp(
  `^\\s*(?:For\\s+purposes\\s+of\\s+Clause|A\\s+efectos\\s+de\\s+la\\s+cl[a\u00e1]usula)\\s+(${CL_ID})\\s*,`,
  'iu',
)
const RECEIPT_CUE = /(?<![\p{L}])(?:received|receipt|recibid[oa]s?|recib(?:e|en|ir)|recepci[o\u00f3]n)(?![\p{L}])/iu
const HEADING_RE = new RegExp(
  `^\\s*(?:(Clause|Cl[a\u00e1]usula)|Section|Secci[o\u00f3]n|Article|Art[i\u00ed]culo)\\s+(${CL_ID})\\s*[.:]?\\s*$`,
  'iu',
)

/** "For purposes of Clause X, the <event> notice is deemed received when <trigger>" (and Spanish). */
const RECEIPT_DEF_SHAPES: readonly RegExp[] = [
  new RegExp(
    `^\\s*For\\s+purposes\\s+of\\s+Clause\\s+(${CL_ID})\\s*,\\s*the\\s+(.+?\\s+notice)\\s+(?:is|shall\\s+be)\\s+deemed\\s+(?:to\\s+be\\s+)?received\\s+(?:when|upon|once)\\s+(.+?)\\s*\\.?\\s*$`,
    'iu',
  ),
  new RegExp(
    `^\\s*A\\s+efectos\\s+de\\s+la\\s+cl[a\u00e1]usula\\s+(${CL_ID})\\s*,\\s*se\\s+entender[a\u00e1]\\s+recibido\\s+el\\s+(aviso\\s+de\\s+.+?)\\s+cuando\\s+(.+?)\\s*\\.?\\s*$`,
    'iu',
  ),
]
/** "For purposes of Clause X, see <title> (version V) for when the <event> notice is deemed received" (and Spanish). */
const RECEIPT_PTR_SHAPES: readonly RegExp[] = [
  new RegExp(
    `^\\s*For\\s+purposes\\s+of\\s+Clause\\s+(${CL_ID})\\s*,\\s*see\\s+(.+?)\\s*,?\\s*for\\s+when\\s+the\\s+(.+?\\s+notice)\\s+is\\s+deemed\\s+(?:to\\s+be\\s+)?received\\s*\\.?\\s*$`,
    'iu',
  ),
  new RegExp(
    `^\\s*A\\s+efectos\\s+de\\s+la\\s+cl[a\u00e1]usula\\s+(${CL_ID})\\s*,\\s*consulte\\s+(.+?)\\s*,?\\s*para\\s+determinar\\s+cu[a\u00e1]ndo\\s+se\\s+entender[a\u00e1]\\s+recibido\\s+el\\s+(aviso\\s+de\\s+.+?)\\s*\\.?\\s*$`,
    'iu',
  ),
]

const RECEIPT_STEM = CANON.get(stem('receipt')) ?? stem('receipt')
const NOTICE_STEMS = stems('notice notices notification notificacion aviso avisos')
const SEND_STEMS = stems(
  'send sent sending dispatch dispatched mail mailed mailing post posted posting envio enviar enviado enviada despacho despachar remitir remitido emision emitir emitido',
)

interface ReceiptItem {
  /** 'def' and 'ptr' are plain readable shapes; 'loose' speaks of receipt for a clause but cannot be read plainly. */
  readonly kind: 'def' | 'ptr' | 'loose'
  readonly pos: Pos
  /** Normalised clause identifier. */
  readonly clause: string
  readonly clauseRaw: string
  /** Event stems of the named notice (whole sentence for 'loose'). */
  readonly stems: ReadonlySet<string>
  readonly poss: string
  readonly event: string
  readonly target: string
}

/** The clause identifier is compared exactly (case and accents folded), never by position. */
const clauseKey = (id: string): string => norm(id)

function plainTrigger(sentence: string, trigger: string): boolean {
  const t = trigger.trim()
  if (t.length > 300 || !/\p{L}{3}/u.test(t)) return false
  if (/\d/.test(t) || DEF_NESTED.test(t) || DEF_BLOCK.test(t)) return false
  return !hasNeg(sentence) && !DUR_TEST.test(sentence)
}

function parseReceiptSentence(pos: Pos): ReceiptItem | null {
  const lead = CLAUSE_LEAD_RE.exec(pos.text)
  if (lead === null || !has(RECEIPT_CUE, pos.text)) return null
  const loose: ReceiptItem = {
    kind: 'loose',
    pos,
    clause: clauseKey(lead[1]),
    clauseRaw: lead[1],
    stems: eventStems(pos.text) ?? new Set<string>(),
    poss: '',
    event: '',
    target: '',
  }
  if (hasNeg(pos.text) || DUR_TEST.test(pos.text)) return loose
  for (const re of RECEIPT_DEF_SHAPES) {
    const m = re.exec(pos.text)
    if (m === null) continue
    const event = m[2].trim()
    const set = EV_STOP.test(event) ? null : eventStems(event)
    if (set === null || !plainTrigger(pos.text, m[3])) return loose
    return { ...loose, kind: 'def', clauseRaw: m[1], stems: set, poss: possOf(event), event }
  }
  for (const re of RECEIPT_PTR_SHAPES) {
    const m = re.exec(pos.text)
    if (m === null) continue
    const event = m[3].trim()
    const set = EV_STOP.test(event) ? null : eventStems(event)
    if (set === null || m[2].trim() === '') return loose
    return { ...loose, kind: 'ptr', clauseRaw: m[1], stems: set, poss: possOf(event), event, target: m[2].trim() }
  }
  return loose
}

function collectReceipt(passages: readonly LocalReadPassage[]): { items: ReceiptItem[]; complete: boolean } {
  const items: ReceiptItem[] = []
  let seen = 0
  for (let pi = 0; pi < passages.length; pi += 1) {
    const passage = passages[pi]
    for (const s of sentencesOf(passage.text)) {
      seen += 1
      if (seen > MAX_DEF_SENTENCES) return { items, complete: false }
      if (!has(CLAUSE_LEAD_RE, s.text) || !has(RECEIPT_CUE, s.text)) continue
      if (s.text.length > MAX_SENTENCE || items.length >= MAX_REFS) return { items, complete: false }
      const item = parseReceiptSentence({ pi, passage, start: s.start, end: s.end, text: s.text })
      if (item !== null) items.push(item)
    }
  }
  return { items, complete: true }
}

/** The notice event stems (receipt removed) of an exact "after receipt of the <event> notice" anchor, or null. */
function receiptAnchor(ev: EventRef): Set<string> | null {
  if (ev.dir !== 'after') return null
  const all = new Set(ev.key.split('|'))
  if (!all.has(RECEIPT_STEM)) return null
  all.delete(RECEIPT_STEM)
  if (all.size < 2 || ![...all].some((x) => NOTICE_STEMS.has(x)) || [...all].some((x) => SEND_STEMS.has(x))) return null
  return all
}

/** Inline lead-in exactly at paragraph start: "Clause 7. text", "Cláusula 7.2. texto" (or Section / Article, another scope). */
const INLINE_HEADING_RE = new RegExp(
  `^(?:(Clause|Cl[a\u00e1]usula)|Section|Secci[o\u00f3]n|Article|Art[i\u00ed]culo)\\s+(${CL_ID})\\.\\s+(?=\\S)`,
  'iu',
)
/** Inline bare numeric lead-in exactly at paragraph start: "7. text", "7.2. text". The whole dotted ID is consumed. */
const BARE_HEADING_RE = /^(\d+(?:\.\d+)*)\.\s+(?=\S)/u

interface ParsedHeading {
  /** 'clause' headings can scope a receipt definition; 'other' (Section, Article) headings only end a scope. */
  readonly scope: 'clause' | 'other'
  readonly id: string
  /** The real slice of the passage text that is the heading (never synthesized). */
  readonly start: number
  readonly end: number
}

/**
 * One numbered heading of a passage: the whole passage as a standalone heading, or a conventional
 * inline lead-in anchored at the very start of the passage. Anything else is not a heading.
 */
function parseHeading(text: string): ParsedHeading | null {
  const s = HEADING_RE.exec(text)
  if (s !== null) {
    const trimmed = text.trim()
    const start = text.length - text.trimStart().length
    return { scope: s[1] === undefined ? 'other' : 'clause', id: clauseKey(s[2]), start, end: start + trimmed.length }
  }
  const k = INLINE_HEADING_RE.exec(text)
  if (k !== null) {
    return { scope: k[1] === undefined ? 'other' : 'clause', id: clauseKey(k[2]), start: 0, end: k[0].trimEnd().length }
  }
  const b = BARE_HEADING_RE.exec(text)
  if (b !== null) return { scope: 'clause', id: clauseKey(b[1]), start: 0, end: b[0].trimEnd().length }
  return null
}

/**
 * The heading that governs a passage: its own inline lead-in, else the nearest preceding heading of the
 * same document. A nearest heading of another scope (Section, Article) ends the search without a result.
 */
function headingFor(passages: readonly LocalReadPassage[], pi: number): { clause: string; pos: Pos } | null {
  const docId = passages[pi].docId
  for (let j = pi, n = 0; j >= 0 && n < MAX_HEAD_SCAN; j -= 1, n += 1) {
    const p = passages[j]
    if (p.docId !== docId) return null
    const h = parseHeading(p.text)
    if (h === null) continue
    if (h.scope === 'other') return null
    return { clause: h.id, pos: { pi: j, passage: p, start: h.start, end: h.end, text: p.text.slice(h.start, h.end) } }
  }
  return null
}

const setEq = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && subsetOf(a, b)

function receiptFor(
  items: readonly ReceiptItem[],
  passages: readonly LocalReadPassage[],
  docs: readonly DocInfo[],
  ordinary: Ordinary,
  exception: Exception,
  ev: EventRef,
  anchor: ReadonlySet<string>,
): ReceiptDefinition | null {
  const hc = headingFor(passages, ordinary.pi)
  const he = headingFor(passages, exception.pi)
  // Both clauses must sit under the same actual heading occurrence of the same source, not merely equal IDs.
  if (
    hc === null ||
    he === null ||
    hc.clause !== he.clause ||
    hc.pos.passage.docId !== he.pos.passage.docId ||
    hc.pos.passage.key !== he.pos.passage.key ||
    hc.pos.start !== he.pos.start
  ) {
    return null
  }
  const rel = items.filter(
    (i) => i.clause === hc.clause && (i.kind === 'loose' ? subsetOf(anchor, i.stems) : setEq(i.stems, anchor)),
  )
  if (rel.some((i) => i.kind === 'loose' || (i.poss !== '' && i.poss !== ev.poss))) return null
  const defs = rel.filter((i) => i.kind === 'def')
  const clauseDocs = new Set([ordinary.passage.docId, exception.passage.docId])
  const ptrs = rel.filter((i) => i.kind === 'ptr' && clauseDocs.has(i.pos.passage.docId))
  if (defs.length !== 1 || ptrs.length > 1) return null
  const [def] = defs
  const hs = [sideOf(hc.pos)]
  if (he.pos.passage.key !== hc.pos.passage.key || he.pos.start !== hc.pos.start) hs.push(sideOf(he.pos))
  const base = { clause: def.clauseRaw, headings: hs, definition: sideOf(def.pos) }
  if (ptrs.length === 0) {
    if (!clauseDocs.has(def.pos.passage.docId)) return null
    return { ...base, event: def.event, reference: null, target: null, citedVersion: null }
  }
  const hit = resolveTarget(ptrs[0].target, docs)
  if (hit === null || clauseDocs.has(hit.doc.docId) || def.pos.passage.docId !== hit.doc.docId) return null
  return { ...base, event: ptrs[0].event, reference: sideOf(ptrs[0].pos), target: hit.doc, citedVersion: hit.cited }
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export function findLocalWindows(passages: readonly LocalReadPassage[]): LocalWindows {
  let limited = false
  let seen = 0
  const exceptions: Exception[] = []
  const index = new Map<string, Ordinary[]>()

  scan: for (let pi = 0; pi < passages.length; pi += 1) {
    const passage = passages[pi]
    for (const s of sentencesOf(passage.text)) {
      if (!DUR_TEST.test(s.text)) continue
      if (s.text.length > MAX_SENTENCE) {
        limited = true
        continue
      }
      seen += 1
      if (seen > MAX_SENTENCES) {
        limited = true
        break scan
      }
      const durs = findDurations(s.text)
      if (durs.length === 0 || durs.length > MAX_DURS) continue
      const pos: Pos = { pi, passage, start: s.start, end: s.end, text: s.text }

      if (has(REPL_RE, s.text)) {
        // A replacement sentence is never an ordinary clause, even when it cannot be read as an exception.
        const e = parseException(pos, durs)
        if (e === null) continue
        if (exceptions.length >= MAX_EXCEPTIONS) limited = true
        else exceptions.push(e)
        continue
      }

      const cand: Ordinary = { ...pos, ...profileOf(s.text), durs, neg: hasNeg(consequentOf(s.text)) }
      const keys = new Set(durs.filter((d) => !d.range && Number.isFinite(d.value)).map((d) => `${d.unit}|${d.value}`))
      for (const k of keys) {
        const list = index.get(k)
        if (list === undefined) index.set(k, [cand])
        else if (list.length >= MAX_BUCKET) limited = true
        else list.push(cand)
      }
    }
  }

  const windows: WindowRelation[] = []
  let defs: { cands: DefinitionCandidate[]; complete: boolean } | null = null
  let refs: { refs: RefCandidate[]; complete: boolean } | null = null
  let allDocs: DocInfo[] | null = null
  let receipt: { items: ReceiptItem[]; complete: boolean } | null = null
  for (const e of exceptions) {
    const fits: { c: Ordinary; fit: Fit }[] = []
    for (const c of index.get(`${e.M.unit}|${e.M.value}`) ?? []) {
      const fit = fitOf(e, c)
      if (fit !== null) fits.push({ c, fit })
    }
    // Two differently worded ordinary sentences fit equally well: abstain rather than choose.
    if (fits.length === 0 || new Set(fits.map((x) => collapse(x.c.text))).size !== 1) continue
    const { c, fit } = fits[0]
    if (windows.length >= MAX_RESULTS) {
      limited = true
      break
    }
    const kinds = [fit.dO.kind, e.M.kind, e.N.kind]
    const dirs = [fit.dO.dir, e.M.dir, e.N.dir]
    const direction = dirs.find((d): d is 'before' | 'after' => d === 'before' || d === 'after') ?? null
    const comparable = e.N.unit === e.M.unit && (e.N.kind === e.M.kind || e.N.kind === null || e.M.kind === null)
    let triggerDefinition: TriggerDefinition | null = null
    let triggerReference: TriggerReference | null = null
    if (fit.dO.ev !== null && (e.N.ev ?? e.M.ev) !== null) {
      if (defs === null) {
        defs = collectDefinitions(passages)
        if (!defs.complete) limited = true
      }
      if (refs === null) {
        refs = collectReferences(passages)
        if (!refs.complete) limited = true
      }
      if (defs.complete) {
        const anchored = anchoredEvent(e, fit.dO)
        if (allDocs === null) allDocs = docsOf(passages)
        const annex: AnnexResult =
          anchored !== null && refs.complete
            ? annexFor(defs.cands, refs.refs, allDocs, c, e, anchored)
            : { pointed: false, reference: null }
        if (annex.reference !== null) {
          triggerReference = annex.reference
          triggerDefinition = { side: annex.reference.definition, event: annex.reference.event }
        } else if (!annex.pointed && !(anchored !== null && !refs.complete)) {
          triggerDefinition = definitionFor(defs.cands, c, e, fit.dO)
        }
      }
    }
    let receiptDefinition: ReceiptDefinition | null = null
    const rAnchored = anchoredEvent(e, fit.dO)
    const rStems = rAnchored === null ? null : receiptAnchor(rAnchored)
    if (rAnchored !== null && rStems !== null) {
      if (receipt === null) {
        receipt = collectReceipt(passages)
        if (!receipt.complete) limited = true
      }
      if (receipt.complete) {
        if (allDocs === null) allDocs = docsOf(passages)
        receiptDefinition = receiptFor(receipt.items, passages, allDocs, c, e, rAnchored, rStems)
      }
    }
    windows.push({
      kind: 'window-replacement',
      key: `${c.pi}:${c.start}|${e.pi}:${e.start}`,
      ordinary: sideOf(c),
      exception: sideOf(e),
      ordinaryDuration: fit.dO.literal,
      replacedDuration: e.M.literal,
      replacementDuration: e.N.literal,
      trigger: e.trigger,
      change: !comparable ? 'incomparable' : e.N.value > e.M.value ? 'larger' : 'smaller',
      sharedTerms: [...e.heads.values()],
      dayType: kinds.every((k) => k === null)
        ? 'unstated'
        : kinds.some((k) => k === null)
          ? 'partial'
          : new Set(kinds).size === 1
            ? 'consistent'
            : 'differs',
      direction,
      directionPartial: direction !== null && dirs.some((d) => d === null),
      ordinaryConditional: c.passage.marked.some(
        (m) => m.start === c.start && (m.marks.includes('condition') || m.marks.includes('exclusion')),
      ),
      triggerDefinition,
      triggerReference,
      receiptDefinition,
    })
  }

  return { windows, limited }
}
