/**
 * local-read-purpose.ts — presentation-only ordering of the local first read by the reader's words.
 *
 * The optional intended-use text is untrusted user data. It is never a contract fact or an
 * instruction. It is only matched against a small fixed vocabulary (bounded, deterministic, local),
 * and the result only changes the ORDER of already-generated groups and of the passages inside them.
 * Nothing is added, removed, rewritten or reclassified. With a blank or unsupported intent the input
 * array is returned untouched (same reference, same order).
 */

export type PurposeId = 'ownership' | 'cancellation' | 'renewal'

const MAX_INTENT_CHARS = 300
const MAX_PASSAGE_CHARS = 50000

interface PurposeSpec {
  id: PurposeId
  /** Token prefixes / exact tokens found in the user's words (normalized). */
  intentPrefixes: readonly string[]
  intentExact: readonly string[]
  intentPhrases: readonly string[]
  /** Token prefixes / exact tokens / phrases found in a passage (normalized). */
  passagePrefixes: readonly string[]
  passageExact: readonly string[]
  passagePhrases: readonly string[]
  /** Optional pattern tested on the normalized passage (monetary amounts for charges interest). */
  passageRe?: RegExp
  /** Topic whose group is preferred among matched groups. */
  affinity: string
}

// Reader-interest vocabulary for renewal / charges. These describe what the reader wants to look at,
// never a fact about the contract. Renewal-only, charges-only and "subscription / sign up" (both).
const RENEWAL_INTENT_PREFIXES = ['renov', 'renew', 'prorrog', 'autorenov', 'autorrenov', 'renuev']
const RENEWAL_INTENT_EXACT = ['autorenovacion']
const RENEWAL_INTENT_PHRASES = ['auto renew', 'auto-renew', 'automatic renewal']
const BOTH_INTENT_PREFIXES = ['recurr', 'suscrip', 'subscri', 'contratar', 'contrataci', 'signup']
const GENERIC_SUBSCRIPTION_PREFIXES = ['recurr', 'suscrip', 'subscri']
const BOTH_INTENT_PHRASES = ['sign up', 'signing up', 'sign-up', 'dar de alta', 'darme de alta', 'inscribirme', 'registrarme']
const CHARGES_INTENT_PREFIXES = [
  'cobr', 'charg', 'billing', 'billed', 'factur', 'precio', 'price', 'pricing', 'cuesta', 'cuestan', 'tarifa', 'cuota',
  'mensualidad', 'payment', 'paying', 'pagar', 'pagos',
]
const CHARGES_INTENT_EXACT = ['cobros', 'cargos', 'fee', 'fees', 'pay', 'pago', 'cost', 'costs', 'costo', 'costos']

/** Which renewal/charges interests the reader's words express. Neither means no such interest. */
export function renewalInterest(intent: string | undefined): { renewal: boolean; charges: boolean } {
  if (!intent || intent.trim() === '') return { renewal: false, charges: false }
  const norm = normalize(intent, MAX_INTENT_CHARS)
  const toks = tokens(norm).slice(0, 60)
  const renewalOnly = hasAny(toks, norm, RENEWAL_INTENT_PREFIXES, RENEWAL_INTENT_EXACT, RENEWAL_INTENT_PHRASES) > 0
  // An explicit cancellation or ownership wish is not displaced by generic subscription wording alone
  // ("I want to cancel my subscription"). Sign-up phrases, renewal words and charge words still count.
  const oldIntent = SPECS.some(
    (s) => (s.id === 'cancellation' || s.id === 'ownership') && hasAny(toks, norm, s.intentPrefixes, s.intentExact, s.intentPhrases) > 0,
  )
  const bothPrefixes = oldIntent ? BOTH_INTENT_PREFIXES.filter((p) => !GENERIC_SUBSCRIPTION_PREFIXES.includes(p)) : BOTH_INTENT_PREFIXES
  const both = hasAny(toks, norm, bothPrefixes, [], BOTH_INTENT_PHRASES) > 0
  const chargesOnly = hasAny(toks, norm, CHARGES_INTENT_PREFIXES, CHARGES_INTENT_EXACT, []) > 0
  return { renewal: renewalOnly || both, charges: chargesOnly || both }
}

const RENEWAL_PASSAGE_PREFIXES = ['renov', 'renew', 'prorrog', 'autorenov', 'autorrenov', 'renuev']
const CHARGE_PASSAGE_PREFIXES = [
  'cobr', 'charg', 'billing', 'billed', 'factur', 'precio', 'price', 'pricing', 'tarifa', 'cuota', 'mensualidad', 'payment',
  'pagar', 'pagad', 'pagos',
]
const CHARGE_PASSAGE_EXACT = ['fee', 'fees', 'pago', 'pay', 'paid', 'cost', 'costs', 'costo', 'costos', 'cuesta', 'cuestan', 'cargos']
const CHARGE_PASSAGE_PHRASES = ['un cargo', 'cargo mensual', 'cargo anual', 'cargo por', 'cargo recurrente']

const SPECS: readonly PurposeSpec[] = [
  {
    id: 'ownership',
    intentPrefixes: ['propiedad', 'propietari', 'dueno', 'duena', 'titular', 'ownership', 'owner', 'owns', 'copyright'],
    intentExact: ['own', 'owned', 'autor'],
    intentPhrases: ['derechos de autor', 'intellectual property'],
    passagePrefixes: ['ownership', 'owner', 'owns', 'owned', 'propiedad', 'propietari', 'titular', 'copyright', 'dueno', 'duena'],
    passageExact: [],
    passagePhrases: ['derechos de autor', 'intellectual property'],
    affinity: 'data',
  },
  {
    id: 'cancellation',
    intentPrefixes: ['cancel', 'rescis', 'rescind', 'unsubscrib', 'desuscrib', 'terminar', 'terminat', 'terminac'],
    intentExact: ['baja', 'quit'],
    intentPhrases: ['de baja', 'close my account', 'cerrar mi cuenta', 'dejar de usar', 'stop using'],
    passagePrefixes: ['cancel', 'rescis', 'rescind', 'unsubscrib', 'desuscrib', 'terminar', 'terminat', 'terminac'],
    passageExact: [],
    passagePhrases: ['de baja'],
    affinity: 'termination',
  },
  {
    // Interest only: a negated wish ("no quiero que me cobren una renovación") still orients reading.
    id: 'renewal',
    intentPrefixes: [...RENEWAL_INTENT_PREFIXES, ...BOTH_INTENT_PREFIXES, ...CHARGES_INTENT_PREFIXES],
    intentExact: [...RENEWAL_INTENT_EXACT, ...CHARGES_INTENT_EXACT],
    intentPhrases: [...RENEWAL_INTENT_PHRASES, ...BOTH_INTENT_PHRASES],
    passagePrefixes: RENEWAL_PASSAGE_PREFIXES,
    passageExact: [],
    passagePhrases: [],
    affinity: 'payments',
  },
]

/** The renewal spec adapted to what the reader asked: renewal words, charge words and amounts as relevant. */
function specsFor(ids: readonly PurposeId[], intent: string | undefined): PurposeSpec[] {
  const interest = renewalInterest(intent)
  return SPECS.filter((s) => ids.includes(s.id)).map((s) =>
    s.id !== 'renewal'
      ? s
      : {
          ...s,
          passagePrefixes: [...(interest.renewal ? RENEWAL_PASSAGE_PREFIXES : []), ...(interest.charges ? CHARGE_PASSAGE_PREFIXES : [])],
          passageExact: interest.charges ? CHARGE_PASSAGE_EXACT : [],
          passagePhrases: interest.charges ? CHARGE_PASSAGE_PHRASES : [],
          passageRe: interest.charges ? AMOUNT_RE : undefined,
        },
  )
}

// ─── Priority passages for renewal / charges ─────────────────────────────────

export type PriorityCue = 'renewal' | 'notice' | 'charge' | 'amount' | 'frequency'

export interface PriorityPassage<P> {
  passage: P
  /** Neutral cue labels: which kinds of words the passage itself contains. */
  cues: PriorityCue[]
}

const MAX_PRIORITY = 8

const NOTICE_PREFIXES = ['avis', 'notific', 'notice', 'notif', 'anticipaci', 'antelaci', 'advance', 'plazo', 'deadline']
const NOTICE_PHRASES = ['dias antes', 'days before', 'days prior', 'days of notice', 'antes de la renovacion', 'before the renewal', 'before renewal']
const FREQUENCY_PREFIXES = ['mensual', 'anual', 'semanal', 'trimestral', 'monthly', 'annual', 'yearly', 'weekly', 'quarterly']
const FREQUENCY_PHRASES = ['por mes', 'por ano', 'cada mes', 'cada ano', 'per month', 'per year', 'each month', 'every month', 'every year']
const PLAN_PREFIXES = ['subscri', 'suscrip', 'membership', 'membresia']
const OLD_PHRASES = [
  'precio anterior', 'tarifa anterior', 'precio antiguo', 'antes costaba', 'previous price', 'previous rate', 'former price', 'old price', 'formerly',
  'precio expirado', 'precio vencido', 'tarifa vencida', 'tarifa expirada', 'ya no vigente', 'ya no aplica', 'expired price', 'expired rate',
  'no longer in effect', 'no longer applies',
]
const PENALTY_PREFIXES = ['penaliz', 'penalt', 'penalid', 'multa', 'recargo', 'moratori']
const PENALTY_PHRASES = ['late fee', 'late payment', 'cargo por mora', 'pago tardio', 'pago atrasado']
const AMOUNT_RE =
  /[$€£]\s?\d|\d[\d.,]*\s?(?:usd|mxn|eur|gbp|pesos?|dolares|dolar|dollars?|euros?)(?![a-z])|(?<![a-z])(?:usd|mxn|eur|gbp)\s?\d/

interface Cues {
  renewal: boolean
  notice: boolean
  /** A monetary amount (symbol or currency word with a number). A frequency alone is never one. */
  monetary: boolean
  frequency: boolean
  chargeWord: boolean
  plan: boolean
  old: boolean
  penalty: boolean
  /** Explicit one-time / installation / setup / repair charge wording. */
  oneTime: boolean
}

const ONE_TIME_PHRASES = [
  'one-time', 'one time', 'onetime', 'one-off', 'one off', 'single payment', 'pago unico', 'cargo unico', 'cuota unica',
  'unica vez', 'una sola vez', 'setup fee', 'set-up fee', 'set up fee', 'setup charge',
]
const ONE_TIME_SERVICE_PREFIXES = ['install', 'instala', 'setup', 'repar', 'repair']
const FEE_WORD_PREFIXES = ['charg', 'fee', 'cargo', 'cuota', 'cobr', 'tarifa']

function cuesOf(text: string): Cues {
  const norm = normalize(text, MAX_PASSAGE_CHARS)
  const toks = tokens(norm)
  return {
    renewal: hasAny(toks, norm, RENEWAL_PASSAGE_PREFIXES, [], []) > 0,
    notice: hasAny(toks, norm, NOTICE_PREFIXES, [], NOTICE_PHRASES) > 0,
    monetary: AMOUNT_RE.test(norm),
    frequency: hasAny(toks, norm, FREQUENCY_PREFIXES, [], FREQUENCY_PHRASES) > 0,
    chargeWord: hasAny(toks, norm, CHARGE_PASSAGE_PREFIXES, CHARGE_PASSAGE_EXACT, CHARGE_PASSAGE_PHRASES) > 0,
    plan: hasAny(toks, norm, PLAN_PREFIXES, [], []) > 0,
    old: hasAny(toks, norm, [], [], OLD_PHRASES) > 0,
    penalty: hasAny(toks, norm, PENALTY_PREFIXES, [], PENALTY_PHRASES) > 0,
    oneTime:
      hasAny(toks, norm, [], [], ONE_TIME_PHRASES) > 0 ||
      (hasAny(toks, norm, ONE_TIME_SERVICE_PREFIXES, [], []) > 0 && hasAny(toks, norm, FEE_WORD_PREFIXES, [], []) > 0),
  }
}

/**
 * An explicit one-time / installation / setup / repair charge whose own words show no renewal and no
 * recurring frequency. It is not taken as the recurring service rate; it stays in the full source and topics.
 */
function unrelatedOneTime(c: Cues): boolean {
  return c.oneTime && !c.renewal && !c.frequency
}

/** A passage that itself speaks of a charge: an amount, a charge/price word, or a periodic subscription. */
function chargeQualifies(c: Cues): boolean {
  if (unrelatedOneTime(c)) return false
  return c.monetary || c.chargeWord || (c.frequency && c.plan)
}

/**
 * Passages worth reading first when the reader's words are about renewal, charges or price. A source
 * does not need renewal wording for a price/charges interest: a periodic fee with no renewal clause
 * is shown on its own, and an absent renewal or notice is simply not mentioned. With a renewal
 * interest, a passage that itself mentions renewal qualifies; notice, amount and frequency passages
 * qualify only when they sit in the same source as an anchoring passage, so unrelated fees elsewhere
 * are not pulled in. Passages that read like an old price or a penalty qualify only by mentioning
 * renewal themselves. A frequency is its own cue and is never presented as an amount. The cues
 * describe words present in the passage; they never say one passage governs another. Nothing is
 * inferred, edited or removed. Empty when the intent has no renewal/charges interest.
 */
export function priorityPassages<P extends { text: string; docId: string }>(
  passages: readonly P[],
  intent: string | undefined,
): PriorityPassage<P>[] {
  const interest = renewalInterest(intent)
  if (!interest.renewal && !interest.charges) return []
  const info = passages.map((p) => ({ p, c: cuesOf(p.text) }))
  const anchored = (c: Cues): boolean =>
    (interest.renewal && c.renewal) || (interest.charges && chargeQualifies(c) && (c.renewal || (!c.old && !c.penalty)))
  const anchorDocs = new Set(info.filter((x) => anchored(x.c)).map((x) => x.p.docId))
  if (anchorDocs.size === 0) return []
  const out: { item: PriorityPassage<P>; rank: number; i: number }[] = []
  info.forEach((x, i) => {
    const c = x.c
    const sameDoc = anchorDocs.has(x.p.docId)
    // Context for amounts/charges: the passage mentions renewal itself, or it is clean and in an anchoring source.
    const ctxOk = c.renewal || (sameDoc && !c.old && !c.penalty && !unrelatedOneTime(c))
    const cues: PriorityCue[] = []
    if (c.renewal && (interest.renewal || chargeQualifies(c))) cues.push('renewal')
    if (c.notice && (interest.renewal ? c.renewal || (sameDoc && !unrelatedOneTime(c)) : c.renewal && chargeQualifies(c))) cues.push('notice')
    if (ctxOk && c.chargeWord) cues.push('charge')
    if (ctxOk && c.monetary) cues.push('amount')
    if (ctxOk && c.frequency && (c.renewal || c.monetary || c.chargeWord || c.plan)) cues.push('frequency')
    if (cues.length === 0) return
    out.push({ item: { passage: x.p, cues }, rank: cues.includes('renewal') ? 0 : cues[0] === 'notice' ? 1 : 2, i })
  })
  out.sort((a, b) => a.rank - b.rank || a.i - b.i)
  return out.slice(0, MAX_PRIORITY).map((o) => o.item)
}

function normalize(s: string, max: number): string {
  return s.slice(0, max).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
}

function tokens(norm: string): string[] {
  return norm.split(/[^a-z0-9]+/).filter((t) => t !== '')
}

function hasAny(toks: readonly string[], norm: string, prefixes: readonly string[], exact: readonly string[], phrases: readonly string[]): number {
  let n = 0
  for (const p of prefixes) if (toks.some((t) => t.startsWith(p))) n++
  for (const e of exact) if (toks.includes(e)) n++
  for (const ph of phrases) if (norm.includes(ph)) n++
  return n
}

/** Purposes recognised in the user's own words, in fixed order. Empty when blank or unsupported. */
export function detectPurposes(intent: string | undefined): PurposeId[] {
  if (!intent || intent.trim() === '') return []
  const norm = normalize(intent, MAX_INTENT_CHARS)
  const toks = tokens(norm).slice(0, 60)
  const interest = renewalInterest(intent)
  return SPECS.filter((s) =>
    s.id === 'renewal'
      ? interest.renewal || interest.charges
      : hasAny(toks, norm, s.intentPrefixes, s.intentExact, s.intentPhrases) > 0,
  ).map((s) => s.id)
}

function passageScore(text: string, specs: readonly PurposeSpec[]): number {
  const norm = normalize(text, MAX_PASSAGE_CHARS)
  const toks = tokens(norm)
  let score = 0
  for (const s of specs) {
    score += hasAny(toks, norm, s.passagePrefixes, s.passageExact, s.passagePhrases)
    if (s.passageRe && s.passageRe.test(norm)) score++
  }
  return score
}

export interface PurposeOrdering<G> {
  groups: G[]
  /** Purposes that matched at least one real passage (empty means order is unchanged). */
  matched: PurposeId[]
}

/**
 * Reorders groups and the passages inside them to foreground grounded matches. Stable: ties keep
 * their original relative order. Every group and passage is preserved as the same object content.
 */
export function orderByPurpose<P extends { text: string }, G extends { topic: string; passages: readonly P[] }>(
  groups: readonly G[],
  intent: string | undefined,
  exclude: readonly PurposeId[] = [],
): PurposeOrdering<G> {
  const ids = detectPurposes(intent).filter((id) => !exclude.includes(id))
  const unchanged: PurposeOrdering<G> = { groups: groups as G[], matched: [] }
  if (ids.length === 0) return unchanged
  const specs = specsFor(ids, intent)
  const scoreCache = new Map<P, number>()
  const score = (p: P): number => {
    let v = scoreCache.get(p)
    if (v === undefined) {
      v = passageScore(p.text, specs)
      scoreCache.set(p, v)
    }
    return v
  }
  const matched = specs.filter((s) => groups.some((g) => g.passages.some((p) => passageScore(p.text, [s]) > 0))).map((s) => s.id)
  if (matched.length === 0) return unchanged

  const decorated = groups.map((g, index) => {
    const passages = g.passages
      .map((p, i) => ({ p, i, s: score(p) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .map((x) => x.p)
    const best = g.passages.reduce((m, p) => Math.max(m, score(p)), 0)
    const affine = specs.some((s) => s.affinity === g.topic)
    return { g: (passages.some((p, i) => p !== g.passages[i]) ? { ...g, passages } : g) as G, index, best, affine }
  })
  decorated.sort((a, b) => {
    const am = a.best > 0 ? 1 : 0
    const bm = b.best > 0 ? 1 : 0
    if (am !== bm) return bm - am
    if (am === 1 && a.affine !== b.affine) return a.affine ? -1 : 1
    return a.index - b.index
  })
  return { groups: decorated.map((d) => d.g), matched }
}
