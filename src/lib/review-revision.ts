/**
 * review-revision.ts — K16.6: pure readers that turn the RETAINED revision / investigation / obligation records
 * of a review envelope into the view a person reads.
 *
 * Public fields consumed (all optional on purpose: an older server, an older saved copy or a damaged record
 * is read as "not recorded" / "unreadable", never as "nothing happened"):
 *   envelope.revision            PublicRevision: not-applicable | not-committed | unavailable(predates) | recorded(+committed)
 *   envelope.revisionRelation    { status, reason? } (verified | plan-mismatch | ...)
 *   envelope.changeImpact.previousJobId
 *   job.revisionExecution        { status, candidates[], pendingWork[], work{fresh,reusedExact,reusedValidated}, workReuse, ... }
 *   job.investigations           { entries[], optionalRequests[], supersededRequests[] }
 *   task kind 'revision'         result.candidates[].statement   (historical item, coordinates removed)
 *   any stage result             obligationContinuity { items[], links[], summary }
 *   specialist stage result      runtimeProcedures { selection, composition, activation }
 *
 * Boundaries kept here (same as review-evidence.ts / review-semantic.ts):
 *   - Pure and browser-safe: no node:*, no I/O, no clock, no network, no provider call.
 *   - Everything read is UNTRUSTED JSON, read defensively, returned verbatim (never translated).
 *   - An EARLIER review's conclusion is HISTORY. It is never promoted to a current finding here. Its quotations
 *     belong to the earlier version of the sources: they are returned as plain text with the earlier identity
 *     and a purely mechanical relation to the CURRENT documents (same text / changed text / no such document).
 *     They are never run through checkSpan() and never given a position in the current text.
 *   - Evidence the CURRENT review cites (a link, supersession or resolution) is checked with readSpans() against
 *     the current originals, exactly like every other quote.
 *   - Host checks are structure and identity only. A link or a resolution is attributed to the model and is not
 *     a legal resolution; nothing here says otherwise.
 *   - No savings are computed. Work is listed as fresh, exactly restored or validated-reuse facts as recorded.
 */

import type { ReviewEnvelope, ReviewInputDocument, ReviewTaskView } from './review-types'
import { readNote, readSpans, type DetailEntry, type NoteView, type ReviewView, type SpanCheck } from './review-evidence'

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const strOrNull = (v: unknown): string | null => (isStr(v) ? v : null)
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : [])
const boolOrNull = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)
const intOrNull = (v: unknown): number | null => (isInt(v) ? v : null)

function clip(s: string, max: number): string {
  if (s.length <= max) return s
  let end = max
  const last = s.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${s.slice(0, end)}…`
}

function compact(v: unknown, max = 600): string {
  if (isStr(v)) return clip(v, max)
  let s: string
  try {
    s = JSON.stringify(v) ?? String(v)
  } catch {
    s = String(v)
  }
  return clip(s, max)
}

function detailOf(obj: Record<string, unknown>, skip: ReadonlySet<string>): DetailEntry[] {
  const out: DetailEntry[] = []
  for (const key of Object.keys(obj)) {
    if (skip.has(key)) continue
    const v = obj[key]
    if (v === undefined || v === null) continue
    out.push({ key, value: compact(v) })
    if (out.length >= 20) break
  }
  return out
}

// ─── Historical (earlier-review) text ────────────────────────────────────────

/** How an earlier version of a source relates to the CURRENT documents. Identity comparison only. */
export type CurrentRelation = 'same-text' | 'changed-text' | 'not-in-current-documents' | 'unknown'

export interface HistoricalSource {
  documentId: string | null
  /** Title as the earlier record gave it, else the current document with that id (a label only). */
  title: string | null
  version: string | null
  hash: string | null
  relation: CurrentRelation
}

export interface HistoricalQuote {
  role: 'support' | 'counter'
  /** The earlier review's quotation, verbatim. null for a page reference. */
  literal: string | null
  /** A page number when the earlier review cited a page of an original PDF. */
  page: number | null
  source: HistoricalSource
}

export interface HistoricalNote {
  text: string | null
  quotes: HistoricalQuote[]
}

export interface HistoricalField {
  key: 'actor' | 'scope' | 'conditions' | 'exceptions' | 'missingPremises' | 'alternatives'
  notes: HistoricalNote[]
}

export interface CurrentUseView {
  /** The current question the validated earlier work was applied to (as the validation recorded it). */
  question: string | null
  /** The validating model's explanation (model-attributed). */
  explanation: string | null
  /** Evidence the CURRENT validation cited, checked against the current originals. */
  evidence: SpanCheck[]
  decidedByTask: string | null
}

/** An earlier review's conclusion, kept as history. It is pending until the current review says otherwise. */
export interface HistoricalStatement {
  text: string | null
  effect: string | null
  fields: HistoricalField[]
  quotes: HistoricalQuote[]
  currentUse: CurrentUseView | null
  producerJobId: string | null
  sources: HistoricalSource[]
  uncertainty: string[]
  detail: DetailEntry[]
}

const NOTE_TEXT_KEYS = ['statement', 'text', 'description', 'summary', 'premise', 'reason', 'name', 'title', 'value'] as const
const NOTE_EVIDENCE_KEYS = ['evidence', 'sourceSpan', 'evidenceSpans', 'spans'] as const

function sourceOf(docs: readonly ReviewInputDocument[], titles: ReadonlyMap<string, string>, documentId: unknown, version: unknown, hash: unknown): HistoricalSource {
  const id = isStr(documentId) ? documentId : null
  const v = isStr(version) ? version : null
  const h = isStr(hash) ? hash : null
  const cur = id !== null ? docs.find((d) => d.id === id) : undefined
  let relation: CurrentRelation
  if (id === null) relation = 'unknown'
  else if (cur === undefined) relation = 'not-in-current-documents'
  else if (v === null || h === null) relation = 'unknown'
  else relation = cur.version === v && cur.hash === h ? 'same-text' : 'changed-text'
  const earlierTitle = id !== null ? titles.get(id) : undefined
  return { documentId: id, title: earlierTitle ?? (cur !== undefined ? cur.title : null), version: v, hash: h, relation }
}

function histQuotes(v: unknown, role: 'support' | 'counter', docs: readonly ReviewInputDocument[], titles: ReadonlyMap<string, string>): HistoricalQuote[] {
  const list = v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]
  const out: HistoricalQuote[] = []
  for (const s of list) {
    if (!isObj(s)) continue
    if (isStr(s.literal)) {
      out.push({ role, literal: s.literal, page: null, source: sourceOf(docs, titles, s.documentId, s.version, s.hash) })
    } else if (s.kind === 'page-evidence') {
      out.push({ role, literal: null, page: isInt(s.page) ? s.page : null, source: sourceOf(docs, titles, s.documentId, s.version, s.hash) })
    }
  }
  return out
}

function histNote(v: unknown, docs: readonly ReviewInputDocument[], titles: ReadonlyMap<string, string>): HistoricalNote {
  if (isStr(v)) return { text: v, quotes: [] }
  if (!isObj(v)) return { text: v === undefined || v === null ? null : compact(v), quotes: [] }
  const textKey = NOTE_TEXT_KEYS.find((k) => isStr(v[k]))
  const quotes: HistoricalQuote[] = []
  for (const k of NOTE_EVIDENCE_KEYS) quotes.push(...histQuotes(v[k], 'support', docs, titles))
  return { text: textKey !== undefined ? (v[textKey] as string) : null, quotes }
}

function histNotes(v: unknown, docs: readonly ReviewInputDocument[], titles: ReadonlyMap<string, string>): HistoricalNote[] {
  if (v === undefined || v === null) return []
  return (Array.isArray(v) ? v : [v]).map((n) => histNote(n, docs, titles))
}

const HIST_KNOWN = new Set([
  'id',
  'assertion',
  'summary',
  'possibleEffect',
  'actor',
  'scope',
  'conditions',
  'exceptions',
  'missingPremises',
  'alternativeInterpretations',
  'alternatives',
  'alternativeReadings',
  'supportingEvidence',
  'counterEvidence',
  'provision',
  'dependsOnClaimIds',
  'sourceDependencies',
  'dependenciesComplete',
])

function readCurrentUse(raw: unknown, docs: readonly ReviewInputDocument[]): CurrentUseView | null {
  if (!isObj(raw)) return null
  const by = isObj(raw.decidedBy) ? raw.decidedBy : null
  return {
    question: strOrNull(raw.currentQuestion),
    explanation: strOrNull(raw.explanation),
    evidence: readSpans(raw.currentEvidence, docs),
    decidedByTask: by !== null ? strOrNull(by.taskId) : null,
  }
}

/**
 * Reads the statement the engine retained for a historical candidate (`statement` of the `revision` task result,
 * or the `original` of a `revision-candidate` obligation). Quotes are the EARLIER version's text.
 */
export function readHistoricalStatement(raw: unknown, docs: readonly ReviewInputDocument[], titles: ReadonlyMap<string, string> = new Map()): HistoricalStatement | null {
  if (!isObj(raw)) return null
  const statement = isObj(raw.historical) ? raw : isObj(raw.statement) ? raw.statement : raw
  const item = isObj(statement.historical) ? statement.historical : statement
  const prov = isObj(item.provision) ? item.provision : null
  const producer = isObj(statement.producer) ? statement.producer : null
  const sources: HistoricalSource[] = Array.isArray(statement.earlierSources)
    ? statement.earlierSources.filter(isObj).map((s) => sourceOf(docs, titles, s.documentId, s.version, s.hash))
    : []
  const fields: HistoricalField[] = []
  const add = (key: HistoricalField['key'], v: unknown): void => {
    const notes = histNotes(v, docs, titles)
    if (notes.length > 0) fields.push({ key, notes })
  }
  add('actor', item.actor)
  add('scope', item.scope)
  add('conditions', item.conditions)
  add('exceptions', item.exceptions)
  add('missingPremises', item.missingPremises)
  const alt = [item.alternativeInterpretations, item.alternatives, item.alternativeReadings].filter((x) => x !== undefined && x !== null)
  if (alt.length > 0) add('alternatives', alt.flatMap((x) => (Array.isArray(x) ? x : [x])))
  const quotes: HistoricalQuote[] = [
    ...histQuotes(item.supportingEvidence, 'support', docs, titles),
    ...histQuotes(prov !== null ? prov.evidence : undefined, 'support', docs, titles),
    ...histQuotes(item.counterEvidence, 'counter', docs, titles),
  ]
  return {
    text: strOrNull(item.assertion) ?? strOrNull(item.summary),
    effect: strOrNull(item.possibleEffect),
    fields,
    quotes,
    currentUse: readCurrentUse(statement.currentUse, docs),
    producerJobId: producer !== null ? strOrNull(producer.jobId) : null,
    sources,
    uncertainty: strList(statement.uncertainty),
    detail: detailOf(item, HIST_KNOWN),
  }
}

// ─── Lineage (the explicit link to an earlier review) ────────────────────────

export type LineageKind =
  | 'fresh' // an ordinary job: no earlier review was linked
  | 'linked' // a committed, recorded link
  | 'unavailable-record' // committed, but the revision record could not be built
  | 'predates' // the lineage record predates revision candidates
  | 'not-committed' // no verified private lineage record
  | 'not-recorded' // the envelope carries no revision information (older server / saved copy)
  | 'unreadable'

export interface ScopeView {
  changed: boolean | null
  added: string[]
  removed: string[]
  reordered: boolean
  changedDocuments: { documentId: string; fields: string[] }[]
  contextChanged: boolean | null
  contextWas: string | null
  contextNow: string | null
}

export interface LineageCandidate {
  candidateId: string
  title: string | null
  sources: HistoricalSource[]
  uncertainty: string[]
  negativeCount: number
}

export interface LineageView {
  kind: LineageKind
  previousJobId: string | null
  /** Reason code as the record gave it (unavailable records). */
  reason: string | null
  relation: { status: string; reason: string | null } | null
  scope: ScopeView | null
  producer: { compatible: boolean | null; differences: string[] } | null
  reuseMode: string | null
  freshScopeReviewRequired: boolean | null
  counts: { total: number | null; omitted: number | null; byState: { state: string; n: number }[] }
  negative: { kind: string; description: string | null; scope: string | null }[]
  negativeCount: number | null
  candidates: LineageCandidate[]
}

function readScope(raw: unknown): ScopeView | null {
  if (!isObj(raw)) return null
  const d = isObj(raw.dossier) ? raw.dossier : {}
  const c = isObj(raw.context) ? raw.context : {}
  return {
    changed: boolOrNull(raw.changed),
    added: strList(d.added),
    removed: strList(d.removed),
    reordered: d.reordered === true,
    changedDocuments: Array.isArray(d.changed) ? d.changed.filter(isObj).filter((x) => isStr(x.documentId)).map((x) => ({ documentId: x.documentId as string, fields: strList(x.fields) })) : [],
    contextChanged: boolOrNull(c.changed),
    contextWas: strOrNull(c.was),
    contextNow: strOrNull(c.now),
  }
}

function readLineage(env: ReviewEnvelope, docs: readonly ReviewInputDocument[]): LineageView {
  const raw: unknown = env.revision
  const impact = isObj(env.changeImpact) ? env.changeImpact : null
  const impactPrev = impact !== null ? strOrNull(impact.previousJobId) : null
  const empty: LineageView = {
    kind: 'not-recorded',
    previousJobId: impactPrev,
    reason: null,
    relation: null,
    scope: null,
    producer: null,
    reuseMode: null,
    freshScopeReviewRequired: null,
    counts: { total: null, omitted: null, byState: [] },
    negative: [],
    negativeCount: null,
    candidates: [],
  }
  const rel: unknown = env.revisionRelation
  const relation = isObj(rel) && isStr(rel.status) ? { status: rel.status, reason: strOrNull(rel.reason) } : null
  if (raw === undefined) return { ...empty, relation }
  if (!isObj(raw) || !isStr(raw.status)) return { ...empty, kind: 'unreadable', relation }
  if (raw.status === 'not-applicable') return { ...empty, kind: 'fresh', previousJobId: null, relation }
  if (raw.status === 'not-committed') return { ...empty, kind: 'not-committed', previousJobId: impactPrev, reason: strOrNull(raw.reason), relation }
  const prev = strOrNull(raw.previousJobId) ?? impactPrev
  if (raw.status === 'unavailable') {
    const predates = raw.reason === 'lineage-record-predates-revision-candidates'
    return { ...empty, kind: predates ? 'predates' : 'unavailable-record', previousJobId: prev, reason: strOrNull(raw.reason), relation }
  }
  if (raw.status !== 'recorded') return { ...empty, kind: 'unreadable', previousJobId: prev, relation }

  const pc = isObj(raw.producerCompatibility) ? raw.producerCompatibility : null
  const rd = isObj(raw.reuseDecision) ? raw.reuseDecision : null
  const counts = isObj(raw.counts) ? raw.counts : null
  const byState: { state: string; n: number }[] = []
  if (counts !== null && isObj(counts.byState)) {
    for (const k of Object.keys(counts.byState)) {
      const n = (counts.byState as Record<string, unknown>)[k]
      if (isInt(n)) byState.push({ state: k, n })
    }
  }
  const neg = isObj(raw.negativeDependencies) ? raw.negativeDependencies : null
  const candidates: LineageCandidate[] = []
  if (Array.isArray(raw.candidates)) {
    for (const c of raw.candidates) {
      if (!isObj(c) || !isStr(c.candidateId)) continue
      const deps = isObj(c.dependencies) ? c.dependencies : null
      const titles = new Map<string, string>()
      const srcList = deps !== null && Array.isArray(deps.sources) ? deps.sources.filter(isObj) : []
      for (const s of srcList) if (isStr(s.documentId) && isStr(s.title)) titles.set(s.documentId, s.title)
      candidates.push({
        candidateId: c.candidateId,
        title: strOrNull(c.label),
        sources: srcList.map((s) => sourceOf(docs, titles, s.documentId, s.version, s.hash)),
        uncertainty: strList(c.uncertainty),
        negativeCount: deps !== null ? (intOrNull(deps.negativeCount) ?? 0) : 0,
      })
    }
  }
  return {
    kind: 'linked',
    previousJobId: prev,
    reason: strOrNull(raw.reason),
    relation,
    scope: readScope(raw.scope),
    producer: pc !== null ? { compatible: boolOrNull(pc.compatible), differences: strList(pc.differences) } : null,
    reuseMode: rd !== null ? strOrNull(rd.mode) : null,
    freshScopeReviewRequired: rd !== null ? boolOrNull(rd.freshScopeReviewRequired) : null,
    counts: { total: counts !== null ? intOrNull(counts.total) : null, omitted: intOrNull(raw.omittedCandidates), byState },
    negative:
      neg !== null && Array.isArray(neg.entries)
        ? neg.entries.filter(isObj).slice(0, 30).map((n) => ({ kind: strOrNull(n.kind) ?? '', description: strOrNull(n.description), scope: strOrNull(n.scope) }))
        : [],
    negativeCount: neg !== null ? intOrNull(neg.count) : null,
    candidates,
  }
}

// ─── Execution (what the CURRENT job did with the earlier review) ────────────

export type ExecutionStatus = 'not-recorded' | 'unreadable' | 'not-applicable' | 'pending' | 'settled'

export interface CurrentLinkView {
  taskId: string | null
  taskState: string | null
  reconciliationStatus: string | null
  relation: string | null
  /** Ids of the current items the model linked to (as retained). */
  to: { id: string; text: string | null }[]
  note: string | null
  /** Evidence the current reconciliation cited, checked against the current originals. */
  evidence: SpanCheck[]
  modelAttributed: boolean
  via: string | null
}

export interface CandidateRow {
  key: string
  candidateId: string
  kind: string | null
  originalId: string | null
  label: string | null
  hostState: string | null
  hostReasons: string[]
  /** rejected | pending | revalidated-linked | superseded | resolved-by-current-evidence | (anything else, literal) */
  disposition: string
  currentValidity: string | null
  reason: string | null
  basis: string | null
  current: CurrentLinkView | null
  /** The earlier review's own wording. HISTORY: never a current finding. null = not retained (not presented / unavailable). */
  statement: HistoricalStatement | null
  validatedPriorWork: boolean
  originJobId: string | null
  sources: HistoricalSource[]
  uncertainty: string[]
  negativeCount: number
}

export interface PendingWorkRow {
  key: string
  proposalId: string | null
  question: string | null
  previousStatus: string | null
  blockedBy: { kind: string; description: string }[]
  reopenReasons: string[]
  /** reopened | already-pursued | settled-without-run | rejected-proposal | deferred | carried-blocked | not-yet-planned */
  disposition: string
  open: boolean | null
  reason: string | null
  status: string | null
  outcome: string | null
  currentTaskId: string | null
  taskState: string | null
  request: string | null
}

export interface WorkView {
  fresh: { taskId: string; kind: string; providerCalls: number | null }[]
  reusedExact: { taskId: string; kind: string; originalRequests: number }[]
  reusedValidated: { taskId: string; kind: string; earlierJobId: string | null; earlierTaskId: string | null; validatedBy: string | null }[]
  /** Sum of the recorded provider calls of fresh work; null when any entry has no recorded count. */
  freshProviderCalls: number | null
}

export interface WorkReuseTargetRow {
  targetTaskId: string
  question: string | null
  verdict: string | null
  approval: string | null
  /** earlier-work-reused-specialist-not-run | specialist-ran | approved-but-specialist-ran | specialist-pending | specialist-<state> | unknown */
  disposition: string
}

export interface WorkReuseView {
  /** not-applicable | no-gate | pending | decided | <task state> */
  status: string
  reason: string | null
  eligibleEarlierWork: number | null
  validationProviderCalls: number | null
  decisionStatus: string | null
  targets: WorkReuseTargetRow[]
}

export interface ExecutionView {
  status: ExecutionStatus
  reason: string | null
  previousJobId: string | null
  predecessor: { status: string; reason: string | null } | null
  reconciliation: { usable: boolean | null; state: string | null; status: string | null; reason: string | null } | null
  scope: ScopeView | null
  candidates: CandidateRow[]
  counts: { disposition: string; n: number }[]
  omittedCandidates: number | null
  pendingWork: PendingWorkRow[]
  work: WorkView | null
  workReuse: WorkReuseView | null
}

function readCurrent(raw: unknown, docs: readonly ReviewInputDocument[], lookup: (taskId: string | null, id: string) => string | null): CurrentLinkView | null {
  if (!isObj(raw)) return null
  const r = isObj(raw.rationale) ? raw.rationale : {}
  const taskId = strOrNull(raw.taskId)
  return {
    taskId,
    taskState: strOrNull(raw.taskState),
    reconciliationStatus: strOrNull(raw.reconciliationStatus),
    relation: strOrNull(r.relation),
    to: strList(r.to).map((id) => ({ id, text: lookup(taskId, id) })),
    note: strOrNull(r.note),
    evidence: readSpans(r.evidence, docs),
    modelAttributed: isObj(r.attribution) && r.attribution.producer === 'model',
    via: strOrNull(r.via),
  }
}

function readWork(raw: unknown): WorkView | null {
  if (!isObj(raw)) return null
  const fresh = Array.isArray(raw.fresh)
    ? raw.fresh.filter(isObj).map((f) => ({ taskId: strOrNull(f.taskId) ?? '', kind: strOrNull(f.kind) ?? '', providerCalls: intOrNull(f.providerCalls) }))
    : []
  const reusedExact = Array.isArray(raw.reusedExact)
    ? raw.reusedExact.filter(isObj).map((f) => ({ taskId: strOrNull(f.taskId) ?? '', kind: strOrNull(f.kind) ?? '', originalRequests: strList(f.originalRequestIds).length }))
    : []
  const reusedValidated = Array.isArray(raw.reusedValidated)
    ? raw.reusedValidated.filter(isObj).map((f) => {
        const pw = isObj(f.priorWork) ? f.priorWork : null
        const vb = isObj(f.validatedBy) ? f.validatedBy : null
        return {
          taskId: strOrNull(f.taskId) ?? '',
          kind: strOrNull(f.kind) ?? '',
          earlierJobId: pw !== null ? strOrNull(pw.jobId) : null,
          earlierTaskId: pw !== null ? strOrNull(pw.taskId) : null,
          validatedBy: vb !== null ? strOrNull(vb.taskId) : null,
        }
      })
    : []
  let calls: number | null = 0
  for (const f of fresh) {
    if (f.providerCalls === null) {
      calls = null
      break
    }
    calls += f.providerCalls
  }
  return { fresh, reusedExact, reusedValidated, freshProviderCalls: calls }
}

function readWorkReuse(raw: unknown): WorkReuseView | null {
  if (!isObj(raw)) return null
  const prior = isObj(raw.priorDirectedWork) ? raw.priorDirectedWork : null
  const val = isObj(raw.validation) ? raw.validation : null
  return {
    status: strOrNull(raw.status) ?? 'unknown',
    reason: strOrNull(raw.reason),
    eligibleEarlierWork: prior !== null ? intOrNull(prior.eligible) : null,
    validationProviderCalls: val !== null ? intOrNull(val.providerCalls) : null,
    decisionStatus: val !== null ? strOrNull(val.decisionStatus) : null,
    targets: Array.isArray(raw.targets)
      ? raw.targets.filter(isObj).map((t) => ({
          targetTaskId: strOrNull(t.targetTaskId) ?? '',
          question: strOrNull(t.question),
          verdict: strOrNull(t.verdict),
          approval: strOrNull(t.approval),
          disposition: strOrNull(t.disposition) ?? 'unknown',
        }))
      : [],
  }
}

function readExecution(
  env: ReviewEnvelope,
  docs: readonly ReviewInputDocument[],
  lineage: LineageView,
  lookup: (taskId: string | null, id: string) => string | null,
): ExecutionView {
  const base: ExecutionView = {
    status: 'not-recorded',
    reason: null,
    previousJobId: null,
    predecessor: null,
    reconciliation: null,
    scope: null,
    candidates: [],
    counts: [],
    omittedCandidates: null,
    pendingWork: [],
    work: null,
    workReuse: null,
  }
  const raw = (env.job as unknown as { revisionExecution?: unknown }).revisionExecution
  if (raw === undefined) return base
  if (!isObj(raw)) return { ...base, status: 'unreadable' }
  const st = raw.status
  if (st !== 'not-applicable' && st !== 'pending' && st !== 'settled') return { ...base, status: 'unreadable', reason: strOrNull(raw.reason) }
  const view: ExecutionView = { ...base, status: st as ExecutionStatus, reason: strOrNull(raw.reason) }
  if (st === 'not-applicable') return view

  // Historical statements, from the retained local `revision` task (never from anywhere else).
  const revTask = env.job.tasks.find((t) => t.kind === 'revision')
  const revResult = revTask !== undefined && isObj(revTask.result) ? revTask.result : null
  const statements = new Map<string, unknown>()
  if (revResult !== null && Array.isArray(revResult.candidates)) {
    for (const c of revResult.candidates) if (isObj(c) && isStr(c.candidateId) && c.statement !== undefined) statements.set(c.candidateId, c.statement)
  }
  const lineageById = new Map(lineage.candidates.map((c) => [c.candidateId, c]))
  const titleMaps = new Map<string, Map<string, string>>()
  const titlesFor = (id: string): Map<string, string> => {
    const have = titleMaps.get(id)
    if (have !== undefined) return have
    const m = new Map<string, string>()
    for (const s of lineageById.get(id)?.sources ?? []) if (s.documentId !== null && s.title !== null) m.set(s.documentId, s.title)
    titleMaps.set(id, m)
    return m
  }

  const pred = isObj(raw.predecessor) ? raw.predecessor : null
  const rec = isObj(raw.currentReconciliation) ? raw.currentReconciliation : null
  const counts: { disposition: string; n: number }[] = []
  if (isObj(raw.counts)) {
    for (const k of Object.keys(raw.counts)) {
      const n = (raw.counts as Record<string, unknown>)[k]
      if (isInt(n)) counts.push({ disposition: k, n })
    }
  }
  const candidates: CandidateRow[] = []
  if (Array.isArray(raw.candidates)) {
    raw.candidates.forEach((c, i) => {
      if (!isObj(c)) return
      const candidateId = strOrNull(c.candidateId) ?? `#${i + 1}`
      const lc = lineageById.get(candidateId)
      const stmtRaw = statements.get(candidateId)
      const stmt = stmtRaw !== undefined ? readHistoricalStatement(stmtRaw, docs, titlesFor(candidateId)) : null
      const origin = isObj(c.origin) ? c.origin : null
      candidates.push({
        key: `${candidateId}::${i}`,
        candidateId,
        kind: strOrNull(c.kind),
        originalId: strOrNull(c.originalId),
        label: strOrNull(c.label) ?? (lc !== undefined ? lc.title : null),
        hostState: strOrNull(c.hostState),
        hostReasons: strList(c.hostReasons),
        disposition: strOrNull(c.disposition) ?? 'unknown',
        currentValidity: strOrNull(c.currentValidity),
        reason: strOrNull(c.reason),
        basis: strOrNull(c.basis),
        current: readCurrent(c.current, docs, lookup),
        statement: stmt,
        validatedPriorWork: isObj(c.validatedPriorWork),
        originJobId: (origin !== null ? strOrNull(origin.jobId) : null) ?? (stmt !== null ? stmt.producerJobId : null) ?? lineage.previousJobId,
        sources: stmt !== null && stmt.sources.length > 0 ? stmt.sources : (lc !== undefined ? lc.sources : []),
        uncertainty: lc !== undefined ? lc.uncertainty : stmt !== null ? stmt.uncertainty : [],
        negativeCount: intOrNull(c.negativeCount) ?? (lc !== undefined ? lc.negativeCount : 0),
      })
    })
  }
  const pendingWork: PendingWorkRow[] = []
  if (Array.isArray(raw.pendingWork)) {
    raw.pendingWork.forEach((p, i) => {
      if (!isObj(p)) return
      pendingWork.push({
        key: `pw${i + 1}`,
        proposalId: strOrNull(p.proposalId),
        question: strOrNull(p.question),
        previousStatus: strOrNull(p.previousStatus),
        blockedBy: Array.isArray(p.blockedBy) ? p.blockedBy.filter(isObj).map((b) => ({ kind: strOrNull(b.kind) ?? '', description: strOrNull(b.description) ?? '' })) : [],
        reopenReasons: strList(p.reopenReasons),
        disposition: strOrNull(p.disposition) ?? 'unknown',
        open: boolOrNull(p.open),
        reason: strOrNull(p.reason),
        status: strOrNull(p.status),
        outcome: strOrNull(p.outcome),
        currentTaskId: strOrNull(p.currentTaskId),
        taskState: strOrNull(p.taskState),
        request: strOrNull(p.request),
      })
    })
  }
  return {
    ...view,
    previousJobId: strOrNull(raw.previousJobId) ?? lineage.previousJobId,
    predecessor: pred !== null && isStr(pred.status) ? { status: pred.status, reason: strOrNull(pred.reason) } : null,
    reconciliation:
      rec !== null ? { usable: boolOrNull(rec.usable), state: strOrNull(rec.state), status: strOrNull(rec.status), reason: strOrNull(rec.reason) } : null,
    scope: readScope(raw.scope),
    candidates,
    counts,
    omittedCandidates: intOrNull(raw.omittedCandidates),
    pendingWork,
    work: readWork(raw.work),
    workReuse: readWorkReuse(raw.workReuse),
  }
}

// ─── Investigations (new questions and their outcomes) ───────────────────────

export interface BlockedInput {
  kind: string
  description: string
  request: string | null
  /** A later, attributed verification found this input: the earlier blocker is history. */
  found: boolean
}

export interface InvestigationRow {
  key: string
  taskId: string
  parentTaskId: string | null
  question: string | null
  admission: string | null
  /** Model-attributed purpose of the work, when it was annotated. */
  reason: string | null
  consequence: string | null
  expectedResolution: string | null
  /** resolved | conditional | conflicting | blocked | inconclusive | unreported | (literal) | null = no outcome retained */
  outcome: string | null
  summary: string | null
  examined: string[]
  blockedBy: BlockedInput[]
  inputResults: { status: string; summary: string | null }[]
}

export interface SettledRow {
  key: string
  question: string | null
  /** blocked | already-blocked | verification-pending | (literal) */
  status: string
  blockedBy: BlockedInput[]
}

export interface OptionalRequestRow {
  key: string
  kind: string
  description: string
  request: string | null
  /** absent | found | unreported | unattributed | pending | null (never checked) */
  verification: string | null
}

export interface InvestigationsView {
  status: 'not-recorded' | 'unreadable' | 'recorded'
  rows: InvestigationRow[]
  settled: SettledRow[]
  requests: OptionalRequestRow[]
  supersededRequests: { kind: string; description: string }[]
}

function blockedOf(raw: unknown): BlockedInput[] {
  if (!Array.isArray(raw)) return []
  return raw.filter(isObj).map((b) => ({
    kind: strOrNull(b.kind) ?? '',
    description: strOrNull(b.description) ?? '',
    request: strOrNull(b.request),
    found: isObj(b.supersededBy),
  }))
}

function readInvestigations(env: ReviewEnvelope, docs: readonly ReviewInputDocument[]): InvestigationsView {
  const none: InvestigationsView = { status: 'not-recorded', rows: [], settled: [], requests: [], supersededRequests: [] }
  const raw = (env.job as unknown as { investigations?: unknown }).investigations
  if (raw === undefined) return none
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { ...none, status: 'unreadable' }
  const titleOf = (id: string): string => docs.find((d) => d.id === id)?.title ?? id
  const rows = new Map<string, InvestigationRow>()
  const settled: SettledRow[] = []
  raw.entries.forEach((e, i) => {
    if (!isObj(e)) return
    const taskId = strOrNull(e.taskId) ?? ''
    if (e.source === 'admitted') {
      const inv = isObj(e.investigation) ? e.investigation : null
      const row: InvestigationRow = rows.get(taskId) ?? {
        key: `inv:${taskId}`,
        taskId,
        parentTaskId: null,
        question: null,
        admission: null,
        reason: null,
        consequence: null,
        expectedResolution: null,
        outcome: null,
        summary: null,
        examined: [],
        blockedBy: [],
        inputResults: [],
      }
      rows.set(taskId, {
        ...row,
        parentTaskId: strOrNull(e.parentTaskId),
        question: strOrNull(e.question),
        admission: strOrNull(e.admission),
        reason: inv !== null ? strOrNull(inv.reason) : null,
        consequence: inv !== null ? strOrNull(inv.consequence) : null,
        expectedResolution: inv !== null ? strOrNull(inv.expectedResolution) : null,
      })
    } else if (e.source === 'outcome') {
      const row: InvestigationRow = rows.get(taskId) ?? {
        key: `inv:${taskId}`,
        taskId,
        parentTaskId: null,
        question: null,
        admission: null,
        reason: null,
        consequence: null,
        expectedResolution: null,
        outcome: null,
        summary: null,
        examined: [],
        blockedBy: [],
        inputResults: [],
      }
      rows.set(taskId, {
        ...row,
        outcome: strOrNull(e.status) ?? 'unreported',
        summary: strOrNull(e.summary),
        blockedBy: blockedOf(e.blockedBy),
        inputResults: Array.isArray(e.inputResults) ? e.inputResults.filter(isObj).map((r) => ({ status: strOrNull(r.status) ?? '', summary: strOrNull(r.summary) })) : [],
      })
    } else if (e.source === 'settled') {
      settled.push({ key: `set:${taskId}:${i}`, question: strOrNull(e.question), status: strOrNull(e.status) ?? 'unknown', blockedBy: blockedOf(e.blockedBy) })
    }
  })
  // examined sources come from the specialist's own retained outcome, shown by title.
  for (const t of env.job.tasks) {
    const row = rows.get(t.id)
    if (row === undefined || !isObj(t.result)) continue
    const out = isObj(t.result.investigationOutcome) ? t.result.investigationOutcome : null
    if (out !== null) rows.set(t.id, { ...row, examined: strList(out.examinedSources).map(titleOf) })
  }
  const requests: OptionalRequestRow[] = Array.isArray(raw.optionalRequests)
    ? raw.optionalRequests.filter(isObj).map((r, i) => ({
        key: `req${i + 1}`,
        kind: strOrNull(r.kind) ?? '',
        description: strOrNull(r.description) ?? '',
        request: strOrNull(r.request),
        verification: strOrNull(r.verification),
      }))
    : []
  const supersededRequests = Array.isArray(raw.supersededRequests)
    ? raw.supersededRequests.filter(isObj).map((r) => ({ kind: strOrNull(r.kind) ?? '', description: strOrNull(r.description) ?? '' }))
    : []
  return { status: 'recorded', rows: [...rows.values()], settled, requests, supersededRequests }
}

// ─── Obligation continuity ───────────────────────────────────────────────────

const UNRESOLVED_STATES: ReadonlySet<string> = new Set(['unlinked-retained', 'link-invalid-retained', 'declared-unresolved', 'pending-candidate'])
const DISCHARGED_STATES: ReadonlySet<string> = new Set(['linked', 'superseded', 'resolved'])

export type ContinuityGroup = 'unresolved' | 'discharged' | 'carried' | 'unknown'

export interface ContinuityRow {
  key: string
  ref: string
  kind: string
  state: string
  group: ContinuityGroup
  /** The original form as retained (verbatim). Exactly one of the two is set for a readable item. */
  original: NoteView | null
  historical: HistoricalStatement | null
  /** Where it came from: "taskId · ownerKind ownerId · field". */
  origins: string[]
  via: string | null
  current: { relation: string | null; to: string[]; note: string | null; evidence: SpanCheck[]; modelAttributed: boolean } | null
  retained: { code: string | null; where: string | null } | null
}

export interface ContinuityView {
  status: 'not-recorded' | 'unreadable' | 'recorded'
  taskId: string | null
  inputs: number | null
  counts: { state: string; n: number }[]
  rows: ContinuityRow[]
  unresolvedRefs: string[]
  linksTotal: number
  linksInvalid: number
}

function groupOf(state: string): ContinuityGroup {
  if (UNRESOLVED_STATES.has(state)) return 'unresolved'
  if (DISCHARGED_STATES.has(state)) return 'discharged'
  if (state === 'carried-verbatim' || state === 'retained-with-owner' || state === 'host-carried') return 'carried'
  return 'unknown'
}

function originText(o: unknown): string {
  if (!isObj(o)) return ''
  const parts = [strOrNull(o.taskId), [strOrNull(o.ownerKind), strOrNull(o.ownerId)].filter((x) => x !== null).join(' '), strOrNull(o.field), strOrNull(o.partId)]
  return parts.filter((x) => x !== null && x !== '').join(' · ')
}

function readContinuity(env: ReviewEnvelope, docs: readonly ReviewInputDocument[]): ContinuityView {
  const none: ContinuityView = { status: 'not-recorded', taskId: null, inputs: null, counts: [], rows: [], unresolvedRefs: [], linksTotal: 0, linksInvalid: 0 }
  let found: { task: ReviewTaskView; rec: Record<string, unknown> } | null = null
  let sawUnreadable = false
  for (const t of env.job.tasks) {
    const r = isObj(t.result) ? t.result : isObj(t.partialResult) ? t.partialResult : null
    if (r === null || r.obligationContinuity === undefined) continue
    if (!isObj(r.obligationContinuity) || !Array.isArray(r.obligationContinuity.items)) {
      sawUnreadable = true
      continue
    }
    found = { task: t, rec: r.obligationContinuity }
  }
  if (found === null) return sawUnreadable ? { ...none, status: 'unreadable' } : none
  const oc = found.rec
  const rows: ContinuityRow[] = []
  ;(oc.items as unknown[]).forEach((it, i) => {
    if (!isObj(it)) return
    const ref = strOrNull(it.ref) ?? `#${i + 1}`
    const kind = strOrNull(it.kind) ?? ''
    const state = strOrNull(it.state) ?? 'unknown'
    const isCandidate = kind === 'revision-candidate'
    const cur = isObj(it.current) ? it.current : null
    const retained = isObj(it.retained) ? it.retained : null
    rows.push({
      key: `${ref}::${i}`,
      ref,
      kind,
      state,
      group: groupOf(state),
      original: isCandidate ? null : readNote(it.original, docs),
      historical: isCandidate ? readHistoricalStatement(it.original, docs) : null,
      origins: Array.isArray(it.origins) ? it.origins.map(originText).filter((s) => s !== '') : [],
      via: strOrNull(it.via),
      current:
        cur !== null
          ? { relation: strOrNull(cur.relation), to: strList(cur.to), note: strOrNull(cur.note), evidence: readSpans(cur.evidence, docs), modelAttributed: isObj(cur.attribution) && cur.attribution.producer === 'model' }
          : null,
      retained: retained !== null ? { code: strOrNull(retained.code), where: strOrNull(retained.where) } : null,
    })
  })
  const summary = isObj(oc.summary) ? oc.summary : null
  const counts: { state: string; n: number }[] = []
  if (summary !== null && isObj(summary.counts)) {
    for (const k of Object.keys(summary.counts)) {
      const n = (summary.counts as Record<string, unknown>)[k]
      if (isInt(n)) counts.push({ state: k, n })
    }
  }
  const links = Array.isArray(oc.links) ? oc.links.filter(isObj) : []
  return {
    status: 'recorded',
    taskId: found.task.id,
    inputs: intOrNull(oc.inputs),
    counts,
    rows,
    unresolvedRefs: summary !== null ? strList(summary.unresolvedRefs) : [],
    linksTotal: links.length,
    linksInvalid: links.filter((l) => isObj(l.verification) && l.verification.structure === 'invalid').length,
  }
}

// ─── Runtime procedures (diagnostic) ─────────────────────────────────────────

export interface RuntimeProcedureRow {
  taskId: string
  /** selected | general | (literal) */
  status: string
  reason: string | null
  selected: { id: string; version: string; attributedReason: string | null }[]
  unrecognized: string[]
  unavailable: string[]
  /** active-in-requests | not-dispatched | inconsistent | not-applicable | (literal) | null */
  activation: string | null
  requests: number | null
  requestsCarrying: number | null
}

export interface ProceduresView {
  status: 'not-recorded' | 'recorded'
  rows: RuntimeProcedureRow[]
}

function readProcedures(env: ReviewEnvelope): ProceduresView {
  const rows: RuntimeProcedureRow[] = []
  for (const t of env.job.tasks) {
    const rec = isObj(t.result) ? t.result : isObj(t.partialResult) ? t.partialResult : null
    if (rec === null || !isObj(rec.runtimeProcedures)) continue
    const rp = rec.runtimeProcedures
    const sel = isObj(rp.selection) ? rp.selection : null
    const act = isObj(rp.activation) ? rp.activation : null
    rows.push({
      taskId: t.id,
      status: sel !== null ? (strOrNull(sel.status) ?? 'unknown') : 'unknown',
      reason: sel !== null ? strOrNull(sel.reason) : null,
      selected:
        sel !== null && Array.isArray(sel.selected)
          ? sel.selected.filter(isObj).map((s) => ({ id: strOrNull(s.id) ?? '', version: strOrNull(s.version) ?? '', attributedReason: strOrNull(s.attributedReason) }))
          : [],
      unrecognized: sel !== null ? strList(sel.unrecognized) : [],
      unavailable: sel !== null ? strList(sel.unavailable) : [],
      activation: act !== null ? strOrNull(act.status) : null,
      requests: act !== null ? intOrNull(act.requests) : null,
      requestsCarrying: act !== null ? intOrNull(act.requestsCarryingComposition) : null,
    })
  }
  return { status: rows.length > 0 ? 'recorded' : 'not-recorded', rows }
}

// ─── The whole view ──────────────────────────────────────────────────────────

export interface RevisionPanelView {
  lineage: LineageView
  execution: ExecutionView
  investigations: InvestigationsView
  continuity: ContinuityView
  procedures: ProceduresView
  /** An earlier review is linked (or claimed to be): the comparison section is shown. */
  showComparison: boolean
  /** Questions, outcomes, obligations or procedures were retained: the questions section is shown. */
  showQuestions: boolean
  /** Open points that need the person's eyes: pending earlier points, unresolved obligations, optional requests. */
  openCounts: { pendingEarlier: number; unresolvedObligations: number; optionalRequests: number }
}

/** Reads the retained revision-related records of one envelope. `view` lets a link name the current item it points to. */
export function buildRevisionView(env: ReviewEnvelope, view: ReviewView | null): RevisionPanelView {
  const docs = env.input.dossier.documents
  const lookup = (taskId: string | null, id: string): string | null => {
    if (view === null) return null
    const bare = id.includes('~') ? id.slice(id.indexOf('~') + 1) : id
    const pool = [...view.stages.filter((s) => taskId !== null && s.taskId === taskId), ...view.stages]
    for (const s of pool) {
      const c = s.claims.find((x) => x.claimId === id || x.claimId === bare)
      if (c !== undefined && c.assertion !== null) return c.assertion
    }
    return null
  }
  const lineage = readLineage(env, docs)
  const execution = readExecution(env, docs, lineage, lookup)
  const investigations = readInvestigations(env, docs)
  const continuity = readContinuity(env, docs)
  const procedures = readProcedures(env)

  const showComparison =
    lineage.kind === 'linked' ||
    lineage.kind === 'unavailable-record' ||
    lineage.kind === 'predates' ||
    (lineage.kind === 'not-committed' && lineage.previousJobId !== null) ||
    (lineage.kind === 'not-recorded' && lineage.previousJobId !== null) ||
    lineage.kind === 'unreadable' ||
    execution.status === 'pending' ||
    execution.status === 'settled' ||
    (execution.status === 'unreadable' && lineage.kind !== 'fresh')
  const showQuestions =
    (investigations.status === 'recorded' && (investigations.rows.length > 0 || investigations.settled.length > 0 || investigations.requests.length > 0)) ||
    (continuity.status === 'recorded' && continuity.rows.length > 0) ||
    procedures.status === 'recorded'
  return {
    lineage,
    execution,
    investigations,
    continuity,
    procedures,
    showComparison,
    showQuestions,
    openCounts: {
      pendingEarlier: execution.candidates.filter((c) => c.disposition === 'pending').length,
      unresolvedObligations: continuity.rows.filter((r) => r.group === 'unresolved').length,
      optionalRequests: investigations.requests.length,
    },
  }
}
