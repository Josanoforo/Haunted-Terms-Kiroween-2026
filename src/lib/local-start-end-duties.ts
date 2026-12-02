/**
 * local-start-end-duties.ts — one bounded, conservative check over a LocalRead: does the same
 * supplied source explicitly require the same actor to hand over two different notices/documents
 * for the same event, one when the event starts and one when it ends?
 *
 * A card is reported only when, in one document, exactly one sentence and exactly one other
 * sentence each have ALL of this explicit wording:
 *   - an affirmative obligation (shall / must / debe / se obliga a ...) to deliver a document;
 *   - exactly one trigger phrase, a start trigger in one sentence and an end trigger in the other;
 *   - the same event after the trigger (identical content words);
 *   - no negation, condition, alternative ("or", "instead of"), request-dependence or conjunction
 *     of several deliverables;
 *   - actors that are equal when both are explicit, and deliverables that differ on both sides.
 * Passages that carry exclusivity wording ("instead of", "mutually exclusive") are never used, and
 * neither is a pair whose deliverables are named in an exclusivity/replacement/alternative passage
 * elsewhere in the same document.
 * If the same event has more than one start or more than one end candidate, nothing is reported.
 *
 * A second, scoped wording is also read: the event is named by an introductory scope ("For any
 * visit that starts, ..." / "For that same visit, ...") or by "within the first hour of the visit"
 * (start), and the end trigger is a verbal phrase ("when it ends", "al terminarla") whose pronoun
 * has exactly one named antecedent in the same sentence. A noun such as "start acknowledgment" or
 * "acuse de inicio" is a document name, never a trigger. "Before ..." wording, other durations,
 * differing event labels (visit 12 / visit 14, crane A / crane B) and several antecedents are
 * rejected. A following sentence that grants the same deliverable at no charge is attached.
 *
 * It does not decide compatibility in general, does not waive any duty and states no fee. Quoted
 * text is always an exact slice of a passage. Pure and synchronous; work is capped.
 */

import { sentencesOf, type LocalReadPassage } from './local-read'

export interface StartEndDutySide {
  readonly passage: LocalReadPassage
  /** Offsets of the cited text inside the passage text (UTF-16). */
  readonly start: number
  readonly end: number
  /** Offsets of the trigger phrase inside the passage text (UTF-16). */
  readonly triggerStart: number
  readonly triggerEnd: number
}

export interface StartEndDutiesCheck {
  readonly key: string
  readonly start: StartEndDutySide
  readonly end: StartEndDutySide
}

export interface StartEndDutiesResult {
  readonly checks: readonly StartEndDutiesCheck[]
  /** A cap was reached: some candidates may not have been examined. */
  readonly limited: boolean
}

const MAX_SENTENCE = 1500
const MAX_SENTENCES = 5000
const MAX_CANDIDATES = 200
const MAX_RESULTS = 3

// ─── Normalisation (lower-case, accents removed) with an index map back to the original ──────────

interface Norm {
  readonly text: string
  /** map[i] = index in the original string of the character that produced normalised char i. */
  readonly map: readonly number[]
}

function normalize(src: string): Norm {
  let text = ''
  const map: number[] = []
  for (let i = 0; i < src.length; ) {
    const ch = String.fromCodePoint(src.codePointAt(i) ?? 0)
    const piece = ch.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    for (let k = 0; k < piece.length; k += 1) map.push(i)
    text += piece
    i += ch.length
  }
  return { text, map }
}

const tokensOf = (s: string): string[] => s.match(/[\p{L}\p{N}]+/gu) ?? []
const words = (s: string): Set<string> => new Set(s.split(/\s+/).filter(Boolean))
const stem = (w: string): string => (w.length > 4 ? w.replace(/(?:es|s)$/, '') : w).slice(0, 6)
const subset = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].every((x) => b.has(x))
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && subset(a, b)

function execFrom(re: RegExp, s: string, from: number): RegExpExecArray | null {
  re.lastIndex = from
  const m = re.exec(s)
  re.lastIndex = 0
  return m
}

// ─── Wording ─────────────────────────────────────────────────────────────────────────────────────

const STOP = words(
  `the an of to in on at by for from and or with without this that these those its their his her such said any all each every per as is are be been shall must will may can
   el la los las un una unos unas de del al en por para con sin y e o u su sus que se es son ser lo le les este esta estos estas dicho dicha dichos dichas cada todo toda todos todas mismo misma asi como ante`,
)
const ARTICLES = words('the a an el la los las un una unos unas each cada said dicho dicha dichos dichas')

const START_RE =
  /\b(?:(?:upon|at|on|when|before|prior\s+to)\s+(?:the\s+)?(?:start(?:ing)?|begin(?:ning)?|commenc(?:ing|ement)|initiat(?:ing|ion))|(?:al|antes\s+de|previo\s+a)\s+(?:iniciar|comenzar|empezar)|(?:al|antes\s+del|previo\s+al|en\s+el)\s+(?:inicio|comienzo))\b/g
const END_RE =
  /\b(?:(?:upon|at|on|when|after|following)\s+(?:the\s+)?(?:complet(?:ing|ion)|finish(?:ing)?|finaliz(?:ing|ation)|conclu(?:ding|sion)|end\s+of)|(?:al|tras|despues\s+de)\s+(?:terminar|finalizar|concluir|completar|culminar)|(?:al|tras|despues\s+de|a\s+la)\s+(?:terminacion|finalizacion|conclusion|culminacion)|al\s+(?:termino|final)|una\s+vez\s+(?:terminad|finalizad|concluid|completad)\w*)\b/g

const MODAL_RE =
  /\b(?:shall|must|will|(?:is|are)\s+(?:required|obligated|obliged)\s+to|agrees?\s+to|undertakes?\s+to|deber(?:a|an)|deben?|tendra(?:n)?\s+que|se\s+obliga(?:n)?\s+a|(?:esta|estan|estara|estaran|queda|quedan)\s+obligad[oa]s?\s+a)\b/g
const VERB_RE =
  /\b(?:(?:deliver|provide|submit|send|furnish|issue|supply|transmit|forward|give|file)(?:s)?|(?:entregar|enviar|proporcionar|presentar|remitir|emitir|proveer|facilitar))\b/g
const PASS_RE =
  /\b(?:(?:be|been)\s+(?:delivered|provided|submitted|sent|furnished|issued|supplied|transmitted|forwarded|filed)|ser\s+(?:entregad|enviad|presentad|proporcionad|remitid|emitid|facilitad)[oa]s?)\b/g
const FUT_RE =
  /\b(?:entregar|enviar|proporcionar|presentar|remitir|emitir|proveer|facilitar)(?:a|an)\b/g
const BY_RE = /\b(?:by|por)\s+/g

const DOC_RE =
  /\b(?:notices?|notifications?|documents?|reports?|records?|forms?|certificates?|statements?|cop(?:y|ies)|receipts?|letters?|summar(?:y|ies)|logs?|declarations?|checklists?|acknowledg(?:e)?ments?|confirmations?|attestations?|acuses?|confirmacion(?:es)?|atestaciones?|avisos?|notificacion(?:es)?|documentos?|informes?|reportes?|actas?|constancias?|certificados?|formularios?|comprobantes?|copias?|cartas?|resumen(?:es)?|bitacoras?|declaracion(?:es)?|registros?)\b/

const FREE_SRC =
  '\\b(?:at\\s+no\\s+(?:additional\\s+)?(?:cost|charge|fee)|without\\s+(?:any\\s+)?(?:charge|cost|fee)|free\\s+of\\s+(?:charge|cost)|no\\s+charge|no\\s+later\\s+than|not\\s+later\\s+than|sin\\s+(?:costo|cargo)(?:\\s+(?:alguno|adicional))?|no\\s+mas\\s+tarde\\s+(?:de|que)|a\\s+mas\\s+tardar|gratis|gratuit[oa]s?)\\b'
const FREE_RE = new RegExp(FREE_SRC, 'g')
const FREE_ONLY_RE =
  /\b(?:at\s+no\s+(?:additional\s+)?(?:cost|charge|fee)|without\s+(?:any\s+)?(?:charge|cost|fee)|free\s+of\s+(?:charge|cost)|no\s+charge|sin\s+(?:costo|cargo)|gratis|gratuit[oa]s?)\b/
const COPY_RE = /\b(?:copy|copies|copia|copias)\b/

const NEG_RE =
  /\b(?:not|no|never|neither|nor|cannot|nothing|nunca|jamas|ni|tampoco|nadie|ningun\w*|nada|without|sin)\b|n't/
const ALT_RE =
  /\b(?:or|either|instead|lieu|alternatively|alternative|otherwise|whichever|o|u|ya\s+sea|alternativamente|alternativa|en\s+lugar|en\s+vez|excluyente|exclusive|exclusivamente|only\s+one|solo\s+uno)\b/
const COND_RE =
  /\b(?:if|unless|provided|except|subject|request|requested|whenever|in\s+case|in\s+the\s+event|si|siempre|salvo|excepto|sujeto|sujeta|solicitud|solicite|solicitado|a\s+menos|en\s+caso)\b/
const PASSAGE_EXCL_RE =
  /\b(?:instead\s+of|in\s+lieu\s+of|in\s+place\s+of|in\s+its\s+place|mutually\s+exclusive|en\s+lugar\s+de|en\s+vez\s+de|en\s+su\s+lugar|mutuamente\s+excluyentes?|sustitu\w*|reemplaz\w*|remplaz\w*|suple\w*|(?:ocup|tom)\w*\s+el\s+lugar\s+de|replac\w*|supersedes?|supplants?|suplanta\w*|alternatives?|alternativ[ao]s?|either|whichever|only\s+one(?!\s+of\b)|solo\s+uno(?!\s+de\b)|uno\s+u\s+otro|one\s+or\s+the\s+other|satisf(?:y|ies|ied)|satisface\w*)\b/
// Deictic exclusion about a pair of documents without naming them (ES/EN, accent-free text).
const DEICTIC_EXCL_RE =
  /\b(?:only\s+one\s+of\s+(?:these|those|the|them|both)|(?:only\s+)?one\s+of\s+(?:these|those|the)\s+(?:two|2|\w+\s+(?:two|2))|either\s+of\s+(?:these|those|the)\s+two|(?:these|those|the)\s+two\s+(?:\w+\s+)?(?:are|is)\s+(?:mutually\s+exclusive|alternatives?)|(?:the\s+)?(?:two|both)\s+(?:\w+\s+)?are\s+mutually\s+exclusive|solo\s+(?:se\s+)?(?:puede|podra|debe)\s+(?:enviarse|presentarse|entregarse|enviar|presentar|entregar)\s+uno|solo\s+uno\s+de\s+(?:estos|esos|los|ellos|ambos|ambas)|uno\s+solo\s+de\s+(?:estos|esos|los|ellos)|uno\s+de\s+(?:estos|esos|los)\s+dos|(?:estos|esos|los)\s+dos\s+(?:\w+\s+)?(?:son|es)\s+mutuamente\s+excluyentes?)\b/
const DEICTIC_BOTH_BAN_RE =
  /\b(?:both|ambos|ambas)\b[^.;]*\b(?:prohibit\w*|forbidden|not\s+(?:allowed|permitted)|prohibid\w*|no\s+(?:se\s+)?(?:permite|permiten|puede|pueden)|no\s+esta\s+permitid\w*)\b/
// Spanish prohibition of using both documents, in either word order. It is scoped: it only governs
// a pair whose event head or deliverable is named in the same or an adjacent sentence.
const ES_BOTH_RE = /\b(?:ambos|ambas|los\s+dos|las\s+dos)\b/
const ES_BAN_RE =
  /\b(?:prohib\w*|vedad\w*|no\s+(?:se\s+)?(?:permit\w*|podr\w*|pued\w*|deb\w*|acept\w*|admit\w*)|no\s+esta(?:n)?\s+permitid\w*)\b/
const CONJ_RE = /^(?:and|y|e|ni|plus|ademas)$/

// ─── Scoped wording (event named by an introductory scope or "within the first hour of ...") ─────

const SV =
  'starts|started|begins|begun|began|commences|commenced|opens|opened|inicia|iniciad[oa]s?|comienza|comenzad[oa]s?|empieza|empezad[oa]s?|abre|abiert[oa]s?'
const EV =
  'ends|ended|finishes|finished|concludes|concluded|completes|completed|closes|closed|termina|terminad[oa]s?|finaliza|finalizad[oa]s?|concluye|concluid[oa]s?|culmina|culminad[oa]s?|cierra|cerrad[oa]s?'
const SV_RE = new RegExp(`\\b(?:${SV})\\b`, 'g')
const EV_RE = new RegExp(`\\b(?:${EV})\\b`, 'g')
const VERBFORM_RE = new RegExp(`^(?:${SV}|${EV})$`)
const WHEN_START_RE = new RegExp(
  `\\b(?:when|once|as\\s+soon\\s+as|upon|cuando|una\\s+vez\\s+que)\\s+((?:[a-z0-9-]+\\s+){0,4}?)(?:${SV})\\b`,
  'g',
)
const WHEN_END_RE = new RegExp(
  `\\b(?:when|once|as\\s+soon\\s+as|upon|after|cuando|una\\s+vez\\s+que|tras\\s+que|despues\\s+de\\s+que)\\s+((?:[a-z0-9-]+\\s+){0,4}?)(?:${EV})\\b`,
  'g',
)
const CLITIC_START_RE = /\bal\s+(?:iniciar|comenzar|empezar|abrir)(?:la|lo|las|los|se)\b/g
const CLITIC_END_RE = /\bal\s+(?:terminar|finalizar|concluir|completar|culminar|cerrar)(?:la|lo|las|los|se)\b/g
const FH_EN_RE =
  /\bwithin\s+the\s+first\s+(?:[a-z0-9-]+\s+)?(?:seconds?|minutes?|hours?|days?)\s+of\s+(?:(?:the|that|this|each|any)\s+)?/g
const FH_ES_RE =
  /\bdentro\s+de\s+(?:la\s+primera\s+hora|los\s+primeros\s+(?:[a-z0-9-]+\s+)?(?:minutos|dias|horas))\s+(?:de\s+(?:la|el|esa|ese|dicha|dicho|cada|esta|este)|del)\s+/g
const WITHIN_RE = /\b(?:within|dentro\s+de)\b/g
const TIMING_REJECT_RE =
  /\b(?:before|prior|antes|previo|previa|until|hasta|ahead|pending|pendiente)\b|\b(?:no|not)\s+later\s+than|\ba\s+mas\s+tardar|\bno\s+mas\s+tarde/
const INTRO_RE =
  /^\s*(?:for|per|in|with\s+respect\s+to|in\s+respect\s+of|regarding|concerning|para|respecto\s+(?:de|a)|por|en)\s+/
const PREP_NP_RE =
  /\b(?:(?:for|of|about|regarding|concerning|during|para|sobre|durante|de)\s+(?:(?:the|that|this|each|any|every|an?|la|el|los|las|esa|ese|esta|este|cada|cualquier|dicha|dicho)\s+)+|del\s+)/g
const DET = words('same misma mismo cualquier cualesquiera esa ese esos esas esta este aquel aquella tal')
const LEAD = words('that this those these')
const PRON = words('it ella ello esta este esto that this which')

function isDocTokens(tokens: readonly string[]): boolean {
  const j = tokens.join(' ')
  return DOC_RE.test(j) || /\b(?:un|el|ese|este|dicho|su)\s+(?:[a-z]+\s+)?partes?\b/.test(j)
}

function docStemsOf(tokens: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const t of tokens) if (DOC_RE.test(t) || t === 'parte') out.add(stem(t))
  return out
}

interface NpParts {
  /** Event head: the words before the first "of / de / del". */
  readonly head: Set<string>
  /** Optional equipment supplement: the words after that "of / de / del". */
  readonly scope: Set<string>
  /** The phrase opens with "same / misma / mismo" (explicit same-event reference). */
  readonly ref: boolean
}

/**
 * Event noun phrase starting at `from`: determiners dropped, labels (digits, capital letters) kept.
 * The head and an optional "of ..." equipment supplement are kept apart.
 */
function npParts(n: string, map: readonly number[], orig: string, from: number): NpParts {
  const head = new Set<string>()
  const scope = new Set<string>()
  let inScope = false
  let ref = false
  const seg = n.slice(from, untilPunctuation(n, from, n.length))
  let count = 0
  for (const m of seg.matchAll(/[\p{L}\p{N}]+/gu)) {
    const tok = m[0]
    if (head.size === 0 && LEAD.has(tok)) continue
    if (CUT_EVENT.has(tok) || VERBFORM_RE.test(tok)) break
    if (DET.has(tok)) {
      if (head.size === 0 && (tok === 'same' || tok === 'misma' || tok === 'mismo')) ref = true
      continue
    }
    if (head.size > 0 && !inScope && (tok === 'of' || tok === 'de' || tok === 'del')) {
      inScope = true
      continue
    }
    const target = inScope ? scope : head
    if (tok.length === 1) {
      const ch = orig[map[from + (m.index ?? 0)] ?? 0] ?? ''
      if (/\p{Lu}/u.test(ch) || /\d/.test(tok)) target.add(`#${tok}`)
      continue
    }
    if (STOP.has(tok)) continue
    target.add(stem(tok))
    count += 1
    if (count >= 5) break
  }
  return { head, scope, ref }
}

const CONTRA_RE = /\b(?:different|another|other|otro|otra|otros|otras|distint[oa]s?|diferentes?)\b/

function origSpan(map: readonly number[], text: string, a: number, b: number): [number, number] {
  const first = map[a] ?? 0
  const lastAt = map[b - 1] ?? 0
  return [first, lastAt + ((text.codePointAt(lastAt) ?? 0) > 0xffff ? 2 : 1)]
}

function obligation(n: string, from: number): { anchor: number; verbEnd: number } | null {
  const modal = execFrom(MODAL_RE, n, from)
  if (modal !== null) {
    const f = modal.index + modal[0].length
    const act = execFrom(VERB_RE, n, f)
    const pas = execFrom(PASS_RE, n, f)
    if (act === null || (pas !== null && pas.index < act.index)) return null
    if (tokensOf(n.slice(f, act.index)).length > 3) return null
    return { anchor: modal.index, verbEnd: act.index + act[0].length }
  }
  const fut = execFrom(FUT_RE, n, from)
  if (fut === null) return null
  return { anchor: fut.index, verbEnd: fut.index + fut[0].length }
}

function scopedCandidate(
  passage: LocalReadPassage,
  sentences: readonly { start: number; end: number; text: string }[],
  index: number,
): Candidate | null {
  const sent = sentences[index]
  if (sent.end - sent.start > MAX_SENTENCE) return null
  const orig = sent.text
  const { text: n, map } = normalize(orig)

  if (TIMING_REJECT_RE.test(n)) return null
  const cleaned = n.replace(FREE_RE, ' ')
  if (NEG_RE.test(cleaned) || ALT_RE.test(cleaned) || COND_RE.test(cleaned)) return null

  const fhs = [...n.matchAll(FH_EN_RE), ...n.matchAll(FH_ES_RE)]
  if (fhs.length > 1 || (n.match(WITHIN_RE) ?? []).length !== fhs.length) return null
  const ws = [...n.matchAll(WHEN_START_RE)]
  const cs = [...n.matchAll(CLITIC_START_RE)]
  const we = [...n.matchAll(WHEN_END_RE)]
  const ce = [...n.matchAll(CLITIC_END_RE)]
  const startTrigs = ws.length + cs.length
  const endTrigs = we.length + ce.length
  const sv = (n.match(SV_RE) ?? []).length
  const ev = (n.match(EV_RE) ?? []).length

  let kind: 'start' | 'end'
  if (endTrigs === 1 && startTrigs === 0 && fhs.length === 0 && sv === 0 && ev <= 2) kind = 'end'
  else if (startTrigs + fhs.length === 1 && endTrigs === 0 && ev === 0 && sv <= 2) kind = 'start'
  else return null

  // Introductory scope: "For any visit that starts," / "For that same visit,".
  let introEnd = 0
  let introNP: NpParts | null = null
  const im = INTRO_RE.exec(n)
  if (im !== null) {
    const comma = n.slice(im[0].length).search(/[,;:]/)
    if (comma >= 0) {
      introEnd = im[0].length + comma + 1
      introNP = npParts(n, map, orig, im[0].length)
      if (introNP.head.size === 0) return null
    }
  }

  const ob = obligation(n, introEnd)
  if (ob === null) return null
  const { anchor, verbEnd } = ob

  // Trigger.
  let tS: number
  let tE: number
  let explicit: NpParts | null = null
  let pronoun = false
  if (kind === 'start' && fhs.length === 1) {
    const m = fhs[0]
    tS = m.index ?? 0
    tE = tS + m[0].length
    explicit = npParts(n, map, orig, tE)
    if (explicit.head.size === 0) return null
  } else {
    const m = kind === 'start' ? (ws[0] ?? cs[0]) : (we[0] ?? ce[0])
    tS = m.index ?? 0
    tE = tS + m[0].length
    const group = m.length > 1 && typeof m[1] === 'string' ? m[1] : ''
    if (group === '' && !/^(?:when|once|as|upon|after|cuando|una|tras|despues)\b/.test(m[0])) {
      pronoun = true // al terminarla
    } else {
      const rest = tokensOf(group).filter((t) => !(STOP.has(t) || DET.has(t) || PRON.has(t) || t === 'a'))
      if (rest.length === 0) pronoun = true
      else {
        const gStart = tS + m[0].search(/\S+$/) - group.length
        explicit = npParts(n, map, orig, gStart)
        if (explicit.head.size === 0) return null
      }
    }
  }
  if (tS < introEnd) return null
  if (tS < verbEnd && tE > anchor) return null
  if (tE <= anchor && !/[,;:]/.test(n.slice(tE, anchor))) return null
  if (tS >= anchor && tS < verbEnd) return null

  // Event: every named candidate must be the same one.
  const cands: NpParts[] = []
  if (introNP !== null) cands.push(introNP)
  if (explicit !== null) cands.push(explicit)
  if (pronoun) {
    for (const pm of n.matchAll(PREP_NP_RE)) {
      const from = (pm.index ?? 0) + pm[0].length
      if (pm.index === undefined || pm.index < introEnd || from > tS) continue
      const head = /^[a-z0-9-]+/.exec(n.slice(from))
      if (head !== null && DOC_RE.test(head[0])) continue
      const np = npParts(n, map, orig, from)
      if (np.head.size > 0) cands.push(np)
    }
  }
  // Same head everywhere; at most one equipment supplement, identical wherever it is named.
  if (cands.length === 0 || !cands.every((c) => sameSet(c.head, cands[0].head))) return null
  const scoped = cands.filter((c) => c.scope.size > 0)
  if (!scoped.every((c) => sameSet(c.scope, scoped[0].scope))) return null
  const eventHead = cands[0].head
  const eventScope = scoped.length > 0 ? scoped[0].scope : new Set<string>()
  const event = new Set<string>([...eventHead, ...eventScope])
  const anaphoric = eventScope.size === 0 && cands.some((c) => c.ref) && !CONTRA_RE.test(n)

  // Actor: text between the last comma before the obligation and the modal.
  const prefix = n.slice(introEnd, anchor)
  const comma = Math.max(prefix.lastIndexOf(','), prefix.lastIndexOf(';'), prefix.lastIndexOf(':'))
  const segment = comma >= 0 ? prefix.slice(comma + 1) : prefix
  const actor = actorStems(tokensOf(segment))

  // Deliverable.
  const limit = untilPunctuation(n, verbEnd, tS >= verbEnd ? tS : n.length)
  const dTokens = cutAt(tokensOf(n.slice(verbEnd, limit)), CUT_DELIVERABLE)
  if (dTokens.some((t) => CONJ_RE.test(t)) || !isDocTokens(dTokens)) return null
  const deliverable = contentStems(dTokens)
  if (deliverable.size === 0) return null

  let tEt = tE
  while (tEt > tS && n[tEt - 1] === ' ') tEt -= 1
  const [os, oe] = origSpan(map, orig, tS, tEt)
  return {
    kind,
    passage,
    sentences,
    index,
    triggerStart: sent.start + os,
    triggerEnd: sent.start + oe,
    event,
    head: eventHead,
    scope: eventScope,
    anaphoric,
    actor,
    deliverable,
    docStems: docStemsOf(dTokens),
  }
}

const CUT_EVENT = words(
  'and y e ni or o u to that which whom who que para with con by por within dentro for until hasta at in en on from desde into after before antes despues during durante if when once cuando',
)
const CUT_DELIVERABLE = words('to with in at on by for upon within before after when once as al con en por para ante dentro antes despues cuando que')

// ─── Candidate extraction ────────────────────────────────────────────────────────────────────────

interface Candidate {
  readonly kind: 'start' | 'end'
  readonly passage: LocalReadPassage
  readonly sentences: readonly { start: number; end: number; text: string }[]
  readonly index: number
  readonly triggerStart: number
  readonly triggerEnd: number
  readonly event: ReadonlySet<string>
  /** Event head and optional equipment supplement; `event` is their union. */
  readonly head: ReadonlySet<string>
  readonly scope: ReadonlySet<string>
  /** No supplement of its own and an explicit "same" reference to the event head. */
  readonly anaphoric: boolean
  readonly actor: ReadonlySet<string>
  readonly deliverable: ReadonlySet<string>
  /** Stems of the document nouns inside the deliverable (report, parte, ...). */
  readonly docStems: ReadonlySet<string>
}

function contentStems(tokens: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const t of tokens) if (t.length >= 3 && !/\d/.test(t) && !STOP.has(t)) out.add(stem(t))
  return out
}

function actorStems(tokens: readonly string[]): Set<string> {
  const out = new Set<string>()
  for (const t of tokens.slice(-6)) if (!/\d/.test(t) && !ARTICLES.has(t)) out.add(stem(t))
  return out
}

function untilPunctuation(s: string, from: number, limit: number): number {
  const rel = s.slice(from, limit).search(/[,;:.]/)
  return rel < 0 ? limit : from + rel
}

function cutAt(tokens: readonly string[], cut: ReadonlySet<string>): string[] {
  const i = tokens.findIndex((t) => cut.has(t))
  return i < 0 ? [...tokens] : tokens.slice(0, i)
}

function candidateOf(
  passage: LocalReadPassage,
  sentences: readonly { start: number; end: number; text: string }[],
  index: number,
): Candidate | null {
  const sent = sentences[index]
  if (sent.end - sent.start > MAX_SENTENCE) return null
  const { text: n, map } = normalize(sent.text)

  const sm = [...n.matchAll(START_RE)]
  const em = [...n.matchAll(END_RE)]
  if (sm.length + em.length !== 1) return null
  const kind = sm.length === 1 ? 'start' : 'end'
  const trig = kind === 'start' ? sm[0] : em[0]
  const tS = trig.index ?? 0
  const tE = tS + trig[0].length

  const cleaned = n.replace(FREE_RE, ' ')
  if (NEG_RE.test(cleaned) || ALT_RE.test(cleaned) || COND_RE.test(cleaned)) return null

  // Affirmative obligation to deliver.
  let anchor: number
  let verb: RegExpExecArray
  let passive = false
  const modal = execFrom(MODAL_RE, n, 0)
  if (modal !== null) {
    const from = modal.index + modal[0].length
    const act = execFrom(VERB_RE, n, from)
    const pas = execFrom(PASS_RE, n, from)
    let pick = act
    if (pas !== null && (act === null || pas.index < act.index)) {
      pick = pas
      passive = true
    }
    if (pick === null) return null
    if (tokensOf(n.slice(from, pick.index)).length > 3) return null
    if (tS >= from && tS < pick.index) return null
    anchor = modal.index
    verb = pick
  } else {
    const fut = execFrom(FUT_RE, n, 0)
    if (fut === null) return null
    anchor = fut.index
    verb = fut
  }
  const verbEnd = verb.index + verb[0].length

  // Subject text: after the last comma that follows a leading trigger clause; unknown when unclear.
  const prefix = n.slice(0, anchor)
  const comma = Math.max(prefix.lastIndexOf(','), prefix.lastIndexOf(';'), prefix.lastIndexOf(':'))
  let segment: string
  if (tE <= anchor) segment = comma >= tE ? prefix.slice(comma + 1) : ''
  else segment = comma >= 0 ? prefix.slice(comma + 1) : prefix
  const segmentTokens = tokensOf(segment)

  let actor: Set<string>
  let deliverableTokens: string[]
  if (passive) {
    if (segmentTokens.length === 0) return null
    deliverableTokens = segmentTokens.slice(-8)
    const by = execFrom(BY_RE, n, verbEnd)
    if (by === null) {
      actor = new Set()
    } else {
      const from = by.index + by[0].length
      const limit = untilPunctuation(n, from, tS > from ? tS : n.length)
      actor = actorStems(cutAt(tokensOf(n.slice(from, limit)), CUT_EVENT).slice(0, 4))
    }
  } else {
    actor = actorStems(segmentTokens)
    const limit = untilPunctuation(n, verbEnd, tS >= verbEnd ? tS : n.length)
    const span = tokensOf(n.slice(verbEnd, limit))
    deliverableTokens = cutAt(span, CUT_DELIVERABLE)
    if (deliverableTokens.some((t) => CONJ_RE.test(t))) return null
  }
  if (!isDocTokens(deliverableTokens)) return null
  const deliverable = contentStems(deliverableTokens)
  if (deliverable.size === 0) return null

  // Event named after the trigger, inside its own clause.
  let eventLimit = untilPunctuation(n, tE, n.length)
  if (anchor > tE) eventLimit = Math.min(eventLimit, anchor)
  const event = contentStems(cutAt(tokensOf(n.slice(tE, eventLimit)), CUT_EVENT).slice(0, 6))
  if (event.size === 0) return null

  const lastAt = map[tE - 1] ?? 0
  const origEnd = lastAt + ((sent.text.codePointAt(lastAt) ?? 0) > 0xffff ? 2 : 1)
  return {
    kind,
    passage,
    sentences,
    index,
    triggerStart: sent.start + (map[tS] ?? 0),
    triggerEnd: sent.start + origEnd,
    event,
    head: event,
    scope: new Set<string>(),
    anaphoric: false,
    actor,
    deliverable,
    docStems: docStemsOf(deliverableTokens),
  }
}

function sideOf(c: Candidate): StartEndDutySide {
  const s = c.sentences[c.index]
  let end = s.end
  const next = c.sentences[c.index + 1]
  if (next !== undefined && next.end - next.start <= MAX_SENTENCE) {
    const n = normalize(next.text).text
    const residue = n.replace(new RegExp(FREE_ONLY_RE.source, 'g'), ' ')
    const names = COPY_RE.test(n) || tokensOf(n).some((t) => c.docStems.has(stem(t)))
    if (FREE_ONLY_RE.test(n) && names && !NEG_RE.test(residue) && !COND_RE.test(residue)) end = next.end
  }
  return { passage: c.passage, start: s.start, end, triggerStart: c.triggerStart, triggerEnd: c.triggerEnd }
}

interface SeqSentence {
  readonly norm: string
  /** The sentence is itself an exclusion / prohibition sentence. */
  readonly deictic: boolean
  /**
   * Obligation clauses of the sentence that name a document, in order. A parsed start/end duty is
   * a Candidate; an obligation that could not be parsed is null (opaque, never a usable referent).
   */
  readonly units: readonly (Candidate | null)[]
}

interface ExclRecord {
  readonly docId: string
  /** null: a deictic exclusion (applies to any pair it may refer to); else Spanish ban, scoped by naming. */
  readonly ban: ReadonlySet<string> | null
  readonly own: ReadonlySet<string>
  /** Stems of the two nearest preceding obligation sentences when they unambiguously form one pair; else null. */
  readonly other: ReadonlySet<string> | null
}

const REFERENT_LOOKBACK = 8

/** A clause that states an obligation (modal or future delivery verb) and names a document. */
function isObligationDoc(s: string): boolean {
  return (execFrom(MODAL_RE, s, 0) !== null || execFrom(FUT_RE, s, 0) !== null) && DOC_RE.test(s)
}

/** Parses one clause on its own (used for clauses of a sentence that is not a duty as a whole). */
function parseUnit(passage: LocalReadPassage, text: string): Candidate | null {
  const one = [{ start: 0, end: text.length, text }]
  return candidateOf(passage, one, 0) ?? scopedCandidate(passage, one, 0)
}

/**
 * Referent of a deictic exclusion ("these two documents"): the two nearest preceding obligations to
 * deliver a document, found within a short look-back across passages of the same source. It is a
 * usable referent only when both parse as duties and form one coherent alternate pair: one start and
 * one end duty, the same explicit actor, the same event, and different deliverables. Sharing only a
 * verb or document vocabulary is not enough. Anything else (null) leaves the exclusion global.
 */
function otherReferent(seq: readonly SeqSentence[], pos: number): ReadonlySet<string> | null {
  const found: (Candidate | null)[] = []
  for (let j = pos - 1; j >= 0 && j >= pos - REFERENT_LOOKBACK && found.length < 2; j -= 1) {
    if (seq[j].deictic) continue
    const units = seq[j].units
    for (let k = units.length - 1; k >= 0 && found.length < 2; k -= 1) found.push(units[k])
  }
  if (found.length < 2) return null
  const [a, b] = found
  if (a === null || b === null || a.kind === b.kind) return null
  if (a.actor.size === 0 || !sameSet(a.actor, b.actor)) return null
  if (a.head.size === 0 || !sameSet(a.head, b.head)) return null
  if (a.scope.size > 0 && b.scope.size > 0 && !sameSet(a.scope, b.scope)) return null
  if (subset(a.deliverable, b.deliverable) || subset(b.deliverable, a.deliverable)) return null
  return new Set([...a.event, ...b.event, ...a.actor, ...a.deliverable, ...b.deliverable])
}

export function findStartEndDuties(passages: readonly LocalReadPassage[]): StartEndDutiesResult {
  let limited = false
  const unique: LocalReadPassage[] = []
  const seen = new Set<string>()
  for (const p of passages) if (!seen.has(p.key)) (seen.add(p.key), unique.push(p))

  const all: Candidate[] = []
  const pool: Candidate[] = []
  const exclByDoc = new Map<string, Set<string>[]>()
  const seqByDoc = new Map<string, SeqSentence[]>()
  const records: ExclRecord[] = []
  let count = 0
  outer: for (const p of unique) {
    const sentences = sentencesOf(p.text)
    const found: Candidate[] = []
    for (let i = 0; i < sentences.length; i += 1) {
      if (++count > MAX_SENTENCES) {
        limited = true
        break outer
      }
      const c = candidateOf(p, sentences, i) ?? scopedCandidate(p, sentences, i)
      if (c === null) continue
      if (all.length + found.length >= MAX_CANDIDATES) {
        limited = true
        break outer
      }
      found.push(c)
    }
    const plain = normalize(p.text.slice(0, 20000)).text
    const sentNorm = sentences.map((x) => normalize(x.text.slice(0, MAX_SENTENCE)).text)
    const seq = seqByDoc.get(p.docId) ?? []
    seqByDoc.set(p.docId, seq)
    const base = seq.length
    const flags = sentNorm.map((s) => {
      const deictic = DEICTIC_EXCL_RE.test(s) || DEICTIC_BOTH_BAN_RE.test(s)
      const esBan = ES_BOTH_RE.test(s) && ES_BAN_RE.test(s)
      return { deictic, esBan }
    })
    const candAt = new Map<number, Candidate>(found.map((c) => [c.index, c]))
    for (let i = 0; i < sentNorm.length; i += 1) {
      const units: (Candidate | null)[] = []
      const whole = candAt.get(i)
      if (whole !== undefined) units.push(whole)
      else if (!flags[i].deictic && !flags[i].esBan) {
        for (const part of sentences[i].text.slice(0, MAX_SENTENCE).split(';')) {
          const c = parseUnit(p, part)
          if (c !== null) units.push(c)
          else if (isObligationDoc(normalize(part).text)) units.push(null)
        }
      }
      seq.push({ norm: sentNorm[i], deictic: flags[i].deictic || flags[i].esBan, units })
    }
    for (let i = 0; i < sentNorm.length; i += 1) {
      if (!flags[i].deictic && !flags[i].esBan) continue
      const near = tokensOf(sentNorm.slice(Math.max(0, i - 1), i + 2).join(' '))
      records.push({
        docId: p.docId,
        ban: flags[i].deictic ? null : new Set(near.map(stem)),
        own: new Set(tokensOf(sentNorm[i]).map(stem)),
        other: otherReferent(seq, base + i),
      })
    }
    pool.push(...found)
    if (PASSAGE_EXCL_RE.test(plain)) {
      const list = exclByDoc.get(p.docId) ?? []
      list.push(contentStems(tokensOf(plain)))
      exclByDoc.set(p.docId, list)
      continue
    }
    all.push(...found)
  }

  // An explicit same-event reference without its own equipment ("for that same inspection")
  // inherits the equipment only when this source names exactly one scoped event with that head.
  const eventOf = (c: Candidate): ReadonlySet<string> => {
    if (!c.anaphoric || c.scope.size > 0) return c.event
    const seen = new Map<string, ReadonlySet<string>>()
    for (const x of pool) {
      if (x === c || x.passage.docId !== c.passage.docId || x.scope.size === 0) continue
      if (!sameSet(x.head, c.head)) continue
      seen.set([...x.event].sort().join(' '), x.event)
    }
    return seen.size === 1 ? [...seen.values()][0] : c.event
  }

  const groups = new Map<string, { starts: Candidate[]; ends: Candidate[] }>()
  for (const c of all) {
    const key = `${c.passage.docId}\u0000${[...eventOf(c)].sort().join(' ')}`
    const g = groups.get(key) ?? { starts: [], ends: [] }
    ;(c.kind === 'start' ? g.starts : g.ends).push(c)
    groups.set(key, g)
  }

  const checks: StartEndDutiesCheck[] = []
  for (const g of groups.values()) {
    if (g.starts.length !== 1 || g.ends.length !== 1) continue
    const [s] = g.starts
    const [e] = g.ends
    if (s.actor.size > 0 && e.actor.size > 0 && !sameSet(s.actor, e.actor)) continue
    if (subset(s.deliverable, e.deliverable) || subset(e.deliverable, s.deliverable)) continue
    // A deictic mutual exclusion about "the two documents" / "both" can govern this pair even
    // when neither deliverable is named again: no compatibility claim in that document.
    // The exclusion is set aside only when the immediately preceding obligations unambiguously
    // describe another pair and nothing in that context or in the sentence names this pair.
    const headNamed = [...s.head, ...e.head].filter((x) => !x.startsWith('#'))
    const bothNamed = [...s.deliverable, ...e.deliverable]
    const specific = bothNamed.filter((x) => !s.docStems.has(x) && !e.docStems.has(x))
    const pairEvent = [...eventOf(s), ...eventOf(e)].filter((x) => !x.startsWith('#'))
    const vetoed = records.some((r) => {
      if (r.docId !== s.passage.docId) return false
      if (r.ban !== null && !([...headNamed, ...specific].some((x) => r.ban?.has(x)))) return false
      if (r.other === null) return true
      const ctx = new Set([...r.own, ...r.other])
      const names =
        (pairEvent.length > 0 && pairEvent.every((x) => ctx.has(x))) ||
        subset(s.deliverable, ctx) ||
        subset(e.deliverable, ctx)
      return names
    })
    if (vetoed) continue
    const named = bothNamed
    if ((exclByDoc.get(s.passage.docId) ?? []).some((set) => named.some((x) => set.has(x)))) continue
    if (checks.length >= MAX_RESULTS) {
      limited = true
      break
    }
    checks.push({
      key: `${s.passage.key}:${s.sentences[s.index].start}|${e.passage.key}:${e.sentences[e.index].start}`,
      start: sideOf(s),
      end: sideOf(e),
    })
  }
  return { checks, limited }
}
