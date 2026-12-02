/**
 * LC03 import-only evaluator — Build011 task1a (02-classification)
 *
 * Legal basis: REVIEW.md (2026-11-04), LC03 = LFPC art. 90(III) — transfer of
 * provider civil liability to the consumer or a third party.
 *
 * SCOPE OF THIS SUBTASK (task1a): a pure, deterministic, ASYNC import evaluator
 * for ONE paragraph. It recognizes an explicit, bounded initial batch of
 * WHOLE-PARAGRAPH normalized string templates — explicitly NO broad language
 * understanding, NO substring positive hits. It can only ever return H / U / N.
 * The 'W' evidence state is UNREACHABLE here: no real reviewed context exists on
 * the ordinary import path, so this module never constructs a 'W' result.
 *
 * The live classifyParagraphs wrapper (src/lib/classification.ts) is untouched;
 * nothing here is wired into the reader or storage (CLS-6 production = pending).
 *
 * Identity binding (per task): the SHA-256 hash is RECOMPUTED from the entire
 * source text via sha256Hex and compared against source.hash. A caller-supplied
 * hash string is NEVER accepted as validation. Offsets/index must be finite
 * integers in range and paragraph.text must equal source.text.slice(start,end).
 *
 * Evidence is the ORIGINAL paragraph span (exact literal), never normalized.
 *
 * Message keys returned by this module (resolved to ES/EN copy in locale.ts):
 *   Labels:  lc03.label.harm | lc03.label.uncertain | lc03.label.none
 *   Harm:    lc03.harm.transfer | lc03.harm.unknown | lc03.harm.none
 *   Caveat:  lc03.caveat.context | lc03.caveat.unresolved | lc03.caveat.scopedRule
 *   Disclaimer: lc03.disclaimer.general (the stronger synthetic-demonstration
 *               disclaimer lc03.disclaimer.synthetic is attached only on the
 *               isolated demo path, never here).
 */

import type {
  Lc03Evidence,
  Lc03MessageKeys,
  Lc03Result,
  Lc03RuleIdentity,
  Lc03Span,
  Lc03State,
  Lc03ValidationError,
  ParagraphSpan,
  SourceDocument,
} from '../types'
import { sha256Hex } from './hash'
import { segmentParagraphs } from './segmentation'
import { evaluateLc03Mechanism } from './lc03-mechanism'

/**
 * Current LC03 rule/evidence-schema version. Exported so other modules
 * (document-level classifier, storage compatibility) can assert that a
 * persisted or in-memory record was produced by the CURRENT supported rule,
 * and never treat cached evidence as current merely because it shares the same
 * rule id.
 *
 * Build013 task4 bump: `-task2-ctxguard-2026-11-04`. The whole-trimmed-source
 * positive-context guard introduced in Build013 task2 (positive 'H' only when
 * the entire trimmed source equals the supported paragraph) CHANGED observable
 * behaviour — positives inside a larger source now downgrade to 'U'. A changed
 * decision boundary must carry a new version so stored evidence from the prior
 * boundary is NOT silently accepted as current (Central review).
 */
export const LC03_RULE_VERSION = 'lc03-mechanism-2026-11-05'

/**
 * Stable rule identity for every record this module emits. FROZEN: this single
 * object is shared by reference across every result, so freezing it guarantees
 * a consumer that mutates `evidence.identity` on one result cannot poison the
 * identity observed by later evaluations (repeatability invariant).
 */
const IDENTITY: Lc03RuleIdentity = Object.freeze({
  rule: 'LC03-transfer',
  category: 'LC03',
  version: LC03_RULE_VERSION,
})

/**
 * Raw whole-paragraph templates (authored with natural punctuation). They are
 * passed through the SAME `normalize` as the input so comparison is apples to
 * apples. Earlier these literals kept a trailing period while `normalize`
 * stripped it, so no template could ever match (Central review, 2026-11-04).
 */
interface Template {
  readonly text: string
  readonly lang: 'en' | 'es'
}

const normalizeTemplate = (t: Template): Template => ({ text: normalize(t.text), lang: t.lang })

/** Exact whole-paragraph positive templates (normalized) → 'H'. */
const POSITIVE: ReadonlyArray<Template> = ([
  { lang: 'en', text: 'you assume liability for damage caused by our own negligence.' },
  {
    lang: 'es',
    text: 'usted asume la responsabilidad por los daños causados por nuestra propia negligencia.',
  },
] as Template[]).map(normalizeTemplate)

/** Exact whole-paragraph negative templates (normalized) → 'N' (supported & recognized). */
const NEGATIVE: ReadonlyArray<Template> = ([
  {
    lang: 'en',
    text: 'you are liable only for damage caused by your own acts; you do not assume liability for our acts.',
  },
  {
    lang: 'es',
    text: 'usted responderá únicamente por los daños causados por sus propios actos; no asumirá responsabilidad por nuestros actos.',
  },
  { lang: 'en', text: 'you do not assume liability for damage caused by our own negligence.' },
  {
    lang: 'es',
    text: 'usted no asume la responsabilidad por los daños causados por nuestra propia negligencia.',
  },
] as Template[]).map(normalizeTemplate)

/**
 * Normalize for WHOLE-STRING template comparison only:
 * trim, lowercase, collapse internal whitespace, drop a single trailing period.
 * Never used as evidence; evidence is always the original span.
 */
function normalize(text: string): string {
  const collapsed = text.trim().toLowerCase().replace(/\s+/gu, ' ')
  return collapsed.endsWith('.') ? collapsed.slice(0, -1) : collapsed
}

/**
 * The two distinct U sub-kinds on the import path:
 *   - 'unresolved'  — a liability/indemnity cue appears in unsupported syntax;
 *     the operative evidence (actor/action/object/scope) is itself missing.
 *   - 'widerContext' — the exact supported sentence IS present (it has actor
 *     and action), but it is not the whole analyzed source: surrounding content
 *     (example/quote/condition/other paragraphs) leaves its standalone
 *     applicability unresolved. The caveat/harm copy here must NOT claim the
 *     actor/action is missing (Central review 2026-11-04).
 */
type UVariant = 'unresolved' | 'widerContext'

function keysFor(state: Lc03State, uVariant: UVariant = 'unresolved'): Lc03MessageKeys {
  // The ordinary import path never reaches 'W'; the general scope disclaimer
  // applies to every H/U/N result. The stronger synthetic-demonstration
  // disclaimer ('lc03.disclaimer.synthetic') is attached ONLY on the demo path.
  switch (state) {
    case 'H':
      return {
        label: 'lc03.label.harm',
        harm: 'lc03.harm.transfer',
        caveat: 'lc03.caveat.context',
        disclaimer: 'lc03.disclaimer.general',
      }
    case 'U':
      return uVariant === 'widerContext'
        ? {
            label: 'lc03.label.uncertain',
            harm: 'lc03.harm.widerContext',
            caveat: 'lc03.caveat.widerContext',
            disclaimer: 'lc03.disclaimer.general',
          }
        : {
            label: 'lc03.label.uncertain',
            harm: 'lc03.harm.unknown',
            caveat: 'lc03.caveat.unresolved',
            disclaimer: 'lc03.disclaimer.general',
          }
    default: // 'N' (no 'W' on this path)
      return {
        label: 'lc03.label.none',
        harm: 'lc03.harm.none',
        caveat: 'lc03.caveat.scopedRule',
        disclaimer: 'lc03.disclaimer.general',
      }
  }
}

function fail(
  errorCode: 'SPAN_OUT_OF_RANGE' | 'LITERAL_MISMATCH' | 'EMPTY_SOURCE' | 'HASH_MISMATCH',
  message: string,
): Lc03Result {
  return { ok: false, errorCode, message }
}

function isFiniteInt(n: number): boolean {
  return Number.isInteger(n) && Number.isFinite(n)
}

/**
 * Conservative completeness check for a POSITIVE (→ 'H') match only.
 *
 * Build013 task2 — STRICTER, mechanically provable rule. A matching normalized
 * string over a byte range does NOT prove the range is the whole operative
 * contract: examples, negation, exceptions or conditions ELSEWHERE in the same
 * source can change what the sentence means. A blank line is not proof either.
 *
 * So for this first narrow batch we only emit 'H' when the ENTIRE TRIMMED
 * SOURCE is exactly the supported paragraph — i.e. the supported sentence is
 * the only non-whitespace content of the document (leading/trailing whitespace
 * is allowed). Any matching positive that sits inside a LARGER source (another
 * paragraph, a quote/example wrapper, an inline condition, extra prose) is
 * conservatively downgraded to 'U' with an explicit unresolved-wider-context
 * reason — NOT because the sentence lacks an actor/action (it has them), but
 * because the wider context is unresolved.
 *
 * This is a TECHNICAL abstention safeguard, not a new legal threshold, and uses
 * no broad language understanding. It deliberately prefers a false 'U' over a
 * false 'H'. The exact isolated demo (source === the single sentence, possibly
 * with surrounding whitespace) still evaluates to 'H'. We also keep the
 * segmentation / offset round-trip membership check so a clipped subspan or a
 * wrong segment index can never reach 'H'. No global segmenter behaviour is
 * changed; segmentation is only read.
 *
 * Build013 task4a: the whole-source bound (`trimmedSource = source.text.trim()`)
 * is PRECOMPUTED ONCE per document by the document evaluator and passed in,
 * instead of being recomputed for every positive paragraph. On a large source
 * with many positive lines, re-trimming the entire document per positive
 * paragraph was still O(n·k); precomputing it once removes that remaining
 * quadratic factor (Central review).
 */
function positiveContextIsCompleteParagraph(
  source: SourceDocument,
  paragraph: ParagraphSpan,
  segments: readonly ParagraphSpan[],
  trimmedSource: string,
): boolean {
  const { index, start, end, text } = paragraph

  // (1) Must be an actual segmentation paragraph: same index, offsets and text.
  const seg = segments[index]
  if (
    !seg ||
    seg.start !== start ||
    seg.end !== end ||
    seg.text !== text ||
    source.text.slice(start, end) !== text
  ) {
    return false
  }

  // (2) The ENTIRE TRIMMED SOURCE must be exactly this supported paragraph.
  //     Whitespace around it is allowed; any other non-whitespace content in
  //     the source (extra paragraphs, example/quote framing, inline condition)
  //     leaves the wider context unresolved → not 'H'. `trimmedSource` is
  //     precomputed once per document (never re-trimmed per positive paragraph).
  return trimmedSource === text.trim()
}

/**
 * Pure classification core — given a source, ONE paragraph and the source's
 * ALREADY-COMPUTED segmentation, decide the LC03 state and build the evidence
 * record. This NEVER re-segments and NEVER re-hashes: the caller is responsible
 * for passing a validated hash (`recomputedHash`) and the genuine `segments`.
 *
 * This is the shared internal evaluator (Central review, Build013 task4): it is
 * used ONCE PER PARAGRAPH by the document-level classifier after a single
 * document-wide hash + segmentation, avoiding the previous quadratic cost
 * (re-segmenting the whole document inside every paragraph evaluation). It
 * assumes identity/range/literal validation has already passed for `paragraph`.
 *
 * It is NOT exported and has NO caller-trusted bypass of validation: the only
 * public entry points (evaluateLc03 single-paragraph, and the public document
 * evaluator evaluateLc03Document) each perform the full validation and compute
 * the hash/segmentation/whole-source bound themselves before calling this core.
 */
function classifyCore(
  source: SourceDocument,
  paragraph: ParagraphSpan,
  recomputedHash: string,
  segments: readonly ParagraphSpan[],
  trimmedSource: string,
): Lc03Evidence {
  const { start, end } = paragraph
  const norm = normalize(paragraph.text)
  const positive = POSITIVE.find((p) => p.text === norm)
  const negative = NEGATIVE.find((p) => p.text === norm)

  let state: Lc03State
  let sourceLanguage: 'es' | 'en' | 'unknown'
  let reasons: readonly string[]
  let uVariant: UVariant = 'unresolved'
  // Default operative span is the whole paragraph; the mechanism path may
  // return richer role-tagged spans (operative/context/exception) bound to the
  // ORIGINAL text, which we prefer when present.
  let spans: readonly Lc03Span[] = [
    { role: 'operative', start, end, literal: source.text.slice(start, end) },
  ]

  if (negative) {
    // Exact recognized negative template → supported N (no transfer).
    state = 'N'
    sourceLanguage = negative.lang
    reasons = ['matched-negative-template', 'no-transfer-under-this-rule']
  } else if (positive && positiveContextIsCompleteParagraph(source, paragraph, segments, trimmedSource)) {
    // Exact positive template AND the whole trimmed source is just this
    // sentence (the isolated synthetic demonstration / E07). Preserve the
    // original strict-H path for that clearly-supported isolated case.
    state = 'H'
    sourceLanguage = positive.lang
    reasons = ['matched-positive-template', 'explicit-provider-caused-transfer', 'whole-source-isolated']
  } else {
    // GENERAL PATH (grounded-utility): bounded mechanism evidence on the
    // ORIGINAL paragraph, so an explicit provider-caused transfer inside a
    // real multi-paragraph import can be H (ladder: review-02 LC03 row). The
    // mechanism never yields 'W'. It returns role-tagged original spans and
    // reads a BOUNDED context window (source + span end) for frame cues only.
    //
    // Segment-consistency guard: a candidate whose (index,start,end,text) is
    // NOT a genuine segmentation paragraph — a clipped subspan or a wrong
    // segment index with otherwise-valid offsets — can never reach a confident
    // H. Its standalone context is unresolved → U (wider context). This mirrors
    // the membership check the old whole-source guard performed, but without
    // the whole-source requirement.
    const seg = segments[paragraph.index]
    const isGenuineSegment =
      !!seg &&
      seg.start === start &&
      seg.end === end &&
      seg.text === paragraph.text &&
      source.text.slice(start, end) === paragraph.text

    const mech = evaluateLc03Mechanism(paragraph.text, start, source.text, end)
    if (!isGenuineSegment && mech.state === 'H') {
      // Downgrade an otherwise-H clip / wrong-index candidate to U, preserving
      // the mechanism spans as evidence (they still round-trip to the source).
      state = 'U'
      sourceLanguage = mech.sourceLanguage
      reasons = ['candidate-not-genuine-segment', 'wider-context-unresolved']
      uVariant = 'widerContext'
      spans = mech.spans
    } else {
      state = mech.state
      sourceLanguage = mech.sourceLanguage
      reasons = mech.reasons
      if (mech.spans.length > 0) {
        spans = mech.spans
      }
      if (mech.state === 'U') {
        // Distinguish the two U copy variants: an exact positive template that
        // is NOT the whole source keeps the "wider context" wording; a
        // mechanism U (cause undefined / carve-out unresolved / frame) uses the
        // appropriate wording.
        const frameU = mech.reasons.includes('wider-context-unresolved')
        uVariant = positive || frameU ? 'widerContext' : 'unresolved'
        if (positive) {
          reasons = ['positive-match-not-whole-trimmed-source', 'wider-context-unresolved']
        }
      } else if (mech.state === 'N' && mech.spans.length === 0) {
        // No transfer action at all: keep the scoped-N (not "safe") wording and
        // the whole-paragraph operative span already defaulted above.
        reasons = ['unrelated-to-this-rule', 'scoped-N-not-safe']
      }
    }
  }

  return {
    identity: IDENTITY,
    state,
    spans,
    source: { hash: recomputedHash, version: 'unknown', sourceLanguage },
    reasons,
    messages: keysFor(state, uVariant),
  }
}

/**
 * Validate ONE paragraph's identity/range/literal against the source. Returns
 * the matching validation error, or null when valid. Does NOT hash or segment —
 * callers supply those. Shared by both the single-paragraph and document paths.
 */
function validateParagraph(
  source: SourceDocument,
  paragraph: ParagraphSpan,
): Lc03ValidationError | null {
  const { index, start, end } = paragraph
  if (!isFiniteInt(index) || !isFiniteInt(start) || !isFiniteInt(end)) {
    return { ok: false, errorCode: 'SPAN_OUT_OF_RANGE', message: 'Span index/offsets must be finite integers.' }
  }
  if (index < 0 || start < 0 || end < start || end > source.text.length) {
    return { ok: false, errorCode: 'SPAN_OUT_OF_RANGE', message: 'Span offsets out of source bounds.' }
  }
  if (paragraph.text !== source.text.slice(start, end)) {
    return { ok: false, errorCode: 'LITERAL_MISMATCH', message: 'paragraph.text does not match source.text.slice(start, end).' }
  }
  return null
}

/**
 * Evaluate one paragraph against the LC03 bounded template batch.
 * Deterministic: depends only on (source, paragraph) — no Date.now()/random.
 * Async only because the SHA-256 identity check recomputes the digest.
 *
 * SINGLE-PARAGRAPH PUBLIC API: this keeps its OWN full validation (hash +
 * identity/range/literal + segmentation) so standalone callers (tests, the
 * synthetic-demo builder) are never required to pre-supply a validated hash or
 * segmentation. The document-level evaluator (evaluateLc03Document) validates
 * hash + segmentation + whole-source bound ONCE for the whole document and does
 * not expose any caller-trusted hash/segments entry point (Central review,
 * Build013 task4/task4a — avoids the previous per-paragraph re-segmentation that
 * was quadratic on large many-line inputs, with no forgeable bypass).
 */
export async function evaluateLc03(
  source: SourceDocument,
  paragraph: ParagraphSpan,
): Promise<Lc03Result> {
  // ── Identity & range validation ─────────────────────────────────────────
  if (source.text.length === 0) return fail('EMPTY_SOURCE', 'Source text is empty.')

  const paraError = validateParagraph(source, paragraph)
  if (paraError) return paraError

  const recomputed = await sha256Hex(source.text)
  if (recomputed !== source.hash) {
    return fail('HASH_MISMATCH', 'Recomputed SHA-256 does not match source.hash.')
  }

  // Segment ONCE here for the single-paragraph path, and precompute the
  // whole-source trimmed bound ONCE. The document path does both once per
  // document inside evaluateLc03Document.
  const segments = segmentParagraphs(source.text)
  const trimmedSource = source.text.trim()
  const evidence = classifyCore(source, paragraph, recomputed, segments, trimmedSource)
  return { ok: true, evidence }
}

/**
 * The validated per-paragraph outcome within a document evaluation: the genuine
 * ParagraphSpan paired with either its evidence or a typed validation error.
 */
export interface Lc03DocumentParagraphOutcome {
  readonly span: ParagraphSpan
  readonly result: Lc03Result
}

/** Successful document evaluation: recomputed hash + one outcome per genuine paragraph. */
export interface Lc03DocumentEvaluation {
  readonly ok: true
  /** SHA-256 recomputed from the whole source text and matched to source.hash. */
  readonly recomputedHash: string
  /** The genuine segmentation of the source (document order). */
  readonly segments: readonly ParagraphSpan[]
  /** One outcome per genuine paragraph, in document order. */
  readonly outcomes: readonly Lc03DocumentParagraphOutcome[]
}

/** Document-level failure before any per-paragraph outcome is produced. */
export interface Lc03DocumentEvaluationError {
  readonly ok: false
  readonly errorCode: 'EMPTY_SOURCE' | 'HASH_MISMATCH' | 'SEGMENTATION_MISMATCH'
  readonly message: string
}

export type Lc03DocumentEvaluationResult =
  | Lc03DocumentEvaluation
  | Lc03DocumentEvaluationError

/**
 * Private per-paragraph document core (Build013 task4a). NOT exported: there is
 * no public entry point that accepts a caller-trusted hash/segments as evidence
 * validation. It is called ONLY by evaluateLc03Document, which recomputes and
 * matches the hash, segments the source and computes the whole-source bound
 * ONCE before calling this for each genuine paragraph. It still runs
 * per-paragraph identity/range/literal validation so a tampered span surfaces
 * as a typed error rather than a finding with wrong evidence.
 */
function classifyDocumentParagraph(
  source: SourceDocument,
  paragraph: ParagraphSpan,
  recomputedHash: string,
  segments: readonly ParagraphSpan[],
  trimmedSource: string,
): Lc03Result {
  const paraError = validateParagraph(source, paragraph)
  if (paraError) return paraError
  const evidence = classifyCore(source, paragraph, recomputedHash, segments, trimmedSource)
  return { ok: true, evidence }
}

/**
 * PUBLIC document evaluator (Build013 task4a). This is the one and only
 * document entry point: it HASHES and SEGMENTS the source ONCE internally,
 * precomputes the whole-source trimmed bound ONCE, and returns one validated
 * outcome per genuine paragraph. There is NO exported function that accepts a
 * caller-supplied hash or segmentation as evidence validation, so an untyped
 * caller can never forge the byte binding (Central review).
 *
 * Validation performed here, once per document:
 *   • EMPTY_SOURCE when the source text is empty.
 *   • HASH_MISMATCH when the recomputed SHA-256 does not match source.hash
 *     (truthful code — never reported as EMPTY_SOURCE).
 *   • SEGMENTATION_MISMATCH when a caller supplies spans that are not the
 *     document's genuine segmentation (count or any index/offset/text differ).
 *     When `paragraphs` is omitted, the genuine segmentation is used directly.
 *
 * Deterministic: depends only on `source` (and its genuine segmentation).
 * Async only because the SHA-256 identity check is async. Never produces 'W'.
 */
export async function evaluateLc03Document(
  source: SourceDocument,
  paragraphs?: readonly ParagraphSpan[],
): Promise<Lc03DocumentEvaluationResult> {
  if (source.text.length === 0) {
    return { ok: false, errorCode: 'EMPTY_SOURCE', message: 'Source text is empty.' }
  }

  // Segment ONCE. If the caller supplied spans, they must exactly match the
  // genuine segmentation; otherwise we use the genuine segmentation directly.
  const segments = segmentParagraphs(source.text)
  if (paragraphs !== undefined) {
    if (paragraphs.length !== segments.length) {
      return {
        ok: false,
        errorCode: 'SEGMENTATION_MISMATCH',
        message: `Expected ${segments.length} genuine paragraphs, received ${paragraphs.length}.`,
      }
    }
    for (let i = 0; i < segments.length; i++) {
      const got = paragraphs[i]
      const want = segments[i]
      if (
        got.index !== want.index ||
        got.start !== want.start ||
        got.end !== want.end ||
        got.text !== want.text
      ) {
        return {
          ok: false,
          errorCode: 'SEGMENTATION_MISMATCH',
          message: `Paragraph ${i} does not match the document's genuine segmentation.`,
        }
      }
    }
  }

  // Recompute the document hash ONCE and match it against source.hash with a
  // TRUTHFUL HASH_MISMATCH code. This recomputed hash is authoritative and is
  // the one reported on the resulting evaluation; we never fall back to the
  // caller-supplied source.hash and describe it as validated.
  const recomputedHash = await sha256Hex(source.text)
  if (recomputedHash !== source.hash) {
    return {
      ok: false,
      errorCode: 'HASH_MISMATCH',
      message: 'Recomputed SHA-256 does not match source.hash.',
    }
  }

  // Precompute the whole-source trimmed bound ONCE (not per positive paragraph).
  const trimmedSource = source.text.trim()

  const outcomes: Lc03DocumentParagraphOutcome[] = segments.map((span) => ({
    span,
    result: classifyDocumentParagraph(source, span, recomputedHash, segments, trimmedSource),
  }))

  return { ok: true, recomputedHash, segments, outcomes }
}
