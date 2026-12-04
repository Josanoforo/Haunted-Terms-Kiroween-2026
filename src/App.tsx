/**
 * App — root component for Haunted Terms S1
 *
 * Routes between Entry, Reading and SavedCards screens.
 * Owns the shared locale state: English is the only interface language (no selector, no stored choice).
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Fragment } from 'preact'
import { useAppState } from './hooks/useAppState'
import { useLocale } from './hooks/useLocale'
import { EntryScreen } from './components/EntryScreen'
import { ReadingScreen } from './components/ReadingScreen'
import { SavedCardsScreen } from './components/SavedCardsScreen'
import { estimateWait, type CalibrationData } from './lib/estimate'
import calibration from './lib/estimates.json'
import { FindingsScreen } from './components/FindingsScreen'
import { ThreeThingsScreen } from './components/ThreeThingsScreen'
import { analysisStatusMessage } from './lib/analysis-status'
import { t, tStr } from './lib/locale'
import { readLegalProvenanceFlag } from './lib/provenance-label'
import { anchorReferences } from './lib/anchor-text'
import { useReviewJob, type PrivateOpenFailure } from './hooks/useReviewJob'
import { DossierInput } from './components/DossierInput'
import { ReviewJobScreen } from './components/ReviewJobScreen'
import { ExampleDesk } from './components/ExampleDesk'
import { PrivateDossierScreen } from './components/PrivateDossierScreen'
import { pd } from './lib/private-dossier-locale'
import { BrandFooter } from './components/BrandKit'
import { formatObservedTime, rt } from './lib/review-locale'
import { cue } from './lib/source-cue-locale'
import { buildReviewHtml, reviewExportFileName } from './lib/review-export'
import type { ReviewDraft, ReviewEnvelope } from './lib/review-types'
import { emptyDraft } from './lib/review-types'
import { readRuntimeConfig } from './lib/runtime-config'
import type { GuideSnapshot } from './lib/guide'

/** D8: a safe export filename carrying the document label and the date, e.g.
 *  "haunted-terms-Dropbox-2026-11-09.html". The label is slugified to safe
 *  characters; a missing label falls back to a generic stem. Exported for tests. */
export function exportFileName(label: string | undefined, _lang: 'es' | 'en'): string {
  const date = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
  const slug = (label ?? '').normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)
  return `haunted-terms-${slug || 'reading'}-${date}.html`
}

/** B11 (UX S3) / D9 (O3.2): read the session-entry start flag from the URL once.
 *  `?session=1`, `?session`, or `#session` turns on paste-only session mode AND
 *  the local text-free session trace. Guarded for non-browser envs. */
function readSessionFlag(): boolean {
  try {
    const loc = typeof window !== 'undefined' ? window.location : null
    if (!loc) return false
    const q = new URLSearchParams(loc.search || '')
    return q.get('session') === '1' || q.has('session') || /(^|[#&])session(=1)?($|&)/.test(loc.hash || '')
  } catch { return false }
}

/** The gateway's local-only reader route (remote review off, no save). Same constant as the gateway's STATIC_READER. */
const LOCAL_ONLY_ROUTE = '/reader-static.html'

/** True when the in-memory draft holds anything the visitor entered. */
function draftInProgress(d: ReviewDraft): boolean {
  const c = d.context
  return (
    d.sources.length > 0 ||
    d.composerText.trim() !== '' ||
    d.composerTitle.trim() !== '' ||
    c.partyType !== '' ||
    c.country.trim() !== '' ||
    c.usage.trim() !== '' ||
    c.explanation.trim() !== ''
  )
}

export function App() {
  const { lang, catalog } = useLocale()

  // K15 S9ab: durable multi-document review. The draft, the retained job handle and the validated
  // envelope live in this hook (so they survive a language switch and navigation). `reviewView`
  // only chooses which review screen replaces the Entry screen; it never changes useAppState.
  const review = useReviewJob()
  // Release pages only: the gateway-written page configuration can open the dossier input directly. Without
  // it (the ordinary bilingual app) the Entry screen comes first, as before.
  const [runtimeConfig] = useState(() => readRuntimeConfig())
  const [reviewView, setReviewView] = useState<'none' | 'input' | 'job' | 'retained' | 'example' | 'private'>(
    () => (runtimeConfig !== null && runtimeConfig.entry === 'dossier' ? 'input' : 'none'),
  )
  // Private dossier page (gateway configuration review: 'private'): the dossier input offers "Save private
  // dossier" instead of the AI review, and a saved dossier reopens on its own screen. No run is ever started.
  const privatePage = runtimeConfig !== null && runtimeConfig.review === 'private'
  // Which door opened the input screen (display only; it never changes what is sent).
  const [reviewIntent, setReviewIntent] = useState<'review' | 'local'>('review')
  // S9d: the plain result of the last review export (null when none). Rendered by the review screens
  // through the catalog so a language switch re-renders it; it is cleared when the review view changes.
  const [reviewNote, setReviewNote] = useState<{ ok: boolean; file?: string } | null>(null)

  // B11 / D9: the session flag, read once at mount (before useAppState so the
  // trace recorder is created with the right enabled state).
  const sessionMode = readSessionFlag()
  // C-12 (Legal §3.1): the provenance-labels flag, off by default.
  const legalProvenanceLabels = readLegalProvenanceFlag()

  // Keep the document language (<html lang>) English on every entry, whatever the served HTML or an old
  // stored preference said. This affects assistive technologies and hyphenation, not contract source
  // text — which is never translated (passages that differ carry their own lang attribute).
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  const {
    state,
    handlePaste,
    handleFile,
    handleSyntheticDemo,
    handleLoadReconstruction,
    reconstructionAvailable,
    handleLoadReplay,
    replayAvailable,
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
    sessionTrace,
    exportSessionTraceJson,
  } = useAppState({ sessionTraceEnabled: sessionMode })

  // D8: a transient export status ("Downloaded {file}" or a plain error),
  // surfaced through the SINGLE app status region (no second live region).
  const [exportMsg, setExportMsg] = useState<string | null>(null)

  // D9 / O3.2: record every screen change into the local, text-free trace.
  // One effect keyed on state.screen captures all navigation paths (import,
  // demo, replay, reconstruct, reopen, back) uniformly. A no-op when the B11
  // flag is off (the recorder itself records nothing).
  useEffect(() => {
    sessionTrace.screen(state.screen)
    setExportMsg(null) // D8: clear a transient export message on navigation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen])

  // A7: a per-screen document.title so screen-reader users and browser tabs
  // name the current screen (and the product), in the active locale.
  useEffect(() => {
    if (reviewView === 'retained') {
      document.title = `${rt(lang, 'ret.heading')} · Haunted Terms`
      return
    }
    if (reviewView !== 'none' && state.screen === 'entry') {
      document.title = reviewView === 'example'
        ? `${cue(lang, 'desk.title')} · Haunted Terms`
        : reviewView === 'private'
          ? `${pd(lang, 'pd.screen.heading')} · Haunted Terms`
          : `${rt(lang, reviewView === 'input' ? 'input.heading' : 'job.heading')} · Haunted Terms`
      return
    }
    const key = state.screen === 'reading' ? 'doc.title.reading'
      : state.screen === 'findings' ? 'doc.title.findings'
      : state.screen === 'three-things' ? 'doc.title.findings'
      : state.screen === 'saved-cards' ? 'doc.title.saved'
      : 'doc.title.entry'
    document.title = t(catalog, key as Parameters<typeof t>[1])
  }, [state.screen, catalog, reviewView, lang])

  /** Build the printable HTML and hand it to the browser via a Blob download
   *  (local only — no upload, no network, no public link). D8: the filename
   *  carries the document label and the date, and Export announces success or
   *  a plain error. */
  function handleExport(selectedIds: readonly string[]) {
    const html = buildExportHtml(selectedIds, lang, catalog)
    if (!html) { setExportMsg(t(catalog, 'export.status.error')); return }
    try {
      const fileName = exportFileName(state.doc?.label, lang)
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      // Release the object URL shortly after the click is dispatched.
      setTimeout(() => URL.revokeObjectURL(url), 0)
      setExportMsg(tStr(catalog, 'export.status.downloaded', fileName))
    } catch {
      // local export is best-effort; surface a plain error, change nothing else.
      setExportMsg(t(catalog, 'export.status.error'))
    }
  }

  /** D9 / O3.2: download the local, text-free session trace as JSON (session
   *  mode only; local Blob, no upload, no network). */
  function handleDownloadSessionTrace() {
    try {
      const json = exportSessionTraceJson()
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `haunted-terms-session-trace-${Date.now()}.json`
      document.body.appendChild(a)
      a.click()
      document.body.removeChild(a)
      setTimeout(() => URL.revokeObjectURL(url), 0)
    } catch {
      /* local export is best-effort; failure leaves state unchanged */
    }
  }

  // ── Keyboard / screen-reader focus follows navigation ──────────────────────
  // When the user actually navigates between screens (Entry ↔ Reading ↔ Saved,
  // including reopening a saved record into Reading), move focus to the
  // destination <main> landmark. The landmark carries a localized accessible
  // name (aria-label) and is programmatically focusable (tabIndex={-1}) without
  // joining the natural Tab order, so native Tab flow after the landmark is
  // preserved.
  //
  // `state.screen` is the navigation signal and is the ONLY dependency of this
  // effect. Locale switching, form typing and save/status changes never alter
  // `state.screen`, so they never move focus. The initial page load is skipped
  // via `didNavigate` so the app does not steal focus on first render.
  //
  // useLayoutEffect (not useEffect) so focus moves synchronously right after
  // the destination screen is committed to the DOM — before paint — which is
  // the correct, flicker-free moment to relocate keyboard/screen-reader focus.
  const mainRef = useRef<HTMLElement | null>(null)
  const didNavigate = useRef(false)

  // K13 (K1 D6): the located missing-documents list is derived data; it is rebuilt only when the analysis,
  // the paragraphs or the document change, not on every render (typing, locale switch, save status).
  // Same inputs, same output as the inline call it replaces. (Hook is before any early return.)
  const llmSynthesisForAnchors = state.llmAnalysis && state.llmAnalysis.synthesis ? state.llmAnalysis.synthesis : null
  const anchorDocText = state.doc ? state.doc.text : null
  const missingDocumentsAnchored = useMemo(
    () => (llmSynthesisForAnchors && anchorDocText !== null && state.paragraphs.length > 0
      ? anchorReferences(llmSynthesisForAnchors.missingDocuments, state.paragraphs, anchorDocText)
      : null),
    [llmSynthesisForAnchors, state.paragraphs, anchorDocText],
  )

  useLayoutEffect(() => {
    // Skip the very first render (initial page load) — do not steal focus.
    if (!didNavigate.current) {
      didNavigate.current = true
      return
    }
    mainRef.current?.focus()
  }, [state.screen])

  // K15 S9ab: focus follows ACTUAL review navigation only (Entry ↔ input ↔ job). Locale switches,
  // polling updates and typing never change `reviewView`, so they never move focus.
  const didNavigateReview = useRef(false)
  useLayoutEffect(() => {
    if (!didNavigateReview.current) {
      didNavigateReview.current = true
      return
    }
    mainRef.current?.focus()
  }, [reviewView])

  // "Bring a guide": the snapshot the visitor confirmed, bound to the job it created. Ordinary sends clear it.
  const [guideRun, setGuideRun] = useState<GuideSnapshot | null>(null)
  async function handlePrepareReview(guide?: GuideSnapshot) {
    // The single explicit "Review documents" action: create then run, in sequence. The hook guards a
    // double click and discards anything that arrives after the user left; the job screen opens as soon
    // as the job exists (and the action is still current).
    setGuideRun(guide ?? null)
    await review.reviewDocuments({
      onReady: (jobId) => {
        if (guide !== undefined) setGuideRun({ ...guide, jobId })
        setReviewView('job')
      },
    })
  }
  function handleReconnectReview() {
    // A private page, or a retained handle that has its own private-save entry, reopens the saved dossier on its
    // read-only screen (owner GET, never a run). A legacy single handle with no entry stays an assisted review.
    setReviewView(privatePage || handleRoutesPrivate ? 'private' : 'job')
    void review.reconnect()
  }
  // The one explicit "Save private dossier" action: create-only (no run), then the private screen.
  async function handleSavePrivate() {
    const saved = await review.savePrivateDossier()
    if (saved) setReviewView('private')
  }
  // Reopen one entry of the private saved-dossier list. A failure stays on the input screen, under that entry.
  const [privateOpenFailure, setPrivateOpenFailure] = useState<{ jobId: string; reason: PrivateOpenFailure } | null>(null)
  async function handleOpenPrivateSaved(jobId: string) {
    setPrivateOpenFailure(null)
    const r = await review.openPrivateSaved(jobId)
    if (r.ok) setReviewView('private')
    else if (r.reason !== 'busy') setPrivateOpenFailure({ jobId, reason: r.reason })
  }
  // The input screen shows what is really stored each time it is opened (another tab may have saved or erased).
  // Connected (same-origin / configured) page that is not the private page: entries of earlier private saves are
  // still listed from local metadata and open on the same read-only screen. Only per-job entries count; the
  // ambiguous legacy single handle is never listed as private. No save action is added here.
  // Only a gateway page configured for same-origin review qualifies. An ordinary build that merely carries
  // VITE_HT_ANALYSIS_ENDPOINT (runtimeConfig === null) never gets the history list or private routing.
  const sameOriginPage = runtimeConfig !== null && runtimeConfig.review === 'same-origin'
  const connectedPage = sameOriginPage && review.configured
  const handleRoutesPrivate = (privatePage || sameOriginPage) && review.handleIsPrivate
  const historyView = useMemo(() => {
    if (!connectedPage) return null
    const own = review.privateList.entries.filter((e) => !e.legacy)
    if (own.length === 0) return null
    return { problem: null, damaged: 0, entries: own.map((e, i) => ({ ...e, ordinal: own.length - i })) }
  }, [connectedPage, review.privateList])
  useEffect(() => {
    if ((privatePage || connectedPage) && reviewView === 'input') review.refreshPrivateList()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewView, privatePage, connectedPage])
  function handlePrivateAnother() {
    // Leaves the saved dossier screen for the input screen. With an unsaved draft in memory this returns to it
    // unchanged. Without one (for example after a reload) only the draft is reset to empty; the saved handle
    // and the server copy are never touched here.
    review.disconnect()
    review.setLinkPrevious(false)
    if (!draftInProgress(review.draft)) review.setDraft(() => emptyDraft())
    setReviewIntent('review')
    setReviewView('input')
  }
  function handleLeaveReview(next: 'none' | 'input') {
    // Stops UI monitoring only. The backend job is never cancelled by navigation.
    review.disconnect()
    // Editing a retained review's documents is an explicit revision flow; starting fresh from the
    // entry screen is not. (Linkage is still sent only if the sources or context really changed.)
    if (next === 'input') review.setLinkPrevious(review.handle !== null)
    setReviewIntent('review')
    setReviewView(next)
  }

  // ── K15 S9d: local retention, offline reopen and report export ─────────────
  // Opening a retained copy and exporting are local actions. Nothing here creates, runs, resumes or
  // cancels a job; the only network read is the explicit "check current state" button of the offline view.
  useEffect(() => {
    // The Saved screen always shows what is really stored (validated), and an old open error never lingers.
    if (state.screen === 'saved-cards') {
      if (reviewView !== 'retained') review.closeRetained()
      void review.refreshSnapshots()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.screen])

  useEffect(() => {
    setReviewNote(null)
  }, [reviewView])

  // The single status region announces a save result (visible text is also in the screen).
  const saveKind = review.snapshotStatus.kind
  useEffect(() => {
    if (review.snapshotStatus.kind === 'saved') {
      const s = review.snapshotStatus
      setExportMsg(
        s.duplicate
          ? rt(lang, 'save.duplicate', { time: formatObservedTime(lang, s.savedAt) })
          : rt(lang, 'save.saved', { state: rt(lang, `state.${s.state}` as Parameters<typeof rt>[1]), time: formatObservedTime(lang, s.savedAt) }),
      )
    } else if (review.snapshotStatus.kind === 'error') {
      setExportMsg(rt(lang, `save.error.${review.snapshotStatus.error}` as Parameters<typeof rt>[1]))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveKind])

  async function handleOpenRetained(id: string) {
    const ok = await review.openRetained(id)
    if (ok) setReviewView('retained')
  }
  function handleCloseRetained() {
    review.closeRetained()
    setReviewView('none')
  }
  function downloadReviewHtml(html: string, fileName: string) {
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  function exportReview(env: ReviewEnvelope, observedAt: string, origin: 'retained' | 'live') {
    try {
      const html = buildReviewHtml({ envelope: env, observedAt, origin, lang })
      const file = reviewExportFileName(env, observedAt)
      downloadReviewHtml(html, file)
      setReviewNote({ ok: true, file })
      setExportMsg(rt(lang, 'rx.done', { file }))
    } catch {
      setReviewNote({ ok: false })
      setExportMsg(rt(lang, 'rx.fail'))
    }
  }
  function handleExportRetained() {
    if (review.retained) exportReview(review.retained.envelope, review.retained.savedAt, 'retained')
  }
  function handleExportLive() {
    if (review.envelope) exportReview(review.envelope, new Date().toISOString(), 'live')
  }
  /** "Erase everything saved here" also removes the retained review copies (same user action). */
  function handleEraseEverything() {
    handleEraseAllLocal()
    review.eraseRetained()
    if (reviewView === 'retained') setReviewView('none')
  }

  // Defect 3 / 1.5: ONE persistent polite status region, owned by App so it
  // survives the screen change from Reading → Findings that occurs the moment
  // analysis completes. The region is always in the DOM (empty before the user
  // acts), fed by the SAME pure helper the reading screen used, so it announces
  // started → ready / zero / truncated / failed across the screen switch.
  // Reconstruction loading announces its own short message via the same helper
  // input (analysisState 'done' + status 'ok'). The reading screen no longer
  // carries its own live region (single-live-region invariant).
  const statusMessage = analysisStatusMessage(
    catalog,
    state.analysisState,
    state.llmAnalysis ? state.llmAnalysis.status : null,
    state.llmAnalysis ? state.llmAnalysis.findings.length : undefined,
    state.llmAnalysis ? state.llmAnalysis.truncated : undefined,
    state.llmAnalysis ? state.llmAnalysis.provenance.stoppedForBudget : undefined,
  )

  let screen
  const exampleHref = `${((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/').replace(/\/?$/, '/')}examples/lantern-vault.en.html`
  if (state.screen === 'reading' && state.doc && state.classification && state.readingMode) {
    screen = (
      <ReadingScreen
        doc={state.doc}
        classification={state.classification}
        readingMode={state.readingMode}
        branchFindings={state.branchFindings}
        saveStatus={state.saveStatus}
        saveError={state.saveError}
        onSave={handleSave}
        onShowFindings={
          state.readingMode === 'synthetic-demo' || (state.readingMode === 'import' && state.llmAnalysis)
            ? handleShowFindings
            : undefined
        }
        onAnalyze={state.readingMode === 'import' && !state.llmAnalysis ? handleAnalyzeWithModel : undefined}
        onCancel={handleCancelAnalysis}
        sourceChars={state.doc ? state.doc.text.length : undefined}
        waitEstimate={state.doc
          ? estimateWait(state.doc.text.length, state.doc.lang === 'en' ? 'en' : 'es', calibration as CalibrationData)
          : null}
        analysisState={state.analysisState}
        injectionDetected={state.injectionDetected}
        textChangedSinceSaved={state.textChangedSinceSaved}
        analysisResultStatus={state.llmAnalysis ? state.llmAnalysis.status : null}
        analysisTotal={state.llmAnalysis ? state.llmAnalysis.findings.length : undefined}
        analysisTruncated={state.llmAnalysis ? state.llmAnalysis.truncated : undefined}
        analysisProvenanceKind={state.llmAnalysis ? state.llmAnalysis.provenance.kind : null}
        analysisRawSaved={state.llmAnalysis ? state.llmAnalysis.provenance.rawSaved : undefined}
        recordedIntendedUse={state.recordedIntendedUse}
        sourceLang={state.doc ? (state.doc.lang ?? null) : null}
        manifestFindings={state.readingMode === 'import' ? manifestFindings(lang, catalog) : undefined}
        onSeeFinding={handleSeeFinding}
        pendingReadingFocus={state.pendingReadingFocus}
        onClearReadingFocus={clearPendingReadingFocus}
        intendedUse={state.intendedUse}
        onSetIntendedUse={state.readingMode === 'import' ? setIntendedUse : undefined}
        onBack={handleBack}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    )
  } else if (state.screen === 'findings') {
    screen = (
      <FindingsScreen
        summary={currentFindingsSummary(lang, catalog)}
        synthesis={state.llmAnalysis && state.llmAnalysis.synthesis
          ? {
              scopeAndParties: lang === 'es' ? state.llmAnalysis.synthesis.scopeAndParties.es : state.llmAnalysis.synthesis.scopeAndParties.en,
              practicalEffects: lang === 'es' ? state.llmAnalysis.synthesis.practicalEffects.es : state.llmAnalysis.synthesis.practicalEffects.en,
              relationships: lang === 'es' ? state.llmAnalysis.synthesis.relationships.es : state.llmAnalysis.synthesis.relationships.en,
              coverage: lang === 'es' ? state.llmAnalysis.synthesis.coverage.es : state.llmAnalysis.synthesis.coverage.en,
              missingDocuments: state.llmAnalysis.synthesis.missingDocuments,
              overallUncertainty: lang === 'es' ? state.llmAnalysis.synthesis.overallUncertainty.es : state.llmAnalysis.synthesis.overallUncertainty.en,
            }
          : null}
        analysisStatus={state.llmAnalysis ? state.llmAnalysis.status : null}
        missingDocumentsAnchored={missingDocumentsAnchored}
        analysisMessage={state.llmAnalysis ? (lang === 'es' ? state.llmAnalysis.message.es : state.llmAnalysis.message.en) : null}
        analysisProvenanceKind={state.llmAnalysis ? state.llmAnalysis.provenance.kind : null}
        analysisRawSaved={state.llmAnalysis ? state.llmAnalysis.provenance.rawSaved : undefined}
        legalProvenanceLabels={legalProvenanceLabels}
        analysisDate={state.llmAnalysis && state.llmAnalysis.provenance.capturedAt
          ? new Date(state.llmAnalysis.provenance.capturedAt).toLocaleDateString(lang === 'es' ? 'es-MX' : 'en-US', { year: 'numeric', month: 'long', day: 'numeric' })
          : ''}
        sourceLang={state.doc ? (state.doc.lang ?? null) : null}
        initialSelectedIds={state.reopenedSelection}
        ruleDrift={state.reopenedRuleDrift}
        notes={state.notes}
        questions={state.questions}
        onSetNotes={state.llmAnalysis ? setNotes : undefined}
        onSetQuestions={state.llmAnalysis ? setQuestions : undefined}
        intendedUse={state.intendedUse}
        onSetIntendedUse={
          state.llmAnalysis &&
          (state.llmAnalysis.provenance.kind === 'reconstructed' || state.llmAnalysis.provenance.kind === 'replay')
            ? setIntendedUse
            : undefined
        }
        recordedIntendedUse={state.recordedIntendedUse}
        coverage={state.llmAnalysis && state.llmAnalysis.status === 'ok'
          ? {
              charsAnalyzed: state.doc ? state.doc.text.length : 0,
              truncated: state.llmAnalysis.truncated,
              rejectedUngrounded: state.llmAnalysis.rejectedUngrounded,
              provenanceKind: state.llmAnalysis.provenance.kind,
            }
          : null}
        isDemo={state.readingMode === 'synthetic-demo'}
        saveStatus={state.saveStatus}
        saveError={state.saveError}
        onSaveReading={handleSaveReading}
        onExport={handleExport}
        onShowInContract={handleShowInContract}
        pendingFindingFocus={state.pendingFindingFocus}
        onClearFindingFocus={clearPendingFindingFocus}
        onBack={handleBackToReading}
        onShowThreeThings={state.llmAnalysis ? handleShowThreeThings : undefined}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    )
  } else if (state.screen === 'three-things') {
    screen = (
      <ThreeThingsScreen
        summary={currentFindingsSummary(lang, catalog)}
        chosen={state.threeThings}
        provenanceLabel={state.llmAnalysis ? (lang === 'es' ? state.llmAnalysis.message.es : state.llmAnalysis.message.en) : null}
        catalog={catalog}
        onToggle={handleToggleThreeThing}
        onSetRestatement={handleSetThreeThingRestatement}
        onSeeClause={handleSeeFinding}
        onBack={handleThreeThingsBack}
        lang={lang}
        mainRef={mainRef}
      />
    )
  } else if (state.screen === 'saved-cards') {
    screen = (
      <SavedCardsScreen
        snapshots={state.legacySnapshots}
        indexDamaged={state.indexDamaged}
        partialErrors={state.snapshotPartialErrors}
        docRecords={state.docRecords}
        docIndexDamaged={state.docIndexDamaged}
        docPartialErrors={state.docPartialErrors}
        reopenError={state.reopenError}
        readings={state.readings}
        readingsIndexDamaged={state.readingsIndexDamaged}
        readingsPartialErrors={state.readingsPartialErrors}
        onReopenReading={handleReopenReading}
        onDeleteReading={handleDeleteReading}
        onEraseAll={handleEraseEverything}
        reviewListing={review.snapshotListing}
        onOpenReview={(id) => { void handleOpenRetained(id) }}
        onDeleteReview={(id) => { void review.deleteSnapshot(id) }}
        reviewOpenError={review.retainedError}
        reviewNotice={review.snapshotNotice}
        onReopenDocument={handleReopenDocument}
        onReopenLegacy={handleReopenLegacy}
        onDeleteDocument={handleDeleteDocument}
        onDeleteLegacy={handleDeleteLegacy}
        onBack={handleBack}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    )
  } else {
    screen = (
      <EntryScreen
        loading={state.loading}
        error={state.error}
        onSubmitText={handlePaste}
        onSubmitFile={handleFile}
        onSyntheticDemo={handleSyntheticDemo}
        onLoadReconstruction={handleLoadReconstruction}
        reconstructionAvailable={reconstructionAvailable}
        onLoadReplay={handleLoadReplay}
        replayAvailable={replayAvailable}
        draftText={state.entryDraftText}
        draftLabel={state.entryDraftLabel}
        onDraftChange={setEntryDraft}
        sessionMode={sessionMode}
        onMatchStimulus={matchStimulus}
        onLoadStimulus={handleSessionStimulus}
        onOpenSaved={handleOpenSavedCards}
        reviewLabels={{
          title: rt(lang, 'entry.title'),
          body: rt(lang, 'entry.body'),
          newReview: privatePage ? pd(lang, 'pd.entry.start') : rt(lang, 'entry.newReview'),
          reconnect: privatePage || handleRoutesPrivate ? pd(lang, 'pd.reconnect') : rt(lang, 'entry.reconnect'),
          exampleLink: rt(lang, 'entry.example.link'),
          exampleNote: rt(lang, 'entry.example.note'),
          exampleHref,
        }}
        onNewReview={(intent) => { review.setLinkPrevious(false); setReviewIntent(intent === 'local' ? 'local' : 'review'); setReviewView('input') }}
        onOpenExample={() => setReviewView('example')}
        onReconnectReview={review.handle ? handleReconnectReview : undefined}
        privateEntry={privatePage ? { localHref: LOCAL_ONLY_ROUTE } : undefined}
        localOnlyPage={runtimeConfig !== null && runtimeConfig.review === 'off'}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    )
  }

  // K15 S9ab: the review screens replace the Entry screen while a review view is open. They are only
  // reachable from Entry, so every other screen (reading, findings, saved) is untouched.
  // K15 S9d: the offline view of a retained copy opens from the Saved screen, so it is shown whatever
  // the underlying screen is, and "back" returns to it.
  if (reviewView === 'retained' && review.retained !== null) {
    screen = (
      <ReviewJobScreen
        envelope={review.retained.envelope}
        handle={null}
        error={null}
        pending={null}
        monitoring={false}
        monitorStopped={null}
        handleNotSaved={false}
        onRun={() => {}}
        onResume={() => {}}
        onCancel={() => {}}
        onRefresh={() => {}}
        onStopFollowing={() => {}}
        onDiscardHandle={() => {}}
        onEditDraft={() => {}}
        onHome={handleCloseRetained}
        onExport={handleExportRetained}
        exportNote={reviewNote}
        retained={{
          record: review.retained,
          live: review.retainedLive,
          canCheck: review.configured,
          onCheck: () => { void review.checkRetainedLive() },
          onBack: handleCloseRetained,
        }}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    )
  } else if (reviewView !== 'none' && reviewView !== 'retained' && state.screen === 'entry') {
    screen = reviewView === 'example' ? (
      <ExampleDesk
        lang={lang}
        catalog={catalog}
        onBack={() => setReviewView('none')}
        reportHref={exampleHref}
        mainRef={mainRef}
      />
    ) : reviewView === 'private' ? (
      <PrivateDossierScreen
        envelope={review.envelope}
        error={review.error}
        loading={review.pending === 'refresh' || review.pending === 'create'}
        hasHandle={review.handle !== null}
        hasDraft={draftInProgress(review.draft)}
        listNote={review.privateListNote}
        onReload={() => { void review.reconnect() }}
        onBack={() => handleLeaveReview('none')}
        onAnother={handlePrivateAnother}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    ) : reviewView === 'input' ? (
      <DossierInput
        draft={review.draft}
        setDraft={review.setDraft}
        problems={review.problems}
        error={review.error}
        pending={review.pending}
        configured={review.configured}
        hasHandle={review.handle !== null}
        handleProblem={review.handleProblem}
        linkPrevious={review.linkPrevious}
        onSetLinkPrevious={review.setLinkPrevious}
        onPrepare={(guide) => handlePrepareReview(guide)}
        onReconnect={handleReconnectReview}
        onDiscardHandle={review.discardHandle}
        onBack={() => handleLeaveReview('none')}
        intent={reviewIntent}
        remoteOff={runtimeConfig !== null && runtimeConfig.review === 'off'}
        createUncertain={review.sendOutcome !== null && review.sendOutcome.step === 'create'}
        availability={review.availability}
        onRetryAvailability={() => { void review.retryAvailability() }}
        privateMode={privatePage}
        onSavePrivate={privatePage || connectedPage ? () => { void handleSavePrivate() } : undefined}
        privateSave={connectedPage}
        privateHistory={privatePage
          ? { view: review.privateList, note: review.privateListNote, failure: privateOpenFailure, onOpen: (id) => { void handleOpenPrivateSaved(id) } }
          : historyView !== null
            ? { view: historyView, note: null, failure: privateOpenFailure, onOpen: (id) => { void handleOpenPrivateSaved(id) } }
            : undefined}
        handlePrivate={!privatePage && handleRoutesPrivate}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    ) : (
      <ReviewJobScreen
        envelope={review.envelope}
        handle={review.handle}
        error={review.error}
        pending={review.pending}
        monitoring={review.monitoring}
        monitorStopped={review.monitorStopped}
        handleNotSaved={review.handleNotSaved}
        onRun={() => { void review.runReview() }}
        onResume={() => { void review.resumeReview() }}
        availability={review.availability}
        onRetryAvailability={() => { void review.retryAvailability() }}
        onCancel={() => { void review.cancelReview() }}
        onRefresh={() => { void review.reconnect() }}
        onStopFollowing={review.disconnect}
        onDiscardHandle={review.discardHandle}
        onEditDraft={() => handleLeaveReview('input')}
        onHome={() => handleLeaveReview('none')}
        startOutcome={
          review.sendOutcome !== null &&
          review.sendOutcome.step === 'run' &&
          review.envelope !== null &&
          review.sendOutcome.jobId === review.envelope.job.id
            ? { kind: review.sendOutcome.kind, error: review.sendOutcome.error }
            : null
        }
        guide={guideRun}
        onSave={() => { void review.saveSnapshot() }}
        snapshotStatus={review.snapshotStatus}
        onExport={handleExportLive}
        exportNote={reviewNote}
        lang={lang}
        catalog={catalog}
        mainRef={mainRef}
      />
    )
  }

  return (
    <Fragment>
      {/* A7: skip link — first focusable element; moves focus to the current
          screen's main landmark. Visible only when focused (CSS). */}
      <a
        href="#ht-main"
        class="skip-link"
        onClick={(e) => { e.preventDefault(); mainRef.current?.focus() }}
      >
        {t(catalog, 'a11y.skipToContent')}
      </a>
      {/* The single app-wide live region (defect 3 / 1.5). Visually hidden; its
          text is announced politely. It is the ONLY role="status" region in the
          app and is never unmounted by a screen change. */}
      <p class="app-status vh" role="status" aria-live="polite">{exportMsg ?? statusMessage}</p>
      {screen}
      {/* K15 S10d: shared closing chrome (decorative horizon band; no state, no text). */}
      <BrandFooter />
      {/* D9 / O3.2: in session mode only, a no-ceremony control to download the
          local, text-free session trace as JSON. Hidden when the flag is off. */}
      {sessionMode && (
        <footer class="session-trace-footer">
          <button type="button" class="btn btn--secondary" onClick={handleDownloadSessionTrace}>
            {t(catalog, 'session.trace.download')}
          </button>
          <p class="note session-trace-note">{t(catalog, 'session.trace.note')}</p>
        </footer>
      )}
    </Fragment>
  )
}
