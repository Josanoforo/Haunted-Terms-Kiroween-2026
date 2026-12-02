/**
 * lc-branch-mechanism.ts — bounded, deterministic mechanism evidence for the
 * TWO H-only branches Jonás approved in the legal desk
 * (JONAS-APPROVAL-H-BRANCHES.md, LEGAL-H-EXTENSION-01; review-03 REVIEW.md).
 *
 * These replace the Wave B whole-paragraph-template shortcut for exactly two
 * mechanisms, so a real multi-paragraph contract clause can reach H:
 *
 *   1. EXCLUDED-LOSS / CAPPED-RECOVERY (LC02 partial liability) — a narrow
 *      PARTIAL-liability mechanism, DISTINCT from total provider civil-liability
 *      release and from provider→consumer liability transfer. H when the text
 *      establishes excluded loss categories OR a recovery cap AND the required
 *      savings (applicable-law limit / non-excludable liability) is preserved as
 *      an exception. Covered losses, qualifiers, cap amount/basis and necessary
 *      references are bound to original spans. A missing/conflicting provision
 *      that could reverse the specific mechanism → U.
 *
 *   2. CONDITIONAL FORUM BURDEN (LC06 forum) — forum designation as a mechanism
 *      DISTINCT from governing law and from the named-LFPC waiver. H only for a
 *      grounded exclusive court designation with a conditional access burden.
 *      Governing-law-only text can NOT trigger it. Explicit consumer local-court
 *      preservation / alternative-route exceptions (Dropbox) keep it U.
 *
 * HARD LIMITS (never crossed here): import ceiling is H/U/N — never W, no
 * portrait, no severity, no deadline batch, no force-majeure branch, no
 * marketplace-warranty branch, no universal travel/enforceability claim. No
 * physical travel, remote-filing absence, legally-foreign-court or LFPC-fit
 * inference from a locale or designation alone. Evidence is always the ORIGINAL
 * literal span; identity hash is recomputed and matched by the caller.
 *
 * Deterministic: depends only on paragraph text + absolute offsets (+ the full
 * source for bounded context / defeating-reference scans). All spans are
 * offsets into the ORIGINAL source text (never normalized).
 */

import type { Lc03Span } from '../types'

export type BranchMechState = 'H' | 'U' | 'N'

export interface BranchMechResult {
  readonly state: BranchMechState
  readonly spans: readonly Lc03Span[]
  readonly reasons: readonly string[]
  readonly sourceLanguage: 'es' | 'en' | 'unknown'
}

function langOf(text: string): 'es' | 'en' {
  return /[áéíóúñ¿¡]/i.test(text) || /\b(usted|responsabilidad|tribunales|p[ée]rdida|da[ñn]os)\b/i.test(text)
    ? 'es'
    : 'en'
}

function firstMatch(text: string, base: number, patterns: readonly RegExp[]): Lc03Span | null {
  for (const re of patterns) {
    const m = re.exec(text)
    if (m && m.index >= 0) {
      return { role: 'operative', start: base + m.index, end: base + m.index + m[0].length, literal: m[0] }
    }
  }
  return null
}

// ─────────────────────────────────────────────────────────────────────────────
// Branch 1: EXCLUDED-LOSS / CAPPED-RECOVERY (LC02 partial liability)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A recovery CAP: the user's recovery is limited to a stated amount/basis
 * (sole remedy up to the monthly fee / USD 10; aggregate liability capped at the
 * GREATER OF prior payments and a floor amount; total liability limited to the
 * greater of $N or fees paid). Distinct from a total release.
 */
const RECOVERY_CAP: ReadonlyArray<RegExp> = [
  // ES — "su único recurso es cobrar … daños directos hasta un monto igual a la tarifa …"
  // (no leading \b before the accented word: \b is ASCII-only under the u flag)
  /(?:^|\W)[úu]nico\s+recurso\b[^.]{0,120}\bda[ñn]os\s+directos\b[^.]{0,80}\bhasta\s+un\s+monto\b/iu,
  // ES — "cuyo valor supere al mayor de (a) los montos que … haya pagado … o (b) USD 30"
  /\b(mayor\s+de)\b[^.]{0,160}\b(usd|us\$|\$|d[óo]lares)\b/iu,
  // ES — "limitad[ao] … a lo que resulte mayor de (1) $200 o (2) las tarifas …"
  /\blimitad[ao]\b[^.]{0,80}\b(lo\s+que\s+resulte\s+mayor|mayor\s+de)\b/iu,
  // ES — "responsabilidad … se limita estrictamente a las pérdidas razonablemente previsibles"
  /\bresponsabilidad\b[^.]{0,60}\bse\s+limita\b[^.]{0,80}\b(previsibles|monto|tarifa)\b/iu,
  // EN — "your sole remedy is to recover … direct damages up to an amount equal to the fee …"
  /\b(sole\s+remedy)\b[^.]{0,120}\b(direct\s+damages)\b[^.]{0,80}\bup\s+to\s+an?\s+amount\b/iu,
  // EN — "greater of … USD/$"
  /\b(greater\s+of)\b[^.]{0,160}\b(usd|us\$|\$|dollars)\b/iu,
  /\b(aggregate\s+liability|total\s+liability)\b[^.]{0,120}\b(limited\s+to|capped\s+at)\b/iu,
]

/**
 * An EXCLUDED-LOSS list: enumerated categories of loss the user may NOT recover
 * (consequential, indirect, special, incidental, punitive, lost profits/revenue
 * /business/goodwill/savings). An explicit list, not a single keyword.
 */
const EXCLUDED_LOSS: ReadonlyArray<RegExp> = [
  // ES — "no puede recuperar (i) daños o pérdidas consecuenciales; (ii) pérdida de ganancias …"
  /\bno\s+puede\s+recuperar\b[^.]{0,200}\b(consecuenciales|ganancias|ingresos|indirect\w+|punitiv\w+|especiales|incidentales)\b/iu,
  // ES — "no será[n] responsable[s] de (1) cualquier daño indirecto, especial, incidental, punitivo …"
  /\bno\s+ser[áa]n?\s+responsables?\b[^.]{0,200}\b(indirecto|especial|incidental|punitivo|ejemplar|consecuente|p[ée]rdida\s+de\s+(uso|datos|negocios|ganancias))\b/iu,
  // ES — "Google no es responsable de lo siguiente: pérdida de ganancias, ingresos … pérdidas indirectas … daños punitivos"
  /\bno\s+es\s+responsable\s+de\s+lo\s+siguiente\b[^]{0,240}\b(p[ée]rdida\s+de\s+ganancias|p[ée]rdidas?\s+indirect\w+|da[ñn]os\s+punitiv\w+)\b/iu,
  // ES — "En ningún caso responderá por daños directos o indirectos …" (platform-use loss exclusion)
  /en\s+ning[úu]n\s+caso\s+(responder[áa]|ser[áa]\s+responsable)[^.]{0,80}\bda[ñn]os\s+(directos|indirectos)\b/iu,
  // EN — "you may not recover (i) consequential … (ii) lost profits …"
  /\b(may\s+not\s+recover|shall\s+not\s+be\s+liable\s+for)\b[^.]{0,200}\b(consequential|indirect|special|incidental|punitive|lost\s+(profits|revenue|business|data))\b/iu,
]

/**
 * REQUIRED savings for a partial-liability H: the limitation is expressly gated
 * by applicable law, OR non-excludable liability (gross negligence, willful
 * misconduct, fraud, death/personal injury) is preserved. The approved copy
 * must keep this; its presence is what distinguishes an approvable partial
 * limitation from an overclaimed total release.
 */
const LIABILITY_SAVINGS: ReadonlyArray<RegExp> = [
  /\ben\s+la\s+medida\s+(que|en\s+que)\s+(lo\s+)?(permit\w+|proh[íi]b\w+)\b[^.]{0,30}\b(ley|legislaci[óo]n)\b/iu,
  /\bno\s+limitan?\b[^.]{0,40}\bresponsabilidad\b[^.]{0,80}\b(negligencia|fraude|tergiversaci[óo]n|muerte|lesiones|no\s+se\s+(limite|limita|excluy))\b/iu,
  /\bno\s+(excluir\w+|limitar\w+)\b[^.]{0,80}\bresponsabilidad\b[^.]{0,60}\b(ilegal|ley|fraude|negligencia)\b/iu,
  /\bno\s+limitan?\s+la\s+responsabilidad\s+por\s+negligencia\s+(flagrante|grave)\b/iu,
  /\bto\s+the\s+extent\b[^.]{0,30}\b(permitted|law)\b/iu,
  /\b(does\s+not\s+limit|not\s+limit)\b[^.]{0,80}\b(liability\s+for)\b[^.]{0,60}\b(gross\s+negligence|wilful|willful|fraud|death|personal\s+injury)\b/iu,
]

/**
 * A TOTAL-RELEASE assertion ("not liable for ANY damages of ANY kind under ANY
 * circumstances", "no será responsable por daños de ningún tipo … bajo ninguna
 * circunstancia"). This is the EXISTING LC02 release positive, NOT the partial
 * mechanism; if a paragraph reads as total release it is left to the existing
 * branch path (this mechanism abstains to avoid double-classifying).
 */
const TOTAL_RELEASE: ReadonlyArray<RegExp> = [
  /\bno\s+ser[áa]\s+responsable\b[^.]{0,40}\bda[ñn]os\s+de\s+ning[úu]n\s+tipo\b[^.]{0,40}\bbajo\s+ninguna\s+circunstancia\b/iu,
  /\bnot\s+be\s+liable\s+for\s+any\s+damages\s+of\s+any\s+kind\b[^.]{0,40}\bunder\s+any\s+circumstances\b/iu,
]

/**
 * Evaluate the EXCLUDED-LOSS / CAP partial-liability mechanism for one paragraph.
 * H = an explicit cap OR excluded-loss list, with the law/non-excludable savings
 * preserved (attached as exception). U = cap/exclusion present but the required
 * savings is absent in this paragraph, or a region/service/publisher gate makes
 * the applicable limit unresolved. N = neither mechanism present. Abstains (N)
 * when the paragraph is a total-release assertion (handled by the existing LC02
 * release branch), so the two never double-fire.
 */
export function evaluateExcludedLossCap(text: string, base: number, source?: string): BranchMechResult {
  const lang = langOf(text)
  const whole: Lc03Span = { role: 'operative', start: base, end: base + text.length, literal: text }

  // Total release belongs to the existing LC02 release positive, not here.
  if (TOTAL_RELEASE.some((re) => re.test(text))) {
    return { state: 'N', spans: [], reasons: ['total-release-handled-by-existing-branch', 'scoped-N-not-safe'], sourceLanguage: lang }
  }

  const cap = firstMatch(text, base, RECOVERY_CAP)
  const excluded = firstMatch(text, base, EXCLUDED_LOSS)
  if (!cap && !excluded) {
    return { state: 'N', spans: [], reasons: ['no-cap-or-excluded-loss-mechanism', 'scoped-N-not-safe'], sourceLanguage: lang }
  }

  // The required law/non-excludable savings must be PRESERVED. It may sit in the
  // operative paragraph OR in an immediately adjacent paragraph of the same
  // limitation section. Search a BOUNDED window of the full source around the
  // cap/exclusion span (not the whole document) so the real savings literal can
  // be attached as the exception. Window is ±600 code units — enough to reach a
  // neighboring short clause line, not the whole contract.
  let savings = firstMatch(text, base, LIABILITY_SAVINGS)
  if (!savings && source !== undefined) {
    const WINDOW = 1000
    const wStart = Math.max(0, base - WINDOW)
    const wEnd = Math.min(source.length, base + text.length + WINDOW)
    const windowText = source.slice(wStart, wEnd)
    const near = firstMatch(windowText, wStart, LIABILITY_SAVINGS)
    if (near) savings = near
  }

  // A region/service/publisher gate that makes the applicable cap unresolved for
  // this reader (SALT publisher cap, Skype region) → U rather than a confident H.
  const unresolvedGate =
    /\b(publicad\w+|publisher|SALT|aplicaci[óo]n\s+de\s+terceros|third[- ]party\s+application)\b/iu.test(text) ||
    /\b(si\s+su\s+lugar\s+de\s+residencia|if\s+you\s+(live|reside))\b/iu.test(text)

  const spans: Lc03Span[] = [whole]
  if (cap) spans.push({ role: 'operative', start: cap.start, end: cap.end, literal: cap.literal })
  if (excluded) spans.push({ role: 'context', start: excluded.start, end: excluded.end, literal: excluded.literal })

  if (unresolvedGate) {
    return {
      state: 'U',
      spans,
      reasons: ['cap-or-exclusion-present', 'applicable-limit-region-or-publisher-dependent', 'wider-context-unresolved'],
      sourceLanguage: lang,
    }
  }

  if (!savings) {
    // Cap/exclusion present but the required law/non-excludable savings is not in
    // this paragraph — the specific mechanism's reach is unresolved → U.
    return {
      state: 'U',
      spans,
      reasons: ['cap-or-exclusion-present', 'required-law-savings-not-in-paragraph', 'wider-context-unresolved'],
      sourceLanguage: lang,
    }
  }

  spans.push({ role: 'exception', start: savings.start, end: savings.end, literal: savings.literal })
  const r = ['explicit-LC02-partial-liability-mechanism']
  if (cap) r.push('recovery-cap-amount-or-basis')
  if (excluded) r.push('excluded-loss-categories')
  r.push('law-or-nonexcludable-savings-attached', 'legal-applicability-open')
  return { state: 'H', spans, reasons: r, sourceLanguage: lang }
}

// ─────────────────────────────────────────────────────────────────────────────
// Branch 2: CONDITIONAL FORUM BURDEN (LC06 forum)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * An EXCLUSIVE COURT DESIGNATION: the parties submit to / disputes are resolved
 * in the courts of a named place. Bound to the place span. This is NOT a
 * governing-law statement (which is a different proposition).
 */
const FORUM_DESIGNATION: ReadonlyArray<RegExp> = [
  // ES — "someterse a la jurisdicción y competencia de los tribunales competentes de la Ciudad de México"
  /\bsomete(?:rse|n)?\s+a\s+la\s+jurisdicci[óo]n\s+(y\s+competencia\s+)?de\s+los\s+tribunales\b[^.]{0,80}\bde\s+[A-ZÁÉÍÓÚ][^.,;]{2,60}/u,
  // ES — "se resolverán exclusivamente en los tribunales federales o estatales del Condado de Santa Clara"
  /\bse\s+resolver[áa]n\s+exclusivamente\s+en\s+los\s+tribunales\b[^.]{0,80}\b(del\s+condado\s+de|de\s+la\s+ciudad\s+de|de)\s+[A-ZÁÉÍÓÚ][^.,;]{2,60}/u,
  // ES — "se presentará ante los tribunales federales o estatales del condado de San Francisco"
  /\bse\s+presentar[áa]\s+ante\s+los\s+tribunales\b[^.]{0,80}\b(del\s+condado\s+de|de\s+la\s+ciudad\s+de|de)\s+[A-ZÁÉÍÓÚ][^.,;]{2,60}/u,
  // EN — "resolved exclusively in the … courts of … County" / "submit to the jurisdiction of the courts of …"
  /\b(resolved\s+exclusively\s+in|submit\s+to\s+the\s+(personal\s+)?jurisdiction\s+of)\b[^.]{0,80}\bcourts?\s+(of|in)\s+[A-Z][^.,;]{2,60}/u,
  // EN — "any judicial proceeding … will be brought in the federal or state courts of San Francisco County"
  /\b(will\s+be\s+brought\s+in|shall\s+be\s+brought\s+in|must\s+be\s+brought\s+in)\b[^.]{0,80}\bcourts?\s+of\s+[A-Z][^.,;]{2,60}/u,
]

/** The CONDITIONAL ACCESS burden phrasing (exclusivity / mandatory submission). */
const FORUM_EXCLUSIVITY: ReadonlyArray<RegExp> = [
  /\bexclusiv\w+/iu,
  /\b[úu]nica(?:mente)?\s+competencia\b/iu,
  /\bacepta\s+someterse\b/iu,
  /\bconsent\s+to\s+(the\s+)?(exclusive\s+)?jurisdiction\b/iu,
]

/**
 * EXPLICIT forum EXCEPTIONS / alternative routes that leave the reader's
 * required court UNRESOLVED (Dropbox): local-consumer-court preservation, a
 * named-jurisdiction templates carve-out, US-only arbitration with opt-out and
 * alternative small-claims/injunction routes. When present, the forum
 * proposition for THIS reader cannot be a confident H → U.
 */
const FORUM_ROUTE_EXCEPTION: ReadonlyArray<RegExp> = [
  // ES — local consumer courts preserved
  /\btribunales\s+locales\b[^.]{0,80}\b(consumidor|no\s+afecta|este\s+p[áa]rrafo)\b/iu,
  /\b(si\s+vives\s+en\s+un\s+pa[íi]s|derecho\s+de\s+presentar\s+controversias\s+ante\s+sus\s+tribunales\s+locales)\b/iu,
  // ES — named-jurisdiction templates / consumer carve-out (Dropbox North Carolina)
  /\bconsumidores\s+de\s+[A-ZÁÉÍÓÚ][^.,;]{2,40}\b[^.]{0,80}\b(no\s+se\s+aplica|plantillas|templates)\b/iu,
  // ES — US-only arbitration gate
  /\b(arbitraje)\b[^.]{0,80}\b(si\s+vives\s+en\s+(ee\.?\s?uu\.?|estados\s+unidos)|estados\s+unidos)\b/iu,
  // EN — local courts / US-only arbitration / opt-out
  /\blocal\s+courts?\b[^.]{0,80}\b(consumer|does\s+not\s+affect)\b/iu,
  /\bif\s+you\s+live\s+in\s+the\s+us\b/iu,
  /\bsubject\s+to\s+the\s+(mandatory\s+)?arbitration\s+provisions\b/iu,
  /\bNorth\s+Carolina\b[^.]{0,60}\b(template|consumer|except)/iu,
]

/**
 * Evaluate the CONDITIONAL FORUM mechanism for one paragraph. `source` (full
 * text) lets the detector see an explicit route exception that may sit in the
 * same forum paragraph or an adjacent referenced one.
 *
 * H = a grounded exclusive court designation with the conditional access burden,
 * and NO unresolved route exception. U = a designation present but an explicit
 * consumer/route exception leaves THIS reader's required court unresolved
 * (Dropbox), or only governing-law is present with a venue cue too weak to
 * ground. N = governing-law-only / no forum designation.
 */
export function evaluateConditionalForum(text: string, base: number, source?: string): BranchMechResult {
  const lang = langOf(text)
  const whole: Lc03Span = { role: 'operative', start: base, end: base + text.length, literal: text }

  const designation = firstMatch(text, base, FORUM_DESIGNATION)
  if (!designation) {
    // Governing-law-only text must not trigger the forum branch.
    return { state: 'N', spans: [], reasons: ['no-exclusive-court-designation', 'governing-law-is-a-distinct-proposition', 'scoped-N-not-safe'], sourceLanguage: lang }
  }

  const spans: Lc03Span[] = [whole, { role: 'operative', start: designation.start, end: designation.end, literal: designation.literal }]

  // An explicit consumer/route exception anywhere in the forum passage (this
  // paragraph or the full source) keeps the reader's required court unresolved.
  const exceptionText = source ?? text
  const routeException = FORUM_ROUTE_EXCEPTION.some((re) => re.test(exceptionText))
  const exclusivity = FORUM_EXCLUSIVITY.some((re) => re.test(text))

  if (routeException) {
    return {
      state: 'U',
      spans,
      reasons: ['exclusive-court-designation-present', 'explicit-consumer-or-route-exception-unresolved', 'wider-context-unresolved'],
      sourceLanguage: lang,
    }
  }

  if (!exclusivity) {
    // A venue is mentioned but exclusivity/submission is not clearly stated →
    // the conditional burden is not established → U.
    return {
      state: 'U',
      spans,
      reasons: ['court-venue-mentioned-but-exclusivity-unclear', 'wider-context-unresolved'],
      sourceLanguage: lang,
    }
  }

  return {
    state: 'H',
    spans,
    reasons: ['explicit-LC06-forum-designation', 'exclusive-court-with-conditional-access-burden', 'legal-applicability-open'],
    sourceLanguage: lang,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// LC01 change-of-terms — GROUNDED U copy correction (Opus priority 1)
// ─────────────────────────────────────────────────────────────────────────────
//
// NOT a new H branch (LC01 H is not authorized). This only corrects a MISLEADING
// abstention: the prior cue-U said "no se puede determinar quién puede cambiarlos,
// con qué aviso" even when the clause plainly names the PROVIDER as the actor and
// a NOTICE/PUBLICATION mechanism. When the operative text grounds the actor and
// the change, this returns a GROUNDED U whose copy states what the text DOES say
// (provider may change the terms; the stated notice/effectiveness mechanism) and
// names the real unknown (enforceability/scope), instead of denying known facts.
// When the actor/change is genuinely absent, it returns N so the bare keyword
// cue no longer fabricates a vague card.

/** Provider is the actor who may change/modify the terms. */
const CHANGE_PROVIDER_ACTOR: ReadonlyArray<RegExp> = [
  /[A-ZÁÉÍÓÚ][\wÁÉÍÓÚáéíóúñ.]*\s+(podr[áa]|puede|se\s+reserva\s+el\s+derecho\s+de)[^.]{0,40}\b(modificar|cambiar|actualizar|revisar|enmendar)\b/iu,
  /(podemos|nos\s+reservamos\s+el\s+derecho\s+de)[^.]{0,30}\b(modificar|cambiar|actualizar)\b/iu,
  /\b(we|the\s+provider|the\s+company)\s+(may|can|reserve\s+the\s+right\s+to)[^.]{0,20}\b(change|modify|update|revise|amend)\b/iu,
]

/** A stated notice / publication / effectiveness mechanism for the change. */
const CHANGE_NOTICE_MECHANISM: ReadonlyArray<RegExp> = [
  /\b(aviso|notificaci[óo]n|notificar\w*|comunicar\w*|informar\w*)\b/iu,
  /\b(publicaci[óo]n|publicar\w*|efectivas?\s+(despu[ée]s|a\s+partir)|entrar[áa]n?\s+en\s+vigor|surtir[áa]n?\s+efecto)\b/iu,
  /\b(notice|notify|notification|publish\w*|effective\s+(after|as\s+of|upon)|take\s+effect)\b/iu,
]

/**
 * Evaluate the LC01 change-of-terms grounding. Returns a GROUNDED U with
 * accurate copy when the provider actor + a change verb are present (and, when
 * present, the notice mechanism is recorded as context); N when neither the
 * provider-change actor nor a change mechanism is grounded (so a bare cue no
 * longer fabricates a card). Never H (out of approved scope).
 */
export function evaluateChangeOfTerms(text: string, base: number): BranchMechResult {
  const lang = langOf(text)
  const whole: Lc03Span = { role: 'operative', start: base, end: base + text.length, literal: text }
  const actor = firstMatch(text, base, CHANGE_PROVIDER_ACTOR)
  if (!actor) {
    // No grounded provider-change actor → let the keyword cue NOT fabricate a
    // vague "who/notice unknown" card; scoped N (not surfaced).
    return { state: 'N', spans: [], reasons: ['no-grounded-change-of-terms-actor', 'scoped-N-not-safe'], sourceLanguage: lang }
  }
  const notice = firstMatch(text, base, CHANGE_NOTICE_MECHANISM)
  const spans: Lc03Span[] = [whole, { role: 'operative', start: actor.start, end: actor.end, literal: actor.literal }]
  const reasons = ['grounded-change-of-terms-actor', 'provider-may-change-terms']
  if (notice) {
    spans.push({ role: 'context', start: notice.start, end: notice.end, literal: notice.literal })
    reasons.push('stated-notice-or-publication-mechanism')
  } else {
    reasons.push('notice-mechanism-not-stated')
  }
  reasons.push('enforceability-and-scope-unresolved')
  // GROUNDED U: we know who and the stated mechanism; the unknown is legal
  // enforceability/scope, not the actor/notice.
  return { state: 'U', spans, reasons, sourceLanguage: lang }
}
