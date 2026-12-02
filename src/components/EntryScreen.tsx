/**
 * EntryScreen — the threshold (landing) and the original single-text intake.
 *
 * Spec: ING-1, ING-2, ING-4; LANG-02 bilingual UI.
 * Layout: a full-bleed house scene (CSS background, decorative only) with an asymmetric masthead, one
 * high-contrast primary action (multi-document review), and two integrated "doors" (local reading and
 * the archived Lantern Vault example). Longer explanations and the original paste reader live in
 * optional disclosures. Opening any control here sends nothing: the AI provider is only reached when
 * the user starts a review inside the multi-document flow or analyses a single text.
 * Max input: 500 KiB. Text rendered as text nodes (never innerHTML). ING-4.
 *
 * Locale: all user-visible strings sourced from catalog. Form inputs (text,
 * label) are local state — they are never cleared on language switch.
 */

import { useState, useRef, useEffect } from 'preact/hooks'
import { Fragment } from 'preact'
import type { Ref } from 'preact'
import type { AppError, Lang, LocaleCatalog } from '../lib/locale'
import { t, tStr, resolveAppError } from '../lib/locale'
import { pd } from '../lib/private-dossier-locale'
import { rt } from '../lib/review-locale'
import { th, thMode } from '../lib/entry-threshold-locale'
import type { ThresholdMode } from '../lib/entry-threshold-locale'
import { assetUrl } from '../lib/asset-url'

interface Props {
  loading: boolean
  error: AppError | null
  onSubmitText: (text: string, label: string) => void
  onSubmitFile: (file: File) => void
  onSyntheticDemo: (exampleLang: 'es' | 'en') => void
  /** 1.3: load the RECONSTRUCTED Dropbox reading (no network/model call). */
  onLoadReconstruction?: () => void
  /** 1.2: true when the local-only RECONSTRUCTED fixture is present on this
   *  machine. When false (clean clone / shipped build) the control is replaced
   *  by a note that the stimulus is only available on the test machine. */
  reconstructionAvailable?: boolean
  /** 2.6: load the REPLAY reading (a retained live analysis, re-rendered with no
   *  call). Primary stimulus when present; absent until Outcome 3 builds it. */
  onLoadReplay?: () => void
  replayAvailable?: boolean
  onOpenSaved: () => void
  /** A10: controlled Entry draft (paste text + label), persisted in app state so
   *  it survives leaving and returning to Entry. When omitted, local state is
   *  used (backward-compatible for isolated component tests). */
  draftText?: string
  draftLabel?: string
  onDraftChange?: (text: string, label: string) => void
  lang: Lang
  catalog: LocaleCatalog
  /**
   * Ref to the screen's <main> landmark, used by App to move keyboard/
   * screen-reader focus here on an actual navigation to this screen
   * (keyboard accessibility). The <main> is programmatically focusable
   * (tabIndex={-1}) but stays out of the natural Tab order.
   */
  mainRef?: Ref<HTMLElement>
  /** B11 (UX S3): session-entry mode (start flag). When true, only the paste
   *  path shows; on a pasted text whose normalised hash equals the stimulus
   *  source hash, Analyze is replaced by "see the recorded analysis". */
  sessionMode?: boolean
  /** B11: returns 'replay'|'reconstructed' if the pasted text matches a stimulus. */
  onMatchStimulus?: (text: string) => Promise<'replay' | 'reconstructed' | null>
  /** B11: load the matched recorded-analysis stimulus (nothing is sent). */
  onLoadStimulus?: (kind: 'replay' | 'reconstructed') => void
  /** K15 S9ab: durable multi-document review entry. Hidden in session mode. Labels come from
   *  review-locale (passed in so this screen needs no new catalog keys). */
  reviewLabels?: { title: string; body: string; newReview: string; reconnect: string; exampleLink?: string; exampleNote?: string; exampleHref?: string }
  onNewReview?: (intent?: 'local') => void
  /** Opens the in-app example case file (the saved Lantern Vault report). Nothing is sent. */
  onOpenExample?: () => void
  /** Present only when a valid local job handle is retained. */
  onReconnectReview?: () => void
  /** Private dossier page only: the threshold states the save and local choices accurately, and the
   *  on-device door is a real link to the local-only gateway route (no save, no server copy). */
  privateEntry?: { localHref: string }
  /** Local-only gateway page (review off): the threshold says nothing is sent, saved on a server or reviewed by AI. */
  localOnlyPage?: boolean
}

export function EntryScreen({ loading, error, onSubmitText, onSubmitFile, onSyntheticDemo, onLoadReconstruction, reconstructionAvailable, onLoadReplay, replayAvailable, onOpenSaved, draftText, draftLabel, onDraftChange, lang: _lang, catalog, mainRef, sessionMode, onMatchStimulus, onLoadStimulus, reviewLabels, onNewReview, onOpenExample, onReconnectReview, privateEntry, localOnlyPage }: Props) {
  // Gateway pages with no AI review get mode-specific wording; ordinary and assisted pages are unchanged.
  const mode: ThresholdMode | null = privateEntry ? 'private' : localOnlyPage ? 'off' : null
  const mt = (key: Parameters<typeof thMode>[2]): string | undefined => (mode ? thMode(_lang, mode, key) : undefined)
  // A10: when the parent supplies a persisted draft, this screen is controlled
  // by it (so leaving and returning keeps the paste + label). Otherwise it keeps
  // its own local state (isolated-component tests).
  const controlled = typeof onDraftChange === 'function'
  const [localText, setLocalText] = useState('')
  const [localLabel, setLocalLabel] = useState('')
  const text = controlled ? (draftText ?? '') : localText
  const label = controlled ? (draftLabel ?? '') : localLabel
  const setText = (v: string) => { if (controlled) onDraftChange!(v, label); else setLocalText(v) }
  const setLabel = (v: string) => { if (controlled) onDraftChange!(text, v); else setLocalLabel(v) }
  const [dragOver, setDragOver] = useState(false)
  const [stimulusMatch, setStimulusMatch] = useState<'replay' | 'reconstructed' | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const showDoorway = !sessionMode && typeof onNewReview === 'function' && !!reviewLabels

  // B11: in session mode, check whether the pasted text matches the stimulus
  // hash (debounced by the effect's dependency on `text`). Nothing is sent.
  useEffect(() => {
    if (!sessionMode || !onMatchStimulus || !text.trim()) { setStimulusMatch(null); return }
    let live = true
    onMatchStimulus(text).then((m) => { if (live) setStimulusMatch(m) }).catch(() => { if (live) setStimulusMatch(null) })
    return () => { live = false }
  }, [sessionMode, text, onMatchStimulus])

  function handleSubmit(e: Event) {
    e.preventDefault()
    if (!text.trim()) return
    onSubmitText(text, label)
  }

  function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (file) onSubmitFile(file)
  }

  function handleDrop(e: DragEvent) {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer?.files[0]
    if (file) onSubmitFile(file)
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault()
    setDragOver(true)
  }

  function handleDragLeave() {
    setDragOver(false)
  }

  // Hero art: two files, chosen by CSS media query so only one is requested. The URLs are resolved
  // against the app base and exposed as custom properties; the scene keeps a solid + gradient fallback
  // if a file is missing, so text never depends on the image.
  const sceneStyle = `--threshold-desktop:url("${assetUrl('assets/hero/ht-threshold-desktop.webp')}");--threshold-mobile:url("${assetUrl('assets/hero/ht-threshold-mobile.webp')}")`

  // The original single-text reader. Collapsed behind a disclosure when the doorway is shown; open
  // when it is the only path (session mode / no doorway), or when it already holds a draft or an error.
  const legacyOpen = !showDoorway || text.trim() !== '' || label.trim() !== '' || !!error

  const legacyBody = (
    <div class="threshold-more__body">
      {showDoorway && <p class="threshold-more__lead">{mt('legacyLead') ?? rt(_lang, 'start.legacy.body')}</p>}
      <section class="entry-card on-paper paper-card" aria-label={t(catalog, 'entry.section.aria')}>
        {/* A1: a short "what the model does / does not do" block before the
            input, so a first-time person knows what is sent, when, and what the
            result is not — before analysing. */}
        <div class="entry-onboarding" role="note">
          <p class="entry-onboarding__title">{t(catalog, 'entry.onboarding.title')}</p>
          <p class="entry-onboarding__body">{mt('onboardingBody') ?? t(catalog, 'entry.onboarding.body')}</p>
        </div>
        <form onSubmit={handleSubmit} noValidate>
          <div class="form-group">
            <label for="contract-label" class="form-label">
              {t(catalog, 'entry.label.serviceLabel')}{' '}
              <span class="form-optional">{t(catalog, 'entry.label.serviceLabelOptional')}</span>
            </label>
            <input
              id="contract-label"
              type="text"
              class="form-input"
              value={label}
              onInput={(e) => setLabel((e.currentTarget as HTMLInputElement).value)}
              placeholder={t(catalog, 'entry.placeholder.label')}
              maxLength={200}
              disabled={loading}
              autoComplete="off"
            />
          </div>

          <div class="form-group">
            <label for="contract-text" class="form-label">
              {t(catalog, 'entry.label.contractText')}
            </label>
            <textarea
              id="contract-text"
              class={`form-textarea${dragOver ? ' drag-over' : ''}`}
              value={text}
              onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
              onDrop={handleDrop}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              placeholder={t(catalog, 'entry.placeholder.contractText')}
              rows={12}
              disabled={loading}
              aria-required="true"
              aria-describedby={error ? 'entry-error' : undefined}
            />
            <p class="form-hint">
              {t(catalog, 'entry.hint.textOnly')}
            </p>
          </div>

          {error && (
            <div id="entry-error" class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span>
              {resolveAppError(catalog, error)}
            </div>
          )}

          {/* B11 (UX S3): in session mode, when the pasted text matches the
              stimulus hash, replace Analyze with "see the recorded analysis";
              nothing is sent and the typed text is not used. */}
          {sessionMode && stimulusMatch && onLoadStimulus ? (
            <div class="entry-actions entry-actions--session">
              <button
                type="button"
                class="btn btn--primary"
                disabled={loading}
                onClick={() => onLoadStimulus(stimulusMatch)}
              >
                {t(catalog, 'entry.session.seeRecorded')}
              </button>
              <p class="entry-session__note" role="note">{t(catalog, 'entry.session.nothingSent')}</p>
            </div>
          ) : (
          <div class="entry-actions">
            <button
              type="submit"
              class="btn btn--primary"
              disabled={loading || !text.trim()}
              aria-busy={loading}
            >
              {loading ? t(catalog, 'entry.btn.analyzing') : t(catalog, 'entry.btn.analyze')}
            </button>

            <span class="entry-actions__sep" aria-hidden="true">{t(catalog, 'entry.sep.or')}</span>

            <button
              type="button"
              class="btn btn--secondary"
              disabled={loading}
              onClick={() => fileRef.current?.click()}
            >
              {t(catalog, 'entry.btn.loadFile')}
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".txt,text/plain,.pdf,application/pdf"
              style="display:none"
              onChange={handleFileChange}
              disabled={loading}
              aria-hidden="true"
            />
          </div>
          )}
        </form>
      </section>

      {/* Fixed synthetic demonstration — the ONLY W path. Hidden in B11 session
          mode (paste-only entry). */}
      {!sessionMode && (
      <section class="entry-demo on-paper paper-card" aria-label={t(catalog, 'entry.demo.title')}>
        <h2 class="entry-demo__title">{t(catalog, 'entry.demo.title')}</h2>
        <p class="entry-demo__body">{t(catalog, 'entry.demo.body')}</p>
        <div class="entry-demo__actions">
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            disabled={loading}
            aria-label={tStr(catalog, 'entry.demo.aria', t(catalog, 'lang.es'))}
            onClick={() => onSyntheticDemo('es')}
          >
            {t(catalog, 'entry.demo.es')}
          </button>
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            disabled={loading}
            aria-label={tStr(catalog, 'entry.demo.aria', t(catalog, 'lang.en'))}
            onClick={() => onSyntheticDemo('en')}
          >
            {t(catalog, 'entry.demo.en')}
          </button>
        </div>
      </section>
      )}

      {/* 2.6: load the REPLAY reading (a retained LIVE analysis re-rendered with
          no call). Client-side only — no backend, key, network or ledger touch.
          Labelled REPLAY. Shown only when the local replay fixture is present
          (absent until Outcome 3 builds one). Hidden in B11 session mode. */}
      {!sessionMode && onLoadReplay && replayAvailable && (
        <section class="entry-replay on-paper paper-card" aria-label={t(catalog, 'entry.replay.title')}>
          <h2 class="entry-replay__title">{t(catalog, 'entry.replay.title')}</h2>
          <p class="entry-replay__body">{t(catalog, 'entry.replay.body')}</p>
          <p class="entry-replay__nonaffiliation" role="note">{tStr(catalog, 'legal.nonAffiliation', 'Dropbox')}</p>
          <div class="entry-replay__actions">
            <button
              type="button"
              class="btn btn--secondary btn--sm"
              disabled={loading}
              aria-label={t(catalog, 'entry.replay.aria')}
              onClick={onLoadReplay}
            >
              {t(catalog, 'entry.replay.btn')}
            </button>
          </div>
        </section>
      )}

      {/* 1.3: load the RECONSTRUCTED Dropbox reading. Client-side only — no
          backend, no key, no network, no model call. Labelled RECONSTRUCTED.
          1.2: the control shows only when the local fixture is present on this
          machine; otherwise a note says it is test-machine-only. Does not alter
          the paste flow. */}
      {!sessionMode && onLoadReconstruction && (
        <section class="entry-recon on-paper paper-card" aria-label={t(catalog, 'entry.recon.title')}>
          <h2 class="entry-recon__title">{t(catalog, 'entry.recon.title')}</h2>
          <p class="entry-recon__body">{t(catalog, 'entry.recon.body')}</p>
          <p class="entry-recon__nonaffiliation" role="note">{tStr(catalog, 'legal.nonAffiliation', 'Dropbox')}</p>
          {reconstructionAvailable ? (
            <div class="entry-recon__actions">
              <button
                type="button"
                class="btn btn--secondary btn--sm"
                disabled={loading}
                aria-label={t(catalog, 'entry.recon.aria')}
                onClick={onLoadReconstruction}
              >
                {t(catalog, 'entry.recon.btn')}
              </button>
            </div>
          ) : (
            <p class="entry-recon__unavailable" role="note">{t(catalog, 'entry.recon.unavailable')}</p>
          )}
        </section>
      )}

      <p class="entry-note">
        {mt('note') ?? t(catalog, 'entry.note.localOnly')}
      </p>

      <aside class="url-notice" aria-label={t(catalog, 'entry.url.aria')}>
        <p>
          <strong>{t(catalog, 'entry.url.title')}</strong>{' '}
          {t(catalog, 'entry.url.body')}
        </p>
      </aside>
    </div>
  )

  return (
    <main class="entry-screen entry-screen--threshold" aria-label={t(catalog, 'entry.aria.screen')} ref={mainRef} tabIndex={-1}>
      {/* The scene is a CSS background (decorative, no alt text needed). Everything that carries
          meaning is live text on top of a scrim over a solid fallback colour. */}
      <div class="threshold" style={sceneStyle}>
        <div class="threshold__inner">
          {/* Utility row. */}
          <div class="threshold__bar">
            <button type="button" class="btn btn--ghost btn--sm threshold__saved" onClick={onOpenSaved} disabled={loading}>
              {t(catalog, 'entry.btn.savedContracts')}
            </button>
          </div>

          <header class="threshold__mast">
            <p class="threshold__kicker">{th(_lang, 'kicker')}</p>
            {/* Wordmark is live text, never baked in — HANDOFF rule */}
            <h1 class="app-wordmark threshold__word">
              <span class="threshold__word-a">Haunted</span>{' '}
              <span class="threshold__word-b">Terms</span>
            </h1>
            <p class="app-tagline threshold__tagline">{t(catalog, 'entry.tagline')}</p>
          </header>

          {/* Recommended path first: the multi-document dossier. Opening it creates and sends
              nothing (it opens the LOCAL input screen). */}
          {showDoorway && reviewLabels && onNewReview && (
            <div class="threshold__cta">
              <div class="threshold__cta-row">
                <button type="button" class="btn btn--primary threshold__go" disabled={loading} onClick={() => onNewReview()}>
                  {reviewLabels.newReview}
                </button>
                {onReconnectReview && (
                  <button type="button" class="btn btn--secondary threshold__reconnect" disabled={loading} onClick={onReconnectReview}>
                    {reviewLabels.reconnect}
                  </button>
                )}
              </div>
              <p class="threshold__fine">{privateEntry ? pd(_lang, 'pd.entry.note') : (mt('sendNote') ?? th(_lang, 'sendNote'))}</p>
            </div>
          )}

          {showDoorway && reviewLabels && onNewReview && (
            <div class="threshold__lower">
              <ul class="threshold__doors" aria-label={th(_lang, 'doorsAria')}>
                <li class="door door--local">
                  <h2 class="door__title">{rt(_lang, 'start.local.title')}</h2>
                  <p class="door__tag">{th(_lang, 'localTag')}</p>
                  <p class="door__line">{th(_lang, 'localLine')}</p>
                  <div class="door__actions">
                    {privateEntry ? (
                      <Fragment>
                        <a class="btn btn--secondary door__btn" data-ht-action="local-only-route" href={privateEntry.localHref}>
                          {pd(_lang, 'pd.entry.localBtn')}
                        </a>
                        <p class="door__line">{pd(_lang, 'pd.entry.localNote')}</p>
                      </Fragment>
                    ) : (
                      <button type="button" class="btn btn--secondary door__btn" disabled={loading} onClick={() => onNewReview('local')}>
                        {rt(_lang, 'start.local.btn')}
                      </button>
                    )}
                  </div>
                </li>
                {reviewLabels.exampleHref && reviewLabels.exampleLink && (
                  <li class="door door--example">
                    <h2 class="door__title">{rt(_lang, 'start.example.title')}</h2>
                    <p class="door__tag">{th(_lang, 'exampleTag')}</p>
                    <p class="door__line">{th(_lang, 'exampleLine')}</p>
                    <div class="door__actions">
                      {onOpenExample && (
                        <button type="button" class="btn btn--primary door__btn entry-review__example-desk" disabled={loading} onClick={onOpenExample}>
                          {th(_lang, 'exampleBtn')}
                        </button>
                      )}
                      <a
                        class="door__link entry-review__example-link"
                        href={reviewLabels.exampleHref}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {reviewLabels.exampleLink}
                        <span class="vh">{rt(_lang, 'start.newTab')}</span>
                      </a>
                    </div>
                  </li>
                )}
              </ul>

              <details class="threshold__facts">
                <summary>{th(_lang, 'factsSummary')}</summary>
                <div class="threshold__facts-body">
                  <h3 class="threshold__facts-title">{rt(_lang, 'start.dossier.title')}</h3>
                  <p>{privateEntry ? pd(_lang, 'pd.entry.dossierBody') : (mt('dossierBody') ?? rt(_lang, 'start.dossier.body'))}</p>
                  <h3 class="threshold__facts-title">{rt(_lang, 'start.local.title')}</h3>
                  <p>{rt(_lang, 'start.local.body')}</p>
                  {reviewLabels.exampleHref && reviewLabels.exampleLink && (
                    <Fragment>
                      <h3 class="threshold__facts-title">{rt(_lang, 'start.example.title')}</h3>
                      <p>{rt(_lang, 'start.example.body')}</p>
                      {reviewLabels.exampleNote && (
                        <Fragment>
                          <h3 class="threshold__facts-title">{th(_lang, 'exampleResult')}</h3>
                          <p>{reviewLabels.exampleNote}</p>
                        </Fragment>
                      )}
                    </Fragment>
                  )}
                </div>
              </details>
            </div>
          )}
        </div>
      </div>

      {/* Original single-text reader, synthetic demonstration, replay and reconstruction. */}
      <div class="threshold-more">
        {showDoorway ? (
          <details class="threshold-more__details" open={legacyOpen}>
            <summary>{rt(_lang, 'start.legacy.title')}</summary>
            {legacyBody}
          </details>
        ) : (
          legacyBody
        )}
      </div>
    </main>
  )
}
