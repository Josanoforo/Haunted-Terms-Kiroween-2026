/**
 * review-client.ts — K15 S9ab: browser client for the frozen durable review API (/review-jobs).
 *
 * Routes (backend/review-http.mjs):
 *   POST /review-jobs                      create or attach. Never runs a model.
 *   GET  /review-jobs/<id>                 read-only envelope. Never schedules anything.
 *   POST /review-jobs/<id>/run|resume      explicit start (202).
 *   POST /review-jobs/<id>/cancel          explicit cancel intent (200).
 *
 * Boundaries kept here:
 *   - The server chooses model, procedure, folders and credentials. This client sends none of them
 *     (no model, no prompt, no key, no strategy).
 *   - The endpoint comes from the same build setting as the legacy reader (VITE_HT_ANALYSIS_ENDPOINT);
 *     only its ORIGIN is used, so the review routes sit next to the legacy "/" route.
 *   - Every response is checked structurally, then against the identity this browser holds (source
 *     SHA-256, UTF-16 length, version, dossier identity). A mismatch is an explicit error; the client
 *     never silently recomputes a "fresh" truth from what the server said.
 *   - Source text, claims and messages in a response are UNTRUSTED TEXT.
 *   - Only browser crypto (Web Crypto through ./hash). Nothing from node:* is imported.
 */

import { sha256Hex } from './hash'
import { MAX_INPUT_LENGTH } from './ingestion'
import { runtimeReviewEndpoint } from './runtime-config'
import { VISUAL_IDENTITY_TAG, VISUAL_LIMITS, type VisualCapture, type VisualUnavailableReason } from './visual-source'
import {
  REVIEW_HANDLE_KEY,
  REVIEW_HANDLE_SCHEMA,
  REVIEW_TASK_STATES,
  type CancelAcknowledgement,
  type ContextDraft,
  type ExpectedDocument,
  type ExpectedIdentity,
  type HandleLoad,
  type ReviewClientError,
  type ReviewContext,
  type ReviewCreateDocument,
  type ReviewCreateRequest,
  type ReviewDraft,
  type ReviewEnvelope,
  type ReviewJobHandle,
  type ReviewProblem,
  type ReviewResult,
  type DraftSource,
} from './review-types'

// ─── Limits mirrored from backend/config.mjs (REVIEW_HTTP, MAX_CONTRACT_CHARS) ───
// The server stays authoritative; these only let the browser refuse early and honestly.
export const REVIEW_LIMITS = Object.freeze({
  maxDocuments: 32,
  maxTitleChars: 300,
  maxVersionChars: 128,
  maxTotalChars: 600_000,
  /** Server cap is 1_500_000 bytes; keep a margin for headers-free JSON framing. */
  maxBodyBytes: 1_400_000,
  /** Largest extraction-evidence JSON sent as provenance; larger evidence is summarised honestly. */
  maxProvenanceJsonChars: 250_000,
  maxCountryChars: 100,
  maxUsageChars: 300,
  maxExplanationChars: 2000,
})

const SHA256_RE = /^[0-9a-f]{64}$/
const JOB_ID_RE = /^rj_[0-9a-f]{32}$/
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const isStrArray = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr)

/** Sorted-key JSON, so two plain JSON values compare independent of key order. */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map((x) => stableStringify(x)).join(',')}]`
  if (isObj(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

const labelOk = (v: string, max: number): boolean => v.length >= 1 && v.length <= max && v.trim().length > 0 && !CONTROL_RE.test(v)

/** The same newline normalisation the ingestion adapter applies before hashing. */
export function canonicalText(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

// ─── Draft → create request ──────────────────────────────────────────────────

function buildProvenance(s: DraftSource, hash: string): Record<string, unknown> {
  if (s.origin.kind === 'paste') return { sourceKind: 'paste' }
  const base = { sourceKind: 'file', fileName: s.origin.fileName }
  // The text was edited after import: the extraction evidence no longer describes it.
  if (hash !== s.origin.importedHash) return { ...base, editedAfterImport: true }
  const ev = s.origin.extraction
  if (!ev) return base
  const json = JSON.stringify(ev)
  if (json.length <= REVIEW_LIMITS.maxProvenanceJsonChars) {
    return { ...base, extraction: JSON.parse(json) as unknown }
  }
  return {
    ...base,
    extractionSummary: {
      schema: ev.schema,
      extractor: ev.extractor,
      sourceBytesSha256: ev.sourceBytesSha256,
      textLengthUtf16: ev.textLengthUtf16,
      pageCount: ev.pages.length,
      limitations: ev.limitations,
      evidenceOmitted: 'too-large',
    },
  }
}

/**
 * Optional context. A field the user never touched is ABSENT (no assumed personal/company status).
 * Returns undefined when nothing was filled in; the request then carries no `context` key at all.
 */
export function buildContext(c: ContextDraft): { ok: true; context?: ReviewContext } | { ok: false } {
  const country = c.country.trim()
  const usage = c.usage.trim()
  const explanation = c.explanation.trim()
  if (
    country.length > REVIEW_LIMITS.maxCountryChars ||
    usage.length > REVIEW_LIMITS.maxUsageChars ||
    explanation.length > REVIEW_LIMITS.maxExplanationChars
  ) {
    return { ok: false }
  }
  const knownFacts: { partyType?: string; country?: string; usage?: string } = {}
  if (c.partyType !== '') knownFacts.partyType = c.partyType
  if (country !== '') knownFacts.country = country
  if (usage !== '') knownFacts.usage = usage
  const hasFacts = Object.keys(knownFacts).length > 0
  if (!hasFacts && explanation === '') return { ok: true }
  const context: ReviewContext = { schema: 'ht-review-context/1' }
  if (hasFacts) context.knownFacts = knownFacts
  if (explanation !== '') context.explanation = explanation
  return { ok: true, context }
}

export type PreparedReview =
  | { ok: true; request: ReviewCreateRequest; expected: ExpectedDocument[]; context?: ReviewContext }
  | { ok: false; problems: ReviewProblem[] }

/**
 * Validates the draft locally and builds the exact create request plus the identity the response
 * must match. Nothing is sent. Every included source is either sent or reported as a problem; no
 * source is dropped silently and sources are never concatenated.
 */
export async function prepareReview(draft: ReviewDraft): Promise<PreparedReview> {
  const included = draft.sources.filter((s) => s.included)
  const problems: ReviewProblem[] = []
  if (included.length === 0) problems.push({ code: 'no-sources' })
  if (included.length > REVIEW_LIMITS.maxDocuments) problems.push({ code: 'too-many-sources' })

  let total = 0
  for (const s of included) {
    const text = canonicalText(s.text)
    const title = s.title.trim()
    const version = s.version.trim()
    if (!labelOk(title, REVIEW_LIMITS.maxTitleChars)) problems.push({ code: 'invalid-title', sourceId: s.id })
    if (version !== '' && !labelOk(version, REVIEW_LIMITS.maxVersionChars)) problems.push({ code: 'invalid-version', sourceId: s.id })
    if (text.trim().length === 0) problems.push({ code: 'blank-text', sourceId: s.id })
    if (text.length > MAX_INPUT_LENGTH) problems.push({ code: 'text-too-long', sourceId: s.id })
    total += text.length
  }
  if (total > REVIEW_LIMITS.maxTotalChars) problems.push({ code: 'total-too-long' })

  const ctx = buildContext(draft.context)
  if (!ctx.ok) problems.push({ code: 'invalid-context' })
  if (problems.length > 0 || !ctx.ok) return { ok: false, problems }

  const hashes: string[] = []
  for (const s of included) hashes.push(await sha256Hex(canonicalText(s.text)))
  const baseProvenance = included.map((s, i) => buildProvenance(s, hashes[i]))

  // SM5a: decide, per source, whether its original visual bytes accompany the request. The canonical text
  // is always sent; a source whose visual evidence cannot be supplied stays text-only with an explicit,
  // attributable status (never silently dropped, never claimed retained).
  const plans = await planVisual(included, hashes)
  const assemble = (): { request: ReviewCreateRequest; expected: ExpectedDocument[] } => {
    const documents: ReviewCreateDocument[] = []
    const expected: ExpectedDocument[] = []
    included.forEach((s, i) => {
      const text = canonicalText(s.text)
      const hash = hashes[i]
      const title = s.title.trim()
      const version = s.version.trim()
      const plan = plans[i]
      const provenance = withVisualRecord(baseProvenance[i], plan)
      documents.push({
        id: s.id,
        title,
        text,
        hash,
        ...(version !== '' ? { version } : {}),
        provenance,
        ...(plan.kind === 'retained' ? { media: plan.capture } : {}),
      })
      expected.push({
        id: s.id,
        title,
        text,
        hash,
        length: text.length,
        ...(version !== '' ? { version } : {}),
        provenance,
        checkProvenance: true,
        media: plan.kind === 'retained' ? { identity: plan.identity, bytesSha256: plan.capture.bytesSha256, byteLength: plan.capture.byteLength, pageCount: plan.capture.pageCount } : 'absent',
      })
    })
    return { request: { documents, ...(ctx.context ? { context: ctx.context } : {}) }, expected }
  }

  // Early admission, same formula as the server: drop visual evidence from the LAST retained source until
  // text + visual fit one provider request. The server and the provider adapter re-check authoritatively.
  for (;;) {
    const retained = plans.map((p, i) => (p.kind === 'retained' ? i : -1)).filter((i) => i >= 0)
    if (retained.length === 0) break
    let text = 0
    let b64 = 0
    included.forEach((s, i) => {
      text += new TextEncoder().encode(canonicalText(s.text)).length + JSON.stringify(baseProvenance[i]).length + 200
      const p = plans[i]
      if (p.kind === 'retained') b64 += p.capture.dataBase64.length
    })
    if (Math.ceil(text * VISUAL_LIMITS.wireEscapeFactor) + b64 + VISUAL_LIMITS.wireSlackBytes <= VISUAL_LIMITS.maxWireBytes) break
    plans[retained[retained.length - 1]] = { kind: 'unavailable', reason: 'request-too-large', ...unavailableFacts(plans[retained[retained.length - 1]]) }
  }

  let built = assemble()
  if (new TextEncoder().encode(JSON.stringify(built.request)).length > REVIEW_LIMITS.maxBodyBytes) {
    // Still too large with visual evidence: send every source as text only (honestly marked), then re-check.
    for (let i = 0; i < plans.length; i += 1) {
      const p = plans[i]
      if (p.kind === 'retained') plans[i] = { kind: 'unavailable', reason: 'request-too-large', ...unavailableFacts(p) }
    }
    built = assemble()
    if (new TextEncoder().encode(JSON.stringify(built.request)).length > REVIEW_LIMITS.maxBodyBytes) {
      return { ok: false, problems: [{ code: 'body-too-large' }] }
    }
  }
  return { ok: true, request: built.request, expected: built.expected, ...(ctx.context ? { context: ctx.context } : {}) }
}

// ─── Original visual evidence plan (SM5a) ────────────────────────────────────

type VisualPlan =
  | { kind: 'none' } // paste or .txt: there are no original visual bytes (provenance is unchanged)
  | { kind: 'retained'; capture: VisualCapture; identity: string }
  | { kind: 'unavailable'; reason: VisualUnavailableReason; bytesSha256?: string; byteLength?: number; pageCount?: number }
  | { kind: 'detached'; bytesSha256?: string; byteLength?: number; pageCount?: number }

function unavailableFacts(p: VisualPlan): { bytesSha256?: string; byteLength?: number; pageCount?: number } {
  if (p.kind === 'retained') return { bytesSha256: p.capture.bytesSha256, byteLength: p.capture.byteLength, pageCount: p.capture.pageCount }
  if (p.kind === 'unavailable' || p.kind === 'detached') {
    return {
      ...(p.bytesSha256 !== undefined ? { bytesSha256: p.bytesSha256 } : {}),
      ...(p.byteLength !== undefined ? { byteLength: p.byteLength } : {}),
      ...(p.pageCount !== undefined ? { pageCount: p.pageCount } : {}),
    }
  }
  return {}
}

/** Identity of an original-bytes record from its public fields (same formula as backend/source-media.mjs). */
export async function mediaIdentityOf(m: {
  kind: string
  route: string
  bytesSha256: string
  byteLength: number
  pageCount: number
  pages: readonly unknown[]
}): Promise<string> {
  return sha256Hex(stableStringify([VISUAL_IDENTITY_TAG, m.kind, m.route, m.bytesSha256, m.byteLength, m.pageCount, m.pages]))
}

/**
 * Pure apart from hashing. Walks the included sources in order. A retained capture is admitted only when
 * the text is exactly as imported (hash unchanged) and the request-wide visual budget still holds.
 */
async function planVisual(included: DraftSource[], hashes: string[]): Promise<VisualPlan[]> {
  const plans: VisualPlan[] = []
  let docs = 0
  let bytes = 0
  let pages = 0
  for (let i = 0; i < included.length; i += 1) {
    const s = included[i]
    if (s.origin.kind !== 'file' || s.origin.visual === undefined) {
      plans.push({ kind: 'none' })
      continue
    }
    const v = s.origin.visual
    const facts = v.status === 'retained'
      ? { bytesSha256: v.capture.bytesSha256, byteLength: v.capture.byteLength, pageCount: v.capture.pageCount }
      : { ...(v.bytesSha256 !== undefined ? { bytesSha256: v.bytesSha256 } : {}), ...(v.byteLength !== undefined ? { byteLength: v.byteLength } : {}), ...(v.pageCount !== undefined ? { pageCount: v.pageCount } : {}) }
    if (hashes[i] !== s.origin.importedHash) {
      plans.push({ kind: 'detached', ...facts })
      continue
    }
    if (v.status === 'unavailable') {
      plans.push({ kind: 'unavailable', reason: v.reason, ...facts })
      continue
    }
    const c = v.capture
    if (
      docs + 1 > VISUAL_LIMITS.maxMediaDocuments ||
      bytes + c.byteLength > VISUAL_LIMITS.maxTotalBytes ||
      pages + c.pageCount > VISUAL_LIMITS.maxTotalPages ||
      c.textBinding.documentHash !== hashes[i]
    ) {
      plans.push({ kind: 'unavailable', reason: 'total-limit', ...facts })
      continue
    }
    docs += 1
    bytes += c.byteLength
    pages += c.pageCount
    const identity = await mediaIdentityOf({ kind: c.kind, route: 'native-pdf', bytesSha256: c.bytesSha256, byteLength: c.byteLength, pageCount: c.pageCount, pages: c.pages })
    plans.push({ kind: 'retained', capture: c, identity })
  }
  return plans
}

/** The provenance the server stores for this source, including what actually happened to its original visual bytes. */
function withVisualRecord(base: Record<string, unknown>, plan: VisualPlan): Record<string, unknown> {
  if (plan.kind === 'none') return base
  if (plan.kind === 'retained') {
    return {
      ...base,
      originalVisual: {
        status: 'retained',
        route: 'native-pdf',
        bytesSha256: plan.capture.bytesSha256,
        byteLength: plan.capture.byteLength,
        pageCount: plan.capture.pageCount,
      },
    }
  }
  if (plan.kind === 'detached') {
    return { ...base, originalVisual: { status: 'detached-text-edited', ...unavailableFacts(plan) } }
  }
  return { ...base, originalVisual: { status: 'unavailable', reason: plan.reason, ...unavailableFacts(plan) } }
}

// ─── Response validation ─────────────────────────────────────────────────────

/**
 * Revision linkage (S9c). Returns the id of the previous job to link, or undefined when the new input is
 * not a meaningful change (identical sources and context attach the existing job; a job is never linked
 * to itself). Pure; reads only what the browser holds.
 *   - With the previous envelope in memory: compares id, title, version, hash of every source in order,
 *     and the context.
 *   - With only the retained handle (no title/context there): links only when a source id, hash,
 *     version or the source count differs; otherwise it cannot tell and does not link.
 */
export function choosePreviousJobId(
  prepared: Extract<PreparedReview, { ok: true }>,
  envelope: ReviewEnvelope | null,
  handle: ReviewJobHandle | null,
): string | undefined {
  const exp = prepared.expected
  if (envelope !== null) {
    const docs = envelope.input.dossier.documents
    let same = docs.length === exp.length
    for (let i = 0; same && i < docs.length; i += 1) {
      const d = docs[i]
      const e = exp[i]
      const version = e.version !== undefined ? e.version : e.hash
      same = d.id === e.id && d.hash === e.hash && d.version === version && (e.title === undefined || d.title === e.title)
      // SM5a: the same text with different original visual bytes is a different input.
      if (same) same = (d.media?.identity ?? null) === (e.media !== undefined && e.media !== 'absent' ? e.media.identity : null)
    }
    if (same) {
      const had = envelope.input.context
      same = prepared.context === undefined ? had === undefined : had !== undefined && stableStringify(had) === stableStringify(prepared.context)
    }
    return same ? undefined : envelope.job.id
  }
  if (handle !== null) {
    let same = handle.documents.length === exp.length
    for (let i = 0; same && i < exp.length; i += 1) {
      const h = handle.documents[i]
      const e = exp[i]
      same = h.id === e.id && h.hash === e.hash && h.version === (e.version !== undefined ? e.version : e.hash)
      if (same) same = (h.mediaIdentity ?? null) === (e.media !== undefined && e.media !== 'absent' ? e.media.identity : null)
    }
    return same ? undefined : handle.jobId
  }
  return undefined
}

/** A copy of the prepared review whose request also carries the previous job id. The sources are untouched. */
export function withPreviousJobId(
  prepared: Extract<PreparedReview, { ok: true }>,
  previousJobId: string,
): Extract<PreparedReview, { ok: true }> {
  return { ...prepared, request: { ...prepared.request, previousJobId } }
}

// ─── Response validation ─────────────────────────────────────────────────────

/**
 * The acknowledgement the server sends when a cancellation was applied but the review view could not be built
 * ({ cancel: { applied: true, cancelRequested: true, jobId, jobState? }, envelope: { available: false, part, error } }).
 * Returns null for anything else (including a normal envelope). The job id must be the one this browser asked
 * about; a mismatch is not treated as an acknowledgement.
 */
export function parseCancelAck(json: unknown, jobId: string): CancelAcknowledgement | null {
  if (!isObj(json) || json.job !== undefined || !isObj(json.cancel) || !isObj(json.envelope)) return null
  const c = json.cancel
  const env = json.envelope
  if (c.applied !== true || c.cancelRequested !== true || c.jobId !== jobId || env.available !== false) return null
  const part = env.part === 'lineage' || env.part === 'job-record' ? env.part : 'unknown'
  const code = isStr(env.error) && /^[a-z0-9-]{1,80}$/.test(env.error) ? env.error : 'unknown'
  return {
    jobId,
    cancelRequested: true,
    ...(isStr(c.jobState) && /^[a-z-]{1,40}$/.test(c.jobState) ? { jobState: c.jobState } : {}),
    unavailable: { part, code },
  }
}

/** Structural check of the frozen envelope. Returns the same object, typed, or null. */
export function parseEnvelope(json: unknown): ReviewEnvelope | null {
  if (!isObj(json)) return null
  const { job, input, active } = json
  if (!isObj(job) || !isObj(input) || !isObj(active)) return null

  if (!isStr(job.id) || !JOB_ID_RE.test(job.id)) return null
  if (!isStr(job.identity) || !SHA256_RE.test(job.identity)) return null
  if (!isStr(job.state) || !(REVIEW_TASK_STATES as readonly string[]).includes(job.state)) return null
  if (!isStrArray(job.conditions) || typeof job.cancelRequested !== 'boolean') return null
  if (!isStr(job.strategy) || !isStr(job.procedureVersion) || !isInt(job.revision)) return null
  if (job.semanticAssurance !== 'none') return null
  if (!Array.isArray(job.tasks)) return null
  for (const t of job.tasks) {
    if (!isObj(t) || !isStr(t.id) || !isStr(t.kind)) return null
    if (!isStr(t.state) || !(REVIEW_TASK_STATES as readonly string[]).includes(t.state)) return null
    if (!isStrArray(t.dependsOn)) return null
    if (t.sideEffect !== 'local' && t.sideEffect !== 'provider') return null
    if (t.error !== undefined && !(isObj(t.error) && isStr(t.error.code) && isStr(t.error.message) && typeof t.error.outcomeKnown === 'boolean')) return null
    if (t.blockedBy !== undefined && !isStrArray(t.blockedBy)) return null
  }
  if (job.stoppingReasons !== undefined) {
    if (!Array.isArray(job.stoppingReasons)) return null
    for (const r of job.stoppingReasons) if (!isObj(r) || !isStr(r.taskId) || !isStr(r.reason)) return null
  }
  if (job.procedures !== undefined && !(isObj(job.procedures) && isStr(job.procedures.status))) return null

  if (!isStr(input.id) || !JOB_ID_RE.test(input.id)) return null
  if (!isStr(input.identity) || !SHA256_RE.test(input.identity)) return null
  if (!isStr(input.strategy) || !isObj(input.dossier)) return null
  const dossier = input.dossier
  if (!isStr(dossier.identity) || !SHA256_RE.test(dossier.identity)) return null
  if (!Array.isArray(dossier.documents) || dossier.documents.length === 0) return null
  for (const d of dossier.documents) {
    if (!isObj(d) || !isStr(d.id) || !isStr(d.title) || !isStr(d.text) || !isStr(d.version)) return null
    if (!isStr(d.hash) || !SHA256_RE.test(d.hash) || !isInt(d.length)) return null
    if (d.media !== undefined) {
      const m = d.media
      if (!isObj(m) || !isStr(m.identity) || !SHA256_RE.test(m.identity) || !isStr(m.bytesSha256) || !SHA256_RE.test(m.bytesSha256)) return null
      if (!isStr(m.kind) || !isStr(m.route) || !isInt(m.byteLength) || !isInt(m.pageCount) || !Array.isArray(m.pages)) return null
      if (!isObj(m.textBinding) || !isStr(m.textBinding.documentHash)) return null
    }
  }

  if (typeof active.scheduler !== 'boolean' || active.schedulerScope !== 'this-process') return null
  if (active.action !== null && active.action !== 'run' && active.action !== 'resume') return null
  if (active.since !== null && !isStr(active.since)) return null
  if (!isStrArray(active.runningTaskIds) || typeof active.cancelRequested !== 'boolean') return null
  if (active.lastFailure !== undefined && !(isObj(active.lastFailure) && isStr(active.lastFailure.action) && isStr(active.lastFailure.code) && isStr(active.lastFailure.at))) return null

  return json as unknown as ReviewEnvelope
}

/**
 * Checks the envelope against the identity the browser holds. Returns null when everything agrees,
 * otherwise a short machine detail naming the first failed check. Uses the actual S1 identity
 * formula: sha256(JSON.stringify(['ht-dossier/1', docs.map(d => [id, title, version, hash])])).
 */
export async function verifyEnvelope(env: ReviewEnvelope, expected: ExpectedIdentity): Promise<string | null> {
  if (env.job.id !== expected.jobId || env.input.id !== expected.jobId) return 'job-id'
  if (env.job.identity !== env.input.identity) return 'input-identity-vs-job'
  const docs = env.input.dossier.documents
  for (const d of docs) {
    if (d.text.length !== d.length) return `length:${d.id}`
    if ((await sha256Hex(d.text)) !== d.hash) return `hash:${d.id}`
    if (d.media !== undefined) {
      // SM5a: the original-bytes record must be self-consistent and bound to THIS text; its identity is
      // recomputed here, never taken from the server's label.
      if ((await mediaIdentityOf(d.media)) !== d.media.identity) return `media-identity:${d.id}`
      if (d.media.textBinding.documentHash !== d.hash) return `media-binding:${d.id}`
    }
  }
  const recomputed = await sha256Hex(
    JSON.stringify(['ht-dossier/1', docs.map((d) => (d.media !== undefined ? [d.id, d.title, d.version, d.hash, d.media.identity] : [d.id, d.title, d.version, d.hash]))]),
  )
  if (recomputed !== env.input.dossier.identity) return 'dossier-identity'
  if (expected.inputIdentity !== undefined && expected.inputIdentity !== env.input.identity) return 'retained-input-identity'
  if (expected.dossierIdentity !== undefined && expected.dossierIdentity !== env.input.dossier.identity) return 'retained-dossier-identity'
  if (docs.length !== expected.documents.length) return 'document-count'
  for (let i = 0; i < docs.length; i += 1) {
    const d = docs[i]
    const e = expected.documents[i]
    if (d.id !== e.id) return `order:${i}`
    if (d.hash !== e.hash || d.length !== e.length) return `source:${d.id}`
    if (e.title !== undefined && d.title !== e.title) return `title:${d.id}`
    if (e.text !== undefined && d.text !== e.text) return `text:${d.id}`
    if (e.version !== undefined) {
      if (d.version !== e.version) return `version:${d.id}`
    } else if (e.retainedVersion !== undefined) {
      if (d.version !== e.retainedVersion) return `version:${d.id}`
    } else if (d.version !== d.hash) {
      return `version:${d.id}`
    }
    if (e.checkProvenance === true) {
      const got = (d as { provenance?: unknown }).provenance
      if (stableStringify(got) !== stableStringify(e.provenance)) return `provenance:${d.id}`
    }
    if (e.media === 'absent') {
      if (d.media !== undefined) return `media-unexpected:${d.id}`
    } else if (e.media !== undefined) {
      if (d.media === undefined || d.media.identity !== e.media.identity || d.media.bytesSha256 !== e.media.bytesSha256 || d.media.byteLength !== e.media.byteLength || d.media.pageCount !== e.media.pageCount) {
        return `media:${d.id}`
      }
    } else if (e.retainedMediaIdentity !== undefined) {
      if ((d.media?.identity ?? null) !== e.retainedMediaIdentity) return `media:${d.id}`
    }
  }
  if (expected.checkContext) {
    const got = env.input.context
    if (expected.context === undefined || expected.context === 'absent') {
      if (got !== undefined) return 'context-unexpected'
    } else if (stableStringify(got) !== stableStringify(expected.context)) {
      return 'context'
    }
  }
  return null
}

// ─── Local job handle (no contract text) ─────────────────────────────────────

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function handleFromEnvelope(env: ReviewEnvelope): ReviewJobHandle {
  return {
    schema: REVIEW_HANDLE_SCHEMA,
    jobId: env.job.id,
    inputIdentity: env.input.identity,
    dossierIdentity: env.input.dossier.identity,
    documents: env.input.dossier.documents.map((d) => ({
      id: d.id,
      hash: d.hash,
      length: d.length,
      version: d.version,
      ...(d.media !== undefined ? { mediaIdentity: d.media.identity } : {}),
    })),
    savedAt: new Date().toISOString(),
  }
}

export function expectedFromHandle(h: ReviewJobHandle): ExpectedIdentity {
  return {
    jobId: h.jobId,
    inputIdentity: h.inputIdentity,
    dossierIdentity: h.dossierIdentity,
    documents: h.documents.map((d) => ({ id: d.id, hash: d.hash, length: d.length, retainedVersion: d.version, retainedMediaIdentity: d.mediaIdentity ?? null })),
    checkContext: false,
  }
}

/** The stored-handle schema check. Shared by the single handle and the private saved-dossier list. */
export function validHandle(v: unknown): v is ReviewJobHandle {
  if (!isObj(v) || v.schema !== REVIEW_HANDLE_SCHEMA) return false
  if (!isStr(v.jobId) || !JOB_ID_RE.test(v.jobId)) return false
  if (!isStr(v.inputIdentity) || !SHA256_RE.test(v.inputIdentity)) return false
  if (!isStr(v.dossierIdentity) || !SHA256_RE.test(v.dossierIdentity)) return false
  if (!isStr(v.savedAt)) return false
  if (!Array.isArray(v.documents) || v.documents.length === 0) return false
  return v.documents.every((d) => isObj(d) && isStr(d.id) && d.id.length > 0 && isStr(d.hash) && SHA256_RE.test(d.hash) && isInt(d.length) && isStr(d.version) && d.version.length > 0 && (d.mediaIdentity === undefined || (isStr(d.mediaIdentity) && SHA256_RE.test(d.mediaIdentity))))
}

/** Corruption is reported, never replaced by a silent fresh state. */
export function loadHandle(storage: Storage | null = defaultStorage()): HandleLoad {
  if (!storage) return { status: 'unavailable' }
  let raw: string | null
  try {
    raw = storage.getItem(REVIEW_HANDLE_KEY)
  } catch {
    return { status: 'unavailable' }
  }
  if (raw === null) return { status: 'none' }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { status: 'corrupt' }
  }
  return validHandle(parsed) ? { status: 'ok', handle: parsed } : { status: 'corrupt' }
}

/** Returns false when the handle could not be stored (the caller tells the user). */
export function saveHandle(handle: ReviewJobHandle, storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false
  try {
    storage.setItem(REVIEW_HANDLE_KEY, JSON.stringify(handle))
    return true
  } catch {
    return false
  }
}

export function clearHandle(storage: Storage | null = defaultStorage()): boolean {
  if (!storage) return false
  try {
    storage.removeItem(REVIEW_HANDLE_KEY)
    return true
  } catch {
    return false
  }
}

// ─── HTTP client ─────────────────────────────────────────────────────────────

export interface ReviewClientOptions {
  /** Defaults to the build setting VITE_HT_ANALYSIS_ENDPOINT (same convention as the legacy reader). */
  endpoint?: string
  fetchImpl?: typeof fetch
  /** Per-request timer. Create/run/resume/cancel/GET all answer quickly; model work is background. */
  timeoutMs?: number
}

export const DEFAULT_REVIEW_REQUEST_TIMEOUT_MS = 60_000

function buildEndpoint(): string | undefined {
  // A gateway-written page configuration decides first (same origin, or explicitly off). Without it the
  // build setting applies exactly as before.
  const runtime = runtimeReviewEndpoint()
  if (runtime !== undefined) return runtime ?? undefined
  const env =
    typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env
      ? (import.meta as { env?: Record<string, string | undefined> }).env
      : undefined
  return env?.VITE_HT_ANALYSIS_ENDPOINT
}

/** Only the ORIGIN of the configured endpoint is used: the review routes live beside "/". */
export function resolveReviewBase(endpoint: string | undefined): string | null {
  if (typeof endpoint !== 'string' || !/^https?:\/\//i.test(endpoint)) return null
  try {
    return new URL(endpoint).origin
  } catch {
    return null
  }
}

export interface ReviewClient {
  readonly configured: boolean
  create(
    prepared: Extract<PreparedReview, { ok: true }>,
    signal?: AbortSignal,
    /** 'private-save': this create only stores the dossier (the gateway never lets it run). Absent = assisted flow. */
    options?: { intent?: 'private-save' },
  ): Promise<ReviewResult<ReviewEnvelope>>
  /** Read-only. Never sends run/resume. */
  get(expected: ExpectedIdentity, signal?: AbortSignal): Promise<ReviewResult<ReviewEnvelope>>
  /**
   * K16.6a: read-only GET of an EARLIER review linked from the current one. The browser holds no expected
   * identity for it, so the response is only checked for self-consistency here (job id, hash and length of
   * every source, dossier identity, original-bytes identity). Binding it to the link record the current
   * review carries is the caller's job (see lib/previous-review). Never sends run/resume/cancel/create.
   */
  readEarlier?(jobId: string, signal?: AbortSignal): Promise<ReviewResult<ReviewEnvelope>>
  run(expected: ExpectedIdentity, signal?: AbortSignal): Promise<ReviewResult<ReviewEnvelope>>
  resume(expected: ExpectedIdentity, signal?: AbortSignal): Promise<ReviewResult<ReviewEnvelope>>
  cancel(expected: ExpectedIdentity, signal?: AbortSignal): Promise<ReviewResult<ReviewEnvelope>>
}

const fail = (error: ReviewClientError): { ok: false; error: ReviewClientError } => ({ ok: false, error })

function serverMessage(v: unknown): { es: string; en: string } | undefined {
  if (isObj(v) && isStr(v.es) && isStr(v.en) && v.es.length <= 600 && v.en.length <= 600) return { es: v.es, en: v.en }
  return undefined
}

export function createReviewClient(options: ReviewClientOptions = {}): ReviewClient {
  const base = resolveReviewBase(options.endpoint ?? buildEndpoint())
  const timeoutMs = options.timeoutMs ?? DEFAULT_REVIEW_REQUEST_TIMEOUT_MS

  async function exchange(
    method: 'GET' | 'POST',
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
    extraHeaders?: Record<string, string>,
  ): Promise<ReviewResult<unknown>> {
    if (base === null) return fail({ kind: 'not-configured' })
    if (signal?.aborted) return fail({ kind: 'aborted' })
    const doFetch = options.fetchImpl ?? fetch
    const ctrl = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      ctrl.abort()
    }, timeoutMs)
    const onAbort = () => ctrl.abort()
    if (signal) signal.addEventListener('abort', onAbort, { once: true })
    try {
      let res: Response
      try {
        res = await doFetch(`${base}${path}`, {
          method,
          ...(method === 'POST' ? { headers: { 'content-type': 'application/json', ...extraHeaders }, body: JSON.stringify(body) } : {}),
          cache: 'no-store',
          signal: ctrl.signal,
        })
      } catch {
        if (signal?.aborted) return fail({ kind: 'aborted' })
        return fail({ kind: timedOut ? 'timeout' : 'network' })
      }
      let json: unknown = null
      try {
        json = await res.json()
      } catch {
        if (signal?.aborted) return fail({ kind: 'aborted' })
        if (timedOut) return fail({ kind: 'timeout' })
        json = null
      }
      if (!res.ok) {
        const code = isObj(json) && isStr(json.error) && /^[a-z0-9-]{1,80}$/.test(json.error) ? json.error : undefined
        const message = isObj(json) ? serverMessage(json.message) : undefined
        return fail({ kind: 'http', status: res.status, ...(code ? { code } : {}), ...(message ? { message } : {}) })
      }
      return { ok: true, value: json }
    } finally {
      clearTimeout(timer)
      if (signal) signal.removeEventListener('abort', onAbort)
    }
  }

  async function checked(r: ReviewResult<unknown>, expected: ExpectedIdentity): Promise<ReviewResult<ReviewEnvelope>> {
    if (!r.ok) return r
    const env = parseEnvelope(r.value)
    if (env === null) return fail({ kind: 'invalid-response' })
    const problem = await verifyEnvelope(env, expected)
    if (problem !== null) return fail({ kind: 'identity-mismatch', detail: problem })
    return { ok: true, value: env }
  }

  const jobPath = (id: string, action?: string) => `/review-jobs/${id}${action ? `/${action}` : ''}`

  return {
    configured: base !== null,
    async create(prepared, signal, options) {
      const r = await exchange('POST', '/review-jobs', prepared.request, signal, options?.intent === 'private-save' ? { 'x-ht-intent': 'private-save' } : undefined)
      if (!r.ok) return r
      // The job id is only known from the response: take it from the response, then verify
      // every other retained fact against what this browser sent.
      const env = parseEnvelope(r.value)
      if (env === null) return fail({ kind: 'invalid-response' })
      const problem = await verifyEnvelope(env, {
        jobId: env.job.id,
        documents: prepared.expected,
        context: prepared.context ?? 'absent',
        checkContext: true,
      })
      if (problem !== null) return fail({ kind: 'identity-mismatch', detail: problem })
      return { ok: true, value: env }
    },
    async get(expected, signal) {
      return checked(await exchange('GET', jobPath(expected.jobId), undefined, signal), expected)
    },
    async readEarlier(jobId, signal) {
      if (!JOB_ID_RE.test(jobId)) return fail({ kind: 'invalid-response', detail: 'job-id' })
      const r = await exchange('GET', jobPath(jobId), undefined, signal)
      if (!r.ok) return r
      const env = parseEnvelope(r.value)
      if (env === null) return fail({ kind: 'invalid-response' })
      const problem = await verifyEnvelope(env, {
        jobId,
        documents: env.input.dossier.documents.map((d) => ({
          id: d.id,
          hash: d.hash,
          length: d.length,
          retainedVersion: d.version,
          retainedMediaIdentity: d.media !== undefined ? d.media.identity : null,
        })),
        checkContext: false,
      })
      if (problem !== null) return fail({ kind: 'identity-mismatch', detail: problem })
      return { ok: true, value: env }
    },
    async run(expected, signal) {
      return checked(await exchange('POST', jobPath(expected.jobId, 'run'), {}, signal), expected)
    },
    async resume(expected, signal) {
      return checked(await exchange('POST', jobPath(expected.jobId, 'resume'), {}, signal), expected)
    },
    async cancel(expected, signal) {
      const r = await exchange('POST', jobPath(expected.jobId, 'cancel'), {}, signal)
      if (r.ok) {
        // The server applied the cancellation but could not build the view afterwards (e.g. a damaged private
        // lineage record). That is an applied cancellation, reported as such and kept separate from the view.
        const ack = parseCancelAck(r.value, expected.jobId)
        if (ack !== null) return fail({ kind: 'cancel-acknowledged', status: 200, ack })
      }
      return checked(r, expected)
    },
  }
}
