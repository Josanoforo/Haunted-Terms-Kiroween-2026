/**
 * ReadingScreen — live bilingual LC03 evidence reader (Build013 task5)
 *
 * Renders a document-level LC03 classification produced by the import path
 * (H/U/N/error) or the fixed synthetic demonstration (W). Portrait eligibility
 * is W-only (LEGAL-STAGED-01): only a 'W' paragraph shows the ManifestationPanel
 * resident; H/U/N/error/pending are text-only.
 *
 * Invariance: contract source text, hash and span offsets are NEVER translated
 * — they render exactly as ingested. Only the evidence COPY (resolved from
 * message keys via the catalog) and the surrounding UI follow the UI locale.
 * Switching language re-renders copy but never changes source/hash/spans/state.
 *
 * Safety: every clause body and every evidence literal is rendered as a TEXT
 * node (never innerHTML) — ING-4 safeguard. The synthetic demo carries a
 * visible marker throughout; the import path carries an honest limited-coverage
 * notice (it does not claim to screen all clauses).
 */

import { useLayoutEffect, useRef, useEffect, useState } from 'preact/hooks'
import type { Ref, VNode } from 'preact'
import type {
  Lc03DocumentClassification,
  Lc03ParagraphClassification,
  Lc03Evidence,
  SourceDocument,
  LcBranchEvidence,
} from '../types'
import type { AppError, Lang, LocaleCatalog, LocaleKey } from '../lib/locale'
import { branchCategoryKey } from '../lib/findings'
import { t, tNum, tStr, resolveAppError } from '../lib/locale'
import { INTENDED_USE_MAX_LENGTH } from '../lib/llm-reader'
import { scrollIntoViewRM } from '../lib/reduced-motion'
import { anchorFindingsToClauses } from '../lib/manifestation'
import { contractLanguageNote } from '../lib/provenance-label'
import { ManifestationPanel } from './ManifestationPanel'
import type { ReadingMode } from '../hooks/useAppState'

const DATE_LOCALE: Record<Lang, string> = { es: 'es-MX', en: 'en-US' }

interface Props {
  doc: SourceDocument
  classification: Lc03DocumentClassification
  readingMode: ReadingMode
  /** Wave B additional branch findings (H/U only) per paragraph index, import path only. */
  branchFindings?: Readonly<Record<number, readonly LcBranchEvidence[]>> | null
  saveStatus: 'idle' | 'saving' | 'saved' | 'error'
  saveError: AppError | null
  onSave: () => void
  /** Wave C: go to the closing findings view to select + save/export (import/demo only). */
  onShowFindings?: () => void
  /** LLM-READER-01: explicitly analyze the import with the model provider (sends the
   *  contract to the server-side proxy). Only present on the import path. */
  onAnalyze?: () => void
  /** 5.2 (P4): cancel a running analysis (aborts the client wait). */
  onCancel?: () => void
  /** 5.2 (P4): source character count for the pre-click size/estimate line. */
  sourceChars?: number
  /** 5.2b (W2-2): the calibrated wait range + low-data flag; when present the
   *  estimate shows "about {lo}–{hi} minutes" (+ few-records wording). */
  waitEstimate?: { readonly minutesLow: number; readonly minutesHigh: number; readonly lowData: boolean } | null
  /** Analysis lifecycle for the import path ('idle' | 'running' | 'done'). */
  analysisState?: 'idle' | 'running' | 'done'
  /** 5.3 (P6): true when the source contains detected agent-directed phrases;
   *  the reader shows a NEUTRAL notice (text is contract data, not instructions). */
  injectionDetected?: boolean
  /** D10: current text differs from a saved analysis of the same document. */
  textChangedSinceSaved?: boolean
  /**
   * Manifestation-and-ops 1d: the result summary that drives the single
   * persistent status region. `analysisResultStatus` is the llm-reader status
   * ('ok' when findings are ready, any other non-null value = failed/unavailable);
   * null before analysis. `analysisTotal` is the finding count; `analysisTruncated`
   * flags incomplete coverage.
   */
  analysisResultStatus?: string | null
  analysisTotal?: number
  analysisTruncated?: boolean
  /**
   * 1.1 / 1.3: provenance kind of the current analysis ('live' | 'replay' |
   * 'reconstructed' | 'synthetic'), null on non-model paths. Drives the
   * RECONSTRUCTED label (real DOM text) and the provenance meta.
   */
  analysisProvenanceKind?: string | null
  /** R0b: false = backend raw retention failed (warning shown); absent = legacy/unknown. */
  analysisRawSaved?: boolean
  /** 1.3: recorded intended use (recon/replay), shown read-only, labelled as
   *  recorded. `sourceLang` gives it lang="es" in the EN interface. */
  recordedIntendedUse?: string
  sourceLang?: 'es' | 'en' | null
  /**
   * Outcome 2 (option T): model findings to anchor inside the contract text once
   * the analysis is `ok`. Each carries its grounded [start,end), a 1-based
   * document-order index `n`, the observationType, and the localized badge label
   * + abusive hedge line. Empty/absent = no manifestation (reading screen as
   * before). The reading screen does a deterministic offset→clause lookup; it
   * never re-analyzes or calls the model.
   */
  manifestFindings?: readonly {
    readonly id: string
    readonly start: number
    readonly end: number
    readonly n: number
    readonly observationType?: string
    readonly badge: string
    readonly hedge?: string
  }[]
  /** Navigate to the findings screen focused on a given finding id (two-way link). */
  onSeeFinding?: (id: string) => void
  /**
   * Defect 5 / 1.6: when a forward link ("Ver en el contrato") requested a
   * clause, this carries its index. The screen scrolls to and focuses that
   * clause (tabindex=-1, visible focus) once, then calls onClearReadingFocus.
   */
  pendingReadingFocus?: { readonly clauseIndex: number } | null
  onClearReadingFocus?: () => void
  /** COMPREHENSION-WAVE: optional intended-use context (import path only). */
  intendedUse?: string
  onSetIntendedUse?: (value: string) => void
  onBack: () => void
  lang: Lang
  catalog: LocaleCatalog
  mainRef?: Ref<HTMLElement>
}

const MODE_KEY: Record<ReadingMode, LocaleKey> = {
  import: 'reader.mode.import',
  'synthetic-demo': 'reader.mode.demo',
  'legacy-pending': 'reader.mode.legacy',
}

/** Mode-specific footer state line. It reflects the ACTUAL reading mode and
 *  never implies the contract is safe, lawful or enforceable (Build014). */
const FOOTER_STATE_KEY: Record<ReadingMode, LocaleKey> = {
  import: 'reading.footer.state.import',
  'synthetic-demo': 'reading.footer.state.demo',
  'legacy-pending': 'reading.footer.state.legacy',
}

export function ReadingScreen({
  doc,
  classification,
  readingMode,
  branchFindings,
  saveStatus,
  saveError,
  onSave,
  onShowFindings,
  onAnalyze,
  onCancel,
  sourceChars,
  waitEstimate,
  analysisState,
  injectionDetected,
  textChangedSinceSaved,
  analysisResultStatus,
  analysisTotal,
  analysisTruncated,
  analysisProvenanceKind,
  analysisRawSaved,
  recordedIntendedUse,
  sourceLang,
  manifestFindings,
  onSeeFinding,
  pendingReadingFocus,
  onClearReadingFocus,
  intendedUse,
  onSetIntendedUse,
  onBack,
  lang,
  catalog,
  mainRef,
}: Props) {
  // D5: elapsed-minutes counter while an analysis runs ("Llevas {m} min · suele
  // tardar 5–6" / "{m} min so far · usually 5–6"). Starts at 0 when running
  // begins, ticks once a minute (announced politely at most once a minute), and
  // resets when the run ends. SYNTHETIC-stubbable via the 1-minute interval.
  const [elapsedMin, setElapsedMin] = useState(0)
  useEffect(() => {
    if (analysisState !== 'running') { setElapsedMin(0); return }
    const started = Date.now()
    setElapsedMin(0)
    const id = setInterval(() => setElapsedMin(Math.floor((Date.now() - started) / 60000)), 60000)
    return () => clearInterval(id)
  }, [analysisState])
  const formattedDate = new Date(doc.capturedAt).toLocaleString(DATE_LOCALE[lang], {
    dateStyle: 'long',
    timeStyle: 'short',
  })
  const clauseCount = classification.paragraphs.length
  // B2 (Outcome 4): on an IMPORT reading that carries a model analysis, the
  // footer must NOT show the LC03 "narrow rules" wording (which contradicts the
  // model reading); it uses the model footer line instead. A model analysis is
  // present when the provenance kind is set (live/replay/reconstructed) or the
  // analysis result is 'ok'. Demo/legacy keep their own footer; a rules-only
  // import (no analysis) keeps the LC03 line.
  const hasModelAnalysis =
    analysisProvenanceKind === 'live' || analysisProvenanceKind === 'replay' ||
    analysisProvenanceKind === 'reconstructed' || analysisResultStatus === 'ok'
  const footerStateKey: LocaleKey =
    readingMode === 'import' && hasModelAnalysis ? 'reading.footer.state.model' : FOOTER_STATE_KEY[readingMode]
  // Presentation-truth outcome 6b: over-length intended-use is surfaced visibly
  // and blocks analysis; it is never silently truncated.
  const intendedUseLen = (intendedUse ?? '').length
  const intendedUseOverLength = intendedUseLen > INTENDED_USE_MAX_LENGTH
  // Manifestation-and-ops 1d: the SINGLE persistent status-region message
  // (pure helper, unit-tested in analysis-status.test.ts). Empty before the user
  // acts; then started → ready/zero/truncated/failed, with plural forms.
  // Outcome 2 (option T): anchor model findings to clauses by offset. Active only
  // on an analyzed import with findings. Deterministic; no model call.
  // Defect 8: distinguish "the model analysis completed (status ok)" from "there
  // are marks to draw". The analysis LINE must show on ANY analysed reading with
  // status ok — INCLUDING a zero-findings reading (so the honest zero line runs
  // and the rules-era limitedScreening notice never shows). The in-text marks /
  // anchoring only exist when there are findings.
  const manifAnalyzed = analysisResultStatus === 'ok'
  const manifActive = (manifestFindings?.length ?? 0) > 0 && manifAnalyzed
  const clauseSpans = classification.paragraphs.map((p) => ({ index: p.span.index, start: p.span.start, end: p.span.end }))
  const anchors = manifActive ? anchorFindingsToClauses(manifestFindings!, clauseSpans) : null
  const manifTotal = analysisTotal ?? manifestFindings?.length ?? 0
  const kUnanchored = anchors ? anchors.unanchored.length : 0
  const pts = (n: number) => (n === 1 ? t(catalog, 'findings.points.one') : tStr(catalog, 'findings.points.many', String(n)))
  // The static analysis line (once, above the clause list) for an analyzed import.
  // Shown whenever the analysis completed (status ok), including zero findings.
  const manifLine = !manifAnalyzed
    ? ''
    : manifTotal === 0
      ? t(catalog, 'manif.line.zero')
      : [
          tStr(catalog, 'manif.line.base', pts(manifTotal)),
          kUnanchored > 0 ? tStr(catalog, 'manif.line.unanchored', pts(kUnanchored)) : '',
          analysisTruncated ? t(catalog, 'manif.line.truncated') : '',
        ].filter(Boolean).join(' ')
  // badge/hedge lookup by finding id (for the clause that STARTS a finding).
  const byId = new Map((manifestFindings ?? []).map((f) => [f.id, f]))
  const isDemo = readingMode === 'synthetic-demo'

  // ── Keyboard focus after save ──────────────────────────────────────────────
  // On a successful save the Save button becomes disabled, which would drop
  // keyboard/screen-reader focus to the document body (observed in the browser
  // smoke). 2.3: the confirmation is NOT a separate live region (the app owns
  // the one polite live region); focus moving here is what announces it, and it
  // is a logical post-save position rather than lost focus. The transition is
  // es/en-invariant (depends only on saveStatus).
  const saveOkRef = useRef<HTMLSpanElement | null>(null)
  useLayoutEffect(() => {
    if (saveStatus === 'saved') saveOkRef.current?.focus()
  }, [saveStatus])

  // Defect 5 / 1.6: a forward link ("Ver en el contrato") asked to reveal a
  // clause. Scroll to and focus it (the clause <li> is tabIndex=-1 with a
  // visible focus style), then clear the one-shot request. Runs after the clause
  // list has rendered. Focus by the clause's data-index within this screen.
  const clauseFocusIndex = pendingReadingFocus?.clauseIndex ?? null
  useEffect(() => {
    if (clauseFocusIndex == null) return
    const el = document.querySelector<HTMLElement>(`.paragraph-item[data-index="${clauseFocusIndex}"]`)
    if (el) {
      el.focus()
      scrollIntoViewRM(el)
      onClearReadingFocus?.()
    }
  }, [clauseFocusIndex, onClearReadingFocus])

  // K14/K13-F1: the contract-language sentence comes from the loaded reading's data, in both directions.
  const contractLangNote = contractLanguageNote(catalog, lang, sourceLang, analysisProvenanceKind)

  return (
    <main class="reading-screen" aria-label={t(catalog, 'reading.aria.screen')} ref={mainRef} tabIndex={-1}>
      <div class="reading-topbar">
        <button class="btn btn--ghost btn--sm" onClick={onBack} aria-label={t(catalog, 'reading.btn.backAria')}>
          {t(catalog, 'reading.btn.back')}
        </button>
        <div class="reading-doc-meta">
          <h1 class="doc-label">{doc.label || t(catalog, 'reading.label.unnamed')}</h1>
          <span class="doc-date">{formattedDate}</span>
        </div>
        <div class="reading-save-area">
          {saveStatus === 'error' && saveError && (
            <span class="save-msg save-msg--error" role="alert">{resolveAppError(catalog, saveError)}</span>
          )}
          {/* 2.3: the save confirmation is NOT a separate live region — the app
              owns the single polite live region. Focus moves here on save
              (tabIndex={-1} + ref), so assistive tech announces it on focus,
              and there is exactly one live region per screen state. */}
          {saveStatus === 'saved' && (
            <span
              class="save-msg save-msg--ok"
              ref={saveOkRef}
              tabIndex={-1}
            >
              {t(catalog, 'reading.save.ok')}
            </span>
          )}
          <button
            class="btn btn--secondary btn--sm"
            onClick={onSave}
            disabled={saveStatus === 'saving' || saveStatus === 'saved'}
            aria-busy={saveStatus === 'saving'}
          >
            {saveStatus === 'saving'
              ? t(catalog, 'reading.btn.saving')
              : saveStatus === 'saved'
                ? t(catalog, 'reading.btn.saved')
                : t(catalog, 'reading.btn.save')}
          </button>
          {onShowFindings && (
            <button class="btn btn--primary btn--sm" onClick={onShowFindings}>
              {t(catalog, 'findings.btn.toFindings')}
            </button>
          )}
          {/* LLM-READER-01: explicit model analysis for the import path. The
              contract is NOT transmitted until the user clicks this; the
              disclosure states that analysis sends the text to the configured
              provider and that saving stays local. */}
          {onAnalyze && (
            <div class="reading-analyze">
              {/* COMPREHENSION-WAVE: optional, skippable intended-use context.
                  Sent with the contract ONLY on analyze, and only if non-empty;
                  the disclosure states when it is transmitted. It guides
                  relevance/explanation and never suppresses the full analysis. */}
              {onSetIntendedUse && (
                <div class="reading-analyze__intended-use">
                  <label class="reading-analyze__iu-label" for="ht-intended-use">
                    {t(catalog, 'comprehension.intendedUse.label')}
                    <span class="reading-analyze__iu-optional"> · {t(catalog, 'comprehension.intendedUse.optional')}</span>
                  </label>
                  <p class="reading-analyze__iu-help" id="ht-intended-use-help">
                    {t(catalog, 'comprehension.intendedUse.help')}
                  </p>
                  <textarea
                    id="ht-intended-use"
                    class={`reading-analyze__iu-input${intendedUseOverLength ? ' reading-analyze__iu-input--error' : ''}`}
                    rows={2}
                    value={intendedUse ?? ''}
                    placeholder={t(catalog, 'comprehension.intendedUse.placeholder')}
                    aria-describedby="ht-intended-use-help ht-intended-use-disclosure ht-intended-use-count"
                    aria-invalid={intendedUseOverLength ? 'true' : undefined}
                    disabled={analysisState === 'running'}
                    onInput={(e) => onSetIntendedUse((e.target as HTMLTextAreaElement).value)}
                  />
                  <p
                    class={`reading-analyze__iu-count${intendedUseOverLength ? ' reading-analyze__iu-count--error' : ''}`}
                    id="ht-intended-use-count"
                  >
                    {intendedUseLen} / {INTENDED_USE_MAX_LENGTH}
                  </p>
                  {intendedUseOverLength && (
                    <p class="reading-analyze__iu-error" role="alert">
                      {tStr(catalog, 'comprehension.intendedUse.overLength', String(INTENDED_USE_MAX_LENGTH))}
                    </p>
                  )}
                  <p class="reading-analyze__iu-disclosure" id="ht-intended-use-disclosure" role="note">
                    {t(catalog, 'comprehension.intendedUse.disclosure')}
                  </p>
                </div>
              )}
              <p class="reading-analyze__disclosure" role="note">
                {t(catalog, 'analysis.disclosure')}
              </p>
              {/* 5.2 (P4): pre-click estimate — size and expected wait, derived
                  from the local estimate (no price claim beyond the ledger). The
                  wait is a RANGE; see estimates.json (5.2b) for the calibration. */}
              {analysisState !== 'running' && typeof sourceChars === 'number' && (
                <p class="reading-analyze__estimate" role="note">
                  {tStr(catalog, 'analysis.estimate.size', sourceChars.toLocaleString(DATE_LOCALE[lang]))}
                  {' '}
                  {waitEstimate
                    ? tStr(catalog, 'analysis.estimate.waitRange', `${waitEstimate.minutesLow}–${waitEstimate.minutesHigh}`)
                    : t(catalog, 'analysis.estimate.wait')}
                  {waitEstimate && waitEstimate.lowData && <> ({t(catalog, 'analysis.estimate.lowData')})</>}
                </p>
              )}
              {/* Defect 3 / 1.5: the single persistent status region now lives in
                  App.tsx so it survives the Reading → Findings screen switch that
                  happens the moment analysis completes. The reading screen no
                  longer owns a live region (single-live-region invariant). The
                  time expectation stays a static note. */}
              <p class="reading-analyze__time" role="note">
                {t(catalog, 'analysis.running.time')}
              </p>
              {/* D5: elapsed-minutes counter. Visible note (NOT a live region —
                  the single polite live region lives in App). The value changes
                  at most once a minute. Running state only. */}
              {analysisState === 'running' && (
                <p class="reading-analyze__elapsed" role="note">
                  {tNum(catalog, 'analysis.running.elapsed', elapsedMin)}
                </p>
              )}
              <button
                class="btn btn--primary btn--sm"
                onClick={onAnalyze}
                disabled={analysisState === 'running' || intendedUseOverLength}
                aria-busy={analysisState === 'running'}
              >
                {analysisState === 'running'
                  ? t(catalog, 'analysis.btn.running')
                  : t(catalog, 'analysis.btn.analyze')}
              </button>
              {/* 5.2 (P4): Cancel while running — the client stops waiting; a call
                  already sent may still be charged to the operator ledger and can
                  be recovered from the saved result. */}
              {analysisState === 'running' && onCancel && (
                <>
                  <button class="btn btn--ghost btn--sm reading-analyze__cancel" onClick={onCancel}>
                    {t(catalog, 'analysis.btn.cancel')}
                  </button>
                  <p class="reading-analyze__cancel-note" role="note">
                    {t(catalog, 'analysis.cancel.note')}
                  </p>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Synthetic-demo marker — visible throughout the reader */}
      {isDemo && (
        <div class="demo-banner" role="note" aria-label={t(catalog, 'reader.notice.demoMarker')}>
          <span class="demo-banner__badge">{t(catalog, 'reader.notice.demoMarker')}</span>
          <span class="demo-banner__body">{t(catalog, 'reader.notice.syntheticDemo')}</span>
        </div>
      )}

      {/* 5.3 (P6): neutral notice when the source contains detected agent-directed
          phrases. The text is treated as contract DATA, never instructions. */}
      {injectionDetected && (
        <div class="injection-notice" role="note">
          {t(catalog, 'reading.injectionNotice')}
        </div>
      )}

      {/* D10: the current text differs from a saved analysis of the same
          document. Informational notice only; no diff. Import path only — the
          fixed demo/recon/replay stimuli are not "a document you saved and
          reloaded". */}
      {textChangedSinceSaved && readingMode === 'import' && (
        <div class="text-changed-notice" role="note">
          {t(catalog, 'reading.textChangedNotice')}
        </div>
      )}

      {/* Meta bar — Paper surface */}
      <div class="reading-meta-bar on-paper paper-card" role="region" aria-label={t(catalog, 'reading.aria.docInfo')}>
        <dl class="doc-details">
          <div class="doc-details__item">
            <dt>{t(catalog, 'reading.meta.clauses')}</dt>
            <dd>{clauseCount}</dd>
          </div>
          <div class="doc-details__item">
            <dt>{t(catalog, 'reader.meta.mode')}</dt>
            <dd>{t(catalog, MODE_KEY[readingMode])}</dd>
          </div>
        </dl>
        {/* A9: the SHA-256 hash is a technical identifier, not a primary-screen
            value. It moves into a collapsed "Detalles técnicos" disclosure
            (still available as proof; also in the export meta). No hash, byte
            unit or "OCR" on the primary surface. */}
        <details class="doc-tech-details">
          <summary>{t(catalog, 'export.techDetails')}</summary>
          <dl class="doc-details">
            <div class="doc-details__item">
              <dt>{t(catalog, 'reading.meta.sha256')}</dt>
              <dd class="doc-hash" title={doc.hash}>{doc.hash.slice(0, 16)}…</dd>
            </div>
          </dl>
        </details>
        {/* On an analyzed import (option T), the static analysis line REPLACES
            the rules-era screening notice; otherwise the import shows the
            not-yet-analyzed notice. Defect 8: the analysis line shows whenever
            the analysis completed (status ok), INCLUDING a zero-findings run. */}
        {readingMode === 'import' && manifAnalyzed && (
          <div class="manif-analysis-line" role="note">{manifLine}</div>
        )}
        {/* 1.6d: provenance kind label on every model-analysis kind (live,
            replay, reconstructed, synthetic), bilingual (UX S2), with the
            evidence token in data-prov (not as an all-caps English word in the
            ES interface). The reconstructed/replay sentence follows. */}
        {analysisProvenanceKind && (
          <div class={`manif-prov-label manif-prov-label--${analysisProvenanceKind}`} role="note" data-prov={analysisProvenanceKind}>
            <strong>{t(catalog, `prov.screen.${analysisProvenanceKind}` as LocaleKey)}</strong>
            {analysisProvenanceKind === 'reconstructed' && <> · {t(catalog, 'prov.reconstructed.label')}</>}
            {analysisProvenanceKind === 'replay' && <> · {t(catalog, 'prov.replay.label')}</>}
            {contractLangNote && <> {contractLangNote}</>}
          </div>
        )}
        {/* R0b: explicit backend raw-retention failure; not a truncation notice. */}
        {analysisRawSaved === false && (
          <div class="manif-raw-retention" role="note" data-raw-saved="false">
            {t(catalog, 'prov.rawNotRetained')}
          </div>
        )}
        {/* 1.3: recorded intended use shown read-only, labelled as recorded
            (recon/replay), lang="es" in the EN interface. */}
        {(analysisProvenanceKind === 'reconstructed' || analysisProvenanceKind === 'replay') && (
          <p class="reading-recorded-use" role="note">
            <span class="finding-item__field-label">{t(catalog, 'comprehension.intendedUse.recordedLabel')}</span>{' '}
            {recordedIntendedUse && recordedIntendedUse.trim()
              ? <span {...(sourceLang ? { lang: sourceLang } : {})}>{recordedIntendedUse}</span>
              : t(catalog, 'comprehension.intendedUse.recordedBlank')}
          </p>
        )}
        {readingMode === 'import' && !manifAnalyzed && (
          <div class="pending-notice">
            {t(catalog, 'reader.notice.limitedScreening')}
          </div>
        )}
      </div>

      {/* Contract text + evidence — Paper surfaces */}
      <article class="reading-content" aria-label={t(catalog, 'reading.aria.contractText')}>
        {clauseCount === 0 ? (
          <p class="empty-notice">{t(catalog, 'reading.empty.noClauses')}</p>
        ) : (
          <ol class="paragraph-list" {...(doc.lang ? { lang: doc.lang } : {})}>
            {classification.paragraphs.map((p) => {
              const marks = anchors?.marksByClause.get(p.span.index) ?? null
              // The badge(s) + hedge for findings that START in this clause.
              const startMarks = (marks ?? []).filter((m) => m.isStart)
              const clauseBadges = startMarks.map((m) => {
                const f = byId.get(m.findingId)
                return { n: m.findingN, id: m.findingId, badge: f?.badge ?? '', hedge: f?.hedge, observationType: m.observationType }
              })
              return (
                <ClauseItem
                  key={p.span.index}
                  p={p}
                  lang={lang}
                  catalog={catalog}
                  branchFindings={branchFindings?.[p.span.index] ?? null}
                  marks={marks}
                  clauseBadges={clauseBadges}
                  manifTotal={manifTotal}
                  analysisActive={manifAnalyzed}
                  onSeeFinding={onSeeFinding}
                />
              )
            })}
          </ol>
        )}
      </article>

      <footer class="reading-footer">
        <p class="reading-footer__note">{t(catalog, 'reading.footer.note')}</p>
        <p class="reading-footer__state">{t(catalog, footerStateKey)}</p>
        <p class="reading-footer__hash">
          {t(catalog, 'reading.meta.sha256')}: <span class="doc-hash">{doc.hash.slice(0, 16)}…</span>
        </p>
      </footer>
    </main>
  )
}

/**
 * Render clause text with model marks as `<mark>` runs at relative offsets.
 * Text nodes only — never innerHTML (ING-4). Each mark carries visually-hidden
 * "Texto citado en el hallazgo {n}" … "fin de la cita" so assistive technology
 * announces the quote boundary without an aria-label on a plain span.
 *
 * 2.1 overlap policy (merged span carrying EVERY id): overlapping/adjacent
 * marked ranges are merged into one visual run, and that run's AT label names
 * ALL the findings whose quotes it covers (not only the first) — so no finding
 * is silently dropped from the announcement. The per-card two-way link is
 * UNAFFECTED by the merge: the reverse links come from each finding's START
 * mark (`isStart`), rendered separately below the clause, so every card keeps
 * its link even when its mark visually merges with another. The source text is
 * never altered; a cross-paragraph quote is marked in each paragraph part and
 * counted once (the START clause owns the badge + link).
 */
function renderMarkedText(
  text: string,
  marks: readonly { findingN: number; from: number; to: number }[] | null,
  catalog: LocaleCatalog,
) {
  if (!marks || marks.length === 0) return text
  // Clip + sort + merge overlapping/adjacent ranges; a merged run collects the
  // document-order n of EVERY finding it covers (2.1 overlap policy).
  const ranges = marks
    .map((m) => ({ from: Math.max(0, Math.min(m.from, text.length)), to: Math.max(0, Math.min(m.to, text.length)), n: m.findingN }))
    .filter((r) => r.to > r.from)
    .sort((a, b) => a.from - b.from || a.n - b.n)
  if (ranges.length === 0) return text
  const merged: { from: number; to: number; ns: number[] }[] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r.from <= last.to) {
      last.to = Math.max(last.to, r.to)
      if (!last.ns.includes(r.n)) last.ns.push(r.n)
    } else {
      merged.push({ from: r.from, to: r.to, ns: [r.n] })
    }
  }
  const out: (string | VNode)[] = []
  let cursor = 0
  merged.forEach((r, i) => {
    if (r.from > cursor) out.push(text.slice(cursor, r.from))
    // AT label names every finding the run covers (never only the first).
    const nsLabel = r.ns.sort((a, b) => a - b).join(', ')
    out.push(
      <mark key={`m${i}`} class="manif-mark" data-finding-ns={nsLabel}>
        <span class="vh">{tStr(catalog, 'manif.markStart', nsLabel)}: </span>
        {text.slice(r.from, r.to)}
        <span class="vh"> ({t(catalog, 'manif.markEnd')})</span>
      </mark>,
    )
    cursor = r.to
  })
  if (cursor < text.length) out.push(text.slice(cursor))
  return out
}

/**
 * One paragraph: the literal source text (never translated), its LC03 evidence
 * (label/harm/caveat/disclaimer resolved from keys via the catalog), the exact
 * cited span, and — ONLY for a 'W' evidence state — the ManifestationPanel
 * resident. Errors render an honest message; pending renders text-only.
 */
function ClauseItem({
  p,
  lang,
  catalog,
  branchFindings,
  marks,
  clauseBadges,
  manifTotal,
  analysisActive,
  onSeeFinding,
}: {
  p: Lc03ParagraphClassification
  lang: Lang
  catalog: LocaleCatalog
  branchFindings?: readonly LcBranchEvidence[] | null
  marks?: readonly { findingId: string; findingN: number; from: number; to: number; isStart: boolean; observationType?: string }[] | null
  clauseBadges?: readonly { n: number; id: string; badge: string; hedge?: string; observationType?: string }[]
  manifTotal?: number
  /** 2.2 / defect 9: true on an analysed reading (model status ok). When true,
   *  the rules-era pattern pre-screen marks (EvidenceBadge, BranchFindings) are
   *  HIDDEN so the model findings are the only marks; they are never counted in
   *  the model total. */
  analysisActive?: boolean
  onSeeFinding?: (id: string) => void
}) {
  const index = p.span.index
  const badges = clauseBadges ?? []
  // Per-clause fixed hedge (abusive only), referenced by aria-describedby so an
  // abusive badge in the reading screen is never without its hedge (outcome 2).
  const abusiveHedge = badges.find((b) => b.observationType === 'potentially-abusive' && b.hedge)?.hedge
  const hedgeId = `clause-${index}-hedge`
  return (
    <li
      class="paragraph-item on-paper paper-card"
      data-index={index}
      data-start={p.span.start}
      data-end={p.span.end}
      tabIndex={-1}
      aria-label={tNum(catalog, 'reading.aria.clauseLabel', index + 1)}
      {...(abusiveHedge ? { 'aria-describedby': hedgeId } : {})}
    >
      <div class="paragraph-status">
        {/* 2.2 / defect 9: on an analysed reading, the rules pattern pre-screen
            badge is hidden (the model findings are the authoritative marks). */}
        {!analysisActive && <EvidenceBadge p={p} catalog={catalog} />}
        <span class="paragraph-index" aria-hidden="true">§{index + 1}</span>
        {/* Outcome 2: model finding badge(s) for findings that START here, each
            with equal weight and the neutral model style; document order. */}
        {badges.map((b) => (
          <span key={b.id} class="status-badge status-badge--model manif-clause-badge">{b.badge}</span>
        ))}
      </div>
      {abusiveHedge && (
        <p id={hedgeId} class="manif-clause-hedge" role="note">{abusiveHedge}</p>
      )}
      {/* Literal source — text node only (ING-4). When the analysis anchored
          marks here, render the exact source split into <mark> runs at the
          relative offsets; the text itself is never altered. */}
      <p class="paragraph-text">{renderMarkedText(p.span.text, marks ?? null, catalog)}</p>

      {/* Outcome 2 reverse link: under the clause that STARTS a finding. */}
      {badges.length > 0 && onSeeFinding && (
        <p class="manif-clause-links">
          {badges.map((b) => (
            <button
              key={b.id}
              type="button"
              class="btn btn--ghost btn--sm manif-see-finding"
              onClick={() => onSeeFinding(b.id)}
            >
              {tStr(catalog, 'manif.seeFinding', `${b.n}`).replace('{{total}}', `${manifTotal ?? badges.length}`)}
            </button>
          ))}
        </p>
      )}

      {!analysisActive && p.kind === 'evidence' && <EvidenceDetail evidence={p.evidence} lang={lang} catalog={catalog} />}
      {p.kind === 'error' && (
        <p class="evidence-error" role="note">
          {t(catalog, 'error.storage.parseError')}
        </p>
      )}

      {/* Wave B: additional screened findings (LC01/02/05/06), H/U only, import
          path. 2.2 / defect 9: HIDDEN on an analysed reading so the rules
          pattern pre-screen never competes with the model findings or is counted
          in the model total. */}
      {!analysisActive && branchFindings && branchFindings.length > 0 && (
        <BranchFindings findings={branchFindings} catalog={catalog} />
      )}
    </li>
  )
}

/**
 * Additional Wave B branch findings for one paragraph. Explicit category
 * selection: each finding is listed with its category, state badge and resolved
 * harm/caveat copy (bilingual via the catalog). Text-only (no portrait).
 */
function BranchFindings({
  findings,
  catalog,
}: {
  findings: readonly LcBranchEvidence[]
  catalog: LocaleCatalog
}) {
  return (
    <section class="branch-findings" aria-label={t(catalog, 'reader.branch.heading')}>
      <h4 class="branch-findings__heading">{t(catalog, 'reader.branch.heading')}</h4>
      <ul class="branch-findings__list">
        {findings.map((b) => (
          <li key={`${b.identity.category}:${b.state}`} class={`branch-finding branch-finding--${b.state.toLowerCase()}`}>
            <span class="branch-finding__cat">{t(catalog, branchCategoryKey(b.identity.category, b.reasons) as LocaleKey)}</span>
            <span class={`status-badge status-badge--${b.state.toLowerCase()}`}>{t(catalog, b.messages.label as LocaleKey)}</span>
            <span class="branch-finding__harm">{t(catalog, b.messages.harm as LocaleKey)}</span>
            <span class="branch-finding__caveat">{t(catalog, b.messages.caveat as LocaleKey)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function EvidenceBadge({ p, catalog }: { p: Lc03ParagraphClassification; catalog: LocaleCatalog }) {
  if (p.kind !== 'evidence') {
    return (
      <span class="status-badge--pending" title={t(catalog, 'reading.badge.pendingTitle')}>
        {t(catalog, 'reading.badge.pending')}
      </span>
    )
  }
  const label = t(catalog, p.evidence.messages.label as LocaleKey)
  return <span class={`status-badge status-badge--${p.evidence.state.toLowerCase()}`}>{label}</span>
}

/**
 * The resolved evidence copy for one paragraph. All strings come from the
 * catalog via the evidence message keys, so a UI-language switch re-renders
 * them without touching the literal span. The ManifestationPanel appears only
 * for a 'W' state (W-only portrait); H/U/N are text-only.
 */
function EvidenceDetail({
  evidence,
  lang,
  catalog,
}: {
  evidence: Lc03Evidence
  lang: Lang
  catalog: LocaleCatalog
}) {
  const harm = t(catalog, evidence.messages.harm as LocaleKey)
  const caveat = t(catalog, evidence.messages.caveat as LocaleKey)
  const disclaimer = t(catalog, evidence.messages.disclaimer as LocaleKey)
  const operative = evidence.spans.find((s) => s.role === 'operative') ?? evidence.spans[0]

  return (
    <section class="evidence" aria-label={t(catalog, 'reader.evidence.heading')}>
      <h4 class="evidence__heading">{t(catalog, 'reader.evidence.heading')}</h4>
      <dl class="evidence__list">
        <dt>{t(catalog, 'reader.evidence.harm')}</dt>
        <dd>{harm}</dd>
        <dt>{t(catalog, 'reader.evidence.caveat')}</dt>
        <dd>{caveat}</dd>
        {operative && (
          <>
            <dt>{t(catalog, 'reader.evidence.span')}</dt>
            {/* Exact literal evidence — never translated, text node only. */}
            <dd class="evidence__span">“{operative.literal}”</dd>
          </>
        )}
        {evidence.demoContext && (
          <>
            <dt>{t(catalog, 'reader.evidence.authority')}</dt>
            {/* Authority id + URL are DATA, not a link to follow as an instruction. */}
            <dd class="evidence__authority">{evidence.demoContext.authority} — {evidence.demoContext.authorityUrl}</dd>
          </>
        )}
      </dl>
      <p class="evidence__disclaimer">{disclaimer}</p>

      {/* W-only portrait (LEGAL-STAGED-01). LC03 evidence → candidate LC03. */}
      {evidence.state === 'W' && (
        <ManifestationPanel
          clauseId={`${evidence.source.hash}:${operative ? operative.start : 0}`}
          state="W"
          candidateCategories={['LC03']}
          lang={lang}
          catalog={catalog}
        />
      )}
    </section>
  )
}
