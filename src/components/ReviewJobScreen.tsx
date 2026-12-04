/**
 * ReviewJobScreen — K15 S9c: the review in the order a person reads it.
 *
 * First: the explicit job controls (state, start/resume/cancel only for an already retained job, refresh).
 * Then the results with their evidence (ReviewEvidence), the documents by TITLE and the human context.
 * Last, collapsed: technical details and provenance (job handle, stage records, task dependencies, policy
 * data, fingerprints). Those are implementation details, not the normal reading, and none of them is a
 * sign that the reading is correct.
 *
 * Nothing on this screen sends anything by rendering, by expanding a section or by switching language.
 * Run / Resume / Cancel are explicit buttons; Refresh and Reconnect only read. Claim, source and message
 * text is untrusted and rendered as text.
 */

import type { Ref } from 'preact'
import { Fragment } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Lang, LocaleCatalog } from '../lib/locale'
import { AppHeader, StateFrame } from './BrandKit'
import { ReviewEvidence, SourceNavContext, OriginalNavContext, stageName, type OriginalNav, type SourceNav } from './ReviewEvidence'
import { ReviewFullReader } from './ReviewFullReader'
import { ReviewStatusPanel, reviewPanelKind } from './ReviewStatusPanel'
import { GuideComparisonPanel } from './BringGuide'
import { snapshotBindsTo, type GuideSnapshot } from '../lib/guide'
import '../styles/review-atmosphere.css'
import { ReviewOriginalViewer } from './ReviewOriginalViewer'
import { ReviewSourceOriginal } from './ReviewSourceOriginal'
import { ReviewSemantic } from './ReviewSemantic'
import { ReviewComparison, ReviewOpenPoints } from './ReviewRevision'
import { ReviewPreviousReader } from './ReviewPreviousReader'
import { previousReviewTarget, type PreviousTarget } from '../lib/previous-review'
import type { ReviewClient } from '../lib/review-client'
import { sl } from '../lib/review-semantic-locale'
import { originalServiceConfigured } from '../lib/review-original'
import { useOriginalSources, type OriginalSources } from '../hooks/useOriginalSources'
import { originalViewReduce, type OriginalViewAction, type OriginalViewState } from '../lib/original-view'
import { mediaDocuments } from '../lib/review-original'
import { ol, reasonLabel } from '../lib/review-original-locale'
import { buildSemanticView } from '../lib/review-semantic'
import { buildRevisionView } from '../lib/review-revision'
import { ExposureRegistryContext, ExposureStatusContext, useExposureProgress } from '../hooks/useExposureProgress'
import { buildTourSteps, countUnlocatedCitations, readerTargetForStep } from '../lib/review-search'
import {
  buildReviewView,
  collectSourceMarks,
  contextFacts,
  readerReduce,
  shortVersion,
  type ReaderAction,
  type ReaderState,
} from '../lib/review-evidence'
import { clientErrorMessage, formatObservedTime, rt, startRefusalReason, REVIEW_KEYS, type ReviewKey } from '../lib/review-locale'
import type { MonitorStop, RetainedLiveCheck, ReviewPending, SnapshotSaveStatus } from '../hooks/useReviewJob'
import type { ReviewClientError, ReviewEnvelope, ReviewJobHandle } from '../lib/review-types'
import type { ReviewSnapshotRecord } from '../lib/review-storage'
import type { OriginalRetention } from '../lib/review-original-storage'

/** S9d: the offline view of a retained copy. When present the screen shows it read-only (no job controls). */
export interface RetainedViewProps {
  record: ReviewSnapshotRecord
  live: RetainedLiveCheck
  /** A review service is configured, so an explicit status check is possible. */
  canCheck: boolean
  onCheck: () => void
  onBack: () => void
}

interface Props {
  envelope: ReviewEnvelope | null
  handle: ReviewJobHandle | null
  error: ReviewClientError | null
  pending: ReviewPending | null
  monitoring: boolean
  monitorStopped: MonitorStop | null
  handleNotSaved: boolean
  onRun: () => void
  onResume: () => void
  /**
   * Paid readiness of the gateway (Start/Resume only). Absent = 'available' (ordinary build, injected test
   * client). Anything but 'available' disables Start/Resume; refresh, reconnect, evidence, cancel and
   * private save do not depend on it.
   */
  availability?: 'checking' | 'available' | 'unavailable' | 'unknown'
  onRetryAvailability?: () => void
  onCancel: () => void
  onRefresh: () => void
  onStopFollowing: () => void
  onDiscardHandle: () => void
  onEditDraft: () => void
  onHome: () => void
  /**
   * The create of THIS job succeeded and its start was then refused or has an unknown outcome. Shown as a
   * specific acknowledgement; the start button is withheld so nothing is retried from here.
   */
  startOutcome?: { kind: 'refused' | 'uncertain'; error: ReviewClientError } | null
  /** S9d: explicit local save of the envelope as observed now (live view only). */
  onSave?: () => void
  snapshotStatus?: SnapshotSaveStatus
  /** S9d: download the escaped HTML report of what this screen shows. */
  onExport?: () => void
  exportNote?: { ok: boolean; file?: string } | null
  retained?: RetainedViewProps
  /** "Bring a guide": shown only when it belongs to exactly this job (same id, sources and texts). */
  guide?: GuideSnapshot | null
  lang: Lang
  catalog: LocaleCatalog
  mainRef?: Ref<HTMLElement>
  /**
   * SM5c: the holder of the original PDF bytes. Optional: when absent the screen reads them itself (live
   * review: read-only request to the review service on demand; saved copy: this browser's saved bytes only).
   */
  originalSources?: OriginalSources
  /** K16.6a: injected client for the read-only earlier-review read (tests). Defaults to the real client. */
  previousClient?: ReviewClient
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const KEY_SET: ReadonlySet<string> = new Set(REVIEW_KEYS)

/** SM5c: what a saved copy holds of the original PDF bytes, read from this browser's saved copy only. */
function RetainedOriginalsNote({ envelope, sources, lang }: { envelope: ReviewEnvelope; sources: OriginalSources; lang: Lang }) {
  const targets = mediaDocuments(envelope.input.dossier.documents)
  if (targets.length === 0) return null
  const states = targets.map((t) => sources.stateOf(t.doc.id))
  const kept = states.filter((s) => s.status === 'verified').length
  const unread = states.some((s) => s.status === 'idle' || s.status === 'loading')
  if (unread) return null
  const legacy = kept === 0 && states.every((s) => s.status === 'unavailable' && s.reason === 'not-retained')
  return (
    <Fragment>
      <p class={kept === targets.length ? 'note' : 'note ev-warning'} role="note">
        {legacy ? ol(lang, 'rv.legacy') : ol(lang, 'rv.kept', { n: kept, total: targets.length })}
      </p>
      {!legacy &&
        targets.map((t, i) => {
          const s = states[i]
          return s !== undefined && s.status === 'unavailable' ? (
            <p key={t.doc.id} class="note ev-warning">
              {ol(lang, 'sv.missingItem', { title: t.doc.title, reason: reasonLabel(lang, s.reason) })}
            </p>
          ) : null
        })}
    </Fragment>
  )
}

/** SM5c: the result of keeping the original bytes at the explicit Save. Never reported as saved unless verified. */
function SaveOriginalsNote({ retention, envelope, lang }: { retention: OriginalRetention; envelope: ReviewEnvelope; lang: Lang }) {
  const total = retention.expected.length
  if (total === 0) return null
  const titleOf = (id: string): string => envelope.input.dossier.documents.find((d) => d.id === id)?.title ?? id
  const list = retention.missing.map((m) => ol(lang, 'sv.missingItem', { title: titleOf(m.documentId), reason: reasonLabel(lang, m.reason) })).join(' · ')
  if (retention.saved.length === total) return <p class="note">{ol(lang, 'sv.saved', { n: retention.saved.length, total })}</p>
  if (retention.saved.length > 0) return <p class="note ev-warning" role="note">{ol(lang, 'sv.partial', { n: retention.saved.length, total, list })}</p>
  return <p class="alert alert--error" role="alert">{ol(lang, 'sv.none', { list })}</p>
}

function stateLabel(lang: Lang, s: string): string {
  const key = `state.${s}` as ReviewKey
  return rt(lang, key)
}

/** Label of a context fact: the product's own label for the paths it knows, else the literal key path. */
function factLabel(lang: Lang, path: string[]): string {
  const key = `ctx.fact.${path.join('.')}`
  return KEY_SET.has(key) ? rt(lang, key as ReviewKey) : path.join(' › ')
}

function factValue(lang: Lang, path: string[], value: string): string {
  if (path.length > 0 && path[path.length - 1] === 'partyType') {
    const key = `ctx.value.${value}`
    if (KEY_SET.has(key)) return rt(lang, key as ReviewKey)
  }
  return value
}

export function ReviewJobScreen({
  envelope,
  handle,
  error,
  pending,
  monitoring,
  monitorStopped,
  handleNotSaved,
  onRun,
  onResume,
  onCancel,
  onRefresh,
  onStopFollowing,
  onDiscardHandle,
  onEditDraft,
  onHome,
  startOutcome,
  availability = 'available',
  onRetryAvailability,
  onSave,
  snapshotStatus,
  onExport,
  exportNote,
  retained,
  guide,
  lang,
  mainRef,
  originalSources,
  previousClient,
}: Props) {
  const [confirmCancel, setConfirmCancel] = useState(false)
  // K16.6a: the earlier review opened read-only. Remembers WHICH earlier job was opened from WHICH current job,
  // so a changed link or a different current review closes it instead of showing something stale.
  const [previousOpen, setPreviousOpen] = useState<{ prior: string; current: string } | null>(null)

  // SM5c: the original-page view and the holder of the original PDF bytes. Local UI state: opening the view,
  // changing the page and closing it never call the model or the job API; reading the bytes is a separate,
  // explicit, read-only request (or a read of this browser's saved copy).
  const ownSources = useOriginalSources({ envelope, retainedId: retained ? retained.record.id : null })
  const sources = originalSources ?? ownSources
  const [origView, setOrigView] = useState<OriginalViewState | null>(null)
  const origViewRef = useRef<OriginalViewState | null>(null)
  origViewRef.current = origView
  const pendingOrigReturn = useRef<{ key: string | null } | null>(null)
  const dispatchOrig = useCallback((action: OriginalViewAction) => {
    if (action.type === 'close') pendingOrigReturn.current = { key: origViewRef.current !== null ? origViewRef.current.returnKey : null }
    setOrigView((prev) => originalViewReduce(prev, action))
  }, [])
  const originalNav = useMemo<OriginalNav>(
    () => ({
      open: (ref, returnKey) => {
        if (ref.documentId === null || ref.page === null) return
        dispatchOrig({ type: 'open', documentId: ref.documentId, page: ref.page, ref, returnKey })
      },
    }),
    [dispatchOrig],
  )
  // The review changed under an open view (another job, a source gone): close it rather than show a stale page.
  const origDocPresent = origView !== null && envelope !== null && envelope.input.dossier.documents.some((d) => d.id === origView.documentId && d.media !== undefined)
  useEffect(() => {
    if (origView !== null && !origDocPresent) dispatchOrig({ type: 'close' })
  }, [origView, origDocPresent, dispatchOrig])
  // Return focus to the control that opened the view (found again by its stable key if it was remounted).
  useEffect(() => {
    const pending = pendingOrigReturn.current
    if (origView !== null || pending === null) return
    pendingOrigReturn.current = null
    const root = contentRef.current
    if (root === null) return
    const focusIfPossible = (el: Element | null): boolean => {
      if (el === null || typeof (el as HTMLElement).focus !== 'function') return false
      ;(el as HTMLElement).focus()
      return document.activeElement === el
    }
    if (pending.key !== null) {
      const match = Array.from(root.querySelectorAll('[data-fr-key]')).find((n) => n.getAttribute('data-fr-key') === pending.key)
      if (focusIfPossible(match ?? null)) return
    }
    focusIfPossible(root.querySelector(pending.key !== null && pending.key.startsWith('osrc:') ? '#review-sources-title' : '#ev-heading'))
  }, [origView])

  // S10a: the continuous original-source reader. Pure local UI state: opening, switching documents,
  // going to a quote and closing never call the model, the job API or storage.
  const [reader, setReader] = useState<ReaderState | null>(null)
  const readerRef = useRef<ReaderState | null>(null)
  readerRef.current = reader
  const contentRef = useRef<HTMLDivElement>(null)
  const pendingReturn = useRef<{ key: string | null } | null>(null)
  const readerScrollY = useRef<number | null>(null)
  const dispatchReader = useCallback((action: ReaderAction) => {
    if (action.type === 'close') {
      pendingReturn.current = { key: readerRef.current !== null ? readerRef.current.returnKey : null }
    }
    // Remember where the page was when the reader opened, so closing returns to the same place.
    if (action.type === 'open' && readerRef.current === null && typeof window !== 'undefined') readerScrollY.current = window.scrollY
    setReader((prev) => readerReduce(prev, action))
  }, [])
  const sourceNav = useMemo<SourceNav>(
    () => ({
      open: (target, returnKey) => dispatchReader({ type: 'open', documentId: target.documentId, target, returnKey }),
    }),
    [dispatchReader],
  )
  // Return focus to the control that opened the reader (found again by its stable composite key if it was
  // remounted), else to the section heading it came from. Runs only after an actual close.
  useEffect(() => {
    const pending = pendingReturn.current
    if (reader !== null || pending === null) return
    pendingReturn.current = null
    const root = contentRef.current
    if (root === null) return
    const focusIfPossible = (el: Element | null): boolean => {
      if (el === null || typeof (el as HTMLElement).focus !== 'function') return false
      ;(el as HTMLElement).focus()
      return document.activeElement === el
    }
    if (pending.key !== null) {
      const match = Array.from(root.querySelectorAll('[data-fr-key]')).find((n) => n.getAttribute('data-fr-key') === pending.key)
      if (focusIfPossible(match ?? null)) return
    }
    const fallbackId = pending.key !== null && pending.key.startsWith('src:') ? 'review-sources-title' : 'ev-heading'
    focusIfPossible(root.querySelector(`#${fallbackId}`))
  }, [reader])
  // After focus has returned to the originating control, put the page back where it was when the reader
  // opened (focus alone may scroll somewhere else). Declared after the focus effect so it runs after it.
  useEffect(() => {
    if (reader !== null) return
    const y = readerScrollY.current
    if (y === null) return
    readerScrollY.current = null
    if (y === window.scrollY) return
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, y)
      } catch {
        /* no scrolling in this environment */
      }
    }
  }, [reader])
  const busy = pending !== null
  const errorText = error ? clientErrorMessage(lang, error) : ''
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'

  const job = envelope ? envelope.job : null
  const active = envelope ? envelope.active : null
  const tasks = job ? job.tasks : []
  const view = useMemo(() => (envelope ? buildReviewView(envelope) : null), [envelope])
  // SM4b: retained semantic records (interpretations, scenarios, model judgment, independent inventory).
  const sem = useMemo(() => (envelope && view ? buildSemanticView(envelope, view) : null), [envelope, view])
  // K16.6: retained revision / investigation / obligation records. Read-only; nothing here sends anything.
  const rev = useMemo(() => (envelope && view ? buildRevisionView(envelope, view) : null), [envelope, view])
  // K16.6a: which earlier review (if any) the link record of THIS review allows to open, read-only.
  const previousTarget = useMemo<PreviousTarget>(
    () => (envelope !== null && rev !== null ? previousReviewTarget(envelope, rev) : { status: 'none' }),
    [envelope, rev],
  )
  const previousCanOpen = previousClient !== undefined ? previousClient.configured : originalServiceConfigured()
  const previousOpenNow =
    previousOpen !== null &&
    envelope !== null &&
    previousTarget.status === 'ok' &&
    previousTarget.jobId === previousOpen.prior &&
    envelope.job.id === previousOpen.current
  // The link or the current review changed under an open earlier-review view: close it, never show it stale.
  useEffect(() => {
    if (previousOpen !== null && !previousOpenNow) setPreviousOpen(null)
  }, [previousOpen, previousOpenNow])
  // Returning from the earlier review: focus the control that opened it (else the comparison heading).
  const wasPreviousOpen = useRef(false)
  useEffect(() => {
    if (wasPreviousOpen.current && !previousOpenNow) {
      const root = contentRef.current
      const el = root !== null ? ((root.querySelector('[data-prev-open]') ?? root.querySelector('#rev-cmp-heading')) as HTMLElement | null) : null
      if (el !== null && typeof el.focus === 'function') el.focus()
    }
    wasPreviousOpen.current = previousOpenNow
  }, [previousOpenNow])
  const headerCompact = reader !== null || origView !== null || previousOpenNow
  // S10c: which findings were actually shown on screen (real IntersectionObserver; local only).
  const exposure = useExposureProgress(envelope, view)
  // S10b: the verified-citation tour. Counts only; no position is ever made up for an unverified quote.
  const tourInfo = useMemo(() => {
    if (view === null || envelope === null) return { steps: [] as ReturnType<typeof buildTourSteps>, unlocated: 0 }
    const order = envelope.input.dossier.documents.map((d) => d.id)
    return { steps: buildTourSteps(collectSourceMarks(view), order), unlocated: countUnlocatedCitations(view) }
  }, [view, envelope])
  const ctx = useMemo(() => (envelope ? contextFacts(envelope.input.context) : null), [envelope])
  const schedulerActive = active !== null && (active.scheduler === true || active.runningTaskIds.length > 0)
  // The server applied a cancellation but could not return the view: the cancellation counts as requested here
  // even though the held envelope (never edited) predates it.
  const cancelAcked = error !== null && error.kind === 'cancel-acknowledged'
  const cancelRequested = job !== null && (job.cancelRequested || (active !== null && active.cancelRequested) || cancelAcked)
  const allQueued = tasks.length > 0 && tasks.every((t) => t.state === 'queued')
  const hasQueued = tasks.some((t) => t.state === 'queued')
  const hasRunning = tasks.some((t) => t.state === 'running')
  const canRun = job !== null && !schedulerActive && !cancelRequested && allQueued && !startOutcome
  const canResume = job !== null && !schedulerActive && !cancelRequested && !allQueued && (hasQueued || hasRunning)
  const canCancel = job !== null && !cancelRequested && (schedulerActive || hasQueued || hasRunning)
  // The button reads "Reconnect" (not "Refresh") exactly when not following and a handle exists; the
  // explanation is shown only for a failed or outcome-unknown job in that case.
  const showReconnectNote =
    job !== null && (job.state === 'failed' || job.state === 'outcome-unknown') && !monitoring && Boolean(handle)

  const stoppedKey: ReviewKey | null =
    monitorStopped === 'no-scheduler'
      ? 'job.stopped.no-scheduler'
      : monitorStopped === 'connection'
        ? 'job.stopped.connection'
        : monitorStopped === 'time-limit'
          ? 'job.stopped.time-limit'
          : null

  const jobMissing = error !== null && error.kind === 'http' && error.code === 'job-not-found'

  // S10d: the evidence a person can actually read (final or source-qualified provisional claims) comes
  // BEFORE execution, storage and provenance diagnostics, in the DOM and on screen. It does so only when
  // nothing about the run itself still needs the person's attention first: an active or resumable job, a
  // pending cancellation, a stopped follower or a request in flight keep the job controls first.
  const usefulClaimCount =
    view === null ? 0 : (view.final !== null ? view.final.claims.length : 0) + view.provisional.reduce((n, s) => n + s.claims.length, 0)
  const controlsNeedFirst = canRun || canResume || canCancel || schedulerActive || cancelRequested || stoppedKey !== null || busy
  const evidenceFirst = !retained && (usefulClaimCount > 0 || (sem !== null && sem.hasContent)) && !controlsNeedFirst
  // The semantic section is shown whenever any stage retained a record or a revision was computed. It never
  // turns a missing record into "reviewed and empty": the section itself says what is unavailable.
  const showSemantic =
    sem !== null && envelope !== null && ((view !== null && view.stages.some((s) => s.origin !== 'none')) || envelope.changeImpact !== undefined)
  const semanticNode =
    showSemantic && sem !== null && envelope !== null ? (
      <ReviewSemantic envelope={envelope} sem={sem} lang={lang} {...(!retained ? { onEditContext: onEditDraft } : {})} />
    ) : null
  const semanticContent = sem !== null && sem.hasContent
  // K16.6: open points first (unresolved conditions, investigations), then the comparison with an earlier review.
  // Both come AFTER the current reading, which stays the primary content.
  const revisionNode =
    rev !== null ? (
      <Fragment>
        <ReviewOpenPoints panel={rev} lang={lang} review={envelope !== null ? { state: envelope.job.state, sources: envelope.input.dossier.documents.map((d) => d.title) } : undefined} />
        <ReviewComparison
          panel={rev}
          lang={lang}
          previous={{
            target: previousTarget,
            canOpen: previousCanOpen,
            retainedMode: Boolean(retained),
            onOpen: () => {
              if (previousTarget.status === 'ok' && envelope !== null) setPreviousOpen({ prior: previousTarget.jobId, current: envelope.job.id })
            },
          }}
        />
      </Fragment>
    ) : null

  // Presentation only: says what the job is doing now, separate from the results already retained. It
  // never states a percentage or a stage that the job record does not carry.
  const hasResults = usefulClaimCount > 0 || semanticContent
  const stateLine: string | null =
    job === null
      ? null
      : schedulerActive && stoppedKey === null
        ? rt(lang, hasResults ? 'job.line.processingPartial' : 'job.line.processing')
        : job.state === 'completed'
          ? rt(lang, 'job.line.completed')
          : `${rt(lang, 'job.line.idle', { state: stateLabel(lang, job.state) })}${hasResults ? ` ${rt(lang, 'job.line.idleResults')}` : ''}`
  const jumpTo = (id: string) => (e: Event): void => {
    e.preventDefault()
    const el = document.getElementById(id)
    if (el === null) return
    el.focus({ preventScroll: true })
    el.scrollIntoView?.({ block: 'start' })
  }
  const pageLinks: Array<[string, string]> =
    job === null
      ? []
      : [
          [retained ? 'ret-banner-title' : 'review-controls-title', rt(lang, 'job.nav.state')],
          ['ev-heading', rt(lang, 'ev.heading')],
          ...(showSemantic ? ([['sem-heading', rt(lang, 'job.nav.semantic')]] as Array<[string, string]>) : []),
          ...(rev !== null && rev.showQuestions ? ([['rev-q-heading', rt(lang, 'job.nav.questions')]] as Array<[string, string]>) : []),
          ...(rev !== null && rev.showComparison ? ([['rev-cmp-heading', rt(lang, 'job.nav.compare')]] as Array<[string, string]>) : []),
          ['review-sources-title', rt(lang, 'src.heading')],
          ['review-prov-title', rt(lang, 'prov.heading')],
        ]

  return (
    <main class="review-screen" aria-label={rt(lang, 'job.aria')} ref={mainRef} tabIndex={-1}>
      <AppHeader onHome={retained ? retained.onBack : onHome} />

      <header class={!headerCompact ? 'review-header' : 'review-header review-header--compact'}>
        {!headerCompact && (
        <div class="review-actions">
          {retained ? (
            <button type="button" class="btn btn--ghost" onClick={retained.onBack}>{rt(lang, 'ret.back')}</button>
          ) : (
            <Fragment>
              <button type="button" class="btn btn--ghost" onClick={onEditDraft}>{rt(lang, 'job.editDraft')}</button>
              <button type="button" class="btn btn--ghost" onClick={onHome}>{rt(lang, 'job.home')}</button>
            </Fragment>
          )}
        </div>
        )}
        <h1 class="review-title">{retained ? rt(lang, 'ret.heading') : rt(lang, 'job.heading')}</h1>
        {!headerCompact && <p class="note" role="note">{rt(lang, 'job.techNote')}</p>}
      </header>

      {handleNotSaved && !retained && <p class="alert alert--error" role="alert">{rt(lang, 'handle.notSaved')}</p>}

      {startOutcome && !retained && (
        <section
          class="review-card paper-card on-paper"
          role={startOutcome.kind === 'refused' ? 'alert' : 'note'}
          aria-labelledby="start-outcome-title"
        >
          <h2 id="start-outcome-title" class="review-h2">
            {rt(lang, startOutcome.kind === 'refused' ? 'start.refused.title' : 'start.uncertain.title')}
          </h2>
          <p class={startOutcome.kind === 'refused' ? 'alert alert--error' : 'note ev-warning'}>
            {rt(lang, startOutcome.kind === 'refused' ? 'start.refused.body' : 'start.uncertain.body')}
          </p>
          {startOutcome.kind === 'refused' && <p>{startRefusalReason(lang, startOutcome.error)}</p>}
          <p class="note">{rt(lang, 'start.draftKept')}</p>
          <div class="review-actions">
            <button type="button" class="btn btn--primary" disabled={busy} onClick={onEditDraft}>{rt(lang, 'job.editDraft')}</button>
            {startOutcome.kind === 'uncertain' && handle && (
              <button type="button" class="btn btn--secondary" disabled={busy} onClick={onRefresh}>{rt(lang, 'start.check')}</button>
            )}
          </div>
        </section>
      )}

      {errorText !== '' && !retained && cancelAcked && (
        <div class="note ev-warning rev-ack" role="status">
          <span class="alert__icon" aria-hidden="true">✓</span> {errorText}
        </div>
      )}
      {errorText !== '' && !retained && !cancelAcked && (
        <div class="alert alert--error" role="alert">
          <span class="alert__icon" aria-hidden="true">⚠</span> {errorText}
          {jobMissing && (
            <p>
              <button type="button" class="btn btn--secondary btn--sm" onClick={onDiscardHandle}>{rt(lang, 'handle.discard')}</button>
            </p>
          )}
        </div>
      )}

      {previousOpenNow && envelope !== null && previousTarget.status === 'ok' ? (
        <ReviewPreviousReader
          key={`${envelope.job.id}->${previousTarget.jobId}`}
          currentJobId={envelope.job.id}
          target={previousTarget}
          lang={lang}
          retainedMode={Boolean(retained)}
          {...(previousClient !== undefined ? { client: previousClient } : {})}
          onClose={() => setPreviousOpen(null)}
        />
      ) : job === null || active === null || envelope === null ? (
        <section class="review-card paper-card on-paper">
          <p aria-busy={busy}>{busy ? rt(lang, 'job.loading') : rt(lang, 'job.noEnvelope')}</p>
          {handle && (
            <button type="button" class="btn btn--secondary" disabled={busy} onClick={onRefresh}>{rt(lang, 'job.reconnect')}</button>
          )}
        </section>
      ) : (
        <Fragment>
          {reader !== null && (
            <ReviewFullReader envelope={envelope} state={reader} lang={lang} onAction={dispatchReader} />
          )}
          {origView !== null && origDocPresent && (
            <ReviewOriginalViewer envelope={envelope} state={origView} lang={lang} sources={sources} onAction={dispatchOrig} />
          )}
          <SourceNavContext.Provider value={sourceNav}>
          <OriginalNavContext.Provider value={originalNav}>
          <ExposureRegistryContext.Provider value={exposure.registry}>
          <ExposureStatusContext.Provider value={exposure.status}>
          <div ref={contentRef} class="review-content" hidden={reader !== null || origView !== null}>
          {stateLine !== null && (
            <ReviewStatusPanel
              kind={reviewPanelKind({
                jobState: job.state,
                runningNow: schedulerActive && stoppedKey === null && !retained,
                hasResults,
                retained: Boolean(retained),
              })}
              stateText={stateLabel(lang, job.state)}
              line={stateLine}
              label={rt(lang, 'job.state')}
            />
          )}
          {guide != null && !retained && envelope !== null && view !== null && snapshotBindsTo(guide, envelope) && (
            <GuideComparisonPanel snapshot={guide} envelope={envelope} view={view} retained={false} lang={lang} />
          )}
          <nav class="review-pagenav" aria-label={rt(lang, 'job.nav.label')}>
            <ul class="review-pagenav__list">
              {pageLinks.map(([id, label]) => (
                <li key={id}>
                  <a class="btn btn--ghost btn--sm" href={`#${id}`} onClick={jumpTo(id)}>{label}</a>
                </li>
              ))}
            </ul>
          </nav>
          {/* Retained (offline) banner */}
          {retained && (
            <section class="review-card paper-card on-paper ret-banner" aria-labelledby="ret-banner-title">
              <h2 id="ret-banner-title" class="review-h2" tabIndex={-1}>{rt(lang, 'job.state')}: {stateLabel(lang, job.state)}</h2>
              <p>{rt(lang, 'ret.banner', { time: formatObservedTime(lang, retained.record.savedAt) })}</p>
              <p>{rt(lang, 'ret.observed', { state: stateLabel(lang, job.state), rev: job.revision })}</p>
              <p class="note">{rt(lang, 'ret.tense')}</p>
              <RetainedOriginalsNote envelope={envelope} sources={sources} lang={lang} />
              {job.state === 'outcome-unknown' ? (
                <p class="note ev-warning" role="note">{rt(lang, 'ret.unknown')}</p>
              ) : (
                job.state !== 'completed' && <p class="note ev-warning" role="note">{rt(lang, 'ret.unfinished')}</p>
              )}
              <div class="review-actions">
                {retained.canCheck && (
                  <button type="button" class="btn btn--secondary" disabled={retained.live.kind === 'checking'} onClick={retained.onCheck}>
                    {retained.live.kind === 'checking' ? rt(lang, 'ret.checking') : rt(lang, 'ret.check')}
                  </button>
                )}
                {onExport && (
                  <button type="button" class="btn btn--secondary" onClick={onExport}>{rt(lang, 'rx.btn')}</button>
                )}
              </div>
              {retained.canCheck && <p class="note">{rt(lang, 'ret.checkNote')}</p>}
              {onExport && <p class="note">{rt(lang, 'rx.note')}</p>}
              {onExport && rev !== null && rev.showComparison && <p class="note">{sl(lang, 'prev.exportNote')}</p>}
              {retained.live.kind === 'ok' && (
                <p class="note">
                  {rt(lang, 'ret.live', { state: stateLabel(lang, retained.live.state), rev: retained.live.revision })}
                  {retained.live.revision !== job.revision || retained.live.state !== job.state ? ` ${rt(lang, 'ret.liveNewer')}` : ''}
                </p>
              )}
              {retained.live.kind === 'error' && (
                <p class="alert alert--error" role="alert">
                  {rt(lang, 'ret.liveError')} {clientErrorMessage(lang, retained.live.error)}
                </p>
              )}
              {exportNote && (exportNote.ok ? (
                <p class="note">{rt(lang, 'rx.done', { file: exportNote.file ?? '' })}</p>
              ) : (
                <p class="alert alert--error" role="alert">{rt(lang, 'rx.fail')}</p>
              ))}
            </section>
          )}

          {/* S10d: readable evidence first when nothing about the run itself needs attention first */}
          {evidenceFirst && (
            <Fragment>
              <ReviewEvidence envelope={envelope} lang={lang} semanticContent={semanticContent} />
              {semanticNode}
              {revisionNode}
            </Fragment>
          )}

          {/* Controls */}
          {!retained && (
          <Fragment>
          <section class="review-card paper-card on-paper" aria-labelledby="review-controls-title">
            <h2 id="review-controls-title" class="review-h2" tabIndex={-1}>
              {rt(lang, 'job.state')}: {stateLabel(lang, job.state)}
            </h2>
            <p class="note">{schedulerActive ? rt(lang, 'job.schedulerActive') : rt(lang, 'job.schedulerIdle')}</p>
            {/* The corridor is shown only while the live job really has an active scheduler/task and this
                screen is still following it. A stopped monitor (connection lost, time limit, no scheduler)
                means the flag may be stale, so the picture is withheld; the text above stays the truth. */}
            {schedulerActive && stoppedKey === null && <StateFrame kind="wait" />}
            {cancelRequested && <p>{rt(lang, 'job.cancelRequested')}</p>}
            {active.lastFailure && (
              <p class="note">{rt(lang, 'job.lastFailure', { action: active.lastFailure.action, code: active.lastFailure.code })}</p>
            )}
            {busy && <p aria-busy="true">{rt(lang, 'job.working')}</p>}
            {monitoring ? (
              <p class="note">{rt(lang, 'job.monitoring')}</p>
            ) : stoppedKey !== null ? (
              <p class="note" role="note">{rt(lang, stoppedKey)}</p>
            ) : schedulerActive ? (
              <p class="note">{rt(lang, 'job.notMonitoring')}</p>
            ) : null}

            {canRun && <p role="note">{rt(lang, 'job.runDisclosure')}</p>}
            {(canRun || canResume) && availability !== 'available' && (
              <p class="note" role="note">
                {availability === 'checking'
                  ? rt(lang, 'job.paidChecking')
                  : availability === 'unavailable'
                    ? rt(lang, 'problem.review-unavailable')
                    : rt(lang, 'problem.review-unknown')}
              </p>
            )}
            <div class="review-actions">
              {canRun && (
                <button type="button" class="btn btn--primary" disabled={busy || availability !== 'available'} onClick={onRun}>{rt(lang, 'job.run')}</button>
              )}
              {canResume && (
                <button type="button" class="btn btn--primary" disabled={busy || availability !== 'available'} onClick={onResume}>{rt(lang, 'job.resume')}</button>
              )}
              {(canRun || canResume) && (availability === 'unavailable' || availability === 'unknown') && onRetryAvailability && (
                <button type="button" class="btn btn--secondary" disabled={busy} onClick={onRetryAvailability}>{rt(lang, 'avail.retry')}</button>
              )}
              <button
                type="button"
                class="btn btn--secondary"
                disabled={busy}
                onClick={onRefresh}
                {...(showReconnectNote ? { 'aria-describedby': 'job-reconnect-note' } : {})}
              >
                {monitoring || !handle ? rt(lang, 'job.refresh') : rt(lang, 'job.reconnect')}
              </button>
              {monitoring && (
                <button type="button" class="btn btn--ghost" onClick={onStopFollowing}>{rt(lang, 'job.stopMonitoring')}</button>
              )}
              {canCancel && !confirmCancel && (
                <button type="button" class="btn btn--ghost" disabled={busy} onClick={() => setConfirmCancel(true)}>{rt(lang, 'job.cancel')}</button>
              )}
            </div>
            {showReconnectNote && (
              <p id="job-reconnect-note" class="note" role="note">
                {rt(lang, 'job.reconnectNote')} {rt(lang, 'job.reconnectNoteEvidence')}
                {onSave || onExport
                  ? ` ${rt(lang, onSave && onExport ? 'job.reconnectNoteSave' : onSave ? 'job.reconnectNoteSaveOnly' : 'job.reconnectNoteExportOnly')}`
                  : ''}
              </p>
            )}
            {canResume && <p class="note">{rt(lang, 'job.resumeNote')}</p>}
            {canCancel && confirmCancel && (
              <div class="review-confirm" role="group" aria-label={rt(lang, 'job.cancel')}>
                <p>{rt(lang, 'job.cancelNote')}</p>
                <button
                  type="button"
                  class="btn btn--secondary"
                  disabled={busy}
                  onClick={() => {
                    setConfirmCancel(false)
                    onCancel()
                  }}
                >
                  {rt(lang, 'job.cancelConfirm')}
                </button>
                <button type="button" class="btn btn--ghost" onClick={() => setConfirmCancel(false)}>{rt(lang, 'job.cancelKeep')}</button>
              </div>
            )}
          </section>

          {/* Keep and export. Save keeps the review in this browser; it may make read-only GETs for the original
              PDFs (no model call, no job start/resume, no source text sent). Export is generated locally. */}
          {(onSave || onExport) && (
            <section class="review-card paper-card on-paper" aria-labelledby="review-keep-title">
              <h2 id="review-keep-title" class="review-h2">{rt(lang, 'save.heading')}</h2>
              {onSave && <p class="note">{rt(lang, 'save.note')}</p>}
              {onSave && sources.hasAny && <p class="note">{ol(lang, 'sv.willKeep')}</p>}
              <div class="review-actions">
                {onSave && (
                  <button type="button" class="btn btn--secondary" disabled={snapshotStatus !== undefined && snapshotStatus.kind === 'saving'} onClick={onSave}>
                    {snapshotStatus !== undefined && snapshotStatus.kind === 'saving' ? rt(lang, 'save.saving') : rt(lang, 'save.btn')}
                  </button>
                )}
                {onExport && (
                  <button type="button" class="btn btn--secondary" onClick={onExport}>{rt(lang, 'rx.btn')}</button>
                )}
              </div>
              {onExport && <p class="note">{rt(lang, 'rx.note')}</p>}
              {onExport && rev !== null && rev.showComparison && <p class="note">{sl(lang, 'prev.exportNote')}</p>}
              {snapshotStatus !== undefined && snapshotStatus.kind === 'saved' && (
                <p class="note">
                  {snapshotStatus.duplicate
                    ? rt(lang, 'save.duplicate', { time: formatObservedTime(lang, snapshotStatus.savedAt) })
                    : rt(lang, 'save.saved', { state: stateLabel(lang, snapshotStatus.state), time: formatObservedTime(lang, snapshotStatus.savedAt) })}
                </p>
              )}
              {snapshotStatus !== undefined && snapshotStatus.kind === 'saved' && snapshotStatus.originals !== undefined && (
                <SaveOriginalsNote retention={snapshotStatus.originals} envelope={envelope} lang={lang} />
              )}
              {snapshotStatus !== undefined && snapshotStatus.kind === 'error' && (
                <p class="alert alert--error" role="alert">{rt(lang, `save.error.${snapshotStatus.error}` as ReviewKey)}</p>
              )}
              {exportNote && (exportNote.ok ? (
                <p class="note">{rt(lang, 'rx.done', { file: exportNote.file ?? '' })}</p>
              ) : (
                <p class="alert alert--error" role="alert">{rt(lang, 'rx.fail')}</p>
              ))}
            </section>
          )}
          </Fragment>
          )}

          {/* Results and evidence (here when the job controls come first) */}
          {!evidenceFirst && (
            <Fragment>
              <ReviewEvidence envelope={envelope} lang={lang} semanticContent={semanticContent} />
              {semanticNode}
              {revisionNode}
            </Fragment>
          )}

          {/* Documents, by title */}
          <section class="review-card paper-card on-paper" aria-labelledby="review-sources-title">
            <h2 id="review-sources-title" class="review-h2" tabIndex={-1}>{rt(lang, 'src.heading')}</h2>
            <ul class="review-source-list">
              {envelope.input.dossier.documents.map((d) => (
                <li key={d.id} class="review-source">
                  <p>
                    <strong class="review-literal">{d.title}</strong>
                  </p>
                  <p class="note">
                    {rt(lang, 'retained.version')}: <span class="review-literal">{shortVersion(d.version, d.hash)}</span> · {rt(lang, 'retained.length')}: {d.length.toLocaleString(numberLocale)}
                  </p>
                  <p>
                    <button
                      type="button"
                      class="btn btn--secondary btn--sm"
                      data-fr-key={`src:${d.id}`}
                      onClick={() => dispatchReader({ type: 'open', documentId: d.id, returnKey: `src:${d.id}` })}
                    >
                      {rt(lang, 'fr.open')}
                    </button>
                  </p>
                  <ReviewSourceOriginal
                    doc={d}
                    lang={lang}
                    sources={sources}
                    onView={(documentId, returnKey) => dispatchOrig({ type: 'open', documentId, page: 1, returnKey })}
                  />
                  <details>
                    <summary>{rt(lang, 'src.openText')}</summary>
                    <p class="note">{ol(lang, 'os.textLabel')}</p>
                    <pre class="review-pre">{d.text}</pre>
                  </details>
                </li>
              ))}
            </ul>

            {envelope.input.dossier.documents.length > 0 && (
              <div class="fr-tour-start">
                {tourInfo.steps.length > 0 ? (
                  <Fragment>
                    <p class="note">{rt(lang, 'fr.tour.ready', { n: tourInfo.steps.length })}</p>
                    <p>
                      <button
                        type="button"
                        class="btn btn--secondary btn--sm"
                        data-fr-key="src:tour"
                        onClick={() => {
                          const first = tourInfo.steps[0]
                          if (first === undefined) return
                          const target = readerTargetForStep(first, envelope.input.dossier.documents, 'src:tour')
                          if (target === null) return
                          dispatchReader({ type: 'open', documentId: target.documentId, target, returnKey: 'src:tour' })
                        }}
                      >
                        {rt(lang, 'fr.tour.start')}
                      </button>
                    </p>
                  </Fragment>
                ) : (
                  <p class="note">{rt(lang, 'fr.tour.none')}</p>
                )}
                {tourInfo.unlocated > 0 && <p class="note">{rt(lang, 'fr.tour.unlocated', { n: tourInfo.unlocated })}</p>}
              </div>
            )}

            <h3 class="review-h3">{rt(lang, 'ctx.facts.heading')}</h3>
            {ctx === null || ctx.facts.length === 0 ? (
              <p class="note">{rt(lang, 'ctx.facts.none')}</p>
            ) : (
              <dl class="ev-detail">
                {ctx.facts.map((f, i) => (
                  <Fragment key={`${f.path.join('.')}-${i}`}>
                    <dt class="ev-detail__key">{factLabel(lang, f.path)}</dt>
                    <dd class="ev-detail__value">{factValue(lang, f.path, f.value)}</dd>
                  </Fragment>
                ))}
              </dl>
            )}
            {ctx !== null && ctx.truncated && <p class="note">{rt(lang, 'ctx.facts.truncated')}</p>}
          </section>

          {/* Technical details and provenance (secondary, collapsed) */}
          <section class="review-card paper-card on-paper" aria-labelledby="review-prov-title">
            <h2 id="review-prov-title" class="review-h2" tabIndex={-1}>{rt(lang, 'prov.heading')}</h2>
            <details class="ev-more ev-prov">
              <summary>{rt(lang, 'prov.heading')}</summary>
              <p class="note">{rt(lang, 'prov.intro')}</p>
              <p class="note">{rt(lang, 'job.id')}: <code class="review-hash">{envelope.job.id}</code></p>
              <p class="note">{rt(lang, 'job.strategy')}: <code>{envelope.input.strategy}</code></p>
              <p class="note">{rt(lang, 'retained.dossier')}: <code class="review-hash">{envelope.input.dossier.identity}</code></p>
              {view !== null && view.impact !== null && view.impact.previousJobId !== null && (
                <p class="note">{rt(lang, 'prov.previousJob')}: <code class="review-hash">{view.impact.previousJobId}</code></p>
              )}
              {job.conditions.length > 0 && (
                <p class="note">
                  {rt(lang, 'job.conditions')}: {job.conditions.map((c, i) => <code key={`${c}-${i}`}>{i > 0 ? ` ${c}` : c}</code>)}
                </p>
              )}
              {job.procedures && job.procedures.status !== 'verified' && (
                <p class="note">{rt(lang, 'job.proceduresUnavailable', { code: job.procedures.code ?? job.procedures.status })}</p>
              )}
              {job.stoppingReasons && job.stoppingReasons.length > 0 && (
                <div>
                  <p class="note">{rt(lang, 'job.stoppingReasons')}</p>
                  <ul class="review-list">
                    {job.stoppingReasons.map((r, i) => (
                      <li key={`${r.taskId}-${i}`}><code>{r.taskId}</code>: <code>{r.reason}</code></li>
                    ))}
                  </ul>
                </div>
              )}

              <h3 class="review-h3">{rt(lang, 'retained.sources')}</h3>
              <ul class="review-source-list">
                {envelope.input.dossier.documents.map((d) => {
                  const prov = isObj(d.provenance) && typeof d.provenance.sourceKind === 'string' ? d.provenance.sourceKind : null
                  return (
                    <li key={d.id} class="review-source">
                      <p><span class="review-literal">{d.title}</span> <code>{d.id}</code></p>
                      <p class="note">
                        {rt(lang, 'retained.version')}: <span class="review-literal">{d.version}</span> · {rt(lang, 'retained.length')}: {d.length.toLocaleString(numberLocale)}
                        {prov !== null ? ` · ${rt(lang, 'retained.provenance')}: ${prov}` : ''}
                      </p>
                      <p class="note">{rt(lang, 'retained.hash')}: <code class="review-hash">{d.hash}</code></p>
                    </li>
                  )
                })}
              </ul>

              <h3 class="review-h3">{rt(lang, 'prov.stages')}</h3>
              <ol class="review-tasks">
                {view !== null && view.stages.map((s) => (
                  <li key={s.taskId} class={`review-task review-task--${s.taskState}`}>
                    <p class="review-task__head">
                      <strong>{stageName(lang, s)}</strong> — {stateLabel(lang, s.taskState)}{' '}
                      <span class="note">({rt(lang, 'prov.taskId')}: <code>{s.taskId}</code>, {rt(lang, 'task.kind')}: <code>{s.kind}</code>)</span>
                    </p>
                    {job.tasks.filter((t) => t.id === s.taskId).map((t) => (
                      <Fragment key={t.id}>
                        {t.dependsOn.length > 0 && <p class="note">{rt(lang, 'task.dependsOn')}: {t.dependsOn.join(', ')}</p>}
                        {t.blockedBy && t.blockedBy.length > 0 && <p class="note">{rt(lang, 'task.blockedBy')}: {t.blockedBy.join(', ')}</p>}
                        {t.interrupted === true && <p class="note">{rt(lang, 'task.interrupted')}</p>}
                      </Fragment>
                    ))}
                    {s.taskState === 'outcome-unknown' && <p class="note">{rt(lang, 'state.outcome-unknown.note')}</p>}
                    {s.error && (
                      <p class="review-task__error">
                        {rt(lang, 'task.error')}: <code>{s.error.code}</code> — {s.error.message}
                        {s.error.outcomeKnown === false ? ` (${stateLabel(lang, 'outcome-unknown')})` : ''}
                      </p>
                    )}
                    {s.origin === 'none' ? (
                      <p class="note">{rt(lang, 'prov.noRecord')}</p>
                    ) : !s.readable ? (
                      <p class="note">{rt(lang, 'prov.unreadableRecord')}</p>
                    ) : (
                      <Fragment>
                        <p class="note">
                          {s.origin === 'partial' ? rt(lang, 'task.retainedPartial') : rt(lang, 'task.retainedResult')}
                          {s.reportedStatus !== null ? ` · ${rt(lang, 'ev.stage.reported')}: ` : ''}
                          {s.reportedStatus !== null ? <code>{s.reportedStatus}</code> : null}
                        </p>
                        {s.truncated === true && <p class="note">{rt(lang, 'ev.stage.truncated')}</p>}
                        {s.claimsKnown && s.claims.length === 0 && s.taskState === 'completed' && <p class="note">{rt(lang, 'task.claims.zero')}</p>}
                        {s.issues.length > 0 && (
                          <div>
                            <p class="note">{rt(lang, 'prov.stageNotices')}</p>
                            <ul class="review-list">
                              {s.issues.map((i, k) => <li key={k}><code>{i.code}</code> {i.message}</li>)}
                            </ul>
                          </div>
                        )}
                        {s.retention.rawNotRetained && <p class="note">{rt(lang, 'task.rawNotRetained')}</p>}
                        {s.retention.bookingNotSaved && <p class="note">{rt(lang, 'ev.retention.booking')}</p>}
                        {s.retention.outcomeUnknown && <p class="note">{rt(lang, 'ev.retention.outcomeUnknown')}</p>}
                        {s.extra.length > 0 && (
                          <div>
                            <p class="note">{rt(lang, 'prov.extra')}</p>
                            <dl class="ev-detail">
                              {s.extra.map((d, k) => (
                                <Fragment key={`${d.key}-${k}`}>
                                  <dt class="ev-detail__key">{d.key}</dt>
                                  <dd class="ev-detail__value">{d.value}</dd>
                                </Fragment>
                              ))}
                            </dl>
                          </div>
                        )}
                      </Fragment>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          </section>
          </div>
          </ExposureStatusContext.Provider>
          </ExposureRegistryContext.Provider>
          </OriginalNavContext.Provider>
          </SourceNavContext.Provider>
        </Fragment>
      )}
    </main>
  )
}
