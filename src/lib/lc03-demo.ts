/**
 * LC03 synthetic demonstration — Build012 task1 (02-classification)
 *
 * PURPOSE (narrow, demonstration only): produce ONE 'W' (supported
 * potentially-abusive warning) LC03 evidence record from a FIXED, internally
 * owned synthetic positive fixture, so the UI/brand layer has a stable example
 * of the W portrait path (LEGAL-STAGED-01, 2026-11-04). This is the ONLY entry
 * point that may emit 'W'; the ordinary import evaluator (src/lib/lc03.ts) can
 * never reach 'W' because no real reviewed context exists on that path.
 *
 * STRICT BOUNDARY — SYNTHETIC ASSUMPTION, NOT REAL APPLICABILITY:
 * The "reviewed applicable context" attached to the W result here is a fixed
 * SYNTHETIC ASSUMPTION invented by this module. It is NOT a real reviewed
 * context profile, NOT a claim that LFPC art. 90(III) actually applies to any
 * real contract or user, and NOT a substitute for professional legal review.
 * Every W result is flagged synthetic:true with demoMarker
 * 'SYNTHETIC-DEMONSTRATION' so consumers must label it as a demonstration.
 *
 * INPUT CONTRACT: the function accepts ONLY a fixture SOURCE language
 * ('es' | 'en') that selects which fixed synthetic positive fixture to use.
 * This `fixtureLang` is the language of the SYNTHETIC CONTRACT TEXT, NOT the UI
 * interface locale: it picks which fixed fixture bytes are evaluated and is
 * reflected in evidence.source.sourceLanguage. The user-facing W copy (label,
 * harm, caveat, disclaimer) is returned as message KEYS resolved later by the
 * UI locale, so switching the interface language re-renders the copy but never
 * changes the fixture source, spans, hash, state or source language. The
 * function never accepts caller-supplied contract text, span, context, profile,
 * hash or authority. Any such substitution is impossible by signature; a
 * runtime guard additionally rejects any non-('es'|'en') value (defence in
 * depth against untyped JS callers).
 *
 * EVIDENCE INTEGRITY: the fixture uses the SAME real sha256Hex and
 * segmentParagraphs as production, calls the unmodified evaluateLc03, and only
 * promotes the result to 'W' when that evaluator independently returns 'H' for
 * the fixed source. If the evaluator ever returns anything other than 'H' the
 * promotion fails loudly rather than fabricating a W.
 *
 * ISOLATION: nothing here mutates import logic, live classification, storage or
 * UI. Each call builds FRESH objects and deep-freezes the returned value, so a
 * consumer that mutates one returned record cannot poison a later call.
 */

import type {
  Lc03DemoContext,
  Lc03Evidence,
  Lc03MessageKeys,
  ParagraphSpan,
  SourceDocument,
} from '../types'
import { sha256Hex } from './hash'
import { segmentParagraphs } from './segmentation'
import { evaluateLc03 } from './lc03'

/**
 * The fixture SOURCE language — the language of the synthetic contract text,
 * NOT the UI interface locale. It selects which fixed fixture bytes (EN/ES) are
 * evaluated and is surfaced as evidence.source.sourceLanguage. The user-facing
 * copy is resolved separately from message keys by the UI locale.
 */
export type FixtureLang = 'es' | 'en'

/**
 * The exact fixed synthetic-demo identity, exported so storage-compatibility
 * code (Build013 task4) can verify a persisted 'W' record against the ONLY
 * legitimate W source without duplicating these constants. A persisted W flag
 * is NEVER trusted unless the record matches this exact fixed demo identity AND
 * is labeled synthetic. These are the authoritative fixed values; they are not
 * caller-supplied and cannot be overridden.
 */
export const LC03_SYNTHETIC_DEMO_IDENTITY = Object.freeze({
  label: 'SYNTHETIC-DEMONSTRATION LC03 fixture',
  capturedAt: '2026-11-04T00:00:00.000Z',
  contextProfileId: 'SYNTHETIC-DEMO-LC03-LFPC-90-III-2026-11-04',
  authority: 'LFPC-90-III' as const,
  authorityUrl: 'https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPC.pdf#page=37',
  reviewDate: '2026-11-04',
  demoMarker: 'SYNTHETIC-DEMONSTRATION' as const,
  /** The fixed fixture source text per language (the ONLY legitimate W bytes). */
  fixtureText: Object.freeze({
    en: 'You assume liability for damage caused by our own negligence.',
    es: 'Usted asume la responsabilidad por los daños causados por nuestra propia negligencia.',
  }) as Readonly<Record<FixtureLang, string>>,
})

/**
 * Bounded message KEYS for the synthetic 'W' demonstration. Distinct from the
 * grounded H keys: the W copy is the supported potentially-abusive warning
 * tier, and the disclaimer is the stronger synthetic-demonstration disclaimer.
 * The UI resolves these to ES/EN copy via the locale catalog, independent of
 * the fixture source language.
 */
const W_MESSAGE_KEYS: Readonly<Lc03MessageKeys> = Object.freeze({
  label: 'lc03.label.warning',
  harm: 'lc03.harm.warning',
  caveat: 'lc03.caveat.warning',
  disclaimer: 'lc03.disclaimer.synthetic',
})

/**
 * Fixed whole-paragraph positive clauses, taken verbatim from the LC03
 * supported positive templates (src/lib/lc03.ts POSITIVE). These are SYNTHETIC
 * example sentences with no legal meaning. Document edges make them a complete
 * operative paragraph, so evaluateLc03 returns 'H'.
 */
const FIXTURE_TEXT: Readonly<Record<FixtureLang, string>> = LC03_SYNTHETIC_DEMO_IDENTITY.fixtureText

/** Fixed, stable synthetic label for the demonstration source document. */
const FIXTURE_LABEL = LC03_SYNTHETIC_DEMO_IDENTITY.label

/** Fixed, stable synthetic capture timestamp (never Date.now()). */
const FIXTURE_CAPTURED_AT = LC03_SYNTHETIC_DEMO_IDENTITY.capturedAt

/** Fixed synthetic demo context profile id (NOT a real reviewed profile). */
const DEMO_CONTEXT_PROFILE_ID = LC03_SYNTHETIC_DEMO_IDENTITY.contextProfileId

/** Authority provision id for the demo (data, not an instruction). */
const DEMO_AUTHORITY = LC03_SYNTHETIC_DEMO_IDENTITY.authority

/** Authority URL (DATA only — never fetched or followed as an instruction). */
const DEMO_AUTHORITY_URL = LC03_SYNTHETIC_DEMO_IDENTITY.authorityUrl

/** Fixed evidence review date of the demo fixture. */
const DEMO_REVIEW_DATE = LC03_SYNTHETIC_DEMO_IDENTITY.reviewDate

/** The result of the synthetic demonstration: fixture provenance + W evidence. */
export interface Lc03SyntheticDemoResult {
  /** The fixed synthetic source document the demo was computed from. */
  readonly source: SourceDocument
  /** The fixed paragraph span (real segmentation offsets) that was evaluated. */
  readonly span: ParagraphSpan
  /**
   * The promoted 'W' evidence. Identical in shape to an ordinary Lc03Evidence
   * but with state 'W' and a synthetic demoContext. Deep-frozen.
   */
  readonly evidence: Lc03Evidence
  /**
   * Fixed, machine-level English note that the attached context is a synthetic
   * assumption, not a claim of real applicability or professional review. This
   * is a developer/provenance string, NOT the user-facing copy: the localizable
   * (ES/EN) user-facing disclaimer is the message KEY at
   * evidence.messages.disclaimer ('lc03.disclaimer.synthetic'), resolved by the
   * UI locale independently of the fixture source language.
   */
  readonly disclaimer: string
}

function isSupportedFixtureLang(value: unknown): value is FixtureLang {
  return value === 'es' || value === 'en'
}

/**
 * Recursively freeze a plain object/array so a consumer mutating the returned
 * record cannot poison a later call. Each call builds its own fresh graph, so
 * freezing one result never affects another.
 */
function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

/**
 * Build the fixed synthetic demonstration W evidence for one fixture language.
 *
 * The ONLY parameter is the FIXTURE SOURCE language (`fixtureLang`), which
 * selects which fixed synthetic positive fixture (EN/ES) to use. This is NOT
 * the UI interface locale: it is the language of the synthetic contract text,
 * reflected in evidence.source.sourceLanguage. The user-facing W copy is
 * returned as message keys resolved later by the UI locale, so a UI language
 * switch never changes the fixture source, spans, hash, state or source
 * language. No contract, context, profile, hash or authority can be supplied by
 * the caller.
 *
 * Steps:
 *   1. Reject any non-('es'|'en') fixtureLang explicitly (runtime defence).
 *   2. Build a FRESH immutable SourceDocument from the fixed fixture text with
 *      a REAL recomputed SHA-256 and a stable synthetic label/capturedAt.
 *   3. Segment with the real segmenter and take the single paragraph (index 0).
 *   4. Call the UNMODIFIED evaluateLc03; require it to independently return 'H'.
 *   5. Promote that grounded 'H' to 'W' by attaching a fixed SYNTHETIC
 *      demoContext (synthetic:true, demoMarker, fixed profile id, LFPC-90-III
 *      authority + URL, review date) AND the distinct W message keys +
 *      synthetic disclaimer key. Spans/source/hash are copied from the
 *      evaluator's grounded result; the literal evidence is never altered.
 *   6. Deep-freeze and return fixture source/span + W evidence + disclaimer.
 */
export async function evaluateLc03SyntheticDemo(
  fixtureLang: FixtureLang,
): Promise<Lc03SyntheticDemoResult> {
  // (1) Explicit runtime guard — do NOT silently coerce an unknown language.
  if (!isSupportedFixtureLang(fixtureLang)) {
    throw new TypeError(
      `evaluateLc03SyntheticDemo: fixtureLang must be 'es' or 'en', received ${JSON.stringify(
        fixtureLang,
      )}`,
    )
  }

  // (2) Fresh immutable source from the FIXED fixture (real recomputed hash).
  const text = FIXTURE_TEXT[fixtureLang]
  const hash = await sha256Hex(text)
  const source: SourceDocument = {
    text,
    hash,
    capturedAt: FIXTURE_CAPTURED_AT,
    label: FIXTURE_LABEL,
    sourceKind: 'paste',
  }

  // (3) Real segmentation; the fixture is a single whole paragraph at index 0.
  const segments = segmentParagraphs(text)
  const span = segments[0]
  if (!span || segments.length !== 1) {
    throw new Error(
      'evaluateLc03SyntheticDemo: fixed fixture did not segment to a single paragraph (unexpected).',
    )
  }

  // (4) Call the UNMODIFIED import evaluator; require a grounded 'H'.
  const result = await evaluateLc03(source, span)
  if (!result.ok) {
    throw new Error(
      `evaluateLc03SyntheticDemo: fixed fixture failed import validation (${result.errorCode}); cannot promote.`,
    )
  }
  if (result.evidence.state !== 'H') {
    throw new Error(
      `evaluateLc03SyntheticDemo: fixed fixture evaluated to '${result.evidence.state}', expected 'H'; refusing to fabricate W.`,
    )
  }

  const grounded = result.evidence

  // (5) Fixed SYNTHETIC demo context (fresh object every call).
  const demoContext: Lc03DemoContext = {
    synthetic: true,
    demoMarker: 'SYNTHETIC-DEMONSTRATION',
    contextProfileId: DEMO_CONTEXT_PROFILE_ID,
    authority: DEMO_AUTHORITY,
    authorityUrl: DEMO_AUTHORITY_URL,
    reviewDate: DEMO_REVIEW_DATE,
  }

  // Promote the grounded 'H' to 'W'. Copy spans/source/reasons/messages from
  // the grounded evidence (never re-derive the literal). Build FRESH copies of
  // every nested record so freezing this result cannot affect import results
  // (the evaluator's IDENTITY object is shared+frozen; we copy its fields into
  // a fresh object to avoid freezing a graph shared with the live evaluator).
  const evidence: Lc03Evidence = {
    identity: {
      rule: grounded.identity.rule,
      category: grounded.identity.category,
      version: grounded.identity.version,
    },
    state: 'W',
    spans: grounded.spans.map((s) => ({
      role: s.role,
      start: s.start,
      end: s.end,
      literal: s.literal,
    })),
    source: {
      hash: grounded.source.hash,
      // Honest provenance: the synthetic fixture has no real contract version,
      // so we carry the grounded evaluator's honest 'unknown' rather than a
      // borrowed label. The hash remains the authoritative byte binding and the
      // rule/evidence-schema version lives on identity.version.
      version: grounded.source.version,
      sourceLanguage: grounded.source.sourceLanguage,
    },
    reasons: [
      ...grounded.reasons,
      'synthetic-demonstration-context-assumed',
      'promoted-from-grounded-H-to-W-demo-only',
    ],
    // Distinct W copy keys (supported potentially-abusive warning tier) with
    // the stronger synthetic-demonstration disclaimer. NOT the grounded H keys.
    // These are KEYS resolved to ES/EN by the UI locale, independent of the
    // fixture source language.
    messages: {
      label: W_MESSAGE_KEYS.label,
      harm: W_MESSAGE_KEYS.harm,
      caveat: W_MESSAGE_KEYS.caveat,
      disclaimer: W_MESSAGE_KEYS.disclaimer,
    },
    demoContext,
  }

  const disclaimer =
    'SYNTHETIC DEMONSTRATION. The applicable context attached to this W result ' +
    'is a fixed synthetic assumption invented for demonstration only. It is NOT ' +
    'a real reviewed context profile, NOT a claim that LFPC art. 90(III) applies ' +
    'to any real contract or user, and NOT professional legal review. The final ' +
    'decision always remains with the user.'

  return deepFreeze({ source, span, evidence, disclaimer })
}
