/**
 * Classification pipeline — S1
 *
 * Spec: CLS-2 — when legal scope is uncertain, show pending state.
 *
 * S1 implements the CLS-2 guard ONLY. Classification rules (CLS-1/3/4) require
 * Jonás approval before any automatic annotation. Until then every paragraph
 * surfaces as `status: 'pending'` with zero annotations.
 *
 * This file defines the interface that future sessions will implement.
 * The boundary is clean: callers receive ClassifiedParagraph[] regardless of
 * whether rules exist. Future: replace `classifyParagraphs` body with an
 * approved deterministic rule engine.
 *
 * Build013 task2 (ADDITIVE, not wired): adds an async document-level LC03 entry
 * point (`classifyDocumentLc03`) that REUSES the import evidence from
 * src/lib/lc03.ts (H/U/N only, never W), a SEPARATE fixed synthetic-demo
 * document builder (`buildLc03SyntheticDemoDocument`, the only W path, owning
 * its own fixture source), and a legacy pending representation
 * (`legacyPendingDocument`) for old saved records. The live classifyParagraphs
 * wrapper and the snapshot schema are untouched (CLS-6 production = pending).
 */

import type {
  ClassifiedParagraph,
  Lc03DocumentClassification,
  Lc03ParagraphClassification,
  ParagraphSpan,
  SourceDocument,
  LcBranchEvidence,
  MultiBranchDocumentClassification,
  MultiBranchParagraph,
} from '../types'
import { evaluateLc03Document, LC03_RULE_VERSION } from './lc03'
import { evaluateLc03SyntheticDemo, type FixtureLang } from './lc03-demo'
import { WAVE_B_BRANCHES, evaluateBranch, LC_BRANCH_RULE_VERSION } from './lc-branches'
import { segmentParagraphs } from './segmentation'

/** Classification version identifier. Updated when rules are approved. */
export const CLASSIFICATION_VERSION = 'pending-s1'

/**
 * Classify a set of paragraph spans.
 *
 * S1: returns every paragraph as pending with zero annotations.
 * Future sessions: replace with approved deterministic rules after Jonás sign-off.
 */
export function classifyParagraphs(
  paragraphs: readonly ParagraphSpan[],
): readonly ClassifiedParagraph[] {
  return paragraphs.map((span) => ({
    span,
    status: 'pending' as const,
    annotations: [],
  }))
}

// ─── Document-level LC03 classification (Build013 task2) ─────────────────────
//
// An ASYNC document-level entry point mapping the per-paragraph LC03 import
// evidence (H/U/N ONLY) onto the current typed per-paragraph contract
// (Lc03DocumentClassification). This REUSES the evaluated evidence from
// src/lib/lc03.ts — it does NOT duplicate the rule logic. It is NOT wired into
// the live reader or storage in this task; the legacy pending wrapper
// (classifyParagraphs) and the snapshot schema are untouched. Hard boundaries:
//   • The ordinary import path can never produce 'W' (evaluateLc03 only ever
//     returns H/U/N); no caller-supplied flag/context/marker/label can change
//     that — classifyDocumentLc03 accepts only a real SourceDocument and the
//     paragraph spans it actually segments to.
//   • Per-paragraph identity/span/hash failures surface as a typed 'error'
//     entry, never a finding with wrong evidence.
//   • The source language comes only from the matched surface pattern inside
//     the evaluator; it is NEVER inferred from any UI/interface language.

/**
 * Classify a real SourceDocument at the document level against LC03.
 *
 * Build013 task4a: this is now a THIN REPRESENTATION WRAPPER. All validated
 * evaluation (hash recompute + match, genuine segmentation, whole-source bound,
 * per-paragraph identity/range/literal) happens ONCE inside the single public
 * document evaluator `evaluateLc03Document` in src/lib/lc03.ts. There is no
 * exported function that accepts a caller-supplied hash/segments as evidence
 * validation, so W-by-injection or a forged byte binding is impossible here —
 * this wrapper only MAPS the evaluator's typed outcomes onto the document
 * classification contract (Central review).
 *
 * The caller-supplied `paragraphs` must be the document's genuine segmentation;
 * the evaluator rejects a mismatch with a structured SEGMENTATION_MISMATCH.
 *
 * Deterministic: depends only on `source` (and its genuine segmentation).
 * Async only because the underlying SHA-256 identity check is async.
 *
 * Never produces 'W'. The synthetic-demo W path is a SEPARATE builder
 * (buildLc03SyntheticDemoDocument) that owns its own fixture source.
 */
export async function classifyDocumentLc03(
  source: SourceDocument,
  paragraphs: readonly ParagraphSpan[],
): Promise<
  | { readonly ok: true; readonly classification: Lc03DocumentClassification }
  | {
      readonly ok: false
      readonly errorCode: 'EMPTY_SOURCE' | 'HASH_MISMATCH' | 'SEGMENTATION_MISMATCH'
      readonly message: string
    }
> {
  // Delegate ALL validation and evaluation to the single public document
  // evaluator. It hashes + segments + trims the whole source ONCE and returns a
  // truthful structured error (EMPTY_SOURCE / HASH_MISMATCH / SEGMENTATION_
  // MISMATCH) or one validated outcome per genuine paragraph.
  const evaluation = await evaluateLc03Document(source, paragraphs)
  if (!evaluation.ok) {
    // Forward the truthful error code unchanged — a hash mismatch surfaces as
    // HASH_MISMATCH, never as EMPTY_SOURCE (Central review).
    return { ok: false, errorCode: evaluation.errorCode, message: evaluation.message }
  }

  // Representation only: map each validated outcome onto the per-paragraph
  // document classification contract (evidence vs. typed error).
  const perParagraph: Lc03ParagraphClassification[] = evaluation.outcomes.map(({ span, result }) =>
    result.ok
      ? { kind: 'evidence', span, evidence: result.evidence }
      : { kind: 'error', span, error: result },
  )

  return {
    ok: true,
    classification: {
      mode: 'import',
      // The rule/evidence-schema version is the CURRENT supported one, taken
      // from the rule module directly (not copied from one evidence record), so
      // the document always reports the version it actually ran under.
      ruleVersion: LC03_RULE_VERSION,
      // Always the RECOMPUTED-and-matched hash, never a described-as-validated
      // source.hash fallback.
      sourceHash: evaluation.recomputedHash,
      paragraphs: perParagraph,
    },
  }
}

/**
 * Build the SEPARATE fixed synthetic-demonstration document (the ONLY W path).
 *
 * This reuses the internally-owned fixture in src/lib/lc03-demo.ts: there is no
 * caller-supplied source, span, context, marker or label — only a fixture
 * SOURCE language ('es' | 'en') that selects which fixed synthetic sentence is
 * evaluated. The demo owns its own SourceDocument (fixed synthetic text with a
 * real recomputed hash). Mode is explicitly 'synthetic-demo' so a consumer can
 * never confuse it with an ordinary import.
 *
 * `fixtureLang` is the SOURCE language of the synthetic contract text, NOT a UI
 * locale and NOT inferred from any interface language.
 */
export async function buildLc03SyntheticDemoDocument(
  fixtureLang: FixtureLang,
): Promise<{
  readonly source: SourceDocument
  readonly classification: Lc03DocumentClassification
}> {
  const demo = await evaluateLc03SyntheticDemo(fixtureLang)
  const paragraph: Lc03ParagraphClassification = {
    kind: 'evidence',
    span: demo.span,
    evidence: demo.evidence,
  }
  return {
    source: demo.source,
    classification: {
      mode: 'synthetic-demo',
      ruleVersion: demo.evidence.identity.version,
      sourceHash: demo.evidence.source.hash,
      paragraphs: [paragraph],
    },
  }
}

/**
 * Legacy pending representation for OLD saved records. A document-level
 * classification with every paragraph `kind: 'pending'` and mode
 * 'legacy-pending'. This lets old snapshots remain readable without being
 * silently relabeled as newly evaluated. No evaluation is performed and no
 * finding is produced.
 */
export function legacyPendingDocument(
  source: SourceDocument,
  paragraphs: readonly ParagraphSpan[],
): Lc03DocumentClassification {
  return {
    mode: 'legacy-pending',
    ruleVersion: CLASSIFICATION_VERSION,
    sourceHash: source.hash,
    paragraphs: paragraphs.map((span) => ({ kind: 'pending' as const, span })),
  }
}

// ─── Wave B multi-branch document classifier (LC03 primary + LC01/02/05/06) ──
//
// ADDITIVE and import-only. Runs the existing LC03 document evaluator (H/U/N,
// never W) PLUS each Wave B branch per paragraph, and returns the LC03 outcome
// unchanged alongside any additional non-N branch findings. Preserves the LC03
// journey exactly: a caller that only reads `.lc03` sees identical behavior.
// Never promotes any paragraph to W (import branches cannot reach W).

/**
 * Classify a document across LC03 and all Wave B branches (import path only).
 * Deterministic; async only for the SHA-256 identity checks. Returns `null` if
 * the LC03 document evaluation fails identity/segmentation validation (the
 * caller then surfaces that error exactly as it does today for LC03).
 */
export async function classifyDocumentMultiBranch(
  source: SourceDocument,
  paragraphs?: readonly ParagraphSpan[],
): Promise<
  | { readonly ok: true; readonly classification: MultiBranchDocumentClassification }
  | { readonly ok: false; readonly errorCode: 'EMPTY_SOURCE' | 'HASH_MISMATCH' | 'SEGMENTATION_MISMATCH'; readonly message: string }
> {
  // 1) Primary LC03 outcome (unchanged path; this is the journey we preserve).
  //    When no paragraphs are supplied, use the genuine segmentation (NOT an empty
  //    array, which the document evaluator rejects as a SEGMENTATION_MISMATCH).
  const segs = paragraphs ?? segmentParagraphs(source.text)
  const lc03 = await classifyDocumentLc03(source, segs)
  if (!lc03.ok) return { ok: false, errorCode: lc03.errorCode, message: lc03.message }

  // 2) For each paragraph, run every Wave B branch and keep non-N H/U findings.
  const out: MultiBranchParagraph[] = []
  for (const para of lc03.classification.paragraphs) {
    const branchFindings: LcBranchEvidence[] = []
    // Only screen paragraphs with a validated span (kind 'evidence'); errors and
    // pending paragraphs carry no span to screen. Keep taxonomy order.
    if (para.kind === 'evidence') {
      for (const rule of WAVE_B_BRANCHES) {
        const res = await evaluateBranch(rule, source, para.span)
        if (res.ok && res.evidence.state !== 'N') branchFindings.push(res.evidence)
      }
    }
    out.push({ span: para.span, lc03: para, branchFindings })
  }

  return {
    ok: true,
    classification: {
      mode: 'import',
      lc03RuleVersion: lc03.classification.ruleVersion,
      branchRuleVersion: LC_BRANCH_RULE_VERSION,
      sourceHash: lc03.classification.sourceHash,
      paragraphs: out,
    },
  }
}
