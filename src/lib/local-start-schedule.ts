/**
 * local-start-schedule.ts — one bounded, conservative check over a LocalRead: do two exclusive
 * start windows of the same event, under the same trigger, day and time basis, fail to share any
 * instant?
 *
 * It reports a card only when ALL of these have explicit wording in the sources:
 *   (a) a sentence that limits an event (a noun phrase such as "maintenance visit" / "visita") to one
 *       occurrence, optionally per trigger ("per fault notice" / "por aviso"), in ordinary prose;
 *   (b) two sentences that each make a single clock range the only window for starting that same
 *       event (the clock ranges come from clock-ranges.ts, never from a new time detector). A window
 *       may refer to the event as "that same visit" / "esa misma visita" only when a nearby sentence of
 *       the same passage names the event and at least two agreement documents or schedules; that
 *       sentence is returned as `context` so it can be quoted too;
 *   (c) both windows agree on explicit day wording (including ordinals and "next business day" /
 *       "siguiente día hábil"), time zone, scope, starting phase, trigger wording and every equipment
 *       or unit identifier found anywhere in the cited sentences.
 * The two forward ranges must then be strictly separated (compareClockRanges kind 'separate').
 * Overlap, touching ranges, a third window of the same event, a second visit, or any mismatch means
 * no card at all.
 *
 * Actor, provider and other incidental words around the start verb are not compared; the event is
 * identified by the noun phrase of the restriction itself.
 *
 * It never says which window prevails, never chooses a time and never states a legal consequence.
 * Pure and synchronous. Quoted text is always an exact slice of a passage. Work is capped and the
 * sentence index is built once per passage.
 */

import { sentencesOf, type LocalReadPassage } from './local-read'
import { clockOccurrences, compareClockRanges, type ClockOccurrence } from './clock-ranges'

export interface StartScheduleSide {
  readonly passage: LocalReadPassage
  /** Offsets of the cited sentence inside the passage text (UTF-16). */
  readonly start: number
  readonly end: number
}

export interface StartScheduleCheck {
  readonly key: string
  readonly restriction: StartScheduleSide
  /** Window that starts earlier in the day, then the later one. */
  readonly first: StartScheduleSide
  readonly second: StartScheduleSide
  readonly firstEnds: number
  readonly nextStarts: number
  /** Sentence that names the event and the schedules when a window says "that same visit". */
  readonly context?: StartScheduleSide
}

export interface StartScheduleResult {
  readonly checks: readonly StartScheduleCheck[]
  /** A cap was reached: some candidates may not have been examined. */
  readonly limited: boolean
}

const MAX_SENTENCE = 1500
const MAX_SENTENCES = 5000
const MAX_PASSAGES = 2000
const MAX_PASSAGE_CHARS = 200000
const MAX_RESTRICTIONS = 20
const MAX_WINDOWS = 30
const MAX_RESULTS = 3
const CONTEXT_LOOKBACK = 4

const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter(Boolean))
const norm = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const tokensOf = (s: string): string[] => s.match(/[\p{L}\p{N}]+/gu) ?? []
/** Plural-insensitive key. No truncation: distinct words stay distinct. */
const stem = (w: string): string => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w)
const START_RE = /^(?:start\w*|begin\w*|began|begun|commenc\w*|initiat\w*|launch\w*|inici\w*|comenz\w*|empez\w*|arranc\w*)$/
const isStart = (t: string): boolean => START_RE.test(t)
const EMPTY: ReadonlySet<string> = new Set<string>()

const STOP = words(
  `the an of to in on at by for from and or but with without may can could must shall will should would be is are was were been being it its this that these those any all each every per
   only solely exclusively just between within during before after until than then as if unless when where which who not no one two single once twice more most least maximum same such other another both either upon over under into
   out also hour hours minute minutes day days daily calendar time local window windows
   el la los las un una unos unas de del al en por para con sin y o u e que se su sus es son ser sera podra puede pueden debe deben solo solamente unicamente exclusivamente cada entre hasta desde durante antes despues tras mismo misma mismos mismas
   dia dias diario diaria calendario hora horas minutos vez sola unico unica mas menos maximo como lo le les este esta estos estas ese esa esos esas otro otra ni si cuando donde sobre bajo mediante segun ventana ventanas`,
)
/** Auxiliary / passive wording that may sit between a limiting word and the number, or after the event noun. */
const AUX = words(
  `is are be shall will may can provided performed carried out made allowed permitted offered done delivered included of a total maximum limit
   se presta prestara realiza realizara efectua efectuara podra ofrece ofrecera permite permitira incluye sera es esta hace lleva cabo dara da maximo de`,
)

function contentStems(tokens: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const t of tokens) if (t.length >= 3 && !/\d/.test(t) && !STOP.has(t) && !isStart(t)) out.add(stem(t))
  return out
}

const subset = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => {
  for (const x of a) if (!b.has(x)) return false
  return true
}
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && subset(a, b)
const union = (a: ReadonlySet<string>, b: ReadonlySet<string> | undefined): ReadonlySet<string> =>
  b === undefined || b.size === 0 ? a : new Set([...a, ...b])

const COND_RE =
  /\b(?:if|unless|provided\s+that|except|otherwise|subject\s+to|si|siempre\s+que|siempre\s+y\s+cuando|a\s+menos\s+que|salvo|excepto|en\s+caso|sujeto|de\s+lo\s+contrario)\b/
const EXCL = words('only solely exclusively solo solamente unicamente exclusivamente')
const PHASE = words(
  'before after during upon antes despues durante tras initial inicial final preliminary preliminar opening apertura closing cierre',
)
const SCOPE_KEY = words('plan tier level nivel zone zona region site sitio sede phase fase stage etapa period periodo store tienda branch sucursal location ubicacion channel canal market mercado country pais')
const SCOPE_SOLO = words(
  'trial prueba beta pilot piloto premium free gratuito basic basico enterprise empresarial weekend weekday holiday festivo feriado monday tuesday wednesday thursday friday saturday sunday lunes martes miercoles jueves viernes sabado domingo',
)

const NUM =
  '(?:a\\s+single|un\\s+solo|una\\s+sola|un\\s+unico|una\\s+unica|one|1|uno|una|un)'
const QTY_RE = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:only|just|solely|exclusively|solo|solamente|unicamente|exclusivamente)\\s+(?<gap>(?:\\p{L}+\\s+){0,3}?)${NUM}|(?:at\\s+most|no\\s+more\\s+than|not\\s+more\\s+than|a\\s+lo\\s+mas|como\\s+maximo|no\\s+mas\\s+de|maximo\\s+de)\\s+${NUM})(?![\\p{L}\\p{N}])`,
  'gu',
)
const PER_RE = /\b(?:por\s+cada|for\s+each|per\s+each|per|each|every|por|cada)\b/g
const PER_WORDS = words('per each every por cada for')

/** Words that open a trigger phrase in a window sentence (bare "por" is deliberately not one). */
const TRIG_RE = /\b(?:por\s+cada|per|each|every|cada|after|following|upon|tras|despues\s+de|luego\s+de)\s+([^,;:()]*)/g

/** Receipt wording, articles and prepositions that carry no part of the trigger noun phrase. */
const TRIG_FILLER = words(
  `receiving receive receives received receipt recibir recibiendo recibido recibida recibe recibo recepcion upon
   a an the of de del la el los las un una al lo some any`,
)
/** Explicit boundaries that end the trigger noun phrase (named equipment, time wording, verbs). */
const TRIG_END = words(
  `for para in en on at within by and y o or u e when cuando while mientras before antes until hasta with con without sin
   between entre from desde to may can shall will must should might podra puede pueden debe deben sera is are es son was were`,
)

/** Content stems of the actual noun phrase of a trigger, up to the first explicit boundary. */
function triggerStems(toks: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const t of toks) {
    if (TRIG_END.has(t) || isStart(t) || ID_LABELS.has(t) || /\d/.test(t)) break
    if (TRIG_FILLER.has(t) || t.length < 3 || STOP.has(t)) continue
    out.add(stem(t))
    if (out.size >= 6) break
  }
  return out
}

const ZONE_RE =
  /\b(?:utc|gmt)(?:\s*[+\-\u2212]\s*\d{1,2}(?::\d{2})?)?|\b[ecmp][sd]t\b|\b(?:local|server|servidor)\s+time\b|\bhora\s+(?:local|del\s+servidor|del\s+centro|del\s+este|del\s+pacifico)\b|\bzona\s+horaria\b|\btime\s+zone\b/g

// ─── Day wording ─────────────────────────────────────────────────────────────

const DET: Readonly<Record<string, string>> = {
  same: 'same', that: 'same', this: 'same', mismo: 'same', ese: 'same', este: 'same', dicho: 'same',
  next: 'next', following: 'next', siguiente: 'next', proximo: 'next',
  previous: 'prev', prior: 'prev', anterior: 'prev',
  each: 'each', every: 'each', cada: 'each',
  first: 'o1', second: 'o2', third: 'o3', fourth: 'o4', fifth: 'o5',
  primer: 'o1', primero: 'o1', segundo: 'o2', tercer: 'o3', tercero: 'o3', cuarto: 'o4', quinto: 'o5',
}
const adjOf = (a: string | undefined): string =>
  a === undefined || a === ''
    ? ''
    : /^(?:business|working|banking|habil|habiles|laborable|laborables)$/.test(a)
      ? '+biz'
      : '+cal'
const DAY_EN = /(?<![\p{L}\p{N}])(same|that|this|next|following|previous|prior|each|every|first|second|third|fourth|fifth|(\d+)(?:st|nd|rd|th))\s+(?:(business|working|banking|calendar)\s+)?day(?![\p{L}\p{N}])/gu
const DAY_ES = /(?<![\p{L}\p{N}])(mismo|ese|este|dicho|siguiente|proximo|anterior|cada|primer|primero|segundo|tercer|tercero|cuarto|quinto)\s+dia(?:\s+(habil|laborable|natural|calendario))?(?![\p{L}\p{N}])/gu
const DAY_ES2 = /(?<![\p{L}\p{N}])dia\s+(?:(habil|laborable|natural|calendario)\s+)?(siguiente|proximo|anterior|mismo)(?:\s+(habil|laborable|natural|calendario))?(?![\p{L}\p{N}])/gu
const DAY_ES3 = /(?<![\p{L}\p{N}])dia\s+(habil|laborable|natural|calendario)\s+(siguiente|proximo|anterior)(?![\p{L}\p{N}])/gu
const DAY_BARE = /(?<![\p{L}\p{N}])(?:(business|working|banking|calendar)\s+days?|dias?\s+(habil|habiles|laborable|laborables|natural|naturales|calendario))(?![\p{L}\p{N}])/gu
const DAY_NUM = /(?<![\p{L}\p{N}])(?:day|dia)\s+(\d{1,2})(?![\p{L}\p{N}:])/gu
const DAY_COUNT = /(?<![\p{L}\p{N}:])(\d+|one|two|three|four|five|un|dos|tres|cuatro|cinco)\s+(?:(business|working|calendar)\s+)?(?:days|dias)(?:\s+(habiles|laborables|naturales))?(?![\p{L}\p{N}])/gu
const DAY_MISC: readonly (readonly [string, RegExp])[] = [
  ['each', /\bdaily\b|\bdiari[oa]mente\b|\btodos\s+los\s+dias\b|\bdiari[oa]\b/],
  ['dayof', /\bday\s+of\b|\bdia\s+de\b/],
  ['next', /\bday\s+after\b/],
  ['prev', /\bday\s+before\b/],
]

function dayKinds(n: string): Set<string> {
  const out = new Set<string>()
  for (const m of n.matchAll(DAY_EN)) out.add(`${m[2] !== undefined ? `o${m[2]}` : (DET[m[1]] ?? m[1])}${adjOf(m[3])}`)
  for (const m of n.matchAll(DAY_ES)) out.add(`${DET[m[1]] ?? m[1]}${adjOf(m[2])}`)
  for (const m of n.matchAll(DAY_ES2)) out.add(`${DET[m[2]] ?? m[2]}${adjOf(m[1] ?? m[3])}`)
  for (const m of n.matchAll(DAY_ES3)) out.add(`${DET[m[2]] ?? m[2]}${adjOf(m[1])}`)
  for (const m of n.matchAll(DAY_BARE)) out.add(`bare${adjOf(m[1] ?? m[2])}`)
  for (const m of n.matchAll(DAY_NUM)) out.add(`n${m[1]}`)
  for (const m of n.matchAll(DAY_COUNT)) out.add(`after${m[1]}${adjOf(m[2] ?? m[3])}`)
  for (const [kind, re] of DAY_MISC) if (re.test(n)) out.add(kind)
  return out
}

// ─── Identifiers (equipment, units, serials) ─────────────────────────────────

const ID_TOKEN_RE = /[\p{L}\p{N}]+(?:[-_/][\p{L}\p{N}]+)*/gu
const ORDINAL_RE = /^\d+(?:st|nd|rd|th|o|a|er|ro|do|to|vo|\u00ba|\u00aa)$/
const ZONE_WORDS = words('utc gmt est edt cst cdt mst mdt pst pdt am pm')
const ID_LABELS = words(
  `unit units unidad unidades equipment equipo equipos device dispositivo model modelo machine maquina boiler caldera elevator ascensor serial serie asset tag pump bomba generator generador printer impresora vehicle vehiculo chiller`,
)
const SCHED_LABELS = words(
  `schedule schedules annex annexes appendix exhibit addendum attachment agreement contract order terms anexo anexos apendice calendario horario adenda contrato acuerdo programa cronograma documento document condiciones terminos`,
)
const BOTH_RE = /\b(?:both|ambos|ambas|respectively|respectivamente)\b/

function idsOf(text: string): Set<string> {
  const out = new Set<string>()
  const raw = text.replace(/\d{1,2}:\d{2}/g, ' ').match(ID_TOKEN_RE) ?? []
  raw.forEach((tok, i) => {
    const t = norm(tok)
    if (ORDINAL_RE.test(t)) return
    if (/\d/.test(t) && !/^\d+$/.test(t)) {
      out.add(t)
      return
    }
    if (/^\p{Lu}{2,}$/u.test(tok) && !ZONE_WORDS.has(t)) {
      out.add(t)
      return
    }
    const prev = i > 0 ? norm(raw[i - 1]) : ''
    // A capitalised name may precede the label ("Cypress unit").
    if (ID_LABELS.has(t) && i > 1) {
      const pt = raw[i - 1]
      const pn = norm(pt)
      if (/^\p{Lu}/u.test(pt) && pn.length >= 3 && !STOP.has(pn) && !ID_LABELS.has(pn) && !SCHED_LABELS.has(pn) && !ZONE_WORDS.has(pn)) out.add(pn)
    }
    if (ID_LABELS.has(prev) && (/^\d+$/.test(t) || /^\p{Lu}/u.test(tok)) && !STOP.has(t) && !SCHED_LABELS.has(t)) out.add(t)
  })
  return out
}

// ─── Sentence index ──────────────────────────────────────────────────────────

interface Info {
  readonly id: string
  readonly passage: LocalReadPassage
  readonly start: number
  readonly end: number
  readonly text: string
  readonly tokens: readonly string[]
  readonly stems: ReadonlySet<string>
  readonly scope: ReadonlySet<string>
  readonly cond: boolean
  readonly days: ReadonlySet<string>
  readonly zones: ReadonlySet<string>
  readonly ids: ReadonlySet<string>
  readonly trigger: ReadonlySet<string>
  /** Position inside the passage's sentence list (which holds null for skipped oversize sentences). */
  readonly idx: number
  readonly list: readonly (Info | null)[]
}

interface PassageIndex {
  readonly starts: number[]
  readonly ends: number[]
  readonly infos: (Info | null)[]
}

function analyse(
  passage: LocalReadPassage,
  s: { start: number; end: number; text: string },
  idx: number,
  list: readonly (Info | null)[],
): Info {
  const n = norm(s.text)
  const tokens = tokensOf(n)
  const scope = new Set<string>()
  tokens.forEach((t, i) => {
    if (SCOPE_KEY.has(t)) scope.add(`${t} ${tokens[i + 1] ?? ''}`)
    else if (SCOPE_SOLO.has(t)) scope.add(t)
  })
  const zones = new Set<string>((n.match(ZONE_RE) ?? []).map((z) => z.replace(/\s+/g, ' ')))
  const trig = new Set<string>()
  for (const m of n.matchAll(TRIG_RE)) for (const x of triggerStems(tokensOf(m[1]))) trig.add(x)
  return {
    id: `${passage.key}:${s.start}`,
    passage,
    start: s.start,
    end: s.end,
    text: s.text,
    tokens,
    stems: contentStems(tokens),
    scope,
    cond: COND_RE.test(n),
    days: dayKinds(n),
    zones,
    ids: idsOf(s.text),
    trigger: trig,
    idx,
    list,
  }
}

function locate(ix: PassageIndex, pos: number): Info | null {
  let lo = 0
  let hi = ix.starts.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (ix.starts[mid] <= pos) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found >= 0 && pos < ix.ends[found] ? ix.infos[found] : null
}

// ─── Restrictions ────────────────────────────────────────────────────────────

interface Restriction {
  readonly info: Info
  /** Content stems of the trigger wording after "per / each / por cada"; empty for none. */
  readonly trigger: ReadonlySet<string>
  /** Stems of the event noun phrase, head noun last. */
  readonly event: readonly string[]
  readonly head: string
}

/** One occurrence of an event, optionally per trigger, in plain prose. */
function restrictionOf(info: Info): Restriction | null {
  if (info.cond) return null
  const n = norm(info.text)
  let qEnd = -1
  for (const m of n.matchAll(QTY_RE)) {
    const gap = (m.groups?.gap ?? '').trim()
    if (gap !== '' && !tokensOf(gap).every((t) => AUX.has(t))) continue
    qEnd = (m.index ?? 0) + m[0].length
    break
  }
  if (qEnd < 0) return null
  const ev: string[] = []
  for (const t of tokensOf(n.slice(qEnd))) {
    if (STOP.has(t) || AUX.has(t) || PER_WORDS.has(t) || isStart(t) || t.length < 3 || /\d/.test(t)) break
    ev.push(t)
    if (ev.length >= 3) break
  }
  if (ev.length === 0) return null
  const marks = [...n.matchAll(PER_RE)]
  if (marks.length > 1) return null
  let trigger: ReadonlySet<string> = EMPTY
  if (marks.length === 1) {
    const m = marks[0]
    const after = n.slice((m.index ?? 0) + m[0].length).split(/[,;:()]/)[0]
    trigger = triggerStems(tokensOf(after))
  }
  const event = ev.map(stem)
  return { info, trigger, event, head: event[event.length - 1] }
}

// ─── Windows ─────────────────────────────────────────────────────────────────

interface Window {
  readonly info: Info
  readonly occ: ClockOccurrence
}

/** Sentence shape of a start window: exclusive wording, one start verb, exactly two 24-hour times. */
function windowShape(info: Info): boolean {
  if (info.cond || !info.tokens.some((t) => EXCL.has(t))) return false
  if ((info.text.match(/\d{1,2}:\d{2}/g) ?? []).length !== 2 || /\d\s?[ap]\.?\s?m\b/i.test(info.text)) return false
  return info.tokens.filter(isStart).length === 1
}

const ANAPH = words('same misma mismo dicha dicho said such aforementioned')
const COUNT = words(
  'two dos three tres four cuatro second segunda segundo another otra otro additional adicional extra twice both ambas ambos several varias varios multiple multiples',
)
const DAY_WORDS = words('day days dia dias business working calendar habil habiles laborable laborables natural naturales')

/** True when the sentence speaks of more than one occurrence of the event head noun. */
function multiEvent(info: Info, head: string): boolean {
  const t = info.tokens
  for (let i = 0; i < t.length; i += 1) {
    if (stem(t[i]) !== head) continue
    for (let j = Math.max(0, i - 3); j < i; j += 1) {
      const isCount = COUNT.has(t[j]) || (/^\d+$/.test(t[j]) && t[j] !== '1' && t[j].length <= 2)
      if (isCount && !DAY_WORDS.has(t[j + 1] ?? '')) return true
    }
    if (t[i + 1] === 'twice' || (t[i + 1] === 'dos' && t[i + 2] === 'veces')) return true
  }
  return false
}

const hasStems = (have: ReadonlySet<string>, need: readonly string[]): boolean => need.every((x) => have.has(x))

/** Nearest earlier sentence of the passage that names the event and at least two schedules/documents. */
function findContext(w: Info, r: Restriction, windowIds: ReadonlySet<string>): Info | null {
  for (let k = w.idx - 1; k >= Math.max(0, w.idx - CONTEXT_LOOKBACK); k -= 1) {
    const c = w.list[k]
    if (c === null || c === undefined || c.cond || windowIds.has(c.id)) continue
    if (/\d{1,2}:\d{2}/.test(c.text) || !hasStems(c.stems, r.event) || multiEvent(c, r.head)) continue
    const labels = c.tokens.filter((t) => SCHED_LABELS.has(t)).length
    if (labels >= 2 || (labels >= 1 && BOTH_RE.test(norm(c.text)))) return c
  }
  return null
}

const TWO_RE = /\b(?:two|dos|both|ambos|ambas)\b/

/** Sentence next to the restriction that names its event and explicitly links two schedules/documents. */
function restrictionContext(r: Restriction, windowIds: ReadonlySet<string>): Info | null {
  const l = r.info.list
  for (let d = 1; d <= 2; d += 1) {
    for (const k of [r.info.idx - d, r.info.idx + d]) {
      const c = l[k]
      if (c === null || c === undefined || c.cond || windowIds.has(c.id)) continue
      if (/\d{1,2}:\d{2}/.test(c.text) || !hasStems(c.stems, r.event) || multiEvent(c, r.head)) continue
      const labels = c.tokens.filter((t) => SCHED_LABELS.has(t)).length
      const n = norm(c.text)
      if (labels >= 2 || (labels >= 1 && (BOTH_RE.test(n) || TWO_RE.test(n)))) return c
    }
  }
  return null
}

interface Resolved {
  readonly w: Window
  readonly ctx: Info | null
  /** Names the event only by reference and no valid antecedent was found. */
  readonly unresolved: boolean
}

/** Is this window about the restriction's event? null = a different event (not counted). */
function resolve(w: Window, r: Restriction, windowIds: ReadonlySet<string>, rctx: Info | null): Resolved | null {
  const t = w.info.tokens
  const h = t.findIndex((x) => stem(x) === r.head)
  if (h < 0) return null
  let anaphoric = false
  for (let j = Math.max(0, h - 3); j < h; j += 1) if (ANAPH.has(t[j])) anaphoric = true
  const prev = h > 0 ? t[h - 1] : ''
  const prevContent =
    prev.length >= 3 && !/\d/.test(prev) && !STOP.has(prev) && !AUX.has(prev) && !isStart(prev) && !ANAPH.has(prev)
  // An event modifier the restriction does not repeat ("maintenance visit" vs "one visit") is accepted
  // only when the already validated restriction context states that same word; that context is then
  // carried into the result so it is quoted too. Any other qualifier means a different event.
  let modCtx: Info | null = null
  if (prevContent && !r.event.includes(stem(prev))) {
    if (rctx === null || !rctx.stems.has(stem(prev))) return null
    modCtx = rctx
  }
  if (!anaphoric) return hasStems(w.info.stems, r.event) ? { w, ctx: modCtx, unresolved: false } : null
  // The window itself repeats the event and the restriction's named equipment: direct binding.
  if (hasStems(w.info.stems, r.event) && r.info.ids.size > 0 && subset(r.info.ids, w.info.ids))
    return { w, ctx: modCtx, unresolved: false }
  const ctx = modCtx ?? findContext(w.info, r, windowIds) ?? rctx
  if (ctx === null) return { w, ctx: null, unresolved: true }
  const have = new Set([...w.info.stems, ...ctx.stems])
  return hasStems(have, r.event) ? { w, ctx, unresolved: false } : null
}

function phases(info: Info): Set<string> {
  return new Set(info.tokens.filter((t) => PHASE.has(t)))
}

interface Effective {
  readonly days: ReadonlySet<string>
  readonly zones: ReadonlySet<string>
  readonly scope: ReadonlySet<string>
  readonly ids: ReadonlySet<string>
  readonly trigger: ReadonlySet<string>
}

function effective(x: Resolved): Effective {
  const i = x.w.info
  const c = x.ctx ?? undefined
  return {
    days: i.days.size > 0 ? i.days : (c?.days ?? EMPTY),
    zones: i.zones.size > 0 ? i.zones : (c?.zones ?? EMPTY),
    scope: union(i.scope, c?.scope),
    ids: union(i.ids, c?.ids),
    trigger: i.trigger.size > 0 ? i.trigger : (c?.trigger ?? EMPTY),
  }
}

/** The windows must agree on every explicit day, time-basis, scope, phase, trigger and identifier. */
function sameBasis(r: Restriction, a: Resolved, b: Resolved): boolean {
  const ea = effective(a)
  const eb = effective(b)
  const ri = r.info
  if (ea.days.size === 0 || !sameSet(ea.days, eb.days) || (ri.days.size > 0 && !sameSet(ri.days, ea.days))) return false
  if (!sameSet(ea.zones, eb.zones) || (ri.zones.size > 0 && !sameSet(ri.zones, ea.zones))) return false
  if (!sameSet(ea.scope, eb.scope) || !subset(ri.scope, ea.scope)) return false
  if (!sameSet(phases(a.w.info), phases(b.w.info))) return false
  if (!sameSet(ea.ids, eb.ids) || !subset(ri.ids, ea.ids)) return false
  if (!sameSet(ea.trigger, eb.trigger) || !sameSet(r.trigger, ea.trigger)) return false
  return true
}

const side = (i: Info): StartScheduleSide => ({ passage: i.passage, start: i.start, end: i.end })

export function findStartSchedule(passages: readonly LocalReadPassage[]): StartScheduleResult {
  let limited = false
  const unique: LocalReadPassage[] = []
  const seen = new Set<string>()
  for (const p of passages) {
    if (seen.has(p.key)) continue
    seen.add(p.key)
    if (unique.length >= MAX_PASSAGES || p.text.length > MAX_PASSAGE_CHARS) {
      limited = true
      continue
    }
    unique.push(p)
  }

  // One pass: split each passage once and analyse each sentence once.
  const index = new Map<string, PassageIndex>()
  const all: Info[] = []
  const restrictions: Restriction[] = []
  const shaped: Info[] = []
  let count = 0
  outer: for (const p of unique) {
    const ix: PassageIndex = { starts: [], ends: [], infos: [] }
    index.set(p.key, ix)
    for (const s of sentencesOf(p.text)) {
      if (++count > MAX_SENTENCES) {
        limited = true
        break outer
      }
      ix.starts.push(s.start)
      ix.ends.push(s.end)
      if (s.end - s.start > MAX_SENTENCE) {
        ix.infos.push(null)
        continue
      }
      const info = analyse(p, s, ix.infos.length, ix.infos)
      ix.infos.push(info)
      all.push(info)
      const r = restrictionOf(info)
      if (r !== null) {
        if (restrictions.length >= MAX_RESTRICTIONS) limited = true
        else restrictions.push(r)
      }
      if (windowShape(info)) {
        if (shaped.length >= MAX_WINDOWS) limited = true
        else shaped.push(info)
      }
    }
  }
  if (restrictions.length === 0 || shaped.length < 2) return { checks: [], limited }

  // Clock ranges only over passages that hold a window-shaped sentence.
  const shapedIds = new Set(shaped.map((i) => i.id))
  const keys = new Set(shaped.map((i) => i.passage.key))
  const perSentence = new Map<string, ClockOccurrence[]>()
  for (const o of clockOccurrences(unique.filter((p) => keys.has(p.key)))) {
    const ix = index.get(o.passage.key)
    const s = ix === undefined ? null : locate(ix, o.localStart)
    if (s === null || !shapedIds.has(s.id) || o.localEnd > s.end) continue
    const prev = perSentence.get(s.id)
    if (prev === undefined) perSentence.set(s.id, [o])
    else prev.push(o)
  }
  const windows: Window[] = []
  for (const info of shaped) {
    const occs = perSentence.get(info.id)
    if (occs !== undefined && occs.length === 1) windows.push({ info, occ: occs[0] })
  }
  if (windows.length < 2) return { checks: [], limited }
  const windowIds = new Set(windows.map((w) => w.info.id))

  const checks: StartScheduleCheck[] = []
  const done = new Set<string>()
  for (const r of restrictions) {
    // A second visit anywhere in the sources: no positive.
    if (all.some((i) => i.id !== r.info.id && multiEvent(i, r.head))) continue
    const rctx = restrictionContext(r, windowIds)
    const eligible: Resolved[] = []
    for (const w of windows) {
      if (w.info.id === r.info.id) continue
      const x = resolve(w, r, windowIds, rctx)
      if (x !== null) eligible.push(x)
    }
    if (eligible.length !== 2 || eligible.some((x) => x.unresolved)) continue
    const [e0, e1] = eligible
    if (e0.ctx !== null && e1.ctx !== null && e0.ctx.id !== e1.ctx.id) continue
    if (!sameBasis(r, e0, e1)) continue
    const [a, b] = e0.w.occ.from <= e1.w.occ.from ? [e0, e1] : [e1, e0]
    const cmp = compareClockRanges(a.w.occ, b.w.occ)
    if (cmp.kind !== 'separate') continue
    const key = `${a.w.info.id}|${b.w.info.id}`
    if (done.has(key)) continue
    done.add(key)
    const ctx = e0.ctx ?? e1.ctx
    checks.push({
      key: `${r.info.id}|${key}`,
      restriction: side(r.info),
      first: side(a.w.info),
      second: side(b.w.info),
      firstEnds: cmp.firstEnds,
      nextStarts: cmp.nextStarts,
      ...(ctx === null ? {} : { context: side(ctx) }),
    })
    if (checks.length >= MAX_RESULTS) {
      limited = true
      break
    }
  }
  return { checks, limited }
}
