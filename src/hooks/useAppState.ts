/**
 * Application state for Haunted Terms — Wave A (Build013 task5)
 *
 * Single hook managing the end-to-end journey:
 *   entry → (paste/.txt import OR fixed synthetic demo) → bilingual evidence
 *   reading → W-only resident → compatible save/reopen.
 *
 * Classification:
 *   • Import path (paste / .txt): classifyDocumentLc03 over the GENUINE
 *     segmentation → H / U / N / per-paragraph error. NEVER 'W'.
 *   • Synthetic demo: buildLc03SyntheticDemoDocument(exampleLang) → the ONE
 *     'W' path. It owns its own fixed fixture source; user text is never fed
 *     into the demo builder. The example (source) language is chosen
 *     explicitly and is INDEPENDENT of the UI locale.
 *
 * Async safety: every async ingest/classify/demo/reopen is tagged with a
 * monotonically increasing request token. A completion whose token is no
 * longer the latest is DROPPED (stale), so navigating away or starting new
 * input can never let an older result overwrite a newer screen.
 *
 * Storage: new validated records are saved as schema-2 document snapshots with
 * explicit provenance (import | synthetic-demo). The Saved screen lists BOTH
 * schema-1 legacy pending records (loadAllSnapshots) and schema-2 document
 * records (loadAllDocumentSnapshots) without silently reclassifying either.
 */

import { useRef, useState } from 'preact/hooks'
import type {
  HauntedSnapshot,
  HauntedDocumentSnapshot,
  IngestionErrorCode,
  Lc03DocumentClassification,
  Lc03DocumentProvenance,
  LcBranchEvidence,
  ParagraphSpan,
  SelectedFindingRef,
  SourceDocument,
} from '../types'
import { ingestFile, ingestText, MAX_INPUT_LENGTH } from '../lib/ingestion'
import { classifyDocumentLc03, buildLc03SyntheticDemoDocument, legacyPendingDocument, classifyDocumentMultiBranch } from '../lib/classification'
import { LC03_RULE_VERSION } from '../lib/lc03'
import { LC_BRANCH_RULE_VERSION } from '../lib/lc-branches'
import { aggregateFindings, summarizeFindings } from '../lib/findings'
import { anchorReferences } from '../lib/anchor-text'
import { analyzeContract, llmFindingsToAggregated, defaultProvider, buildRestoredAnalysis, buildReconstructedAnalysis } from '../lib/llm-reader'
import type { LlmAnalysis, LlmFinding } from '../lib/llm-reader'
import { getReconstructedFixture, hasReconstructedStimulus, getReplayFixture, hasReplayStimulus } from '../lib/local-stimuli'
import { sha256Hex } from '../lib/hash'
import { saveReading, loadAllReadings, loadReading, restoreModelSelection, deleteReading, eraseAllLocal, listSavedSummaries } from '../lib/reading-history'
import { textChangedSinceSaved, textChangedOnReopen } from '../lib/text-changed'
import type { ThreeThing } from '../lib/three-things'
import { toggleThing, setRestatement, pruneToFindings } from '../lib/three-things'
export type { ThreeThing }
import { createSessionTrace } from '../lib/session-trace'
import type { SessionTrace } from '../lib/session-trace'
import { sessionTraceToJsonString } from '../lib/session-trace'
import type { LoadedReading, ReadingLoadError, ReadingDescriptor } from '../lib/reading-history'
import { buildPrintableHtml } from '../lib/export-html'
import type { LocaleCatalog } from '../lib/locale'
import { t } from '../lib/locale'
import { segmentParagraphs } from '../lib/segmentation'
import {
  loadAllSnapshots,
  loadSnapshot,
  saveDocumentSnapshot,
  loadDocumentSnapshot,
  loadAllDocumentSnapshots,
  deleteDocumentSnapshot,
  deleteSnapshot,
} from '../lib/storage'
import type { SnapshotLoadError } from '../lib/storage'
import type { DocIndexDescriptor, LoadedDocRecord } from '../lib/storage'
import type { AppError } from '../lib/locale'
import type { FixtureLang } from '../lib/lc03-demo'

export type AppScreen = 'entry' | 'reading' | 'saved-cards' | 'findings' | 'three-things'


/**
 * K14/K13-F2: a recorded (replay / reconstructed) contract's label is the contract's OWN heading (the first
 * non-empty line of the recorded text) when it looks like a heading (3 to 80 characters, no sentence-ending
 * punctuation); otherwise a neutral bilingual label. A file path is never used as a label.
 */
export const RECORDED_CONTRACT_FALLBACK_LABEL = 'Contrato grabado / Recorded contract'
export function recordedContractLabel(fx: { readonly source?: { readonly text?: unknown } } | null | undefined): string {
  const text = fx && fx.source && typeof fx.source.text === 'string' ? fx.source.text : ''
  const first = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? ''
  return first.length >= 3 && first.length <= 80 && !/[.!?:;]$/.test(first) ? first : RECORDED_CONTRACT_FALLBACK_LABEL
}

/** How the current reading document was produced. Includes 'legacy-pending'
 *  for reopened schema-1 records (read-only pending view, never reclassified). */
export type ReadingMode = Lc03DocumentProvenance | 'legacy-pending'

/** KiB limit surfaced in the INPUT_TOO_LARGE message. */
const MAX_INPUT_KIB = Math.round(MAX_INPUT_LENGTH / 1024)

export interface AppState {
  screen: AppScreen
  loading: boolean
  error: AppError | null
  // Current reading document (import or synthetic demo)
  doc: SourceDocument | null
  /** D10: true when the loaded document's text differs from a saved analysis of
   *  the same document (same label, different normalised hash). Informational
   *  notice only; no diff. */
  textChangedSinceSaved: boolean
  /** D7 / O3.1: the person's "three things" (up to 3 chosen findings with an
   *  optional one-line restatement each). Saved with the reading, reopened and
   *  exported. No ordering or score. */
  threeThings: readonly ThreeThing[]
  paragraphs: readonly ParagraphSpan[]
  classification: Lc03DocumentClassification | null
  readingMode: ReadingMode | null
  /**
   * Wave B additional branch findings (LC01/LC02/LC05/LC06), per paragraph index,
   * H/U only, for the IMPORT path only. Null for synthetic-demo and legacy-pending.
   * Recomputed deterministically from the source on reopen (not persisted), so the
   * storage schema is unchanged and no new trusted evidence is stored.
   */
  branchFindings: Readonly<Record<number, readonly LcBranchEvidence[]>> | null
  /**
   * LLM contract-reader analysis for the IMPORT path (Decision LLM-READER-01).
   * This is the NEW analysis architecture: a capable model reads the complete
   * contract and flags clauses potentially unfavorable to the accepting party,
   * each grounded in a verbatim source quote. Null until analysis runs; carries
   * an explicit non-'ok' status (with zero findings) when the model is
   * unavailable — the UI never fabricates findings.
   */
  llmAnalysis: LlmAnalysis | null
  /**
   * Analysis lifecycle for the import path: 'idle' (not yet sent to a provider —
   * nothing transmitted), 'running' (awaiting the model), 'done'. Import never
   * auto-transmits; the user triggers analysis explicitly after the disclosure.
   */
  analysisState: 'idle' | 'running' | 'done'
  /**
   * COMPREHENSION-WAVE (Jonás 2026-11-07): OPTIONAL intended-use context the
   * user may supply before analysis (e.g. "personal photos", "work files",
   * "sensitive information"). Skippable and editable. Sent to the provider
   * ALONGSIDE the contract only on the explicit analyze action and only when
   * present; it guides relevance/explanation and never suppresses the full
   * analysis. Empty string = not provided.
   */
  intendedUse: string
  /**
   * 1.3: the intended use RECORDED when a reconstructed/replay analysis was
   * produced (from the fixture provenance), shown read-only and labelled as
   * recorded — never attributed to the current participant. Empty for live/
   * paste readings (they use the typed `intendedUse`). Source language is 'es'.
   */
  recordedIntendedUse: string
  /**
   * COMPREHENSION-WAVE: the user's own notes and open questions for the personal
   * review summary. These are PRESENTATION/annotation layered on the separate
   * model analysis — never fed back into the model and never altering findings.
   * Persisted with a saved reading and restored on reopen; included in export.
   */
  notes: string
  questions: string
  /** A10: the Entry draft (pasted text + service label), kept in app state so
   *  leaving and returning to Entry does not lose it. */
  entryDraftText: string
  entryDraftLabel: string
  /** For the synthetic demo only: which fixed fixture source language. */
  fixtureLang: FixtureLang | null
  // Saved lists — schema-1 legacy pending + schema-2 document records
  legacySnapshots: HauntedSnapshot[]
  docSnapshots: HauntedDocumentSnapshot[]
  /** Schema-2 records paired with their REAL stored descriptor (defect 1): the
   *  UI reopens/deletes each card by the key it is actually stored under,
   *  including legacy build013 hash-only records. */
  docRecords: LoadedDocRecord[]
  indexDamaged: boolean
  docIndexDamaged: boolean
  snapshotPartialErrors: SnapshotLoadError[]
  docPartialErrors: SnapshotLoadError[]
  reopenError: AppError | null
  saveStatus: 'idle' | 'saving' | 'saved' | 'error'
  saveError: AppError | null
  // Wave C C1: saved reading history (versions), surfaced in the saved screen.
  readings: readonly LoadedReading[]
  readingsIndexDamaged: boolean
  readingsPartialErrors: readonly ReadingLoadError[]
  /** Pre-selected finding ids when a saved reading was reopened into the findings view. */
  reopenedSelection: readonly string[] | null
  /** True when a reopened reading recorded a rule version other than the current one. */
  reopenedRuleDrift: boolean
  /**
   * Defect 5 / 1.6: when the user activates "Ver en el contrato / Show in the
   * contract" on an anchored card, this carries the clause index to scroll to
   * and focus after navigating back to the reading screen. Null otherwise.
   * One-shot: the reading screen clears it after focusing.
   */
  pendingReadingFocus: { readonly clauseIndex: number } | null
  /**
   * Defect 6 / 1.6: reverse link — "Ver hallazgo {n}". When the user activates a
   * clause's see-finding link, this carries the finding id the findings screen
   * must reveal (expanding "Mostrar todos" when it is beyond the first five) and
   * focus, WITHOUT changing the user's current selection. One-shot; cleared by
   * the findings screen after it focuses the target card.
   */
  pendingFindingFocus: string | null
  /**
   * 5.3 (P6): true when the current reading's source text contains phrases that
   * look like agent-directed instructions. The text is treated as contract DATA
   * (never executed); the reading screen shows a NEUTRAL notice and the analyze
   * request carries the flag. Reset on every new document.
   */
  injectionDetected: boolean
}

const INITIAL: AppState = {
  screen: 'entry',
  loading: false,
  error: null,
  doc: null,
  textChangedSinceSaved: false,
  threeThings: [],
  paragraphs: [],
  classification: null,
  readingMode: null,
  branchFindings: null,
  llmAnalysis: null,
  analysisState: 'idle',
  intendedUse: '',
  recordedIntendedUse: '',  notes: '',
  questions: '',
  entryDraftText: '',
  entryDraftLabel: '',
  fixtureLang: null,
  legacySnapshots: [],
  docSnapshots: [],
  docRecords: [],
  indexDamaged: false,
  docIndexDamaged: false,
  snapshotPartialErrors: [],
  docPartialErrors: [],
  reopenError: null,
  saveStatus: 'idle',
  saveError: null,
  readings: [],
  readingsIndexDamaged: false,
  readingsPartialErrors: [],
  reopenedSelection: null,
  reopenedRuleDrift: false,
  pendingReadingFocus: null,
  pendingFindingFocus: null,
  injectionDetected: false,
}

export interface UseAppStateOptions {
  /** B11 (D9 / O3.2): when true, a local, text-free session timeline is kept.
   *  Default false → a no-op recorder that records nothing. */
  readonly sessionTraceEnabled?: boolean
}

export function useAppState(options: UseAppStateOptions = {}) {
  const [state, setState] = useState<AppState>(INITIAL)

  // D9 / O3.2: the local, text-free session trace. Created once; a no-op
  // recorder when the B11 session flag is off, so nothing is recorded. Held in
  // a ref so it survives re-renders without being React state (it is an
  // append-only log, not render-driving data).
  const traceRef = useRef<SessionTrace | null>(null)
  if (traceRef.current === null) {
    traceRef.current = createSessionTrace(options.sessionTraceEnabled === true)
  }
  const trace = traceRef.current

  // Monotonic request token for async stale-completion protection. Bumped on
  // every new async action AND on navigation (handleBack / open saved), so a
  // late-arriving classify/demo/ingest result for a superseded request is
  // dropped instead of overwriting the current screen.
  const requestToken = useRef(0)
  // 5.2 (P4): the in-flight analysis AbortController, so Cancel can abort the
  // client wait. Null when no analysis is running.
  const analysisAbort = useRef<AbortController | null>(null)
  function nextToken(): number {
    requestToken.current += 1
    return requestToken.current
  }
  function isCurrent(token: number): boolean {
    return token === requestToken.current
  }

  function setPartial(patch: Partial<AppState>) {
    setState((prev) => ({ ...prev, ...patch }))
  }

  function ingestionError(code: IngestionErrorCode): AppError {
    return code === 'INPUT_TOO_LARGE' ? { code, detail: { kib: MAX_INPUT_KIB } } : { code }
  }

  /** Shared post-ingest classification + screen commit (import path). */
  /** Build the per-paragraph-index branch-findings map for the IMPORT path. */
  async function computeBranchFindings(
    doc: SourceDocument,
    paragraphs: readonly ParagraphSpan[],
  ): Promise<Record<number, readonly LcBranchEvidence[]>> {
    const multi = await classifyDocumentMultiBranch(doc, paragraphs)
    const map: Record<number, readonly LcBranchEvidence[]> = {}
    if (multi.ok) {
      for (const p of multi.classification.paragraphs) {
        if (p.branchFindings.length > 0) map[p.span.index] = p.branchFindings
      }
    }
    return map
  }

  async function classifyAndShow(
    doc: SourceDocument,
    paragraphs: readonly ParagraphSpan[],
    token: number,
    injectionDetected = false,
  ) {
    const result = await classifyDocumentLc03(doc, paragraphs)
    if (!isCurrent(token)) return // stale — a newer action superseded this one
    if (!result.ok) {
      // A document-level failure (empty/hash/segmentation) surfaces as an error.
      setPartial({ loading: false, error: { code: 'ENCODING_ERROR' } })
      return
    }
    // Wave B: additional branch findings (H/U only) for the import path. Computed
    // from the SAME source; these feed the reader's LOCAL inline notes only.
    const branchFindings = await computeBranchFindings(doc, paragraphs)
    if (!isCurrent(token)) return
    // D10: a saved analysis of the SAME document (same label) with a DIFFERENT
    // normalised hash means the text changed since it was saved. Informational.
    const textChanged = textChangedSinceSaved(doc.label, doc.hash, listSavedSummaries())
    // LLM-READER-01 + architecture review: analysis is the MODEL path, but it is
    // NOT run automatically on import — the contract is NOT transmitted to any
    // provider until the user explicitly asks (privacy: no automatic
    // transmission). We land on the reading screen with llmAnalysis=null and an
    // 'idle' analysis state; the user triggers handleAnalyzeWithModel from there.
    setPartial({
      loading: false,
      error: null,
      doc,
      paragraphs,
      classification: result.classification,
      readingMode: 'import',
      branchFindings,
      llmAnalysis: null,
      analysisState: 'idle',
      intendedUse: '',
      recordedIntendedUse: '',
      notes: '',
      questions: '',
      fixtureLang: null,
      screen: 'reading',
      reopenedSelection: null,
      reopenedRuleDrift: false,
      saveStatus: 'idle',
      saveError: null,
      injectionDetected,
      textChangedSinceSaved: textChanged,
      threeThings: [],
    })
  }

  /**
   * Explicitly analyze the current contract with the configured model provider.
   * This is the ONLY place the contract is transmitted for analysis, and only on
   * an explicit user action AFTER the pre-analysis disclosure. When no provider
   * is configured it returns an honest unavailable status (zero findings, no
   * transmission). On success it moves to the findings screen.
   */
  async function handleAnalyzeWithModel() {
    const doc = state.doc
    if (!doc) return
    const token = nextToken()
    // 5.2 (P4): a cancellable analysis — the AbortController's signal is passed
    // to analyze(); handleCancelAnalysis aborts it. A cancelled run never lands
    // on findings and is never saved (the stale-token guard also drops it).
    const ctrl = new AbortController()
    analysisAbort.current = ctrl
    setPartial({ analysisState: 'running', error: null })
    const intendedUse = state.intendedUse.trim()
    let llmAnalysis
    try {
      llmAnalysis = await analyzeContract(doc, defaultProvider(), ctrl.signal, {
        ...(intendedUse ? { intendedUse } : {}),
        ...(state.injectionDetected ? { injectionDetected: true } : {}),
      })
    } catch {
      // An abort (or transport error) leaves the person on the reading screen;
      // nothing is fabricated or saved.
      if (isCurrent(token)) setPartial({ analysisState: 'idle' })
      analysisAbort.current = null
      return
    }
    analysisAbort.current = null
    if (!isCurrent(token)) return // cancelled/superseded — drop the late result
    // The analysis result (ok OR a non-ok failed/unavailable status) advances to
    // the findings view, where the SINGLE live region renders the honest message
    // after the screen switch (1.5). B8 (UX S4): on a non-ok analysis the
    // findings view offers NO Save/Export and shows no fabricated findings — the
    // person is never invited to save/export a reading that was not analysed.
    setPartial({
      analysisState: 'done',
      llmAnalysis,
      screen: 'findings',
      reopenedSelection: null,
      reopenedRuleDrift: false,
      saveStatus: 'idle',
      saveError: null,
    })
  }

  /** 5.2 (P4): cancel a running analysis — abort the client wait and return to
   *  the reading screen. A call already sent may still be charged to the
   *  operator ledger and is recoverable from the saved result (idempotency); the
   *  cancelled run is never saved here. */
  function handleCancelAnalysis() {
    if (analysisAbort.current) {
      analysisAbort.current.abort()
      analysisAbort.current = null
    }
    nextToken() // drop any late result for the aborted request
    setPartial({ analysisState: 'idle' })
  }

  /** COMPREHENSION-WAVE setters: optional intended-use context (reading screen,
   *  before analysis) and the personal-review notes/questions (findings screen).
   *  All are free-text, skippable, and editable; none alters the model analysis. */
  function setIntendedUse(value: string) {
    setPartial({ intendedUse: value })
  }
  function setNotes(value: string) {
    setPartial({ notes: value })
  }
  function setQuestions(value: string) {
    setPartial({ questions: value })
  }
  /** A10: persist the Entry draft (paste text + label) across navigation. */
  function setEntryDraft(text: string, label: string) {
    setPartial({ entryDraftText: text, entryDraftLabel: label })
  }

  async function handlePaste(text: string, label: string) {
    const token = nextToken()
    setPartial({ loading: true, error: null })
    const result = await ingestText(text, label, 'paste')
    if (!isCurrent(token)) return
    if (!result.ok) {
      setPartial({ loading: false, error: ingestionError(result.errorCode) })
      return
    }
    await classifyAndShow(result.doc, result.paragraphs, token, result.injectionDetected === true)
  }

  async function handleFile(file: File) {
    const token = nextToken()
    setPartial({ loading: true, error: null })
    const result = await ingestFile(file, file.name)
    if (!isCurrent(token)) return
    if (!result.ok) {
      setPartial({ loading: false, error: ingestionError(result.errorCode) })
      return
    }
    await classifyAndShow(result.doc, result.paragraphs, token, result.injectionDetected === true)
  }

  /**
   * Show the FIXED synthetic demonstration (the only W path). `exampleLang` is
   * the SOURCE language of the fixed fixture text — NOT the UI locale, and it
   * never swaps the contract/source/evidence when the UI language changes.
   * User text is never passed here.
   */
  async function handleSyntheticDemo(exampleLang: FixtureLang) {
    const token = nextToken()
    setPartial({ loading: true, error: null })
    const demo = await buildLc03SyntheticDemoDocument(exampleLang)
    if (!isCurrent(token)) return
    const paragraphs = segmentParagraphs(demo.source.text)
    setPartial({
      loading: false,
      error: null,
      doc: demo.source,
      paragraphs,
      classification: demo.classification,
      readingMode: 'synthetic-demo',
      branchFindings: null,
      // B5: the demo is a rules-based reading with no model analysis; clear any
      // analysis carried over from a previously analysed document.
      llmAnalysis: null,
      analysisState: 'idle',
      injectionDetected: false,
      intendedUse: '',
      recordedIntendedUse: '',
      notes: '',
      questions: '',
      fixtureLang: exampleLang,
      screen: 'reading',
      reopenedSelection: null,
      reopenedRuleDrift: false,
      saveStatus: 'idle',
      saveError: null,
    })
  }

  /**
   * Defect 1 / 2 / 23 (1.3): load the RECONSTRUCTED Dropbox reading entirely
   * client-side — NO backend, NO key, NO network, NO ledger touch. The fixture
   * (src/lib/reconstructed-fixture.json, built by eval/build-reconstructed.mjs)
   * embeds the LF-normalised source text; we ingest it through the SAME
   * ingestText (so the hash binds to exactly what the UI ingests), re-ground
   * every recorded quote with the same groundQuote the live path uses, and
   * rebuild the LlmAnalysis through the ONE shared constructor
   * (buildReconstructedAnalysis → buildRestoredAnalysis). Loadable from first-use
   * state, including after storage is cleared (the fixture is bundled, not
   * stored). The analysis is labelled 'reconstructed' in its provenance; the UI
   * shows the RECONSTRUCTED label as real DOM text. The recorded intended use is
   * restored read-only. Lost fields show «no conservado / not retained».
   */
  async function handleLoadReconstruction() {
    const token = nextToken()
    setPartial({ loading: true, error: null })
    // 1.2: the fixture is loaded from the ignored local-fixtures dir via
    // import.meta.glob; on a clean clone it is absent. The entry control is
    // hidden in that case (reconstructionAvailable=false), so this is a guard.
    const fx = getReconstructedFixture()
    if (!fx) { setPartial({ loading: false }); return }
    // Ingest the embedded LF-normalised source text (the hash matches the
    // fixture's recorded hash). Label it with the source language 'es'.
    const ing = await ingestText(fx.source.text, recordedContractLabel(fx), 'paste')
    if (!isCurrent(token)) return
    if (!ing.ok) { setPartial({ loading: false, error: ingestionError(ing.errorCode) }); return }
    // Defect 23: the source language is KNOWN for this fixture — set it so the
    // clause list + quotes carry lang="es" regardless of UI locale.
    const doc: SourceDocument = { ...ing.doc, lang: fx.source.lang }
    // Classify for the clause structure (import path, H/U/N — never W). The model
    // reading (reconstruction) is what drives the findings, not these rules.
    const cls = await classifyDocumentLc03(doc, ing.paragraphs)
    if (!isCurrent(token)) return
    if (!cls.ok) { setPartial({ loading: false, error: { code: 'ENCODING_ERROR' } }); return }
    const branchFindings = await computeBranchFindings(doc, ing.paragraphs)
    if (!isCurrent(token)) return
    const built = buildReconstructedAnalysis(fx, doc.text, doc.hash)
    setPartial({
      loading: false,
      error: null,
      doc,
      paragraphs: ing.paragraphs,
      classification: cls.classification,
      readingMode: 'import',
      branchFindings,
      llmAnalysis: built.analysis,
      analysisState: 'done',
      // 1.3: on a RECONSTRUCTED reading the typed intended-use field starts
      // EMPTY (the participant may type one; it is shown as not sent). The
      // RECORDED use (from the fixture provenance) is shown read-only, labelled
      // as recorded — never attributed to the participant.
      intendedUse: '',
      recordedIntendedUse: fx.provenance.recordedIntendedUse ?? '',
      notes: '',
      questions: '',
      fixtureLang: null,
      screen: 'reading',
      reopenedSelection: null,
      reopenedRuleDrift: false,
      saveStatus: 'idle',
      saveError: null,
      pendingReadingFocus: null,
      pendingFindingFocus: null,
      injectionDetected: false,
    })
  }

  /**
   * 2.6 (b6): load a REPLAY reading from a hash-bound replay fixture
   * (src/local-fixtures/replay-fixture.json, built by eval/build-replay.mjs from
   * a retained live raw result). Identical client-side path to the RECONSTRUCTED
   * loader — NO backend, NO key, NO network, NO ledger touch — but the provenance
   * is 'replay' and the label is the REPLAY wording. Loadable from first-use and
   * after storage is cleared (the fixture is bundled-in on the test machine,
   * absent on a clean clone). Records the source requestId + original capturedAt
   * via the fixture provenance (buildReconstructedAnalysis carries them through).
   */
  async function handleLoadReplay() {
    const token = nextToken()
    setPartial({ loading: true, error: null })
    const fx = getReplayFixture()
    if (!fx) { setPartial({ loading: false }); return }
    const ing = await ingestText(fx.source.text, recordedContractLabel(fx), 'paste')
    if (!isCurrent(token)) return
    if (!ing.ok) { setPartial({ loading: false, error: ingestionError(ing.errorCode) }); return }
    const doc: SourceDocument = { ...ing.doc, lang: fx.source.lang }
    const cls = await classifyDocumentLc03(doc, ing.paragraphs)
    if (!isCurrent(token)) return
    if (!cls.ok) { setPartial({ loading: false, error: { code: 'ENCODING_ERROR' } }); return }
    const branchFindings = await computeBranchFindings(doc, ing.paragraphs)
    if (!isCurrent(token)) return
    const built = buildReconstructedAnalysis(fx, doc.text, doc.hash)
    setPartial({
      loading: false,
      error: null,
      doc,
      paragraphs: ing.paragraphs,
      classification: cls.classification,
      readingMode: 'import',
      branchFindings,
      llmAnalysis: built.analysis,
      analysisState: 'done',
      intendedUse: '',
      recordedIntendedUse: fx.provenance.recordedIntendedUse ?? '',
      notes: '',
      questions: '',
      fixtureLang: null,
      screen: 'reading',
      reopenedSelection: null,
      reopenedRuleDrift: false,
      saveStatus: 'idle',
      saveError: null,
      pendingReadingFocus: null,
      pendingFindingFocus: null,
      injectionDetected: false,
    })
  }

  async function handleSave() {
    if (!state.doc || !state.classification || !state.readingMode) return
    // Legacy pending records are read-only; they are never re-saved as a
    // schema-2 document (that would relabel a pending record as evaluated).
    if (state.readingMode === 'legacy-pending') return
    setPartial({ saveStatus: 'saving', saveError: null })
    const result = await saveDocumentSnapshot(
      state.doc,
      state.paragraphs,
      state.classification,
      state.readingMode,
      state.readingMode === 'synthetic-demo' ? (state.fixtureLang ?? undefined) : undefined,
    )
    if (result.ok) { trace.saved(); setPartial({ saveStatus: 'saved' }) }
    else setPartial({ saveStatus: 'error', saveError: { code: result.errorCode } })
  }

  async function handleOpenSavedCards() {
    // 5.2c: navigating away while an analysis runs also cancels the client wait
    // and clears the 'running' state (never left stuck).
    if (analysisAbort.current) {
      analysisAbort.current.abort()
      analysisAbort.current = null
    }
    nextToken() // navigation: drop any in-flight classify/demo result
    const legacy = loadAllSnapshots()
    const docs = await loadAllDocumentSnapshots()
    const readingsResult = await loadAllReadings()
    setPartial({
      screen: 'saved-cards',
      analysisState: state.analysisState === 'running' ? 'idle' : state.analysisState,
      legacySnapshots: legacy.snapshots,
      indexDamaged: legacy.indexDamaged,
      snapshotPartialErrors: legacy.partialErrors,
      docSnapshots: docs.snapshots,
      docRecords: docs.records,
      docIndexDamaged: docs.indexDamaged,
      docPartialErrors: docs.partialErrors,
      readings: readingsResult.readings,
      readingsIndexDamaged: readingsResult.indexDamaged,
      readingsPartialErrors: readingsResult.partialErrors,
      reopenError: null,
    })
  }

  /**
   * Reopen a saved READING version (C1 completion). Loads + validates the entry,
   * re-derives the document classification from its EXACT stored source (never
   * trusting stored classification as authority), recomputes branch findings,
   * maps the saved selected subset onto the current finding ids, flags recorded
   * rule-identity drift, and lands on the findings view with that subset
   * pre-selected so the user can review and re-export it. A corrupt entry fails
   * visibly (reopenError) without touching other records.
   */
  async function handleReopenReading(descriptor: ReadingDescriptor) {
    const token = nextToken()
    const loaded = await loadReading(descriptor)
    if (!isCurrent(token)) return
    if (!loaded.ok) {
      setPartial({ reopenError: { code: loaded.errorCode === 'NOT_FOUND' ? 'NOT_FOUND' : 'PARSE_ERROR' } })
      return
    }
    const entry = loaded.entry
    const source = entry.source
    const paragraphs = segmentParagraphs(source.text)

    // Re-derive classification from the stored source. Imports re-classify via
    // the live evaluator; synthetic-demo rebuilds its fixed fixture. Legacy is
    // not a saved-reading provenance. This preserves "validate before treating
    // as current evidence".
    let classification
    let branchFindings: Record<number, readonly LcBranchEvidence[]> | null = null
    if (entry.provenance === 'synthetic-demo') {
      const demo = await buildLc03SyntheticDemoDocument((entry.fixtureLang ?? 'es') as FixtureLang)
      classification = demo.classification
    } else {
      const res = await classifyDocumentLc03(source, paragraphs)
      if (!isCurrent(token)) return
      if (!res.ok) { setPartial({ reopenError: { code: 'PARSE_ERROR' } }); return }
      classification = res.classification
      branchFindings = await computeBranchFindings(source, paragraphs)
      if (!isCurrent(token)) return
    }

    // Rule-identity DRIFT (CENTRAL 2134Z gap 1): compare the STORED rule identity
    // (persisted at save) against the CURRENT one. A7 (1.6a): a MODEL reading
    // (entry.llmFindings present) is NOT a rules reading — no ruleDrift is
    // computed or shown for it (the closure computed it undisclosed). Only
    // rules/demo readings get drift detection.
    const current = { lc03: LC03_RULE_VERSION, branch: LC_BRANCH_RULE_VERSION }
    let ruleDrift: boolean
    if (entry.llmFindings) {
      ruleDrift = false // model reading: rule drift does not apply
    } else if (entry.provenance === 'synthetic-demo') {
      ruleDrift = false // the demo is a fixed fixture re-derived under the current rule
    } else if (!entry.ruleIdentity) {
      ruleDrift = true // legacy reading with no recorded rule identity
    } else {
      const usedBranch = branchFindings != null && Object.keys(branchFindings).length > 0
      ruleDrift =
        entry.ruleIdentity.lc03RuleVersion !== current.lc03 ||
        (entry.ruleIdentity.branchRuleVersion !== '' && entry.ruleIdentity.branchRuleVersion !== current.branch) ||
        (usedBranch && entry.ruleIdentity.branchRuleVersion === '')
    }

    // Map saved selected anchors -> current finding ids. An anchor whose finding
    // no longer exists (rule change) is simply not pre-selected (honest).
    const summary = summarizeFindings(aggregateFindings(classification, branchFindings))
    const currentIds = new Set(summary.all.map((f) => f.id))
    const reopenedSelection = entry.selectedFindings
      .map((ref) => `${ref.source}:${ref.paragraphIndex}`)
      .filter((id) => currentIds.has(id))

    // Defect 11 / A1: a saved LLM analysis is restored through the ONE shared
    // constructor (never hand-built). Provenance is restored from the record;
    // older records without it default to a 'replay' of the saved identity (not
    // a fabricated live 'anthropic'/truncated=false).
    let llmAnalysis = null
    if (entry.llmFindings) {
      const lf = entry.llmFindings
      // 2.7 (F25): a reopened reading is NOT a live call now — it is a REPLAY of
      // the saved analysis. Relabel a stored 'live' provenance to 'replay' while
      // PRESERVING its original capturedAt (the live capture time). A record with
      // no provenance also defaults to 'replay'.
      const prov = lf.provenance
        ? { ...lf.provenance, kind: 'replay' as const }
        : {
            kind: 'replay' as const,
            model: lf.model,
            provider: null,
            schemaVersion: lf.schemaVersion,
            truncated: false,
            stoppedForBudget: false,
            capturedAt: null,
          }
      llmAnalysis = buildRestoredAnalysis({
        sourceText: source.text,
        sourceHash: entry.sourceHash,
        findings: lf.findings as unknown as LlmFinding[],
        synthesis: lf.synthesis ? { ...lf.synthesis } : null,
        provenance: prov,
      })
    }

    setPartial({
      doc: source,
      paragraphs,
      classification,
      readingMode: entry.provenance,
      branchFindings,
      llmAnalysis,
      // C-3 (D10): on reopen, show the "text changed" notice when another saved
      // version with the same label has a different normalised hash.
      textChangedSinceSaved: textChangedOnReopen(source.label, entry.sourceHash, listSavedSummaries()),
      // COMPREHENSION-WAVE: restore the saved intended-use context and the
      // user's personal notes/questions so the review summary reopens intact.
      intendedUse: typeof entry.intendedUse === 'string' ? entry.intendedUse : '',
      // 1.3: the recorded-use read-only label is driven by the live stimulus
      // load (fixture provenance), not persisted per saved reading; a reopened
      // reading does not re-show it.
      recordedIntendedUse: '',
      notes: typeof entry.notes === 'string' ? entry.notes : '',
      questions: typeof entry.questions === 'string' ? entry.questions : '',
      // D7 / O3.1: restore the person's three things (finding id + restatement).
      threeThings: Array.isArray(entry.threeThings)
        ? entry.threeThings.filter((tt) => tt && typeof tt.findingId === 'string').map((tt) => ({ findingId: tt.findingId, restatement: typeof tt.restatement === 'string' ? tt.restatement : '' }))
        : [],
      fixtureLang: entry.fixtureLang ? (entry.fixtureLang as FixtureLang) : null,
      screen: 'findings',
      // Defect 10: restore the EXACT saved model-finding subset by stable
      // finding id (model findings share paragraphs, so the source:paragraphIndex
      // anchor is not unique for them). Delegated to the pure
      // restoreModelSelection helper (unit-tested) so the derivation is not
      // hidden inside the hook. Non-model readings keep the rule-path map.
      reopenedSelection: llmAnalysis
        ? restoreModelSelection(entry.selectedFindings, llmAnalysis.findings.map((f) => f.id))
        : reopenedSelection,
      reopenedRuleDrift: ruleDrift,
      saveStatus: 'idle',
      saveError: null,
      error: null,
      reopenError: null,
      injectionDetected: false,
    })
  }

  /** Reopen a schema-2 document record through the validated async path, by its
   *  full provenance-qualified identity (an import and a demo of the same bytes
   *  are distinct records, so this never returns the wrong one). */
  async function handleReopenDocument(descriptor: DocIndexDescriptor) {
    const token = nextToken()
    const result = await loadDocumentSnapshot(descriptor)
    if (!isCurrent(token)) return
    if (!result.ok) {
      setPartial({ reopenError: { code: result.errorCode } })
      return
    }
    const snap = result.snapshot
    // Wave B: recompute branch findings deterministically from the stored source
    // for IMPORT records only (never persisted; demo stays null). Keeps storage
    // schema unchanged and stores no new trusted evidence.
    const branchFindings = snap.provenance === 'import'
      ? await computeBranchFindings(snap.source, snap.paragraphs)
      : null
    if (!isCurrent(token)) return
    setPartial({
      doc: snap.source,
      paragraphs: snap.paragraphs,
      classification: snap.classification,
      readingMode: snap.provenance,
      branchFindings,
      // B5: opening another document must clear the previous document's model
      // analysis (a schema-2 record has no stored model analysis to restore).
      llmAnalysis: null,
      analysisState: 'idle',
      injectionDetected: false,
      intendedUse: '',
      notes: '',
      questions: '',
      fixtureLang: snap.fixtureLang ?? null,
      screen: 'reading',
      saveStatus: 'idle',
      saveError: null,
      error: null,
      reopenError: null,
    })
  }

  /**
   * Reopen a LEGACY schema-1 pending record into the reader WITHOUT
   * reclassifying it. The stored snapshot is re-validated for shape by
   * loadSnapshot (a corrupt legacy record is rejected with a localized error);
   * its paragraphs are then wrapped by legacyPendingDocument so every clause
   * stays explicitly 'pending'. No LC03 evaluation is performed and the stored
   * record is never mutated or relabeled.
   */
  async function handleReopenLegacy(hash: string) {
    const token = nextToken()
    const result = loadSnapshot(hash)
    if (!isCurrent(token)) return
    if (!result.ok) {
      setPartial({ reopenError: { code: result.errorCode } })
      return
    }
    const snap = result.snapshot
    const classification = legacyPendingDocument(snap.source, snap.paragraphs)
    setPartial({
      doc: snap.source,
      paragraphs: snap.paragraphs,
      classification,
      readingMode: 'legacy-pending',
      branchFindings: null,
      // B5: a legacy pending record has no model analysis; clear any prior one.
      llmAnalysis: null,
      analysisState: 'idle',
      injectionDetected: false,
      intendedUse: '',
      notes: '',
      questions: '',
      fixtureLang: null,
      screen: 'reading',
      saveStatus: 'idle',
      saveError: null,
      error: null,
      reopenError: null,
    })
  }

  function handleDeleteDocument(descriptor: DocIndexDescriptor) {
    deleteDocumentSnapshot(descriptor)
    void handleOpenSavedCards()
  }

  /** Delete a legacy schema-1 record (kept readable, never reclassified). */
  function handleDeleteLegacy(hash: string) {
    deleteSnapshot(hash)
    void handleOpenSavedCards()
  }

  // ── Wave C: closing findings view, versioned reading save, printable export ──

  /** Go from the reader to the closing findings view (import + synthetic demo). */
  function handleShowFindings() {
    if (!state.doc || !state.classification || !state.readingMode) return
    setPartial({ screen: 'findings', saveStatus: 'idle', saveError: null })
  }

  // ── D7 / O3.1: My three things ──────────────────────────────────────────────
  /** Go to the three-things screen from Findings. Prune any chosen id that is no
   *  longer among the current findings (defensive; keeps the set valid). */
  function handleShowThreeThings() {
    const ids = (currentFindingsSummary()?.all ?? []).map((f) => f.id)
    setPartial({ screen: 'three-things', threeThings: pruneToFindings(state.threeThings, ids), saveStatus: 'idle', saveError: null })
  }
  /** Toggle a finding in/out of the chosen three (max 3; adding a 4th refused). */
  function handleToggleThreeThing(findingId: string) {
    const next = toggleThing(state.threeThings, findingId)
    // Record which way the toggle went (chosen vs removed) + the new count.
    if (next.length > state.threeThings.length) trace.threeChosen(findingId, next.length)
    else if (next.length < state.threeThings.length) trace.threeRemoved(findingId, next.length)
    setPartial({ threeThings: next })
  }
  /** Set the person's one-line restatement for a chosen finding. */
  function handleSetThreeThingRestatement(findingId: string, restatement: string) {
    // Record ONLY the restatement length (a character count), never the text.
    trace.threeRestated(findingId, restatement.length)
    setPartial({ threeThings: setRestatement(state.threeThings, findingId, restatement) })
  }
  /** Back from three-things to findings. */
  function handleThreeThingsBack() {
    setPartial({ screen: 'findings', saveStatus: 'idle', saveError: null })
  }

  /** Outcome 2 two-way link: from a reading-screen mark to the findings view,
   *  pre-selecting that finding so it is visible even beyond the first five. */
  /**
   * Defect 6 / 1.6: reverse two-way link from a clause to its finding card.
   * Navigate to the findings view and request the target card be revealed
   * (the screen expands "Mostrar todos" when the target is beyond the first
   * five) and focused — WITHOUT replacing the user's current selection (the
   * old behaviour reset selection to just [id]). Selection is owned by the
   * findings screen; by leaving `reopenedSelection` null the default (up-to-
   * five) selection stands and is not clobbered.
   */
  function handleSeeFinding(id: string) {
    trace.cardOpened(id)
    setPartial({ screen: 'findings', pendingFindingFocus: id, saveStatus: 'idle', saveError: null })
  }

  /** One-shot: the findings screen calls this after it reveals + focuses the target. */
  function clearPendingFindingFocus() {
    setPartial({ pendingFindingFocus: null })
  }

  /**
   * Build the aggregated findings summary for the CURRENT document. When an LLM
   * analysis is present (import path, new architecture), the findings come from
   * the MODEL (grounded, bilingual, resolved for `lang`). When the model is
   * unavailable the summary is empty (the screen shows the honest status
   * message separately). Rules-path classification is used only when there is
   * no LLM analysis (synthetic demo / legacy reopen).
   */
  function currentFindingsSummary(lang: 'es' | 'en' = 'en', catalog?: LocaleCatalog) {
    if (state.llmAnalysis) {
      // Model path uses its OWN labels (never the rules-state "Evidencia
      // insuficiente"). Three cases (manifestation-and-ops 1b):
      //  • potentially-abusive → "Posiblemente abusiva" + the fixed hedge line;
      //  • practical-disadvantage → "Desventaja práctica" (no abusive line);
      //  • missing/unknown type → NEUTRAL "Punto señalado" (no abusive line).
      // (UX alternative for the fallback: "Observación sin clasificar /
      // Unclassified observation" — recorded, not used.) The fixed hedge line is
      // ABUSIVE-ONLY (1c card order item 2). A catalog-less caller is a
      // programming error; it keeps aligned EN strings so no third wording drifts.
      if (!catalog) {
        return summarizeFindings(
          llmFindingsToAggregated(state.llmAnalysis, lang, {
            category: 'Haunted Terms', stateLabel: 'Practical disadvantage',
            stateLabelAbusive: 'Potentially abusive', stateLabelFlagged: 'Flagged point',
            hedge: 'This is an observation from the analysis, not a legal conclusion.',
            party: '', conditions: '', crossRefs: '',
          }),
        )
      }
      const labels = {
        category: t(catalog, 'taxonomy.llm'),
        stateLabel: t(catalog, 'model.label.disadvantage'),
        stateLabelAbusive: t(catalog, 'model.label.abusive'),
        stateLabelFlagged: t(catalog, 'model.label.flagged'),
        hedge: t(catalog, 'model.hedge.observation'),
        party: '', conditions: '', crossRefs: '',
      }
      // A4 / defect 5+7: pass the rendered paragraph spans so the adapter
      // computes each finding's `anchor` (and a real `grounded`). The findings
      // screen keys its "Ver en el contrato" link and its "no pudimos ubicar"
      // notice off that anchor.
      const paras = state.paragraphs.map((p) => ({ index: p.index, start: p.start, end: p.end }))
      return summarizeFindings(llmFindingsToAggregated(state.llmAnalysis, lang, labels, paras))
    }
    if (!state.classification) return summarizeFindings([])
    return summarizeFindings(aggregateFindings(state.classification, state.branchFindings))
  }

  /**
   * Outcome 2 (option T): model findings for in-text anchoring on the reading
   * screen — grounded [start,end), 1-based document-order n, observationType,
   * and the localized badge + abusive hedge. Document order matches the findings
   * list. Empty unless an 'ok' LLM analysis exists.
   */
  function manifestFindings(_lang: 'es' | 'en', catalog: LocaleCatalog) {
    const a = state.llmAnalysis
    if (!a || a.status !== 'ok') return []
    const abusiveLabel = t(catalog, 'model.label.abusive')
    const disadvantageLabel = t(catalog, 'model.label.disadvantage')
    const flaggedLabel = t(catalog, 'model.label.flagged')
    const hedge = t(catalog, 'model.hedge.observation')
    // document order by source start (same ordering llmFindingsToAggregated uses)
    const ordered = a.findings.slice().sort((x, y) => x.start - y.start)
    return ordered.map((f, i) => {
      const abusive = f.observationType === 'potentially-abusive'
      const known = abusive || f.observationType === 'practical-disadvantage'
      return {
        id: f.id,
        start: f.start,
        end: f.end,
        n: i + 1,
        observationType: f.observationType,
        badge: abusive ? abusiveLabel : known ? disadvantageLabel : flaggedLabel,
        ...(abusive ? { hedge } : {}),
      }
    })
  }

  /** Map selected finding ids -> SelectedFindingRef anchors (no classification change). */
  function refsForSelected(selectedIds: readonly string[]): SelectedFindingRef[] {
    const all = currentFindingsSummary().all
    const set = new Set(selectedIds)
    return all.filter((f) => set.has(f.id)).map((f) => ({
      paragraphIndex: f.paragraphIndex,
      // A7 (1.6a): model findings carry no source/state. The SelectedFindingRef
      // schema still requires them for the rules anchor scheme, so a model ref
      // records neutral defaults (source 'lc03', state 'U') and is restored by
      // its `findingId` (defect 10), never by these fields.
      source: f.source ?? 'lc03',
      state: f.state ?? 'U',
      // Defect 10: model findings share paragraphs, so the paragraphIndex anchor
      // is not a unique key for them — record the finding id so reopen restores
      // the EXACT saved subset (not all ids). Rules findings omit it.
      ...(f.kind === 'model' ? { findingId: f.id } : {}),
    }))
  }

  /** Save a NEW version-preserving local reading with the user-selected subset. */
  function handleSaveReading(selectedIds: readonly string[]) {
    if (!state.doc || !state.readingMode || state.readingMode === 'legacy-pending') return
    setPartial({ saveStatus: 'saving', saveError: null })
    // Persist the rule identity in effect NOW (CENTRAL 2134Z gap 1): the current
    // LC03 import rule version + the branch rule version (empty when no branches
    // applied to this reading's findings). Compared against current on reopen.
    const usedBranch = state.branchFindings != null && Object.keys(state.branchFindings).length > 0
    const ruleIdentity = {
      lc03RuleVersion: LC03_RULE_VERSION,
      branchRuleVersion: usedBranch ? LC_BRANCH_RULE_VERSION : '',
    }
    // SECOND-PASS gap 2: persist the actual LLM analysis (bilingual findings,
    // offsets, provenance) so reopen can DISPLAY it without a paid re-analysis.
    const llmFindings = state.llmAnalysis && state.llmAnalysis.status === 'ok'
      ? {
          model: state.llmAnalysis.model,
          schemaVersion: state.llmAnalysis.schemaVersion,
          // A1 / defect 11: persist the real provenance so reopen restores it
          // faithfully (kind/provider/truncated/stoppedForBudget/capturedAt)
          // instead of inventing a 'live anthropic, truncated:false' record.
          provenance: {
            kind: state.llmAnalysis.provenance.kind,
            model: state.llmAnalysis.provenance.model,
            provider: state.llmAnalysis.provenance.provider,
            schemaVersion: state.llmAnalysis.provenance.schemaVersion,
            truncated: state.llmAnalysis.provenance.truncated,
            stoppedForBudget: state.llmAnalysis.provenance.stoppedForBudget,
            capturedAt: state.llmAnalysis.provenance.capturedAt,
            ...(state.llmAnalysis.provenance.requestId != null
              ? { requestId: state.llmAnalysis.provenance.requestId }
              : {}),
            ...(typeof state.llmAnalysis.provenance.rawSaved === 'boolean'
              ? { rawSaved: state.llmAnalysis.provenance.rawSaved }
              : {}),
          },
          ...(state.llmAnalysis.synthesis
            ? {
                synthesis: {
                  scopeAndParties: state.llmAnalysis.synthesis.scopeAndParties,
                  practicalEffects: state.llmAnalysis.synthesis.practicalEffects,
                  relationships: state.llmAnalysis.synthesis.relationships,
                  coverage: state.llmAnalysis.synthesis.coverage,
                  missingDocuments: state.llmAnalysis.synthesis.missingDocuments,
                  overallUncertainty: state.llmAnalysis.synthesis.overallUncertainty,
                },
              }
            : {}),
          findings: state.llmAnalysis.findings.map((f) => ({
            id: f.id, acceptingParty: f.acceptingParty, disadvantage: f.disadvantage,
            conditions: f.conditions, uncertainty: f.uncertainty, literal: f.literal,
            start: f.start, end: f.end, location: f.location, crossReferences: f.crossReferences,
            ...(f.observationType ? { observationType: f.observationType } : {}),
            ...(f.legalQualification ? { legalQualification: f.legalQualification } : {}),
            ...(f.benefitsOrAlternatives ? { benefitsOrAlternatives: f.benefitsOrAlternatives } : {}),
            ...(f.plainLanguage ? { plainLanguage: f.plainLanguage } : {}),
            ...(f.illustrativeExample ? { illustrativeExample: f.illustrativeExample } : {}),
            ...(f.relatedPassages && f.relatedPassages.length > 0 ? { relatedPassages: f.relatedPassages } : {}),
          })),
        }
      : undefined
    const result = saveReading(
      state.doc,
      state.readingMode,
      state.readingMode === 'synthetic-demo' ? (state.fixtureLang ?? undefined) : undefined,
      refsForSelected(selectedIds),
      state.doc.label,
      ruleIdentity,
      llmFindings,
      { intendedUse: state.intendedUse, notes: state.notes, questions: state.questions, threeThings: state.threeThings },
    )
    if (result.ok) { trace.saved(); setPartial({ saveStatus: 'saved' }) }
    else setPartial({ saveStatus: 'error', saveError: { code: result.errorCode === 'QUOTA' ? 'QUOTA_EXCEEDED' : result.errorCode === 'SERIALIZATION_ERROR' ? 'SERIALIZATION_ERROR' : 'PARSE_ERROR' } })
  }

  /** Build a safe printable HTML report and hand it to the caller-provided sink. */
  function buildExportHtml(selectedIds: readonly string[], lang: 'es' | 'en', catalog: LocaleCatalog): string | null {
    if (!state.doc || !state.readingMode) return null
    // SECOND-PASS gap 6: build the summary in the REQUESTED language so the
    // export uses the correct ES/EN inline text (not the default 'es').
    const summary = currentFindingsSummary(lang, catalog)
    const set = new Set(selectedIds)
    const selected = summary.all.filter((f) => set.has(f.id))
    const syn = state.llmAnalysis && state.llmAnalysis.synthesis
      ? {
          scopeAndParties: lang === 'es' ? state.llmAnalysis.synthesis.scopeAndParties.es : state.llmAnalysis.synthesis.scopeAndParties.en,
          practicalEffects: lang === 'es' ? state.llmAnalysis.synthesis.practicalEffects.es : state.llmAnalysis.synthesis.practicalEffects.en,
          relationships: lang === 'es' ? state.llmAnalysis.synthesis.relationships.es : state.llmAnalysis.synthesis.relationships.en,
          coverage: lang === 'es' ? state.llmAnalysis.synthesis.coverage.es : state.llmAnalysis.synthesis.coverage.en,
          missingDocuments: state.llmAnalysis.synthesis.missingDocuments,
          // O1.1 (P-05): the export repeats the missing documents as an anchored
          // list (paragraph number when located, not-located marker otherwise).
          missingDocumentsAnchored: state.paragraphs.length > 0
            ? anchorReferences(state.llmAnalysis.synthesis.missingDocuments, state.paragraphs, state.doc.text)
            : undefined,
          overallUncertainty: lang === 'es' ? state.llmAnalysis.synthesis.overallUncertainty.es : state.llmAnalysis.synthesis.overallUncertainty.en,
        }
      : undefined
    const html = buildPrintableHtml({
      label: state.doc.label,
      sourceHash: state.doc.hash,
      provenance: state.readingMode,
      fixtureLang: state.fixtureLang ?? undefined,
      selected,
      totalAvailable: summary.total,
      savedAt: new Date().toISOString(),
      lang,
      // 1.5a / Defect 23: pass the source language so every quote carries lang.
      ...(state.doc.lang ? { sourceLang: state.doc.lang } : {}),
      // 1.3: the recorded (recon/replay) use shown read-only in the export.
      ...(state.recordedIntendedUse.trim() ? { recordedIntendedUse: state.recordedIntendedUse.trim() } : {}),
      ...(syn ? { synthesis: syn } : {}),
      // 1.1: the model-analysis provenance meta for the export (model path only).
      ...(state.llmAnalysis
        ? {
            analysisProvenance: {
              kind: state.llmAnalysis.provenance.kind,
              model: state.llmAnalysis.provenance.model,
              schemaVersion: state.llmAnalysis.provenance.schemaVersion,
              status: state.llmAnalysis.status,
              truncated: state.llmAnalysis.provenance.truncated,
              requestId: state.llmAnalysis.provenance.requestId ?? null,
              ...(typeof state.llmAnalysis.provenance.rawSaved === 'boolean'
                ? { rawSaved: state.llmAnalysis.provenance.rawSaved }
                : {}),
            },
            // 5.1 (P3): "what this reading covered" in the export.
            coverage: {
              charsAnalyzed: state.doc.text.length,
              truncated: state.llmAnalysis.truncated,
              rejectedUngrounded: state.llmAnalysis.rejectedUngrounded,
              provenanceKind: state.llmAnalysis.provenance.kind,
            },
          }
        : {}),
      // COMPREHENSION-WAVE: the reader's own context + personal review notes.
      ...(state.intendedUse.trim() ? { intendedUse: state.intendedUse.trim() } : {}),
      ...(state.notes.trim() ? { notes: state.notes } : {}),
      ...(state.questions.trim() ? { questions: state.questions } : {}),
      // D7 / O3.1: the person's three things, resolved to label + restatement +
      // the finding's consequence line, for the export.
      ...(state.threeThings.length
        ? {
            threeThings: state.threeThings.map((tt) => {
              const f = summary.all.find((x) => x.id === tt.findingId)
              return {
                label: f?.inline?.stateLabel ?? f?.inline?.category ?? '',
                restatement: tt.restatement,
                consequence: f?.inline?.consequence ?? '',
              }
            }),
          }
        : {}),
    }, catalog)
    // D9 / O3.2: record the export event (no text, just that it happened).
    if (html) trace.exported()
    return html
  }

  /**
   * B11 (UX S3, option b): session-entry hash match. Given pasted text, LF-
   * normalise + hash it the SAME way ingestText does (5.3) and compare to the
   * stimulus source hash. Returns 'replay' | 'reconstructed' when it matches an
   * available stimulus (REPLAY preferred), else null. Nothing is sent; the typed
   * text is not used — the bundled stimulus is loaded. Pure w.r.t. side effects
   * until the caller invokes the matching loader.
   */
  async function matchStimulus(pastedText: string): Promise<'replay' | 'reconstructed' | null> {
    const normalized = pastedText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    const h = await sha256Hex(normalized)
    const replay = getReplayFixture()
    if (replay && replay.source.hash === h) return 'replay'
    const recon = getReconstructedFixture()
    if (recon && recon.source.hash === h) return 'reconstructed'
    return null
  }

  /** B11: load the recorded-analysis stimulus matched by matchStimulus (REPLAY
   *  if available, else RECONSTRUCTED). Nothing is sent. */
  async function handleSessionStimulus(kind: 'replay' | 'reconstructed') {
    if (kind === 'replay') await handleLoadReplay()
    else await handleLoadReconstruction()
  }

  function handleBack() {
    // 5.2c: leaving the reader while an analysis is running must never leave the
    // state stuck at 'running'. Back performs the same explicit cancel as the
    // Cancel button (the possible-charge copy is disclosed on the running
    // screen): abort the client wait and reset analysisState to 'idle'. The
    // token bump drops any late result for the aborted request.
    if (analysisAbort.current) {
      analysisAbort.current.abort()
      analysisAbort.current = null
    }
    nextToken() // navigation: drop any in-flight async result
    setPartial({ screen: 'entry', error: null, reopenError: null, analysisState: 'idle' })
  }

  /** B9 (UX S5): delete ONE saved reading version, then refresh the saved list. */
  function handleDeleteReading(descriptor: ReadingDescriptor) {
    deleteReading(descriptor)
    void handleOpenSavedCards()
  }

  /** B9 (UX S5): erase EVERYTHING saved in this browser (keeps the locale), then
   *  refresh the saved list (now empty). The bundled stimuli stay loadable. */
  function handleEraseAllLocal() {
    eraseAllLocal(true)
    void handleOpenSavedCards()
  }

  /** Back from the findings view to the reader (keeps the current document). */
  function handleBackToReading() {
    setPartial({ screen: 'reading', saveStatus: 'idle', saveError: null })
  }

  /**
   * Defect 5 / 1.6: forward link — "Ver en el contrato / Show in the contract".
   * Navigate from the findings view back to the reading screen and request that
   * the given clause be scrolled to and focused. The clause index comes from the
   * card's anchor (computed by the adapter); an unanchored card never offers
   * this link, so a valid clauseIndex is always present here.
   */
  function handleShowInContract(clauseIndex: number) {
    trace.clauseExpanded(`c${clauseIndex}`)
    setPartial({
      screen: 'reading',
      saveStatus: 'idle',
      saveError: null,
      pendingReadingFocus: { clauseIndex },
    })
  }

  /** One-shot: the reading screen calls this after it focuses the pending clause. */
  function clearPendingReadingFocus() {
    setPartial({ pendingReadingFocus: null })
  }

  return {
    state,
    handlePaste,
    handleFile,
    handleSyntheticDemo,
    handleLoadReconstruction,
    reconstructionAvailable: hasReconstructedStimulus(),
    handleLoadReplay,
    replayAvailable: hasReplayStimulus(),
    handleSave,
    handleOpenSavedCards,
    handleReopenDocument,
    handleReopenLegacy,
    handleReopenReading,
    handleDeleteReading,
    handleEraseAllLocal,
    handleDeleteDocument,
    handleDeleteLegacy,
    handleBack,
    handleShowFindings,
    handleShowThreeThings,
    handleToggleThreeThing,
    handleSetThreeThingRestatement,
    handleThreeThingsBack,
    handleAnalyzeWithModel,
    handleCancelAnalysis,
    matchStimulus,
    handleSessionStimulus,
    setIntendedUse,
    setNotes,
    setQuestions,
    setEntryDraft,
    handleBackToReading,
    currentFindingsSummary,
    manifestFindings,
    handleSeeFinding,
    handleShowInContract,
    clearPendingReadingFocus,
    clearPendingFindingFocus,
    handleSaveReading,
    buildExportHtml,
    // D9 / O3.2: the local, text-free session trace recorder (no-op when the
    // B11 flag is off). Components call its recorders for finding interactions;
    // `exportSessionTraceJson` serialises the timeline for a local JSON export.
    sessionTrace: trace,
    exportSessionTraceJson: () => sessionTraceToJsonString(trace),
  }
}
