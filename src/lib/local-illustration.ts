/**
 * local-illustration.ts — spans of a passage that are explicit illustrations, not operative contract wording.
 *
 * SCOPE: sentence-level framing cues in English wording ("Training example:", "For example, ...",
 * "e.g.", "sample", "hypothetical", "suppose ..."), plus the quoted text that such a framing sentence
 * introduces. Only the framed sentence (or the quoted text of a sentence that merely contains a mid-sentence
 * "for example") is reported. Other sentences of the same passage are never touched, so a real operative
 * clause next to an example keeps its evidence. Nothing is translated or altered; the caller only masks
 * these ranges when it looks for Termination evidence.
 *
 * Pure and synchronous: no network, no storage, no provider.
 */

interface Sentence {
  readonly start: number
  readonly end: number
  readonly text: string
}

const L = '(?<![\\p{L}\\p{N}])'
const R = '(?![\\p{L}\\p{N}])'

// An explicit sample label anywhere in the sentence: "training example", "hypothetical scenario", "sample clause".
const LABELLED_SAMPLE_RE = new RegExp(
  `${L}(?:training|sample|illustrative|illustrated|hypothetical|mock|fictional|fictitious|practice|worked|classroom|teaching|demonstration)\\s+(?:[\\p{L}-]+\\s+){0,1}?(?:examples?|scenarios?|cases?|exercises?|texts?|clauses?|sentences?|contracts?|agreements?|notices?|illustrations?)${R}|${L}(?:this|the\\s+following|these)\\s+(?:examples?|samples?|illustrations?|scenarios?)\\s+(?:shows?|illustrates?|demonstrates?)${R}`,
  'iu',
)
// Training-material labels (onboarding, tutorials, packets, stories) that name a teaching illustration.
const TEACHING_ADJ = 'onboarding|orientation|tutorial|walkthrough|walk-through|story|narrative|lesson|learning|educational|explanatory|new-hire|staff-training|handout|packet|slide|slideshow|case-study'
const TEACHING_NOUN = 'examples?|scenarios?|cases?|exercises?|walkthroughs?|walk-throughs?|tutorials?|stor(?:y|ies)|narratives?|vignettes?|packets?|handouts?|lessons?|modules?|illustrations?|samples?|demonstrations?|demos?|case\\s+stud(?:y|ies)|slides?'
const TEACHING_LABEL_RE = `${L}(?:${TEACHING_ADJ})\\s+(?:[\\p{L}-]+\\s+){0,1}?(?:${TEACHING_NOUN})${R}|${L}(?:in|from|per|during|under)\\s+(?:this|that|the\\s+following)\\s+(?:tutorials?|walkthroughs?|walk-throughs?|stor(?:y|ies)|narratives?|vignettes?|lessons?|case\\s+stud(?:y|ies)|packets?|handouts?)${R}|${L}(?:this|that|the\\s+following|these)\\s+(?:tutorials?|walkthroughs?|walk-throughs?|packets?|handouts?|stor(?:y|ies)|narratives?|vignettes?|lessons?|case\\s+stud(?:y|ies)|training\\s+materials?)\\s+(?:shows?|illustrates?|demonstrates?|depicts?|describes?|walks?\\s+through)${R}|${L}(?:tutorials?|walkthroughs?|walk-throughs?|vignettes?)\\s+(?:shows?|illustrates?|demonstrates?|depicts?)${R}`
// A self-contained declaration that the passage is only an example / training material.
const ONLY_PHRASE_RE_SRC = `${L}(?:(?:for|as)\\s+(?:[\\p{L}-]+\\s+){0,2}?(?:training|teaching|illustration|illustrative|demonstration|orientation|onboarding|educational|explanatory|learning)(?:\\s+(?:and\\s+\\p{L}+\\s+)?purposes?)?\\s+only|(?:examples?|samples?|illustrations?|demonstrations?|scenarios?)\\s+only|(?:an?\\s+)?(?:illustrative|hypothetical|fictional)\\s+(?:example\\s+)?only)${R}`
// A declaration that the illustrated scenario has no contractual effect.
const NO_EFFECT_SRC = `${L}(?:(?:has|have|had|carr(?:y|ies)|with|of|is\\s+of)\\s+no\\s+(?:contractual|legal|binding|operative)\\s+(?:effect|force|weight|significance)|(?:creates?|imposes?|establishes?|gives\\s+rise\\s+to)\\s+no\\s+(?:contractual\\s+|legal\\s+)?(?:obligations?|rights?|duties|terms?|effects?)|(?:is|are)\\s+(?:not|never)\\s+(?:part\\s+of\\s+(?:the|this|any)\\s+(?:agreement|contract|terms)|binding|operative|a\\s+(?:term|provision)\\s+of)|(?:does|do)\\s+not\\s+(?:change|alter|modify|amend|affect|create|add\\s+to)\\s+(?:the|any|your|their)\\s+[\\p{L}' \u2019-]{0,30}?(?:rights?|obligations?|terms?|agreement|contract|deadlines?))`
const EXAMPLE_NOUN_SRC = 'examples?|scenarios?|walkthroughs?|walk-throughs?|tutorials?|stor(?:y|ies)|narratives?|illustrations?|samples?|exercises?|vignettes?|case\\s+stud(?:y|ies)|demonstrations?|packets?|handouts?|lessons?|modules?'
const DEMONSTRATIVE_SUBJECT_SRC = `^[\\s("'\u201c\\[\\-*\u2022]*(?:note\\s*:\\s*)?(?:this|that|these|the\\s+(?:foregoing|above|preceding|previous|prior))${R}`
const DEMONSTRATIVE_SUBJECT_RE = new RegExp(DEMONSTRATIVE_SUBJECT_SRC, 'iu')
const NO_EFFECT_RE = new RegExp(NO_EFFECT_SRC, 'iu')
const ONLY_PHRASE_RE = new RegExp(ONLY_PHRASE_RE_SRC, 'iu')
const EXAMPLE_NOUN_RE = new RegExp(`${L}(?:${EXAMPLE_NOUN_SRC})${R}`, 'iu')
// "The following scenario ... has no contractual effect": a declaration that points at what comes next.
const FORWARD_DECLARATION_RE = new RegExp(
  `^[\\s("'\u201c\\[\\-*\u2022]*(?:note\\s*:\\s*)?(?:(?:the\\s+)?(?:following|next|ensuing|upcoming)\\s+(?:[\\p{L}-]+\\s+){0,2}?(?:${EXAMPLE_NOUN_SRC})|(?:the\\s+)?(?:examples?|scenarios?|stor(?:y|ies)|walkthroughs?|tutorials?|samples?|illustrations?)\\s+(?:below|that\\s+follows?)|the\\s+following\\s+(?:is|are))${R}`,
  'iu',
)

// A short follow-up sentence that only denies rights for the sample just framed: "It gives no contractual rights."
const DENIAL_RE = new RegExp(
  `^[\\s("'\u201c\\[\\-*\u2022]*(?:it|this|that|the\\s+(?:sample|example|scenario|text|clause|wording)|such\\s+(?:a\\s+)?(?:sample|example|clause))\\s+(?:also\\s+)?(?:gives?|confers?|grants?|provides?|creates?|conveys?|carr(?:y|ies)|has|have)\\s+(?:no|zero)\\s+(?:(?:contractual|legal|binding)\\s+)?(?:rights?|obligations?|effects?|force)(?:\\s+(?:on|to|for|upon)\\s+(?:anyone|any\\s+party|either\\s+party|any\\s+person|anybody|the\\s+parties))?[\\s.!)"'\u201d]*$`,
  'iu',
)

// An educational document as the subject of a sentence: "The training packet illustrates ...", "A tutorial describes ...",
// "The tutorial heading mentions ...", or a labelled heading: "Tutorial: ...", "Training packet - ...".
// The document noun must be the subject at the start of the segment, so an obligation that merely mentions a tutorial
// ("The tenant must complete the tutorial ...") is never framed.
const PED_MODIFIER = '(?:training|onboarding|induction|orientation|educational|learning|classroom|teaching|staff|new-hire|instructional|demonstration|demo|workshop|practice|simulation|coaching)'
const PED_BARE_NOUN = '(?:tutorials?|walkthroughs?|walk-throughs?|lessons?|worksheets?|workbooks?|handouts?|slideshows?)'
const PED_MODIFIED_NOUN = '(?:packets?|modules?|courses?|slides?|slide\\s+decks?|guides?|manuals?|workbooks?|materials?|decks?|videos?|sessions?|documents?|handbooks?|booklets?|primers?|pamphlets?)'
const PED_PART = '(?:\\s+(?:headings?|headers?|titles?|sections?|chapters?|pages?|captions?|summary|summaries|text|examples?))?'
// A bare teaching noun may carry up to two topic words ("The nonrenewal tutorial", "The archive tutorial"). A topic word is
// never a modal, a preposition or a conjunction, so a sentence that merely reaches a tutorial through a verb is not a subject.
const PED_TOPIC_STOP = '(?:may|must|shall|will|can|should|could|would|not|to|of|for|by|in|on|at|with|from|and|or|if|that|who|which|complete[sd]?|attend(?:s|ed)?|take[sn]?|provide[sd]?|use[sd]?)'
const PED_TOPIC = `(?:(?!${PED_TOPIC_STOP}${R})[\\p{L}\\p{N}'\u2019-]+\\s+){0,2}`
const PED_SUBJECT = `(?:(?:${PED_MODIFIER}(?:[\\s-]+${PED_MODIFIER})?\\s+${PED_MODIFIED_NOUN}|${PED_TOPIC}${PED_BARE_NOUN})${PED_PART})`
const PED_DETERMINER = '(?:(?:the|this|that|an?|our|each|every|its|these|those)\\s+(?:(?:attached|accompanying|included|sample|short|brief|sample)\\s+)?)?'
const PED_VERB = '(?:(?:illustrate|describe|show|depict|demonstrate|mention|explain|present|recount|cover|discuss(?:e)?|outline|feature|include|use|report|state|say|note|introduce|reference|tell|instruct|teach|ask|direct|advise|rehearse|practi[sc]e|simulate|model|follow|narrate|relate|portray|dramati[sz]e|chronicle|(?:walk|walks)\\s+through)s?|(?:is|are)\\s+(?:titled|labell?ed|headed|named|called))'
const PED_START = '^[\\s\\-*\u2022\\d.)("\'\u201c\u2018\\[]*(?:note\\s*:\\s*)?'
const PED_SUBJECT_VERB_RE = new RegExp(`${PED_START}${PED_DETERMINER}${PED_SUBJECT}\\s+${PED_VERB}${R}`, 'iu')
const PED_HEADING_RE = new RegExp(
  `${PED_START}${PED_SUBJECT}(?:\\s+(?:\\d+|[ivx]+|[a-z]))?(?:\\s+(?:on|about|for|regarding|covering)\\s+[^.:;\\n]{1,60})?\\s*(?::|\\s[\u2013\u2014-]\\s)`,
  'iu',
)
// A fictional or practice actor named as a party: "a fictional tenant", "the practice landlord", "a sample customer".
const FICTIONAL_ACTOR_RE = new RegExp(
  `${L}(?:fictional|fictitious|imaginary|invented|made-up|make-believe|pretend|practice|practise|mock|sample|dummy|hypothetical|simulated|role-?play(?:ed)?|stand-in)\\s+(?:[\\p{L}-]+\\s+){0,1}?(?:tenants?|landlords?|lessors?|lessees?|renters?|hirers?|hosts?|guests?|owners?|customers?|clients?|subscribers?|members?|users?|employees?|employers?|workers?|buyers?|sellers?|borrowers?|lenders?|students?|trainees?|parties|party|persons?|characters?|companies|company|businesses|business)${R}`,
  'iu',
)
// A purpose-first exercise phrase that opens a segment: "To practise the notice workflow, ...", "For practice, ...".
// "demonstrate" and "show" are left out on purpose: "To demonstrate compliance, the tenant must ..." is a real duty.
const PURPOSE_FIRST_RE = new RegExp(
  `${PED_START}(?:(?:to|in\\s+order\\s+to|so\\s+as\\s+to)\\s+(?:practi[sc]e(?!\\s+(?:medicine|law|dentistry|any\\s+|a\\s+(?:profession|trade|business)))|rehears\\w*|simulat\\w*|role-?play|drill|illustrate|walk\\s+through)|for\\s+(?:practice|rehearsal|drill)(?:\\s+purposes)?|as\\s+(?:an?\\s+)?(?:practice|rehearsal|drill|exercise)\\s*(?:[,:\\u2013\\u2014-]|only))${R}`,
  'iu',
)
const PEDAGOGICAL_RE_TESTS = [PED_SUBJECT_VERB_RE, PED_HEADING_RE] as const
function pedagogicalSubject(seg: string): boolean {
  return PEDAGOGICAL_RE_TESTS.some((re) => re.test(seg))
}

const TEACHING_RE = new RegExp(TEACHING_LABEL_RE, 'iu')
/** An in-segment cue: a sample label, a teaching-material label or a declaration that the passage is only an example. */
function hasSampleCue(seg: string): boolean {
  if (LABELLED_SAMPLE_RE.test(seg) || TEACHING_RE.test(seg) || ONLY_PHRASE_RE.test(seg) || pedagogicalSubject(seg)) return true
  if (FICTIONAL_ACTOR_RE.test(seg) || PURPOSE_FIRST_RE.test(seg)) return true
  if (FORWARD_DECLARATION_RE.test(seg) && NO_EFFECT_RE.test(seg)) return true
  return NO_EFFECT_RE.test(seg) && EXAMPLE_NOUN_RE.test(seg) && DEMONSTRATIVE_SUBJECT_RE.test(seg)
}
// A framing word that opens the sentence (after an optional bullet, number or quote).
const LEADING_FRAME_RE = new RegExp(
  `^[\\s\\-*\u2022\\d.)("'\u201c\u2018]*(?:for\\s+(?:example|instance)|e\\.g\\.|(?:an?\\s+)?(?:example|illustration|sample|scenario|exercise)s?\\b[^.:;]{0,50}:|(?:an?\\s+)?(?:example|illustration|sample|exercise|scenario)s?\\s*(?:[:\\-\u2013\u2014]|\\bof\\b)|suppose|imagine|consider|assume\\s+(?:that\\s+)?(?:a|an|the|someone)|say\\s+that|let\u2019s\\s+say|let's\\s+say)${R}`,
  'iu',
)
const MID_FRAME_RE = new RegExp(`${L}(?:for\\s+(?:example|instance)|e\\.g\\.|suppose|imagine)${R}`, 'giu')
const LABEL_OR_MID_RE = new RegExp(`${LABELLED_SAMPLE_RE.source}|${TEACHING_LABEL_RE}|${MID_FRAME_RE.source}`, 'iu')
const LEAD_IN_ENDING_RE = /:\s*$/u
const OPEN_QUOTES = '"\u201c'
const CLOSE_QUOTES = '"\u201d'

/** Quote ranges ([open, close) inside the sentence); an unclosed quote runs to the sentence end. */
function quoteRanges(text: string, startInside: boolean): { ranges: [number, number][]; endsInside: boolean } {
  const ranges: [number, number][] = []
  let open: number | null = startInside ? 0 : null
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (open === null) {
      if (OPEN_QUOTES.includes(ch)) open = i
    } else if (CLOSE_QUOTES.includes(ch) && (ch !== '"' || i > open || startInside)) {
      ranges.push([open, i + 1])
      open = null
    }
  }
  if (open !== null) ranges.push([open, text.length])
  return { ranges, endsInside: open !== null }
}

// A segment after a semicolon that only carries the example on ("then the lease ends", "which ends it").
const CONTINUATION_RE = /^[\s"\u201c\u2018']*(?:then|and|or|so|thus|hence|whereupon|which|whereby|but|therefore|it|they|he|she|this|that)(?![\p{L}\p{N}])/iu

// A segment after a semicolon that opens with a contrast and has its own subject and modal is a separate rule.
const CONTRASTED_RULE_RE = new RegExp(
  `^[\\s"\u201c\u2018']*(?:but|however|yet|whereas|while)${R}(?=(?:[\\p{L}\\p{N}'\u2019-]+\\s+){0,5}?(?:must|shall|may|will|can|agrees?\\s+to|(?:is|are)\\s+(?:required|obligated|obliged)\\s+to|needs?\\s+to|has\\s+to|have\\s+to)${R})`,
  'iu',
)

/** Semicolon-separated segments of a sentence ([start, end) inside it); semicolons inside quotes do not split. */
function segmentsOf(text: string, quotes: readonly [number, number][]): [number, number][] {
  const out: [number, number][] = []
  let from = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ';' && !quotes.some(([a, b]) => i >= a && i < b)) {
      out.push([from, i + 1])
      from = i + 1
    }
  }
  out.push([from, text.length])
  return out
}

// Where an educational artifact's reporting clause ends and a separate rule begins: ", while students must ...",
// "but the tenant may ...", ", and landlords shall ...". The following clause needs its own subject and a modal
// (or an equivalent duty phrase). Conjunctions with a reported "that" are still part of the report.
const OPERATIVE_BOUNDARY_RE = new RegExp(
  `(?:,\\s*(?:(?:while|whereas|but|although|though|yet|however)\\s+)?|\\s+(?:while|whereas|but|although|though|yet)\\s+|,\\s+and\\s+)(?!that${R})(?=(?:[\\p{L}\\p{N}'\u2019-]+\\s+){0,5}?(?:must|shall|may|will|can|agrees?\\s+to|(?:is|are)\\s+(?:required|obligated|obliged)\\s+to|needs?\\s+to|has\\s+to|have\\s+to)${R})(?!(?:and|or|if|unless|then|so)${R})`,
  'iu',
)
const CONTRAST_BOUNDARY_RE = new RegExp(
  `(?:,\\s*(?:while|whereas|but|although|though|yet|however)\\s+|\\s+(?:while|whereas|but)\\s+)(?!that${R})(?=(?:[\\p{L}\\p{N}'\u2019-]+\\s+){0,5}?(?:must|shall|may|will|can|agrees?\\s+to|(?:is|are)\\s+(?:required|obligated|obliged)\\s+to|needs?\\s+to|has\\s+to|have\\s+to)${R})`,
  'iu',
)
/**
 * When the only framing cue of a segment is an educational artifact as its subject, the illustration ends where a
 * separate rule with its own subject and modal begins; that rule keeps its evidence. Other cues frame the whole segment.
 */
function pedagogicalReportEnd(seg: string): number {
  if (LEADING_FRAME_RE.test(seg)) return seg.length
  const hard = (t: string): boolean => LABELLED_SAMPLE_RE.test(t) || TEACHING_RE.test(t) || ONLY_PHRASE_RE.test(t)
  if (pedagogicalSubject(seg)) {
    // The artifact is the subject: a label inside the report belongs to it, a label in the following rule frames that too.
    const cut = seg.search(OPERATIVE_BOUNDARY_RE)
    return cut > 0 && !hard(seg.slice(cut)) ? cut : seg.length
  }
  if (hard(seg)) return seg.length
  // A fictional actor or a purpose-first exercise phrase ends where a contrasted rule with its own subject and modal begins.
  const cut = seg.search(CONTRAST_BOUNDARY_RE)
  return cut > 0 ? cut : seg.length
}

/**
 * The part of one framed segment that is the illustration. A framing cue that sits before a short lead-in and a
 * quote introduces only that quote ("as in the training example "..."") and leaves the unquoted words of the
 * segment alone. Otherwise the whole segment is the illustration.
 */
function framedPart(seg: string, base: number, quotes: readonly [number, number][]): [number, number][] {
  const lead = seg.search(LABEL_OR_MID_RE)
  const leading = LEADING_FRAME_RE.test(seg) || pedagogicalSubject(seg)
  if (!leading && lead > 0) {
    const inside = quotes.map(([a, b]) => [Math.max(a, base) - base, Math.min(b, base + seg.length) - base] as [number, number]).filter(([a, b]) => b > a)
    const after = inside.filter(([a]) => a >= lead)
    const first = after[0]
    const last = after[after.length - 1]
    if (first !== undefined && first[0] - lead <= 60 && seg.slice(last[1]).replace(/[\s.,;:!?)\]]/gu, '').length <= 3) {
      return after.map(([a, b]) => [base + a, base + b] as [number, number])
    }
  }
  return [[base, base + seg.length]]
}

const NARRATIVE_CONTINUATION_RE = /^[\s"\u201c('\u2018]*(?:then|so|thus|hence|as\s+a\s+result|accordingly|afterwards?|later|next|meanwhile|finally)(?![\p{L}\p{N}])/iu

/**
 * Sentences that a later declaration marks as the example ("This scenario has no contractual effect.",
 * "That is a sample only."). The declaration must start with a demonstrative and name an example noun or an
 * "example only" wording. It reaches back over the one sentence before it, and further only over sentences that
 * continue the narrative ("Then ...", "As a result ..."), at most three in all. The declaration itself is masked too.
 */
function trailingDeclarations(sentences: readonly Sentence[]): Set<number> {
  const out = new Set<number>()
  sentences.forEach((s, i) => {
    if (i === 0 || !DEMONSTRATIVE_SUBJECT_RE.test(s.text)) return
    const declares = (NO_EFFECT_RE.test(s.text) && EXAMPLE_NOUN_RE.test(s.text)) || ONLY_PHRASE_RE.test(s.text)
    if (!declares) return
    out.add(i)
    let j = i - 1
    for (let n = 0; n < 3 && j >= 0; n += 1) {
      out.add(j)
      if (!NARRATIVE_CONTINUATION_RE.test(sentences[j].text)) break
      j -= 1
    }
  })
  return out
}

/** Exact character ranges (offsets in the passage text) that are explicit illustrations. */
export function illustrativeRanges(sentences: readonly Sentence[]): [number, number][] {
  const out: [number, number][] = []
  let quoteContinues = false
  let leadIn = false
  const trailing = trailingDeclarations(sentences)
  for (const [i, s] of sentences.entries()) {
    if (trailing.has(i)) {
      // An example that a later sentence declares to be only an example ("This walkthrough has no contractual effect.").
      out.push([s.start, s.end])
      quoteContinues = false
      leadIn = false
      continue
    }
    const q = quoteRanges(s.text, quoteContinues)
    const before = out.length
    // A quote that is already open (opened inside an illustration) is an illustration until it closes.
    const prefixEnd = quoteContinues ? (q.ranges[0]?.[1] ?? s.text.length) : 0
    if (prefixEnd > 0) out.push([s.start, s.start + prefixEnd])
    const segs = segmentsOf(s.text, q.ranges).map(([a, b]) => [Math.max(a, prefixEnd), b] as [number, number]).filter(([a, b]) => b > a && s.text.slice(a, b).trim() !== '')
    let prevFramed = false
    if (i > 0 && out.length > 0 && out[out.length - 1][1] === sentences[i - 1].end && DENIAL_RE.test(s.text)) {
      out.push([s.start, s.end])
      quoteContinues = false
      leadIn = false
      continue
    }
    segs.forEach(([a, b], idx) => {
      const seg = s.text.slice(a, b)
      const cue = hasSampleCue(seg) || LEADING_FRAME_RE.test(seg)
      const framed = cue || (idx === 0 && leadIn) || (prevFramed && CONTINUATION_RE.test(seg) && !CONTRASTED_RULE_RE.test(seg))
      prevFramed = framed
      if (framed) {
        const end = pedagogicalReportEnd(seg)
        for (const [x, y] of framedPart(seg, a, q.ranges)) if (x < a + end) out.push([s.start + x, s.start + Math.min(y, a + end)])
      } else {
        const mid = [...seg.matchAll(MID_FRAME_RE)][0]
        if (mid !== undefined) {
          const from = a + (mid.index ?? 0)
          for (const [x, y] of q.ranges) if (y > from && x < b) out.push([s.start + Math.max(x, from), s.start + Math.min(y, b)])
        }
      }
    })
    // An unclosed quote stays an illustration when the text that opened it was one.
    const open = q.endsInside ? q.ranges[q.ranges.length - 1][0] : -1
    quoteContinues = open >= 0 && out.slice(before).some(([x, y]) => s.start + open >= x && s.start + open < y)
    leadIn = segs.length > 0 && out.length > before && (LEAD_IN_ENDING_RE.test(s.text) || FORWARD_DECLARATION_RE.test(s.text)) && out[out.length - 1][1] === s.end
  }
  return out
}

/** The text with every illustrative range blanked (same length, newlines kept), so offsets stay valid. */
export function maskIllustrations(text: string, sentences: readonly Sentence[]): string {
  const ranges = illustrativeRanges(sentences)
  if (ranges.length === 0) return text
  let out = ''
  let at = 0
  for (const [a, b] of [...ranges].sort((x, y) => x[0] - y[0])) {
    if (b <= at) continue
    const from = Math.max(a, at)
    out += text.slice(at, from) + text.slice(from, b).replace(/[^\n]/g, ' ')
    at = b
  }
  return out + text.slice(at)
}
