/**
 * local-relations.ts — two bounded, conservative relationship summaries over a LocalRead.
 *
 *   (1) fee + amendment: a source sentence that charges a named fee, and a sentence of a DIFFERENT
 *       source that reads like an amendment and says that same fee is waived or borne by someone.
 *   (2) exclusive channels: two sentences that each make a submission channel exclusive for the same
 *       kind of request and the same identified population, with channels that do not overlap.
 *
 * It is cue based, not a semantic reading. It abstains whenever the match is weak or ambiguous:
 * the fee name, request kind and population must agree on explicit words of the sources, explicit
 * amounts must not differ, and explicit scope identifiers (plan X, section N, ...) must not differ.
 * It never says which clause prevails, never says a condition is met, never says a fee is waived
 * for anyone, and never says that filing through several channels works.
 *
 * Pure and synchronous: no network, no storage. Quoted text is always an exact slice of the passage.
 * Cost is bounded: candidates are indexed by shared anchor words (no all-pairs scan), buckets and
 * results are capped, and very long sentences are skipped. `limited` discloses when a cap was hit.
 */

import { sentencesOf, type LocalReadPassage, type LocalReadSentence } from './local-read'

export interface RelationSide {
  readonly passage: LocalReadPassage
  /** Offsets of the cited sentence inside the passage text (UTF-16). */
  readonly start: number
  readonly end: number
  /** Exact sentence. */
  readonly text: string
  /** Other condition / exclusion / deadline sentences of the same passage, exactly as in the source. */
  readonly qualifications: readonly LocalReadSentence[]
}

export interface FeeAmendmentRelation {
  readonly kind: 'fee-amendment'
  readonly key: string
  readonly fee: RelationSide
  readonly amendment: RelationSide
  /** Words of the sources that anchor the match. */
  readonly sharedTerms: readonly string[]
  /** Source fragment that states who bears the fee, or null when the wording is not explicit. */
  readonly bearerWording: string | null
  /** The amendment sentence states an explicit waiver (not merely who pays). Bearer-only wording is false. */
  readonly waives: boolean
  /** The amendment sentence itself carries condition or exclusion wording. */
  readonly amendmentConditional: boolean
}

export interface ChannelConflictRelation {
  readonly kind: 'channel-conflict'
  readonly key: string
  readonly a: RelationSide
  readonly b: RelationSide
  /** Channel wording of each clause, as written. */
  readonly channelsA: readonly string[]
  readonly channelsB: readonly string[]
  readonly sharedTerms: readonly string[]
  /** Population wording as written in the first clause, or null when matched by a shared scope identifier. */
  readonly population: string | null
}

export interface LocalRelations {
  readonly fee: readonly FeeAmendmentRelation[]
  readonly channels: readonly ChannelConflictRelation[]
  /** A cap was reached (long dossier or long sentences): some relations may be missing. */
  readonly limited: boolean
}

const MAX_SENTENCE = 3000
const MAX_BUCKET = 40
const MAX_RESULTS = 12

// ─── Text helpers ────────────────────────────────────────────────────────────

const L = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'
const rx = (parts: readonly string[]): RegExp => new RegExp(parts.join('|'), 'iu')

interface Tok {
  readonly raw: string
  readonly norm: string
  readonly start: number
  readonly end: number
}

function norm(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function tokenize(text: string): Tok[] {
  const out: Tok[] = []
  for (const m of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}'\u2019-]*/gu)) {
    const start = m.index ?? 0
    out.push({ raw: m[0], norm: norm(m[0]), start, end: start + m[0].length })
  }
  return out
}

function stem(w: string): string {
  const s = w.length > 4 ? w.replace(/(?:es|s)$/, '') : w
  return s.slice(0, 6)
}

function adjacent(text: string, a: Tok, b: Tok): boolean {
  return /^[\s\-\u2013'\u2019"\u201c\u201d\u00ab\u00bb]*$/u.test(text.slice(a.end, b.start))
}

const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter(Boolean))

/** Words that never anchor a match (function words, generic verbs and generic contract nouns). */
const STOP = words(
  `the this that these those with from into under upon than then such each every other others your our their them they shall will would should must may might could been being have has having which where when while whether also only solely any all both same said hereby herein thereof therein pursuant
   provider company party parties agreement contract terms additional applicable standard regular amount total
   submit submitted submitting file filed filing send sent lodge lodged raise raised make made present presented deliver delivered notify notified
   para este esta estos estas cada otro otra otros otras sobre entre bajo como cual cuales donde cuando hasta desde tiene tienen podra podran debe deben debera deberan sera seran esto ello dicho dicha dichos dichas cualquier todo toda todos todas mediante tambien solo solamente unicamente exclusivamente ademas sino aunque segun cuyo cuya
   adicional adicionales aplicable estandar monto importe enviar enviado presentar presentado presentada hacer realizar remitir proveedor empresa contrato
   misma mismo mismas mismos esos esas`,
)

const CUT = words(
  `shall will must may should can could would are is were was through via using by at before after
   debera deberan debe deben podra podran pueden puede tendra tendran solo solamente unicamente exclusivamente mediante hacia`,
)

const FEE_NOUNS = words(
  `fee fees charge charges surcharge surcharges penalty penalties levy levies cost costs cargo cargos costo costos cuota cuotas tarifa tarifas cobro cobros comision comisiones penalizacion penalizaciones recargo recargos`,
)
const FEE_LINK = words(`for of on upon when por de para en cuando al related relating`)

const POP_NOUNS = words(
  `customer customers user users subscriber subscribers member members employee employees resident residents holder holders seller sellers buyer buyers merchant merchants student students patient patients tenant tenants consumer consumers client clients licensee licensees vendor vendors contractor contractors participant participants player players
   cliente clientes usuario usuarios suscriptor suscriptores miembro miembros empleado empleados residente residentes titular titulares socio socios vendedor vendedores comprador compradores comerciante comerciantes estudiante estudiantes paciente pacientes arrendatario arrendatarios consumidor consumidores licenciatario licenciatarios proveedores participante participantes jugador jugadores contratista contratistas`,
)
const POP_GENERIC = words(`plan plans account accounts cuenta cuentas`)

const REQ_NOUNS = words(
  `claim claims complaint complaints dispute disputes refund refunds cancellation cancellations appeal appeals objection objections grievance grievances request requests notice notices
   reclamacion reclamaciones reclamo reclamos queja quejas solicitud solicitudes aclaracion aclaraciones apelacion apelaciones impugnacion impugnaciones cancelacion cancelaciones reembolso reembolsos devolucion devoluciones inconformidad inconformidades denuncia denuncias objecion objeciones aviso avisos notificacion notificaciones`,
)
const REQ_GENERIC = words(`request requests notice notices solicitud solicitudes aviso avisos notificacion notificaciones`)
const REQ_LINK = words(`for of regarding concerning about relating de por sobre respecto para relativa`)

// ─── Cue patterns ────────────────────────────────────────────────────────────

/** A charging verb: lets a sentence without any fee noun ("el laboratorio cobra ... por la calibración") be considered. */
const SVC_QUICK = rx([`${L}(?:cobr|charg)\\p{L}*`])

const FEE_QUICK = rx([
  `${L}(?:fees?|charges?|surcharges?|penalt(?:y|ies)|levy|levies|costs?|costos?|cargos?|cuotas?|tarifas?|cobros?|comisi[o\u00f3]n|comisiones|penalizaci[o\u00f3]n|penalizaciones|recargos?)${E}`,
])

const CHARGE_RE = rx([
  `${L}(?:charg|pay|owe|incur|bill|assess|impos|levied|apply|applies|applied|se\\s+cobr|cobr|pagar|pagad|adeud|aplic|genera|cargar)`,
])

const WAIVE_RE = rx([
  `${L}waiv(?:e|es|ed|er|ers|ing)${E}`,
  `${L}(?:will|shall|would|does|do|may)\\s+not\\s+(?:be\\s+)?(?:charge|charged|apply|applied|applicable|assess|assessed|bill|billed|collect|collected|levied|imposed)${E}`,
  `${L}no\\s+(?:\\p{L}+\\s+){0,3}(?:fee|fees|charge|charges|surcharge|surcharges)\\s+(?:will|shall|would|is|are|may)\\s+(?:be\\s+)?(?:charged|applied|apply|applicable|assessed|due|payable)`,
  `${L}free\\s+of\\s+(?:any\\s+)?charge`,
  `${L}at\\s+no\\s+(?:additional\\s+|extra\\s+)?(?:cost|charge)`,
  `${L}without\\s+(?:any\\s+)?(?:fee|fees|charge|charges|cost|costs)`,
  `${L}exempt\\p{L}*`,
  `${L}renunci\\p{L}*`,
  `${L}exent\\p{L}*`,
  `${L}condon\\p{L}*`,
  `${L}bonific\\p{L}*`,
  `${L}no\\s+(?:se\\s+)?(?:les?\\s+)?(?:cobr|apl|gener)\\p{L}*`,
  `${L}sin\\s+(?:ning[u\u00fa]n\\s+)?(?:cargo|costo|cobro)`,
  `${L}libre\\s+de\\s+(?:cargo|costo)`,
])

/**
 * Explicit denial of a waiver or exemption ("is not waived", "does not waive", "never waived", "no
 * waiver", "no exemption"). This is the opposite of a waiver, so the sentence is neither an
 * amendment nor a charge. A negated CHARGE ("shall not be charged") is a lawful waiver and is not
 * matched here. Negation and cue must sit in one clause: commas, semicolons and colons break it;
 * "no obstante" (notwithstanding) is not a negation.
 */
const WAIVER_WORD = `(?:waiv\\p{L}*|exempt\\p{L}*|exent\\p{L}*|exim\\p{L}*|renunci\\p{L}*|condon\\p{L}*|bonific\\p{L}*)`
const WAIVER_DENIED_RE = new RegExp(
  `${L}(?:not|never|no(?!\\s+obstante)|nunca|tampoco|cannot|\\p{L}+n't)\\s+(?:\\p{L}+\\s+){0,3}?${WAIVER_WORD}${E}`,
  'iu',
)

const BEAR_RE = rx([
  `${L}bears?${E}`,
  `${L}borne\\s+by`,
  `${L}assum(?:e|es|ed|ing)${E}`,
  `${L}absorb(?:s|ed|ing)?${E}`,
  `${L}at\\s+(?:the\\s+)?(?:sole\\s+)?(?:expense|cost)\\s+of`,
  `${L}reimburs\\p{L}*`,
  `${L}paid\\s+by`,
  `${L}covered\\s+by`,
  `${L}for\\s+the\\s+account\\s+of`,
  `${L}a\\s+cargo\\s+de`,
  `${L}asum\\p{L}*`,
  `${L}absorb\\p{L}*`,
  `${L}cubrir\\p{L}*`,
  `${L}ser[a\u00e1]n?\\s+(?:pagad|cubiert|absorbid|asumid)\\p{L}*`,
  `${L}reembols\\p{L}*`,
  `${L}por\\s+cuenta\\s+de`,
])

const AMEND_RE = rx([
  `${L}amend\\p{L}*`,
  `${L}addend\\p{L}*`,
  `${L}supplement\\p{L}*`,
  `${L}rider${E}`,
  `${L}modif\\p{L}*`,
  `${L}notwithstanding`,
  `${L}supersed\\p{L}*`,
  `${L}enmienda\\p{L}*`,
  `${L}adenda`,
  `${L}suplement\\p{L}*`,
  `${L}no\\s+obstante`,
  `${L}sustituy\\p{L}*`,
])

/** Document titles that read as an amendment/annex of another document. */
const AMEND_TITLE_RE = rx([AMEND_RE.source, `${L}(?:anexo|annex|appendix|ap[e\u00e9]ndice)${E}`])

const COND_SPLIT_RE = /\s+(?:si|if|cuando|when|siempre\s+que|siempre\s+y\s+cuando|provided\s+that|a\s+menos\s+que|unless|salvo)\s+/iu
const COND_ANY_RE = /(?:^|[\s,;])(?:si|if|cuando|when|siempre\s+que|siempre\s+y\s+cuando|provided\s+that|a\s+menos\s+que|unless|salvo)\s/iu

/** The cue appears right after a plain negation ("no absorbe", "nunca cobra"). "no obstante" does not count. */
function negatedCue(text: string, re: RegExp): boolean {
  return new RegExp(
    `${L}(?:no|nunca|tampoco|not|never)\\s+(?:(?:se|le|les|lo|la|los|las|will|shall|does|do|is|are|be)\\s+){0,2}(?:${re.source})`,
    'iu',
  ).test(text)
}

const AMOUNT_RE = /[$\u20ac\u00a3]\s?\d[\d.,]*|\d[\d.,]*\s?(?:%|usd|mxn|eur|gbp|dollars?|d[o\u00f3]lares|pesos|euros?)/giu

const SCOPE_KINDS = [
  'plan', 'tier', 'level', 'nivel', 'region', 'regi\u00f3n', 'program', 'programa', 'schedule', 'annex', 'anexo', 'appendix',
  'ap\u00e9ndice', 'section', 'secci\u00f3n', 'clause', 'cl\u00e1usula', 'article', 'art\u00edculo', 'exhibit',
  'lote', 'batch', 'lot', 'cohorte', 'cohort',
]
const SCOPE_RE = new RegExp(
  `${L}(${SCOPE_KINDS.map((k) => `[${k[0].toUpperCase()}${k[0]}]${k.slice(1)}`).join('|')})\\s+([\\p{Lu}\\p{N}][\\p{L}\\p{N}.\\-]*)`,
  'gu',
)

const EXCL_RE = rx([
  `${L}only(?!\\s+(?:if|when|after|once|then|until|upon|where|while|to\\s+the\\s+extent|in\\s+the\\s+event))${E}`,
  `${L}solely${E}`,
  `${L}exclusive(?:ly)?${E}`,
  `${L}sole\\s+(?:means|channel|method|way|manner)`,
  `${L}no\\s+other\\s+(?:means|channel|method|way|manner|form|medium)`,
  `${L}other\\s+than`,
  `${L}[u\u00fa]nicamente`,
  `${L}exclusivamente`,
  `${L}solamente`,
  `${L}s[o\u00f3]lo(?!\\s+(?:si|cuando|despu[e\u00e9]s|una\\s+vez|hasta|en\\s+caso))${E}`,
  `${L}exclusiv[oa]s?${E}`,
  `${L}[u\u00fa]nic[oa]\\s+(?:medio|canal|v[i\u00ed]a|forma|manera)`,
  `${L}ning[u\u00fa]n\\s+otro\\s+(?:medio|canal|v[i\u00ed]a)`,
  `${L}por\\s+ning[u\u00fa]n\\s+otro`,
  `${L}no\\s+se\\s+(?:aceptar|admitir)\\p{L}*\\s+(?:\\p{L}+\\s+){0,6}otr[oa]`,
])
const EXCL_G = new RegExp(EXCL_RE.source, 'giu')

const NEG_RE = rx([`${L}(?:not|no|never|cannot|nunca|ni|sin|tampoco)${E}`, `n't`])
const NEG_OK_RE = rx([
  `${L}no\\s+other`,
  `${L}other\\s+than`,
  `${L}ning[u\u00fa]n\\s+otro`,
  `${L}por\\s+ning[u\u00fa]n\\s+otro`,
  `${L}no\\s+se\\s+(?:aceptar|admitir)`,
])

const SUBMIT_RE = rx([
  `${L}to\\s+request${E}`,
  `${L}(?:submit|file|filed|filing|files|send|sent|lodg|rais|deliver|notif|present|made|envi|enviar|solicit|entreg|remit|ingres|interpon|formul|realiz|tramit|hacer|hac[eé]rse)`,
])

const EMAIL_ADDR_G = /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.\p{L}{2,}/gu
const URL_G = /(?:https?:\/\/|www\.)[^\s)>,;"']+/giu

const CHANNEL_CATS: readonly { readonly cat: string; readonly re: RegExp }[] = [
  { cat: 'email', re: new RegExp(`${L}(?:e-?mail|correo\\s+electr[o\u00f3]nico)${E}`, 'giu') },
  {
    cat: 'portal',
    re: new RegExp(
      `${L}(?:portal|web\\s?site|sitio\\s+web|p[a\u00e1]gina\\s+web|web\\s+form|online\\s+form|formulario\\s+(?:web|en\\s+l[i\u00ed]nea)|self-service|autoservicio|en\\s+l[i\u00ed]nea|online)${E}`,
      'giu',
    ),
  },
  {
    cat: 'postal',
    re: new RegExp(
      `${L}(?:(?:certified|registered|postal|regular|first-class)\\s+(?:mail|post)|by\\s+(?:mail|post)|through\\s+the\\s+(?:mail|post)|correo\\s+(?:postal|certificado|ordinario)|carta\\s+certificada|courier|mensajer[i\u00ed]a|paqueter[i\u00ed]a)`,
      'giu',
    ),
  },
  {
    cat: 'phone',
    re: new RegExp(
      `${L}(?:tele?phone|phone|hotline|toll-free|call\\s+cent(?:er|re)|llamada\\s+telef[o\u00f3]nica|tel[e\u00e9]fono|l[i\u00ed]nea\\s+telef[o\u00f3]nica)${E}`,
      'giu',
    ),
  },
  {
    cat: 'in-person',
    re: new RegExp(
      `${L}(?:in[\\s-]person|personally|presencial\\p{L}*|en\\s+persona|ventanilla|sucursal|at\\s+(?:any|our|the|a)\\s+(?:office|branch|counter)|en\\s+(?:nuestras|las)\\s+oficinas)`,
      'giu',
    ),
  },
  { cat: 'fax', re: new RegExp(`${L}(?:fax|facs[i\u00ed]mil)${E}`, 'giu') },
  { cat: 'chat', re: new RegExp(`${L}(?:live\\s+chat|chat|whatsapp)${E}`, 'giu') },
  {
    cat: 'app',
    re: new RegExp(`${L}(?:mobile\\s+app|in-app|app|aplicaci[o\u00f3]n\\s+m[o\u00f3]vil|dentro\\s+de\\s+la\\s+aplicaci[o\u00f3]n)${E}`, 'giu'),
  },
]

// ─── Anchors ─────────────────────────────────────────────────────────────────

interface Mention {
  /** stem → first source word that produced it. */
  readonly stems: ReadonlyMap<string, string>
  readonly head: string | null
  /**
   * Qualifier keys that must agree exactly when both mentions carry them (English prenominal fee
   * qualifiers; request object of a "request the return of X" clause). Absent: no such check.
   */
  readonly quals?: ReadonlySet<string>
}

function usable(t: Tok, extra: ReadonlySet<string>): string | null {
  if (t.norm.length < 4 || !/\p{L}/u.test(t.norm)) return null
  if (STOP.has(t.norm) || extra.has(t.norm) || FEE_NOUNS.has(t.norm) || REQ_GENERIC.has(t.norm)) return null
  return stem(t.norm)
}

/** Anchor words next to a noun: words just before it, and words after a link word ("fee for X"). */
function around(
  toks: readonly Tok[],
  text: string,
  i: number,
  beforeN: number,
  afterN: number,
  links: ReadonlySet<string>,
  extra: ReadonlySet<string>,
  selfAnchor: boolean,
): Mention | null {
  const stems = new Map<string, string>()
  let head: string | null = null
  if (selfAnchor) {
    const s = stem(toks[i].norm)
    stems.set(s, toks[i].raw)
    head = s
  }
  for (let k = 1; k <= beforeN; k += 1) {
    const j = i - k
    if (j < 0 || !adjacent(text, toks[j], toks[j + 1])) break
    const s = usable(toks[j], extra)
    if (s !== null) {
      if (!stems.has(s)) stems.set(s, toks[j].raw)
      if (head === null) head = s
    }
  }
  const next = toks[i + 1]
  if (next !== undefined && links.has(next.norm) && adjacent(text, toks[i], next)) {
    for (let k = 2; k <= afterN + 1; k += 1) {
      const t = toks[i + k]
      if (t === undefined || !adjacent(text, toks[i + k - 1], t) || CUT.has(t.norm)) break
      const s = usable(t, extra)
      if (s !== null) {
        if (!stems.has(s)) stems.set(s, t.raw)
        if (head === null) head = s
      }
    }
  }
  return stems.size === 0 ? null : { stems, head }
}

/** Smaller anchor set must be fully contained in the larger; a single shared word must be the head of both. */
function anchorsMatch(a: Mention, b: Mention): string[] | null {
  if (a.quals !== undefined && b.quals !== undefined) {
    if (a.quals.size !== b.quals.size) return null
    for (const k of a.quals) if (!b.quals.has(k)) return null
  }
  const [s, l] = a.stems.size <= b.stems.size ? [a, b] : [b, a]
  if (s.stems.size === 0) return null
  const shared: string[] = []
  for (const k of s.stems.keys()) {
    if (!l.stems.has(k)) return null
    shared.push(k)
  }
  if (s.stems.size === 1 && !(a.head === b.head && a.head === shared[0])) return null
  return shared.map((k) => a.stems.get(k) ?? b.stems.get(k) ?? k)
}

/**
 * Root of a service word written as noun or infinitive, so that "calibrar" and "calibración", or
 * "inspeccionar" and "inspección", share one key. Only recognised suffix patterns produce a root
 * (no blind prefix cut); other words return null.
 */
function serviceRoot(w: string): string | null {
  let m = /^(\p{L}{4,})acion(?:es)?$/u.exec(w) ?? /^(\p{L}{4,})(?:imiento|amiento)s?$/u.exec(w)
  if (m !== null) return m[1]
  m = /^(\p{L}{4,})ion(?:es)?$/u.exec(w)
  if (m !== null) return m[1]
  m = /^(\p{L}{4,})(?:ar|er|ir)$/u.exec(w)
  if (m === null) return null
  const r = m[1]
  return r.endsWith('ion') && r.length >= 7 ? r.slice(0, -3) : r
}

const rootKey = (raw: string): string => {
  const n = norm(raw)
  return serviceRoot(n) ?? stem(n)
}

/** Re-key a mention with service roots so nominal and verbal forms of one service coincide. */
function rekey(m: Mention): Mention {
  const stems = new Map<string, string>()
  for (const raw of m.stems.values()) stems.set(rootKey(raw), raw)
  const headRaw = m.head === null ? undefined : m.stems.get(m.head)
  return { stems, head: headRaw === undefined ? null : rootKey(headRaw) }
}

const DET = words(`el la los las un una unos unas`)

/** The charged service named by an explicit purpose phrase: "por la calibración", "Por calibrar cada módulo". */
function purposeMentions(toks: readonly Tok[], text: string): Mention[] {
  const out: Mention[] = []
  for (let i = 0; i < toks.length && out.length < 4; i += 1) {
    if (toks[i].norm !== 'por') continue
    let j = i + 1
    while (j < toks.length && DET.has(toks[j].norm) && adjacent(text, toks[j - 1], toks[j])) j += 1
    const t = toks[j]
    if (t === undefined || !adjacent(text, toks[j - 1], t) || t.norm.length < 5 || STOP.has(t.norm)) continue
    const root = serviceRoot(t.norm)
    if (root !== null) out.push({ stems: new Map([[root, t.raw]]), head: root })
  }
  return out
}

const SVC_LINK = words(`de por for of`)
const SVC_DET = words(`el la los las un una unos unas the a an`)
const COORD = words(`y e o u ni and or`)

/**
 * Fee noun followed by an explicit service complement ("cargo de calibración", "fee for the calibration").
 *  - { mention }: one single-head mention (service root) plus adjacent qualifiers that follow it;
 *  - 'abstain': the complement names distinct services/requests (coordinated or listed);
 *  - null: no such explicit complement (caller keeps the general behaviour).
 * Words before the fee noun (verbs, adverbs such as "absorbe íntegramente") never become the head.
 */
function feeServiceMention(toks: readonly Tok[], text: string, i: number): { mention: Mention } | 'abstain' | null {
  const link = toks[i + 1]
  if (link === undefined || !SVC_LINK.has(link.norm) || !adjacent(text, toks[i], link)) return null
  let j = i + 2
  while (j < toks.length && SVC_DET.has(toks[j].norm) && adjacent(text, toks[j - 1], toks[j])) j += 1
  const t = toks[j]
  if (t === undefined || !adjacent(text, toks[j - 1], t) || t.norm.length < 5 || STOP.has(t.norm)) return null
  const root = serviceRoot(t.norm)
  if (root === null) return null

  const stems = new Map<string, string>([[root, t.raw]])
  let last = j
  for (let k = j + 1; k < toks.length && stems.size < 3; k += 1) {
    const n = toks[k]
    if (!adjacent(text, toks[k - 1], n)) break
    if (SVC_LINK.has(n.norm) || SVC_DET.has(n.norm) || COORD.has(n.norm) || CUT.has(n.norm)) break
    if (CHARGE_RE.test(n.raw) || BEAR_RE.test(n.raw) || WAIVE_RE.test(n.raw)) break
    const s = usable(n, new Set())
    if (s === null) break
    const key = rootKey(n.raw)
    if (key === root) break
    stems.set(key, n.raw)
    last = k
  }

  // A second, different service/request object joined by a comma or a coordinator: abstain.
  let k = last + 1
  const gap = toks[k] === undefined ? '' : text.slice(toks[last].end, toks[k].start)
  const listed = /[,;/]/.test(gap)
  if (toks[k] !== undefined && (listed || COORD.has(toks[k].norm))) {
    if (COORD.has(toks[k].norm)) k += 1
    while (toks[k] !== undefined && (SVC_LINK.has(toks[k].norm) || SVC_DET.has(toks[k].norm))) k += 1
    const o = toks[k]
    if (o !== undefined) {
      const r2 = serviceRoot(o.norm)
      if ((r2 !== null && r2 !== root) || (REQ_NOUNS.has(o.norm) && !REQ_GENERIC.has(o.norm))) return 'abstain'
    }
  }
  return { mention: { stems, head: root } }
}

const CURRENCY_WORDS = words(`peso pesos dollar dollars usd mxn eur gbp euro euros cent cents`)
const CHARGE_BEAR_WORDS = words(
  `charge charged charging bear bears bearing bore borne pay pays paid owe owes bill bills billed assess assesses assessed impose imposes imposed incur incurs incurred absorb absorbs absorbed assume assumes assumed cover covers covered levied waive waives waived`,
)

/**
 * English prenominal service words before a fee noun ("inspection fee", "late inspection fee"):
 * the nearest word is the service head, earlier adjacent words are qualifiers. Amounts, currency
 * words, determiners and charging/bearer verbs end the walk and never become part of the service.
 */
function prenominal(toks: readonly Tok[], text: string, i: number): { head: Tok; quals: Tok[] } | null {
  const found: Tok[] = []
  for (let k = 1; k <= 3; k += 1) {
    const j = i - k
    if (j < 0 || !adjacent(text, toks[j], toks[j + 1])) break
    const t = toks[j]
    if (/\p{N}/u.test(t.norm) || t.norm.length < 4 || STOP.has(t.norm)) break
    if (CURRENCY_WORDS.has(t.norm) || CHARGE_BEAR_WORDS.has(t.norm) || FEE_NOUNS.has(t.norm)) break
    if (SVC_DET.has(t.norm) || CUT.has(t.norm)) break
    found.push(t)
  }
  return found.length === 0 ? null : { head: found[0], quals: found.slice(1) }
}

const OBJECT_LINK = words(`for of por de para`)
const QUANTIFIERS = words(`each every any all per cada todo todos toda todas cualquier`)

/**
 * Substantive object right after "fee for/of ...": adjacent usable words up to the first function
 * word, link, coordinator or verb. Empty when the complement opens with a quantifier or a
 * time/condition link (when, upon, cuando, al), which describe circumstances.
 */
function prenominalObject(toks: readonly Tok[], text: string, i: number): Tok[] {
  const link = toks[i + 1]
  if (link === undefined || !OBJECT_LINK.has(link.norm) || !adjacent(text, toks[i], link)) return []
  let j = i + 2
  while (j < toks.length && SVC_DET.has(toks[j].norm) && adjacent(text, toks[j - 1], toks[j])) j += 1
  const out: Tok[] = []
  for (let k = j; k < toks.length && out.length < 3; k += 1) {
    const t = toks[k]
    if (!adjacent(text, toks[k - 1], t)) break
    if (out.length === 0 && QUANTIFIERS.has(t.norm)) return []
    if (FEE_LINK.has(t.norm) || COORD.has(t.norm) || CUT.has(t.norm) || POP_NOUNS.has(t.norm)) break
    if (CHARGE_RE.test(t.raw) || BEAR_RE.test(t.raw) || WAIVE_RE.test(t.raw)) break
    if (usable(t, new Set()) === null) break
    out.push(t)
  }
  return out
}

function feeMentions(toks: readonly Tok[], text: string, nounHit: boolean): Mention[] {
  const out: Mention[] = []
  if (nounHit) {
    for (let i = 0; i < toks.length && out.length < 4; i += 1) {
      if (!FEE_NOUNS.has(toks[i].norm)) continue
      const svc = feeServiceMention(toks, text, i)
      if (svc === 'abstain') continue
      if (svc !== null) {
        out.push(svc.mention)
        continue
      }
      const pre = prenominal(toks, text, i)
      if (pre !== null) {
        const headKey = rootKey(pre.head.raw)
        const stems = new Map<string, string>([[headKey, pre.head.raw]])
        const quals = new Set<string>()
        for (const q of pre.quals) {
          const key = rootKey(q.raw)
          if (!stems.has(key)) stems.set(key, q.raw)
          quals.add(key)
        }
        // Only a substantive object ("inspection fee for aircraft") joins the name, and it is kept as a
        // qualifier. Trailing quantified or time clauses ("for each returned device", "when the return
        // occurs") are circumstances, not part of the service name.
        for (const t of prenominalObject(toks, text, i)) {
          const key = rootKey(t.raw)
          if (!stems.has(key)) stems.set(key, t.raw)
          quals.add(key)
        }
        out.push({ stems, head: headKey, quals })
        continue
      }
      const m = around(toks, text, i, 2, 3, FEE_LINK, POP_NOUNS, false)
      if (m !== null) out.push(rekey(m))
    }
  }
  for (const m of purposeMentions(toks, text)) if (out.length < 4) out.push(m)
  return out
}

function requestMentions(toks: readonly Tok[], text: string): Mention[] {
  const out: Mention[] = []
  for (let i = 0; i < toks.length && out.length < 4; i += 1) {
    if (!REQ_NOUNS.has(toks[i].norm)) continue
    const generic = REQ_GENERIC.has(toks[i].norm)
    const m = around(toks, text, i, generic ? 2 : 1, 3, REQ_LINK, POP_NOUNS, !generic)
    if (m !== null) out.push(m)
  }
  const ret = returnRequestMention(toks, text)
  if (ret !== null && out.length < 4) out.push(ret)
  return out
}

const REQUEST_VERB_RE = rx([`${L}to\\s+request${E}`, `${L}requesting${E}`])
const OBJ_STOP = words(`is are was were be being shall will must may can to or and`)

/**
 * "to request the return of the deposit": the request is anchored on an explicit return-of-object
 * phrase. Head and object words must agree exactly with the other clause (a different object is a
 * different request).
 */
function returnRequestMention(toks: readonly Tok[], text: string): Mention | null {
  const verb = REQUEST_VERB_RE.exec(text)
  if (verb === null) return null
  for (let i = 0; i + 1 < toks.length; i += 1) {
    if (toks[i].start < verb.index || (toks[i].norm !== 'return' && toks[i].norm !== 'returns')) continue
    const link = toks[i + 1]
    if (link.norm !== 'of' || !adjacent(text, toks[i], link)) continue
    let j = i + 2
    while (j < toks.length && SVC_DET.has(toks[j].norm) && adjacent(text, toks[j - 1], toks[j])) j += 1
    const stems = new Map<string, string>([['return', toks[i].raw]])
    const quals = new Set<string>(['return'])
    for (let k = j; k < toks.length && k < j + 3; k += 1) {
      const t = toks[k]
      if (!adjacent(text, toks[k - 1], t) || OBJ_STOP.has(t.norm) || SVC_LINK.has(t.norm) || t.norm.length < 3) break
      const key = stem(t.norm)
      stems.set(key, t.raw)
      quals.add(key)
    }
    if (stems.size < 2) return null
    return { stems, head: 'return', quals }
  }
  return null
}

interface Population {
  readonly head: string
  readonly quals: ReadonlyMap<string, string>
  readonly literal: string
}

function populationOf(toks: readonly Tok[], text: string): Population | null {
  const i = toks.findIndex((t) => POP_NOUNS.has(t.norm))
  if (i < 0) return null
  const quals = new Map<string, string>()
  const q = (t: Tok): void => {
    const s = usable(t, POP_GENERIC)
    if (s !== null && !POP_NOUNS.has(t.norm)) quals.set(s, t.raw)
  }
  let first = i
  let last = i
  for (let k = 1; k <= 2; k += 1) {
    const j = i - k
    if (j < 0 || !adjacent(text, toks[j], toks[j + 1])) break
    q(toks[j])
    first = j
  }
  for (let j = i + 1; j < toks.length && j <= i + 6; j += 1) {
    if (!adjacent(text, toks[j - 1], toks[j]) || CUT.has(toks[j].norm)) break
    q(toks[j])
    last = j
  }
  return { head: stem(toks[i].norm), quals, literal: text.slice(toks[first].start, toks[last].end) }
}

function samePopulation(a: Population, b: Population): boolean {
  if (a.head !== b.head || a.quals.size !== b.quals.size) return false
  for (const k of a.quals.keys()) if (!b.quals.has(k)) return false
  return true
}

type Scope = Map<string, Set<string>>

function scopeIds(text: string): Scope {
  const out: Scope = new Map()
  for (const m of text.matchAll(SCOPE_RE)) {
    const kind = norm(m[1])
    const value = m[2].replace(/[.\-]+$/, '').toLowerCase()
    if (value === '') continue
    const set = out.get(kind) ?? new Set<string>()
    set.add(value)
    out.set(kind, set)
  }
  return out
}

function scopeConflict(a: Scope, b: Scope): boolean {
  for (const [k, v] of a) {
    const w = b.get(k)
    if (w !== undefined && ![...v].some((x) => w.has(x))) return true
  }
  return false
}

function scopeShared(a: Scope, b: Scope): boolean {
  for (const [k, v] of a) {
    const w = b.get(k)
    if (w !== undefined && [...v].some((x) => w.has(x))) return true
  }
  return false
}

function amountsOf(text: string): Set<string> {
  return new Set([...text.matchAll(AMOUNT_RE)].map((m) => m[0].toLowerCase().replace(/\s+/g, '')))
}

function amountsDiffer(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x))
}

// ─── Channels ────────────────────────────────────────────────────────────────

interface ChannelMention {
  readonly cat: string
  /** Explicit address or URL; '' when only the kind of channel is named. */
  readonly id: string
  readonly pos: number
  readonly end: number
  readonly literal: string
}

function channelMentions(text: string): ChannelMention[] {
  const out: ChannelMention[] = []
  for (const m of text.matchAll(EMAIL_ADDR_G)) {
    const pos = m.index ?? 0
    out.push({ cat: 'email', id: m[0].toLowerCase(), pos, end: pos + m[0].length, literal: m[0] })
  }
  for (const m of text.matchAll(URL_G)) {
    const pos = m.index ?? 0
    const raw = m[0].replace(/[.,;:)\]]+$/, '')
    const id = raw.toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '')
    out.push({ cat: 'portal', id, pos, end: pos + raw.length, literal: raw })
  }
  const explicit = [...out]
  for (const { cat, re } of CHANNEL_CATS) {
    for (const m of text.matchAll(re)) {
      const pos = m.index ?? 0
      const inside = explicit.some((o) => pos >= o.pos && pos < o.end)
      const nearSame = explicit.some((o) => o.cat === cat && Math.abs(o.pos - pos) <= 60)
      if (inside || nearSame) continue
      if (out.some((o) => o.cat === cat && o.id === '')) continue
      out.push({ cat, id: '', pos, end: pos + m[0].length, literal: m[0] })
    }
  }
  return out.sort((a, b) => a.pos - b.pos)
}

function sameChannel(a: ChannelMention, b: ChannelMention): boolean {
  return a.cat === b.cat && (a.id === '' || b.id === '' || a.id === b.id)
}

function disjointChannels(a: readonly ChannelMention[], b: readonly ChannelMention[]): boolean {
  return a.every((x) => b.every((y) => !sameChannel(x, y)))
}

// ─── Candidates ──────────────────────────────────────────────────────────────

interface Cand {
  readonly pi: number
  readonly passage: LocalReadPassage
  readonly start: number
  readonly end: number
  readonly text: string
  readonly mentions: readonly Mention[]
  readonly scope: Scope
}
interface FeeCand extends Cand {
  readonly amounts: Set<string>
}
interface ChanCand extends Cand {
  readonly channels: readonly ChannelMention[]
  readonly pop: Population | null
}

function sideOf(c: Cand): RelationSide {
  return {
    passage: c.passage,
    start: c.start,
    end: c.end,
    text: c.text,
    qualifications: c.passage.marked.filter((s) => s.start !== c.start),
  }
}

/**
 * Clause that states who bears the fee. When the cue opens its comma fragment (no subject before it),
 * the previous fragment is joined so the bearer is not cut off; a trailing condition is left out
 * (conditions are reported separately).
 */
function bearerFragment(text: string): string | null {
  const bounds: [number, number][] = []
  let from = 0
  for (const m of text.matchAll(/[,;:]/g)) {
    bounds.push([from, m.index ?? 0])
    from = (m.index ?? 0) + 1
  }
  bounds.push([from, text.length])
  for (let i = 0; i < bounds.length; i += 1) {
    const frag = text.slice(bounds[i][0], bounds[i][1])
    const hit = BEAR_RE.exec(frag)
    if (hit === null) continue
    const start = hit.index < 3 && i > 0 ? bounds[i - 1][0] : bounds[i][0]
    let out = text.slice(start, bounds[i][1])
    const c = COND_SPLIT_RE.exec(out)
    if (c !== null && c.index > 0) out = out.slice(0, c.index)
    out = out.trim()
    return out === '' ? null : out
  }
  return null
}

function indexAdd<T>(index: Map<string, T[]>, key: string, value: T, onFull: () => void): void {
  const list = index.get(key)
  if (list === undefined) index.set(key, [value])
  else if (list.length >= MAX_BUCKET) onFull()
  else list.push(value)
}

// ─── Entry point ─────────────────────────────────────────────────────────────

export function findLocalRelations(passages: readonly LocalReadPassage[]): LocalRelations {
  let limited = false
  const feeCands: FeeCand[] = []
  const amendCands: (FeeCand & { readonly waives: boolean })[] = []
  const chanCands: ChanCand[] = []
  const mark = (): void => {
    limited = true
  }

  passages.forEach((p, pi) => {
    const amendPassage = AMEND_TITLE_RE.test(p.docTitle) || AMEND_RE.test(p.text)
    for (const s of sentencesOf(p.text)) {
      const nounHit = FEE_QUICK.test(s.text)
      const feeHit = nounHit || SVC_QUICK.test(s.text)
      const exclHit = EXCL_RE.test(s.text)
      if (!feeHit && !exclHit) continue
      if (s.text.length > MAX_SENTENCE) {
        mark()
        continue
      }
      const toks = tokenize(s.text)
      const base = { pi, passage: p, start: s.start, end: s.end, text: s.text }

      if (feeHit) {
        const mentions = feeMentions(toks, s.text, nounHit)
        // A negated "absorbs/bears" is neither a charge nor a transfer of the fee: skip the sentence.
        // An explicitly denied waiver/exemption ("is not waived") is not a waiver and not a charge: abstain.
        if (mentions.length > 0 && !negatedCue(s.text, BEAR_RE) && !WAIVER_DENIED_RE.test(s.text)) {
          const waives = WAIVE_RE.test(s.text) || negatedCue(s.text, CHARGE_RE)
          const bears = BEAR_RE.test(s.text)
          const cand: FeeCand = { ...base, mentions, scope: scopeIds(s.text), amounts: amountsOf(s.text) }
          const chargeOnly = !nounHit // no fee noun: needs a charging verb and an explicit amount
          if (amendPassage && (waives || bears)) amendCands.push({ ...cand, waives })
          else if (
            !waives &&
            !bears &&
            (chargeOnly
              ? SVC_QUICK.test(s.text) && cand.amounts.size > 0
              : CHARGE_RE.test(s.text) || cand.amounts.size > 0)
          )
            feeCands.push(cand)
        }
      }

      if (exclHit) {
        const negated = NEG_RE.test(s.text) && !NEG_OK_RE.test(s.text)
        if (negated || !SUBMIT_RE.test(s.text)) continue
        const mentions = requestMentions(toks, s.text)
        if (mentions.length === 0) continue
        const channels = channelMentions(s.text)
        if (channels.length === 0 || channels.length > 3) continue
        const cues = [...s.text.matchAll(EXCL_G)].map((m) => m.index ?? 0)
        if (!channels.some((c) => cues.some((q) => Math.abs(c.pos - q) <= 160))) continue
        chanCands.push({ ...base, mentions, scope: scopeIds(s.text), channels, pop: populationOf(toks, s.text) })
      }
    }
  })

  // (1) fee + amendment, indexed by anchor stem.
  const feeIndex = new Map<string, FeeCand[]>()
  for (const c of feeCands) for (const m of c.mentions) for (const k of m.stems.keys()) indexAdd(feeIndex, k, c, mark)
  const fee: FeeAmendmentRelation[] = []
  const seenFee = new Set<string>()
  for (const am of amendCands) {
    const pool = new Set<FeeCand>()
    for (const m of am.mentions) for (const k of m.stems.keys()) for (const c of feeIndex.get(k) ?? []) pool.add(c)
    for (const f of pool) {
      if (f.passage.docId === am.passage.docId) continue
      if (amountsDiffer(f.amounts, am.amounts) || scopeConflict(f.scope, am.scope)) continue
      let shared: string[] | null = null
      for (const a of f.mentions) {
        for (const b of am.mentions) shared ??= anchorsMatch(a, b)
      }
      if (shared === null) continue
      const key = `${f.pi}:${f.start}|${am.pi}:${am.start}`
      if (seenFee.has(key)) continue
      seenFee.add(key)
      if (fee.length >= MAX_RESULTS) {
        mark()
        break
      }
      fee.push({
        kind: 'fee-amendment',
        key,
        fee: sideOf(f),
        amendment: sideOf(am),
        sharedTerms: shared,
        bearerWording: bearerFragment(am.text),
        waives: am.waives,
        amendmentConditional:
          COND_ANY_RE.test(am.text) ||
          am.passage.marked.some(
            (s) => s.start === am.start && (s.marks.includes('condition') || s.marks.includes('exclusion')),
          ),
      })
    }
  }
  fee.sort((a, b) => a.fee.passage.key.localeCompare(b.fee.passage.key, undefined, { numeric: true }) || a.fee.start - b.fee.start)

  // (2) exclusive channel conflicts, indexed by request anchor stem.
  const chanIndex = new Map<string, number[]>()
  const channels: ChannelConflictRelation[] = []
  const seenChan = new Set<string>()
  chanCands.forEach((b, bi) => {
    const pool = new Set<number>()
    for (const m of b.mentions) for (const k of m.stems.keys()) for (const ai of chanIndex.get(k) ?? []) pool.add(ai)
    for (const ai of [...pool].sort((x, y) => x - y)) {
      const a = chanCands[ai]
      if (a.pi === b.pi && a.start === b.start) continue
      if (!disjointChannels(a.channels, b.channels) || scopeConflict(a.scope, b.scope)) continue
      let population: string | null = null
      if (a.pop !== null && b.pop !== null) {
        if (!samePopulation(a.pop, b.pop)) continue
        population = a.pop.literal
      } else if (!scopeShared(a.scope, b.scope)) continue
      // Population need not be a person: a shared identified batch/lot/section is enough when only one side names people.
      else population = a.pop?.literal ?? null
      let shared: string[] | null = null
      for (const x of a.mentions) {
        for (const y of b.mentions) shared ??= anchorsMatch(x, y)
      }
      if (shared === null) continue
      const key = `${a.pi}:${a.start}|${b.pi}:${b.start}`
      if (seenChan.has(key)) continue
      seenChan.add(key)
      if (channels.length >= MAX_RESULTS) {
        mark()
        break
      }
      channels.push({
        kind: 'channel-conflict',
        key,
        a: sideOf(a),
        b: sideOf(b),
        channelsA: a.channels.map((c) => c.literal),
        channelsB: b.channels.map((c) => c.literal),
        sharedTerms: shared,
        population,
      })
    }
    for (const m of b.mentions) for (const k of m.stems.keys()) indexAdd(chanIndex, k, bi, mark)
  })

  return { fee, channels, limited }
}
