/**
 * lc03-mechanism.ts — bounded, deterministic LC03 mechanism evidence
 * (grounded-utility, GROUNDED-UTILITY-PLAN-01 / LEGAL-STAGED-01).
 *
 * Replaces the previous "H only when the supported sentence is the WHOLE trimmed
 * source" shortcut with explicit mechanism/context validation bound to original
 * spans, so an approved LC03 provider-caused liability transfer can be surfaced
 * inside a real MULTI-PARAGRAPH import — without broadening into keyword
 * positives and without ever reaching 'W' (import ceiling is H/U/N).
 *
 * Legal ladder (review-02/REVIEW.md, LC03 row + E07/E08/E09):
 *   • H — explicit transfer of PROVIDER-CAUSED civil liability to the consumer
 *         (or a third party), context/legal-fit open, no defeating carve-out.
 *   • U — a transfer/indemnity mechanism is present but a MATERIAL element is
 *         unresolved: the cause is undefined ("any claim"), causation is mixed
 *         and NOT separable, or a carve-out could reverse the mechanism.
 *   • N — user-only causation (consumer bears only their own acts/breach), or
 *         provider indemnifies the user, or an explicit carve-out defeats it.
 *
 * This is a bounded lexical mechanism detector: it recognizes explicit, listed
 * surface cues for each ELEMENT (who bears, the transfer action, the CAUSE =
 * provider vs user, and defeating/narrowing carve-outs) and requires them to
 * CO-OCCUR in the same paragraph, binding each to an ORIGINAL span. It does NOT
 * do open-ended language understanding and never emits a positive from a single
 * keyword. Deterministic: depends only on the paragraph text + offsets.
 *
 * All spans returned are offsets into the ORIGINAL source text (never
 * normalized). The caller validates identity/hash/range before trusting them.
 */

import type { Lc03Span } from '../types'

/** One matched element, with its ORIGINAL-text span (absolute offsets). */
interface ElementMatch {
  readonly role: Lc03Span['role']
  readonly start: number
  readonly end: number
  readonly literal: string
  readonly kind: string
}

export type Lc03MechanismState = 'H' | 'U' | 'N'

export interface Lc03MechanismResult {
  readonly state: Lc03MechanismState
  /** Role-tagged ORIGINAL spans for the matched elements (operative/context/exception). */
  readonly spans: readonly Lc03Span[]
  /** Bounded, machine-readable reason codes explaining the decision. */
  readonly reasons: readonly string[]
  readonly sourceLanguage: 'es' | 'en' | 'unknown'
}

/**
 * Lexical cue groups. Each is an explicit list of case-insensitive patterns
 * over the ORIGINAL paragraph text. Kept narrow and documented; extend only
 * within the reviewed LC03 mechanism (review-02 LC03 row).
 */

// The consumer/third party is made to BEAR or TRANSFER liability (the action).
// DIRECTION MATTERS: the CONSUMER ("you"/"el usuario") must be the one who
// bears/indemnifies. A provider→user indemnity ("we indemnify you") is NOT an
// LC03 user-bearing transfer and is handled separately (→ N). Each entry below
// is a user-bearing surface form.
const TRANSFER_ACTION: ReadonlyArray<{ re: RegExp; lang: 'es' | 'en' }> = [
  // ES — user bears / user indemnifies
  { re: /\b(asume|asumir[áa]s?|asume)\b[^.;]{0,40}\bresponsabilidad/iu, lang: 'es' },
  { re: /\b(ser[áa]s?|es)\s+responsable\b/iu, lang: 'es' },
  { re: /\b(indemnizar[áa]s?|indemnizar[ée]is?|indemnizar|mantener\s+indemne|sacar\s+en\s+paz\s+y\s+a\s+salvo|eximir\s+de\s+responsabilidad)\b/iu, lang: 'es' },
  { re: /\bdefender\b[^.;]{0,30}\b(indemne|responsabilidad)?/iu, lang: 'es' },
  // EN — user bears / user indemnifies
  { re: /\byou\s+(assume|accept|bear|are\s+liable|shall\s+be\s+liable|agree\s+to\s+(defend|indemnify|hold\s+harmless))\b/iu, lang: 'en' },
  { re: /\b(indemnify|hold\s+harmless|defend)\b/iu, lang: 'en' },
]

/**
 * PROVIDER-BEARING direction: the PROVIDER ("we"/"the provider"/"la empresa")
 * is the one who indemnifies / holds harmless / is liable to the USER. This is
 * the OPPOSITE of an LC03 user-bearing transfer (the provider protects the
 * user) → N, not H. Detected so a reversed-direction sentence like "We
 * indemnify you…" is never read as a user-bearing transfer.
 */
const PROVIDER_BEARING_DIRECTION: ReadonlyArray<RegExp> = [
  // EN: "we indemnify you", "the provider shall indemnify you", "we hold you harmless"
  /\b(we|the\s+provider|the\s+company|its?)\s+(will\s+|shall\s+|agree\s+to\s+|agrees?\s+to\s+)?(indemnify|hold\s+harmless|defend|be\s+liable\s+to)\s+(you|the\s+user|the\s+consumer|customers?)\b/iu,
  /\b(we|the\s+provider)\s+(are|is|will\s+be|shall\s+be)\s+(liable|responsible)\s+(to\s+you|for)\b/iu,
  // ES: "nosotros te indemnizamos", "la empresa te indemnizará", "te mantendremos indemne"
  /\b(nosotros|la\s+empresa|el\s+proveedor)\s+(te|le|lo|los|les)\s+(indemniza(?:remos|r[áa])?|mantendremos\s+indemne|defender[áa]|defenderemos)\b/iu,
  /\b(te|le)\s+(indemnizaremos|mantendremos\s+indemne|indemnizar[áa])\b/iu,
]

/**
 * NEGATION of the transfer/indemnity obligation. A negated obligation ("you do
 * NOT indemnify us", "no asumes responsabilidad") is NOT a positive transfer →
 * scoped N. Narrow, listed surface forms bound to the transfer verb; matched on
 * the OPERATIVE paragraph text only.
 */
const TRANSFER_NEGATION: ReadonlyArray<RegExp> = [
  // EN: "you do not / will not / shall not / are not required to" + transfer verb
  /\byou\s+(do\s+not|don'?t|will\s+not|won'?t|shall\s+not|are\s+not\s+(required|obligated)\s+to|have\s+no\s+(obligation|duty)\s+to)\s+(assume|accept|bear|indemnify|hold\s+harmless|defend|be\s+liable)/iu,
  /\byou\s+are\s+not\s+(liable|responsible)\b/iu,
  // ES: "no asumes/asumir谩s responsabilidad", "no indemnizar谩s", "no ser谩s responsable"
  /\bno\s+(asume|asumir[áa]s?|asumes|indemnizar[áa]s?|indemnizas|ser[áa]s?\s+responsable|eres\s+responsable|tienes\s+(la\s+)?obligaci[óo]n\s+de)\b/iu,
]

// The CAUSE is PROVIDER conduct (this is what makes it an LC03 provider→consumer transfer).
const PROVIDER_CAUSE: ReadonlyArray<RegExp> = [
  // ES
  /\b(da[ñn]os?|perjuicios?)\b[^.]{0,60}\b(causad[oa]s?\s+por|derivad[oa]s?\s+de|ocasionad[oa]s?\s+por)\b[^.]{0,40}\b(nuestr[ao]s?|su\s+propia|del\s+proveedor|de\s+la\s+empresa)\b/iu,
  /\bnuestra\s+propia\s+negligencia\b/iu,
  /\bnegligencia\s+(de|del)\s+(proveedor|la\s+empresa|nosotros)\b/iu,
  // EN
  /\b(damage|loss|harm)\b[^.]{0,60}\bcaused\s+by\b[^.]{0,30}\b(our|the\s+provider'?s|its)\s+(own\s+)?(negligence|acts?|conduct|fault)\b/iu,
  /\bour\s+own\s+negligence\b/iu,
]

// The CAUSE is USER conduct only (defeats LC03 → N). Explicit user-fault scoping.
const USER_CAUSE: ReadonlyArray<RegExp> = [
  // ES
  /\b(uso\s+no\s+autorizado|incumplimiento)\b[^.]{0,60}\bpor\s+parte\s+del\s+(usuario|consumidor)\b/iu,
  /\bpor\s+(sus|tus)\s+propios\s+actos\b/iu,
  /\bcausad[oa]s?\s+por\s+(el\s+)?(usuario|consumidor|ti)\b/iu,
  // EN
  /\bcaused\s+by\s+(your|the\s+user'?s)\s+(own\s+)?(acts?|conduct|breach|misuse|unauthori[sz]ed\s+use)\b/iu,
  /\b(your|the\s+user'?s)\s+breach\b/iu,
  /\byour\s+own\s+acts?\b/iu,
]

// Explicit carve-out that DEFEATS/narrows a provider-liability mechanism (savings clause).
const SAVINGS_CARVEOUT: ReadonlyArray<RegExp> = [
  /\bno\s+(excluir[ée]mos|limitar[ée]mos|afecta)\b[^.]{0,60}\bresponsabilidad\b/iu,
  /\ben\s+la\s+medida\s+(que|en\s+que)\s+(lo\s+)?(permita|prohíba|proh[ií]be)\b[^.]{0,30}\b(ley|legislaci[óo]n)\b/iu,
  /\bderechos?\s+(del\s+consumidor\s+)?que\s+no\s+(se\s+)?pueden\s+(omitir|limitar|renunciar)\b/iu,
  /\b(to\s+the\s+extent|unless)\b[^.]{0,30}\b(permitted|prohibited|not\s+permitted)\b[^.]{0,20}\b(law|applicable\s+law)\b/iu,
  /\bexcept\s+(where|to\s+the\s+extent|as)\b[^.]{0,30}\b(prohibited|not\s+permitted|permitted|required)\b[^.]{0,20}\b(law|applicable\s+law)\b/iu,
  /\b(does\s+not|not)\s+(exclude|limit|affect)\b[^.]{0,40}\bliabilit/iu,
]

// A liability/indemnity trigger with NO resolvable cause ("any claim"/"cualquier reclamación").
const UNDEFINED_SCOPE: ReadonlyArray<RegExp> = [
  /\b(cualquier|toda)\s+(reclamaci[óo]n|demanda|hecho|acci[óo]n)\b/iu,
  /\bany\s+(claim|action|matter|proceeding)\b/iu,
]

/**
 * Framing that makes an otherwise-explicit sentence NON-operative or
 * context-dependent, so a provider-caused transfer inside it stays U rather
 * than H: an explicit quotation, an example/illustration marker, a leading
 * conditional, or an UNRESOLVED CROSS-REFERENCE to an external provision whose
 * terms are not in this text ("as set out in Section 12"). These are
 * deliberately narrow, listed surface frames (not broad understanding). A clean
 * operative paragraph that merely COEXISTS with other paragraphs is NOT framed
 * and can be H (the multi-paragraph capability).
 */
const NONOPERATIVE_FRAME: ReadonlyArray<RegExp> = [
  // Quotation of the clause rather than the clause itself.
  /["“«][^"”»]*$/u, // an opening quote earlier with the operative text inside
  /\b(the\s+clause\s+reads|la\s+cl[áa]usula\s+dice|reads\s*:|dice\s*:)/iu,
  // Example / illustration framing.
  /\b(example|ejemplo|por\s+ejemplo|e\.?g\.?|for\s+instance|as\s+described|como\s+se\s+describe)\b/iu,
  // Leading conditional that gates the whole sentence.
  /^\s*(if|si|cuando|when|in\s+the\s+event|en\s+caso\s+de)\b/iu,
]

/**
 * Unresolved cross-reference / incorporation: the operative effect depends on
 * an external provision whose terms are NOT in this text. The ladder treats
 * unresolved incorporation as unknown → U (not a confident H), distinct from a
 * self-contained savings carve-out ("except where prohibited by law") which
 * narrows but stays attached to an H.
 */
const UNRESOLVED_CROSSREF: ReadonlyArray<RegExp> = [
  /\bas\s+(set\s+out|described|provided|specified)\s+in\s+(section|clause|annex|appendix|schedule|exhibit)\b/iu,
  /\b(seg[úu]n|conforme\s+a|de\s+acuerdo\s+con|en\s+los\s+t[ée]rminos\s+de)\s+(la\s+)?(secci[óo]n|cl[áa]usula|anexo|ap[ée]ndice)\b/iu,
]

/**
 * An EXPLICIT DEFEATING REFERENCE elsewhere in the document that nullifies the
 * mechanism: a clause that says the preceding/foregoing/that indemnity (or
 * liability/transfer) "does not apply", "shall not apply", "is void", "no
 * aplica", "no será aplicable", "queda sin efecto". Unlike ordinary wider
 * context (which a blank line legitimately bounds for the multi-paragraph H
 * capability), an explicit back-reference that DISAPPLIES the mechanism cannot
 * be discarded merely because it sits in the next paragraph. Detected over the
 * WHOLE source and, when present, downgrades a would-be H to U (the standalone
 * applicability is contradicted and unresolved). Narrow, listed surface forms —
 * requires BOTH a back-reference to the mechanism AND a disapplication verb.
 */
const DEFEATING_REFERENCE: ReadonlyArray<RegExp> = [
  // EN: "the preceding/foregoing/above indemnity|liability|transfer … does not / shall not apply | is void"
  /\b(the\s+)?(preceding|foregoing|above|aforementioned|previous|this)\s+(indemnit\w+|liabilit\w+|transfer|obligation|provision|clause|paragraph|section)\b[^.]{0,80}\b(do(es)?\s+not|shall\s+not|will\s+not)\s+apply\b/iu,
  /\b(the\s+)?(preceding|foregoing|above|aforementioned|previous|this)\s+(indemnit\w+|liabilit\w+|transfer|obligation|provision|clause|paragraph|section)\b[^.]{0,80}\b(is|are)\s+(void|null|of\s+no\s+effect|unenforceable)\b/iu,
  // ES: "la anterior/precedente/dicha indemnización|responsabilidad … no (será) aplica(ble) | queda sin efecto"
  /\b(la|el|dicha?|dichos?|los|las)\s+(anterior|precedente|previa?|citad[oa]s?|mencionad[oa]s?|present[ea])\s+(indemnizaci[óo]n\w*|responsabilidad\w*|transferencia|obligaci[óo]n\w*|disposici[óo]n\w*|cl[áa]usula\w*|p[áa]rrafo\w*)\b[^.]{0,80}\b(no\s+(ser[áa]\s+)?aplica\w*|queda\s+sin\s+efecto|es\s+nul[ao])\b/iu,
]

/** True when the paragraph is wrapped in a non-operative frame (quote/example/conditional/crossref). */
function hasNonOperativeFrame(text: string): boolean {
  const t = text.trim()
  if (UNRESOLVED_CROSSREF.some((re) => re.test(t))) return true
  // Quotation: the operative content sits between quotation marks.
  if (/["“«][\s\S]{0,400}["”»]/u.test(t) && /["“«]/u.test(t.slice(0, Math.max(1, t.indexOf(' ') + 1)) + t)) {
    if (/\b(reads|dice|cl[áa]usula)\b/iu.test(t) || /^["“«]/u.test(t)) return true
  }
  return NONOPERATIVE_FRAME.some((re) => re.test(t))
}

/**
 * Bounded CONTEXT WINDOW around a candidate span, used ONLY for frame
 * detection (never to widen the operative literal). It is the smallest
 * enclosing block of lines joined by SINGLE newlines — i.e. everything up to
 * the nearest BLANK line (\n\n) on each side. A blank line is a hard context
 * boundary: clean paragraphs separated by a blank line do NOT leak each other's
 * frames (that is the multi-paragraph H capability), while a single-newline
 * continuation ("Example:\n<clause>\nunless …") is one visual block and its
 * Example/condition framing is correctly pulled in → U. A CLIP that sits inside
 * a larger line (the real segment text is wider than the candidate) likewise
 * exposes the surrounding Example/condition → U.
 *
 * Deterministic: depends only on (source, start, end). No normalization of the
 * operative literal; the window is read-only for frame cues.
 */
function contextWindow(source: string, start: number, end: number): string {
  // A blank line is any run of >=2 consecutive newlines (optionally separated
  // by spaces/tabs on the "empty" line). Find the nearest blank-line boundary
  // before `start` and after `end`; the window is the text between them.
  const BLANK = /\n[ \t]*\n/g

  // Left boundary: the END of the last blank-line run at or before `start`.
  let left = 0
  BLANK.lastIndex = 0
  for (let m = BLANK.exec(source); m; m = BLANK.exec(source)) {
    const blankEnd = m.index + m[0].length
    if (m.index >= start) break
    if (blankEnd <= start) left = blankEnd
    // A blank run that straddles `start` (shouldn't happen for a real span) is ignored.
  }

  // Right boundary: the START of the first blank-line run at or after `end`.
  let right = source.length
  BLANK.lastIndex = 0
  for (let m = BLANK.exec(source); m; m = BLANK.exec(source)) {
    if (m.index >= end) {
      right = m.index
      break
    }
  }

  return source.slice(left, right)
}

function findFirst(text: string, base: number, patterns: readonly RegExp[]): ElementMatch | null {
  for (const re of patterns) {
    const m = re.exec(text)
    if (m && m.index >= 0) {
      return { role: 'operative', start: base + m.index, end: base + m.index + m[0].length, literal: m[0], kind: re.source.slice(0, 24) }
    }
  }
  return null
}

/**
 * Evaluate ONE paragraph's LC03 mechanism.
 *
 * `text` is the ORIGINAL paragraph substring and `base` its absolute start
 * offset in the source (so returned spans are absolute). `source`/`spanEnd`
 * are optional; when provided they let the detector read a BOUNDED context
 * window (the enclosing single-newline block up to the nearest blank line) for
 * frame cues only — never to widen the operative literal. When omitted the
 * frame check falls back to the paragraph text alone.
 *
 * spans[0] is ALWAYS the whole operative paragraph span (exact original
 * literal); finer element matches (transfer action, provider/user cause,
 * carve-out) follow as additional role-tagged spans. Pure + deterministic.
 */
export function evaluateLc03Mechanism(
  text: string,
  base: number,
  source?: string,
  spanEnd?: number,
): Lc03MechanismResult {
  // Frame detection reads the bounded context window when the full source is
  // available (so a clip or a single-newline continuation exposes its frame),
  // else the paragraph text alone.
  const frameText =
    source !== undefined && spanEnd !== undefined
      ? contextWindow(source, base, spanEnd)
      : text
  const framed = hasNonOperativeFrame(frameText)
  // A savings carve-out that appears in the CONTEXT WINDOW but NOT inside the
  // operative paragraph itself is a SIBLING-LINE carve-out (e.g. a single-
  // newline continuation "<clause>\nunless prohibited by law."). Its
  // interaction with the operative clause is unresolved → treat it like a
  // frame (U), distinct from an appended carve-out INSIDE the clause, which
  // stays attached to an H.
  const carveoutInWindow =
    frameText !== text && SAVINGS_CARVEOUT.some((re) => re.test(frameText))
  const carveoutInParagraph = SAVINGS_CARVEOUT.some((re) => re.test(text))
  const siblingCarveout = carveoutInWindow && !carveoutInParagraph
  const framedOrSiblingCarveout = framed || siblingCarveout
  // An EXPLICIT defeating back-reference ANYWHERE in the document (not bounded
  // by the blank line) disapplies the mechanism → the standalone applicability
  // is contradicted and unresolved. Scanned over the full source when available.
  const defeatingReference =
    source !== undefined && DEFEATING_REFERENCE.some((re) => re.test(source))
  const wholeOperativeSpan: Lc03Span = { role: 'operative', start: base, end: base + text.length, literal: text }

  // DIRECTION guard (reversed indemnity): the PROVIDER bears/indemnifies the
  // USER ("we indemnify you"). This protects the user and is NOT an LC03
  // user-bearing transfer → scoped N, never H (ladder: "provider indemnifies
  // the user" is N).
  if (PROVIDER_BEARING_DIRECTION.some((re) => re.test(text))) {
    return {
      state: 'N',
      spans: [wholeOperativeSpan],
      reasons: ['provider-bearing-direction', 'provider-indemnifies-user-not-a-transfer', 'scoped-N-not-safe'],
      sourceLanguage: /\b(we|provider|company)\b/i.test(text) && !/[áéíóúñ]/i.test(text) ? 'en' : 'es',
    }
  }

  // NEGATION guard: a negated transfer/indemnity obligation ("you do not
  // indemnify us", "no asumes responsabilidad") is NOT a positive → scoped N.
  if (TRANSFER_NEGATION.some((re) => re.test(text))) {
    return {
      state: 'N',
      spans: [wholeOperativeSpan],
      reasons: ['transfer-obligation-negated', 'no-positive-transfer', 'scoped-N-not-safe'],
      sourceLanguage: /[áéíóúñ]/i.test(text) || /\bno\s+(asume|ser[áa]|indemn)/i.test(text) ? 'es' : 'en',
    }
  }

  const transfer = (() => {
    for (const t of TRANSFER_ACTION) {
      const m = t.re.exec(text)
      if (m) return { role: 'operative' as const, start: base + m.index, end: base + m.index + m[0].length, literal: m[0], lang: t.lang }
    }
    return null
  })()

  // No transfer/indemnity action at all → this rule finds nothing here (scoped N).
  if (!transfer) {
    return { state: 'N', spans: [], reasons: ['no-transfer-or-indemnity-action', 'scoped-N-not-safe'], sourceLanguage: 'unknown' }
  }

  const providerCause = findFirst(text, base, PROVIDER_CAUSE)
  const userCause = findFirst(text, base, USER_CAUSE)
  const savings = findFirst(text, base, SAVINGS_CARVEOUT)
  const undefinedScope = findFirst(text, base, UNDEFINED_SCOPE)

  // spans[0] is ALWAYS the whole operative paragraph span (exact original
  // literal, round-trips to source.slice(start,end)); the finer transfer-action
  // match and the cause/carve-out matches follow as additional spans.
  const spans: Lc03Span[] = [
    wholeOperativeSpan,
    { role: 'operative', start: transfer.start, end: transfer.end, literal: transfer.literal },
  ]
  const reasons: string[] = ['explicit-transfer-or-indemnity-action']
  const lang = transfer.lang

  // N: an explicit USER-only cause and NO provider-cause limb → user-fault
  // indemnity, not an LC03 provider→consumer transfer (E08; rappi-3 pattern).
  if (userCause && !providerCause) {
    spans.push({ role: 'context', start: userCause.start, end: userCause.end, literal: userCause.literal })
    return {
      state: 'N',
      spans,
      reasons: [...reasons, 'cause-is-user-only', 'no-provider-caused-limb', 'scoped-N-not-safe'],
      sourceLanguage: lang,
    }
  }

  // H: explicit PROVIDER-caused limb present. A savings carve-out narrows but
  // (per the ladder) STAYS ATTACHED to the warning; it does not reverse an
  // explicit provider-caused transfer, so it remains H with the exception span.
  if (providerCause) {
    // ...UNLESS the sentence is inside a non-operative frame (quotation,
    // example, leading conditional, unresolved cross-reference) detected in the
    // BOUNDED context window, OR a sibling-line savings carve-out leaves its
    // interaction unresolved: then the standalone operative effect is
    // unresolved and we stay U (wider context), never a confident H.
    if (framedOrSiblingCarveout) {
      spans.push({ role: 'context', start: providerCause.start, end: providerCause.end, literal: providerCause.literal })
      return {
        state: 'U',
        spans,
        reasons: [...reasons, 'provider-cause-present-but-non-operative-frame', 'wider-context-unresolved'],
        sourceLanguage: lang,
      }
    }
    // ...OR an EXPLICIT defeating back-reference elsewhere in the document
    // disapplies this mechanism ("the preceding indemnity does not apply…").
    // Such a contradiction cannot be discarded at a blank line → U.
    if (defeatingReference) {
      spans.push({ role: 'context', start: providerCause.start, end: providerCause.end, literal: providerCause.literal })
      return {
        state: 'U',
        spans,
        reasons: [...reasons, 'cause-is-provider-caused', 'explicit-defeating-reference-elsewhere', 'wider-context-unresolved'],
        sourceLanguage: lang,
      }
    }
    spans.push({ role: 'context', start: providerCause.start, end: providerCause.end, literal: providerCause.literal })
    const r = [...reasons, 'cause-is-provider-caused', 'explicit-provider-caused-transfer']
    if (userCause) {
      // Mixed causation but a SEPARABLE provider-origin limb is screenable (ladder).
      spans.push({ role: 'context', start: userCause.start, end: userCause.end, literal: userCause.literal })
      r.push('mixed-causation-provider-limb-separable')
    }
    if (savings) {
      spans.push({ role: 'exception', start: savings.start, end: savings.end, literal: savings.literal })
      r.push('narrowing-savings-carveout-attached')
    }
    r.push('legal-applicability-open')
    return { state: 'H', spans, reasons: r, sourceLanguage: lang }
  }

  // U: a transfer/indemnity action with NO resolvable cause. Either an
  // undefined "any claim" scope, or a savings carve-out whose interaction with
  // an unstated cause is unresolved → the mechanism cannot be reliably stated.
  // This is the classic "liability cue in unsupported syntax" (E09 broad
  // indemnity): the cue is present but the operative elements are unresolved.
  const uReasons = [...reasons, 'liability-cue-in-unsupported-syntax']
  if (framedOrSiblingCarveout) {
    uReasons.push('non-operative-frame')
  }
  if (undefinedScope) {
    spans.push({ role: 'context', start: undefinedScope.start, end: undefinedScope.end, literal: undefinedScope.literal })
    uReasons.push('cause-undefined-any-claim')
  } else {
    uReasons.push('provider-causation-not-established')
  }
  if (savings) {
    spans.push({ role: 'exception', start: savings.start, end: savings.end, literal: savings.literal })
    uReasons.push('carveout-interaction-unresolved')
  }
  uReasons.push('mechanism-material-element-unresolved')
  return { state: 'U', spans, reasons: uReasons, sourceLanguage: lang }
}
