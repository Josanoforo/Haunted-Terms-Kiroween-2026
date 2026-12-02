/**
 * findings.ts — Wave C closing-findings aggregation (C1).
 *
 * Given a document's LC03 per-paragraph classification plus the Wave B branch
 * findings, produce a flat, document-ordered list of findings for the closing
 * view. Boundaries (WAVE-C-01 / LEGAL-STAGED-01):
 *  - Document order is NEUTRAL presentation, never a severity ranking.
 *  - Show UP TO FIVE in the "primary" slice but ALWAYS keep access to ALL.
 *  - Honest zero/fewer: fewer than four (or zero) is reported truthfully; "no
 *    finding" never means safe.
 *  - 'N' (no supported concern under a rule) is NOT a finding to surface.
 *  - Selection/among-five never changes classification or portrait eligibility.
 *  - W stays synthetic-demo-only; imports are H/U only (unchanged).
 */
import type {
  Lc03DocumentClassification,
  Lc03State,
  LcBranchCategory,
  LcBranchEvidence,
} from '../types'

export const MAX_PRIMARY_FINDINGS = 5

/** One aggregated finding for the closing view (anchor + resolved message keys). */
export interface AggregatedFinding {
  /** Stable id within the document. For rules findings `${source}:${paragraphIndex}`;
   *  for model findings the model finding id (A7). */
  readonly id: string
  readonly paragraphIndex: number
  /**
   * Rules path only: 'lc03' primary evidence, or a Wave B branch category.
   * A7 (1.6a): model findings carry NO source — they are not rules evidence.
   */
  readonly source?: 'lc03' | LcBranchCategory
  /**
   * Rules evidence state (H/U/N/W). A7 (1.6a): model findings carry NO state —
   * H/U is a rules concept, never a model severity. The model badge is keyed off
   * `kind` + `observationType`.
   */
  readonly state?: Lc03State
  /**
   * A7 (Addendum A item 7): whether this finding came from the rules pre-screen
   * or the model analysis. Badge/label derive from `kind` (+ `observationType`
   * for model); `state` (H/U) is meaningful for RULES findings only. On the
   * model path `kind:'model'`, `source` stays a nominal 'lc03' for id
   * compatibility but the rules label keys / H-U derivation / ruleDrift are NOT
   * applied.
   */
  readonly kind?: 'rules' | 'model'
  /** Model observation type (model path only), carried unchanged for the badge. */
  readonly observationType?: 'practical-disadvantage' | 'potentially-abusive'
  /**
   * A4 (anchoring once in the adapter): offset anchor of this finding's literal
   * against the document paragraphs, or null when it could not be located. The
   * reading screen reads this instead of recomputing offsets. Model path only.
   */
  readonly anchor?: { readonly paragraphIndex: number; readonly start: number; readonly end: number } | null
  /** Catalog message keys (resolved by the UI in the active locale). */
  readonly labelKey: string
  /** The possible consequence ("what this could make you lose/pay/do"). */
  readonly harmKey: string
  /** What is unresolved and why (the precise unknown; never implies harm). */
  readonly caveatKey: string
  /** The exact literal operative span for this finding (the SUPPORT; never translated). */
  readonly literal: string
  /**
   * The exact literal of the material QUALIFICATION / exception that narrows or
   * conditions this finding (e.g. a savings carve-out "except where prohibited
   * by law"), when the evidence carries an 'exception' span. Never translated;
   * round-trips to the source. Undefined when there is no material exception.
   */
  readonly exceptionLiteral?: string
  /**
   * The exact literal of a supporting CONTEXT span (e.g. the causation limb
   * that makes a transfer provider-caused), when present. Never translated.
   * This lets the reader see WHY the consequence is grounded, beside the
   * operative literal. Undefined when no distinct context span exists.
   */
  readonly contextLiteral?: string
  /** Category label key for a branch finding (undefined for lc03 primary). */
  readonly categoryKey?: string
  /**
   * True when this finding resolved a CONCRETE mechanism (an operative
   * proposition: a transfer/cap/forum/change clause with bound spans), false
   * when it is only a bare KEYWORD-CUE hit in unsupported syntax (a term like
   * "modificar"/"responsabilidad" appearing in a definition, heading or
   * unrelated sentence with no resolved actor/action/scope). Used ONLY to keep
   * keyword-noise cards from crowding grounded findings out of the up-to-five
   * primary slice; it is NOT a severity score and does not change state,
   * classification, document order within a tier, or access-to-all.
   */
  readonly grounded: boolean
  /**
   * INLINE already-resolved text (active locale), used by the LLM-reader path
   * instead of catalog keys. When present, the UI renders these strings
   * directly (the model produced free bilingual prose, not catalog keys). The
   * `literal`/`exceptionLiteral`/`contextLiteral` quotes remain verbatim source.
   * When absent, the rules-path catalog keys are used as before.
   */
  readonly inline?: {
    readonly category: string
    readonly stateLabel: string
    readonly consequence: string
    readonly caveat: string
    /** Optional extra labeled lines (accepting party, conditions, cross-refs). */
    readonly party?: string
    readonly conditions?: string
    readonly crossReferences?: readonly string[]
    /** Honest origin + real location label (LLM path): shown instead of a fake
     *  internal clause ordinal (SECOND-PASS gap 3). */
    readonly originLabel?: string
    readonly locationLabel?: string
    /**
     * Presentation-truth 1b: the model-analysis path sets this so the UI/export
     * render ONE neutral badge style for every model finding (no colour/border
     * that reads as a ranking), independent of the internal H/U `state`.
     */
    readonly modelBadge?: boolean
    /**
     * FULL-ANALYSIS-01 (all optional, LLM path): a HEDGED legal-applicability
     * qualification kept separate from the source facts; any benefit/mitigation
     * the document itself provides; and cross-clause related passages (each a
     * VERBATIM quote plus a localized role label). These carry the full
     * analysis into the card/export; they never replace the verbatim literal.
     */
    readonly legalQualification?: string
    /**
     * Presentation-truth (outcome 1 / Legal note item 1): a FIXED hedge line for
     * the model-analysis path, from the catalog (not the model). Shown on every
     * model-path card and export so the "observation, not a legal conclusion"
     * caveat never depends on the model filling legalQualification.
     */
    readonly hedge?: string
    readonly benefitsOrAlternatives?: string
    /**
     * Comprehension wave (COMPREHENSION-01, all optional, LLM path): a
     * plain-language restatement ("what this means for you") and a clearly
     * illustrative example. Both are EXPLANATION prose, not verbatim quotes and
     * not claims about the user's actual circumstances; they never replace the
     * literal evidence.
     */
    readonly plainLanguage?: string
    readonly illustrativeExample?: string
    readonly relatedPassages?: readonly { readonly literal: string; readonly role: string }[]
    /**
     * 2.7 / DF-10: set when the runtime banned-phrase guard found at least one
     * hit in this finding's user-visible model fields. The card shows one fixed
     * line (model.wordingNotice); model text is never rewritten or hidden.
     * `bannedHits` lists each hit (field, locale, phrase, hedged) for metadata.
     */
    readonly modelWordingNotice?: boolean
    readonly bannedHits?: readonly { readonly field: string; readonly locale: 'es' | 'en'; readonly phrase: string; readonly hedged: boolean }[]
  }
}

/**
 * A finding is GROUNDED when it resolved a CONCRETE mechanism — a positive
 * proposition with bound operative elements — rather than merely noting that a
 * keyword appeared in unsupported syntax. The abstention markers
 * `*-cue-in-unsupported-syntax`, `actor-action-scope-unresolved`,
 * `provider-causation-not-established` and `mechanism-material-element-unresolved`
 * indicate NOTHING concrete was resolved (a "responsabilidad"/"modificar"
 * keyword on a definition, heading or generic sentence). A finding is grounded
 * only if it also carries a CONCRETE-RESOLUTION marker: an explicit mechanism,
 * a matched template, a resolved cause/limb, a cap/exclusion or forum
 * designation, a defeating route/exception, or a resolved wider-context.
 *
 * Used ONLY to keep keyword-noise from crowding grounded findings out of the
 * up-to-five primary slice. NOT a severity score; does not change state,
 * classification, document order within a tier, or access-to-all.
 */
function isGrounded(reasons: readonly string[]): boolean {
  const CONCRETE_RESOLUTION = [
    'explicit-provider-caused-transfer',
    'cause-is-provider-caused',
    'cause-is-user-only',
    'mixed-causation-provider-limb-separable',
    'matched-positive-template',
    'matched-negative-template',
    'explicit-LC02-partial-liability-mechanism',
    'recovery-cap-amount-or-basis',
    'excluded-loss-categories',
    'applicable-limit-region-or-publisher-dependent',
    'explicit-LC06-forum-designation',
    'exclusive-court-designation-present',
    'explicit-consumer-or-route-exception-unresolved',
    'cause-undefined-any-claim',
    'narrowing-savings-carveout-attached',
    'explicit-defeating-reference-elsewhere',
    'provider-cause-present-but-non-operative-frame',
    'positive-match-not-whole-trimmed-source',
    'grounded-change-of-terms-actor',
    'provider-may-change-terms',
  ]
  const ABSTENTION_ONLY = [
    'branch-cue-in-unsupported-syntax',
    'liability-cue-in-unsupported-syntax',
    'actor-action-scope-unresolved',
    'provider-causation-not-established',
    'mechanism-material-element-unresolved',
  ]
  const concrete = reasons.some((r) => CONCRETE_RESOLUTION.includes(r))
  const abstentionOnly = reasons.some((r) => ABSTENTION_ONLY.includes(r))
  // Grounded when a concrete mechanism was resolved; a bare abstention (cue +
  // unresolved markers, no concrete resolution) is keyword-only noise.
  return concrete || !abstentionOnly
}

/**
 * Mechanism-aware category key for a branch finding. The two approved
 * H-extension mechanisms reuse the LC02/LC06 category internally but must NOT
 * display the total-release or named-waiver label (a wrong legal tier). A forum
 * designation shows the forum label; a partial cap/exclusion shows the
 * partial-limitation label. Shared by the findings screen AND the reading
 * screen so inline notes and findings cards agree (Opus priority 2).
 */
export function branchCategoryKey(category: string, reasons: readonly string[]): string {
  const isForumMech = reasons.some((r) => r.includes('forum-designation') || r.includes('exclusive-court'))
  const isCapMech = reasons.some((r) => r.includes('partial-liability-mechanism') || r.includes('recovery-cap') || r.includes('excluded-loss'))
  if (isForumMech) return 'taxonomy.lc06.forum'
  if (isCapMech) return 'taxonomy.lc02.cap'
  return `taxonomy.${category.toLowerCase()}`
}

/** States that constitute a surfaced finding (N is never surfaced; W only via demo). */
function isFindingState(state: Lc03State): boolean {
  return state === 'W' || state === 'H' || state === 'U'
}

/**
 * Pull the role-tagged literals (support / qualification / grounding context)
 * from a finding's spans. The operative span is the SUPPORT; an 'exception'
 * span is the material QUALIFICATION; a distinct 'context' span (not equal to
 * the operative literal) is the grounding context. All are the exact original
 * literals and are never translated. Deterministic: first match per role.
 */
function roleLiterals(
  spans: readonly { readonly role: string; readonly literal: string }[],
  fallbackLiteral: string,
): { operative: string; exception?: string; context?: string } {
  const op = spans.find((s) => s.role === 'operative') ?? spans[0]
  const operative = op ? op.literal : fallbackLiteral
  const exception = spans.find((s) => s.role === 'exception')?.literal
  const context = spans.find((s) => s.role === 'context' && s.literal !== operative)?.literal
  return {
    operative,
    ...(exception !== undefined ? { exception } : {}),
    ...(context !== undefined ? { context } : {}),
  }
}

/**
 * A surfaced finding is NON-OPERATIVE NOISE when it is only a keyword-cue hit
 * (not grounded) AND its supporting literal is not an operative clause: a bare
 * section heading ("5. MODIFICACIÓN:", "Resumen de Cambios"), a single word or
 * very short fragment ("indemnizará", "renuncia de responsabilidad"), a URL
 * fragment, or a glossary definition entry. These produce false topic cards
 * where no operative mechanism exists (Opus evaluation priority 5: 37 of 218).
 * A GROUNDED finding (resolved mechanism) is never treated as noise, and a
 * cue-only U on a real operative sentence is kept (it can be a genuine
 * abstention). Deterministic; depends only on the literal + grounded flag.
 */
function isNonOperativeNoise(literal: string, grounded: boolean): boolean {
  if (grounded) return false
  const t = literal.trim()
  // Single word or very short fragment (no sentence): e.g. "indemnizará".
  const wordCount = t.split(/\s+/).filter(Boolean).length
  if (t.length < 25 || wordCount <= 3) return true
  // Bare heading: short line ending with a colon, or a numbered/section heading
  // with no sentence punctuation and no finite clause.
  if (/^[\s\S]{0,60}:$/.test(t) && !/[.;]/.test(t)) return true
  if (/^\s*\d+(\.\d+)*[.\)]?\s+[\p{Lu}\s]{0,40}:?\s*$/u.test(t)) return true
  // URL / link fragment.
  if (/^\(?https?:\/\//i.test(t) || /^\([^)]*\)\s*$/.test(t)) return true
  // Glossary definition entry: a defining phrase that describes a defined term
  // in the third person and never addresses the reader ("usted/you/tú") with an
  // obligation/consequence. "acepta/realiza" describing the DEFINED party is not
  // a reader obligation. Kept narrow: a definition opener + no second-person
  // address → treated as a definition, not a clause.
  const addressesReader = /\b(usted|ustedes|\bt[úu]\b|\byou\b|\byour\b)\b/iu.test(t) || /\bte\s+(podr|indemn|notific|avis)/iu.test(t)
  const providerObligationToReader = /\b(te|le|les)\s+(indemniz|mantendr|notificar|avisar|proporcionar)/iu.test(t) || /no\s+ser[áa]\s+responsable\s+ante\s+(ti|usted)/iu.test(t)
  const looksLikeDefinition = /^(aquel|aquella|persona\s+(f[íi]sica|moral)|ventana|el\s+\w+\s+es\b|means\s+|significa\s+)/iu.test(t)
  if (looksLikeDefinition && !addressesReader && !providerObligationToReader) return true
  return false
}

/**
 * Aggregate all surfaced findings in DOCUMENT ORDER. For each paragraph, the
 * primary LC03 evidence (if W/H/U) comes first, then its branch findings (H/U)
 * in taxonomy order. 'N', pending/error, and non-operative keyword noise
 * (headings/definitions/single words) are not surfaced.
 */
export function aggregateFindings(
  classification: Lc03DocumentClassification,
  branchFindings: Readonly<Record<number, readonly LcBranchEvidence[]>> | null,
): readonly AggregatedFinding[] {
  const out: AggregatedFinding[] = []
  for (const p of classification.paragraphs) {
    if (p.kind === 'evidence' && isFindingState(p.evidence.state)) {
      const rl = roleLiterals(p.evidence.spans, p.span.text)
      const grounded = isGrounded(p.evidence.reasons)
      if (!isNonOperativeNoise(rl.operative, grounded)) {
        out.push({
          id: `lc03:${p.span.index}`,
          paragraphIndex: p.span.index,
          source: 'lc03',
          state: p.evidence.state,
          labelKey: p.evidence.messages.label,
          harmKey: p.evidence.messages.harm,
          caveatKey: p.evidence.messages.caveat,
          literal: rl.operative,
          ...(rl.exception !== undefined ? { exceptionLiteral: rl.exception } : {}),
          ...(rl.context !== undefined ? { contextLiteral: rl.context } : {}),
          grounded,
        })
      }
    }
    const branches = branchFindings?.[p.span.index] ?? []
    for (const b of branches) {
      if (!isFindingState(b.state)) continue
      const rl = roleLiterals(b.spans, p.span.text)
      const grounded = isGrounded(b.reasons)
      if (isNonOperativeNoise(rl.operative, grounded)) continue
      const categoryKey = branchCategoryKey(b.identity.category, b.reasons)
      out.push({
        id: `${b.identity.category}:${p.span.index}`,
        paragraphIndex: p.span.index,
        source: b.identity.category,
        state: b.state,
        labelKey: b.messages.label,
        harmKey: b.messages.harm,
        caveatKey: b.messages.caveat,
        literal: rl.operative,
        ...(rl.exception !== undefined ? { exceptionLiteral: rl.exception } : {}),
        ...(rl.context !== undefined ? { contextLiteral: rl.context } : {}),
        categoryKey,
        grounded,
      })
    }
  }
  return out
}

export interface FindingsSummary {
  readonly all: readonly AggregatedFinding[]
  /** The first up-to-five findings (document order) highlighted in the view. */
  readonly primary: readonly AggregatedFinding[]
  readonly total: number
  /** True when there are more findings than the primary slice (access-to-all cue). */
  readonly hasMore: boolean
  /** True when zero findings were surfaced (honest "no finding != safe"). */
  readonly zero: boolean
  /** True when fewer than four findings (honest, no invented minimum). */
  readonly fewerThanFour: boolean
}

/**
 * Summarize aggregated findings for the closing view (up-to-five + access to
 * all). `all` and the primary slice are BOTH in DOCUMENT ORDER — the approved
 * neutral presentation (WAVE-C-01). An earlier grounded-first ordering was
 * introduced without a product decision and is REVERTED here (Central
 * disposition 2026-11-06): document order is restored and no severity/priority
 * ranking is substituted. Noise cards (headings/definitions/single-word support
 * with no operative mechanism) are instead filtered OUT at aggregation, so the
 * document-ordered slice carries real findings rather than being reordered.
 * Fewer than five supported findings is valid.
 */
export function summarizeFindings(all: readonly AggregatedFinding[]): FindingsSummary {
  const primary = all.slice(0, MAX_PRIMARY_FINDINGS)
  return {
    all,
    primary,
    total: all.length,
    hasMore: all.length > primary.length,
    zero: all.length === 0,
    fewerThanFour: all.length < 4,
  }
}
