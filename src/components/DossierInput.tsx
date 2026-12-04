/**
 * DossierInput — K15 S9ab: local input of one or several source documents plus optional context.
 *
 * Everything here is LOCAL: importing, editing, adding, removing and selecting sources send nothing.
 * Text is rendered only as text nodes (never as HTML). Each source keeps the exact canonical text
 * and provenance returned by the current ingestion adapters; an import failure becomes a per-source
 * notice and never removes another source. The draft lives in useReviewJob (App level), so it
 * survives a language switch and leaving/returning to this screen.
 */

import type { Ref } from 'preact'
import { Fragment } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { sha256Hex } from '../lib/hash'
import { buildLocalRead, type LocalRead, type LocalReadPassage, type LocalReadSource } from '../lib/local-read'
import { lr } from '../lib/local-read-locale'
import { detectPurposes } from '../lib/local-read-purpose'
import { LocalReadPanel } from './LocalReadPanel'
import { GuideInvitation, GuideOfferContext, type GuideOffer } from './BringGuide'
import { composeExplanation, type GuideSnapshot } from '../lib/guide'
import { gd } from '../lib/guide-locale'
import type { LocalSourceView } from './LocalSourceViewer'
import { ingestFile, ingestText } from '../lib/ingestion'
import type { Lang, LocaleCatalog } from '../lib/locale'
import { AppHeader } from './BrandKit'
import { UploadScene, stageOf } from './HouseScene'
import { clientErrorMessage, formatObservedTime, ingestMessage, problemMessage, rt, visualMessage } from '../lib/review-locale'
import { canonicalText } from '../lib/review-client'
import { pd } from '../lib/private-dossier-locale'
import {
  addIngestedSource,
  dismissDraftIssue,
  removeDraftSource,
  updateDraftSource,
  visualStatusOf,
  type PartyType,
  type ReviewClientError,
  type ReviewDraft,
  type ReviewProblem,
} from '../lib/review-types'
import type { PrivateListNote, PrivateOpenFailure, ReviewPending } from '../hooks/useReviewJob'
import type { PrivateListView } from '../lib/private-handle-list'
import type { IngestionResult } from '../types'

/** The local list of saved private dossiers (private page only). Ids and hashes; never text. */
export interface PrivateHistoryProps {
  view: PrivateListView
  note: PrivateListNote | null
  /** The last failed reopen, shown under that entry only. */
  failure: { jobId: string; reason: PrivateOpenFailure } | null
  onOpen: (jobId: string) => void
}

const HISTORY_FAILURE_KEY = {
  local: 'pd.history.err.local',
  missing: 'pd.history.err.missing',
  denied: 'pd.history.err.denied',
  mismatch: 'pd.history.err.mismatch',
  network: 'pd.history.err.network',
  other: 'pd.history.err.other',
  busy: 'pd.history.err.other',
} as const

/**
 * Resolves after the browser has had a chance to paint the current state. Uses requestAnimationFrame
 * followed by a macrotask (so the frame is committed before heavy work). No staged delay: when the tab
 * is hidden or rAF is missing (tests, background tabs, where rAF never fires) it only yields a macrotask.
 * A safety timer guards a stalled rAF, e.g. a tab hidden after the call.
 */
function nextPaint(): Promise<void> {
  return new Promise<void>((resolve) => {
    let done = false
    const finish = (): void => {
      if (done) return
      done = true
      clearTimeout(guard)
      resolve()
    }
    const macrotask = (): void => {
      setTimeout(finish, 0)
    }
    const guard = setTimeout(finish, 250)
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden'
    if (hidden || typeof requestAnimationFrame !== 'function') macrotask()
    else requestAnimationFrame(macrotask)
  })
}

interface Props {
  draft: ReviewDraft
  setDraft: (update: (d: ReviewDraft) => ReviewDraft) => void
  problems: ReviewProblem[]
  error: ReviewClientError | null
  pending: ReviewPending | null
  configured: boolean
  hasHandle: boolean
  handleProblem: 'corrupt' | 'unavailable' | null
  /** Optional: revision linkage (S9c). Shown only when a retained review exists. */
  linkPrevious?: boolean
  onSetLinkPrevious?: (value: boolean) => void
  /** The ordinary action is called with no argument. "Bring a guide" passes the snapshot it confirmed. May return the pending send. */
  onPrepare: (guide?: GuideSnapshot) => void | Promise<unknown>
  onReconnect: () => void
  onDiscardHandle: () => void
  onBack: () => void
  /** 'local' when the visitor came from the "local read" door: shows a short next-steps note. Display only. */
  intent?: 'review' | 'local'
  /** The page configuration turned remote review off (local judge page). Display only. */
  remoteOff?: boolean
  /** The last create got no usable answer: it is not known whether the documents reached the server. */
  createUncertain?: boolean
  /** Paid-review availability on a gateway page; absent/'available' = no restriction (ordinary app). */
  availability?: 'checking' | 'available' | 'unavailable' | 'unknown'
  onRetryAvailability?: () => void
  /** Private dossier page: replaces the AI review section with the explicit "Save private dossier" action. */
  privateMode?: boolean
  onSavePrivate?: () => void
  /**
   * Connected same-origin page only: offer "Save private dossier" beside the assisted review. The two are
   * separate actions with separate disclosures. Never set on an 'off' page or without a save handler.
   */
  privateSave?: boolean
  /** Private page only: the local list of saved dossiers with its reopen buttons. */
  privateHistory?: PrivateHistoryProps
  /**
   * The retained handle is a known private save (own per-job entry). Wording only: the reopen button names the
   * saved private dossier, and revision linkage to it is not offered. Never changes what is sent.
   */
  handlePrivate?: boolean
  lang: Lang
  catalog: LocaleCatalog
  mainRef?: Ref<HTMLElement>
}

export function DossierInput({
  draft,
  setDraft,
  problems,
  error,
  pending,
  configured,
  hasHandle,
  handleProblem,
  linkPrevious,
  onSetLinkPrevious,
  onPrepare,
  onReconnect,
  onDiscardHandle,
  onBack,
  intent,
  remoteOff,
  createUncertain,
  availability,
  onRetryAvailability,
  privateMode,
  onSavePrivate,
  privateSave,
  privateHistory,
  handlePrivate,
  lang,
  mainRef,
}: Props) {
  const sideBySide = privateSave === true && !privateMode && onSavePrivate !== undefined
  // Which explicit action the visitor used last: its refusals are shown under that action only.
  const [lastAction, setLastAction] = useState<'private' | 'assisted' | null>(null)
  const [importing, setImporting] = useState(false)
  // SM5a: which PDF sources were edited after import (their original pages no longer describe the text).
  const [editedIds, setEditedIds] = useState<Record<string, boolean>>({})
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const next: Record<string, boolean> = {}
      for (const s of draft.sources) {
        if (s.origin.kind === 'file' && s.origin.visual !== undefined) {
          next[s.id] = (await sha256Hex(canonicalText(s.text))) !== s.origin.importedHash
        }
      }
      if (!cancelled) setEditedIds(next)
    })()
    return () => {
      cancelled = true
    }
  }, [draft.sources])
  const fileRef = useRef<HTMLInputElement>(null)
  const busy = pending !== null
  const notAvailable = configured && (availability === 'unavailable' || availability === 'unknown')
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const active = draft.sources.find((s) => s.id === draft.activeId) ?? null
  const includedCount = draft.sources.filter((s) => s.included).length
  const globalProblems = problems.filter((p) => p.sourceId === undefined)
  const errorText = error ? clientErrorMessage(lang, error) : ''
  const unavailableText = remoteOff ? rt(lang, 'remote.off') : rt(lang, 'problem.not-configured')

  // Bring a guide: the invitation is local state only. Opening or cancelling sends nothing; only its final
  // button calls the existing create/run action (onPrepare), once (guideSendRef), with the sources selected now.
  // It opens from a local passage (anchored) or from the module button (no local finding is invented).
  const [guideFor, setGuideFor] = useState<{ passage: LocalReadPassage | null } | null>(null)
  const [guideSending, setGuideSending] = useState(false)
  const guideSendRef = useRef(false)
  const guideReturnKey = useRef<string | null>(null)
  const guideMode: GuideOffer['mode'] = privateMode ? 'private' : remoteOff ? 'off' : !configured ? 'not-configured' : 'offer'
  const closeGuide = (): void => {
    const key = guideReturnKey.current
    guideReturnKey.current = null
    setGuideFor(null)
    if (key !== null) {
      setTimeout(() => {
        const back =
          key === '__module'
            ? document.querySelector<HTMLElement>('[data-ht-guide-module]')
            : Array.from(document.querySelectorAll<HTMLElement>('[data-ht-guide-open]')).find((n) => n.getAttribute('data-ht-guide-open') === key)
        back?.focus()
      }, 0)
    }
  }
  const guideOffer: GuideOffer =
    guideMode === 'offer'
      ? {
          mode: 'offer',
          openKey: guideFor === null || guideFor.passage === null ? null : guideFor.passage.key,
          onOpen: (p) => {
            if (guideSendRef.current) return
            guideReturnKey.current = p.key
            setGuideFor({ passage: p })
          },
        }
      : { mode: guideMode }

  // Local first read (browser only: no network, no provider, no writes). The result is bound to the
  // exact included draft it was computed from; any edit, include toggle, add or remove changes the
  // signature and the result stops being shown (never a stale read).
  const [localRead, setLocalRead] = useState<{ sig: string; run: number; read: LocalRead; views: LocalSourceView[] } | null>(null)
  const [localBusy, setLocalBusy] = useState(false)
  const [localError, setLocalError] = useState(false)
  const localRun = useRef(0)
  const includedSig = useMemo(
    () =>
      JSON.stringify(
        draft.sources.filter((s) => s.included).map((s) => [s.id, s.title, s.version, canonicalText(s.text)]),
      ),
    [draft.sources],
  )
  const localCurrent = localRead !== null && localRead.sig === includedSig ? localRead : null
  // A changed draft makes the local read stale: an invitation opened from a passage would describe sources
  // that are no longer the read. The unanchored invitation does not depend on a read and stays open.
  useEffect(() => {
    if (localCurrent === null && guideFor !== null && guideFor.passage !== null && !guideSendRef.current) setGuideFor(null)
  }, [localCurrent, guideFor])
  const sceneStage = stageOf({ includedCount, running: localBusy, hasRead: localRead !== null, current: localCurrent !== null })

  // After an explicit successful read (run only changes then), move focus to the new results heading and
  // bring it into view. Typing in the intended-use field remounts the panel but does not change `run`.
  const focusedRun = useRef(0)
  useEffect(() => {
    if (localCurrent === null || localCurrent.run === focusedRun.current) return
    focusedRun.current = localCurrent.run
    const heading = document.getElementById('local-read-results-heading')
    if (heading === null) return
    // Focus stays on the heading; the photographic arrival block that contains it is what scrolls into view.
    heading.focus({ preventScroll: true })
    const arrival = heading.closest('[data-ht-arrival]') ?? heading
    arrival.scrollIntoView?.({ block: 'start' })
  }, [localCurrent?.run])

  /** The confirmed send. Same create+run as the former direct button; the question rides in the allowed explanation only for this call. */
  async function sendGuide(question: string): Promise<void> {
    if (guideSendRef.current || guideFor === null || busy || importing) return
    const chosen = draft.sources.filter((s) => s.included)
    if (chosen.length === 0) return
    guideSendRef.current = true
    setGuideSending(true)
    setLastAction('assisted')
    const p = guideFor.passage
    const snapshot: GuideSnapshot = {
      jobId: null,
      anchor:
        p === null
          ? null
          : { key: p.key, docId: p.docId, docTitle: p.docTitle, number: p.number, total: p.total, start: p.start, end: p.end, text: p.text },
      sent: chosen.map((s) => ({ id: s.id, title: s.title.trim() })),
      notSent: draft.sources.filter((s) => !s.included).map((s) => ({ id: s.id, title: s.title.trim() })),
      question,
      // Only a read of exactly these sources counts as a baseline; otherwise it is honestly unavailable.
      read: localCurrent === null ? null : localCurrent.read,
      views:
        localCurrent === null
          ? chosen.map((s) => ({ id: s.id, title: s.title.trim() || s.id, text: canonicalText(s.text) }))
          : localCurrent.views.map((v) => ({ id: v.id, title: v.title, text: v.text })),
    }
    const prior = draft.context.explanation
    const composed = composeExplanation(prior, question)
    if (question !== '') setDraft((d) => ({ ...d, context: { ...d.context, explanation: composed } }))
    try {
      // The request is built synchronously from the draft inside this call; the draft is restored right after.
      const sending = onPrepare(snapshot)
      if (question !== '') setDraft((d) => (d.context.explanation === composed ? { ...d, context: { ...d.context, explanation: prior } } : d))
      await sending
    } finally {
      guideSendRef.current = false
      setGuideSending(false)
    }
  }

  async function runLocalRead(): Promise<void> {
    const snapshot = draft.sources.filter((s) => s.included)
    if (snapshot.length === 0) return
    const sig = includedSig
    const run = ++localRun.current
    setLocalError(false)
    setLocalBusy(true)
    try {
      // Let the busy state paint before the synchronous parse starts.
      await nextPaint()
      if (run !== localRun.current) return
      const sources: LocalReadSource[] = []
      const views: LocalSourceView[] = []
      for (const s of snapshot) {
        const text = canonicalText(s.text)
        const version = s.version.trim()
        let fingerprint = ''
        if (version === '') {
          try {
            fingerprint = await sha256Hex(text)
          } catch {
            fingerprint = ''
          }
        }
        const title = s.title.trim() || s.id
        sources.push({ id: s.id, title, version, fingerprint, text })
        views.push({
          id: s.id,
          title,
          text,
          extractedPdf: s.origin.kind === 'file' && (s.origin.extraction !== undefined || /\.pdf$/i.test(s.origin.fileName)),
        })
      }
      const read = buildLocalRead(sources)
      if (run === localRun.current) {
        setLocalRead({ sig, run, read, views })
        // One quiet key turn per successful explicit run; fire-and-forget, never awaited, never on failure.
        try {
          ;(window as unknown as { __htPlayCue?: (n: string, v?: number) => void }).__htPlayCue?.('hinge', 0.18)
        } catch {
          /* sound is optional */
        }
      }
    } catch {
      // Local processing failed: show nothing from this or any earlier read, and offer a retry.
      if (run === localRun.current) {
        setLocalRead(null)
        setLocalError(true)
      }
    } finally {
      if (run === localRun.current) setLocalBusy(false)
    }
  }

  async function addPasted(): Promise<void> {
    const text = draft.composerText
    const title = draft.composerTitle
    const result = await ingestText(text, title, 'paste')
    setDraft((d) => {
      const next = addIngestedSource(d, result, '', title)
      return result.ok ? { ...next, composerTitle: '', composerText: '' } : next
    })
  }

  async function addFiles(files: File[]): Promise<void> {
    setImporting(true)
    try {
      for (const file of files) {
        let result: IngestionResult
        try {
          result = await ingestFile(file)
        } catch {
          result = { ok: false, errorCode: 'ENCODING_ERROR', message: '' }
        }
        setDraft((d) => addIngestedSource(d, result, file.name, ''))
      }
    } finally {
      setImporting(false)
    }
  }

  function onFilesChosen(e: Event): void {
    const input = e.currentTarget as HTMLInputElement
    const files = input.files ? Array.from(input.files) : []
    input.value = ''
    if (files.length > 0) void addFiles(files)
  }

  /** Move keyboard focus (and view) to a section heading on this screen. Local only. */
  function jumpTo(target: string | HTMLElement | null): void {
    const el = typeof target === 'string' ? document.getElementById(target) : target
    if (!el) return
    if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start' })
    el.focus()
  }

  /** "Go to the local read": current results heading, else the scene's Run action, else its first enabled action. */
  function goToLocalRead(): void {
    if (localCurrent !== null && document.getElementById('local-read-results-heading') !== null) {
      jumpTo('local-read-results-heading')
      return
    }
    const action = (name: string): HTMLButtonElement | null =>
      document.querySelector<HTMLButtonElement>(`.house-scene [data-ht-scene-action="${name}"]`)
    const target = [action('run'), action('file'), action('paste')].find((b) => b !== null && !b.disabled) ?? null
    jumpTo(target ?? 'review-local-title')
  }

  function setPartyType(v: string): void {
    const value: PartyType = v === 'personal' || v === 'organization' || v === 'other' ? v : ''
    setDraft((d) => ({ ...d, context: { ...d.context, partyType: value } }))
  }

  return (
    <main class="review-screen" aria-label={rt(lang, 'input.aria')} ref={mainRef} tabIndex={-1}>
      <AppHeader onHome={onBack} />

      <header class="review-header">
        <button type="button" class="btn btn--ghost" onClick={onBack}>
          {rt(lang, 'input.back')}
        </button>
        <h1 class="review-title">{rt(lang, 'input.heading')}</h1>
        <p class="review-lead">{rt(lang, 'input.local')}</p>
      </header>

      {/* The house scene: its still and status come from the real draft and read state only. It holds the
          file, paste and run actions (the same handlers as below; nothing new is sent or stored). */}
      <UploadScene
        stage={sceneStage}
        sourceCount={draft.sources.length}
        includedCount={includedCount}
        characters={draft.sources.filter((s) => s.included).reduce((n, s) => n + s.text.length, 0)}
        importing={importing}
        issueCount={draft.issues.length}
        paragraphs={localCurrent?.read.passageCount}
        staleText={lr(lang, 'lr.stale')}
        openFileLabel={rt(lang, 'files.open')}
        pasteLabel={rt(lang, 'composer.heading')}
        runLabel={localBusy ? lr(lang, 'lr.running') : localRead !== null ? lr(lang, 'lr.rerun') : lr(lang, 'lr.run')}
        runDisabled={includedCount === 0 || importing || localBusy}
        onOpenFile={() => fileRef.current?.click()}
        onPaste={() => jumpTo('review-composer-title')}
        onRun={() => void runLocalRead()}
      />

      {localError && (
        <p class="note" role="alert" data-ht-local-error="">
          {lr(lang, 'lr.error')}{' '}
          <button type="button" class="btn btn--secondary btn--sm" disabled={localBusy} onClick={() => void runLocalRead()}>
            {lr(lang, 'lr.retry')}
          </button>
        </p>
      )}

      {/* Two ways to read, told apart before anything else: local (sends nothing) vs model (sends). */}
      <section class="review-card paper-card on-paper review-modes" aria-labelledby="review-modes-title">
        <h2 id="review-modes-title" class="review-h2">{rt(lang, 'mode.heading')}</h2>
        {intent === 'local' && <p class="note" role="note">{rt(lang, 'mode.intent.local')}</p>}
        <div class="review-modes__grid">
          <div class="review-modes__item">
            <h3 class="review-h3">{rt(lang, 'mode.local.title')}</h3>
            <p class="note">{rt(lang, 'mode.local.body')}</p>
            <button type="button" class="btn btn--secondary btn--sm" onClick={goToLocalRead}>
              {rt(lang, 'mode.local.jump')}
            </button>
          </div>
          <div class="review-modes__item">
            {privateMode ? (
              <Fragment>
                <h3 class="review-h3">{pd(lang, 'pd.mode.title')}</h3>
                <p class="note">{pd(lang, 'pd.mode.body')}</p>
                <button type="button" class="btn btn--secondary btn--sm" onClick={() => jumpTo('review-private-title')}>
                  {pd(lang, 'pd.mode.jump')}
                </button>
              </Fragment>
            ) : (
              <Fragment>
                <h3 class="review-h3">{rt(lang, 'mode.model.title')}</h3>
                <p class="note">{configured ? rt(lang, 'mode.model.body') : unavailableText}</p>
                <button type="button" class="btn btn--secondary btn--sm" onClick={() => jumpTo('review-remote-title')}>
                  {rt(lang, 'mode.model.jump')}
                </button>
              </Fragment>
            )}
          </div>
          {sideBySide && (
            <div class="review-modes__item">
              <h3 class="review-h3">{pd(lang, 'pd.mode.title')}</h3>
              <p class="note">{pd(lang, 'pd.mode.body')}</p>
              <button type="button" class="btn btn--secondary btn--sm" onClick={() => jumpTo('review-private-title')}>
                {pd(lang, 'pd.mode.jump')}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* What is sent, and when. */}
      <section class="review-card paper-card on-paper" aria-labelledby="review-disclosure-title">
        <h2 id="review-disclosure-title" class="review-h2">{privateMode ? pd(lang, 'pd.disclosure.title') : rt(lang, 'disclosure.title')}</h2>
        {privateMode ? (
          <Fragment>
            <p role="note">{pd(lang, 'pd.disclosure.local')}</p>
            <p role="note">{pd(lang, 'pd.disclosure.save')}</p>
            <p role="note">{pd(lang, 'pd.disclosure.noAi')}</p>
          </Fragment>
        ) : (
          <Fragment>
            <p role="note">{rt(lang, 'disclosure.prepare')}</p>
            <p role="note">{rt(lang, 'disclosure.run')}</p>
            <p role="note">{rt(lang, 'disclosure.visual')}</p>
            {sideBySide && <p role="note">{pd(lang, 'pd.disclosure.save')}</p>}
            {sideBySide && <p role="note">{pd(lang, 'pd.side.disclosure')}</p>}
          </Fragment>
        )}
        <p role="note">{rt(lang, 'disclosure.notLegal')}</p>
        <p role="note">{lr(lang, 'lr.disclosure')}</p>
      </section>

      {handleProblem === 'corrupt' && (
        <div class="alert alert--error" role="alert">
          <p>{rt(lang, 'handle.corrupt')}</p>
          <button type="button" class="btn btn--secondary btn--sm" onClick={onDiscardHandle}>
            {rt(lang, 'handle.discard')}
          </button>
          <p class="note">{rt(lang, 'handle.discardNote')}</p>
        </div>
      )}
      {handleProblem === 'unavailable' && <p class="note" role="note">{rt(lang, 'handle.unavailable')}</p>}
      {hasHandle && (
        <section class="review-card paper-card on-paper" aria-label={privateMode || handlePrivate ? pd(lang, 'pd.reconnect') : rt(lang, 'entry.reconnect')}>
          <p>{privateMode || handlePrivate ? pd(lang, 'pd.handle.found') : rt(lang, 'handle.found')}</p>
          <div class="review-actions">
            <button type="button" class="btn btn--secondary" data-ht-action={privateMode || handlePrivate ? 'private-reopen' : undefined} disabled={busy} onClick={onReconnect}>
              {privateMode || handlePrivate ? pd(lang, 'pd.reconnect') : rt(lang, 'entry.reconnect')}
            </button>
            <button type="button" class="btn btn--ghost" disabled={busy} onClick={onDiscardHandle}>
              {rt(lang, 'handle.discard')}
            </button>
          </div>
          <p class="note">{rt(lang, 'handle.discardNote')}</p>
        </section>
      )}

      {privateHistory !== undefined && (privateHistory.view.entries.length > 0 || privateHistory.view.damaged > 0 || privateHistory.view.problem !== null || privateHistory.note !== null) && (
        <section class="review-card paper-card on-paper" aria-labelledby="private-history-title" data-ht-region="private-history">
          <h2 id="private-history-title" class="review-h2">{pd(lang, 'pd.history.heading')}</h2>
          <p class="note" role="note">{pd(lang, 'pd.history.note')}</p>
          {privateHistory.view.problem !== null && (
            <p class="note" role="note">{pd(lang, privateHistory.view.problem === 'unavailable' ? 'pd.history.problem.unavailable' : 'pd.history.problem.corrupt')}</p>
          )}
          {privateHistory.view.damaged > 0 && <p class="note" role="note">{pd(lang, 'pd.history.damaged', { n: privateHistory.view.damaged })}</p>}
          {privateHistory.note !== null && <p class="note" role="note">{pd(lang, privateHistory.note === 'not-saved' ? 'pd.history.notSaved' : 'pd.history.trimmed')}</p>}
          {privateHistory.view.entries.length > 0 && (
            <ul class="review-source-list">
              {privateHistory.view.entries.map((e) => {
                const label = pd(lang, 'pd.history.item', { n: e.ordinal, time: formatObservedTime(lang, e.handle.savedAt) })
                const failed = privateHistory.failure !== null && privateHistory.failure.jobId === e.handle.jobId ? privateHistory.failure.reason : null
                return (
                  <li key={e.handle.jobId} class="review-source" data-ht-saved-ordinal={e.ordinal}>
                    <p>
                      {label}
                      <span class="note"> · {pd(lang, 'pd.history.sources', { n: e.handle.documents.length })}</span>
                    </p>
                    {failed !== null && <p class="alert alert--error" role="alert">{pd(lang, HISTORY_FAILURE_KEY[failed])}</p>}
                    <div class="review-actions">
                      <button type="button" class="btn btn--secondary btn--sm" data-ht-action="private-open-saved" disabled={busy} onClick={() => privateHistory.onOpen(e.handle.jobId)}>
                        {pd(lang, 'pd.history.open')}
                        <span class="vh"> — {label}</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      )}

      {/* Sources */}
      <section class="review-card paper-card on-paper" aria-labelledby="review-sources-title">
        <h2 id="review-sources-title" class="review-h2">{rt(lang, 'sources.heading')}</h2>

        {draft.issues.length > 0 && (
          <div class="alert alert--error" role="group" aria-label={rt(lang, 'issue.heading')}>
            <p><strong>{rt(lang, 'issue.heading')}</strong></p>
            <ul class="review-list">
              {draft.issues.map((i) => (
                <li key={i.key}>
                  <span class="review-literal">{i.name === '' ? rt(lang, 'issue.pasted') : i.name}</span>: {ingestMessage(lang, i.code)}{' '}
                  <button type="button" class="btn btn--ghost btn--sm" onClick={() => setDraft((d) => dismissDraftIssue(d, i.key))}>
                    {rt(lang, 'issue.dismiss')}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        {draft.sources.length === 0 ? (
          <p class="note">{rt(lang, 'sources.none')}</p>
        ) : (
          <ul class="review-source-list">
            {draft.sources.map((s) => {
              const own = problems.filter((p) => p.sourceId === s.id)
              const isActive = s.id === draft.activeId
              return (
                <li key={s.id} class={`review-source${isActive ? ' review-source--active' : ''}${s.included ? '' : ' review-source--off'}`}>
                  <label class="review-source__include">
                    <input
                      type="checkbox"
                      checked={s.included}
                      onChange={(e) => setDraft((d) => updateDraftSource(d, s.id, { included: (e.currentTarget as HTMLInputElement).checked }))}
                    />
                    <span class="review-literal">{s.title || s.id}</span>
                    <span class="vh"> — {rt(lang, 'source.include')}</span>
                  </label>
                  <p class="note">
                    {rt(lang, 'source.id')}: <code>{s.id}</code> · {s.origin.kind === 'paste' ? rt(lang, 'source.origin.paste') : s.origin.extraction ? rt(lang, 'source.origin.pdf') : rt(lang, 'source.origin.file')}
                    {s.origin.kind === 'file' ? ` · ${s.origin.fileName}` : ''}
                    {' · '}{rt(lang, 'source.chars', { n: s.text.length.toLocaleString(numberLocale) })}
                    {s.included ? '' : ` · ${rt(lang, 'source.excluded')}`}
                  </p>
                  {s.origin.kind === 'file' && s.origin.visual !== undefined && (
                    <p class="note" role="note">{visualMessage(lang, visualStatusOf(s.origin, editedIds[s.id] === true))}</p>
                  )}
                  {own.length > 0 && (
                    <ul class="review-list review-problems" role="alert">
                      {own.map((p, i) => <li key={`${p.code}-${i}`}>{problemMessage(lang, p)}</li>)}
                    </ul>
                  )}
                  <div class="review-actions">
                    <button type="button" class="btn btn--secondary btn--sm" aria-pressed={isActive} onClick={() => setDraft((d) => ({ ...d, activeId: s.id }))}>
                      {isActive ? rt(lang, 'source.editing') : rt(lang, 'source.edit')}
                    </button>
                    <button type="button" class="btn btn--ghost btn--sm" onClick={() => setDraft((d) => removeDraftSource(d, s.id))}>
                      {rt(lang, 'source.remove')}
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}

        {active && (
          <div class="review-editor">
            <div class="form-group">
              <label for="review-source-title" class="form-label">{rt(lang, 'source.title')}</label>
              <input
                id="review-source-title"
                type="text"
                class="form-input"
                value={active.title}
                maxLength={300}
                autoComplete="off"
                onInput={(e) => setDraft((d) => updateDraftSource(d, active.id, { title: (e.currentTarget as HTMLInputElement).value }))}
              />
            </div>
            <div class="form-group">
              <label for="review-source-version" class="form-label">{rt(lang, 'source.version')}</label>
              <input
                id="review-source-version"
                type="text"
                class="form-input"
                value={active.version}
                maxLength={128}
                autoComplete="off"
                aria-describedby="review-source-version-hint"
                onInput={(e) => setDraft((d) => updateDraftSource(d, active.id, { version: (e.currentTarget as HTMLInputElement).value }))}
              />
              <p id="review-source-version-hint" class="form-hint">{rt(lang, 'source.versionHint')}</p>
            </div>
            <div class="form-group">
              <label for="review-source-text" class="form-label">{rt(lang, 'source.text')}</label>
              <textarea
                id="review-source-text"
                class="form-textarea"
                rows={10}
                value={active.text}
                onInput={(e) => setDraft((d) => updateDraftSource(d, active.id, { text: (e.currentTarget as HTMLTextAreaElement).value }))}
              />
            </div>
          </div>
        )}

        <h3 class="review-h3">{rt(lang, 'composer.heading')}</h3>
        <div class="form-group">
          <label for="review-composer-title" class="form-label">{rt(lang, 'composer.title')}</label>
          <input
            id="review-composer-title"
            type="text"
            class="form-input"
            value={draft.composerTitle}
            maxLength={300}
            autoComplete="off"
            onInput={(e) => setDraft((d) => ({ ...d, composerTitle: (e.currentTarget as HTMLInputElement).value }))}
          />
        </div>
        <div class="form-group">
          <label for="review-composer-text" class="form-label">{rt(lang, 'composer.text')}</label>
          <textarea
            id="review-composer-text"
            class="form-textarea"
            rows={6}
            value={draft.composerText}
            onInput={(e) => setDraft((d) => ({ ...d, composerText: (e.currentTarget as HTMLTextAreaElement).value }))}
          />
        </div>
        <button type="button" class="btn btn--secondary" disabled={importing || draft.composerText.trim() === ''} onClick={() => void addPasted()}>
          {rt(lang, 'composer.add')}
        </button>

        <h3 class="review-h3">{rt(lang, 'files.heading')}</h3>
        <button type="button" class="btn btn--secondary" disabled={importing} aria-busy={importing} onClick={() => fileRef.current?.click()}>
          {importing ? rt(lang, 'files.importing') : rt(lang, 'files.pick')}
        </button>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept=".txt,text/plain,.pdf,application/pdf"
          style="display:none"
          aria-hidden="true"
          tabIndex={-1}
          onChange={onFilesChosen}
        />
        <p class="form-hint">{rt(lang, 'files.hint')}</p>
      </section>

      {/* Optional context, separate from the sources */}
      <section class="review-card paper-card on-paper" aria-labelledby="review-context-title">
        <h2 id="review-context-title" class="review-h2">{rt(lang, 'ctx.heading')}</h2>
        <p class="note">{rt(lang, 'ctx.intro')}</p>
        <div class="form-group">
          <label for="review-ctx-party" class="form-label">{rt(lang, 'ctx.partyType')}</label>
          <select id="review-ctx-party" class="form-input" value={draft.context.partyType} onChange={(e) => setPartyType((e.currentTarget as HTMLSelectElement).value)}>
            <option value="">{rt(lang, 'ctx.partyType.unset')}</option>
            <option value="personal">{rt(lang, 'ctx.partyType.personal')}</option>
            <option value="organization">{rt(lang, 'ctx.partyType.organization')}</option>
            <option value="other">{rt(lang, 'ctx.partyType.other')}</option>
          </select>
        </div>
        <div class="form-group">
          <label for="review-ctx-country" class="form-label">{rt(lang, 'ctx.country')}</label>
          <input
            id="review-ctx-country"
            type="text"
            class="form-input"
            value={draft.context.country}
            maxLength={100}
            autoComplete="off"
            onInput={(e) => setDraft((d) => ({ ...d, context: { ...d.context, country: (e.currentTarget as HTMLInputElement).value } }))}
          />
        </div>
        <div class="form-group">
          <label for="review-ctx-usage" class="form-label">{rt(lang, 'ctx.usage')}</label>
          <input
            id="review-ctx-usage"
            type="text"
            class="form-input"
            value={draft.context.usage}
            maxLength={300}
            autoComplete="off"
            onInput={(e) => setDraft((d) => ({ ...d, context: { ...d.context, usage: (e.currentTarget as HTMLInputElement).value } }))}
          />
        </div>
        <div class="form-group">
          <label for="review-ctx-explanation" class="form-label">{rt(lang, 'ctx.explanation')}</label>
          <textarea
            id="review-ctx-explanation"
            class="form-textarea"
            rows={4}
            maxLength={2000}
            value={draft.context.explanation}
            onInput={(e) => setDraft((d) => ({ ...d, context: { ...d.context, explanation: (e.currentTarget as HTMLTextAreaElement).value } }))}
          />
        </div>
        <p class="form-hint">{privateMode ? pd(lang, 'pd.ctx.note') : rt(lang, 'ctx.note')}</p>
      </section>

      {/* Local read: placed before the remote action so it is not lost. Works without the remote
          review and sends nothing. */}
      <section class="review-card paper-card on-paper" aria-labelledby="review-local-title">
        <h2 id="review-local-title" class="review-h2" tabIndex={-1}>{lr(lang, 'lr.heading')}</h2>
        <p class="note" role="note">{lr(lang, 'lr.scope')}</p>
        <p class="note">{lr(lang, 'lr.intro')}</p>
        <p class="note">{privateMode ? pd(lang, 'pd.usage') : rt(lang, 'lr2.usage')}</p>
        {includedCount === 0 && <p id="review-local-none" class="note">{lr(lang, 'lr.none')}</p>}
        {draft.composerText.trim() !== '' && <p class="note" role="note">{rt(lang, 'lr2.pending')}</p>}
        {localRead !== null && localCurrent === null && <p class="note" role="note">{lr(lang, 'lr.stale')}</p>}
        {localCurrent !== null && (
          <GuideOfferContext.Provider value={guideOffer}>
            <LocalReadPanel
              key={`${localCurrent.run}:${detectPurposes(draft.context.usage).join('+')}`}
              read={localCurrent.read}
              sources={localCurrent.views}
              lang={lang}
              intent={draft.context.usage}
            />
          </GuideOfferContext.Provider>
        )}
      </section>

      {/* Bring a guide: a second invitation. Opening and cancelling send nothing; only its last button does. */}
      {guideMode === 'offer' && guideFor !== null && (
        <GuideInvitation
          key={guideFor.passage === null ? '__module' : guideFor.passage.key}
          anchor={guideFor.passage}
          hasBaseline={localCurrent !== null}
          sent={draft.sources.filter((s) => s.included).map((s) => ({ id: s.id, title: s.title.trim() }))}
          notSent={draft.sources.filter((s) => !s.included).map((s) => ({ id: s.id, title: s.title.trim() }))}
          context={draft.context}
          blocked={importing ? gd('gd.blocked.import') : notAvailable ? gd('gd.unavailable') : null}
          sending={guideSending || busy}
          errors={
            <>
              {globalProblems.length > 0 && (
                <div class="alert alert--error" role="alert">
                  <p><strong>{rt(lang, 'problem.heading')}</strong></p>
                  <ul class="review-list">
                    {globalProblems.map((p, i) => <li key={`${p.code}-${i}`}>{problemMessage(lang, p)}</li>)}
                  </ul>
                </div>
              )}
              {errorText !== '' && (
                <div class="alert alert--error" role="alert">
                  <span class="alert__icon" aria-hidden="true">⚠</span> {createUncertain ? rt(lang, 'create.uncertain') : errorText}
                </div>
              )}
            </>
          }
          onSend={(q) => { void sendGuide(q) }}
          onCancel={closeGuide}
          lang={lang}
        />
      )}

      {/* Private dossier page: the only server action. Stores a copy; starts no review. */}
      {(privateMode || sideBySide) && (
        <section class="review-card paper-card on-paper" aria-labelledby="review-private-title" data-ht-region="private-save">
          <h2 id="review-private-title" class="review-h2" tabIndex={-1}>{pd(lang, 'pd.save.heading')}</h2>
          <p class="note" role="note">{pd(lang, 'pd.save.body1')}</p>
          <p class="note" role="note">{pd(lang, 'pd.save.body2')}</p>
          <p class="note" role="note">{pd(lang, 'pd.save.body3')}</p>
          {sideBySide && <p class="note" role="note">{pd(lang, 'pd.side.saveNote')}</p>}
          {(privateMode || lastAction === 'private') && globalProblems.length > 0 && (
            <div class="alert alert--error" role="alert">
              <p><strong>{rt(lang, 'problem.heading')}</strong></p>
              <ul class="review-list">
                {globalProblems.map((p, i) => <li key={`${p.code}-${i}`}>{problemMessage(lang, p)}</li>)}
              </ul>
            </div>
          )}
          {(privateMode || lastAction === 'private') && errorText !== '' && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span> {createUncertain ? rt(lang, 'create.uncertain') : errorText}
            </div>
          )}
          {includedCount === 0 ? (
            <p id="review-private-none" class="note">{pd(lang, 'pd.save.none')}</p>
          ) : (
            <p class="note">{pd(lang, 'pd.save.included', { n: includedCount })}</p>
          )}
          <button
            type="button"
            class="btn btn--primary"
            data-ht-action="save-private-dossier"
            disabled={includedCount === 0 || busy || importing || !configured || !onSavePrivate}
            aria-busy={pending === 'create'}
            aria-describedby={includedCount === 0 ? 'review-private-none' : undefined}
            onClick={() => { setLastAction('private'); onSavePrivate?.() }}
          >
            {pending === 'create' ? pd(lang, 'pd.save.busy') : pd(lang, 'pd.save.button')}
          </button>
        </section>
      )}

      {/* Explicit action */}
      {!privateMode && (
      <section class="review-card paper-card on-paper" aria-label={rt(lang, 'action.prepare')}>
        <h2 id="review-remote-title" class="review-h2" tabIndex={-1}>{rt(lang, 'remote.heading')}</h2>
        {configured ? (
          <p id="review-remote-lead" class="note" role="note">{rt(lang, 'remote.lead')}</p>
        ) : (
          <p id="review-remote-lead" class="note" role="note">{unavailableText}</p>
        )}
        {sideBySide && <p class="note" role="note">{pd(lang, 'pd.side.assistedNote')}</p>}
        {availability === 'checking' && <p class="note" role="status">{rt(lang, 'avail.checking')}</p>}
        {notAvailable && (
          <div class="alert alert--error" role="alert">
            <p>{rt(lang, availability === 'unavailable' ? 'avail.unavailable' : 'avail.unknown')}</p>
            <button type="button" class="btn btn--secondary btn--sm" disabled={busy || !onRetryAvailability} onClick={onRetryAvailability}>
              {rt(lang, 'avail.retry')}
            </button>
          </div>
        )}
        {!(sideBySide && lastAction === 'private') && guideFor === null && globalProblems.length > 0 && (
          <div class="alert alert--error" role="alert">
            <p><strong>{rt(lang, 'problem.heading')}</strong></p>
            <ul class="review-list">
              {globalProblems.map((p, i) => <li key={`${p.code}-${i}`}>{problemMessage(lang, p)}</li>)}
            </ul>
          </div>
        )}
        {!(sideBySide && lastAction === 'private') && guideFor === null && errorText !== '' && (
          <div class="alert alert--error" role="alert">
            <span class="alert__icon" aria-hidden="true">⚠</span> {createUncertain ? rt(lang, 'create.uncertain') : errorText}
          </div>
        )}
        <p class="note">{rt(lang, 'action.included', { n: includedCount })}</p>
        {hasHandle && !handlePrivate && onSetLinkPrevious && (
          <div class="form-group">
            <label class="review-source__include">
              <input
                type="checkbox"
                checked={linkPrevious === true}
                disabled={busy}
                onChange={(e) => onSetLinkPrevious((e.currentTarget as HTMLInputElement).checked)}
              />
              <span>{rt(lang, 'revision.link')}</span>
            </label>
            <p class="form-hint">{rt(lang, 'revision.linkNote')}</p>
          </div>
        )}
        <p class="note">{rt(lang, 'action.reviewNote')}</p>
        <button
          type="button"
          class="btn btn--primary"
          data-ht-action="assisted-open"
          data-ht-guide-module=""
          aria-haspopup="dialog"
          aria-expanded={guideFor !== null && guideFor.passage === null}
          disabled={!configured || notAvailable || busy || importing}
          aria-busy={pending === 'create' || pending === 'run'}
          aria-describedby="review-remote-lead"
          onClick={() => {
            if (guideSendRef.current) return
            guideReturnKey.current = '__module'
            setGuideFor({ passage: null })
          }}
        >
          {pending === 'create' || pending === 'run' ? rt(lang, 'action.reviewing') : rt(lang, 'action.review')}
        </button>
      </section>
      )}

    </main>
  )
}
