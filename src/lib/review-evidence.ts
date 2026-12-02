/**
 * review-evidence.ts — K15 S9c: pure readers that turn the RETAINED review envelope into the view the
 * person actually reads: conclusions, conditions, missing sources, disagreements, located evidence and
 * sourced calculations.
 *
 * Boundaries kept here:
 *   - Pure and browser-safe: no node:* import, no I/O, no clock, no randomness, no network.
 *   - Everything read from task.result / task.partialResult / changeImpact / context is UNTRUSTED JSON.
 *     It is read defensively; text is returned verbatim (never translated, trimmed into another
 *     meaning, sanitised or reworded). Unknown fields are kept as detail, not dropped.
 *   - Three things stay distinct and are never merged into a "confidence" signal:
 *       technical completion (task/stage state), source-location validity (checkSpan), and the
 *       semantic assessment (model output, assurance "none").
 *   - A span is "verified" ONLY when document id, version, hash, UTF-16 offsets and literal all agree
 *     with the retained source text of the SAME envelope. Anything else is "unavailable" with a reason;
 *     there is no fuzzy match, no search for the literal elsewhere and no invented offsets.
 *   - Unknown / unreadable / incomplete stages are never reported as "zero findings".
 *   - No clause taxonomy, no severity, no ranking, no vote, no consensus. Stage readings are listed
 *     source-qualified (composite task + claim keys); colliding claim ids are never merged.
 */

import type { ReviewEnvelope, ReviewInputDocument, ReviewTaskError, ReviewTaskState, ReviewTaskView } from './review-types'

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isIdx = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0

/** Cuts at a code-unit limit without leaving half of a surrogate pair. */
function clip(s: string, max: number): string {
  if (s.length <= max) return s
  let end = max
  const last = s.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${s.slice(0, end)}…`
}

/** Text form of an unknown JSON value (strings verbatim, everything else compact JSON). */
function compact(v: unknown, max = 1500): string {
  if (isStr(v)) return clip(v, max)
  let s: string
  try {
    s = JSON.stringify(v) ?? String(v)
  } catch {
    s = String(v)
  }
  return clip(s, max)
}

// ─── Spans ───────────────────────────────────────────────────────────────────

export type SpanUnavailableReason =
  | 'malformed'
  | 'unknown-source'
  | 'version-mismatch'
  | 'hash-mismatch'
  | 'out-of-range'
  | 'literal-mismatch'

export type SpanCheck =
  | {
      status: 'verified'
      documentId: string
      title: string
      version: string
      hash: string
      start: number
      end: number
      /** Exactly the retained source text between start and end (equal to the literal the model gave). */
      literal: string
    }
  | {
      status: 'unavailable'
      reason: SpanUnavailableReason
      documentId?: string
      /** What the model CLAIMED to quote. Shown only as unlocated text, never as located evidence. */
      claimedLiteral?: string
    }
  | {
      /**
       * SM5c: a reference to a PAGE of an original PDF (kind 'page-evidence'), not a text span. It never has a
       * text location and is never highlighted in the text reader. `page.link` says only whether the
       * identities and the page number agree with the original record of THIS envelope.
       */
      status: 'unavailable'
      reason: 'page-reference'
      documentId?: string
      claimedLiteral?: undefined
      page: PageRef
    }

export type PageLinkIssue =
  | 'malformed'
  | 'unknown-source'
  | 'no-original'
  | 'version-mismatch'
  | 'hash-mismatch'
  | 'media-mismatch'
  | 'page-out-of-range'

/**
 * A model-authored page reference as read from a retained record. Everything text-like (observation,
 * relationToText, region) is MODEL-ATTRIBUTED and never host-verified; nothing here claims the page shows
 * what the model says, that the extracted text agrees or disagrees, or that any coordinates are exact.
 */
export interface PageRef {
  /** 'linked': document id, version, text hash, media identity, bytes hash and page number all agree with this envelope's original record. */
  link: 'linked' | 'unlinked'
  issue: PageLinkIssue | null
  documentId: string | null
  title: string | null
  page: number | null
  pageCount: number | null
  mediaIdentity: string | null
  bytesSha256: string | null
  observation: string | null
  /** What the model said about how this page relates to the extracted text (verbatim; never interpreted). */
  relationToText: string | null
  /** Optional approximate coordinates exactly as the model stated them (never converted or checked). */
  region: { space: string; box: number[]; note: string | null } | null
  /** Unknown fields kept as detail, never dropped. */
  detail: DetailEntry[]
}

const PAGE_KNOWN = new Set(['kind', 'documentId', 'version', 'hash', 'mediaIdentity', 'bytesSha256', 'page', 'observation', 'relationToText', 'region'])

/** True for an entry that references a page of an original rather than a span of text. */
export function isPageEvidenceEntry(raw: unknown): boolean {
  return isObj(raw) && raw.kind === 'page-evidence'
}

/** Pure. Checks one page reference against the retained original records of THIS envelope. */
export function checkPage(raw: unknown, docs: readonly ReviewInputDocument[]): SpanCheck {
  const o = isObj(raw) ? raw : {}
  const documentId = isStr(o.documentId) ? o.documentId : null
  const doc = documentId !== null ? docs.find((d) => d.id === documentId) : undefined
  const page = isIdx(o.page) && o.page >= 1 ? o.page : null
  const region = (() => {
    const r = o.region
    if (!isObj(r) || !isStr(r.space) || !Array.isArray(r.box) || r.box.length !== 4 || !r.box.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
    return { space: r.space, box: r.box as number[], note: isStr(r.note) ? r.note : null }
  })()
  let issue: PageLinkIssue | null = null
  if (!isObj(raw) || documentId === null || page === null || !isStr(o.version) || !isStr(o.hash) || !isStr(o.mediaIdentity) || !isStr(o.bytesSha256)) issue = 'malformed'
  else if (doc === undefined) issue = 'unknown-source'
  else if (doc.media === undefined) issue = 'no-original'
  else if (doc.version !== o.version) issue = 'version-mismatch'
  else if (doc.hash !== o.hash) issue = 'hash-mismatch'
  else if (doc.media.identity !== o.mediaIdentity || doc.media.bytesSha256 !== o.bytesSha256) issue = 'media-mismatch'
  else if (page > doc.media.pageCount) issue = 'page-out-of-range'
  const ref: PageRef = {
    link: issue === null ? 'linked' : 'unlinked',
    issue,
    documentId,
    title: doc !== undefined ? doc.title : null,
    page,
    pageCount: doc !== undefined && doc.media !== undefined ? doc.media.pageCount : null,
    mediaIdentity: isStr(o.mediaIdentity) ? o.mediaIdentity : null,
    bytesSha256: isStr(o.bytesSha256) ? o.bytesSha256 : null,
    observation: isStr(o.observation) ? o.observation : null,
    relationToText: isStr(o.relationToText) ? o.relationToText : null,
    region,
    detail: [
      ...detailOf(o, PAGE_KNOWN),
      ...(o.region !== undefined && region === null ? [{ key: 'region', value: compact(o.region) }] : []),
    ],
  }
  return { status: 'unavailable', reason: 'page-reference', ...(documentId !== null ? { documentId } : {}), page: ref }
}

/**
 * Verifies one cited span against the retained sources of this envelope. Requires the same source id,
 * version and SHA-256, integer UTF-16 offsets inside the text, and literal === text.slice(start, end).
 * A 'page-evidence' entry is not a span: it is read by checkPage and never gets a text location.
 */
export function checkSpan(raw: unknown, docs: readonly ReviewInputDocument[]): SpanCheck {
  if (isPageEvidenceEntry(raw)) return checkPage(raw, docs)
  if (!isObj(raw)) return { status: 'unavailable', reason: 'malformed' }
  const documentId = isStr(raw.documentId) ? raw.documentId : undefined
  const claimedLiteral = isStr(raw.literal) ? raw.literal : undefined
  const version = raw.version
  const hash = raw.hash
  const start = raw.start
  const end = raw.end
  const info = {
    ...(documentId !== undefined ? { documentId } : {}),
    ...(claimedLiteral !== undefined ? { claimedLiteral } : {}),
  }
  if (documentId === undefined || claimedLiteral === undefined || !isStr(version) || !isStr(hash) || !isIdx(start) || !isIdx(end) || end <= start) {
    return { status: 'unavailable', reason: 'malformed', ...info }
  }
  const doc = docs.find((d) => d.id === documentId)
  if (!doc) return { status: 'unavailable', reason: 'unknown-source', ...info }
  if (doc.version !== version) return { status: 'unavailable', reason: 'version-mismatch', ...info }
  if (doc.hash !== hash) return { status: 'unavailable', reason: 'hash-mismatch', ...info }
  if (end > doc.text.length) return { status: 'unavailable', reason: 'out-of-range', ...info }
  // Same boundary rule as backend/source-dossier.mjs resolveSpan: a span may not split a UTF-16 surrogate pair,
  // even when the claimed literal equals the (half-pair) slice. Reported with the existing 'out-of-range' reason.
  const isHigh = (c: number): boolean => c >= 0xd800 && c <= 0xdbff
  const isLow = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff
  if (isLow(doc.text.charCodeAt(start)) && start > 0 && isHigh(doc.text.charCodeAt(start - 1))) {
    return { status: 'unavailable', reason: 'out-of-range', ...info }
  }
  if (end < doc.text.length && isLow(doc.text.charCodeAt(end)) && isHigh(doc.text.charCodeAt(end - 1))) {
    return { status: 'unavailable', reason: 'out-of-range', ...info }
  }
  if (doc.text.slice(start, end) !== claimedLiteral) return { status: 'unavailable', reason: 'literal-mismatch', ...info }
  return { status: 'verified', documentId, title: doc.title, version: doc.version, hash: doc.hash, start, end, literal: claimedLiteral }
}

/** A list (or a single object) of cited spans, each checked on its own. Absent => empty. */
export function readSpans(v: unknown, docs: readonly ReviewInputDocument[]): SpanCheck[] {
  if (v === undefined || v === null) return []
  if (Array.isArray(v)) return v.map((s) => checkSpan(s, docs))
  return [checkSpan(v, docs)]
}

/** The version label to read: a version that is just the content hash is shortened. */
export function shortVersion(version: string, hash: string): string {
  return version === hash ? `${hash.slice(0, 8)}…` : version
}

// ─── Open-ended notes (conditions, exceptions, actor, scope, ...) ────────────

export interface DetailEntry {
  key: string
  value: string
}

export interface NoteView {
  /** The statement as the model wrote it, or null when the entry has no text field. */
  text: string | null
  evidence: SpanCheck[]
  detail: DetailEntry[]
  /**
   * Set only by the interpretation reader, only for an alternative reading of a reconciliation stage whose
   * backend `hostCarriedEvidence` marker passed the strict check. `count` is the number of source references
   * the review system restored from earlier in this review. Never set for any other note.
   */
  hostCarried?: { count: number }
}

const NOTE_TEXT_KEYS = ['statement', 'text', 'description', 'summary', 'premise', 'reason', 'name', 'title', 'value'] as const
const NOTE_EVIDENCE_KEYS = ['evidence', 'sourceSpan', 'evidenceSpans', 'spans'] as const
const MAX_DETAIL = 40

function detailOf(obj: Record<string, unknown>, skip: ReadonlySet<string>): DetailEntry[] {
  const out: DetailEntry[] = []
  for (const key of Object.keys(obj)) {
    if (skip.has(key)) continue
    const v = obj[key]
    if (v === undefined || v === null) continue
    out.push({ key, value: compact(v) })
    if (out.length >= MAX_DETAIL) break
  }
  return out
}

export function readNote(v: unknown, docs: readonly ReviewInputDocument[]): NoteView {
  if (isStr(v)) return { text: v, evidence: [], detail: [] }
  if (typeof v === 'number' || typeof v === 'boolean') return { text: String(v), evidence: [], detail: [] }
  if (!isObj(v)) return { text: v === undefined || v === null ? null : compact(v), evidence: [], detail: [] }
  const textKey = NOTE_TEXT_KEYS.find((k) => isStr(v[k]))
  const skip = new Set<string>([...NOTE_EVIDENCE_KEYS, ...(textKey ? [textKey] : [])])
  const evidence: SpanCheck[] = []
  for (const k of NOTE_EVIDENCE_KEYS) evidence.push(...readSpans(v[k], docs))
  return {
    text: textKey ? (v[textKey] as string) : null,
    evidence,
    detail: detailOf(v, skip),
  }
}

/** Absent => []. An array => one note per entry. Anything else => a single note. */
export function readNotes(v: unknown, docs: readonly ReviewInputDocument[]): NoteView[] {
  if (v === undefined || v === null) return []
  if (Array.isArray(v)) return v.map((n) => readNote(n, docs))
  return [readNote(v, docs)]
}

// ─── Claims and disputes ─────────────────────────────────────────────────────

export interface ClaimView {
  /** Composite task + claim key; unique across stages even when two stages reuse a claim id. */
  key: string
  taskId: string
  claimId: string | null
  index: number
  /** The model's assertion, verbatim. null when the claim carries no text. */
  assertion: string | null
  actor: NoteView[]
  scope: NoteView[]
  conditions: NoteView[]
  exceptions: NoteView[]
  missingPremises: NoteView[]
  alternatives: NoteView[]
  supporting: SpanCheck[]
  counter: SpanCheck[]
  detail: DetailEntry[]
  /** The engine could not check the location of at least one quote of this claim. Not a semantic signal. */
  engineUnchecked: boolean
  /**
   * Unresolved disputes that name THIS claim by an exact identity (see attachObjections). Set only by
   * buildReviewView; absent or empty means none was attributable, never "no objection exists". Not part of
   * the finding fingerprint, so attaching one never changes a finding id.
   */
  objections?: ObjectionView[]
}

/** An unresolved dispute shown beside the claim it names, with the stage record that carries it. */
export interface ObjectionView {
  /** The dispute exactly as retained (alternatives, quotes and unknown fields; never reworded). */
  dispute: DisputeView
  stage: Pick<StageView, 'taskId' | 'kind' | 'stageKind' | 'ordinal' | 'ordinalOf'>
}

const CLAIM_KNOWN = new Set([
  'id',
  'assertion',
  'actor',
  'scope',
  'conditions',
  'exceptions',
  'supportingEvidence',
  'counterEvidence',
  'missingPremises',
  'alternativeInterpretations',
  'alternatives',
  'alternativeReadings',
  'dependsOnClaimIds',
  'sourceDependencies',
  'dependenciesComplete',
])

export function claimKey(taskId: string, claimId: string | null, index: number): string {
  return `${taskId}::${claimId !== null && claimId !== '' ? claimId : `#${index + 1}`}`
}

function readClaim(raw: unknown, index: number, taskId: string, unchecked: ReadonlySet<string>, docs: readonly ReviewInputDocument[]): ClaimView {
  if (!isObj(raw)) {
    return {
      key: claimKey(taskId, null, index),
      taskId,
      claimId: null,
      index,
      assertion: null,
      actor: [],
      scope: [],
      conditions: [],
      exceptions: [],
      missingPremises: [],
      alternatives: [],
      supporting: [],
      counter: [],
      detail: [{ key: 'value', value: compact(raw) }],
      engineUnchecked: false,
    }
  }
  const claimId = isStr(raw.id) && raw.id !== '' ? raw.id : null
  return {
    key: claimKey(taskId, claimId, index),
    taskId,
    claimId,
    index,
    assertion: isStr(raw.assertion) ? raw.assertion : null,
    actor: readNotes(raw.actor, docs),
    scope: readNotes(raw.scope, docs),
    conditions: readNotes(raw.conditions, docs),
    exceptions: readNotes(raw.exceptions, docs),
    missingPremises: readNotes(raw.missingPremises, docs),
    alternatives: [
      ...readNotes(raw.alternativeInterpretations, docs),
      ...readNotes(raw.alternatives, docs),
      ...readNotes(raw.alternativeReadings, docs),
    ],
    supporting: readSpans(raw.supportingEvidence, docs),
    counter: readSpans(raw.counterEvidence, docs),
    detail: detailOf(raw, CLAIM_KNOWN),
    engineUnchecked: claimId !== null && unchecked.has(claimId),
  }
}

export interface DisputeView {
  key: string
  taskId: string
  id: string | null
  claimId: string | null
  status: string | null
  supporting: SpanCheck[]
  counter: SpanCheck[]
  alternatives: NoteView[]
  detail: DetailEntry[]
}

const DISPUTE_KNOWN = new Set(['id', 'claimId', 'status', 'counterEvidence', 'supportingEvidence', 'alternatives'])

function readDispute(raw: unknown, index: number, taskId: string, docs: readonly ReviewInputDocument[]): DisputeView {
  if (!isObj(raw)) {
    return { key: `${taskId}::d#${index + 1}`, taskId, id: null, claimId: null, status: null, supporting: [], counter: [], alternatives: [], detail: [{ key: 'value', value: compact(raw) }] }
  }
  const id = isStr(raw.id) && raw.id !== '' ? raw.id : null
  return {
    key: `${taskId}::d${id !== null ? id : `#${index + 1}`}`,
    taskId,
    id,
    claimId: isStr(raw.claimId) ? raw.claimId : null,
    status: isStr(raw.status) ? raw.status : null,
    supporting: readSpans(raw.supportingEvidence, docs),
    counter: readSpans(raw.counterEvidence, docs),
    alternatives: readNotes(raw.alternatives, docs),
    detail: detailOf(raw, DISPUTE_KNOWN),
  }
}

// ─── Retention / provider accounting (presentation only) ─────────────────────

export interface RetentionView {
  /** EXPLICIT false in this app's own retention record. Says nothing about what the external provider kept. */
  rawNotRetained: boolean
  /** The spend booking for a provider call was explicitly not saved by this service. */
  bookingNotSaved: boolean
  /** At least one provider call has an explicitly unknown outcome. */
  outcomeUnknown: boolean
}

/**
 * Reads the actual S8c retention shapes: metadata.retention.rawSaved (per attempt), providerSummary.rawSaved,
 * record.retentionWarnings (code raw-not-retained), plus the older metadata.rawSaved / record.rawSaved.
 * Only an explicit false counts; true and absent are never turned into a warning.
 */
export function readRetention(record: unknown): RetentionView {
  const out: RetentionView = { rawNotRetained: false, bookingNotSaved: false, outcomeUnknown: false }
  if (!isObj(record)) return out
  if (record.rawSaved === false) out.rawNotRetained = true
  if (isObj(record.providerSummary)) {
    const s = record.providerSummary
    if (s.rawSaved === false) out.rawNotRetained = true
    if (s.bookingSaved === false) out.bookingNotSaved = true
    if (s.allOutcomesKnown === false) out.outcomeUnknown = true
    if (Array.isArray(s.unknownAttempts) && s.unknownAttempts.length > 0) out.outcomeUnknown = true
  }
  if (Array.isArray(record.providerAttempts)) {
    for (const a of record.providerAttempts) {
      if (!isObj(a) || !isObj(a.metadata)) continue
      const m = a.metadata
      if (m.rawSaved === false) out.rawNotRetained = true
      if (m.outcomeKnown === false) out.outcomeUnknown = true
      if (isObj(m.retention)) {
        if (m.retention.rawSaved === false) out.rawNotRetained = true
        if (m.retention.bookingSaved === false) out.bookingNotSaved = true
      }
    }
  }
  if (Array.isArray(record.retentionWarnings)) {
    for (const w of record.retentionWarnings) {
      if (isObj(w) && w.code === 'raw-not-retained') out.rawNotRetained = true
    }
  }
  return out
}

// ─── Sourced calculations ────────────────────────────────────────────────────

export interface PremiseView {
  id: string | null
  status: string | null
  required: boolean | null
  evidence: SpanCheck[]
}

export interface CalcView {
  key: string
  taskId: string
  tool: 'quantity' | 'deadline'
  status: 'computed' | 'unresolved' | 'invalid'
  /** Only for a computed quantity. null otherwise: no value is ever shown for unresolved/invalid. */
  value: string | null
  unit: string | null
  /** Only for a computed deadline. null otherwise. */
  dateISO: string | null
  timezone: string | null
  operation: string | null
  operands: { value: string | null; unit: string | null; role: string | null; span: SpanCheck }[]
  premises: PremiseView[]
  optionalUnresolved: PremiseView[]
  pendingPremises: PremiseView[]
  issues: { code: string; message: string }[]
  basisSpans: SpanCheck[]
  anchor: { dateISO: string | null; span: SpanCheck } | null
  duration: { value: string | null; unit: string | null; span: SpanCheck } | null
  convention: { kind: string | null; span: SpanCheck } | null
  qualification: SpanCheck[]
}

function readPremises(v: unknown, docs: readonly ReviewInputDocument[]): PremiseView[] {
  if (!Array.isArray(v)) return []
  return v.map((p) => {
    if (!isObj(p)) return { id: null, status: null, required: null, evidence: [] }
    return {
      id: isStr(p.id) ? p.id : null,
      status: isStr(p.status) ? p.status : null,
      required: typeof p.required === 'boolean' ? p.required : null,
      evidence: readSpans(p.evidenceSpans, docs),
    }
  })
}

const CALC_TOOLS: Record<string, 'quantity' | 'deadline'> = { evaluateQuantity: 'quantity', evaluateDeadline: 'deadline' }

function readCalc(result: Record<string, unknown>, tool: 'quantity' | 'deadline', taskId: string, ordinal: number, docs: readonly ReviewInputDocument[]): CalcView | null {
  const status = result.status
  if (status !== 'computed' && status !== 'unresolved' && status !== 'invalid') return null
  let value: string | null = null
  let dateISO: string | null = null
  if (status === 'computed') {
    if (tool === 'quantity') {
      if (!isStr(result.value) || result.value === '') return null
      value = result.value
    } else {
      if (!isStr(result.dateISO) || result.dateISO === '') return null
      dateISO = result.dateISO
    }
  }
  const basis = isObj(result.basis) ? result.basis : null
  const operands: CalcView['operands'] = []
  if (basis && Array.isArray(basis.operands)) {
    for (const o of basis.operands) {
      if (!isObj(o)) continue
      operands.push({
        value: isStr(o.value) ? o.value : null,
        unit: isStr(o.unit) ? o.unit : null,
        role: isStr(o.role) ? o.role : null,
        span: checkSpan(o.sourceSpan, docs),
      })
    }
  }
  const issues: CalcView['issues'] = []
  if (Array.isArray(result.issues)) {
    for (const i of result.issues) {
      if (isObj(i)) issues.push({ code: isStr(i.code) ? i.code : '', message: isStr(i.message) ? i.message : '' })
    }
  }
  const anchor = basis && isObj(basis.anchor) ? { dateISO: isStr(basis.anchor.dateISO) ? basis.anchor.dateISO : null, span: checkSpan(basis.anchor.sourceSpan, docs) } : null
  const duration =
    basis && isObj(basis.duration)
      ? {
          value: typeof basis.duration.value === 'number' || isStr(basis.duration.value) ? String(basis.duration.value) : null,
          unit: isStr(basis.duration.unit) ? basis.duration.unit : null,
          span: checkSpan(basis.duration.sourceSpan, docs),
        }
      : null
  const convention = basis && isObj(basis.countingConvention) ? { kind: isStr(basis.countingConvention.kind) ? basis.countingConvention.kind : null, span: checkSpan(basis.countingConvention.sourceSpan, docs) } : null
  return {
    key: `${taskId}::calc#${ordinal}`,
    taskId,
    tool,
    status,
    value,
    unit: status === 'computed' && isStr(result.unit) ? result.unit : null,
    dateISO,
    timezone: status === 'computed' && isStr(result.timezone) ? result.timezone : basis && isStr(basis.timezone) ? basis.timezone : null,
    operation: basis && isStr(basis.operation) ? basis.operation : null,
    operands,
    premises: readPremises(basis ? basis.premises : undefined, docs),
    optionalUnresolved: readPremises(basis ? basis.optionalUnresolvedPremises : undefined, docs),
    pendingPremises: readPremises(result.pendingPremises, docs),
    issues,
    basisSpans: readSpans(basis ? basis.evidenceSpans : undefined, docs),
    anchor,
    duration,
    convention,
    qualification: readSpans(basis ? basis.qualificationSpans : undefined, docs),
  }
}

/** Calculator results (evaluateQuantity / evaluateDeadline) found in a stage's retained tool transcript. */
export function extractCalculations(taskId: string, transcript: unknown, docs: readonly ReviewInputDocument[]): { calcs: CalcView[]; unreadable: number } {
  if (!Array.isArray(transcript)) return { calcs: [], unreadable: 0 }
  const names = new Map<string, string>()
  for (const m of transcript) {
    if (isObj(m) && m.kind === 'assistant_tool_calls' && Array.isArray(m.calls)) {
      for (const c of m.calls) if (isObj(c) && isStr(c.id) && isStr(c.name)) names.set(c.id, c.name)
    }
  }
  const calcs: CalcView[] = []
  let unreadable = 0
  for (const m of transcript) {
    if (!isObj(m) || m.kind !== 'tool_result' || !isStr(m.callId)) continue
    const name = names.get(m.callId)
    const tool = name !== undefined ? CALC_TOOLS[name] : undefined
    if (tool === undefined) continue
    const calc = isObj(m.result) ? readCalc(m.result, tool, taskId, calcs.length + unreadable + 1, docs) : null
    if (calc === null) unreadable += 1
    else calcs.push(calc)
  }
  return { calcs, unreadable }
}

// ─── Stages ──────────────────────────────────────────────────────────────────

export type StageKind = 'global' | 'specialist' | 'omission' | 'challenge' | 'reconcile' | 'adviser' | 'executor' | 'settle' | 'other'

export function classifyStage(kind: string): StageKind {
  const k = kind.toLowerCase()
  if (k.includes('reconcil')) return 'reconcile'
  if (k.includes('global')) return 'global'
  if (k.includes('specialist')) return 'specialist'
  if (k.includes('omission')) return 'omission'
  if (k.includes('challeng')) return 'challenge'
  if (k.includes('advis')) return 'adviser'
  if (k.includes('executor')) return 'executor'
  if (k.includes('settle')) return 'settle'
  return 'other'
}

const CLAIM_STAGES: ReadonlySet<StageKind> = new Set(['global', 'specialist', 'omission', 'challenge', 'reconcile', 'executor'])

/** SM5c: what a stage record retained about the page references of its output (the host's own summary). */
export interface VisualSummaryView {
  references: number | null
  /** References that resolved to a page of a supplied original (identity and page range only). */
  resolved: number | null
  unresolved: number | null
  distinctPages: number | null
  originals: number
  /** The host's statement of what it checked and what it did not, as the record carries it (verbatim). */
  hostChecked: string[]
  notChecked: string[]
  referencesTruncated: boolean
}

function readVisualSummary(record: Record<string, unknown> | null): VisualSummaryView | null {
  if (record === null || !isObj(record.visualEvidence)) return null
  const v = record.visualEvidence
  const c = isObj(v.counts) ? v.counts : {}
  const n = (x: unknown): number | null => (isIdx(x) ? x : null)
  const ver = isObj(v.verification) ? v.verification : {}
  const strs = (x: unknown): string[] => (Array.isArray(x) ? x.filter(isStr) : [])
  return {
    references: n(c.references),
    resolved: n(c.resolved),
    unresolved: n(c.unresolved),
    distinctPages: n(c.distinctPages),
    originals: Array.isArray(v.originals) ? v.originals.length : 0,
    hostChecked: strs(ver.hostChecked),
    notChecked: strs(ver.notChecked),
    referencesTruncated: v.referencesTruncated === true,
  }
}

export interface CoverageView {
  documentId: string | null
  title: string | null
  coverage: string | null
  /** Id, version and hash agree with the retained source. */
  matchesSource: boolean
}

export interface StageView {
  taskId: string
  kind: string
  stageKind: StageKind
  /** 1-based position among stages of the same kind, and how many there are. */
  ordinal: number
  ordinalOf: number
  taskState: ReviewTaskState
  origin: 'result' | 'partial' | 'none'
  /** The record is a JSON object. */
  readable: boolean
  /** The record should carry claims for this kind of stage but does not, or is not an object. */
  unreadable: boolean
  reportedStatus: string | null
  truncated: boolean | null
  claimsKnown: boolean
  claims: ClaimView[]
  disputesKnown: boolean
  disputes: DisputeView[]
  missingPremises: NoteView[]
  missingSources: NoteView[]
  resolutions: NoteView[]
  advice: NoteView[]
  coverage: CoverageView[]
  issues: { code: string; message: string }[]
  calculations: CalcView[]
  unreadableCalculations: number
  retention: RetentionView
  error: ReviewTaskError | null
  extra: DetailEntry[]
  /** SM5c: the host's summary of page references in this stage's output; null/absent = none recorded. */
  visual?: VisualSummaryView | null
}

function readStage(task: ReviewTaskView, docs: readonly ReviewInputDocument[]): StageView {
  const origin: StageView['origin'] = task.result !== undefined ? 'result' : task.partialResult !== undefined ? 'partial' : 'none'
  const record: unknown = origin === 'result' ? task.result : origin === 'partial' ? task.partialResult : undefined
  const stageKind = classifyStage(task.kind)
  const obj = isObj(record) ? record : null
  const claimsKnown = obj !== null && Array.isArray(obj.claims)
  const unchecked = new Set<string>()
  if (obj && Array.isArray(obj.unverifiedClaimIds)) for (const id of obj.unverifiedClaimIds) if (isStr(id)) unchecked.add(id)
  const claims = claimsKnown && obj ? (obj.claims as unknown[]).map((c, i) => readClaim(c, i, task.id, unchecked, docs)) : []
  const disputesKnown = obj !== null && Array.isArray(obj.disputes)
  const disputes = disputesKnown && obj ? (obj.disputes as unknown[]).map((d, i) => readDispute(d, i, task.id, docs)) : []
  const coverage: CoverageView[] = []
  if (obj && Array.isArray(obj.documentMap)) {
    for (const e of obj.documentMap) {
      if (!isObj(e)) continue
      const id = isStr(e.documentId) ? e.documentId : null
      const doc = id !== null ? docs.find((d) => d.id === id) : undefined
      coverage.push({
        documentId: id,
        title: doc ? doc.title : null,
        coverage: isStr(e.coverage) ? e.coverage : null,
        matchesSource: doc !== undefined && e.version === doc.version && e.hash === doc.hash,
      })
    }
  }
  const issues: StageView['issues'] = []
  if (obj && Array.isArray(obj.issues)) {
    for (const i of obj.issues) if (isObj(i)) issues.push({ code: isStr(i.code) ? i.code : '', message: isStr(i.message) ? i.message : '' })
  }
  const calc = extractCalculations(task.id, obj ? obj.toolTranscript : undefined, docs)
  const view: StageView = {
    taskId: task.id,
    kind: task.kind,
    stageKind,
    ordinal: 1,
    ordinalOf: 1,
    taskState: task.state,
    origin,
    readable: obj !== null,
    unreadable: origin !== 'none' && (obj === null || (CLAIM_STAGES.has(stageKind) && !claimsKnown)),
    reportedStatus: obj && isStr(obj.status) ? obj.status : null,
    truncated: obj && typeof obj.truncated === 'boolean' ? obj.truncated : null,
    claimsKnown,
    claims,
    disputesKnown,
    disputes,
    missingPremises: obj ? readNotes(obj.missingPremises, docs) : [],
    missingSources: obj ? readNotes(obj.missingSources, docs) : [],
    resolutions: obj ? readNotes(obj.resolutions, docs) : [],
    advice: obj ? readNotes(obj.advice, docs) : [],
    coverage,
    issues,
    calculations: calc.calcs,
    unreadableCalculations: calc.unreadable,
    retention: readRetention(record),
    error: task.error ?? null,
    extra: obj && isObj(obj.extra) ? detailOf(obj.extra, new Set()) : [],
    visual: readVisualSummary(obj),
  }
  const cov = obj !== null && isObj(obj.assessmentCoverage) && Array.isArray(obj.assessmentCoverage.targets) ? obj.assessmentCoverage.targets : null
  if (cov !== null) {
    const list: { id: string; producedBy: string | null }[] = []
    for (const t of cov) {
      if (isObj(t) && t.kind === 'claim' && isStr(t.id) && t.id !== '') list.push({ id: t.id, producedBy: isStr(t.producedBy) && t.producedBy !== '' ? t.producedBy : null })
    }
    coverageTargets.set(view, list)
  }
  return view
}

// ─── Revision information (mechanical) ───────────────────────────────────────

export interface ImpactReason {
  code: string
  documentId: string | null
  claimId: string | null
  fields: string[]
  added: string[]
  removed: string[]
  reordered: boolean
  changed: { documentId: string; fields: string[] }[]
  was: string | null
  now: string | null
}

export interface ImpactView {
  status: 'available' | 'unavailable' | 'unreadable'
  previousJobId: string | null
  /** Claim ids of the PREVIOUS review's final claims whose tracked inputs changed. */
  stale: { claimId: string; reasons: ImpactReason[] }[]
  /** Claim ids whose tracked inputs did not change. Mechanical reuse only, never re-verified. */
  unchanged: string[]
  reason: string | null
}

const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : [])

export function readReason(r: unknown): ImpactReason {
  const base: ImpactReason = { code: '', documentId: null, claimId: null, fields: [], added: [], removed: [], reordered: false, changed: [], was: null, now: null }
  if (!isObj(r)) return base
  const changed: ImpactReason['changed'] = []
  if (Array.isArray(r.changed)) {
    for (const c of r.changed) if (isObj(c) && isStr(c.documentId)) changed.push({ documentId: c.documentId, fields: strList(c.fields) })
  }
  return {
    code: isStr(r.code) ? r.code : '',
    documentId: isStr(r.documentId) ? r.documentId : null,
    claimId: isStr(r.claimId) ? r.claimId : null,
    fields: strList(r.fields),
    added: strList(r.added),
    removed: strList(r.removed),
    reordered: r.reordered === true,
    changed,
    was: isStr(r.was) ? r.was : null,
    now: isStr(r.now) ? r.now : null,
  }
}

export function readChangeImpact(v: unknown): ImpactView | null {
  if (v === undefined) return null
  const bad: ImpactView = { status: 'unreadable', previousJobId: null, stale: [], unchanged: [], reason: null }
  if (!isObj(v)) return bad
  if (v.status === 'unavailable') return { ...bad, status: 'unavailable', reason: isStr(v.reason) ? v.reason : null }
  if (v.status !== 'available' || !Array.isArray(v.staleClaimIds) || !Array.isArray(v.unchangedClaimIds)) return bad
  const reasons = isObj(v.reasons) ? v.reasons : {}
  const stale = v.staleClaimIds.filter(isStr).map((claimId) => {
    const list = reasons[claimId]
    return { claimId, reasons: Array.isArray(list) ? list.map(readReason) : [] }
  })
  return {
    status: 'available',
    previousJobId: isStr(v.previousJobId) ? v.previousJobId : null,
    stale,
    unchanged: v.unchangedClaimIds.filter(isStr),
    reason: null,
  }
}

// ─── Context ─────────────────────────────────────────────────────────────────

export interface ContextFact {
  /** Key path, e.g. ['knownFacts', 'usage']. The component translates the paths it knows. */
  path: string[]
  value: string
}

/** The human facts the person supplied, as readable key/value pairs (never raw JSON, never the schema tag). */
export function contextFacts(context: unknown): { facts: ContextFact[]; truncated: boolean } {
  const facts: ContextFact[] = []
  let truncated = false
  const MAX_FACTS = 40
  const walk = (v: unknown, path: string[], depth: number): void => {
    if (truncated) return
    if (v === null || v === undefined) return
    if (isStr(v)) {
      if (v.trim() === '') return
      if (facts.length >= MAX_FACTS) {
        truncated = true
        return
      }
      facts.push({ path, value: clip(v, 2000) })
      return
    }
    if (typeof v === 'number' || typeof v === 'boolean') {
      if (facts.length >= MAX_FACTS) {
        truncated = true
        return
      }
      facts.push({ path, value: String(v) })
      return
    }
    if (depth >= 4) {
      if (facts.length >= MAX_FACTS) {
        truncated = true
        return
      }
      facts.push({ path, value: compact(v, 2000) })
      return
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, [...path, String(i + 1)], depth + 1))
      return
    }
    if (isObj(v)) {
      for (const k of Object.keys(v)) {
        if (depth === 0 && k === 'schema') continue
        walk(v[k], [...path, k], depth + 1)
      }
    }
  }
  walk(context, [], 0)
  return { facts, truncated }
}

// ─── The whole review view ───────────────────────────────────────────────────

export type OutcomeKind = 'not-started' | 'in-progress' | 'results' | 'complete-zero' | 'unreadable' | 'unknown'

export interface ReviewView {
  stages: StageView[]
  /** The completed final reconciliation with a readable claim list, when there is one. */
  final: StageView | null
  /** There is a reconciliation task but it is not usable as the final reading. */
  reconcileUnavailable: boolean
  /**
   * Source-qualified stage readings that are shown as PROVISIONAL: all claim-bearing stages when there is
   * no usable final, or the earlier stages when the final kept no claim. Never merged, never a consensus.
   */
  provisional: StageView[]
  /** Earlier stages that have content, when a final with claims is shown (collapsed context). */
  earlier: StageView[]
  finalEmptyButProvisional: boolean
  outcome: OutcomeKind
  /** Not everything finished or was read: what is shown may be partial. */
  incomplete: boolean
  calculations: CalcView[]
  unreadableCalculations: number
  rawNotRetained: boolean
  bookingNotSaved: boolean
  outcomeUnknown: boolean
  impact: ImpactView | null
}

const hasContent = (s: StageView): boolean =>
  s.claims.length > 0 || s.disputes.length > 0 || s.missingPremises.length > 0 || s.resolutions.length > 0 || s.advice.length > 0

// ─── Objections beside the claim they name ───────────────────────────────────

const OBJECTION_TARGET_STAGES: ReadonlySet<StageKind> = new Set(['global', 'specialist', 'omission', 'executor'])
const statusWord = (d: DisputeView): string => (d.status === null ? '' : d.status.trim().toLowerCase())
/** Only a status the record explicitly states as open/unresolved. An absent or unrecognised status is never labelled open. */
const isOpenDispute = (d: DisputeView): boolean => {
  const s = statusWord(d)
  return s === 'open' || s === 'unresolved'
}
const isResolvedDispute = (d: DisputeView): boolean => statusWord(d) === 'resolved'
/** A cited source that agrees with this envelope: a verified text span, or a page reference whose link checked out. */
const isSourceValid = (s: SpanCheck): boolean => s.status === 'verified' || (s.reason === 'page-reference' && s.page.link === 'linked')

/** Challenge-stage assessmentCoverage.targets (claim kind, with id and producedBy), kept off StageView. */
const coverageTargets = new WeakMap<StageView, { id: string; producedBy: string | null }[]>()

/**
 * Puts an unresolved dispute on the claim it names, only on an exact, unambiguous identity. Pure; no wording
 * is compared, nothing is guessed, no quote is searched for.
 *   - A reconciliation's own dispute names a claim of that same record: exact claimId inside that record,
 *     and only when exactly one claim there has that id.
 *   - A challenge dispute names a claim of the merged input the challenger was given. The engine keeps an
 *     input claim id unless it collides across stages, in which case it is renamed `<taskId>~<id>`. So a
 *     claimId matches a claim of a producing stage only as that stage's plain id or as `<that taskId>~<id>`,
 *     and it attaches only when exactly ONE claim over all producing stages matches (a plain id shared by
 *     two stages is ambiguous and stays only in the disagreements list; `specialist-1~c4` never matches the
 *     global `c4`). Challenge disputes are used only while there is no final reconciliation with claims, and
 *     never when a reconciliation record explicitly resolved that dispute (status resolved, or a sourced
 *     resolution naming its id): a resolved issue is not shown as open.
 */
function attachObjections(stages: readonly StageView[], useChallenge: boolean): void {
  const give = (claim: ClaimView, dispute: DisputeView, stage: StageView): void => {
    const o: ObjectionView = { dispute, stage: { taskId: stage.taskId, kind: stage.kind, stageKind: stage.stageKind, ordinal: stage.ordinal, ordinalOf: stage.ordinalOf } }
    claim.objections = [...(claim.objections ?? []), o]
  }
  const reconciles = stages.filter((s) => s.stageKind === 'reconcile')
  for (const s of reconciles) {
    if (!s.claimsKnown || !s.disputesKnown) continue
    for (const d of s.disputes) {
      if (!isOpenDispute(d) || d.claimId === null) continue
      const hit = s.claims.filter((c) => c.claimId === d.claimId)
      if (hit.length === 1) give(hit[0], d, s)
    }
  }
  if (!useChallenge) return
  const resolved = new Set<string>()
  for (const s of reconciles) {
    for (const d of s.disputes) if (d.id !== null && isResolvedDispute(d)) resolved.add(d.id)
    for (const r of s.resolutions) {
      // Only a resolution with nonempty evidence in which EVERY citation is source-valid (text span or linked page) counts.
      if (r.evidence.length === 0 || !r.evidence.every(isSourceValid)) continue
      const t = r.detail.find((x) => x.key === 'targetId')
      if (t !== undefined) resolved.add(t.value)
    }
  }
  const targets = stages.filter((s) => OBJECTION_TARGET_STAGES.has(s.stageKind) && s.claimsKnown)
  for (const ch of stages) {
    if (ch.stageKind !== 'challenge' || !ch.disputesKnown) continue
    const cov = coverageTargets.get(ch) ?? []
    for (const d of ch.disputes) {
      if (!isOpenDispute(d) || d.claimId === null) continue
      if (d.id !== null && resolved.has(d.id)) continue
      const named = cov.filter((t) => t.id === d.claimId)
      const producers = new Set(named.map((t) => t.producedBy))
      const tilde = d.claimId.indexOf('~')
      if (tilde > 0 && named.some((t) => t.producedBy !== null && t.producedBy !== d.claimId!.slice(0, tilde))) continue
      if (named.length > 0 && producers.size === 1 && named[0].producedBy !== null) {
        // The challenger's own coverage explicitly names the producing task for this id.
        const owner = named[0].producedBy
        const bare = tilde > 0 ? d.claimId.slice(tilde + 1) : d.claimId
        const stage = targets.find((s) => s.taskId === owner)
        const hit = stage === undefined ? [] : stage.claims.filter((c) => c.claimId === d.claimId || (tilde > 0 && c.claimId === bare && `${stage.taskId}~${bare}` === d.claimId))
        if (stage !== undefined && hit.length === 1) give(hit[0], d, ch)
        continue
      }
      if (producers.size > 1) continue
      const hits: { claim: ClaimView; stage: StageView }[] = []
      for (const s of targets) {
        for (const c of s.claims) {
          if (c.claimId === null) continue
          if (c.claimId === d.claimId || `${s.taskId}~${c.claimId}` === d.claimId) hits.push({ claim: c, stage: s })
        }
      }
      if (hits.length === 1) give(hits[0].claim, d, ch)
    }
  }
}

export function buildReviewView(env: ReviewEnvelope): ReviewView {
  const docs = env.input.dossier.documents
  const stages = env.job.tasks.map((t) => readStage(t, docs))
  const totals = new Map<StageKind, number>()
  for (const s of stages) totals.set(s.stageKind, (totals.get(s.stageKind) ?? 0) + 1)
  const seen = new Map<StageKind, number>()
  for (const s of stages) {
    const n = (seen.get(s.stageKind) ?? 0) + 1
    seen.set(s.stageKind, n)
    s.ordinal = n
    s.ordinalOf = totals.get(s.stageKind) ?? 1
  }

  const final = stages.find((s) => s.stageKind === 'reconcile' && s.taskState === 'completed' && s.origin === 'result' && s.claimsKnown) ?? null
  const reconcileUnavailable = final === null && stages.some((s) => s.stageKind === 'reconcile')
  const others = stages.filter((s) => s !== final && s.claimsKnown && hasContent(s))
  const finalEmptyButProvisional = final !== null && final.claims.length === 0 && others.some((s) => s.claims.length > 0)
  const provisional = final === null || finalEmptyButProvisional ? others : []
  const earlier = final !== null && !finalEmptyButProvisional ? others : []
  attachObjections(stages, final === null || finalEmptyButProvisional)

  const claimTotal = stages.reduce((n, s) => n + s.claims.length, 0)
  const jobState = env.job.state
  const allQueued = stages.length === 0 || stages.every((s) => s.taskState === 'queued')
  const live = env.active.scheduler || env.active.runningTaskIds.length > 0 || jobState === 'running' || stages.some((s) => s.taskState === 'running')
  const claimStages = stages.filter((s) => s.claimsKnown)
  const incomplete =
    jobState !== 'completed' ||
    stages.some((s) => s.truncated === true) ||
    claimStages.some((s) => s.reportedStatus !== null && s.reportedStatus !== 'complete')

  let outcome: OutcomeKind
  if (allQueued && claimTotal === 0 && !live) outcome = 'not-started'
  else if (claimTotal > 0 || (final !== null && hasContent(final))) outcome = 'results'
  else if (
    jobState === 'completed' &&
    !incomplete &&
    claimStages.length > 0 &&
    !stages.some((s) => s.unreadable) &&
    claimStages.some((s) => s.reportedStatus === 'complete')
  ) {
    outcome = 'complete-zero'
  } else if (stages.some((s) => s.unreadable)) outcome = 'unreadable'
  else if (live || jobState === 'queued') outcome = 'in-progress'
  else outcome = 'unknown'

  return {
    stages,
    final,
    reconcileUnavailable,
    provisional,
    earlier,
    finalEmptyButProvisional,
    outcome,
    incomplete,
    calculations: stages.flatMap((s) => s.calculations),
    unreadableCalculations: stages.reduce((n, s) => n + s.unreadableCalculations, 0),
    rawNotRetained: stages.some((s) => s.retention.rawNotRetained),
    bookingNotSaved: stages.some((s) => s.retention.bookingNotSaved),
    outcomeUnknown: stages.some((s) => s.retention.outcomeUnknown),
    impact: readChangeImpact(env.changeImpact),
  }
}

// ─── S10a: continuous original-source reader (pure contracts) ────────────────
//
// The reader shows the WHOLE retained source text. These helpers decide only which parts of that text
// carry a highlight; they never read, rebuild, search or alter text. A highlight exists only for a span
// that checkSpan() verified against the same envelope (id, version, hash, UTF-16 offsets, literal).

export type SourceMarkRole = 'support' | 'counter'

/** A verified citation located in a retained source. Offsets are UTF-16 code units of that source text. */
export interface SourceMark {
  /** Stable composite key (owner + role + position in that owner's list). Unique across the envelope. */
  key: string
  documentId: string
  start: number
  end: number
  role: SourceMarkRole
  /** Composite key of the claim or dispute that cites it. */
  ownerKey: string
}

/**
 * Where the reader was asked to go. Built only from a VERIFIED span; it carries version, hash and literal
 * so the reader can re-verify it against the envelope it renders (a stale target is never highlighted).
 */
export interface ReaderTarget {
  documentId: string
  version: string
  hash: string
  start: number
  end: number
  literal: string
  role: SourceMarkRole | null
  /** Composite key of the quote control that opened it (for the focus return). */
  navKey: string | null
}

/** The target for a span, or null when the span was not verified (no offsets are ever invented). */
export function readerTargetFromSpan(span: SpanCheck, role: SourceMarkRole | null, navKey: string | null): ReaderTarget | null {
  if (span.status !== 'verified') return null
  return {
    documentId: span.documentId,
    version: span.version,
    hash: span.hash,
    start: span.start,
    end: span.end,
    literal: span.literal,
    role,
    navKey,
  }
}

/** Re-verifies a target against the documents of the envelope being rendered now. */
export function recheckReaderTarget(target: ReaderTarget, docs: readonly ReviewInputDocument[]): SpanCheck {
  return checkSpan(
    { documentId: target.documentId, version: target.version, hash: target.hash, start: target.start, end: target.end, literal: target.literal },
    docs,
  )
}

/** Every verified supporting / counter quote of every claim and dispute of the view. Unverified spans are skipped. */
export function collectSourceMarks(view: ReviewView): SourceMark[] {
  const marks: SourceMark[] = []
  const push = (ownerKey: string, role: SourceMarkRole, spans: readonly SpanCheck[]): void => {
    spans.forEach((s, i) => {
      if (s.status !== 'verified') return
      marks.push({ key: `${ownerKey}#${role === 'support' ? 's' : 'c'}${i}`, documentId: s.documentId, start: s.start, end: s.end, role, ownerKey })
    })
  }
  for (const stage of view.stages) {
    for (const c of stage.claims) {
      push(c.key, 'support', c.supporting)
      push(c.key, 'counter', c.counter)
    }
    for (const d of stage.disputes) {
      push(d.key, 'support', d.supporting)
      push(d.key, 'counter', d.counter)
    }
  }
  return marks
}

/** The marks of one document, in document order (start, then end, then key). */
export function marksForDocument(marks: readonly SourceMark[], documentId: string): SourceMark[] {
  return marks
    .filter((m) => m.documentId === documentId)
    .sort((a, b) => a.start - b.start || a.end - b.end || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

export interface SourceInterval {
  key: string
  start: number
  end: number
}

export interface SourceSegment {
  start: number
  end: number
  /** Exactly text.slice(start, end). */
  text: string
  /** Keys of every interval that overlaps this segment (empty = plain text). Input order, no duplicates. */
  keys: string[]
}

/**
 * Pure interval partition of a source text. The returned segments are contiguous, non-overlapping and
 * cover [0, text.length) exactly once, so segments.map(s => s.text).join('') === text for ANY intervals,
 * including overlapping, nested, duplicated, empty, out-of-range or non-integer ones (the invalid ones are
 * ignored). A boundary that would split a UTF-16 surrogate pair is dropped, so no code point is cut.
 */
export function partitionSource(text: string, intervals: readonly SourceInterval[]): SourceSegment[] {
  const len = text.length
  if (len === 0) return []
  const valid = intervals.filter((iv) => Number.isInteger(iv.start) && Number.isInteger(iv.end) && iv.start >= 0 && iv.end <= len && iv.end > iv.start)
  const set = new Set<number>([0, len])
  for (const iv of valid) {
    set.add(iv.start)
    set.add(iv.end)
  }
  const points = [...set]
    .filter((p) => {
      if (p <= 0 || p >= len) return true
      const prev = text.charCodeAt(p - 1)
      const next = text.charCodeAt(p)
      return !(prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff)
    })
    .sort((a, b) => a - b)
  const out: SourceSegment[] = []
  for (let i = 0; i + 1 < points.length; i += 1) {
    const a = points[i]
    const b = points[i + 1]
    const keys: string[] = []
    for (const iv of valid) {
      if (iv.start < b && iv.end > a && !keys.includes(iv.key)) keys.push(iv.key)
    }
    out.push({ start: a, end: b, text: text.slice(a, b), keys })
  }
  return out
}

export type SourceReadable =
  | { status: 'readable' }
  | { status: 'unavailable'; reason: 'missing-text' | 'empty-text' | 'length-mismatch' }

/** Synchronous check that a retained original can be shown as the contract (the hash is rechecked by the component). */
export function checkSourceReadable(doc: Pick<ReviewInputDocument, 'text' | 'length'> | undefined): SourceReadable {
  if (doc === undefined || typeof doc.text !== 'string') return { status: 'unavailable', reason: 'missing-text' }
  if (doc.text.length === 0) return { status: 'unavailable', reason: 'empty-text' }
  if (doc.text.length !== doc.length) return { status: 'unavailable', reason: 'length-mismatch' }
  return { status: 'readable' }
}

/** First `max` code units of a verified quote for a list label (no surrogate cut). The full quote stays in the text. */
export function previewLiteral(literal: string, max = 80): string {
  return clip(literal.replace(/\s+/g, ' ').trim(), max)
}

// Reader state machine. `seq` increases only on an actual navigation (open, go to a quote); the component
// moves focus / scrolls only when it changes, never on a poll, a language switch or a document switch.
export interface ReaderState {
  documentId: string
  target: ReaderTarget | null
  /** Composite key of the control that opened the reader (focus return), or null. */
  returnKey: string | null
  seq: number
}

export type ReaderAction =
  | { type: 'open'; documentId: string; target?: ReaderTarget | null; returnKey?: string | null }
  | { type: 'select'; documentId: string }
  | { type: 'goto'; target: ReaderTarget }
  | { type: 'close' }

/** Pure transition. 'close' returns null; the caller restores focus using the previous state's returnKey. */
export function readerReduce(state: ReaderState | null, action: ReaderAction): ReaderState | null {
  switch (action.type) {
    case 'open': {
      const target = action.target ?? null
      return {
        documentId: target !== null ? target.documentId : action.documentId,
        target,
        returnKey: action.returnKey ?? (target !== null ? target.navKey : null),
        seq: (state !== null ? state.seq : 0) + 1,
      }
    }
    case 'select':
      return state === null ? null : { ...state, documentId: action.documentId }
    case 'goto':
      return state === null ? null : { ...state, documentId: action.target.documentId, target: action.target, seq: state.seq + 1 }
    case 'close':
      return null
  }
}

/** Navigation events the reader reports (for the later search / tour / progress cards). No model or job effect. */
export type ReaderNavigationEvent =
  | { type: 'opened'; documentId: string; target: ReaderTarget | null }
  | { type: 'document-selected'; documentId: string }
  | { type: 'target-focused'; documentId: string; start: number; end: number }
  | { type: 'closed'; returnKey: string | null }
