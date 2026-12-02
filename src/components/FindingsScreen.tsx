/**
 * FindingsScreen — Wave C closing findings view (C1).
 *
 * Shows the document's surfaced findings (document order, not a ranking), with
 * honest zero/fewer-than-four messaging and ACCESS TO ALL (up to five are
 * highlighted; all remain selectable). The user checks the subset to save, then
 * saves a version-preserving local reading and/or exports a safe printable HTML
 * report. Selection never changes classification or portrait eligibility.
 *
 * Literal quotes render as TEXT nodes (never innerHTML). ES/EN via the catalog.
 */
import { useState, useEffect, useRef, useLayoutEffect } from 'preact/hooks'
import type { Ref } from 'preact'
import type { Lang, LocaleCatalog, LocaleKey, AppError } from '../lib/locale'
import { t, tStr, resolveAppError } from '../lib/locale'
import type { AggregatedFinding, FindingsSummary } from '../lib/findings'
import { classifyQuoteFragment } from '../lib/quote-fragment'
import { scrollIntoViewRM } from '../lib/reduced-motion'
import { legal31ProvenanceLabel, contractLanguageNote, type ProvenanceKind } from '../lib/provenance-label'
import type { AnchoredReference } from '../lib/anchor-text'

/** Document-level synthesis resolved for the active locale (FULL-ANALYSIS-01). */
export interface ResolvedSynthesis {
  readonly scopeAndParties: string
  readonly practicalEffects: string
  readonly relationships: string
  readonly coverage: string
  readonly missingDocuments: readonly string[]
  readonly overallUncertainty: string
}

interface Props {
  summary: FindingsSummary
  /**
   * FULL-ANALYSIS-01 document-level synthesis, resolved for the active locale.
   * Rendered as a document-level panel ABOVE the findings (navigation, not a
   * replacement): scope/parties, practical effects, relationships, coverage,
   * missing documents, overall uncertainty. Null on rules/demo/legacy paths or
   * when the model produced no synthesis.
   */
  synthesis?: ResolvedSynthesis | null
  /**
   * O1.1 (P-05): the synthesis `missingDocuments` with each item deterministically
   * anchored to the paragraph that references it (via `src/lib/anchor-text.ts`). When
   * present it REPLACES the plain joined list: located items become links that
   * navigate to the paragraph (via `onShowInContract`); unlocated items keep their
   * name and are marked "no localizado en el texto" / "not located in the text"
   * (never dropped). Absent → the plain joined list is shown (legacy/export-parity).
   */
  missingDocumentsAnchored?: readonly AnchoredReference[] | null
  /** LLM-reader analysis status (import path, new architecture); null on rules/demo/legacy paths. */
  analysisStatus?: string | null
  /** Resolved (active-locale) analysis status message, shown when not 'ok'. */
  analysisMessage?: string | null
  /** 1.1 / 1.3: provenance kind ('reconstructed' drives the RECONSTRUCTED label). */
  analysisProvenanceKind?: string | null
  /** R0b: false = backend raw retention failed (warning shown); absent = legacy/unknown. */
  analysisRawSaved?: boolean
  /** C-12 (Legal §3.1): show the §3.1 provenance wording (date + nothing-sent-now)
   *  instead of the current labels. Off by default. */
  legalProvenanceLabels?: boolean
  /** C-12: the localized analysis date for the §3.1 label. */
  analysisDate?: string
  /** Defect 23: the SOURCE language of the contract/quotes, when known ('es'). */
  sourceLang?: 'es' | 'en' | null
  /** When reopening a saved reading, the finding ids to pre-select (else default to primary-5). */
  initialSelectedIds?: readonly string[] | null
  /** True when a reopened reading recorded a different rule version (flag, don't reinterpret). */
  ruleDrift?: boolean
  /**
   * COMPREHENSION-WAVE: the user's personal review notes and open questions, and
   * their setters. These annotate the separate model analysis; they never alter
   * findings or selection. Persisted with the saved reading and included in export.
   */
  notes?: string
  questions?: string
  onSetNotes?: (value: string) => void
  onSetQuestions?: (value: string) => void
  /**
   * Presentation-truth outcome 5: the intended-use context the reader provided
   * (restored after reopen), shown read-only with the personal summary so the
   * screen matches the export. Empty/absent → not shown.
   */
  intendedUse?: string
  /**
   * 1.3: the typed intended-use setter for RECONSTRUCTED/REPLAY readings. When
   * present the field is editable and shown as "not sent". Absent → read-only.
   */
  onSetIntendedUse?: (value: string) => void
  /**
   * 1.3: the intended use RECORDED when the analysis was produced (recon/replay),
   * shown read-only and labelled as recorded. Empty → shows "no use was stated"
   * only when the reading is a recon/replay.
   */
  recordedIntendedUse?: string
  /** Manifestation-and-ops 1f / D1: true on the synthetic-demo path so the intro
   *  says it is a demonstration, never that an AI model read a pasted contract. */
  isDemo?: boolean
  /** 5.1 (P3): "what this reading covered" — chars analysed, truncation, the N
   *  model points that could not be located (not shown), and the provenance kind
   *  (reconstructed unknowns read "not retained"). Null unless status is ok. */
  coverage?: {
    readonly charsAnalyzed: number
    readonly truncated: boolean
    readonly rejectedUngrounded: number
    readonly provenanceKind: 'live' | 'replay' | 'reconstructed' | 'synthetic'
  } | null
  saveStatus: 'idle' | 'saving' | 'saved' | 'error'
  saveError: AppError | null
  /** Called with the user-selected finding ids to persist a versioned reading. */
  onSaveReading: (selectedIds: readonly string[]) => void
  /** D7 / O3.1: open the "My three things" screen (model path only). */
  onShowThreeThings?: () => void
  /** Called with the user-selected finding ids to export a printable HTML report. */
  onExport: (selectedIds: readonly string[]) => void
  /**
   * Defect 5 / 1.6: forward two-way link. Called with the clause index an
   * anchored finding starts in, to navigate to the reading screen and focus
   * that clause. Omitted → the "Ver en el contrato" link is not shown.
   */
  onShowInContract?: (clauseIndex: number) => void
  /**
   * Defect 6 / 1.6: the finding id a reverse link ("Ver hallazgo {n}") asked to
   * reveal + focus. The screen expands "Mostrar todos" when it is beyond the
   * first five and focuses the card heading, without changing selection.
   */
  pendingFindingFocus?: string | null
  /** One-shot: called after the screen has focused the pending finding card. */
  onClearFindingFocus?: () => void
  onBack: () => void
  lang: Lang
  catalog: LocaleCatalog
  mainRef?: Ref<HTMLElement>
}

export function FindingsScreen({
  summary,
  synthesis,
  missingDocumentsAnchored,
  analysisStatus,
  analysisMessage,
  analysisProvenanceKind,
  analysisRawSaved,
  legalProvenanceLabels,
  analysisDate,
  sourceLang,
  initialSelectedIds,
  ruleDrift,
  notes,
  questions,
  onSetNotes,
  onSetQuestions,
  intendedUse,
  onSetIntendedUse,
  recordedIntendedUse,
  isDemo,
  coverage,
  saveStatus,
  saveError,
  onSaveReading,
  onShowThreeThings,
  onExport,
  onShowInContract,
  pendingFindingFocus,
  onClearFindingFocus,
  onBack,
  lang: _lang,
  catalog,
  mainRef,
}: Props) {
  // Default selection: a reopened reading's saved subset (honored even if empty),
  // else the highlighted up-to-five. The user can change either freely.
  const [selected, setSelected] = useState<Set<string>>(() =>
    new Set(initialSelectedIds != null ? initialSelectedIds : summary.primary.map((f) => f.id)),
  )
  const [showAll, setShowAll] = useState(false)
  // D2: after activating "show all", move focus to a defined element — the first
  // newly-revealed card (card 6) — so keyboard/screen-reader users don't land
  // nowhere when the button disappears.
  const [showAllFocusPending, setShowAllFocusPending] = useState(false)

  const visible: readonly AggregatedFinding[] = showAll || !summary.hasMore ? summary.all : summary.primary

  // Defect 6 / 1.6: a reverse link ("Ver hallazgo {n}") requested a card. If the
  // target is beyond the first five, expand "Mostrar todos" so it is rendered;
  // then focus its heading. Selection is NOT touched. One-shot: cleared after.
  // 2.3: focus the save confirmation on save (it is not a live region; focus
  // movement is what announces it). Mirrors the reading screen's behavior.
  const saveOkRef = useRef<HTMLSpanElement | null>(null)
  useLayoutEffect(() => {
    if (saveStatus === 'saved') saveOkRef.current?.focus()
  }, [saveStatus])

  const headingRefs = useRef(new Map<string, HTMLElement>())
  const targetId = pendingFindingFocus ?? null
  // Phase 1 (before paint): ensure the target is in the visible set.
  useLayoutEffect(() => {
    if (!targetId) return
    const inPrimary = summary.primary.some((f) => f.id === targetId)
    if (!inPrimary && summary.hasMore) setShowAll(true)
  }, [targetId, summary])
  // Phase 2: once the target card is mounted, focus its heading and clear.
  useEffect(() => {
    if (!targetId) return
    const el = headingRefs.current.get(targetId)
    if (el) {
      el.focus()
      scrollIntoViewRM(el)
      onClearFindingFocus?.()
    }
  }, [targetId, showAll, visible.length, onClearFindingFocus])

  // D2: when "show all" was just activated, focus the first newly-revealed card
  // (the first finding beyond the primary set). Runs after the list re-renders
  // with the full set mounted.
  useEffect(() => {
    if (!showAllFocusPending) return
    const firstExtra = summary.all[summary.primary.length]
    if (firstExtra) {
      const el = headingRefs.current.get(firstExtra.id)
      if (el) { el.focus(); scrollIntoViewRM(el) }
    }
    setShowAllFocusPending(false)
  }, [showAllFocusPending, summary])

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  function selectAll() {
    setSelected(new Set(summary.all.map((f) => f.id)))
  }

  const selectedIds = () => summary.all.filter((f) => selected.has(f.id)).map((f) => f.id)

  // O1.1 (P-05): render the missing/incorporated documents as a structured,
  // anchored list. Each item keeps its name verbatim; a located item becomes a
  // button that navigates to the referencing paragraph (reusing onShowInContract),
  // an unlocated item is plain text marked "not located in the text". Never
  // drops an item. When no anchoring is supplied, callers use the plain list.
  function renderMissingDocsList(items: readonly AnchoredReference[]) {
    return (
      <ul class="findings-missing-docs" aria-label={t(catalog, 'findings.synthesis.missing')}>
        {items.map((item, i) => (
          <li class="findings-missing-docs__item" key={`${item.label}-${i}`}>
            <span class="findings-missing-docs__name">{item.label}</span>
            {item.paragraphIndex == null ? (
              <>
                {' '}
                <span class="findings-missing-docs__unlocated">
                  ({t(catalog, 'missing.notLocated')})
                </span>
              </>
            ) : onShowInContract ? (
              <>
                {' '}
                <button
                  type="button"
                  class="btn btn--ghost btn--sm findings-missing-docs__link"
                  onClick={() => onShowInContract(item.paragraphIndex as number)}
                >
                  {tStr(catalog, 'missing.viewClause', String((item.paragraphIndex as number) + 1))}
                </button>
              </>
            ) : null}
          </li>
        ))}
      </ul>
    )
  }
  const hasAnchoredMissing = !!missingDocumentsAnchored && missingDocumentsAnchored.length > 0

  // B1 (Outcome 4): choose the findings intro by provenance kind so it never
  // names an action the person did not take (e.g. "pegaste" on a stimulus) nor
  // claims all are shown while cards are hidden. Demo keeps its own copy; a
  // model analysis uses reconstructed/replay/live; an import without a model
  // analysis (rules-only) falls back to the generic intro.
  const introKey: LocaleKey = isDemo
    ? 'findings.intro.demo'
    : analysisProvenanceKind === 'reconstructed'
      ? 'findings.intro.reconstructed'
      : analysisProvenanceKind === 'replay'
        ? 'findings.intro.replay'
        : analysisProvenanceKind === 'live'
          ? 'findings.intro.live'
          : 'findings.intro'
  // B2: a model reading never shows the LC03 "narrow rules" zero line; it uses
  // the model zero sentence. (Demo is not a model reading.)
  const isModelReading = !isDemo && (
    analysisProvenanceKind === 'live' || analysisProvenanceKind === 'replay' ||
    analysisProvenanceKind === 'reconstructed' || analysisStatus === 'ok'
  )

  // A3: label counts for the "In short" summary block above the cards.
  const countDisadvantage = summary.all.filter((f) => f.inline?.modelBadge && f.observationType === 'practical-disadvantage').length
  const countAbusive = summary.all.filter((f) => f.inline?.modelBadge && f.observationType === 'potentially-abusive').length
  const countFlagged = summary.all.filter((f) => f.inline?.modelBadge && f.observationType !== 'practical-disadvantage' && f.observationType !== 'potentially-abusive').length
  const inShortCounts = isModelReading
    ? [
        countDisadvantage > 0 ? `${countDisadvantage} ${t(catalog, 'model.label.disadvantage')}` : null,
        countAbusive > 0 ? `${countAbusive} ${t(catalog, 'model.label.abusive')}` : null,
        countFlagged > 0 ? `${countFlagged} ${t(catalog, 'model.label.flagged')}` : null,
      ].filter(Boolean).join(' · ')
    : ''

  // K13/D-K2-1: the sentence about the contract's language comes ONLY from the loaded reading's data (sourceLang =
  // doc.lang, set for fixtures/replays and left unset for pasted or live readings). No data, no sentence. Same rule in
  // both interface languages: shown for a replay/reconstructed reading when the contract's language differs from the UI's.
  const contractLangNote = contractLanguageNote(catalog, _lang, sourceLang, analysisProvenanceKind)

  return (
    <main class="findings-screen" aria-label={t(catalog, 'findings.aria.screen')} ref={mainRef} tabIndex={-1}>
      <div class="findings-topbar">
        <button class="btn btn--ghost btn--sm" onClick={onBack}>{t(catalog, 'findings.btn.back')}</button>
        <h1 class="findings-title">{t(catalog, 'findings.title')}</h1>
      </div>

      {/* A6: a PROMINENT truncation notice at the top of Findings — a truncated
          reading must not look complete on the screen the person actually sees
          (the reading-screen line was already left behind). */}
      {coverage?.truncated && (
        <p class="findings-truncated-notice" role="note">{t(catalog, 'findings.truncatedNotice')}</p>
      )}

      <p class="findings-intro on-paper paper-card">{t(catalog, introKey)}</p>

      {/* A3: a short "In short" block above the cards — label counts + the
          truncation notice (above) and the coverage/missing-docs section stay
          visible; the full synthesis prose moves BELOW the cards so a finding
          card is within the first screen. */}
      {isModelReading && inShortCounts && (
        <section class="findings-in-short on-paper paper-card" aria-label={t(catalog, 'findings.inShort.title')}>
          <h2 class="findings-in-short__title">{t(catalog, 'findings.inShort.title')}</h2>
          <p class="findings-in-short__counts">{inShortCounts}</p>
        </section>
      )}

      {/* 1.6d: provenance kind label per kind (live/replay/reconstructed/
          synthetic), bilingual (UX S2), evidence token in data-prov, no all-caps
          English word in the ES interface. */}
      {analysisProvenanceKind && (analysisProvenanceKind === 'reconstructed' || analysisProvenanceKind === 'replay' || analysisProvenanceKind === 'live' || analysisProvenanceKind === 'synthetic') && (
        legalProvenanceLabels ? (
          // C-12: Legal §3.1 reader-facing wording (behind the flag). The
          // technical token stays only in data-prov, never in the prose.
          <p class={`findings-prov-label findings-prov-label--${analysisProvenanceKind} findings-prov-label--legal31 on-paper paper-card`} role="note" data-prov={analysisProvenanceKind}>
            {legal31ProvenanceLabel(catalog, analysisProvenanceKind as ProvenanceKind, analysisDate ?? '')}
            {contractLangNote && <> {contractLangNote}</>}
          </p>
        ) : (
          <p class={`findings-prov-label findings-prov-label--${analysisProvenanceKind} on-paper paper-card`} role="note" data-prov={analysisProvenanceKind}>
            <strong>{t(catalog, `prov.screen.${analysisProvenanceKind}` as LocaleKey)}</strong>
            {analysisProvenanceKind === 'reconstructed' && <> · {t(catalog, 'prov.reconstructed.label')}</>}
            {analysisProvenanceKind === 'replay' && <> · {t(catalog, 'prov.replay.label')}</>}
            {contractLangNote && <> {contractLangNote}</>}
          </p>
        )
      )}

      {/* R0b: explicit backend raw-retention failure; not a truncation notice. */}
      {analysisRawSaved === false && (
        <p class="findings-raw-retention on-paper paper-card" role="note" data-raw-saved="false">
          {t(catalog, 'prov.rawNotRetained')}
        </p>
      )}

      {/* A3: the full document-level synthesis prose MOVED to after the cards
          (see below), so a finding card is within the first screen. */}

      {/* 5.1 (P3): "What this reading covered" — honest coverage of the analysis:
          chars analysed, complete vs cut off, N model points that could not be
          located (not shown), referenced documents not provided, and that the
          synthesis/explanations are the model's interpretation while quotes are
          literal. On a reconstruction the unknown figures read "not retained". */}
      {coverage && (
        <section class="findings-coverage on-paper paper-card" aria-label={t(catalog, 'coverage.title')}>
          <h2 class="findings-coverage__title">{t(catalog, 'coverage.title')}</h2>
          <ul class="findings-coverage__list">
            <li>
              <span class="finding-item__field-label">{t(catalog, 'coverage.charsAnalyzed')}</span>{' '}
              {coverage.provenanceKind === 'reconstructed'
                ? t(catalog, 'coverage.notRetained')
                : tStr(catalog, 'coverage.charsValue', coverage.charsAnalyzed.toLocaleString(_lang === 'es' ? 'es-MX' : 'en-US'))}
            </li>
            <li>
              <span class="finding-item__field-label">{t(catalog, 'coverage.completeness')}</span>{' '}
              {coverage.truncated ? t(catalog, 'coverage.truncated') : t(catalog, 'coverage.complete')}
            </li>
            <li>
              <span class="finding-item__field-label">{t(catalog, 'coverage.unlocated')}</span>{' '}
              {coverage.provenanceKind === 'reconstructed'
                ? t(catalog, 'coverage.notRetained')
                : tStr(catalog, 'coverage.unlocatedValue', String(coverage.rejectedUngrounded))}
            </li>
            {synthesis && synthesis.missingDocuments.length > 0 && (
              <li>
                <span class="finding-item__field-label">{t(catalog, 'coverage.missingDocs')}</span>{' '}
                {hasAnchoredMissing ? (
                  <>
                    <span class="findings-missing-docs__intro">{t(catalog, 'missing.intro')}</span>
                    {renderMissingDocsList(missingDocumentsAnchored as readonly AnchoredReference[])}
                  </>
                ) : (
                  synthesis.missingDocuments.join(' · ')
                )}
              </li>
            )}
          </ul>
          <p class="findings-coverage__note" role="note">{t(catalog, 'coverage.interpretationNote')}</p>
        </section>
      )}

      {/* LLM-reader status: an honest banner when the model is unavailable or
          errored (never fabricated findings). On 'ok' with findings, no banner. */}
      {analysisStatus && analysisStatus !== 'ok' && analysisMessage && (
        <p class="findings-notice findings-notice--analysis" role="note">{analysisMessage}</p>
      )}

      {ruleDrift && (
        <p class="findings-notice findings-notice--drift" role="note">{t(catalog, 'findings.ruleDrift')}</p>
      )}

      {/* Honest zero / fewer-than-four / up-to-five + access-to-all messaging */}
      {summary.zero && (
        <div class="findings-notice" role="note">
          <p>{t(catalog, isModelReading ? 'findings.zero.model' : 'findings.zero')}</p>
          <p class="findings-notice__sub">{t(catalog, 'findings.zeroNote')}</p>
        </div>
      )}
      {!summary.zero && summary.fewerThanFour && (
        <p class="findings-notice" role="note">{t(catalog, 'findings.fewer')}</p>
      )}
      {!summary.zero && !summary.fewerThanFour && summary.hasMore && (
        <p class="findings-notice" role="note">{t(catalog, 'findings.showingUpToFive')} {t(catalog, 'findings.accessAll')}</p>
      )}

      {!summary.zero && (
        <>
          {/* A2: one legend for the labels, collapsible after first view. It
              says labels describe the KIND of point, not its severity. */}
          <details class="findings-legend" open>
            <summary class="findings-legend__summary">{t(catalog, 'findings.legend.title')}</summary>
            <ul class="findings-legend__list">
              <li>{t(catalog, 'findings.legend.disadvantage')}</li>
              <li>{t(catalog, 'findings.legend.abusive')}</li>
              <li>{t(catalog, 'findings.legend.flagged')}</li>
            </ul>
            <p class="findings-legend__note">{t(catalog, 'findings.legend.notSeverity')}</p>
          </details>
          <div class="findings-controls">
            <p class="findings-select-prompt">{t(catalog, 'findings.selectPrompt')}</p>
            <button class="btn btn--ghost btn--sm" onClick={selectAll}>{t(catalog, 'findings.selectAll')}</button>
          </div>

          <h2 class="findings-cards-heading">{t(catalog, 'findings.cardsHeading')}</h2>
          <ul id="ht-findings-list" class="findings-list" aria-label={t(catalog, 'findings.title')}>
            {visible.map((f) => (
              <FindingItem
                key={f.id}
                f={f}
                n={summary.all.findIndex((x) => x.id === f.id) + 1}
                total={summary.all.length}
                checked={selected.has(f.id)}
                onToggle={() => toggle(f.id)}
                catalog={catalog}
                onShowInContract={onShowInContract}
                sourceLang={sourceLang}
                onExportCard={!(analysisStatus && analysisStatus !== 'ok') && onExport ? () => onExport([f.id]) : undefined}
                registerHeading={(el) => {
                  if (el) headingRefs.current.set(f.id, el)
                  else headingRefs.current.delete(f.id)
                }}
              />
            ))}
          </ul>

          {summary.hasMore && !showAll && (
            <button
              class="btn btn--secondary btn--sm"
              aria-expanded={false}
              aria-controls="ht-findings-list"
              onClick={() => { setShowAll(true); setShowAllFocusPending(true) }}
            >
              {t(catalog, 'findings.showAll')} ({summary.total})
            </button>
          )}

          {/* A3: the full document-level synthesis prose, now AFTER the cards
              (navigation context, not a replacement for the findings). The full
              prose is present (not truncated). */}
          {synthesis && (
            <section class="findings-synthesis on-paper paper-card" aria-label={t(catalog, 'findings.synthesis.title')}>
              <h2 class="findings-synthesis__title">{t(catalog, 'findings.synthesis.title')}</h2>
              {synthesis.scopeAndParties && (
                <p class="findings-synthesis__row"><span class="finding-item__field-label">{t(catalog, 'findings.synthesis.scope')}</span>{' '}{synthesis.scopeAndParties}</p>
              )}
              {synthesis.practicalEffects && (
                <p class="findings-synthesis__row"><span class="finding-item__field-label">{t(catalog, 'findings.synthesis.effects')}</span>{' '}{synthesis.practicalEffects}</p>
              )}
              {synthesis.relationships && (
                <p class="findings-synthesis__row"><span class="finding-item__field-label">{t(catalog, 'findings.synthesis.relationships')}</span>{' '}{synthesis.relationships}</p>
              )}
              {synthesis.coverage && (
                <p class="findings-synthesis__row"><span class="finding-item__field-label">{t(catalog, 'findings.synthesis.coverage')}</span>{' '}{synthesis.coverage}</p>
              )}
              {synthesis.missingDocuments.length > 0 && (
                hasAnchoredMissing ? (
                  <div class="findings-synthesis__row">
                    <span class="finding-item__field-label">{t(catalog, 'findings.synthesis.missing')}</span>{' '}
                    <span class="findings-missing-docs__intro">{t(catalog, 'missing.intro')}</span>
                    {renderMissingDocsList(missingDocumentsAnchored as readonly AnchoredReference[])}
                  </div>
                ) : (
                  <p class="findings-synthesis__row"><span class="finding-item__field-label">{t(catalog, 'findings.synthesis.missing')}</span>{' '}{synthesis.missingDocuments.join(' · ')}</p>
                )
              )}
              {synthesis.overallUncertainty && (
                <p class="findings-synthesis__row findings-synthesis__row--uncertainty"><span class="finding-item__field-label">{t(catalog, 'findings.synthesis.uncertainty')}</span>{' '}{synthesis.overallUncertainty}</p>
              )}
            </section>
          )}
        </>
      )}

      {/* COMPREHENSION-WAVE: personal review summary. The reader's OWN notes and
          open questions, clearly separated from the model analysis. Free-text,
          optional; saved with the reading and included in the export. Rendered
          only when setters are provided (findings screen for an analyzed import). */}
      {(onSetNotes || onSetQuestions) && (
        <section class="findings-personal on-paper paper-card" aria-label={t(catalog, 'comprehension.summary.title')}>
          <h2 class="findings-personal__title">{t(catalog, 'comprehension.summary.title')}</h2>
          <p class="findings-personal__note" role="note">{t(catalog, 'comprehension.summary.note')}</p>
          {/* 1.3: the RECORDED use (recon/replay) shown read-only, labelled as
              recorded — never attributed to the participant. `lang="es"` in the
              EN interface (the recorded text is Spanish). */}
          {(analysisProvenanceKind === 'reconstructed' || analysisProvenanceKind === 'replay') && (
            <p class="findings-personal__recorded-use">
              <span class="finding-item__field-label">{t(catalog, 'comprehension.intendedUse.recordedLabel')}</span>{' '}
              {recordedIntendedUse && recordedIntendedUse.trim()
                ? <span {...(sourceLang ? { lang: sourceLang } : {})}>{recordedIntendedUse}</span>
                : t(catalog, 'comprehension.intendedUse.recordedBlank')}
            </p>
          )}
          {/* 1.3: on recon/replay the participant MAY type an intended use; it is
              shown as NOT sent and saved with the reading. On live/paste readings
              the typed use is read-only (restored from the saved reading). */}
          {(analysisProvenanceKind === 'reconstructed' || analysisProvenanceKind === 'replay') && onSetIntendedUse ? (
            <div class="findings-personal__field">
              <label class="finding-item__field-label" for="ht-intended-use">{t(catalog, 'comprehension.intendedUse.label')}</label>
              <p class="findings-personal__not-sent" role="note">{t(catalog, 'comprehension.intendedUse.notSent')}</p>
              <textarea
                id="ht-intended-use"
                class="findings-personal__input"
                rows={2}
                value={intendedUse ?? ''}
                placeholder={t(catalog, 'comprehension.intendedUse.placeholder')}
                onInput={(e) => onSetIntendedUse((e.target as HTMLTextAreaElement).value)}
              />
            </div>
          ) : (
            intendedUse && intendedUse.trim() && (
              <p class="findings-personal__intended-use">
                <span class="finding-item__field-label">{t(catalog, 'comprehension.intendedUse.readonlyLabel')}</span>{' '}
                {intendedUse}
              </p>
            )
          )}
          {onSetNotes && (
            <div class="findings-personal__field">
              <label class="finding-item__field-label" for="ht-notes">{t(catalog, 'comprehension.notes.label')}</label>
              <textarea
                id="ht-notes"
                class="findings-personal__input"
                rows={3}
                value={notes ?? ''}
                placeholder={t(catalog, 'comprehension.notes.placeholder')}
                onInput={(e) => onSetNotes((e.target as HTMLTextAreaElement).value)}
              />
            </div>
          )}
          {onSetQuestions && (
            <div class="findings-personal__field">
              <label class="finding-item__field-label" for="ht-questions">{t(catalog, 'comprehension.questions.label')}</label>
              <textarea
                id="ht-questions"
                class="findings-personal__input"
                rows={3}
                value={questions ?? ''}
                placeholder={t(catalog, 'comprehension.questions.placeholder')}
                onInput={(e) => onSetQuestions((e.target as HTMLTextAreaElement).value)}
              />
            </div>
          )}
        </section>
      )}

      {/* B8 (UX S4): a FAILED/unavailable model analysis (analysisStatus present
          and not 'ok') offers NO Save/Export — the reading was not analysed, so
          there is nothing to save-as-analysed or export. Demo / rules-only /
          legacy readings (no analysisStatus) keep the actions. */}
      {!(analysisStatus && analysisStatus !== 'ok') && (
      <div class="findings-actions">
        {saveStatus === 'saved' && (
          <span class="save-msg save-msg--ok" ref={saveOkRef} tabIndex={-1}>{t(catalog, 'findings.saved')}</span>
        )}
        {saveStatus === 'error' && saveError && (
          <span class="save-msg save-msg--error" role="alert">{resolveAppError(catalog, saveError)}</span>
        )}
        <button
          class="btn btn--primary"
          onClick={() => onSaveReading(selectedIds())}
          disabled={saveStatus === 'saving'}
          aria-busy={saveStatus === 'saving'}
        >
          {t(catalog, 'findings.btn.save')}
        </button>
        <button class="btn btn--secondary" onClick={() => onExport(selectedIds())}>
          {t(catalog, 'findings.btn.export')}
        </button>
        {onShowThreeThings && (
          <button class="btn btn--secondary" onClick={onShowThreeThings}>
            {t(catalog, 'three.btn.open')}
          </button>
        )}
      </div>
      )}
    </main>
  )
}

function FindingItem({
  f,
  n,
  total,
  checked,
  onToggle,
  catalog,
  onShowInContract,
  sourceLang,
  onExportCard,
  registerHeading,
}: {
  f: AggregatedFinding
  n: number
  total: number
  checked: boolean
  onToggle: () => void
  catalog: LocaleCatalog
  onShowInContract?: (clauseIndex: number) => void
  sourceLang?: 'es' | 'en' | null
  onExportCard?: () => void
  registerHeading?: (el: HTMLElement | null) => void
}) {
  const inputId = `finding-${f.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`
  const headingId = `${inputId}-h`
  const badgeId = `${inputId}-b`
  const inl = f.inline
  const categoryLabel = inl ? inl.category : f.categoryKey ? t(catalog, f.categoryKey as LocaleKey) : t(catalog, 'export.primaryLc03')
  const stateLabel = inl ? inl.stateLabel : t(catalog, f.labelKey as LocaleKey)
  const consequence = inl ? inl.consequence : t(catalog, f.harmKey as LocaleKey)
  const caveat = inl ? inl.caveat : t(catalog, f.caveatKey as LocaleKey)
  // Manifestation-and-ops 1c: ordinal accessible NAME = "Hallazgo {n} de {total}
  // · {ubicación} · {desventaja breve}". The location segment is OMITTED when
  // there is no human location (never expose "offset N" — `inl.locationLabel`
  // is only set for a real model location now). {desventaja breve} is the first
  // sentence of the consequence, cut at a word boundary of ~80 chars.
  const firstSentence = (consequence.split(/(?<=[.!?])\s/)[0] || consequence).trim()
  const shortWhat = firstSentence.length > 80
    ? firstSentence.slice(0, 80).replace(/\s+\S*$/, '').trimEnd() + '…'
    : firstSentence
  const locationSeg = inl?.locationLabel
    ? `${inl.originLabel ? inl.originLabel + ' · ' : ''}${inl.locationLabel} · `
    : ''
  const finding = t(catalog, 'findings.aria.finding')
  const of = t(catalog, 'findings.aria.of')
  const accessibleName = `${finding} ${n} ${of} ${total} · ${locationSeg}${shortWhat}`
  // 1b: uniform model-badge style when the model path set modelBadge; otherwise
  // the rules-path state class. The badge never reads as a ranking for findings.
  const badgeClass = inl?.modelBadge ? 'status-badge status-badge--model' : `status-badge status-badge--${(f.state ?? 'u').toLowerCase()}`
  return (
    <li class="finding-item on-paper paper-card">
      <label class="finding-item__label" for={inputId}>
        <input
          id={inputId}
          type="checkbox"
          class="finding-item__check"
          checked={checked}
          onChange={onToggle}
          aria-labelledby={`${headingId} ${badgeId}`}
        />
        <h3 id={headingId} class="finding-item__heading vh" tabIndex={-1} ref={registerHeading}>{accessibleName}</h3>
        <span class="finding-item__cat" aria-hidden="true">{categoryLabel}</span>
        <span id={badgeId} class={badgeClass}>{stateLabel}</span>
      </label>
      {/* Defect 5 / 7 (1.6): the forward two-way link. A model finding that
          anchored to a rendered clause offers "Ver en el contrato / Show in the
          contract", which navigates to the reading screen and focuses the
          starting clause. A model finding that did NOT anchor shows the honest
          "no pudimos ubicar este texto" notice and NO link (never an
          approximate mark). Only shown on the model path. */}
      {inl?.modelBadge && f.anchor && onShowInContract && (
        <p class="finding-item__show-in-contract">
          <button
            type="button"
            class="btn btn--ghost btn--sm manif-show-in-contract"
            aria-label={tStr(catalog, 'manif.showInContractFor', `${n}`).replace('{{total}}', `${total}`)}
            onClick={() => onShowInContract(f.anchor!.paragraphIndex)}
          >
            {t(catalog, 'manif.showInContract')}
          </button>
        </p>
      )}
      {inl?.modelBadge && !f.anchor && (
        <p class="finding-item__no-locate" role="note">{t(catalog, 'manif.noLocate')}</p>
      )}
      {/* 1c card order item 2: the fixed catalog line, ABUSIVE cards only, right
          under the heading/badge. From the catalog, never model text. */}
      {inl?.hedge && (
        <p class="finding-item__hedge" role="note">{inl.hedge}</p>
      )}
      {/* 2.7 / DF-10: when the runtime guard flagged banned wording in this
          finding's model fields, show one fixed line. Model text is NOT
          rewritten or hidden — this only adds the caveat. */}
      {inl?.modelWordingNotice && (
        <p class="finding-item__wording-notice" role="note">{t(catalog, 'model.wordingNotice')}</p>
      )}
      {/* Consequence: what the clause could make you lose / pay / do. */}
      <p class="finding-item__harm">
        <span class="finding-item__field-label">{t(catalog, 'findings.field.consequence')}</span>{' '}
        {consequence}
      </p>
      {/* COMPREHENSION-WAVE + presentation-truth outcome 5: plain-language "what
          this means for you" sits NEXT TO the disadvantage (right after it, and
          immediately before the verbatim quote below), not buried after the
          legal qualification. */}
      {inl?.plainLanguage && (
        <p class="finding-item__plain">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.plain')}</span>{' '}
          {inl.plainLanguage}
        </p>
      )}
      {/* Support: the exact operative literal (text node only, ING-4). 1g rule 5:
          when the literal is a FRAGMENT of its source sentence, render "…"
          OUTSIDE the quotation marks on the open side(s) and name it a text
          fragment for assistive technology. The literal itself is never edited. */}
      {(() => {
        const frag = classifyQuoteFragment(f.literal)
        const openE = frag.openFragment ? '…' : ''
        const closeE = frag.closeFragment ? '…' : ''
        return (
          <div class="finding-item__support">
            <span class="finding-item__field-label">{t(catalog, 'findings.field.support')}</span>
            {frag.isFragment && <span class="vh">{t(catalog, 'findings.fragment')}: </span>}
            {frag.isFragment && <span class="finding-item__fragment-cue" aria-hidden="true">{t(catalog, 'findings.fragment')}</span>}
            <blockquote class="finding-item__quote" {...(sourceLang ? { lang: sourceLang } : {})}>{openE}“{f.literal}”{closeE}</blockquote>
          </div>
        )
      })()}
      {/* 1c card order item 6: hypothetical example AFTER the quote (never
          directly before it). Clearly-marked, muted/italic, never a contract
          quote or a claim about the reader's real circumstances. */}
      {inl?.illustrativeExample && (
        <p class="finding-item__example">
          <span class="finding-item__field-label finding-item__field-label--example">{t(catalog, 'findings.field.example')}</span>{' '}
          {inl.illustrativeExample}
        </p>
      )}
      {/* A4: slots 7+ (party, context, qualification, conditions, cross-refs,
          related passages, benefits, legal qualification, unknown, location) go
          under a native <details>, closed on screen (open in the export). The
          collapsed card keeps heading/badge, the fixed hedge line, the two
          explanations (consequence + plain), the quote and the example. */}
      <details class="finding-item__more">
        <summary class="finding-item__more-summary">{t(catalog, 'findings.moreDetails')}</summary>
      {/* 2.5 card order slot 7: remaining fields begin here. Accepting party (who
          bears the possible disadvantage) now sits AFTER the hypothetical
          example, not between the hedge and the consequence. */}
      {inl?.party && (
        <p class="finding-item__party">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.party')}</span>{' '}
          {inl.party}
        </p>
      )}
      {/* Grounding context, when the mechanism carries a distinct context span. */}
      {f.contextLiteral && (
        <div class="finding-item__context">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.context')}</span>
          <blockquote class="finding-item__quote finding-item__quote--context" {...(sourceLang ? { lang: sourceLang } : {})}>“{f.contextLiteral}”</blockquote>
        </div>
      )}
      {/* Material qualification / exception that narrows the finding. */}
      {f.exceptionLiteral && (
        <div class="finding-item__exception">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.qualification')}</span>
          <blockquote class="finding-item__quote finding-item__quote--exception" {...(sourceLang ? { lang: sourceLang } : {})}>“{f.exceptionLiteral}”</blockquote>
        </div>
      )}
      {/* Conditions / exceptions (LLM path): model-described, not a verbatim span. */}
      {inl?.conditions && (
        <p class="finding-item__conditions">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.qualification')}</span>{' '}
          {inl.conditions}
        </p>
      )}
      {/* Cross-references the clause depends on. */}
      {inl?.crossReferences && inl.crossReferences.length > 0 && (
        <p class="finding-item__crossrefs">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.crossRefs')}</span>{' '}
          {inl.crossReferences.join(' · ')}
        </p>
      )}
      {/* FULL-ANALYSIS-01: cross-clause related passages (verbatim quotes from
          other sections the reasoning relies on), each with a localized role. */}
      {inl?.relatedPassages && inl.relatedPassages.length > 0 && (
        <div class="finding-item__related">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.related')}</span>
          <ul class="finding-item__related-list">
            {inl.relatedPassages.map((rp, i) => (
              <li key={i} class="finding-item__related-item">
                {rp.role && <span class="finding-item__related-role">{rp.role}: </span>}
                <blockquote class="finding-item__quote finding-item__quote--related" {...(sourceLang ? { lang: sourceLang } : {})}>“{rp.literal}”</blockquote>
              </li>
            ))}
          </ul>
        </div>
      )}
      {/* FULL-ANALYSIS-01: benefit / mitigation the document itself provides. */}
      {inl?.benefitsOrAlternatives && (
        <p class="finding-item__benefits">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.benefits')}</span>{' '}
          {inl.benefitsOrAlternatives}
        </p>
      )}
      {/* FULL-ANALYSIS-01: HEDGED legal qualification, kept separate from facts. */}
      {inl?.legalQualification && (
        <p class="finding-item__legal">
          <span class="finding-item__field-label">{t(catalog, 'findings.field.legal')}</span>{' '}
          {inl.legalQualification}
        </p>
      )}
      {/* Unknown: exactly what is unresolved and why (never implies harm). */}
      <p class="finding-item__caveat">
        <span class="finding-item__field-label">{t(catalog, 'findings.field.unknown')}</span>{' '}
        {caveat}
      </p>
      {/* Location/locator — exposed to assistive technology. Shown only when a
          real human location exists; a synthetic "offset N" is never exposed
          (manifestation-and-ops 1c). */}
      {inl?.locationLabel && (
        <p class="finding-item__anchor">{inl.originLabel ? `${inl.originLabel} · ` : ''}{inl.locationLabel}</p>
      )}
      </details>
      {/* 5.6: export THIS one card. Produces the same printable HTML as the full
          export but with only this finding selected (same four-element
          contract). Model path only (onExportCard provided). */}
      {onExportCard && (
        <p class="finding-item__export-one">
          <button
            type="button"
            class="btn btn--ghost btn--sm finding-item__export-one-btn"
            onClick={onExportCard}
            aria-label={tStr(catalog, 'findings.btn.exportOneAria', `${n}`)}
          >
            {t(catalog, 'findings.btn.exportOne')}
          </button>
        </p>
      )}
    </li>
  )
}
