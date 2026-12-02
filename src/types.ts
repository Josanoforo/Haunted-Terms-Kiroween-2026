/**
 * Core domain types for Haunted Terms — S1
 *
 * Spec: 01-ingestion (ING-1, ING-2, ING-4), 02-classification (CLS-2), 05-card-and-failure (CARD-1/2/3)
 * All offsets are UTF-16 code-unit indices (String.prototype.slice compatible).
 */

// ─── Source Document ───────────────────────────────────────────────────────

/**
 * An immutable snapshot of user-supplied text.
 * Once created, `text` and `hash` MUST NOT be mutated.
 */
export interface SourceDocument {
  /** Immutable original text exactly as supplied (ING-1). */
  readonly text: string
  /** SHA-256 hex digest of the UTF-8 encoding of `text`. */
  readonly hash: string
  /** ISO 8601 timestamp when the text was ingested. */
  readonly capturedAt: string
  /** Optional label supplied by the user (service name, etc.). */
  readonly label: string
  /** Source kind — only 'paste' and 'file' are implemented in S1. */
  readonly sourceKind: 'paste' | 'file' | 'url'
  /**
   * Defect 23 / 1.3: BCP-47-ish language of the SOURCE TEXT, set ONLY when
   * genuinely known (fixtures, the synthetic demo). Pasted/imported contracts
   * stay undeclared (no language detection). Independent of the UI locale: the
   * contract and its quotes keep this language even when the interface switches.
   */
  readonly lang?: 'es' | 'en'
}

// ─── Paragraph span ────────────────────────────────────────────────────────

/**
 * A paragraph extracted from a SourceDocument.
 * `start` and `end` are UTF-16 offsets into `SourceDocument.text`.
 * `text` MUST equal `source.text.slice(start, end)` — verified by tests.
 */
export interface ParagraphSpan {
  /** Index within the document's paragraph sequence (0-based). */
  readonly index: number
  /** UTF-16 start offset (inclusive). */
  readonly start: number
  /** UTF-16 end offset (exclusive). */
  readonly end: number
  /** Exact source text — MUST match slice(start, end). */
  readonly text: string
}

// ─── Classification ────────────────────────────────────────────────────────

/**
 * S1: classification rules not yet approved. Every paragraph is PENDING.
 * Future sessions will replace 'pending' with actual LC0x values once approved.
 */
export type ClassificationStatus = 'pending'

/**
 * Taxonomy codes defined in docs/TAXONOMIA.md.
 * Only referenced here for future use; no auto-classification in S1.
 */
export type TaxonomyCode = 'LC00' | 'LC01' | 'LC02' | 'LC03' | 'LC04' | 'LC05' | 'LC06'

/**
 * A classified paragraph (S1: always pending, no annotations).
 * CLS-2: when uncertain, show "no puedo decirte si esto es abusivo".
 */
export interface ClassifiedParagraph {
  readonly span: ParagraphSpan
  /** S1: always 'pending'. Future: LC0x after Jonás approves classification rules. */
  readonly status: ClassificationStatus
  /** S1: empty array. Future: approved finding annotations. */
  readonly annotations: readonly TaxonomyAnnotation[]
}

export interface TaxonomyAnnotation {
  readonly code: TaxonomyCode
  /** Exact quote from the clause. Required by CLS-1. */
  readonly literal: string
  /** UTF-16 start offset of the literal within the paragraph. */
  readonly literalStart: number
  /** UTF-16 end offset of the literal within the paragraph. */
  readonly literalEnd: number
  /** Human-readable note (Spanish). */
  readonly note: string
}

// ─── Ingestion result ──────────────────────────────────────────────────────

import type { PdfExtractionEvidence } from './lib/extraction-types'
import type { VisualOutcome } from './lib/visual-source'

export type IngestionResult =
  | {
      ok: true
      doc: SourceDocument
      paragraphs: readonly ParagraphSpan[]
      injectionDetected?: boolean
      /** S6c: optional PDF extraction evidence bound to `doc.text` (PDF files only). */
      extraction?: PdfExtractionEvidence
      /**
       * SM5a: original visual evidence of an imported PDF (PDF files only): either the retained original
       * bytes with page evidence, or an explicit reason the source stays text-only. Absent for paste / .txt.
       * Distinct from `doc.text` and `extraction`; never changes the canonical text or its hash.
       */
      visual?: VisualOutcome
    }
  | { ok: false; errorCode: IngestionErrorCode; message: string }

export type IngestionErrorCode =
  | 'EMPTY_INPUT'
  | 'INPUT_TOO_LARGE'
  | 'ENCODING_ERROR'
  | 'INJECTION_DETECTED'
  | 'UNSUPPORTED_FORMAT'  // 5.3: DOCX/HTML (or other binary) dropped — paste the text
  // C2: selectable-text PDF input (no OCR). Honest extraction failures.
  | 'PDF_NO_TEXT'       // valid PDF but no extractable text layer (scanned/image-only)
  | 'PDF_PARSE_ERROR'   // malformed / unsupported PDF structure

// ─── Saved snapshot (CARD-1/2/3) ──────────────────────────────────────────

/**
 * Persisted to localStorage. Contains the full source and classification state.
 * No contract text is uploaded or shared; this stays local only (CARD-3).
 */
export interface HauntedSnapshot {
  /** Snapshot schema version — bump when shape changes. */
  readonly schemaVersion: '1'
  /** Application version at save time. */
  readonly appVersion: string
  readonly source: SourceDocument
  readonly paragraphs: readonly ParagraphSpan[]
  readonly classifications: readonly ClassifiedParagraph[]
  /**
   * Describes the state of classification when saved.
   * S1: always 'pending-s1'. Future sessions will set an approved version string.
   */
  readonly classificationVersion: string
  readonly savedAt: string
}

export type StorageResult =
  | { ok: true }
  | { ok: false; errorCode: StorageErrorCode; message: string }

export type StorageErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'SERIALIZATION_ERROR'
  | 'NOT_FOUND'
  | 'PARSE_ERROR'
  | 'INDEX_DAMAGED'

// ─── Resident identity selection (03-manifestation, MAN-START-01) ───────────

/**
 * The four classification states (02-classification, CLS-5).
 * `no_match` NEVER means the clause is safe.
 * S1 production stays 'pending' (CLS-6); the other states exist for the
 * isolated, unwired resident-selection adapter and the reviewed engine.
 */
export type ClassificationState = 'pending' | 'candidate' | 'uncertain' | 'no_match'

/**
 * One raster of a fixed identity crop. All offsets/sizes come from the frozen
 * brand manifest (Option A). `src` is a public path to a copied FINAL asset.
 */
export interface ResidentImageSource {
  /** Pixel width = height (square identity crop). */
  readonly size: 64 | 128 | 256
  /** Public path to the WebP raster. */
  readonly webp: string
  /** Public path to the PNG fallback raster. */
  readonly png: string
}

/**
 * The approved identity asset set for one mapped resident (fixed L1 crop only).
 * No severity field: MAN-2 forbids severity inference while D4 is unapproved.
 */
export interface ResidentIdentity {
  /** Frozen manifest asset id (stable key), e.g. '01-landlord-B-codex'. */
  readonly id: string
  /** Human resident name from the manifest, e.g. 'The Landlord'. */
  readonly name: string
  /** Mapped taxonomy category (LC01..LC06). */
  readonly category: Exclude<TaxonomyCode, 'LC00'>
  /** Alt text from the manifest (for MAN-4 accessibility). */
  readonly alt: string
  /** Focal point [x, y] in 0..1 from the manifest. */
  readonly focal: readonly [number, number]
  /** Identity crop rasters at 64/128/256, webp + png. */
  readonly sources: readonly ResidentImageSource[]
}


// ─── LC03 provider-liability-transfer evidence contract ─────────────────────
//
// Build011 task1 (02-classification): isolated, pure LC03 rule module.
// These types are ADDITIVE ONLY. They do NOT change SourceDocument,
// ParagraphSpan, ClassifiedParagraph or HauntedSnapshot. The live
// classifyParagraphs wrapper and the snapshot schema stay exactly as before
// (CLS-6): production classification remains 'pending'. Nothing here is wired
// into the live reader or storage in this task.
//
// Legal basis: REVIEW.md (2026-11-04), LC03 = LFPC art. 90(III), transfer of
// provider civil liability to the consumer or a third party. The four evidence
// states (W/H/U/N) come from REVIEW.md's decision ladder, distinct from, but
// aligned with, the CLS-5 ClassificationState vocabulary.

/**
 * LC03 evidence states (REVIEW.md decision ladder). These are EVIDENCE states,
 * never a legal verdict, a severity score, or a statement of (un)lawfulness.
 *
 * - 'W' — supported potentially-abusive warning. Requires a vetted reviewed
 *   context profile AND current authority. REACHABLE ONLY from the explicit
 *   synthetic-demonstration entry point; the ordinary import evaluator can
 *   NEVER produce 'W' (no real reviewed context exists).
 * - 'H' — grounded conditional harm. Explicit provider-caused transfer whose
 *   legal fit / applicable context is unknown. The normal import ceiling.
 * - 'U' — insufficient basis. A relevant trigger may be present but actor /
 *   action / object / scope is unresolved (e.g. broad indemnity with missing
 *   causation, or a missing referenced section).
 * - 'N' — no supported concern under THIS rule only. Never means the clause,
 *   paragraph or document is safe.
 */
export type Lc03State = 'W' | 'H' | 'U' | 'N'

/** Stable identity of the LC03 rule module and its evidence schema. */
export interface Lc03RuleIdentity {
  /** Stable rule id. */
  readonly rule: 'LC03-transfer'
  /** Taxonomy category. */
  readonly category: 'LC03'
  /** Rule/evidence schema version. Bumped when behavior changes. */
  readonly version: string
}

/** The role a byte range plays in the matched proposition (role-tagged span). */
export type Lc03SpanRole = 'operative' | 'context' | 'quote' | 'exception'

/**
 * A role-tagged UTF-16 range into the ORIGINAL, un-normalized source text.
 * `literal` MUST equal `source.text.slice(start, end)` — validated by the
 * module and by tests. Offsets and literal are never normalized.
 */
export interface Lc03Span {
  readonly role: Lc03SpanRole
  /** UTF-16 start offset (inclusive) into the original source text. */
  readonly start: number
  /** UTF-16 end offset (exclusive) into the original source text. */
  readonly end: number
  /** Exact source substring — MUST equal source.text.slice(start, end). */
  readonly literal: string
}

/**
 * Identity of the source the evidence was computed from. Lets a consumer
 * confirm the evidence still binds to the same document bytes. `hash` is the
 * SHA-256 hex digest RECOMPUTED by the evaluator from the entire source text
 * via sha256Hex (see src/lib/hash.ts) and compared against `source.hash`;
 * the module does not accept a caller-supplied hash string as validation. It
 * also round-trip-validates every span against the provided source text.
 */
export interface Lc03SourceIdentity {
  /** SHA-256 hex digest recomputed from the source text and matched to source.hash. */
  readonly hash: string
  /**
   * The contract's stated adhesion version / effective-date label, when the
   * source actually provides one. This is the CONTRACT VERSION, NOT the rule or
   * evidence-schema version (those live on Lc03RuleIdentity.version) and NOT a
   * free-text UI label. When the real contract version is unknown — as it is
   * for every synthetic fixture and ordinary import, where no version string is
   * carried — this is the literal string 'unknown' rather than a guessed or
   * borrowed value (e.g. the document's display label). The hash remains the
   * authoritative binding to the exact bytes; version is only descriptive.
   */
  readonly version: string
  /**
   * BCP-47-ish language tag of the SOURCE TEXT ('es' | 'en'), detected from
   * the matched surface pattern. Independent of the interface locale (CLS-7).
   * 'unknown' is used for unsupported/unrelated text rather than guessing a
   * language — the evaluator never infers a language it cannot ground.
   */
  readonly sourceLanguage: 'es' | 'en' | 'unknown'
}

/**
 * Bounded, translatable message keys for the user-facing copy. The module
 * returns KEYS, never rendered prose, so the UI resolves ES/EN equivalents and
 * the source language stays independent of the interface locale. The UI locale
 * that resolves these keys is INDEPENDENT of the evidence's source language
 * (Lc03SourceIdentity.sourceLanguage) and of any fixture source language; a
 * locale switch re-renders this copy but never changes the literal evidence,
 * spans, hash or state.
 */
export interface Lc03MessageKeys {
  /** Short state label key (e.g. 'lc03.label.harm'). */
  readonly label: string
  /** Harm/consequence description key. */
  readonly harm: string
  /** Caveat / what-is-unknown key. */
  readonly caveat: string
  /**
   * Disclaimer / scope-and-limits key. Present on every state so the UI can
   * always show the "general information, not legal advice; you decide"
   * boundary (review-02 draft scope). For 'W' this is the stronger synthetic-
   * demonstration disclaimer; for H/U/N it is the general scope disclaimer.
   */
  readonly disclaimer: string
}

/**
 * Reviewed-context provenance for a 'W' result. Present ONLY on the synthetic
 * demonstration path, and always flagged as a machine-labeled demonstration —
 * never a claim of applicability to a real contract or user.
 */
export interface Lc03DemoContext {
  /** Always true on this path: the context is a synthetic demo assumption. */
  readonly synthetic: true
  /** Machine-readable marker so the UI can label the result as a demo. */
  readonly demoMarker: 'SYNTHETIC-DEMONSTRATION'
  /** Fixed demo context profile id (not a real reviewed profile). */
  readonly contextProfileId: string
  /** Authority provision id for the demo. */
  readonly authority: 'LFPC-90-III'
  /** Authority URL (data, not an instruction). */
  readonly authorityUrl: string
  /** Evidence review date of the demo fixture (ISO date). */
  readonly reviewDate: string
}

/**
 * The full LC03 evidence record returned for a single evaluated paragraph.
 * Deterministic: depends only on the inputs, never on Date.now()/random.
 */
export interface Lc03Evidence {
  readonly identity: Lc03RuleIdentity
  readonly state: Lc03State
  /** Role-tagged spans into the ORIGINAL source text. */
  readonly spans: readonly Lc03Span[]
  readonly source: Lc03SourceIdentity
  /** Bounded reason codes explaining the state (stable, machine-readable). */
  readonly reasons: readonly string[]
  readonly messages: Lc03MessageKeys
  /**
   * Present only for 'W' (synthetic demo path). Absent/undefined for H/U/N and
   * for every ordinary import result.
   */
  readonly demoContext?: Lc03DemoContext
}

/**
 * Typed validation failure. Returned instead of an evidence record when
 * source/span/hash binding cannot be trusted. NEVER a W/H result with wrong
 * evidence — a validation failure is its own outcome.
 */
export interface Lc03ValidationError {
  readonly ok: false
  readonly errorCode:
    | 'SPAN_OUT_OF_RANGE'
    | 'LITERAL_MISMATCH'
    | 'EMPTY_SOURCE'
    | 'HASH_MISMATCH'
  readonly message: string
}

/** The result of evaluating one paragraph: either validated evidence or a typed error. */
export type Lc03Result = { readonly ok: true; readonly evidence: Lc03Evidence } | Lc03ValidationError


// ─── Wave B generalized branch evidence contract (LC01/LC02/LC05/LC06) ──────
//
// Wave B (02-classification): four additional NARROW import-only rule branches
// that reuse the exact LC03 mechanism and evidence shape. ADDITIVE ONLY — these
// do NOT change LC03 or any live wrapper. Hard boundaries (LEGAL-STAGED-01 +
// review-02 DECISIONS-FOR-JONAS): the ordinary import path can ONLY return
// H/U/N for these branches — 'W' remains unreachable on import and
// synthetic-demo-only, and is NOT promoted for these branches pending Jonás's
// recorded rule-batch approval. No fabricated applicability; portraits stay
// W-only, so H/U/N for these categories render text-only.

/** The Wave B branch categories implemented as import H/U/N classifiers. */
export type LcBranchCategory = 'LC01' | 'LC02' | 'LC05' | 'LC06'

/** Stable identity of one Wave B branch rule and its evidence schema. */
export interface LcBranchRuleIdentity {
  /** Stable rule id, e.g. 'LC01-unilateral-change'. */
  readonly rule: string
  /** Taxonomy category for this branch. */
  readonly category: LcBranchCategory
  /** Rule/evidence schema version. Bumped when behavior changes. */
  readonly version: string
}

/**
 * A Wave B branch evidence record. Structurally identical to Lc03Evidence
 * (same spans/source/reasons/messages contract) but its `identity` carries a
 * branch category and its `state` can only ever be H/U/N on the import path.
 * `demoContext` is intentionally omitted: these branches have no approved W path.
 */
export interface LcBranchEvidence {
  readonly identity: LcBranchRuleIdentity
  /** Import-path states only. 'W' is unreachable for Wave B branches. */
  readonly state: Exclude<Lc03State, 'W'>
  readonly spans: readonly Lc03Span[]
  readonly source: Lc03SourceIdentity
  readonly reasons: readonly string[]
  readonly messages: Lc03MessageKeys
}

/** Result of evaluating one paragraph against one Wave B branch. */
export type LcBranchResult =
  | { readonly ok: true; readonly evidence: LcBranchEvidence }
  | Lc03ValidationError

/**
 * Per-paragraph multi-branch screening result (Wave B). ADDITIVE: carries the
 * paragraph's primary LC03 outcome unchanged PLUS any additional non-N Wave B
 * branch findings (LC01/LC02/LC05/LC06), each H or U. 'N' branch results are
 * omitted. Never contains a 'W' branch finding — import branches cannot reach W.
 */
export interface MultiBranchParagraph {
  readonly span: ParagraphSpan
  /** The existing LC03 per-paragraph outcome, unchanged (preserves the LC03 journey). */
  readonly lc03: Lc03ParagraphClassification
  /** Additional Wave B branch findings for this paragraph, H/U only, taxonomy order. */
  readonly branchFindings: readonly LcBranchEvidence[]
}

/** Document-level multi-branch classification (LC03 primary + Wave B branches). */
export interface MultiBranchDocumentClassification {
  readonly mode: 'import'
  readonly lc03RuleVersion: string
  readonly branchRuleVersion: string
  readonly sourceHash: string
  readonly paragraphs: readonly MultiBranchParagraph[]
}


// ─── Document-level LC03 classification contract ────────────────────────────
//
// Build013 task2 (02-classification, Wave A): an ASYNC document-level entry
// point that maps the per-paragraph LC03 import evidence (H/U/N only) onto a
// CURRENT typed per-paragraph contract. ADDITIVE ONLY — SourceDocument,
// ParagraphSpan, ClassifiedParagraph and HauntedSnapshot are unchanged, and the
// live classifyParagraphs wrapper still returns the legacy pending shape.
//
// Hard boundaries encoded by these types:
//   • The ordinary document path NEVER produces 'W'. Only the separate,
//     internally-owned fixed-demo builder yields 'W', and it owns its own
//     synthetic source. No caller-supplied flag/context/marker/label can
//     upgrade an import to 'W'.
//   • Identity/span/hash failures surface as a typed per-paragraph error, never
//     a finding with wrong evidence.
//   • A legacy 'pending' representation is retained for old saved records so
//     they remain readable without being silently relabeled as newly evaluated.

/**
 * Mode of a document-level classification, recorded so a consumer can never
 * confuse an ordinary import (H/U/N ceiling) with the synthetic demonstration
 * (the only W path) or a legacy pending record.
 */
export type Lc03DocumentMode = 'import' | 'synthetic-demo' | 'legacy-pending'

/**
 * One paragraph's document-level outcome. Discriminated on `kind`:
 *   • 'evidence' — validated LC03 evidence. On the import path state is H/U/N;
 *     on the synthetic-demo path state is W. Carries the original ParagraphSpan
 *     so the mapping is strictly one-to-one with the document's segmentation.
 *   • 'error'    — a typed validation failure (identity/span/hash). No finding.
 *   • 'pending'  — legacy pending representation (no evaluation performed).
 */
export type Lc03ParagraphClassification =
  | { readonly kind: 'evidence'; readonly span: ParagraphSpan; readonly evidence: Lc03Evidence }
  | { readonly kind: 'error'; readonly span: ParagraphSpan; readonly error: Lc03ValidationError }
  | { readonly kind: 'pending'; readonly span: ParagraphSpan }

/**
 * The full document-level LC03 classification. One entry per input paragraph,
 * in document order (one-to-one with the provided segmentation).
 */
export interface Lc03DocumentClassification {
  readonly mode: Lc03DocumentMode
  /** Rule/evidence-schema identity (shared by every evaluated paragraph). */
  readonly ruleVersion: string
  /** SHA-256 hex digest recomputed from source text and matched to source.hash. */
  readonly sourceHash: string
  /** One classification per paragraph, in document order. */
  readonly paragraphs: readonly Lc03ParagraphClassification[]
}

// ─── Schema 2 document snapshot (Build013 task4, storage compatibility) ──────
//
// ADDITIVE ONLY. The schema-1 HauntedSnapshot (pending-only) above is UNCHANGED
// and remains fully readable. Schema 2 persists a document-level LC03
// classification alongside the immutable source + segmentation, with EXPLICIT
// provenance so an ordinary import (H/U/N ceiling) can never be confused with
// the fixed synthetic demonstration (the only W path).
//
// Hard storage boundaries (enforced by storage.ts on save AND on reopen):
//   • provenance is stored explicitly and is NOT inferred from content. The same
//     text pasted as an import versus produced by the synthetic demo keeps its
//     own provenance; an equal content hash never silently converts an import
//     into a demo.
//   • A persisted 'W' paragraph is NEVER trusted on reopen unless provenance is
//     'synthetic-demo' AND the record matches the exact fixed demo identity
//     (fixture bytes/hash, label, demoMarker, contextProfileId, synthetic:true).
//     Imported records can never upgrade to 'W'.
//   • Reopen RE-VALIDATES: it recomputes the SHA-256 and re-derives the
//     deterministic classification, rejecting any record whose persisted
//     evidence/state/hash/rule-version does not match the freshly recomputed
//     result via the existing structured storage errors.

/** Explicit, stored provenance of a schema-2 document classification. */
export type Lc03DocumentProvenance = 'import' | 'synthetic-demo'

/**
 * A schema-2 snapshot: immutable source + genuine segmentation + a persisted
 * document-level LC03 classification with explicit provenance. No contract text
 * is uploaded; local only (CARD-3).
 */
export interface HauntedDocumentSnapshot {
  /** Schema version discriminator. Schema 1 (pending) stays '1'. */
  readonly schemaVersion: '2'
  /** Application version at save time. */
  readonly appVersion: string
  readonly source: SourceDocument
  readonly paragraphs: readonly ParagraphSpan[]
  /** Explicit provenance — stored, never inferred from content. */
  readonly provenance: Lc03DocumentProvenance
  /** For the synthetic-demo provenance only: which fixed fixture language. */
  readonly fixtureLang?: 'es' | 'en'
  /** The persisted document-level classification (re-validated on reopen). */
  readonly classification: Lc03DocumentClassification
  readonly savedAt: string
}

// ─── Wave C: reading-history versions + user-selected findings (C1) ─────────
//
// ADDITIVE and local-only. A "reading" is a user-saved view of a document with a
// user-chosen subset of findings. History PRESERVES earlier versions (append-only,
// never overwrites) and never changes legal classification or portrait eligibility.
// Selection is a UI choice recorded alongside the immutable source/classification.

/** A reference to one selected finding within a saved reading (anchor only). */
export interface SelectedFindingRef {
  /** Paragraph index the finding belongs to. */
  readonly paragraphIndex: number
  /** 'lc03' for the primary LC03 evidence, or a Wave B branch category. */
  readonly source: 'lc03' | LcBranchCategory
  /** The finding's evidence state at save time (H/U/N/W) — recorded, not re-derived as authority. */
  readonly state: Lc03State
  /**
   * Defect 10 (prototype-closure A2): the model finding's stable id, recorded
   * ONLY for model-path findings so the exact saved subset is restored on
   * reopen. Rules-path findings whose identity is `${source}:${paragraphIndex}`
   * omit this. Multiple model findings can share a paragraph, so the
   * `${source}:${paragraphIndex}` anchor is NOT a unique key for them; the
   * finding id is. Optional for backward compatibility with older records.
   */
  readonly findingId?: string
}

/** The rule identity in effect when a reading was saved (for drift detection). */
export interface ReadingRuleIdentity {
  /** The LC03 import rule/evidence-schema version at save time. */
  readonly lc03RuleVersion: string
  /** The Wave B branch rule version at save time (empty when no branches applied). */
  readonly branchRuleVersion: string
}

/** One versioned saved reading. Append-only; earlier versions are preserved. */
export interface ReadingHistoryEntry {
  readonly schema: 'ht-reading-history/1'
  readonly appVersion: string
  /** SHA-256 of the source bytes (version key component). */
  readonly sourceHash: string
  readonly provenance: Lc03DocumentProvenance
  readonly fixtureLang?: 'es' | 'en'
  /** Monotonic version number for this sourceHash (1-based, never reused). */
  readonly version: number
  /** ISO timestamp this reading version was saved. */
  readonly savedAt: string
  /** Optional user label (service name). */
  readonly label: string
  /**
   * The rule identity in effect when this reading was saved. Compared against
   * the CURRENT rule identity on reopen to detect drift. Optional so older
   * records that predate this field are handled visibly rather than crashing.
   */
  readonly ruleIdentity?: ReadingRuleIdentity
  /**
   * The saved LLM contract-reader analysis (LLM-READER-01), when this reading
   * was produced by the model path. Persisting it lets reopen DISPLAY the saved
   * analysis without a paid re-analysis (SECOND-PASS gap 2). Optional: rules/
   * synthetic/legacy and pre-LLM records omit it. The literals are verbatim
   * source spans; provenance records the model and schema version.
   */
  readonly llmFindings?: {
    readonly model: string | null
    readonly schemaVersion: string
    /**
     * A1 (provenance): where this saved analysis came from — persisted so reopen
     * restores it faithfully instead of inventing 'anthropic'/'ok'/truncated
     * false (defect 11). Optional on records saved before this field existed.
     */
    readonly provenance?: {
      readonly kind: 'live' | 'replay' | 'reconstructed' | 'synthetic'
      readonly model: string | null
      readonly provider: string | null
      readonly schemaVersion: string
      readonly truncated: boolean
      readonly stoppedForBudget: boolean
      readonly capturedAt: string | null
      readonly requestId?: string | null
      /** R0b: backend raw retention outcome (false = failed; absent = legacy/unknown). */
      readonly rawSaved?: boolean
    }
    /**
     * FULL-ANALYSIS-01 document-level synthesis saved with the reading so reopen
     * can redisplay the full analysis (not a hidden chain-of-thought). Optional
     * for records saved before synthesis existed.
     */
    readonly synthesis?: {
      readonly scopeAndParties: { readonly es: string; readonly en: string }
      readonly practicalEffects: { readonly es: string; readonly en: string }
      readonly relationships: { readonly es: string; readonly en: string }
      readonly coverage: { readonly es: string; readonly en: string }
      readonly missingDocuments: readonly string[]
      readonly overallUncertainty: { readonly es: string; readonly en: string }
    }
    readonly findings: readonly {
      readonly id: string
      readonly acceptingParty: { readonly es: string; readonly en: string }
      readonly disadvantage: { readonly es: string; readonly en: string }
      readonly conditions: { readonly es: string; readonly en: string }
      readonly uncertainty: { readonly es: string; readonly en: string }
      readonly literal: string
      readonly start: number
      readonly end: number
      readonly location: string
      readonly crossReferences: readonly string[]
      /** FULL-ANALYSIS-01 per-finding extras (optional on older records). */
      readonly observationType?: 'practical-disadvantage' | 'potentially-abusive'
      readonly legalQualification?: { readonly es: string; readonly en: string }
      readonly benefitsOrAlternatives?: { readonly es: string; readonly en: string }
      /** COMPREHENSION-WAVE per-finding prose (optional; not grounded quotes). */
      readonly plainLanguage?: { readonly es: string; readonly en: string }
      readonly illustrativeExample?: { readonly es: string; readonly en: string }
      readonly relatedPassages?: readonly {
        readonly literal: string
        readonly start: number
        readonly end: number
        readonly role: { readonly es: string; readonly en: string }
      }[]
    }[]
  }
  /** The user-chosen subset of findings to retain (anchors only; may be empty). */
  readonly selectedFindings: readonly SelectedFindingRef[]
  /**
   * COMPREHENSION-WAVE (Jonás 2026-11-07): the OPTIONAL intended-use context the
   * user supplied before analysis, and the user's personal notes and open
   * questions for the review summary. All annotation layered on the separate
   * model analysis; stored only when non-empty; never alters the findings.
   */
  readonly intendedUse?: string
  readonly notes?: string
  readonly questions?: string
  /** D7 / O3.1: the person's "three things" (chosen finding id + optional
   *  one-line restatement each). Restored on reopen and included in the export. */
  readonly threeThings?: readonly { readonly findingId: string; readonly restatement: string }[]
  /** Immutable source identity for this version (literal text + hash). */
  readonly source: SourceDocument
}

