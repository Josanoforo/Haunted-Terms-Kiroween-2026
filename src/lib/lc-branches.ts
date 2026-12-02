/**
 * lc-branches.ts — Wave B generalized narrow import classifiers (LC01/LC02/LC05/LC06).
 *
 * Reuses the EXACT LC03 mechanism (whole-paragraph normalized templates; a
 * whole-trimmed-source positive guard that emits H only when the supported
 * sentence is the entire trimmed source, else downgrades to U 'widerContext';
 * liability/structure cues in unsupported syntax → U 'unresolved'; otherwise N)
 * without touching lc03.ts, so the LC03 journey is preserved verbatim.
 *
 * HARD BOUNDARY (LEGAL-STAGED-01 + review-02 DECISIONS-FOR-JONAS): the import
 * path can ONLY return H/U/N for these branches. 'W' is UNREACHABLE here — it
 * remains synthetic-demo-only and is NOT promoted for these branches pending
 * Jonás's recorded rule-batch approval. No fabricated applicability; evidence is
 * always the ORIGINAL literal span; the SHA-256 is recomputed and matched, never
 * caller-supplied. Legal bases are recorded for traceability only, never used as
 * proof the particular contract contains the clause.
 *
 * Message keys resolved to ES/EN in locale.ts:
 *   Labels (shared):  lc03.label.harm | lc03.label.uncertain | lc03.label.none
 *   Caveat (shared):  lc03.caveat.scopedRule | lc03.caveat.unresolved | lc03.caveat.widerContext
 *   Disclaimer:       lc03.disclaimer.general
 *   Harm (per branch): lcXX.harm.transfer | lcXX.harm.unknown | lcXX.harm.none | lcXX.harm.widerContext
 */

import type {
  LcBranchCategory,
  LcBranchEvidence,
  LcBranchResult,
  LcBranchRuleIdentity,
  Lc03MessageKeys,
  Lc03Span,
  Lc03ValidationError,
  ParagraphSpan,
  SourceDocument,
} from '../types'
import { sha256Hex } from './hash'
import { segmentParagraphs } from './segmentation'
import { evaluateExcludedLossCap, evaluateConditionalForum, evaluateChangeOfTerms } from './lc-branch-mechanism'
import type { BranchMechResult } from './lc-branch-mechanism'

/** Current Wave B branch rule/evidence-schema version (shared across the batch). */
export const LC_BRANCH_RULE_VERSION = 'lcbranch-waveb-h-ext-2026-11-06'

type Lang = 'es' | 'en'
interface Template { readonly text: string; readonly lang: Lang }
type UVariant = 'unresolved' | 'widerContext'

/**
 * Normalize for WHOLE-STRING template comparison only (identical rule to LC03):
 * trim, lowercase, collapse whitespace, drop a single trailing period. Never
 * used as evidence; evidence is always the original span.
 */
function normalize(text: string): string {
  const collapsed = text.trim().toLowerCase().replace(/\s+/gu, ' ')
  return collapsed.endsWith('.') ? collapsed.slice(0, -1) : collapsed
}

/**
 * A single Wave B branch definition. Legal basis is documentation/traceability
 * ONLY — it is never rendered as applicability to a specific contract.
 */
export interface BranchRule {
  readonly category: LcBranchCategory
  /** Stable rule id, e.g. 'LC01-unilateral-change'. */
  readonly rule: string
  /** LFPC provision id this narrow branch screens for (traceability only). */
  readonly legalBasis: string
  /** Branch-specific harm message key for an H result. */
  readonly harmKey: string
  /** Branch-specific harm message key for a U 'widerContext' result. */
  readonly widerContextHarmKey: string
  /** Exact whole-paragraph positive templates (→ H when whole trimmed source). */
  readonly positives: ReadonlyArray<Template>
  /** Exact whole-paragraph negative templates (→ N, supported & recognized). */
  readonly negatives: ReadonlyArray<Template>
  /** Cue regexes: presence in unsupported syntax → U 'unresolved'. */
  readonly cues: readonly RegExp[]
  /**
   * Optional bounded MECHANISM evaluator (grounded-utility H-extension). When
   * present and no exact template matched, it runs on the ORIGINAL paragraph and
   * can return H/U/N with role-tagged original spans — so an approved mechanism
   * (partial-liability cap/exclusion; conditional forum) can reach H inside a
   * real multi-paragraph document. Receives the full source for bounded context.
   * Only the two Jonás-approved branches set this.
   */
  readonly mechanism?: (text: string, base: number, source: string) => BranchMechResult
  /** Harm key for a mechanism H result (distinct from the whole-template harmKey). */
  readonly mechanismHarmKey?: string
  /** Harm key for a GROUNDED mechanism U result (accurate copy, not generic unknown). */
  readonly mechanismUHarmKey?: string
  /** Caveat key for a mechanism H result (mechanism-appropriate unknown, not the generic one). */
  readonly mechanismCaveatKey?: string
  /**
   * When true, a mechanism N with no spans is a genuine scoped-N (the mechanism
   * deliberately decided the bare keyword cue is not a surfaced finding); the
   * cue fallback is NOT applied. Used by LC01 so a keyword like "modificar" in a
   * definition no longer fabricates a vague "who/notice unknown" card.
   */
  readonly mechanismGroundsN?: boolean
}

function identityOf(rule: BranchRule): LcBranchRuleIdentity {
  return Object.freeze({ rule: rule.rule, category: rule.category, version: LC_BRANCH_RULE_VERSION })
}

/** Shared message-key selection, mirroring LC03's keysFor but with branch harm keys. */
function keysFor(rule: BranchRule, state: 'H' | 'U' | 'N', uVariant: UVariant): Lc03MessageKeys {
  switch (state) {
    case 'H':
      return { label: 'lc03.label.harm', harm: rule.harmKey, caveat: 'lc03.caveat.context', disclaimer: 'lc03.disclaimer.general' }
    case 'U':
      return uVariant === 'widerContext'
        ? { label: 'lc03.label.uncertain', harm: rule.widerContextHarmKey, caveat: 'lc03.caveat.widerContext', disclaimer: 'lc03.disclaimer.general' }
        : { label: 'lc03.label.uncertain', harm: `${keyPrefix(rule)}.harm.unknown`, caveat: 'lc03.caveat.unresolved', disclaimer: 'lc03.disclaimer.general' }
    default:
      return { label: 'lc03.label.none', harm: `${keyPrefix(rule)}.harm.none`, caveat: 'lc03.caveat.scopedRule', disclaimer: 'lc03.disclaimer.general' }
  }
}

function keyPrefix(rule: BranchRule): string {
  return rule.category.toLowerCase() // 'lc01' | 'lc02' | 'lc05' | 'lc06'
}

function isFiniteInt(n: number): boolean { return Number.isInteger(n) && Number.isFinite(n) }

function fail(errorCode: Lc03ValidationError['errorCode'], message: string): Lc03ValidationError {
  return { ok: false, errorCode, message }
}

function validateParagraph(source: SourceDocument, paragraph: ParagraphSpan): Lc03ValidationError | null {
  const { index, start, end } = paragraph
  if (!isFiniteInt(index) || !isFiniteInt(start) || !isFiniteInt(end)) {
    return fail('SPAN_OUT_OF_RANGE', 'Span index/offsets must be finite integers.')
  }
  if (index < 0 || start < 0 || end < start || end > source.text.length) {
    return fail('SPAN_OUT_OF_RANGE', 'Span offsets out of source bounds.')
  }
  if (paragraph.text !== source.text.slice(start, end)) {
    return fail('LITERAL_MISMATCH', 'paragraph.text does not match source.text.slice(start, end).')
  }
  return null
}

/**
 * Whole-trimmed-source positive guard (identical safeguard to LC03): H only when
 * the supported paragraph is the entire trimmed source; any larger surrounding
 * context downgrades to U 'widerContext'. Technical abstention safeguard, not a
 * legal threshold — prefers a false U over a false H.
 */
function positiveIsCompleteParagraph(
  source: SourceDocument,
  paragraph: ParagraphSpan,
  segments: readonly ParagraphSpan[],
  trimmedSource: string,
): boolean {
  const { index, start, end, text } = paragraph
  const seg = segments[index]
  if (!seg || seg.start !== start || seg.end !== end || seg.text !== text || source.text.slice(start, end) !== text) {
    return false
  }
  return trimmedSource === text.trim()
}

/** Pure classification core for ONE branch + ONE paragraph. Never returns W. */
function classifyBranchCore(
  rule: BranchRule,
  source: SourceDocument,
  paragraph: ParagraphSpan,
  recomputedHash: string,
  segments: readonly ParagraphSpan[],
  trimmedSource: string,
): LcBranchEvidence {
  const { start, end } = paragraph
  const norm = normalize(paragraph.text)
  const positive = rule.positives.find((p) => p.text === norm)
  const negative = rule.negatives.find((p) => p.text === norm)

  let state: 'H' | 'U' | 'N'
  let sourceLanguage: Lang | 'unknown'
  let reasons: readonly string[]
  let uVariant: UVariant = 'unresolved'
  // Default span is the whole paragraph; a mechanism H/U may supply richer
  // role-tagged original spans, which we prefer when present.
  let spans: readonly Lc03Span[] = [
    { role: 'operative', start, end, literal: source.text.slice(start, end) },
  ]
  // Harm key may be overridden by a mechanism H (partial-liability / forum copy).
  let mechanismHarm: string | null = null
  let mechanismCaveat: string | null = null

  if (positive) {
    if (positiveIsCompleteParagraph(source, paragraph, segments, trimmedSource)) {
      state = 'H'
      sourceLanguage = positive.lang
      reasons = ['matched-positive-template', `explicit-${rule.category}-mechanism`]
    } else {
      state = 'U'
      sourceLanguage = 'unknown'
      uVariant = 'widerContext'
      reasons = ['positive-match-not-whole-trimmed-source', 'wider-context-unresolved']
    }
  } else if (negative) {
    state = 'N'
    sourceLanguage = negative.lang
    reasons = ['matched-negative-template', `no-${rule.category}-mechanism-under-this-rule`]
  } else if (rule.mechanism) {
    // Bounded mechanism path (approved H-extension branches + the LC01
    // change-of-terms U-copy correction).
    const mech = rule.mechanism(paragraph.text, start, source.text)
    state = mech.state
    sourceLanguage = mech.sourceLanguage
    reasons = mech.reasons
    if (mech.spans.length > 0) spans = mech.spans
    if (mech.state === 'H' && rule.mechanismHarmKey) mechanismHarm = rule.mechanismHarmKey
    if (mech.state === 'H' && rule.mechanismCaveatKey) mechanismCaveat = rule.mechanismCaveatKey
    if (mech.state === 'U') {
      uVariant = 'widerContext'
      // A GROUNDED mechanism U (it resolved the actor/mechanism, e.g. LC01
      // change-of-terms) uses accurate copy that states what the text DOES say,
      // not the generic "cannot determine who/notice" unknown.
      if (rule.mechanismUHarmKey) mechanismHarm = rule.mechanismUHarmKey
    }
    if (mech.state === 'N' && mech.spans.length === 0) {
      // Mechanism found nothing groundable. For branches WITHOUT a grounding
      // mechanism for this clause we still fall back to the cue scan; but a
      // branch that defines a grounding mechanism (LC01) has deliberately
      // decided the bare cue is NOT a surfaced finding → keep scoped N.
      if (!rule.mechanismGroundsN && rule.cues.some((re) => re.test(norm))) {
        state = 'U'
        uVariant = 'unresolved'
        reasons = ['branch-cue-in-unsupported-syntax', 'actor-action-scope-unresolved']
      }
    }
  } else if (rule.cues.some((re) => re.test(norm))) {
    state = 'U'
    sourceLanguage = 'unknown'
    reasons = ['branch-cue-in-unsupported-syntax', 'actor-action-scope-unresolved']
  } else {
    state = 'N'
    sourceLanguage = 'unknown'
    reasons = ['unrelated-to-this-rule', 'scoped-N-not-safe']
  }

  const messages = keysFor(rule, state, uVariant)
  const finalMessages: Lc03MessageKeys = {
    ...messages,
    ...(mechanismHarm !== null ? { harm: mechanismHarm } : {}),
    ...(mechanismCaveat !== null ? { caveat: mechanismCaveat } : {}),
  }

  return {
    identity: identityOf(rule),
    state,
    spans,
    source: { hash: recomputedHash, version: 'unknown', sourceLanguage },
    reasons,
    messages: finalMessages,
  }
}

/**
 * Evaluate ONE paragraph against ONE branch. Full validation (hash + range +
 * literal + segmentation) performed here. Async only for the SHA-256 identity
 * check. Deterministic; never returns 'W'.
 */
export async function evaluateBranch(
  rule: BranchRule,
  source: SourceDocument,
  paragraph: ParagraphSpan,
): Promise<LcBranchResult> {
  if (source.text.length === 0) return fail('EMPTY_SOURCE', 'Source text is empty.')
  const paraError = validateParagraph(source, paragraph)
  if (paraError) return paraError
  const recomputed = await sha256Hex(source.text)
  if (recomputed !== source.hash) return fail('HASH_MISMATCH', 'Recomputed SHA-256 does not match source.hash.')
  const segments = segmentParagraphs(source.text)
  const trimmedSource = source.text.trim()
  const evidence = classifyBranchCore(rule, source, paragraph, recomputed, segments, trimmedSource)
  return { ok: true, evidence }
}

// ── Branch registry ─────────────────────────────────────────────────────────
// Positive/negative templates are SYNTHETIC fixtures authored for screening; the
// legalBasis fields are documentation only (LFPC provisions from review-02/SOURCES.md).

/** LC01 — provider unilateral change of terms (LFPC art. 85 / 90). */
export const LC01_UNILATERAL_CHANGE: BranchRule = {
  category: 'LC01',
  rule: 'LC01-unilateral-change',
  legalBasis: 'LFPC-85',
  harmKey: 'lc01.harm.unilateral',
  widerContextHarmKey: 'lc01.harm.widerContext',
  mechanism: evaluateChangeOfTerms,
  mechanismUHarmKey: 'lc01.harm.grounded',
  mechanismGroundsN: true,
  positives: [
    { lang: 'en', text: 'we may change these terms at any time at our sole discretion without notice and your continued use means acceptance.' },
    { lang: 'es', text: 'podemos cambiar estos términos en cualquier momento a nuestra entera discreción sin aviso y su uso continuo implica aceptación.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  negatives: [
    { lang: 'en', text: 'we may change these terms only with thirty days prior notice and you may cancel before the change takes effect.' },
    { lang: 'es', text: 'solo podemos cambiar estos términos con treinta días de aviso previo y usted puede cancelar antes de que el cambio surta efecto.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  cues: [/\bmodif/, /\bchange(s)?\b/, /\bcambi/, /\bdiscretion/, /\bdiscreci[oó]n/, /\bunilateral/, /\bat any time\b/, /\ben cualquier momento\b/],
}

/** LC02 — provider release/limitation of civil liability (LFPC art. 90). */
export const LC02_LIABILITY_RELEASE: BranchRule = {
  category: 'LC02',
  rule: 'LC02-liability-release',
  legalBasis: 'LFPC-90',
  harmKey: 'lc02.harm.release',
  widerContextHarmKey: 'lc02.harm.widerContext',
  mechanism: evaluateExcludedLossCap,
  mechanismHarmKey: 'lc02.harm.partialCap',
  mechanismCaveatKey: 'lc02.caveat.cap',
  positives: [
    { lang: 'en', text: 'the provider shall not be liable for any damages of any kind arising from the service under any circumstances.' },
    { lang: 'es', text: 'el proveedor no será responsable por daños de ningún tipo derivados del servicio bajo ninguna circunstancia.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  negatives: [
    { lang: 'en', text: 'the provider remains liable for damages caused by its own negligence as required by law.' },
    { lang: 'es', text: 'el proveedor seguirá siendo responsable por los daños causados por su propia negligencia conforme a la ley.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  cues: [/\bnot be liable\b/, /\bno será responsable\b/, /\bexclude(s)? (all )?liabilit/, /\bexcluye.*responsabilidad/, /\blimitation of liabilit/, /\blimitaci[oó]n de responsabilidad/, /\bliabilit/, /\bindemnif/, /\bindemniz/, /\bresponsabilidad/, /\bexim/, /\bdeslind/],
}

/** LC05 — formalities gating the procedence of legal actions (LFPC art. 90 V). */
export const LC05_ACTION_FORMALITIES: BranchRule = {
  category: 'LC05',
  rule: 'LC05-action-formalities',
  legalBasis: 'LFPC-90-V',
  harmKey: 'lc05.harm.formalities',
  widerContextHarmKey: 'lc05.harm.widerContext',
  positives: [
    { lang: 'en', text: 'before bringing any legal action you must first complete a mandatory internal procedure as a condition of its procedence.' },
    { lang: 'es', text: 'antes de ejercer cualquier acción legal usted deberá agotar un procedimiento interno obligatorio como condición de su procedencia.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  negatives: [
    { lang: 'en', text: 'you may bring a legal action at any time without any prior internal procedure.' },
    { lang: 'es', text: 'usted puede ejercer una acción legal en cualquier momento sin ningún procedimiento interno previo.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  cues: [/\bprocedence\b/, /\bprocedencia\b/, /\bformalit/, /\bformalidad/, /\bprerequisite\b/, /\brequisito previo\b/, /\bcondition of\b/, /\bcondici[oó]n de\b/, /\blegal action\b/, /\bacci[oó]n legal\b/],
}

/** LC06 — named waiver of a specific LFPC right (LFPC art. 90 / 1). */
export const LC06_NAMED_LFPC_WAIVER: BranchRule = {
  category: 'LC06',
  rule: 'LC06-named-lfpc-waiver',
  legalBasis: 'LFPC-90',
  harmKey: 'lc06.harm.waiver',
  widerContextHarmKey: 'lc06.harm.widerContext',
  mechanism: evaluateConditionalForum,
  mechanismHarmKey: 'lc06.harm.forum',
  mechanismCaveatKey: 'lc06.caveat.forum',
  positives: [
    { lang: 'en', text: 'you expressly waive the rights granted to you by the federal consumer protection law.' },
    { lang: 'es', text: 'usted renuncia expresamente a los derechos que le otorga la ley federal de protección al consumidor.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  negatives: [
    { lang: 'en', text: 'nothing in these terms waives any right granted to you by the federal consumer protection law.' },
    { lang: 'es', text: 'nada en estos términos renuncia a ningún derecho que le otorga la ley federal de protección al consumidor.' },
  ].map((t) => ({ text: normalize(t.text), lang: t.lang as Lang })),
  cues: [/\bwaive(s|r)?\b/, /\brenunci/, /\bconsumer protection law\b/, /\bley federal de protecci[oó]n al consumidor\b/, /\blfpc\b/, /\bforgo\b/],
}

/** All Wave B branch rules, in taxonomy order. */
export const WAVE_B_BRANCHES: readonly BranchRule[] = [
  LC01_UNILATERAL_CHANGE,
  LC02_LIABILITY_RELEASE,
  LC05_ACTION_FORMALITIES,
  LC06_NAMED_LFPC_WAIVER,
]

/** Lookup a branch rule by category. */
export function branchByCategory(category: LcBranchCategory): BranchRule {
  const r = WAVE_B_BRANCHES.find((b) => b.category === category)
  if (!r) throw new Error(`unknown branch category: ${category}`)
  return r
}
