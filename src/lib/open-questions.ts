/**
 * open-questions.ts — "The room that stays dark": open questions about the sources of ONE LocalRead.
 *
 * Two kinds of question, both tied to a real passage and exact offsets in the canonical source text:
 *
 *   (1) local check "fee-amount": a sentence says a fee/charge/penalty is charged, and neither that
 *       sentence, nor its paragraph, nor any other sentence of any included source gives an explicit
 *       amount, rate, schedule or formula for it. Only then does the room say "We didn't find an
 *       explicit answer in these sources." The check reads English wording only, looks only at the
 *       included sources, and never claims that nothing exists anywhere else.
 *   (2) reader question: written by the reader and tied to the passage they chose. It is NEVER
 *       searched or answered here: its state is "unchecked".
 *
 * Suppression is deliberately wide: an explicit amount, a rate/formula/schedule/"set by" wording, a
 * fee-schedule style document title or mention, or another sentence naming the same fee together with
 * an amount or formula all remove the question. An amount stated next door, anywhere in the same paragraph,
 * or by any included sentence that uses the fee's own qualifying word also removes it. If a source could
 * not be read, or a long sentence that may hold a fee, amount or schedule was not analysed, no automatic
 * absence claim is made at all and the scan says so (`limited`, `suppressed`). Pure and synchronous: no
 * network, storage or provider; every index is built once, so cost grows linearly with the sentences.
 */

import { sentencesOf, type LocalRead, type LocalReadPassage } from './local-read'

export type OpenQuestionKind = 'fee-amount' | 'reader'
/** 'none-found': the check ran over the included sources and found no explicit answer. 'unchecked': nothing was searched. */
export type OpenQuestionState = 'none-found' | 'unchecked'

export interface QuestionLiteral {
  readonly role: 'trigger' | 'asked' | 'related'
  readonly passage: LocalReadPassage
  /** Offsets in the canonical source text (UTF-16, end exclusive). */
  readonly start: number
  readonly end: number
  /** Exact slice of the source at those offsets. */
  readonly text: string
}

export interface OpenQuestion {
  readonly key: string
  readonly kind: OpenQuestionKind
  readonly state: OpenQuestionState
  /** Interface wording of the question; quotes the source wording of the fee exactly. */
  readonly question: string
  /** The fee wording as written (exact), '' for a reader question. */
  readonly term: string
  readonly literals: readonly QuestionLiteral[]
}

export interface ExaminedSource {
  readonly id: string
  readonly title: string
  readonly version: string
  readonly versionIsFingerprint: boolean
  readonly paragraphs: number
}

export interface OpenQuestionScan {
  readonly questions: readonly OpenQuestion[]
  /** Sources the check actually read (they have readable paragraphs). */
  readonly examined: readonly ExaminedSource[]
  /** Sources with no readable text: failed extraction. They were not examined. */
  readonly unreadable: readonly { readonly id: string; readonly title: string }[]
  /** Some questions may be missing: a cap was hit, a source was unreadable, or a long sentence that may matter was not analysed. */
  readonly limited: boolean
  /** Long sentences (over MAX_SENTENCE) that were not analysed. */
  readonly skippedSentences: number
  /** Why automatic questions were withheld: coverage was incomplete, or an included schedule may answer. null when the check ran in full. */
  readonly suppressed: 'coverage' | 'schedule' | null
}

const MAX_QUESTIONS = 12
const MAX_SENTENCE = 1500
const MAX_RELATED = 3
export const MAX_READER_QUESTION = 400

const L = '(?<![\\p{L}\\p{N}])'
const E = '(?![\\p{L}\\p{N}])'

/** Fee noun with up to two preceding words ("late fee", "early termination fee"). */
const FEE_RE = new RegExp(`${L}((?:[\\p{L}][\\p{L}-]*\\s+){0,2})(fees?|surcharges?|penalt(?:y|ies)|charges?)${E}`, 'giu')
const WEAK_BEFORE = new Set(['a', 'an', 'the', 'any', 'such', 'this', 'that', 'these', 'those', 'of', 'no', 'and', 'or', 'to', 'for', 'in', 'on', 'by', 'with', 'as', 'be', 'is', 'are', 'will', 'shall', 'may', 'must', 'can', 'could', 'would', 'if', 'when', 'each', 'every', 'additional', 'applicable', 'other', 'further', 'extra', 'same', 'said', 'same', 'your', 'our', 'their', 'its', 'his', 'her', 'also', 'then', 'only', 'not', 'plus', 'pay', 'owe', 'incur', 'charge', 'charged', 'assess', 'impose', 'imposed', 'subject', 'liable', 'responsible'])

const IMPOSE_RE = new RegExp(
  [
    `${L}(?:will|shall|may|must|can|could|would)\\s+(?:also\\s+|then\\s+|additionally\\s+)?(?:be\\s+)?(?:charged|assessed|imposed|levied|applied|added|incurred|billed|invoiced|due|payable)${E}`,
    `${L}(?:is|are)\\s+(?:charged|assessed|imposed|due|payable|applicable|applied|added)${E}`,
    `${L}(?:we|you|landlord|lessor|provider|company|owner|seller|vendor|renter|tenant|customer|client|user)\\s+(?:may\\s+|will\\s+|shall\\s+)?(?:charges?|assess(?:es)?|imposes?|levy|levies|bills?|collects?)${E}`,
    `${L}(?:pay|owe|incur|subject\\s+to|liable\\s+for|responsible\\s+for)\\s+(?:an?|the|any)${E}`,
    `${L}(?:charges|assesses|imposes|levies)\\s+(?:an?|the|any)${E}`,
    `${L}(?:fees?|charges?|surcharges?|penalt(?:y|ies))\\s+(?:applies|apply|will\\s+apply|shall\\s+apply|may\\s+apply|is\\s+applicable|are\\s+applicable)${E}`,
  ].join('|'),
  'iu',
)

/** Wording that means no fee is imposed, or that the sentence is about something else. */
const NEGATED_RE = new RegExp(
  `${L}(?:no|without|free\\s+of|waive[sd]?|waiver|waiving|not\\s+(?:be\\s+)?(?:charge[sd]?|assess(?:ed)?|impose[sd]?)|exempt\\w*|refund\\w*|reimburs\\w*|complimentary|at\\s+no\\s+(?:charge|cost|fee)|non-?refundable)${E}`,
  'iu',
)

const NUMBER_WORDS =
  'zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|half'
const MONEY_UNITS = 'dollars?|euros?|pounds?|pesos?|cents?|francs?|yen|rupees?|bucks?|percent|per\\s?cent|usd|eur|gbp|mxn|chf|cad|aud|nzd|jpy|cny|inr'
const AMOUNT_RE = new RegExp(
  [
    '[$\\u20ac\\u00a3\\u00a5\\u20b9\\u20a9\\u20bd\\u20aa\\u20ba\\u0e3f\\u00a2]\\s?\\d',
    `\\d[\\d.,]*\\s?(?:%|${MONEY_UNITS})${E}`,
    `${L}(?:${NUMBER_WORDS})\\s+(?:${MONEY_UNITS})${E}`,
    `${L}(?:percent|percentage|per\\s?cent)${E}`,
  ].join('|'),
  'iu',
)
/** ISO-style currency code next to a number ("CHF 18", "18 CAD"). Case-sensitive on purpose: three capitals. */
const ISO_AMOUNT_RE = /(?<![\p{L}\p{N}])[A-Z]{3}\s?\d|\d[\d.,]*\s?[A-Z]{3}(?![\p{L}\p{N}])/u
/** A sentence that labels an amount and carries a number: "The amount is 18", "Price: thirteen". */
const AMOUNT_LABEL_RE = new RegExp(`${L}(?:amount|sum|price|cost|total)${E}[^.]{0,40}?(?:\\d|${L}(?:${NUMBER_WORDS})${E})`, 'iu')
/** True when the sentence may state an amount. Deliberately wide: it only ever removes a question. */
const statesAmount = (text: string): boolean => AMOUNT_RE.test(text) || ISO_AMOUNT_RE.test(text) || AMOUNT_LABEL_RE.test(text)

/** Wording that says HOW the amount is fixed (rate, schedule, formula, who sets it): suppresses the question. */
const DETERMINED_RE = new RegExp(
  `${L}(?:per|rates?|schedules?|equal(?:s|ing)?\\s+to|equivalent|calculated|computed|determined|formula|as\\s+(?:set|listed|published|stated|described|specified|provided|shown|posted|noted|detailed)|set\\s+(?:out|forth|by|at)|fixed|flat|maximum|minimum|up\\s+to|not\\s+(?:to\\s+)?exceed\\w*|then[- ]current|current\\s+(?:rates?|prices?)|price\\s+list|rate\\s+card|pricing|tariffs?|interest|times|multiple|proportion\\w*|prorat\\w*|actual(?:ly)?|at\\s+cost|reasonable|exhibit|appendix|annex|addendum|in\\s+accordance\\s+with|pursuant\\s+to|see|listed|published|posted|discretion)${E}`,
  'iu',
)

/** A mention of a fee schedule anywhere in an included source: a source may answer, so no question is raised. */
const SCHEDULE_MENTION_RE = /(?<![\p{L}\p{N}])(?:fee\s+schedules?|schedules?\s+of\s+(?:fees|charges)|rate\s+cards?|price\s+lists?|pricing\s+(?:schedule|sheet|page|table)|tariff\s+(?:schedule|sheet))(?![\p{L}\p{N}])/iu
const SCHEDULE_TITLE_RE = /(?<![\p{L}\p{N}])(?:fees?|schedules?|pric(?:e|es|ing)|rates?|tariffs?|exhibit|appendix|annex|addendum|amendment)(?![\p{L}\p{N}])/iu

interface Mention {
  readonly start: number
  readonly end: number
  readonly text: string
  readonly head: string
  readonly modifiers: readonly string[]
}

const stem = (w: string): string => w.toLowerCase().replace(/(?:ies|es|s)$/u, '').slice(0, 6)

const DETERMINERS = new Set(['a', 'an', 'the', 'any', 'such', 'each', 'every', 'this', 'that', 'these', 'those'])
/** Text right after "charge(s)" that shows it takes an object, i.e. is a verb. */
const VERB_OBJECT_RE = /^\s+(?:(?:an?|the|any|each|every|you|us|them|it|customers?|clients?|users?)(?![\p{L}\p{N}])|\$|\d)/iu

/** Fee mentions in one sentence, with their exact offsets inside the sentence. */
function feeMentions(sentence: string): Mention[] {
  const out: Mention[] = []
  for (const m of sentence.matchAll(FEE_RE)) {
    const index = m.index ?? 0
    const prefix = m[1] ?? ''
    const head = m[2]
    const words = Array.from(prefix.matchAll(/\S+/gu)).map((w) => ({ text: w[0], at: w.index ?? 0 }))
    // Keep the contiguous strong words right before the noun.
    let first = words.length
    while (first > 0 && !WEAK_BEFORE.has(words[first - 1].text.toLowerCase())) first--
    const mods = words.slice(first)
    // "charge(s)" alone is mostly a verb: it needs a determiner or a strong modifier to count as the fee noun.
    if (/^charges?$/iu.test(head) && mods.length === 0) {
      const prev = words.length > 0 ? words[words.length - 1].text.toLowerCase() : ''
      if (!['a', 'an', 'the', 'any', 'such', 'each', 'additional'].includes(prev)) continue
    }
    const start = mods.length > 0 ? index + mods[0].at : index + prefix.length
    const end = index + m[0].length
    // "provider charges a restoration fee": "charges" followed by an object is the verb, so the fee noun is the later "restoration fee".
    if (/^charges?$/iu.test(head) && VERB_OBJECT_RE.test(sentence.slice(end))) {
      const plural = /s$/iu.test(head)
      const afterDeterminer = first > 0 && DETERMINERS.has(words[first - 1].text.toLowerCase())
      if (plural || !afterDeterminer) continue
    }
    out.push({ start, end, text: sentence.slice(start, end), head: head.toLowerCase(), modifiers: mods.map((w) => stem(w.text)) })
  }
  return out
}
const sameTerm = (a: Mention, b: Mention): boolean => {
  if (a.modifiers.length === 0 || b.modifiers.length === 0) return true
  return a.modifiers.some((x) => b.modifiers.includes(x))
}

interface FlatSentence {
  readonly passage: LocalReadPassage
  readonly start: number
  readonly end: number
  readonly text: string
  readonly mentions: readonly Mention[]
  /** Longer than MAX_SENTENCE: not analysed. It is kept so coverage is reported and neighbours can be treated as unknown. */
  readonly skipped: boolean
  /** The sentence may state an amount (wide check). */
  readonly states: boolean
  readonly determines: boolean
}

function flatten(read: LocalRead): FlatSentence[] {
  const out: FlatSentence[] = []
  for (const passage of read.passages) {
    for (const s of sentencesOf(passage.text)) {
      const skipped = s.text.length > MAX_SENTENCE
      out.push({
        passage,
        start: s.start,
        end: s.end,
        text: s.text,
        mentions: skipped ? [] : feeMentions(s.text),
        skipped,
        states: statesAmount(s.text),
        determines: !skipped && DETERMINED_RE.test(s.text),
      })
    }
  }
  return out
}

/** Constant-time "does any indexed mention name the same fee as this one" (same rule as sameTerm). */
class MentionIndex {
  private any = false
  private bare = false
  private readonly stems = new Set<string>()
  add(mentions: readonly Mention[]): void {
    for (const m of mentions) {
      this.any = true
      if (m.modifiers.length === 0) this.bare = true
      else for (const x of m.modifiers) this.stems.add(x)
    }
  }
  has(m: Mention): boolean {
    if (m.modifiers.length === 0) return this.any
    return this.bare || m.modifiers.some((x) => this.stems.has(x))
  }
}

const wordStems = (text: string): string[] => Array.from(text.matchAll(/[\p{L}][\p{L}-]*/gu), (w) => stem(w[0]))

/** A long sentence that could itself carry a fee, an amount or a schedule: its absence from the check matters. */
const FEE_TEST_RE = new RegExp(FEE_RE.source, 'iu')
const relevantWhenSkipped = (text: string): boolean => FEE_TEST_RE.test(text) || statesAmount(text) || SCHEDULE_MENTION_RE.test(text)

const abs = (s: FlatSentence, role: QuestionLiteral['role']): QuestionLiteral => ({
  role,
  passage: s.passage,
  start: s.passage.start + s.start,
  end: s.passage.start + s.end,
  text: s.text,
})

export function feeQuestionText(term: string): string {
  return `The sources say “${term}” is charged. What is the amount, rate or formula for it?`
}

/**
 * Scans the included sources for fees that are charged with no explicit amount, rate, schedule or formula
 * in any included source.
 */
export function findOpenQuestions(read: LocalRead): OpenQuestionScan {
  const examined: ExaminedSource[] = read.documents
    .filter((d) => !d.empty)
    .map((d) => ({ id: d.id, title: d.title, version: d.version, versionIsFingerprint: d.versionIsFingerprint, paragraphs: d.paragraphs }))
  const unreadable = read.documents.filter((d) => d.empty).map((d) => ({ id: d.id, title: d.title }))
  const sentences = flatten(read)
  const questions: OpenQuestion[] = []
  const skippedSentences = sentences.filter((s) => s.skipped)
  const skippedRelevant = skippedSentences.some((s) => relevantWhenSkipped(s.text))
  // Coverage is incomplete when a source could not be read, or a long sentence that may hold a fee, an
  // amount or a schedule was not analysed. Then an automatic "no explicit answer" would overclaim.
  const incomplete = unreadable.length > 0 || skippedRelevant
  const result = (suppressed: OpenQuestionScan['suppressed'], limited: boolean): OpenQuestionScan => ({
    questions: suppressed === null ? questions : [],
    examined,
    unreadable,
    limited: limited || incomplete,
    skippedSentences: skippedSentences.length,
    suppressed,
  })
  if (incomplete) return result('coverage', true)

  // A schedule-style document title, or a schedule mentioned anywhere: another source may answer.
  const scheduleHere = sentences.some((s) => SCHEDULE_MENTION_RE.test(s.text))
  const scheduleTitle = read.documents.length > 1 && read.documents.some((d) => SCHEDULE_TITLE_RE.test(d.title))
  if (scheduleHere || scheduleTitle) return result('schedule', false)

  // Linear indexes, built once. Answers may sit in any included source.
  const answerIndex = new MentionIndex() // sentences naming a fee together with an amount or a way to fix it
  const statedStems = new Set<string>() // word stems of every sentence that may state an amount
  const paragraphIndex = new Map<LocalReadPassage, { open: boolean; index: MentionIndex }>() // stated amounts per paragraph
  const imposed: FlatSentence[] = [] // sentences that impose a fee: candidates for "related"
  sentences.forEach((s) => {
    const answers = s.states || s.determines
    if (s.mentions.length > 0 && answers) answerIndex.add(s.mentions)
    if (s.states) {
      for (const w of wordStems(s.text)) statedStems.add(w)
      let p = paragraphIndex.get(s.passage)
      if (p === undefined) paragraphIndex.set(s.passage, (p = { open: false, index: new MentionIndex() }))
      if (s.mentions.length === 0) p.open = true
      else p.index.add(s.mentions)
    }
    if (s.mentions.length > 0 && IMPOSE_RE.test(s.text) && !NEGATED_RE.test(s.text)) imposed.push(s)
  })

  /** An adjacent sentence of the same source that may answer: an amount or a way to fix it, not about another fee. */
  const neighbourMayAnswer = (n: FlatSentence | undefined, s: FlatSentence, mention: Mention): boolean => {
    if (n === undefined || n.passage.docId !== s.passage.docId) return false
    if (n.skipped) return true
    if (!n.states && !n.determines) return false
    return n.mentions.length === 0 || n.mentions.some((m) => sameTerm(m, mention))
  }

  const seen = new Set<string>()
  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i]
    if (s.mentions.length === 0) continue
    if (!IMPOSE_RE.test(s.text) || NEGATED_RE.test(s.text)) continue
    if (s.states || s.determines) continue
    const mention = s.mentions[0]
    // Another sentence naming the same fee with an amount or a way to fix it (same or other source).
    if (answerIndex.has(mention)) continue
    // The same paragraph states an amount without naming another fee, or names this fee with one.
    const para = paragraphIndex.get(s.passage)
    if (para !== undefined && (para.open || para.index.has(mention))) continue
    // The answer next door: "A restoration fee is charged. It is thirteen dollars."
    if (neighbourMayAnswer(sentences[i - 1], s, mention) || neighbourMayAnswer(sentences[i + 1], s, mention)) continue
    // Any included sentence that states an amount and uses this fee's own qualifying word ("restoration").
    if (mention.modifiers.some((x) => statedStems.has(x))) continue
    const key = `fee:${s.passage.docId}:${s.passage.start + s.start}`
    if (seen.has(key)) continue
    seen.add(key)
    if (questions.length >= MAX_QUESTIONS) return result(null, true)
    const related: QuestionLiteral[] = []
    for (const o of imposed) {
      if (related.length >= MAX_RELATED) break
      if (o !== s && o.mentions.some((m) => sameTerm(m, mention))) related.push(abs(o, 'related'))
    }
    questions.push({
      key,
      kind: 'fee-amount',
      state: 'none-found',
      question: feeQuestionText(mention.text),
      term: mention.text,
      literals: [abs(s, 'trigger'), ...related],
    })
  }
  return result(null, false)
}

/** The reader's own question about a passage. It is recorded as asked, never searched. */
export function readerQuestion(read: LocalRead, passageKey: string, raw: string, serial: number): OpenQuestion | null {
  const question = raw.replace(/\s+/gu, ' ').trim()
  if (question === '' || question.length > MAX_READER_QUESTION) return null
  const passage = read.passages.find((p) => p.key === passageKey)
  if (passage === undefined) return null
  return {
    key: `reader:${serial}:${passage.key}`,
    kind: 'reader',
    state: 'unchecked',
    question,
    term: '',
    literals: [{ role: 'asked', passage, start: passage.start, end: passage.end, text: passage.text }],
  }
}

/** Plain text for the copy action: the question, the sources it was asked about and the exact quoted passages. */
export function copyText(q: OpenQuestion, scan: Pick<OpenQuestionScan, 'examined'>): string {
  const status =
    q.state === 'none-found'
      ? 'Status: We didn’t find an explicit answer in these sources. This is a local check of the included sources, not a statement that no answer exists elsewhere.'
      : 'Status: Not checked. This question was written by the reader; nothing was searched or answered.'
  const lines = [`Question: ${q.question}`, status]
  const names = scan.examined.map((s) => s.title)
  if (names.length > 0) lines.push(`Sources examined: ${names.join('; ')}`)
  for (const l of q.literals) {
    const p = l.passage
    lines.push('', `${l.role === 'trigger' ? 'Triggering passage' : l.role === 'asked' ? 'Passage asked about' : 'Related passage'}: ${p.docTitle}, paragraph ${p.number} of ${p.total}, characters ${l.start}–${l.end}`, `“${l.text}”`)
  }
  return lines.join('\n')
}
