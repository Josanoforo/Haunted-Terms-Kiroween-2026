/**
 * local-amendments.ts — browser-local, conservative detection of an EXPRESS partial replacement:
 * a sentence in one supplied source that says a term is replaced / superseded / substituted /
 * amended, where the replaced term can be tied to a passage in a DIFFERENT supplied source.
 *
 * SCOPE: lexical only. It never decides which text prevails, whether anything is in force for a
 * user, whether a condition is met, or any legal right. It quotes exact source strings with their
 * offsets and lists wording found near them (qualifiers, an express "unaffected" statement, date
 * wording). A date found in a source is only wording of the source: it is never compared with a
 * clock and never turned into "in force" or "not in force".
 *
 * Linking rules (all must hold; otherwise it abstains):
 *   - The replacement sentence uses an explicit replacement verb in its head (the part before the
 *     first colon), with no nearby negation and no modal "may / reserves the right" wording, and is
 *     not a generic "entire agreement" or "as amended from time to time" sentence.
 *   - The target is in another source. Either (reference path) the sentence names a clause / annex
 *     reference and a passage of another source starts with that same reference AND the two texts
 *     share at least two distinctive words; or (wording path, only when no reference is named) a
 *     sentence of another source shares at least three distinctive words. Numbers never link terms.
 *   - Several plausible targets are shown together as unresolved, never ordered.
 *
 * Bounds: passages, replacement sentences, sentence length, shown targets and relations are capped;
 * `limited` is true whenever a cap cut anything.
 *
 * Pure and synchronous: no network, no storage, no provider, no clock.
 */

import { sentencesOf } from './local-read'
import type { LocalRead, LocalReadPassage, LocalReadSentence } from './local-read'

const MAX_PASSAGES = 800
const MAX_AMENDING = 30
const MAX_SENTENCE_CHARS = 1500
const MAX_TARGETS = 4
const MAX_RELATIONS = 20
const MAX_LIST = 4
const MIN_REF_SHARED = 2
const MIN_WORDING_SHARED = 3

/** An exact slice of a passage, with offsets inside the passage text (UTF-16). */
export interface AmendmentSide {
  readonly passage: LocalReadPassage
  readonly start: number
  readonly end: number
  readonly text: string
}

/** Exact wording of the whole source sentence that contains an effective-date cue (negation and qualifiers kept). */
export interface EffectiveWording {
  /** Offsets inside the amendment passage text. */
  readonly start: number
  readonly end: number
  readonly text: string
  /** A calendar-date expression was found in this wording (it is only text of the source). */
  readonly hasDate: boolean
}

export interface AmendmentRelation {
  readonly key: string
  readonly amendment: AmendmentSide
  /** Reference wording named in the replacement sentence (exact), e.g. a clause number; may be empty. */
  readonly references: readonly string[]
  /** Exact wording that names a part of the target (e.g. "second sentence"); may be empty. */
  readonly partWording: readonly string[]
  /** Exact limiting wording found in the replacement sentence (e.g. "only"); may be empty. */
  readonly limitWording: readonly string[]
  /** The sentence carries condition/exclusion wording or limiting wording: never read it as universal. */
  readonly narrow: boolean
  /** Other marked sentences of the same paragraph (condition, exclusion, deadline wording). */
  readonly qualifications: readonly LocalReadSentence[]
  /** Sentences of the same paragraph that say something stays unchanged / in effect (exact). */
  readonly preserved: readonly AmendmentSide[]
  readonly effective: readonly EffectiveWording[]
  readonly anchor: 'reference' | 'wording'
  /** One target = resolved by the method; several = unresolved competing candidates. */
  readonly targets: readonly AmendmentSide[]
  readonly targetsTruncated: boolean
  readonly sharedTerms: readonly string[]
  /** Replacement sentences of other relations that point at the same target passage. */
  readonly competing: readonly AmendmentSide[]
}

export interface LocalAmendments {
  readonly relations: readonly AmendmentRelation[]
  readonly limited: boolean
}

// ─── Lexical cues ─────────────────────────────────────────────────────────────

const WS = '(?<![\\p{L}\\p{N}])'
const WE = '(?![\\p{L}\\p{N}])'

const REPLACE_RE = new RegExp(
  `${WS}(?:replac(?:e|es|ed|ing)|supersed(?:e|es|ed|ing)|substitut(?:e|es|ed)|amend(?:s|ed)|(?:is|are|be)\\s+(?:hereby\\s+)?modified|in\\s+place\\s+of|reemplaz\\p{L}*|sustitu\\p{L}*|enmiend(?:a|an|e|en|ado|ada|ados|adas)|se\\s+modific(?:a|an)|queda(?:n)?\\s+modificad\\p{L}*)${WE}`,
  'iu',
)
const AS_AMENDED_RE = /as\s+(?:\p{L}+\s+){0,3}amended|from\s+time\s+to\s+time|seg[uú]n\s+(?:\p{L}+\s+){0,3}modificad|de\s+tiempo\s+en\s+tiempo/iu
const MODAL_RE = new RegExp(
  `${WS}(?:may|might|can|could|reserves?\\s+the\\s+right|podr[aá]n?|puede|pueden|se\\s+reserva)${WE}`,
  'iu',
)
const NEG_NEAR_RE =
  /(?:\b(?:not|never|nothing|no)\b|n't|\b(?:ni|nunca|nada|ning[uú]n[oa]?)\b|\bno\b)\s+(?:\p{L}+\s+){0,3}?(?:replac|supersed|amend|modif|alter|substitut|sustitu|reemplaz|enmend|enmiend)|without\s+(?:replac|amend)|nothing\s+in\s/iu
const GENERIC_RE =
  /entire\s+agreement|prior\s+agreements?|previous\s+(?:agreements?|versions?)|all\s+prior|acuerdos?\s+(?:previos?|anteriores?)|versiones?\s+anteriores?|acuerdo\s+completo/iu

const REF_RE = new RegExp(
  `${WS}(sections?|clauses?|articles?|paragraphs?|annex|annexes|schedules?|appendix|exhibits?|secci[oó]n|secciones|cl[aá]usulas?|art[ií]culos?|apartados?|numerales?|anexos?|ap[eé]ndices?)\\s+([\\p{L}\\p{N}.()\\-]+)`,
  'giu',
)
const ANNEX_WORDS = /^(?:annex|annexes|schedules?|appendix|exhibits?|anexos?|ap[eé]ndices?)$/iu

const PART_RE = new RegExp(
  [
    `${WS}(?:the\\s+)?(?:first|second|third|fourth|last|final)\\s+(?:sentence|paragraph|clause)${WE}`,
    `${WS}(?:la|el)\\s+(?:primera|segunda|tercera|[uú]ltima|primer|segundo|tercer)\\s+(?:oraci[oó]n|p[aá]rrafo|frase|cl[aá]usula)${WE}`,
    `${WS}(?:sub)?(?:sections?|paragraphs?|clauses?|secci[oó]n|inciso|p[aá]rrafo)\\s*\\([a-z0-9]{1,4}\\)`,
    `${WS}only\\s+(?:the\\s+)?(?:words?|phrase|text|language)${WE}`,
    `${WS}(?:solo|s[oó]lo|[uú]nicamente)\\s+(?:la|el|las|los)\\s+(?:frase|texto|palabras?|redacci[oó]n)${WE}`,
  ].join('|'),
  'giu',
)

const LIMIT_RE = new RegExp(
  `${WS}(?:only|solely|exclusively|limited\\s+to|applies\\s+to|applicable\\s+to|who|whose|solo|s[oó]lo|[uú]nicamente|exclusivamente|limitad[oa]s?\\s+a|aplica\\s+a|aplicable\\s+a|quienes|cuyos?|cuyas?)${WE}`,
  'giu',
)

const PRESERVE_RE = new RegExp(
  [
    `${WS}remains?\\s+(?:unchanged|in\\s+(?:full\\s+)?(?:force|effect))`,
    `${WS}(?:unaffected|not\\s+affected|unchanged)${WE}`,
    `${WS}continues?\\s+to\\s+(?:apply|govern)`,
    `${WS}all\\s+other\\s+(?:terms|provisions|sections|clauses)`,
    `${WS}(?:the\\s+)?(?:rest|remainder)\\s+of\\s+(?:the|this)`,
    `${WS}permanec\\p{L}*\\s+(?:sin\\s+cambios|vigentes|en\\s+vigor)`,
    `${WS}sin\\s+cambios`,
    `${WS}no\\s+se\\s+(?:modifica|afecta)\\p{L}*`,
    `${WS}(?:las|los)\\s+dem[aá]s\\s+(?:t[eé]rminos|disposiciones|cl[aá]usulas|secciones)`,
    `${WS}el\\s+resto\\s+d(?:el|e\\s+la|e\\s+los)`,
  ].join('|'),
  'iu',
)

const EN_MONTHS =
  'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec'
const ES_MONTHS = 'enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre'
const DATE_RE = new RegExp(
  [
    `(?<!\\d)\\d{4}-\\d{2}-\\d{2}(?!\\d)`,
    `(?<![\\d/])\\d{1,2}/\\d{1,2}/\\d{4}(?![\\d/])`,
    `${WS}(?:${EN_MONTHS})\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?${WE}`,
    `${WS}\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?(?:${EN_MONTHS})\\.?(?:,?\\s+\\d{4})?${WE}`,
    `${WS}\\d{1,2}\\s+de\\s+(?:${ES_MONTHS})(?:\\s+de(?:l)?\\s+\\d{4})?${WE}`,
  ].join('|'),
  'giu',
)
const CUE_RE = new RegExp(
  [
    `${WS}effective(?:\\s+(?:as\\s+of|from|on|date))?${WE}`,
    `${WS}with\\s+effect\\s+(?:from|as\\s+of)${WE}`,
    `${WS}takes?\\s+effect${WE}`,
    `${WS}(?:enters?|comes?)\\s+into\\s+(?:force|effect)${WE}`,
    `${WS}as\\s+of${WE}`,
    `${WS}a\\s+partir\\s+d(?:el|e)${WE}`,
    `${WS}con\\s+efectos?\\s+(?:a\\s+partir|desde)${WE}`,
    `${WS}entra(?:r[aá])?\\s+en\\s+vigor${WE}`,
    `${WS}surte(?:n)?\\s+efectos?${WE}`,
    `${WS}vigente\\s+desde${WE}`,
  ].join('|'),
  'giu',
)

const STOP = new Set(
  (
    'this that these those with from have has been were will shall would should could their there which what when where whom whose into upon than then them they such each other any all and for the are but not you your yours our ours its also only ' +
    'esta este estos estas para como pero sobre entre desde hasta cada otro otra otros otras todo toda todos todas cual cuales donde cuando sera seran debe deben tiene tienen puede pueden esto eso aquel aquella ' +
    'agreement agreements contract contracts party parties section sections clause clauses article articles annex annexes schedule schedules appendix exhibit terms term service services amendment amendments addendum replace replaces replaced replacing supersede supersedes superseded substitute substituted amend amends amended following hereby herein thereof hereof ' +
    'contrato contratos parte partes seccion secciones clausula clausulas articulo articulos anexo anexos apendice terminos termino servicio servicios enmienda enmiendas adenda reemplaza reemplazan reemplazar reemplazada reemplazado sustituye sustituyen sustituir sustituida sustituido modifica modifican modificada modificado siguiente presente'
  ).split(/\s+/),
)

// ─── Words ────────────────────────────────────────────────────────────────────

function fold(token: string): string {
  const f = token.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  return f.length > 4 && f.endsWith('s') ? f.slice(0, -1) : f
}

/** Distinctive words (letters only, length >= 4, not stop/generic): folded form → first source form. */
function distinctive(text: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of text.matchAll(/\p{L}{4,}/gu)) {
    const f = fold(m[0])
    if (STOP.has(f) || STOP.has(m[0].toLowerCase().normalize('NFD').replace(/\p{M}/gu, ''))) continue
    if (!out.has(f)) out.set(f, m[0])
  }
  return out
}

function shared(a: ReadonlyMap<string, string>, b: ReadonlyMap<string, string>): string[] {
  const out: string[] = []
  for (const [k, v] of a) if (b.has(k)) out.push(v)
  return out
}

// ─── References ───────────────────────────────────────────────────────────────

interface Ref {
  readonly literal: string
  readonly annex: boolean
  readonly id: string
}

function cleanId(raw: string): string {
  return raw.replace(/[.,;:)\-]+$/u, '').replace(/^\(+/u, '')
}

function validId(id: string): boolean {
  return /^\d+(?:\.\d+)*(?:\([a-z0-9]{1,3}\))?$/iu.test(id) || /^[A-Z]$/u.test(id) || /^[IVXL]{1,5}$/u.test(id)
}

function extractRefs(head: string): Ref[] {
  const out: Ref[] = []
  for (const m of head.matchAll(REF_RE)) {
    const kind = m[1] ?? ''
    const raw = m[2] ?? ''
    const id = cleanId(raw)
    if (!validId(id)) continue
    const literal = `${kind} ${raw.replace(/[.,;:]+$/u, '')}`
    if (!out.some((r) => r.literal === literal)) out.push({ literal, annex: ANNEX_WORDS.test(kind), id: id.toLowerCase() })
    if (out.length >= 3) break
  }
  return out
}

const CLAUSE_LEAD = /^(?:sections?|clauses?|articles?|paragraphs?|secci[oó]n|cl[aá]usula|art[ií]culo|apartado|numeral)\s+/iu
const ANNEX_LEAD = /^(?:annex|schedule|appendix|exhibit|anexo|ap[eé]ndice)\s+/iu

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** True when the passage text starts with the reference (optionally its kind word) as a heading. */
function startsWithRef(text: string, ref: Ref): boolean {
  let body = text.replace(/^\s+/u, '')
  const hasAnnexLead = ANNEX_LEAD.test(body)
  const hasClauseLead = CLAUSE_LEAD.test(body)
  if (ref.annex && hasClauseLead) return false
  if (!ref.annex && hasAnnexLead) return false
  body = body.replace(ANNEX_LEAD, '').replace(CLAUSE_LEAD, '')
  const re = new RegExp(`^${escapeRe(ref.id)}(?![\\p{L}\\p{N}]|\\.\\d)`, 'iu')
  return re.test(body)
}

// ─── Passage helpers ──────────────────────────────────────────────────────────

interface Sent {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly words: Map<string, string>
}

function sideOf(passage: LocalReadPassage, start: number, end: number): AmendmentSide {
  return { passage, start, end, text: passage.text.slice(start, end) }
}

function headOf(text: string): string {
  const i = text.indexOf(':')
  return i === -1 ? text : text.slice(0, i)
}

function isReplacement(sentence: string): boolean {
  const head = headOf(sentence)
  if (!REPLACE_RE.test(head)) return false
  if (AS_AMENDED_RE.test(head) || MODAL_RE.test(head) || NEG_NEAR_RE.test(head) || GENERIC_RE.test(head)) return false
  return true
}

function uniqueLiterals(re: RegExp, text: string, max: number): string[] {
  const out: string[] = []
  for (const m of text.matchAll(re)) {
    if (!out.includes(m[0])) out.push(m[0])
    if (out.length >= max) break
  }
  return out
}

function findEffective(text: string): EffectiveWording[] {
  const out: EffectiveWording[] = []
  let lastEnd = -1
  for (const m of text.matchAll(CUE_RE)) {
    const cs = m.index ?? 0
    const ce = cs + m[0].length
    if (cs < lastEnd) continue
    const ws = Math.max(0, cs - 60)
    const win = text.slice(ws, Math.min(text.length, ce + 90))
    let after: { s: number; e: number } | null = null
    let before: { s: number; e: number } | null = null
    for (const d of win.matchAll(DATE_RE)) {
      const s = ws + (d.index ?? 0)
      const e = s + d[0].length
      if (s >= ce) {
        after = { s, e }
        break
      }
      if (e <= cs) before = { s, e }
    }
    const date = after ?? before
    let start: number
    let end: number
    if (date !== null) {
      start = Math.min(cs, date.s)
      end = Math.max(ce, date.e)
    } else {
      start = cs
      let stop = Math.min(text.length, ce + 60)
      const tail = text.slice(ce, stop)
      const cut = tail.search(/[.;]/u)
      if (cut !== -1) stop = ce + cut
      end = Math.max(ce, stop)
    }
    const raw = text.slice(start, end)
    const trimmed = raw.replace(/\s+$/u, '')
    out.push({ start, end: start + trimmed.length, text: trimmed, hasDate: date !== null })
    lastEnd = end
    if (out.length >= 3) break
  }
  // Show the WHOLE sentence that carries the cue (callers pass one sentence), never a fragment that
  // could drop a negation or qualifier such as "No ... is stated". Offsets stay exact: the text is
  // the trimmed slice [start, end) of the input. A missing date stays unknown; nothing is inferred.
  if (out.length === 0) return out
  const lead = text.length - text.trimStart().length
  const whole = text.trim()
  if (whole.length === 0) return []
  return [{ start: lead, end: lead + whole.length, text: whole, hasDate: out.some((e) => e.hasDate) }]
}

// ─── Build ────────────────────────────────────────────────────────────────────

/** Find express partial replacements across different supplied sources. Pure and bounded. */
export function findLocalAmendments(read: LocalRead): LocalAmendments {
  let limited = false
  const passages = read.passages.slice(0, MAX_PASSAGES)
  if (read.passages.length > MAX_PASSAGES) limited = true
  if (new Set(passages.map((p) => p.docId)).size < 2) return { relations: [], limited }

  const sentCache = new Map<string, Sent[]>()
  const sentsOf = (p: LocalReadPassage): Sent[] => {
    const hit = sentCache.get(p.key)
    if (hit) return hit
    const list: Sent[] = []
    for (const s of sentencesOf(p.text)) {
      if (s.text.length > MAX_SENTENCE_CHARS) {
        limited = true
        continue
      }
      list.push({ start: s.start, end: s.end, text: s.text, words: distinctive(s.text) })
    }
    sentCache.set(p.key, list)
    return list
  }
  const wordCache = new Map<string, Map<string, string>>()
  const wordsOfPassage = (p: LocalReadPassage): Map<string, string> => {
    const hit = wordCache.get(p.key)
    if (hit) return hit
    const w = distinctive(p.text.length > 6000 ? p.text.slice(0, 6000) : p.text)
    if (p.text.length > 6000) limited = true
    wordCache.set(p.key, w)
    return w
  }

  interface Candidate {
    readonly index: number
    readonly passage: LocalReadPassage
    readonly sent: Sent
  }
  const candidates: Candidate[] = []
  outer: for (let i = 0; i < passages.length; i += 1) {
    const p = passages[i]
    if (!p) continue
    for (const s of sentsOf(p)) {
      if (!isReplacement(s.text)) continue
      if (candidates.length >= MAX_AMENDING) {
        limited = true
        break outer
      }
      candidates.push({ index: i, passage: p, sent: s })
    }
  }

  const relations: AmendmentRelation[] = []
  for (const c of candidates) {
    const { passage: p, sent: s } = c
    const head = headOf(s.text)
    const refs = extractRefs(head)
    let targets: AmendmentSide[] = []
    let sharedTerms: string[] = []
    let anchor: 'reference' | 'wording' = 'wording'
    let truncated = false

    if (refs.length > 0) {
      anchor = 'reference'
      const mine = new Map(wordsOfPassage(p))
      const next = passages[c.index + 1]
      if (next && next.docId === p.docId) for (const [k, v] of wordsOfPassage(next)) if (!mine.has(k)) mine.set(k, v)
      const found: AmendmentSide[] = []
      const terms = new Set<string>()
      for (const q of passages) {
        if (q.docId === p.docId) continue
        if (!refs.some((r) => startsWithRef(q.text, r))) continue
        const common = shared(mine, wordsOfPassage(q))
        if (common.length < MIN_REF_SHARED) continue
        found.push(sideOf(q, 0, q.text.length))
        for (const w of common) terms.add(w)
      }
      if (found.length > MAX_TARGETS) truncated = true
      targets = found.slice(0, MAX_TARGETS)
      sharedTerms = [...terms].slice(0, 8)
    } else {
      const best: { side: AmendmentSide; score: number; common: string[] }[] = []
      for (const q of passages) {
        if (q.docId === p.docId) continue
        let top: { sent: Sent; common: string[] } | null = null
        for (const t of sentsOf(q)) {
          const common = shared(s.words, t.words)
          if (common.length >= MIN_WORDING_SHARED && (top === null || common.length > top.common.length)) top = { sent: t, common }
        }
        if (top) best.push({ side: sideOf(q, top.sent.start, top.sent.end), score: top.common.length, common: top.common })
      }
      best.sort((a, b) => b.score - a.score)
      const first = best[0]
      if (first) {
        const close = best.filter((b) => b.score >= first.score - 1)
        if (close.length > MAX_TARGETS) truncated = true
        const kept = close.slice(0, MAX_TARGETS)
        targets = kept.map((k) => k.side)
        sharedTerms = [...new Set(kept.flatMap((k) => k.common))].slice(0, 8)
      }
    }
    if (targets.length === 0) continue

    const limitWording = uniqueLiterals(LIMIT_RE, s.text, MAX_LIST)
    const partWording = uniqueLiterals(PART_RE, s.text, MAX_LIST)
    const ownMarks = p.marked.find((m) => m.start === s.start && m.end === s.end)?.marks ?? []
    const narrow =
      ownMarks.includes('condition') || ownMarks.includes('exclusion') || limitWording.length > 0 || partWording.length > 0
    const qualifications = p.marked.filter((m) => !(m.start === s.start && m.end === s.end)).slice(0, 6)

    const preserved: AmendmentSide[] = []
    for (const t of sentsOf(p)) {
      if (PRESERVE_RE.test(t.text)) preserved.push(sideOf(p, t.start, t.end))
      if (preserved.length >= 3) break
    }

    const effective: EffectiveWording[] = []
    const own = findEffective(s.text)
    for (const e of own) effective.push({ ...e, start: s.start + e.start, end: s.start + e.end })
    for (const t of sentsOf(p)) {
      if (t.start === s.start) continue
      for (const e of findEffective(t.text)) effective.push({ ...e, start: t.start + e.start, end: t.start + e.end })
      if (effective.length >= MAX_LIST) break
    }

    relations.push({
      key: `${p.key}@${s.start}`,
      amendment: sideOf(p, s.start, s.end),
      references: refs.map((r) => r.literal),
      partWording,
      limitWording,
      narrow,
      qualifications,
      preserved,
      effective: effective.slice(0, MAX_LIST),
      anchor,
      targets,
      targetsTruncated: truncated,
      sharedTerms,
      competing: [],
    })
    if (relations.length >= MAX_RELATIONS) {
      limited = true
      break
    }
  }

  // Replacement sentences that point at the same target passage: shown side by side, never ordered.
  const withCompeting = relations.map((r) => {
    const keys = new Set(r.targets.map((t) => t.passage.key))
    const others = relations
      .filter((o) => o.key !== r.key && o.targets.some((t) => keys.has(t.passage.key)))
      .map((o) => o.amendment)
    return others.length > 0 ? { ...r, competing: others.slice(0, MAX_LIST) } : r
  })

  return { relations: withCompeting, limited }
}
