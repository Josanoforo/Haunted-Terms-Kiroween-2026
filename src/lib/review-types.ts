/**
 * review-types.ts — K15 S9ab: browser-side types and pure draft helpers for the durable review flow.
 *
 * These types MIRROR the frozen /review-jobs envelope documented in backend/review-http.d.mts and
 * backend/review-jobs.d.mts. They are declared here (not imported) so the browser bundle never
 * references the Node-only backend modules, not even type-only. The server stays authoritative;
 * every response is validated structurally in review-client.ts before it is used.
 *
 * Everything that comes from the server (source text, claims, messages) is UNTRUSTED TEXT.
 * Nothing here is translated: contract text, titles, versions, hashes and ids are literal.
 */

import type { IngestionErrorCode, IngestionResult } from '../types'
import type { PdfExtractionEvidence } from './extraction-types'
import type { VisualCapture, VisualOutcome, VisualStatus } from './visual-source'

// ─── Server envelope (mirror) ────────────────────────────────────────────────

export type ReviewStrategy = 'baseline' | 'coordinated' | 'recursive' | 'adviser-executor'

export const REVIEW_TASK_STATES = [
  'queued',
  'running',
  'completed',
  'partial',
  'failed',
  'cancelled',
  'outcome-unknown',
] as const
export type ReviewTaskState = (typeof REVIEW_TASK_STATES)[number]

export interface ReviewTaskError {
  readonly code: string
  readonly message: string
  /** false: the provider may have completed the work. */
  readonly outcomeKnown: boolean
}

export interface ReviewTaskView {
  readonly id: string
  readonly kind: string
  readonly dependsOn: readonly string[]
  readonly sideEffect: 'local' | 'provider'
  readonly state: ReviewTaskState
  /** Retained output (completed/partial). Untrusted JSON. */
  readonly result?: unknown
  /** Useful output retained from a failed / outcome-unknown task. Untrusted JSON. */
  readonly partialResult?: unknown
  readonly error?: ReviewTaskError
  readonly interrupted?: boolean
  readonly blockedBy?: readonly string[]
}

export interface ReviewJobView {
  readonly id: string
  readonly identity: string
  readonly state: ReviewTaskState
  readonly tasks: readonly ReviewTaskView[]
  readonly conditions: readonly string[]
  readonly cancelRequested: boolean
  readonly strategy: string
  readonly procedureVersion: string
  readonly revision: number
  readonly semanticAssurance: 'none'
  /** SM3: retained blind-review status as the job reported it. Absent on envelopes from older servers (read as "not recorded"). Untrusted JSON. */
  readonly blindReview?: unknown
  readonly procedures?: { readonly status: string; readonly code?: string }
  readonly stoppingReasons?: readonly { readonly taskId: string; readonly reason: string }[]
  /**
   * K16.1: retained investigation record (admitted work, settled alternatives, specialist outcomes, optional
   * requests). Absent on envelopes from older servers / saved copies (read as "not recorded"). Untrusted JSON.
   */
  readonly investigations?: unknown
  /**
   * K16.4a/4c: what THIS job did with an explicitly linked earlier review (candidate dispositions, pending
   * earlier work, fresh vs reused work). Absent on older envelopes. Untrusted JSON.
   */
  readonly revisionExecution?: unknown
}

export interface ReviewInputDocument {
  readonly id: string
  readonly title: string
  readonly text: string
  readonly version: string
  readonly hash: string
  readonly length: number
  readonly provenance?: unknown
  /** SM5a: the original visual bytes record WITHOUT its bytes (the bytes stay in the server's durable job input). */
  readonly media?: ReviewMediaPublic
  /** SM5b: identities a stage result cites to reference pages of the original (never bytes). Present with `media`. */
  readonly pageEvidence?: {
    readonly policy: string
    readonly referenceKind: string
    readonly documentId: string
    readonly version: string
    readonly hash: string
    readonly mediaIdentity: string
    readonly bytesSha256: string
    readonly pageCount: number
    readonly pageMetadata: string
  }
}

/** Mirror of backend/source-media.mjs publicMedia(). Untrusted until verifyEnvelope has recomputed its identity. */
export interface ReviewMediaPublic {
  readonly schema: string
  readonly kind: string
  readonly mediaType: string
  readonly bytesSha256: string
  readonly byteLength: number
  readonly route: string
  readonly pageCount: number
  readonly pages: readonly unknown[]
  readonly scan?: { readonly pageObjects: number }
  readonly coverage?: { readonly pagesSupplied: number; readonly pagesTotal: number; readonly complete: boolean }
  readonly textBinding: { readonly documentHash: string; readonly extractor: { readonly name: string; readonly version: string } | null; readonly relation: string }
  readonly identity: string
  readonly retention?: { readonly dataIncluded: false }
}

export interface ReviewInputView {
  readonly id: string
  readonly identity: string
  readonly strategy: string
  readonly dossier: {
    readonly identity: string
    readonly documents: readonly ReviewInputDocument[]
  }
  readonly context?: unknown
}

export interface ReviewActive {
  /** A scheduler started through the HTTP layer is still running in the server process. */
  readonly scheduler: boolean
  readonly schedulerScope: 'this-process'
  readonly action: 'run' | 'resume' | null
  readonly since: string | null
  readonly runningTaskIds: readonly string[]
  readonly cancelRequested: boolean
  readonly lastFailure?: { readonly action: string; readonly code: string; readonly at: string }
}

export interface ReviewEnvelope {
  readonly job: ReviewJobView
  readonly input: ReviewInputView
  /** An OBJECT. Never use its truthiness as a polling condition: see shouldPoll(). */
  readonly active: ReviewActive
  readonly changeImpact?: unknown
  /**
   * K16.3: revision candidates / reuse decision of the explicitly linked previous job (PublicRevision). Absent on
   * envelopes from older servers and saved copies: that is "not recorded", never "no earlier review". Untrusted JSON.
   */
  readonly revision?: unknown
  /** K16.4a: relation between the committed revision record, the plan frozen in the job and this job. Untrusted JSON. */
  readonly revisionRelation?: unknown
}

// ─── Create request (what the browser sends) ─────────────────────────────────

export interface ReviewCreateDocument {
  id: string
  title: string
  text: string
  /** Omitted when the user left it blank (the server then uses the content hash). */
  version?: string
  provenance?: Record<string, unknown>
  hash: string
  /** SM5a: original PDF bytes as separate evidence; only when retained, within limits and the text is unedited. */
  media?: VisualCapture
}

export interface ReviewCreateRequest {
  documents: ReviewCreateDocument[]
  /** Absent unless the user filled at least one context field. */
  context?: ReviewContext
  /** Only when the user asked for a revision AND the sources/context really changed (see choosePreviousJobId). */
  previousJobId?: string
}

export interface ReviewContext {
  schema: 'ht-review-context/1'
  knownFacts?: { partyType?: string; country?: string; usage?: string }
  explanation?: string
}

/** What a validated response must match (identity the browser itself holds). */
export interface ExpectedDocument {
  id: string
  /** Not retained by the local handle, so only checked when known (right after create). */
  title?: string
  text?: string
  hash: string
  length: number
  /** The version the user typed; undefined means "the server derives it from the hash". */
  version?: string
  /** Version as retained by an earlier handle (always concrete). */
  retainedVersion?: string
  /** The provenance we sent; compared by stable JSON when provided. */
  provenance?: Record<string, unknown>
  checkProvenance?: boolean
  /**
   * SM5a. 'absent': no original visual bytes were sent, the server record must have none. An object: the
   * record must match this identity, byte hash, byte length and page count. Undefined: not checked here.
   */
  media?: 'absent' | { identity: string; bytesSha256: string; byteLength: number; pageCount: number }
  /** Media identity retained by an earlier handle (null = that job had no original visual bytes). */
  retainedMediaIdentity?: string | null
}

export interface ExpectedIdentity {
  jobId: string
  /** Known on reconnect (from the handle); unknown right after create. */
  inputIdentity?: string
  dossierIdentity?: string
  documents: ExpectedDocument[]
  /** When defined, input.context must stable-equal this; when 'absent', it must be absent. */
  context?: ReviewContext | 'absent'
  checkContext: boolean
}

// ─── Retained local job handle (no contract text) ────────────────────────────

export const REVIEW_HANDLE_SCHEMA = 'ht-review-handle/1'
export const REVIEW_HANDLE_KEY = 'haunted-terms:review-job-handle/1'

export interface ReviewJobHandle {
  readonly schema: typeof REVIEW_HANDLE_SCHEMA
  readonly jobId: string
  readonly inputIdentity: string
  readonly dossierIdentity: string
  readonly documents: readonly {
    readonly id: string
    readonly hash: string
    readonly length: number
    readonly version: string
    /** SM5a: identity of the original visual bytes of this source; absent when the job had none. */
    readonly mediaIdentity?: string
  }[]
  readonly savedAt: string
}

export type HandleLoad =
  | { status: 'none' }
  | { status: 'ok'; handle: ReviewJobHandle }
  | { status: 'corrupt' }
  | { status: 'unavailable' }

// ─── Client errors ───────────────────────────────────────────────────────────

export type ReviewClientErrorKind =
  | 'not-configured' // no backend endpoint configured in this build
  | 'network' // the request could not be made / was rejected before an HTTP answer
  | 'timeout' // the client timer fired
  | 'aborted' // the caller cancelled (not shown to the user)
  | 'http' // the server answered with a non-2xx status
  | 'invalid-response' // 2xx but the body is not the frozen envelope
  | 'identity-mismatch' // the envelope disagrees with the identity the browser holds
  /**
   * The server APPLIED the cancellation but could not build the review view afterwards (for example a damaged
   * private lineage record). The cancellation is real; the view and the lineage are separately unavailable.
   */
  | 'cancel-acknowledged'

/** What the server said when it applied a cancellation but could not return the review view (`ReviewClientError.ack`). */
export interface CancelAcknowledgement {
  readonly jobId: string
  /** Always true here: the cancellation was recorded by the server. */
  readonly cancelRequested: true
  /** The job state the server reported at that moment, when it said one (literal; not translated). */
  readonly jobState?: string
  /** Which part could not be built: the private lineage record, the job record, or something not identified. */
  readonly unavailable: { readonly part: 'lineage' | 'job-record' | 'unknown'; readonly code: string }
}

export interface ReviewClientError {
  readonly kind: ReviewClientErrorKind
  readonly status?: number
  /** Sanitised server error name (e.g. "job-not-found"), when the server sent one. */
  readonly code?: string
  /** Server-provided bilingual message (untrusted text), when present and well-formed. */
  readonly message?: { readonly es: string; readonly en: string }
  /** Which check failed, for identity-mismatch / invalid-response. */
  readonly detail?: string
  /** For 'cancel-acknowledged': the applied cancellation and what could not be read afterwards. */
  readonly ack?: CancelAcknowledgement
}

export type ReviewResult<T> = { ok: true; value: T } | { ok: false; error: ReviewClientError }

// ─── Draft (kept in memory, local until the explicit review action) ──────────

export type DraftOrigin =
  | { kind: 'paste' }
  | {
      kind: 'file'
      fileName: string
      /** SHA-256 of the text exactly as ingested; used to detect a later edit. */
      importedHash: string
      extraction?: PdfExtractionEvidence
      /**
       * SM5a: original visual evidence of the imported PDF (retained bytes with page evidence, or an explicit
       * unavailable reason). Held in memory with the draft only. Applies to the text as imported: once the
       * text is edited it is detached and never presented as the source of the edited text.
       */
      visual?: VisualOutcome
    }

export interface DraftSource {
  /** Stable, distinct, never reused within a draft. Language independent. */
  readonly id: string
  title: string
  /** Free version label; blank = not supplied (server derives it from the hash). */
  version: string
  text: string
  /** Included in the review when true. Excluded sources stay in the draft, never dropped silently. */
  included: boolean
  origin: DraftOrigin
}

export interface DraftImportIssue {
  readonly key: string
  readonly name: string
  readonly code: IngestionErrorCode | 'READ_ERROR'
}

export type PartyType = '' | 'personal' | 'organization' | 'other'

export interface ContextDraft {
  partyType: PartyType
  country: string
  usage: string
  explanation: string
}

export interface ReviewDraft {
  sources: DraftSource[]
  activeId: string | null
  nextSeq: number
  context: ContextDraft
  issues: DraftImportIssue[]
  composerTitle: string
  composerText: string
}

export function emptyContextDraft(): ContextDraft {
  return { partyType: '', country: '', usage: '', explanation: '' }
}

export function emptyDraft(): ReviewDraft {
  return {
    sources: [],
    activeId: null,
    nextSeq: 1,
    context: emptyContextDraft(),
    issues: [],
    composerTitle: '',
    composerText: '',
  }
}

/**
 * Pure: add an ingestion outcome to the draft. A failure becomes a per-source issue and leaves every
 * other source untouched. A success keeps the EXACT canonical text and provenance the ingestion
 * returned (no re-normalising here). `name` is the file name, or '' for pasted text.
 */
export function addIngestedSource(
  draft: ReviewDraft,
  result: IngestionResult,
  name: string,
  titleOverride: string,
): ReviewDraft {
  if (!result.ok) {
    const issue: DraftImportIssue = {
      key: `issue-${draft.nextSeq}-${draft.issues.length}`,
      name,
      code: result.errorCode,
    }
    return { ...draft, nextSeq: draft.nextSeq + 1, issues: [...draft.issues, issue] }
  }
  const id = `src-${draft.nextSeq}`
  const title = (titleOverride.trim() || result.doc.label.trim() || id).slice(0, 300)
  const origin: DraftOrigin =
    result.doc.sourceKind === 'file'
      ? {
          kind: 'file',
          fileName: name || result.doc.label,
          importedHash: result.doc.hash,
          ...(result.extraction ? { extraction: result.extraction } : {}),
          ...(result.visual ? { visual: result.visual } : {}),
        }
      : { kind: 'paste' }
  const source: DraftSource = { id, title, version: '', text: result.doc.text, included: true, origin }
  return { ...draft, nextSeq: draft.nextSeq + 1, sources: [...draft.sources, source], activeId: id }
}

/**
 * SM5a: the concise status of a source's original visual evidence, as known at the draft. `textEdited`
 * (the current text hash differs from the imported hash) detaches it: edited text is never presented as
 * being exactly what the original PDF shows. Review-time limits (total budget, request size) are decided
 * when the review is prepared and are recorded in the sent provenance (`originalVisual`).
 */
export function visualStatusOf(origin: DraftOrigin, textEdited: boolean): VisualStatus {
  if (origin.kind !== 'file' || origin.visual === undefined) return { status: 'none' }
  if (textEdited) return { status: 'detached-text-edited' }
  const v = origin.visual
  return v.status === 'retained'
    ? { status: 'retained', pageCount: v.capture.pageCount }
    : { status: 'unavailable', reason: v.reason }
}

export function updateDraftSource(draft: ReviewDraft, id: string, patch: Partial<Pick<DraftSource, 'title' | 'version' | 'text' | 'included'>>): ReviewDraft {
  return { ...draft, sources: draft.sources.map((s) => (s.id === id ? { ...s, ...patch } : s)) }
}

export function removeDraftSource(draft: ReviewDraft, id: string): ReviewDraft {
  const sources = draft.sources.filter((s) => s.id !== id)
  const activeId = draft.activeId === id ? (sources.length > 0 ? sources[0].id : null) : draft.activeId
  return { ...draft, sources, activeId }
}

export function dismissDraftIssue(draft: ReviewDraft, key: string): ReviewDraft {
  return { ...draft, issues: draft.issues.filter((i) => i.key !== key) }
}

// ─── Draft validation problems (local, before anything is sent) ──────────────

export type ReviewProblemCode =
  | 'no-sources'
  | 'too-many-sources'
  | 'blank-text'
  | 'invalid-title'
  | 'invalid-version'
  | 'text-too-long'
  | 'total-too-long'
  | 'body-too-large'
  | 'invalid-context'
  | 'handle-corrupt'
  | 'not-configured'
  | 'review-unavailable'
  | 'review-unknown'
  | 'private-unavailable'
  | 'private-unknown'

export interface ReviewProblem {
  readonly code: ReviewProblemCode
  readonly sourceId?: string
}

// ─── Polling policy ──────────────────────────────────────────────────────────

/**
 * Poll only while a scheduler is actually active in the server process, or tasks are actually
 * running. `active` is an object: its truthiness says nothing. A queued job with no scheduler needs
 * an explicit run/resume and is never polled.
 */
export function shouldPoll(active: ReviewActive): boolean {
  return active.scheduler === true || active.runningTaskIds.length > 0
}

/**
 * A pristine job that nothing is running and that was never started: every task queued, no scheduler,
 * nothing running, no cancel intent. Only such a job may be started by the single "Review documents"
 * click; a job that already has any retained progress (attached by identical input) is shown, never
 * re-run automatically.
 */
export function canStartFresh(env: ReviewEnvelope): boolean {
  const tasks = env.job.tasks
  return (
    tasks.length > 0 &&
    tasks.every((t) => t.state === 'queued') &&
    env.job.cancelRequested !== true &&
    env.active.cancelRequested !== true &&
    !shouldPoll(env.active)
  )
}
