/**
 * useReviewJob — K15 S9ab: state and actions of the durable review flow.
 *
 * Owns (in memory only): the source/context DRAFT, the retained local job HANDLE (no contract text),
 * the last validated server ENVELOPE and bounded read-only monitoring.
 *
 * Safety rules implemented here:
 *   - Nothing is sent by import, edit, select, locale switch, navigation or opening a screen.
 *     create = explicit "prepare"; run/resume/cancel = explicit user actions; GET only reads.
 *   - Polling happens ONLY while shouldPoll(envelope.active) (a scheduler is actually active or tasks
 *     are actually running). Never on queued-inactive. Bounded: backoff, a failure cap, a
 *     no-scheduler cap and a time cap. No automatic retry of a provider action.
 *   - Stale-action token: every async completion checks the token captured at its start. Creating,
 *     reconnecting, discarding, disconnecting or unmounting bumps it, so a late result can never
 *     overwrite another dossier/job or a navigation the user already left.
 *   - One action at a time (busy guard): a double click or a re-render never double-creates/runs.
 *   - Closing/unmounting never cancels backend work. Only an explicit cancel() does.
 *   - A damaged retained handle is reported; no new job is created behind it.
 */

import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  clearHandle,
  choosePreviousJobId,
  createReviewClient,
  expectedFromHandle,
  handleFromEnvelope,
  loadHandle,
  prepareReview,
  saveHandle,
  withPreviousJobId,
  type ReviewClient,
} from '../lib/review-client'
import { addPrivateHandle, clearPrivateList, findPrivateHandle, loadPrivateList, PRIVATE_HANDLE_KEY_PREFIX, type PrivateListView } from '../lib/private-handle-list'
import { checkReviewReadiness, readRuntimeConfig, runtimeReviewEndpoint } from '../lib/runtime-config'
import {
  deleteReviewSnapshot,
  eraseAllReviewSnapshots,
  listReviewSnapshots,
  loadReviewSnapshot,
  saveReviewSnapshot,
  type LoadFailure,
  type ReviewListing,
  type ReviewSnapshotRecord,
  type SaveFailure,
} from '../lib/review-storage'
import { collectOriginals, createOriginalFetcher, mediaDocuments, type OriginalFetcher, type OriginalState } from '../lib/review-original'
import type { OriginalRetention } from '../lib/review-original-storage'
import {
  canStartFresh,
  emptyDraft,
  REVIEW_HANDLE_KEY,
  shouldPoll,
  type HandleLoad,
  type ReviewClientError,
  type ReviewDraft,
  type ReviewEnvelope,
  type ReviewJobHandle,
  type ReviewProblem,
  type ReviewTaskState,
} from '../lib/review-types'

export type ReviewPending = 'create' | 'run' | 'resume' | 'cancel' | 'refresh'
/** Paid-review availability of a gateway page. Pages without a gateway are always 'available' (no request). */
export type ReviewAvailability = 'checking' | 'available' | 'unavailable' | 'unknown'
/** Why opening an entry of the private saved-dossier list did not show a dossier. Nothing is shown then. */
export type PrivateOpenFailure = 'local' | 'missing' | 'denied' | 'mismatch' | 'network' | 'other' | 'busy'
export type PrivateOpenResult = { ok: true } | { ok: false; reason: PrivateOpenFailure }
/** What happened to the local list at the last private save: 'not-saved' (not added), 'trimmed' (oldest dropped). */
export type PrivateListNote = 'not-saved' | 'trimmed'
export type MonitorStop = 'no-scheduler' | 'connection' | 'time-limit' | 'error'

/**
 * What is known after the explicit "Review documents" action failed part-way.
 *   step 'create', kind 'uncertain': no usable answer to the create request, so it is not known whether the
 *     documents reached this server.
 *   step 'run': the create SUCCEEDED (this server holds the documents and a copy is kept for job `jobId`), then
 *     the start request was refused ('refused': the server answered and did not start it) or its outcome is
 *     not known ('uncertain': the answer was lost or could not be checked; the review may have started).
 * Nothing is retried automatically in either case.
 */
export type SendOutcome =
  | { step: 'create'; kind: 'uncertain'; error: ReviewClientError }
  | { step: 'run'; kind: 'refused' | 'uncertain'; jobId: string; error: ReviewClientError }

/**
 * Whether a failed request was answered by the server ('refused') or its effect is unknown ('uncertain').
 * null for a cancellation by the caller (the person left; nothing is shown).
 */
export function classifySendFailure(e: ReviewClientError): 'refused' | 'uncertain' | null {
  switch (e.kind) {
    case 'aborted':
      return null
    case 'network':
    case 'timeout':
    case 'invalid-response':
    case 'identity-mismatch':
      return 'uncertain'
    case 'http':
      // A named refusal from the engine, or a client-side status, is a definite answer. A bare 5xx (for example
      // a gateway that lost its upstream connection) does not say whether the request took effect.
      return e.code !== undefined || (e.status !== undefined && e.status < 500) ? 'refused' : 'uncertain'
    default:
      return 'refused'
  }
}

/** Outcome of the explicit local "Save" (S9d). Local only: nothing is sent anywhere. */
export type SnapshotSaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | {
      kind: 'saved'
      id: string
      savedAt: string
      state: ReviewTaskState
      duplicate: boolean
      /** SM5c: what happened to the original PDF bytes at this save (absent when no source has an original). */
      originals?: OriginalRetention
    }
  | { kind: 'error'; error: SaveFailure }

/** An explicit, read-only status check of a retained copy. It never replaces the retained data. */
export type RetainedLiveCheck =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok'; state: ReviewTaskState; revision: number }
  | { kind: 'error'; error: ReviewClientError }

export const POLL_INITIAL_MS = 1500
export const POLL_MAX_MS = 10_000
export const POLL_FAILURE_BASE_MS = 2000
export const POLL_FAILURE_MAX_MS = 20_000
export const POLL_MAX_CONSECUTIVE_FAILURES = 5
/** Polls in a row that see running tasks but NO active scheduler before polling stops. */
export const POLL_MAX_NO_SCHEDULER = 6
export const POLL_MAX_DURATION_MS = 2 * 60 * 60 * 1000

export interface UseReviewJobOptions {
  /** Injected client (tests). Defaults to the real client built from the build endpoint setting. */
  client?: ReviewClient
  /** Injected storage (tests); null = unavailable. Defaults to localStorage. */
  storage?: Storage | null
  /** SM5c: injected reader of the original PDF bytes (tests). Defaults to the read-only service reader. */
  originalFetcher?: OriginalFetcher
}

export interface UseReviewJob {
  configured: boolean
  draft: ReviewDraft
  setDraft: (update: (d: ReviewDraft) => ReviewDraft) => void
  problems: ReviewProblem[]
  handle: ReviewJobHandle | null
  handleProblem: 'corrupt' | 'unavailable' | null
  handleNotSaved: boolean
  envelope: ReviewEnvelope | null
  error: ReviewClientError | null
  pending: ReviewPending | null
  monitoring: boolean
  monitorStopped: MonitorStop | null
  /** A part-way failure of "Review documents" (see SendOutcome), or null. */
  sendOutcome: SendOutcome | null
  /** Last known paid-review availability (GET /readyz on gateway pages only). Display/enablement only. */
  availability: ReviewAvailability
  /** Explicit re-check of availability. Touches nothing else: draft, view and mode are preserved. */
  retryAvailability: () => Promise<void>
  /** Explicit "Prepare review": creates the durable job. Never runs a model. Resolves true on success. */
  createReview: (kind?: 'paid' | 'private') => Promise<boolean>
  /**
   * Private dossier mode only: the explicit "Save private dossier" action. Creates (or attaches) the durable
   * job on this server with the same create-only request and handle as createReview, and NEVER starts it.
   * Resolves true when the job exists and is shown.
   */
  savePrivateDossier: () => Promise<boolean>
  /**
   * The ONE explicit "Review documents" action: create (or attach) the durable job, then start it, in
   * sequence. Guarded against a double click and stale navigation. It starts the job ONLY when the
   * server answered with a pristine queued job; an attached job with any progress is shown, not re-run.
   * `onReady` is called once the job exists (and this action is still current), before the run request.
   * Resolves true when the job exists and is shown.
   */
  reviewDocuments: (options?: { onReady?: (jobId: string) => void }) => Promise<boolean>
  /** The user asked for this review to be linked to the previous one (only used if the input changed). */
  linkPrevious: boolean
  setLinkPrevious: (value: boolean) => void
  /** Explicit: start the model work. */
  runReview: () => Promise<void>
  /** Explicit: resume (same scheduler; unknown outcomes are not retried). */
  resumeReview: () => Promise<void>
  /** Explicit: record cancel intent. */
  cancelReview: () => Promise<void>
  /** Read-only GET of the retained job, then bounded monitoring if a scheduler is active. */
  reconnect: () => Promise<void>
  /** Stop following in this UI. Does NOT cancel anything on the server. */
  disconnect: () => void
  /** Explicit: forget the local handle (the server work is not deleted). */
  discardHandle: () => void

  // ── Private saved-dossier list (private mode only; ids and hashes, never text)
  /** The validated local list (newest first) plus the legacy single handle when it is not in it yet. */
  privateList: PrivateListView
  /**
   * True only when the retained handle's job id has its OWN per-job private entry (written by an explicit private
   * save). The legacy single handle alone is ambiguous (it may be a genuine assisted review) and is never counted.
   * Display/routing only: it opens the read-only saved dossier screen instead of the review screen.
   */
  handleIsPrivate: boolean
  privateListNote: PrivateListNote | null
  /** Re-reads the list from storage. Never writes and never contacts the server. */
  refreshPrivateList: () => void
  /**
   * Reopens one entry: the stored handle is looked up again NOW, then the same owner-checked read-only GET as
   * reconnect runs. On any failure nothing is shown, no other entry and no stored handle is touched.
   */
  openPrivateSaved: (jobId: string) => Promise<PrivateOpenResult>

  // ── S9d: local retention (never contacts the server, except the explicit status check below)
  /** Listing of retained snapshots (null until the first refresh). Every entry was validated. */
  snapshotListing: ReviewListing | null
  refreshSnapshots: () => Promise<void>
  snapshotStatus: SnapshotSaveStatus
  /** Explicit: save the envelope exactly as observed now. Local only. */
  saveSnapshot: () => Promise<void>
  /** The retained snapshot currently open (offline view), or null. */
  retained: ReviewSnapshotRecord | null
  /** Why the last open attempt was refused (explicit unavailable), or null. */
  retainedError: LoadFailure | null
  openRetained: (id: string) => Promise<boolean>
  closeRetained: () => void
  retainedLive: RetainedLiveCheck
  /** Explicit read-only GET of the retained job's current state. Never replaces the retained data. */
  checkRetainedLive: () => Promise<void>
  deleteSnapshot: (id: string) => Promise<boolean>
  /** Part of "erase everything saved here". Returns false when something could not be removed. */
  eraseRetained: () => boolean
  /** A plain failure notice for delete / erase, or null. */
  snapshotNotice: 'delete-failed' | 'erase-failed' | null
}

/** A handle is known private only when a per-job (non-legacy) entry exists for its job id. */
export function isKnownPrivateHandle(handle: ReviewJobHandle | null, list: PrivateListView): boolean {
  return handle !== null && list.entries.some((e) => !e.legacy && e.handle.jobId === handle.jobId)
}

interface MonitorState {
  token: number
  unchanged: number
  failures: number
  noScheduler: number
  started: number
}

export function useReviewJob(options: UseReviewJobOptions = {}): UseReviewJob {
  const client = useMemo(() => options.client ?? createReviewClient(), []) // eslint-disable-line react-hooks/exhaustive-deps
  const originalFetcher = useMemo(() => options.originalFetcher ?? createOriginalFetcher(), []) // eslint-disable-line react-hooks/exhaustive-deps
  const storage = options.storage

  const [draft, setDraftState] = useState<ReviewDraft>(() => emptyDraft())
  const [problems, setProblems] = useState<ReviewProblem[]>([])
  const [handleLoad, setHandleLoad] = useState<HandleLoad>(() => (storage === undefined ? loadHandle() : loadHandle(storage)))
  const [handleNotSaved, setHandleNotSaved] = useState(false)
  const [privateList, setPrivateList] = useState<PrivateListView>(() => loadPrivateList(storage))
  const [privateListNote, setPrivateListNote] = useState<PrivateListNote | null>(null)
  const [envelope, setEnvelope] = useState<ReviewEnvelope | null>(null)
  const [error, setError] = useState<ReviewClientError | null>(null)
  const [pending, setPending] = useState<ReviewPending | null>(null)
  const [monitoring, setMonitoring] = useState(false)
  const [monitorStopped, setMonitorStopped] = useState<MonitorStop | null>(null)
  const [sendOutcome, setSendOutcomeState] = useState<SendOutcome | null>(null)
  const outcomeRef = useRef<SendOutcome | null>(null)
  function setSendOutcome(next: SendOutcome | null | ((o: SendOutcome | null) => SendOutcome | null)): void {
    const value = typeof next === 'function' ? next(outcomeRef.current) : next
    outcomeRef.current = value
    setSendOutcomeState(value)
  }
  // Availability is asked only on a gateway page configured for same-origin review; elsewhere it is
  // 'available' from the start and no request is ever made.
  const gatewayPage = useMemo(() => typeof runtimeReviewEndpoint() === 'string', []) // eslint-disable-line react-hooks/exhaustive-deps
  const [availability, setAvailability] = useState<ReviewAvailability>(() => (gatewayPage && client.configured ? 'checking' : 'available'))
  const availabilityBusyRef = useRef(false)
  const availabilityStartedRef = useRef(false)
  const availabilitySeqRef = useRef(0)
  const [linkPrevious, setLinkPreviousState] = useState(false)
  const linkRef = useRef(false)
  function setLinkPrevious(value: boolean): void {
    linkRef.current = value
    setLinkPreviousState(value)
  }
  const draftRef = useRef<ReviewDraft>(draft)
  const handleRef = useRef<ReviewJobHandle | null>(handleLoad.status === 'ok' ? handleLoad.handle : null)
  const envRef = useRef<ReviewEnvelope | null>(null)
  const tokenRef = useRef(0)
  const busyRef = useRef<ReviewPending | null>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const monitorRef = useRef<MonitorState | null>(null)
  const handleStatusRef = useRef<HandleLoad['status']>(handleLoad.status)
  handleStatusRef.current = handleLoad.status

  // ── S9d state: local retention. Separate tokens so a late storage / network answer can never touch
  // another snapshot, another screen or an unmounted hook.
  const [snapshotListing, setSnapshotListing] = useState<ReviewListing | null>(null)
  const [snapshotStatus, setSnapshotStatus] = useState<SnapshotSaveStatus>({ kind: 'idle' })
  const [retained, setRetainedState] = useState<ReviewSnapshotRecord | null>(null)
  const [retainedError, setRetainedError] = useState<LoadFailure | null>(null)
  const [retainedLive, setRetainedLive] = useState<RetainedLiveCheck>({ kind: 'idle' })
  const [snapshotNotice, setSnapshotNotice] = useState<'delete-failed' | 'erase-failed' | null>(null)
  const retainedRef = useRef<ReviewSnapshotRecord | null>(null)
  const mountedRef = useRef(false)
  const saveBusyRef = useRef(false)
  const saveTokenRef = useRef(0)
  const listTokenRef = useRef(0)
  const retainedTokenRef = useRef(0)
  const liveTokenRef = useRef(0)
  const liveAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      // Unmount: nothing started by this hook may land late. Retained data and server work are untouched.
      mountedRef.current = false
      saveTokenRef.current += 1
      listTokenRef.current += 1
      retainedTokenRef.current += 1
      liveTokenRef.current += 1
      if (liveAbortRef.current) liveAbortRef.current.abort()
      liveAbortRef.current = null
    }
  }, [])

  function refreshPrivateList(): void {
    if (mountedRef.current) setPrivateList(loadPrivateList(storage))
  }

  // Another tab saved (or erased) something: show what is really stored, never a stale copy.
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key.startsWith(PRIVATE_HANDLE_KEY_PREFIX) || e.key === REVIEW_HANDLE_KEY) refreshPrivateList()
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  /** Records an answer of the click-time gate too, so the screen never shows a stale positive. */
  function noteGate(gate: 'available' | 'unavailable' | 'unknown'): void {
    availabilitySeqRef.current += 1
    if (mountedRef.current && gatewayPage) setAvailability(gate)
  }

  async function retryAvailability(): Promise<void> {
    if (!gatewayPage || availabilityBusyRef.current) return
    availabilityBusyRef.current = true
    const seq = ++availabilitySeqRef.current
    setAvailability('checking')
    try {
      const gate = await checkReviewReadiness()
      if (mountedRef.current && availabilitySeqRef.current === seq) setAvailability(gate)
    } finally {
      availabilityBusyRef.current = false
    }
  }

  // Mount-time check: once per hook instance, only on a gateway page. Reads only; sends no contract text.
  useEffect(() => {
    if (!gatewayPage || !client.configured || availabilityStartedRef.current) return
    availabilityStartedRef.current = true
    void retryAvailability()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  function clearTimer(): void {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  /** Bumps the stale-action token and stops everything in flight. Never touches server work. */
  function invalidate(): void {
    tokenRef.current += 1
    clearTimer()
    monitorRef.current = null
    if (abortRef.current) {
      abortRef.current.abort()
      abortRef.current = null
    }
    busyRef.current = null
    setPending(null)
    setMonitoring(false)
  }

  useEffect(
    () => () => {
      // Unmount: stop timers and in-flight reads. The backend job is NOT cancelled.
      tokenRef.current += 1
      clearTimer()
      monitorRef.current = null
      if (abortRef.current) abortRef.current.abort()
      abortRef.current = null
      busyRef.current = null
    },
    [],
  )

  function setDraft(update: (d: ReviewDraft) => ReviewDraft): void {
    const next = update(draftRef.current)
    draftRef.current = next
    setDraftState(next)
    setProblems((p) => (p.length > 0 ? [] : p))
  }

  function begin(kind: ReviewPending): number | null {
    if (busyRef.current !== null) return null
    busyRef.current = kind
    setPending(kind)
    setError(null)
    return tokenRef.current
  }

  function finish(token: number): void {
    if (tokenRef.current === token) {
      busyRef.current = null
      setPending(null)
    }
  }

  /** Applies a validated envelope unless it is stale or older than what is shown for the same job. */
  function apply(env: ReviewEnvelope, token: number, force = false): boolean {
    if (tokenRef.current !== token) return false
    const cur = envRef.current
    if (!force && cur && cur.job.id === env.job.id && env.job.revision < cur.job.revision) return true
    envRef.current = env
    setEnvelope(env)
    return true
  }

  function stopMonitor(reason: MonitorStop | null): void {
    clearTimer()
    monitorRef.current = null
    setMonitoring(false)
    setMonitorStopped(reason)
  }

  function schedule(token: number, ms: number): void {
    clearTimer()
    timerRef.current = setTimeout(() => {
      timerRef.current = null
      void poll(token)
    }, ms)
  }

  function startMonitor(token: number): void {
    const live = monitorRef.current
    if (live && live.token === token) {
      live.noScheduler = 0
      return
    }
    monitorRef.current = { token, unchanged: 0, failures: 0, noScheduler: 0, started: Date.now() }
    setMonitoring(true)
    setMonitorStopped(null)
    schedule(token, POLL_INITIAL_MS)
  }

  /** After a validated envelope arrived through an explicit action: follow it only if it is really active. */
  function followIfActive(env: ReviewEnvelope, token: number): void {
    if (shouldPoll(env.active)) startMonitor(token)
    else if (monitorRef.current && monitorRef.current.token === token) stopMonitor(null)
    else setMonitorStopped(null)
  }

  async function poll(token: number): Promise<void> {
    const mon = monitorRef.current
    const h = handleRef.current
    if (tokenRef.current !== token || !mon || mon.token !== token || !h) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const r = await client.get(expectedFromHandle(h), ctrl.signal)
    if (abortRef.current === ctrl) abortRef.current = null
    if (tokenRef.current !== token || monitorRef.current !== mon) return
    if (!r.ok) {
      if (r.error.kind === 'aborted') return
      const transient = r.error.kind === 'network' || r.error.kind === 'timeout' || (r.error.kind === 'http' && (r.error.status ?? 0) >= 500)
      if (!transient) {
        // A wrong/unknown job or a mismatching identity is not retried: it is shown.
        setError(r.error)
        stopMonitor('error')
        return
      }
      mon.failures += 1
      if (mon.failures >= POLL_MAX_CONSECUTIVE_FAILURES) {
        setError(r.error)
        stopMonitor('connection')
        return
      }
      schedule(token, Math.min(POLL_FAILURE_BASE_MS * 2 ** (mon.failures - 1), POLL_FAILURE_MAX_MS))
      return
    }
    mon.failures = 0
    const env = r.value
    const prevRevision = envRef.current && envRef.current.job.id === env.job.id ? envRef.current.job.revision : -1
    apply(env, token)
    if (!shouldPoll(env.active)) {
      stopMonitor(null)
      return
    }
    if (env.active.scheduler) mon.noScheduler = 0
    else mon.noScheduler += 1
    if (mon.noScheduler >= POLL_MAX_NO_SCHEDULER) {
      stopMonitor('no-scheduler')
      return
    }
    if (Date.now() - mon.started > POLL_MAX_DURATION_MS) {
      stopMonitor('time-limit')
      return
    }
    mon.unchanged = env.job.revision !== prevRevision ? 0 : mon.unchanged + 1
    schedule(token, Math.min(Math.round(POLL_INITIAL_MS * 1.5 ** mon.unchanged), POLL_MAX_MS))
  }

  async function createReview(kind: 'paid' | 'private' = 'paid'): Promise<boolean> {
    if (busyRef.current !== null) return false
    setProblems([])
    if (handleStatusRef.current === 'corrupt') {
      setProblems([{ code: 'handle-corrupt' }])
      return false
    }
    if (!client.configured) {
      setProblems([{ code: 'not-configured' }])
      return false
    }
    // A new job: stop following any previous one (its server work continues untouched).
    invalidate()
    setSendOutcome(null)
    const token = begin('create')
    if (token === null) return false
    const prepared = await prepareReview(draftRef.current)
    if (tokenRef.current !== token) return false
    if (!prepared.ok) {
      setProblems(prepared.problems)
      finish(token)
      return false
    }
    // Assisted review is gated on fresh readiness: nothing is sent while it is not available. A private save is
    // not: readiness describes room for NEW saves, but the same request may already be committed on the server
    // (its acknowledgement lost, or an earlier attempt interrupted), and the server then completes it without
    // new storage. So the explicit Save always reaches the server, which alone decides; a refusal arrives as the
    // server's own storage message and the draft stays intact.
    if (kind === 'paid') {
      const gate = await checkReviewReadiness()
      noteGate(gate)
      if (tokenRef.current !== token) return false
      if (gate !== 'available') {
        setProblems([{ code: gate === 'unavailable' ? 'review-unavailable' : 'review-unknown' }])
        finish(token)
        return false
      }
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const r = await client.create(prepared, ctrl.signal, kind === 'private' ? { intent: 'private-save' } : undefined)
    if (tokenRef.current !== token) return false
    abortRef.current = null
    if (!r.ok) {
      if (r.error.kind !== 'aborted') setError(r.error)
      if (classifySendFailure(r.error) === 'uncertain') setSendOutcome({ step: 'create', kind: 'uncertain', error: r.error })
      finish(token)
      return false
    }
    const h = handleFromEnvelope(r.value)
    // Private save: add to the local list FIRST (it carries the legacy handle that the next line overwrites).
    // Assisted review never touches the list.
    let addedToList = false
    if (kind === 'private') {
      const added = addPrivateHandle(h, storage)
      addedToList = added.ok
      setPrivateListNote(!added.ok ? 'not-saved' : added.trimmed > 0 ? 'trimmed' : null)
    }
    // On a connected page an assisted review may already be retained in the single handle slot. A private save
    // has its own per-job list entry above, so it must not replace that handle. On the private-only page there is
    // no assisted review and the slot keeps its earlier behavior.
    const keepAssistedHandle = kind === 'private' && readRuntimeConfig()?.review === 'same-origin'
    const saved = keepAssistedHandle ? addedToList : saveHandle(h, storage === undefined ? undefined : storage)
    if (kind === 'private') setPrivateList(loadPrivateList(storage))
    handleRef.current = h
    setHandleLoad({ status: 'ok', handle: h })
    setHandleNotSaved(!saved)
    apply(r.value, token, true)
    setMonitorStopped(null)
    finish(token)
    followIfActive(r.value, token)
    return true
  }

  async function reviewDocuments(options: { onReady?: (jobId: string) => void } = {}): Promise<boolean> {
    // Same guard order as createReview: a second click while busy must not invalidate the first.
    if (busyRef.current !== null) return false
    setProblems([])
    if (handleStatusRef.current === 'corrupt') {
      setProblems([{ code: 'handle-corrupt' }])
      return false
    }
    if (!client.configured) {
      setProblems([{ code: 'not-configured' }])
      return false
    }
    // What is retained NOW (before invalidate() forgets the monitor) decides revision linkage.
    const previousEnvelope = envRef.current
    const previousHandle = handleRef.current
    const wantLink = linkRef.current
    invalidate()
    setSendOutcome(null)
    const token = begin('create')
    if (token === null) return false
    const prepared = await prepareReview(draftRef.current)
    if (tokenRef.current !== token) return false
    if (!prepared.ok) {
      setProblems(prepared.problems)
      finish(token)
      return false
    }
    const gate = await checkReviewReadiness()
    noteGate(gate)
    if (tokenRef.current !== token) return false
    if (gate !== 'available') {
      setProblems([{ code: gate === 'unavailable' ? 'review-unavailable' : 'review-unknown' }])
      finish(token)
      return false
    }
    let toSend = prepared
    // A saved private dossier is never the "previous review" of an assisted one (the gateway refuses it too).
    const isPrivateId = (id: string) => privateList.entries.some((e) => !e.legacy && e.handle.jobId === id)
    const previousIsPrivate = (previousHandle !== null && isPrivateId(previousHandle.jobId)) || (previousEnvelope !== null && isPrivateId(previousEnvelope.job.id))
    if (wantLink && !previousIsPrivate && (previousEnvelope !== null || previousHandle !== null)) {
      const previousJobId = choosePreviousJobId(prepared, previousEnvelope, previousHandle)
      if (previousJobId !== undefined) toSend = withPreviousJobId(prepared, previousJobId)
    }
    const createCtrl = new AbortController()
    abortRef.current = createCtrl
    const created = await client.create(toSend, createCtrl.signal)
    if (tokenRef.current !== token) return false
    abortRef.current = null
    if (!created.ok) {
      if (created.error.kind !== 'aborted') setError(created.error)
      if (classifySendFailure(created.error) === 'uncertain') setSendOutcome({ step: 'create', kind: 'uncertain', error: created.error })
      finish(token)
      return false
    }
    const h = handleFromEnvelope(created.value)
    const saved = saveHandle(h, storage === undefined ? undefined : storage)
    handleRef.current = h
    setHandleLoad({ status: 'ok', handle: h })
    setHandleNotSaved(!saved)
    apply(created.value, token, true)
    setMonitorStopped(null)
    if (options.onReady) options.onReady(created.value.job.id)
    // Start ONLY a pristine queued job. Anything already in progress / finished / unknown is shown as is.
    if (!canStartFresh(created.value)) {
      finish(token)
      followIfActive(created.value, token)
      return true
    }
    // Still the same action and the same token: the busy guard is held across create + run.
    busyRef.current = 'run'
    setPending('run')
    const runCtrl = new AbortController()
    abortRef.current = runCtrl
    const started = await client.run(expectedFromHandle(h), runCtrl.signal)
    if (tokenRef.current !== token) return true
    abortRef.current = null
    finish(token)
    if (!started.ok) {
      // The documents are on this server (the create succeeded). The start was refused or its outcome is
      // unknown: say which, keep the draft, and do not retry. The general error slot is left empty so no
      // generic "try again" / "nothing was sent" wording is shown for this case.
      const kind = classifySendFailure(started.error)
      if (kind !== null) setSendOutcome({ step: 'run', kind, jobId: h.jobId, error: started.error })
      return true
    }
    apply(started.value, token)
    followIfActive(started.value, token)
    return true
  }

  async function act(kind: 'run' | 'resume' | 'cancel'): Promise<void> {
    const h = handleRef.current
    if (!h) return
    // A start whose outcome is unknown must be checked (read-only GET) before another start is allowed.
    if (kind === 'run' && outcomeRef.current !== null && outcomeRef.current.step === 'run' && outcomeRef.current.kind === 'uncertain') return
    const token = begin(kind)
    if (token === null) return
    // Paid readiness gates only a start or resume (the scheduler spends); cancel stays independent of it.
    // Fresh at click time, on gateway pages only (the check answers 'available' without a request elsewhere).
    // A refusal sends nothing and is not remembered: the next click or "Retry availability" asks again.
    if (kind !== 'cancel' && gatewayPage) {
      const gate = await checkReviewReadiness()
      noteGate(gate)
      if (tokenRef.current !== token) return
      if (gate !== 'available') {
        finish(token)
        return
      }
    }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const r = await client[kind](expectedFromHandle(h), ctrl.signal)
    if (tokenRef.current !== token) return
    abortRef.current = null
    finish(token)
    if (!r.ok) {
      if (r.error.kind === 'cancel-acknowledged') {
        // The server applied the cancellation but could not return the review view. Report that as such (the
        // screen renders it as a status, not as a failure) and stop following: a read would fail the same way.
        // The envelope held here is NOT edited: it stays exactly what the server last returned.
        setError(r.error)
        stopMonitor(null)
        return
      }
      if (kind === 'run' && classifySendFailure(r.error) === 'uncertain') {
        // The answer to this (re)start was lost: the review may have started. Require another explicit check.
        setSendOutcome({ step: 'run', kind: 'uncertain', jobId: h.jobId, error: r.error })
        return
      }
      if (r.error.kind !== 'aborted') setError(r.error)
      return
    }
    setSendOutcome(null)
    apply(r.value, token)
    followIfActive(r.value, token)
  }

  async function reconnect(): Promise<void> {
    const h = handleRef.current
    if (!h || busyRef.current !== null) return
    invalidate()
    const token = begin('refresh')
    if (token === null) return
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const r = await client.get(expectedFromHandle(h), ctrl.signal)
    if (tokenRef.current !== token) return
    abortRef.current = null
    finish(token)
    if (!r.ok) {
      if (r.error.kind !== 'aborted') setError(r.error)
      return
    }
    apply(r.value, token, true)
    setMonitorStopped(null)
    // An unknown start outcome is settled by this explicit read: the job either shows progress (the start took
    // effect) or the server confirms it is still pristine and idle, so one explicit Start may be offered again.
    // Nothing is started or re-sent here.
    const env = r.value
    setSendOutcome((o) => (o !== null && o.step === 'run' && o.kind === 'uncertain' && o.jobId === env.job.id ? null : o))
    followIfActive(r.value, token)
  }

  async function openPrivateSaved(jobId: string): Promise<PrivateOpenResult> {
    if (busyRef.current !== null) return { ok: false, reason: 'busy' }
    // The handle comes from storage as it is now and passed the stored-handle schema. A bare id is never used.
    const h = findPrivateHandle(jobId, storage)
    if (h === null) {
      refreshPrivateList()
      return { ok: false, reason: 'local' }
    }
    invalidate()
    const token = begin('refresh')
    if (token === null) return { ok: false, reason: 'busy' }
    const ctrl = new AbortController()
    abortRef.current = ctrl
    const r = await client.get(expectedFromHandle(h), ctrl.signal)
    if (tokenRef.current !== token) return { ok: false, reason: 'busy' }
    abortRef.current = null
    finish(token)
    if (!r.ok) {
      // The failure belongs to this entry only: it is returned, not put in the shared error slot.
      const e = r.error
      if (e.kind === 'http' && (e.status === 404 || e.code === 'job-not-found')) return { ok: false, reason: 'missing' }
      if (e.kind === 'http' && (e.status === 401 || e.status === 403)) return { ok: false, reason: 'denied' }
      if (e.kind === 'identity-mismatch' || e.kind === 'invalid-response') return { ok: false, reason: 'mismatch' }
      if (e.kind === 'network' || e.kind === 'timeout') return { ok: false, reason: 'network' }
      return { ok: false, reason: 'other' }
    }
    // In memory only: "Try opening it again" on the private screen follows the entry just opened. The stored
    // single handle and the list are not written by a read.
    handleRef.current = h
    setHandleLoad({ status: 'ok', handle: h })
    apply(r.value, token, true)
    setMonitorStopped(null)
    followIfActive(r.value, token)
    return { ok: true }
  }

  function disconnect(): void {
    invalidate()
    setMonitorStopped(null)
  }

  function discardHandle(): void {
    invalidate()
    clearHandle(storage === undefined ? undefined : storage)
    handleRef.current = null
    envRef.current = null
    setEnvelope(null)
    setError(null)
    setHandleNotSaved(false)
    setMonitorStopped(null)
    setSendOutcome(null)
    setLinkPrevious(false)
    setHandleLoad({ status: 'none' })
  }

  // ── S9d: local retention ───────────────────────────────────────────────────

  async function refreshSnapshots(): Promise<void> {
    const tok = ++listTokenRef.current
    const listing = await listReviewSnapshots(storage)
    if (!mountedRef.current || listTokenRef.current !== tok) return
    setSnapshotListing(listing)
  }

  /** Saves the envelope as observed at the moment of the click. Local only; no network, no job action. */
  async function saveSnapshot(): Promise<void> {
    const env = envRef.current
    if (env === null || saveBusyRef.current) return
    saveBusyRef.current = true
    const tok = ++saveTokenRef.current
    setSnapshotStatus({ kind: 'saving' })
    // SM5c: the original PDF bytes of the sources that have them are read (read-only GET, verified) and kept
    // with the saved copy. A source whose bytes cannot be obtained is reported at the end; the saved text and
    // semantic records never depend on it.
    let originals: Record<string, OriginalState> | undefined
    if (mediaDocuments(env.input.dossier.documents).length > 0) {
      try {
        originals = await collectOriginals(env, originalFetcher)
      } catch {
        originals = {}
      }
      if (!mountedRef.current || saveTokenRef.current !== tok) {
        if (saveTokenRef.current === tok) saveBusyRef.current = false
        return
      }
    }
    let result: Awaited<ReturnType<typeof saveReviewSnapshot>>
    try {
      result = await saveReviewSnapshot(env, storage, undefined, originals, () => mountedRef.current && saveTokenRef.current === tok)
    } catch {
      result = { ok: false, error: 'write-failed' }
    }
    if (saveTokenRef.current === tok) saveBusyRef.current = false
    if (!mountedRef.current || saveTokenRef.current !== tok) return
    if (result.ok) {
      setSnapshotStatus({
        kind: 'saved',
        id: result.id,
        savedAt: result.savedAt,
        state: env.job.state,
        duplicate: result.duplicate,
        ...(result.originals !== undefined ? { originals: result.originals } : {}),
      })
      void refreshSnapshots()
    } else {
      setSnapshotStatus({ kind: 'error', error: result.error })
    }
  }

  function setRetained(record: ReviewSnapshotRecord | null): void {
    retainedRef.current = record
    setRetainedState(record)
  }

  function resetLiveCheck(): void {
    liveTokenRef.current += 1
    if (liveAbortRef.current) liveAbortRef.current.abort()
    liveAbortRef.current = null
    setRetainedLive({ kind: 'idle' })
  }

  /** Opens a retained copy only after full validation; otherwise nothing is shown and the reason is kept. */
  async function openRetained(id: string): Promise<boolean> {
    const tok = ++retainedTokenRef.current
    resetLiveCheck()
    setRetainedError(null)
    const r = await loadReviewSnapshot(id, storage)
    if (!mountedRef.current || retainedTokenRef.current !== tok) return false
    if (!r.ok) {
      setRetained(null)
      setRetainedError(r.code)
      return false
    }
    setRetained(r.record)
    return true
  }

  function closeRetained(): void {
    retainedTokenRef.current += 1
    resetLiveCheck()
    setRetained(null)
    setRetainedError(null)
  }

  /** Explicit GET of the retained job's current state. The retained copy is never replaced or edited. */
  async function checkRetainedLive(): Promise<void> {
    const rec = retainedRef.current
    if (rec === null || !client.configured) return
    if (liveAbortRef.current) return
    const tok = ++liveTokenRef.current
    const ctrl = new AbortController()
    liveAbortRef.current = ctrl
    setRetainedLive({ kind: 'checking' })
    const r = await client.get(expectedFromHandle(handleFromEnvelope(rec.envelope)), ctrl.signal)
    if (liveTokenRef.current !== tok || !mountedRef.current) return
    liveAbortRef.current = null
    if (!r.ok) {
      if (r.error.kind === 'aborted') setRetainedLive({ kind: 'idle' })
      else setRetainedLive({ kind: 'error', error: r.error })
      return
    }
    setRetainedLive({ kind: 'ok', state: r.value.job.state, revision: r.value.job.revision })
  }

  async function deleteSnapshot(id: string): Promise<boolean> {
    setSnapshotNotice(null)
    const r = deleteReviewSnapshot(id, storage)
    if (retainedRef.current !== null && retainedRef.current.id === id) closeRetained()
    if (!r.ok) setSnapshotNotice('delete-failed')
    await refreshSnapshots()
    return r.ok
  }

  function eraseRetained(): boolean {
    // Cancel any save still awaiting (original bytes, hashing, verify): it must not write or restore after this.
    saveTokenRef.current += 1
    saveBusyRef.current = false
    const ok = eraseAllReviewSnapshots(storage)
    // The private list is part of "everything saved here". The device-wide erase already removes its key; this
    // makes the removal explicit and refreshes what is shown.
    clearPrivateList(storage)
    setPrivateListNote(null)
    refreshPrivateList()
    closeRetained()
    setSnapshotNotice(ok ? null : 'erase-failed')
    setSnapshotStatus({ kind: 'idle' })
    void refreshSnapshots()
    return ok
  }

  return {
    configured: client.configured,
    draft,
    setDraft,
    problems,
    handle: handleLoad.status === 'ok' ? handleLoad.handle : null,
    handleProblem: handleLoad.status === 'corrupt' ? 'corrupt' : handleLoad.status === 'unavailable' ? 'unavailable' : null,
    handleNotSaved,
    envelope,
    error,
    pending,
    monitoring,
    monitorStopped,
    sendOutcome,
    availability,
    retryAvailability,
    createReview,
    savePrivateDossier: () => createReview('private'),
    reviewDocuments,
    linkPrevious,
    setLinkPrevious,
    runReview: () => act('run'),
    resumeReview: () => act('resume'),
    cancelReview: () => act('cancel'),
    reconnect,
    disconnect,
    discardHandle,
    privateList,
    handleIsPrivate: isKnownPrivateHandle(handleLoad.status === 'ok' ? handleLoad.handle : null, privateList),
    privateListNote,
    refreshPrivateList,
    openPrivateSaved,
    snapshotListing,
    refreshSnapshots,
    snapshotStatus,
    saveSnapshot,
    retained,
    retainedError,
    openRetained,
    closeRetained,
    retainedLive,
    checkRetainedLive,
    deleteSnapshot,
    eraseRetained,
    snapshotNotice,
  }
}
