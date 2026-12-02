/**
 * review-semantic.ts — K15 SM4b: pure readers that turn the RETAINED semantic records of a review envelope
 * (SM1 interpretations, SM2 model assessments, SM3 blind inventory and comparison, SM4a context scenarios and
 * questions, and the interpretation dimension of change impact) into the view a person reads.
 *
 * Boundaries kept here (same as review-evidence.ts):
 *   - Pure and browser-safe: no node:* import, no I/O, no clock, no network, no provider call.
 *   - Everything read from task.result / task.partialResult / job.blindReview / changeImpact / context is
 *     UNTRUSTED JSON. It is read defensively and returned verbatim (never translated or reworded).
 *   - Four things stay distinct and are never merged into one "confidence" signal:
 *       1. technical stage completion (task state / reported status),
 *       2. host structure-only validation (interpretationValidation, assessmentValidation),
 *       3. source-location validity of every quote (checkSpan against the retained originals),
 *       4. the model's own judgment (assessment verdicts, interpretations, scenarios).
 *     A valid quote or a structurally valid record is never presented as semantic truth.
 *   - Absence is never "reviewed and empty": a record that is missing is 'unavailable' / 'not recorded'.
 *   - Source facts (verbatim spans of the original documents) and user facts (the separately supplied
 *     context, unverified) are kept in different fields and never mixed.
 */

import type { ReviewEnvelope, ReviewInputDocument, ReviewTaskView } from './review-types'
import {
  readNote,
  readNotes,
  readReason,
  readSpans,
  type DetailEntry,
  type ImpactReason,
  type NoteView,
  type ReviewView,
  type SpanCheck,
  type StageView,
} from './review-evidence'

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0
const strOrNull = (v: unknown): string | null => (isStr(v) ? v : null)
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : [])

function clip(s: string, max: number): string {
  if (s.length <= max) return s
  let end = max
  const last = s.charCodeAt(end - 1)
  if (last >= 0xd800 && last <= 0xdbff) end -= 1
  return `${s.slice(0, end)}…`
}

function compactText(v: unknown, max = 1500): string {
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
    out.push({ key, value: compactText(v) })
    if (out.length >= 40) break
  }
  return out
}

function issuesOf(v: unknown): { code: string; message: string }[] {
  const out: { code: string; message: string }[] = []
  if (!Array.isArray(v)) return out
  for (const i of v) if (isObj(i)) out.push({ code: isStr(i.code) ? i.code : '', message: isStr(i.message) ? i.message : '' })
  return out
}

/** A note without the keys the view already shows in dedicated fields. */
function noteWithout(v: unknown, docs: readonly ReviewInputDocument[], hide: ReadonlySet<string>): NoteView {
  const n = readNote(v, docs)
  return hide.size === 0 ? n : { ...n, detail: n.detail.filter((d) => !hide.has(d.key)) }
}

// ─── RFC 6901 pointer into the SEPARATELY supplied user context ──────────────

function resolvePointer(root: unknown, pointer: string): { found: boolean; value?: unknown } {
  if (pointer === '') return { found: true, value: root }
  if (!pointer.startsWith('/')) return { found: false }
  let cur: unknown = root
  for (const raw of pointer.slice(1).split('/')) {
    const token = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (Array.isArray(cur)) {
      if (!/^(0|[1-9][0-9]*)$/.test(token)) return { found: false }
      const i = Number(token)
      if (i >= cur.length) return { found: false }
      cur = cur[i]
    } else if (isObj(cur)) {
      if (!Object.prototype.hasOwnProperty.call(cur, token)) return { found: false }
      cur = cur[token]
    } else {
      return { found: false }
    }
  }
  return { found: true, value: cur }
}

function stringLeaves(v: unknown, out: string[] = [], depth = 0): string[] {
  if (out.length > 200 || depth > 8) return out
  if (isStr(v)) out.push(v)
  else if (Array.isArray(v)) v.forEach((x) => stringLeaves(x, out, depth + 1))
  else if (isObj(v)) Object.keys(v).forEach((k) => stringLeaves(v[k], out, depth + 1))
  return out
}

// ─── SM4a: scenarios and questions ───────────────────────────────────────────

export type ContextStatus = 'supplied' | 'unknown' | 'conflicting' | 'unreadable'
export type RefResolution = 'located' | 'not-located' | 'no-context' | 'note-only'

export interface ContextRefView {
  path: string | null
  quote: string | null
  note: string | null
  /** Re-checked here against the context retained in THIS envelope (never trusted from the model). */
  resolution: RefResolution
  /** What the user's context holds at that path (text of the user's own words); null when none. */
  userValue: string | null
}

export interface ScenarioView {
  key: string
  id: string | null
  summary: string | null
  possibleEffect: string | null
  /** What the SOURCE says: verbatim spans, each checked against the retained originals. */
  sourceEvidence: SpanCheck[]
  /**
   * Set only when the backend `hostCarriedEvidence` marker passed the strict check (reconciliation stage,
   * expected by / stage / source, evidenceKeys equal to the keys of the last `count` scenario evidence entries,
   * all of them verified against the retained originals). `count` is the number of source references the review
   * system restored from earlier in this review. Null for legacy, unmarked, malformed or forged markers.
   */
  hostRestored: { count: number } | null
  /** What the USER stated (or did not): unverified, never a source assertion. */
  contextStatus: ContextStatus
  refs: ContextRefView[]
  missingFact: string | null
  contextNote: string | null
  detail: DetailEntry[]
}

export interface QuestionView {
  key: string
  id: string | null
  question: string | null
  why: string | null
  scenarioIds: string[]
  scenarios: { id: string; summary: string | null }[]
}

function readRef(raw: unknown, context: unknown, contextSupplied: boolean): ContextRefView {
  if (!isObj(raw)) return { path: null, quote: null, note: null, resolution: 'note-only', userValue: null }
  const path = isStr(raw.path) ? raw.path : null
  const quote = isStr(raw.quote) ? raw.quote : null
  const note = isStr(raw.note) ? raw.note : null
  if (!contextSupplied) return { path, quote, note, resolution: 'no-context', userValue: null }
  if (path === null && quote === null) return { path, quote, note, resolution: 'note-only', userValue: null }
  if (path !== null) {
    const r = resolvePointer(context, path)
    if (!r.found) return { path, quote, note, resolution: 'not-located', userValue: null }
    if (quote !== null && !stringLeaves(r.value).some((s) => s.includes(quote))) {
      return { path, quote, note, resolution: 'not-located', userValue: compactText(r.value, 600) }
    }
    return { path, quote, note, resolution: 'located', userValue: compactText(r.value, 600) }
  }
  const hit = stringLeaves(context).some((s) => quote !== null && s.includes(quote))
  return { path, quote, note, resolution: hit ? 'located' : 'not-located', userValue: hit ? quote : null }
}

// `hostCarriedEvidence` is never shown as a raw detail entry (valid, malformed or forged): the raw marker is
// not proof of anything. Only the strictly validated count (hostRestored) is shown.
const SCENARIO_KNOWN = new Set(['id', 'summary', 'possibleEffect', 'evidence', 'context', 'hostCarriedEvidence'])

/** Canonical text of a JSON value (sorted object keys), the same convention as backend visual-evidence.mjs. */
function canonicalText(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalText).join(',')}]`
  if (isObj(v)) {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalText(v[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/** Stable location key of one evidence entry, same convention as backend evidenceKey (text span or page evidence). */
function evidenceKeyOf(entry: unknown): string | null {
  if (!isObj(entry)) return null
  if (entry.kind === 'page-evidence') {
    return `page|${String(entry.documentId)}|${String(entry.mediaIdentity)}|${String(entry.page)}|${entry.region === undefined ? '' : canonicalText(entry.region)}`
  }
  return `${String(entry.documentId)}|${String(entry.hash)}|${String(entry.start)}|${String(entry.end)}`
}

/** A cited entry that is source-verified (text span) or a page reference linked to this envelope's original. */
function entryVerified(c: SpanCheck): boolean {
  if (c.status === 'verified') return true
  return c.status === 'unavailable' && c.reason === 'page-reference' && c.page.link === 'linked'
}

/**
 * Strict check of the backend `hostCarriedEvidence` marker on one applicability scenario. Returns the restored
 * count only when: the scenario belongs to a reconciliation stage and is not itself a retained input copy; the
 * marker names by 'host', stage 'directed-reconciliation' and source 'input-history'; count is a positive safe
 * integer no larger than the scenario's evidence length; evidenceKeys is an array of exactly `count` strings
 * equal, in order, to the stable keys of the LAST `count` evidence entries (the restored tail the host
 * appends); and each of those entries is verified against the retained originals. Anything else returns null.
 * The marker's note and evidenceKeys are never shown.
 */
/**
 * Host-owned corroboration for scenario markers. Built from the RAW issues of the same stage record and the
 * stage's raw interpretations. A marker is corroborated only by exactly one `applicability-evidence-carried-
 * forward` issue that names by 'host', the reconciliation stage, the SAME interpretation id and scenario id,
 * the same count and the same evidenceKeys (compared structurally, never by parsing the message). A
 * neighbouring scenario's issue never matches, and an interpretation id or scenario id that is not unique in
 * the stage record is never corroborated (the host never carries forward on an ambiguous identity).
 */
export interface ScenarioCorroboration {
  hasHostIssue: (interpretationId: string, scenarioId: string, count: unknown, evidenceKeys: unknown) => boolean
  /** Same for an alternative reading, identified by its owner id and normalized (trim + lowercase) summary. */
  hasAlternativeIssue: (interpretationId: string, summary: string, count: unknown, evidenceKeys: unknown) => boolean
}

const NO_CORROBORATION: ScenarioCorroboration = { hasHostIssue: () => false, hasAlternativeIssue: () => false }

const normSummary = (a: unknown): string | null => (isObj(a) && isStr(a.summary) && a.summary.trim() !== '' ? a.summary.trim().toLowerCase() : null)

function makeCorroboration(rawIssues: unknown, rawInterpretations: unknown): ScenarioCorroboration {
  if (!Array.isArray(rawIssues) || !Array.isArray(rawInterpretations)) return NO_CORROBORATION
  const hostIssues = (code: string) =>
    rawIssues.filter((i): i is Record<string, unknown> => isObj(i) && i.code === code && i.by === 'host' && i.stage === 'directed-reconciliation')
  const issues = hostIssues('applicability-evidence-carried-forward')
  const altIssues = hostIssues('alternative-evidence-carried-forward')
  if (issues.length === 0 && altIssues.length === 0) return NO_CORROBORATION
  const sameKeys = (a: unknown, b: unknown): boolean =>
    Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((k, i) => isStr(k) && k === b[i])
  return {
    hasHostIssue(interpretationId, scenarioId, count, evidenceKeys) {
      const owners = rawInterpretations.filter((x) => isObj(x) && x.id === interpretationId)
      if (owners.length !== 1) return false
      const owner = owners[0] as Record<string, unknown>
      if (!Array.isArray(owner.applicability) || owner.applicability.filter((s) => isObj(s) && s.id === scenarioId).length !== 1) return false
      const hits = issues.filter(
        (i) =>
          i.interpretationId === interpretationId &&
          i.scenarioId === scenarioId &&
          typeof count === 'number' &&
          i.count === count &&
          sameKeys(i.evidenceKeys, evidenceKeys),
      )
      return hits.length === 1
    },
    hasAlternativeIssue(interpretationId, summary, count, evidenceKeys) {
      const owners = rawInterpretations.filter((x) => isObj(x) && x.id === interpretationId)
      if (owners.length !== 1) return false
      const owner = owners[0] as Record<string, unknown>
      if (owner.retainedFromInput === true || !Array.isArray(owner.alternativeReadings)) return false
      if (owner.alternativeReadings.filter((a) => normSummary(a) === summary).length !== 1) return false
      const hits = altIssues.filter(
        (i) =>
          i.interpretationId === interpretationId &&
          i.summary === summary &&
          typeof count === 'number' &&
          i.count === count &&
          sameKeys(i.evidenceKeys, evidenceKeys),
      )
      return hits.length === 1
    },
  }
}

function scenarioRestoredCount(
  raw: Record<string, unknown>,
  checks: readonly SpanCheck[],
  reconciled: boolean,
  ownerId: string | null,
  corroboration: ScenarioCorroboration,
): number | null {
  if (!reconciled || raw.retainedFromInput === true || !isObj(raw.hostCarriedEvidence) || !Array.isArray(raw.evidence)) return null
  const m = raw.hostCarriedEvidence
  // The marker alone is model-reachable history. It counts only with a host-owned issue of the same stage
  // record for this interpretation, scenario and evidence (all ids unique in the stage record).
  const sid = isStr(raw.id) && raw.id !== '' ? raw.id : null
  if (ownerId === null || sid === null || !corroboration.hasHostIssue(ownerId, sid, m.count, m.evidenceKeys)) return null
  return restoredTail(m, raw.evidence, checks)
}

/**
 * Shared E2 verification of a host marker against the entry's own evidence: by 'host', the reconciliation
 * stage, source 'input-history', a positive safe-integer count no larger than the evidence length, and
 * evidenceKeys equal, in order, to the stable keys of the LAST `count` evidence entries, each verified against
 * the retained originals (text span, or page reference linked to this envelope). Returns the count or null.
 */
function restoredTail(m: Record<string, unknown>, evidence: readonly unknown[], checks: readonly SpanCheck[]): number | null {
  if (m.by !== 'host' || m.stage !== 'directed-reconciliation' || m.source !== 'input-history') return null
  const c = m.count
  const total = evidence.length
  if (typeof c !== 'number' || !Number.isSafeInteger(c) || c < 1 || c > total || checks.length !== total) return null
  if (!Array.isArray(m.evidenceKeys) || m.evidenceKeys.length !== c) return null
  const start = total - c
  for (let i = 0; i < c; i += 1) {
    const k = m.evidenceKeys[i]
    if (!isStr(k) || k !== evidenceKeyOf(evidence[start + i])) return null
    const check = checks[start + i]
    if (check === undefined || !entryVerified(check)) return null
  }
  return c
}

function readScenario(raw: unknown, index: number, owner: string, docs: readonly ReviewInputDocument[], context: unknown, contextSupplied: boolean, reconciled: boolean, ownerId: string | null, corroboration: ScenarioCorroboration): ScenarioView {
  const key = `${owner}/sc#${index + 1}`
  if (!isObj(raw)) {
    return { key, id: null, summary: null, possibleEffect: null, sourceEvidence: [], hostRestored: null, contextStatus: 'unreadable', refs: [], missingFact: null, contextNote: null, detail: [{ key: 'value', value: compactText(raw) }] }
  }
  const sourceEvidence = readSpans(raw.evidence, docs)
  const restored = scenarioRestoredCount(raw, sourceEvidence, reconciled, ownerId, corroboration)
  const c = isObj(raw.context) ? raw.context : null
  const status: ContextStatus = c !== null && (c.status === 'supplied' || c.status === 'unknown' || c.status === 'conflicting') ? c.status : 'unreadable'
  return {
    key,
    id: isStr(raw.id) && raw.id !== '' ? raw.id : null,
    summary: strOrNull(raw.summary),
    possibleEffect: strOrNull(raw.possibleEffect),
    sourceEvidence,
    hostRestored: restored !== null ? { count: restored } : null,
    contextStatus: status,
    refs: c !== null && Array.isArray(c.refs) ? c.refs.map((r) => readRef(r, context, contextSupplied)) : [],
    missingFact: c !== null ? strOrNull(c.missingFact) : null,
    contextNote: c !== null ? strOrNull(c.note) : null,
    detail: detailOf(raw, SCENARIO_KNOWN),
  }
}

function readQuestion(raw: unknown, index: number, owner: string, scenarios: readonly ScenarioView[]): QuestionView {
  const key = `${owner}/q#${index + 1}`
  if (!isObj(raw)) return { key, id: null, question: null, why: null, scenarioIds: [], scenarios: [] }
  const ids = strList(raw.scenarioIds)
  return {
    key,
    id: isStr(raw.id) && raw.id !== '' ? raw.id : null,
    question: strOrNull(raw.question),
    why: strOrNull(raw.why),
    scenarioIds: ids,
    scenarios: ids.map((id) => ({ id, summary: scenarios.find((s) => s.id === id)?.summary ?? null })),
  }
}

// ─── SM1: interpretations ────────────────────────────────────────────────────

/**
 * Strict check of the backend `hostCarriedEvidence` marker on one alternative reading. Returns the restored
 * count only when the alternative belongs to a reconciliation stage, the marker names the expected by / stage /
 * source, and count is a positive safe integer no larger than the alternative's own evidence length. The
 * marker's note and evidenceKeys are never read or shown. Anything else returns null (the marker then stays in
 * the ordinary detail list).
 */
/**
 * Restored count for one alternative reading, or null. Requires an actual reconciliation, a non-retained
 * owner and alternative, a host-owned issue of the same stage record naming the same unique owner, unique
 * normalized summary, count and ordered evidenceKeys, and the shared verified-tail check. The marker's note
 * and evidenceKeys are never shown.
 */
function hostCarriedCount(alt: unknown, docs: readonly ReviewInputDocument[], reconciled: boolean, ownerId: string | null, corroboration: ScenarioCorroboration): number | null {
  if (!reconciled || ownerId === null || !isObj(alt) || alt.retainedFromInput === true || !isObj(alt.hostCarriedEvidence) || !Array.isArray(alt.evidence)) return null
  const m = alt.hostCarriedEvidence
  const summary = normSummary(alt)
  if (summary === null || !corroboration.hasAlternativeIssue(ownerId, summary, m.count, m.evidenceKeys)) return null
  return restoredTail(m, alt.evidence, readSpans(alt.evidence, docs))
}

function readAlternatives(
  v: unknown,
  docs: readonly ReviewInputDocument[],
  reconciled: boolean,
  ownerId: string | null,
  ownerRetained: boolean,
  corroboration: ScenarioCorroboration,
): NoteView[] {
  // The raw marker is never shown as detail, valid or not.
  const notes = readNotes(v, docs).map((n) => ({ ...n, detail: n.detail.filter((d) => d.key !== 'hostCarriedEvidence') }))
  if (!reconciled || ownerRetained || !Array.isArray(v)) return notes
  return notes.map((n, i) => {
    const count = hostCarriedCount(v[i], docs, true, ownerId, corroboration)
    return count === null ? n : { ...n, hostCarried: { count } }
  })
}

export interface QualifierView {
  kind: string | null
  id: string | null
  status: string | null
  relatesTo: string[]
  note: NoteView
}

export interface InterpretationView {
  key: string
  taskId: string
  id: string | null
  index: number
  summary: string | null
  possibleEffect: string | null
  /** Claims this interpretation refines (ids as retained). */
  claimIds: string[]
  actor: NoteView[]
  action: NoteView[]
  provisionNote: NoteView[]
  provisionEvidence: SpanCheck[]
  provisionDetail: DetailEntry[]
  qualifiers: QualifierView[]
  distinctions: { category: string | null; note: NoteView }[]
  alternatives: NoteView[]
  unresolved: { kind: string | null; note: NoteView }[]
  counter: SpanCheck[]
  /** The model's own embedded assessment field, when it wrote one (model-attributed). */
  embeddedAssessment: NoteView[]
  scenarios: ScenarioView[]
  questions: QuestionView[]
  /** Host STRUCTURE-ONLY check. 'unknown' = no validation record was retained for it. */
  structure: 'valid' | 'invalid' | 'unknown'
  structureIssues: { code: string; message: string }[]
  unresolvedRefs: { kind: string; ref: string }[]
  detail: DetailEntry[]
}

const INTERP_KNOWN = new Set([
  'id',
  'summary',
  'possibleEffect',
  'claimIds',
  'provision',
  'qualifiers',
  'distinctions',
  'alternativeReadings',
  'unresolved',
  'counterEvidence',
  'applicability',
  'questions',
  'assessment',
])
const PROVISION_KNOWN = new Set(['evidence', 'actor', 'action', 'note'])

function readInterpretation(
  raw: unknown,
  index: number,
  taskId: string,
  docs: readonly ReviewInputDocument[],
  validation: Record<string, unknown> | null,
  context: unknown,
  contextSupplied: boolean,
  reconciled: boolean,
  corroboration: ScenarioCorroboration = NO_CORROBORATION,
): InterpretationView {
  const vItem =
    validation !== null && Array.isArray(validation.items) ? validation.items.find((x) => isObj(x) && x.index === index) : undefined
  const vObj = isObj(vItem) ? vItem : null
  const structure: InterpretationView['structure'] = vObj === null ? 'unknown' : vObj.structure === 'valid' ? 'valid' : vObj.structure === 'invalid' ? 'invalid' : 'unknown'
  const unresolvedRefs: InterpretationView['unresolvedRefs'] = []
  if (vObj !== null && Array.isArray(vObj.unresolvedReferences)) {
    for (const r of vObj.unresolvedReferences) if (isObj(r) && isStr(r.kind) && isStr(r.ref)) unresolvedRefs.push({ kind: r.kind, ref: r.ref })
  }
  const structureIssues = vObj !== null ? issuesOf(vObj.issues) : []
  const base = { taskId, index, structure, structureIssues, unresolvedRefs }
  if (!isObj(raw)) {
    return {
      ...base,
      key: `${taskId}::i#${index + 1}`,
      id: null,
      summary: null,
      possibleEffect: null,
      claimIds: [],
      actor: [],
      action: [],
      provisionNote: [],
      provisionEvidence: [],
      provisionDetail: [],
      qualifiers: [],
      distinctions: [],
      alternatives: [],
      unresolved: [],
      counter: [],
      embeddedAssessment: [],
      scenarios: [],
      questions: [],
      structure: 'invalid',
      detail: [{ key: 'value', value: compactText(raw) }],
    }
  }
  const id = isStr(raw.id) && raw.id !== '' ? raw.id : null
  const key = `${taskId}::i${id !== null ? id : `#${index + 1}`}`
  const prov = isObj(raw.provision) ? raw.provision : null
  const scenarios = Array.isArray(raw.applicability) ? raw.applicability.map((s, i) => readScenario(s, i, key, docs, context, contextSupplied, reconciled, id, corroboration)) : []
  const questions = Array.isArray(raw.questions) ? raw.questions.map((q, i) => readQuestion(q, i, key, scenarios)) : []
  return {
    ...base,
    key,
    id,
    summary: strOrNull(raw.summary),
    possibleEffect: strOrNull(raw.possibleEffect),
    claimIds: strList(raw.claimIds),
    actor: prov ? readNotes(prov.actor, docs) : [],
    action: prov ? readNotes(prov.action, docs) : [],
    provisionNote: prov ? readNotes(prov.note, docs) : [],
    provisionEvidence: prov ? readSpans(prov.evidence, docs) : [],
    provisionDetail: prov ? detailOf(prov, PROVISION_KNOWN) : [],
    qualifiers: Array.isArray(raw.qualifiers)
      ? raw.qualifiers.map((q): QualifierView => {
          const o = isObj(q) ? q : null
          return {
            kind: o ? strOrNull(o.kind) : null,
            id: o ? strOrNull(o.id) : null,
            status: o ? strOrNull(o.status) : null,
            relatesTo: o ? strList(o.relatesTo) : [],
            note: noteWithout(q, docs, new Set(['kind', 'id', 'status', 'relatesTo'])),
          }
        })
      : [],
    distinctions: Array.isArray(raw.distinctions)
      ? raw.distinctions.map((d) => ({ category: isObj(d) ? strOrNull(d.category) : null, note: noteWithout(d, docs, new Set(['category'])) }))
      : [],
    alternatives: readAlternatives(raw.alternativeReadings, docs, reconciled, id, raw.retainedFromInput === true, corroboration),
    unresolved: Array.isArray(raw.unresolved)
      ? raw.unresolved.map((u) => ({ kind: isObj(u) ? strOrNull(u.kind) : null, note: noteWithout(u, docs, new Set(['kind'])) }))
      : [],
    counter: readSpans(raw.counterEvidence, docs),
    embeddedAssessment: raw.assessment !== undefined ? [readNote(raw.assessment, docs)] : [],
    scenarios,
    questions,
    detail: detailOf(raw, INTERP_KNOWN),
  }
}

export interface ValidationSummary {
  valid: number
  invalid: number
  total: number
  /** What the host check covered, as the record states it ('structure-only'). */
  scope: string | null
}

export interface ApplicabilitySummary {
  contextSupplied: boolean | null
  contextNature: string | null
  scenarios: number | null
  supplied: number | null
  unknown: number | null
  conflicting: number | null
  questions: number | null
}

// ─── SM2: model assessments ──────────────────────────────────────────────────

export type TargetState = 'assessed' | 'unassessed' | 'invalid' | 'conflicting' | 'unavailable' | 'unknown'
const TARGET_STATES: ReadonlySet<string> = new Set(['assessed', 'unassessed', 'invalid', 'conflicting', 'unavailable'])

export interface AssessmentBody {
  verdict: string | null
  explanation: string | null
  evidence: SpanCheck[]
  counter: SpanCheck[]
  conditions: NoteView[]
  alternatives: NoteView[]
  missingPremises: NoteView[]
  checks: { name: string; note: NoteView }[]
  detail: DetailEntry[]
}

export interface AssessmentTargetView {
  key: string
  targetKind: string | null
  targetId: string | null
  /** What the target says (claim assertion / interpretation summary) when it could be found in this review. */
  targetText: string | null
  state: TargetState
  producedBy: string | null
  verdict: string | null
  /** The model's text as retained. Present even when the host found it malformed (state 'invalid'). */
  body: AssessmentBody | null
  structureIssues: { code: string; message: string }[]
  origin: 'own' | 'inherited' | null
  producer: string | null
  revises: { verdict: string | null; producer: string | null; sourced: boolean | null } | null
}

export interface StageAssessmentView {
  taskId: string
  /** At least one of coverage / assessments was retained by this stage. */
  recorded: boolean
  /** The host coverage record itself was retained. */
  coverageKnown: boolean
  semanticCoverage: string | null
  counts: { targets: number | null; assessed: number | null; unassessed: number | null; invalid: number | null; conflicting: number | null; unavailable: number | null }
  byVerdict: { verdict: string; n: number }[]
  reason: string | null
  unavailableReason: string | null
  targets: AssessmentTargetView[]
  unknownTargets: { index: number | null; targetKind: string | null; targetId: string | null }[]
}

const ASSESS_KNOWN = new Set(['targetKind', 'targetId', 'verdict', 'explanation', 'evidence', 'counterEvidence', 'conditions', 'alternativeReadings', 'missingPremises', 'checks'])

function readAssessmentBody(raw: unknown, docs: readonly ReviewInputDocument[]): AssessmentBody | null {
  if (!isObj(raw)) return null
  const checks: AssessmentBody['checks'] = []
  if (isObj(raw.checks)) {
    for (const name of Object.keys(raw.checks)) checks.push({ name, note: readNote(raw.checks[name], docs) })
  }
  return {
    verdict: strOrNull(raw.verdict),
    explanation: strOrNull(raw.explanation),
    evidence: readSpans(raw.evidence, docs),
    counter: readSpans(raw.counterEvidence, docs),
    conditions: readNotes(raw.conditions, docs),
    alternatives: readNotes(raw.alternativeReadings, docs),
    missingPremises: readNotes(raw.missingPremises, docs),
    checks,
    detail: detailOf(raw, ASSESS_KNOWN),
  }
}

type TextLookup = (kind: string | null, id: string | null, producedBy: string | null) => string | null

function producerName(p: unknown): string | null {
  return isObj(p) && isStr(p.stage) ? p.stage : null
}

function readStageAssessment(taskId: string, rec: Record<string, unknown>, docs: readonly ReviewInputDocument[], lookup: TextLookup): StageAssessmentView {
  const assessments = Array.isArray(rec.assessments) ? rec.assessments : null
  const cov = isObj(rec.assessmentCoverage) ? rec.assessmentCoverage : null
  const validation = isObj(rec.assessmentValidation) && Array.isArray(rec.assessmentValidation.items) ? rec.assessmentValidation.items : []
  const provenance = Array.isArray(rec.assessmentProvenance) ? rec.assessmentProvenance : []
  const n = (v: unknown): number | null => (isInt(v) ? v : null)
  const counts: Record<string, unknown> = cov !== null && isObj(cov.counts) ? cov.counts : {}
  const byVerdict: StageAssessmentView['byVerdict'] = []
  if (isObj(counts.byVerdict)) {
    for (const k of Object.keys(counts.byVerdict)) {
      const c = (counts.byVerdict as Record<string, unknown>)[k]
      if (isInt(c)) byVerdict.push({ verdict: k, n: c })
    }
  }
  const viewBase: Omit<StageAssessmentView, 'targets' | 'unknownTargets'> = {
    taskId,
    recorded: assessments !== null || cov !== null,
    coverageKnown: cov !== null,
    semanticCoverage: cov !== null ? strOrNull(cov.semanticCoverage) : null,
    counts: {
      targets: n(counts.targets),
      assessed: n(counts.assessed),
      unassessed: n(counts.unassessed),
      invalid: n(counts.invalid),
      conflicting: n(counts.conflicting),
      unavailable: n(counts.unavailable),
    },
    byVerdict,
    reason: cov !== null ? strOrNull(cov.reason) : null,
    unavailableReason: cov !== null ? strOrNull(cov.unavailableReason) : null,
  }

  const itemAt = (list: unknown[], index: number): Record<string, unknown> | null => {
    const hit = list.find((x) => isObj(x) && x.index === index)
    return isObj(hit) ? hit : null
  }
  const bodyAt = (index: number | null): AssessmentBody | null => (index !== null && assessments !== null ? readAssessmentBody(assessments[index], docs) : null)
  const provAt = (index: number | null): Pick<AssessmentTargetView, 'origin' | 'producer' | 'revises'> => {
    const p = index !== null ? itemAt(provenance, index) : null
    if (p === null) return { origin: null, producer: null, revises: null }
    const rev = isObj(p.revises) ? p.revises : null
    return {
      origin: p.origin === 'own' || p.origin === 'inherited' ? p.origin : null,
      producer: producerName(p.producer),
      revises: rev ? { verdict: strOrNull(rev.verdict), producer: producerName(rev.producer), sourced: typeof rev.sourced === 'boolean' ? rev.sourced : null } : null,
    }
  }

  const targets: AssessmentTargetView[] = []
  const unknownTargets: StageAssessmentView['unknownTargets'] = []
  if (cov !== null && Array.isArray(cov.targets)) {
    cov.targets.forEach((t, i) => {
      if (!isObj(t)) return
      const kind = strOrNull(t.kind)
      const id = strOrNull(t.id)
      const idx = isInt(t.assessmentIndex) ? t.assessmentIndex : null
      const producedBy = strOrNull(t.producedBy)
      const v = idx !== null ? itemAt(validation, idx) : null
      targets.push({
        key: `${taskId}::a${i + 1}`,
        targetKind: kind,
        targetId: id,
        targetText: lookup(kind, id, producedBy),
        state: isStr(t.state) && TARGET_STATES.has(t.state) ? (t.state as TargetState) : 'unknown',
        producedBy,
        verdict: strOrNull(t.verdict),
        body: bodyAt(idx),
        structureIssues: v !== null ? issuesOf(v.issues) : [],
        ...provAt(idx),
      })
    })
    if (Array.isArray(cov.unknownTargets)) {
      for (const u of cov.unknownTargets) {
        if (isObj(u)) unknownTargets.push({ index: isInt(u.index) ? u.index : null, targetKind: strOrNull(u.targetKind), targetId: strOrNull(u.targetId) })
      }
    }
  } else if (assessments !== null) {
    // No host coverage record: show what the model wrote, with an explicit unknown state. Never "assessed".
    assessments.forEach((a, i) => {
      const o = isObj(a) ? a : null
      const kind = o ? strOrNull(o.targetKind) : null
      const id = o ? strOrNull(o.targetId) : null
      const v = itemAt(validation, i)
      targets.push({
        key: `${taskId}::a${i + 1}`,
        targetKind: kind,
        targetId: id,
        targetText: lookup(kind, id, null),
        state: 'unknown',
        producedBy: null,
        verdict: o ? strOrNull(o.verdict) : null,
        body: bodyAt(i),
        structureIssues: v !== null ? issuesOf(v.issues) : [],
        ...provAt(i),
      })
    })
  }
  return { ...viewBase, targets, unknownTargets }
}

// ─── SM3: blind inventory and comparison ─────────────────────────────────────

export interface ObservationView {
  key: string
  id: string | null
  assertion: string | null
  actor: NoteView[]
  scope: NoteView[]
  conditions: NoteView[]
  exceptions: NoteView[]
  missingPremises: NoteView[]
  alternatives: NoteView[]
  supporting: SpanCheck[]
  counter: SpanCheck[]
  /** The engine's own source check of this observation. 'unknown' = no list was retained. */
  verification: 'verified' | 'unverified' | 'unknown'
  detail: DetailEntry[]
}

export interface InventoryView {
  taskId: string
  taskState: string
  origin: 'result' | 'partial'
  reportedStatus: string | null
  truncated: boolean | null
  observationsKnown: boolean
  observations: ObservationView[]
  missingPremises: NoteView[]
  /** Technically complete: status complete, not truncated, no issues, valid claim graph. Never "exhaustive". */
  technicalComplete: boolean
  digest: string | null
  isolation: { policy: string | null; priorFindingsVisible: boolean | null; freshStageSession: boolean | null; visibleInputs: string[] } | null
  issues: { code: string; message: string }[]
}

const OBS_KNOWN = new Set(['id', 'assertion', 'actor', 'scope', 'conditions', 'exceptions', 'supportingEvidence', 'counterEvidence', 'missingPremises', 'alternativeInterpretations', 'alternatives', 'alternativeReadings', 'dependsOnClaimIds', 'sourceDependencies', 'dependenciesComplete'])

function readObservation(raw: unknown, index: number, taskId: string, docs: readonly ReviewInputDocument[], verified: Set<string> | null, unverified: Set<string> | null): ObservationView {
  const key = `${taskId}::o#${index + 1}`
  if (!isObj(raw)) {
    return { key, id: null, assertion: null, actor: [], scope: [], conditions: [], exceptions: [], missingPremises: [], alternatives: [], supporting: [], counter: [], verification: 'unknown', detail: [{ key: 'value', value: compactText(raw) }] }
  }
  const id = isStr(raw.id) && raw.id !== '' ? raw.id : null
  let verification: ObservationView['verification'] = 'unknown'
  if (id !== null) {
    if (unverified !== null && unverified.has(id)) verification = 'unverified'
    else if (verified !== null && verified.has(id)) verification = 'verified'
  }
  return {
    key,
    id,
    assertion: strOrNull(raw.assertion),
    actor: readNotes(raw.actor, docs),
    scope: readNotes(raw.scope, docs),
    conditions: readNotes(raw.conditions, docs),
    exceptions: readNotes(raw.exceptions, docs),
    missingPremises: readNotes(raw.missingPremises, docs),
    alternatives: [...readNotes(raw.alternativeInterpretations, docs), ...readNotes(raw.alternatives, docs), ...readNotes(raw.alternativeReadings, docs)],
    supporting: readSpans(raw.supportingEvidence, docs),
    counter: readSpans(raw.counterEvidence, docs),
    verification,
    detail: detailOf(raw, OBS_KNOWN),
  }
}

function readInventory(task: ReviewTaskView, origin: 'result' | 'partial', rec: Record<string, unknown>, docs: readonly ReviewInputDocument[]): InventoryView {
  const list = Array.isArray(rec.observations) ? rec.observations : null
  const verified = Array.isArray(rec.verifiedObservationIds) ? new Set(strList(rec.verifiedObservationIds)) : null
  const unverified = Array.isArray(rec.unverifiedObservationIds) ? new Set(strList(rec.unverifiedObservationIds)) : null
  const iso = isObj(rec.isolation) ? rec.isolation : null
  const issues = issuesOf(rec.issues)
  return {
    taskId: task.id,
    taskState: task.state,
    origin,
    reportedStatus: strOrNull(rec.status),
    truncated: typeof rec.truncated === 'boolean' ? rec.truncated : null,
    observationsKnown: list !== null,
    observations: list !== null ? list.map((o, i) => readObservation(o, i, task.id, docs, verified, unverified)) : [],
    missingPremises: readNotes(rec.missingPremises, docs),
    technicalComplete:
      task.state === 'completed' && origin === 'result' && rec.status === 'complete' && rec.truncated === false && issues.length === 0 && rec.claimGraphValid === true && list !== null,
    digest: strOrNull(rec.inventoryDigest),
    isolation: iso
      ? {
          policy: strOrNull(iso.policy),
          priorFindingsVisible: typeof iso.priorFindingsVisible === 'boolean' ? iso.priorFindingsVisible : null,
          freshStageSession: typeof iso.freshStageSession === 'boolean' ? iso.freshStageSession : null,
          visibleInputs: strList(iso.visibleInputs),
        }
      : null,
    issues,
  }
}

export interface ComparisonEntryView {
  observationId: string | null
  relation: string | null
  claimIds: string[]
  interpretationIds: string[]
  note: NoteView
}

export interface ComparisonView {
  taskId: string
  taskState: string
  origin: 'result' | 'partial'
  /** The omission record says a blind inventory took part. null = no such statement retained (historical). */
  blindPerformed: boolean | null
  blindReason: string | null
  inventoryStatus: string | null
  independentInventoryComplete: boolean | null
  digest: string | null
  /** A comparison record exists (only present when an inventory was supplied to the comparison). */
  hasComparison: boolean
  entries: ComparisonEntryView[]
  accounted: string[]
  unaccounted: string[]
  invalidEntryIndexes: number[]
  allAddressed: boolean | null
  hostNote: string | null
}

function readComparison(task: ReviewTaskView, origin: 'result' | 'partial', rec: Record<string, unknown>, docs: readonly ReviewInputDocument[]): ComparisonView {
  const b = isObj(rec.blindReview) ? rec.blindReview : null
  const c = isObj(rec.comparison) ? rec.comparison : null
  const hide = new Set(['observationId', 'relation', 'claimIds', 'interpretationIds'])
  return {
    taskId: task.id,
    taskState: task.state,
    origin,
    blindPerformed: b !== null && typeof b.performed === 'boolean' ? b.performed : null,
    blindReason: b !== null ? strOrNull(b.reason) : null,
    inventoryStatus: b !== null ? strOrNull(b.inventoryStatus) : null,
    independentInventoryComplete: b !== null && typeof b.independentInventoryComplete === 'boolean' ? b.independentInventoryComplete : null,
    digest: b !== null ? strOrNull(b.digest) : null,
    hasComparison: c !== null,
    entries:
      c !== null && Array.isArray(c.entries)
        ? c.entries.map((e) => {
            const o = isObj(e) ? e : null
            return {
              observationId: o ? strOrNull(o.observationId) : null,
              relation: o ? strOrNull(o.relation) : null,
              claimIds: o ? strList(o.claimIds) : [],
              interpretationIds: o ? strList(o.interpretationIds) : [],
              note: noteWithout(e, docs, hide),
            }
          })
        : [],
    accounted: c !== null ? strList(c.accountedObservationIds) : [],
    unaccounted: c !== null ? strList(c.unaccountedObservationIds) : [],
    invalidEntryIndexes: c !== null && Array.isArray(c.invalidEntryIndexes) ? c.invalidEntryIndexes.filter(isInt) : [],
    allAddressed: c !== null && typeof c.allObservationsAddressed === 'boolean' ? c.allObservationsAddressed : null,
    hostNote: c !== null ? strOrNull(c.note) : null,
  }
}

export type BlindStatusKind =
  | 'completed' // retained records confirm a complete inventory AND a complete comparison bound to it
  | 'unconfirmed' // the job says completed but the retained records cannot confirm it
  | 'not-performed' // baseline, or a job frozen without an inventory (historical, never relabeled)
  | 'inventory-incomplete' // inventory stage not complete (running / partial / failed / unknown / not complete)
  | 'comparison-pending'
  | 'comparison-incomplete' // comparison stage not complete
  | 'not-recorded' // the envelope carries no blindReview record (older server) -> unperformed, never completed
  | 'unreadable'

export interface BlindReviewView {
  kind: BlindStatusKind
  /** The status string exactly as the job reported it. */
  reported: string | null
  reason: string | null
  historical: boolean
  inventoryState: string | null
  comparisonState: string | null
  digest: string | null
  policy: string | null
}

function readBlindReview(env: ReviewEnvelope, inventory: InventoryView | null, comparison: ComparisonView | null): BlindReviewView {
  const raw = (env.job as unknown as Record<string, unknown>).blindReview
  if (raw === undefined) return { kind: 'not-recorded', reported: null, reason: null, historical: false, inventoryState: null, comparisonState: null, digest: null, policy: null }
  if (!isObj(raw) || !isStr(raw.status)) return { kind: 'unreadable', reported: null, reason: null, historical: false, inventoryState: null, comparisonState: null, digest: null, policy: null }
  const status = raw.status
  const meta = {
    reported: status,
    reason: strOrNull(raw.reason),
    historical: raw.historical === true,
    inventoryState: strOrNull(raw.inventoryState),
    comparisonState: strOrNull(raw.comparisonState),
    digest: strOrNull(raw.inventoryDigest),
    policy: strOrNull(raw.policy),
  }
  let kind: BlindStatusKind
  if (status === 'completed') {
    const confirmed =
      inventory !== null &&
      inventory.technicalComplete &&
      comparison !== null &&
      comparison.taskState === 'completed' &&
      comparison.blindPerformed === true &&
      comparison.independentInventoryComplete === true &&
      (meta.digest === null || comparison.digest === null || meta.digest === comparison.digest)
    kind = confirmed ? 'completed' : 'unconfirmed'
  } else if (status === 'not-performed') kind = 'not-performed'
  else if (status === 'comparison-pending') kind = 'comparison-pending'
  else if (status.startsWith('inventory-')) kind = 'inventory-incomplete'
  else if (status.startsWith('comparison-')) kind = 'comparison-incomplete'
  else kind = 'unreadable'
  return { kind, ...meta }
}

// ─── First vertical: rule / exception relations ─────────────────────────────

/**
 * What a reader is shown about one relation. Derived conservatively from two separate things and never merged:
 * the model's own judgment (kind, scope verdict, conditions: attributed to the model) and the host's
 * structure-and-citations check (record `relationValidation`). This reader may only DOWNGRADE what the record
 * says (it re-checks every citation against the originals retained in THIS envelope); it never upgrades.
 */
export type RelationPresentation = 'linked' | 'linked-with-conditions' | 'not-linked' | 'uncertain' | 'rejected-structure'
const PRESENTATIONS: ReadonlySet<string> = new Set(['linked', 'linked-with-conditions', 'not-linked', 'uncertain', 'rejected-structure'])

export interface RelationSideView {
  /** Pointer to a proposition of this stage's input. Never a substitute for the citations. */
  propositionRef: string | null
  /** What the model said this side states (attributed). */
  statement: string | null
  evidence: SpanCheck[]
}

/**
 * Which retrieved pair the model's judgment actually consumed, from identity and offsets only (never meaning).
 * 'unbound' = a candidate was named but not cited; 'not-from-candidate' = no candidate named (a link beyond the
 * retrieved pair, kept as the model's attributed judgment). null on a RelationView = the record carries no provenance.
 */
export interface RelationProvenanceView {
  state: 'bound' | 'partly-bound' | 'unbound' | 'not-from-candidate' | 'unrecognized'
  candidates: { candidateId: string; counterpart: string | null; rule: string | null; bound: boolean }[]
  ruleProposition: string | null
  counterpartProposition: string | null
}

const PROVENANCE_STATES: ReadonlySet<string> = new Set(['bound', 'partly-bound', 'unbound', 'not-from-candidate'])

function readProvenance(item: Record<string, unknown> | null): RelationProvenanceView | null {
  const p = item !== null && isObj(item.provenance) ? item.provenance : null
  if (p === null) return null
  const state = isStr(p.state) && PROVENANCE_STATES.has(p.state) ? (p.state as RelationProvenanceView['state']) : 'unrecognized'
  const rows = Array.isArray(p.candidates) ? p.candidates.filter(isObj).filter((c) => isStr(c.candidateId)) : []
  return {
    state,
    candidates: rows.map((c) => ({ candidateId: c.candidateId as string, counterpart: strOrNull(c.counterpart), rule: strOrNull(c.rule), bound: c.bound === true })),
    ruleProposition: strOrNull(p.ruleProposition),
    counterpartProposition: strOrNull(p.counterpartProposition),
  }
}

export interface RelationView {
  key: string
  index: number
  id: string | null
  /** The relation kind the MODEL gave (exception, limitation, different-scope, unrelated, uncertain), verbatim. */
  kind: string | null
  presentation: RelationPresentation
  /** The presentation the record carried (null = no validation item was retained for this relation). */
  recordedPresentation: string | null
  /** This reader lowered the recorded presentation because a citation did not locate in the retained originals. */
  downgraded: boolean
  rule: RelationSideView
  counterpart: RelationSideView
  scope: { verdict: string | null; explanation: string | null; evidence: SpanCheck[] }
  explanation: string | null
  conditions: NoteView[]
  alternatives: NoteView[]
  missingPremises: NoteView[]
  counter: SpanCheck[]
  abstention: string | null
  candidateIds: string[]
  /** Which retrieved pair this judgment consumed (host check of identity and offsets). null = not recorded. */
  provenance: RelationProvenanceView | null
  /** Host STRUCTURE-ONLY check of this relation. 'unknown' = no validation item was retained for it. */
  structure: 'valid' | 'invalid' | 'unknown'
  issues: { code: string; message: string }[]
  conflictsWith: string[]
  detail: DetailEntry[]
}

export interface RelationCandidateView {
  candidateId: string
  /** The statement of the proposition that asked for this candidate (attributed to the earlier reading). */
  ruleStatement: string | null
  passage: SpanCheck
  cues: string[]
  /** Labels of the explicit references (for example an annex) that led the host to this passage; empty for a lexical candidate. */
  viaReference: string[]
}

/** An explicit reference the host found inside a quoted text and what it resolved to. Never proof of a shared scope. */
export interface ReferenceEdgeView {
  edgeId: string
  /** The exact reference text found in the cited span. */
  label: string
  /** 'single' | 'ambiguous' | 'unresolved' as recorded (null = not recorded). */
  resolution: string | null
  /** Titles of the destinations kept (several = ambiguous; the host chose none). */
  destinations: string[]
  destinationsFound: number | null
  /** Candidates of the final selection this edge produced. */
  candidatesSelected: number | null
}

export type RelationsState = 'evaluated' | 'not-evaluated' | 'unavailable' | 'unreadable'

export interface RelationsView {
  taskId: string
  taskState: string
  origin: 'result' | 'partial'
  state: RelationsState
  /** Why nothing was asked (not-evaluated) as the record states it. */
  reason: string | null
  unavailableCode: string | null
  reportedStatus: string | null
  truncated: boolean | null
  relations: RelationView[]
  /** Candidates the model neither judged (structurally valid) nor skipped with a reason: NOT evaluated, not "unrelated". */
  notEvaluated: RelationCandidateView[]
  skipped: { candidateId: string; reason: string }[]
  /** Candidates a relation named but did not cite: not counted as judged, still not evaluated. */
  unverifiedLinks: { relationId: string | null; candidateId: string }[]
  /** Explicit references the host found in cited text, as retained (empty = none recorded or none found). */
  referenceEdges: ReferenceEdgeView[]
  /** What the host read and retrieved, as retained. Null = the record has no such section (older / partial). */
  input: {
    sent: boolean | null
    propositions: number | null
    anchored: number | null
    candidates: number | null
    droppedByBudget: number | null
    skippedQueries: number
    method: string | null
    digest: string | null
  } | null
  providerCalls: number | null
  issues: { code: string; message: string }[]
  /**
   * Only for the reconciliation's own record: which blind-inventory observations were used as rules and which were not
   * (with the host's reason), and the state of the inventory they came from. Absent for the later relation stage.
   */
  anchors?: AnchorsView | null
}

export interface AnchorsView {
  inventoryDigest: string | null
  inventoryStatus: string | null
  inventoryComplete: boolean | null
  included: { ref: string; itemId: string | null }[]
  excluded: { ref: string | null; itemId: string | null; reason: string }[]
  omittedByPropositionLimit: number
}

const RELATION_KNOWN = new Set(['id', 'candidateIds', 'relation', 'rule', 'counterpart', 'scope', 'explanation', 'conditions', 'alternativeReadings', 'missingPremises', 'counterEvidence', 'abstention'])

const spanOk = (s: SpanCheck): boolean => s.status === 'verified' || (s.status === 'unavailable' && s.reason === 'page-reference' && s.page.link === 'linked')

function readSide(raw: unknown, docs: readonly ReviewInputDocument[]): RelationSideView {
  if (!isObj(raw)) return { propositionRef: null, statement: null, evidence: [] }
  return { propositionRef: strOrNull(raw.propositionRef), statement: strOrNull(raw.statement), evidence: readSpans(raw.evidence, docs) }
}

function readRelation(raw: unknown, index: number, taskId: string, item: Record<string, unknown> | null, docs: readonly ReviewInputDocument[]): RelationView {
  const key = `${taskId}::rel#${index + 1}`
  const o = isObj(raw) ? raw : null
  const rule = readSide(o?.rule, docs)
  const counterpart = readSide(o?.counterpart, docs)
  const scopeRaw = o !== null && isObj(o.scope) ? o.scope : null
  const scope = { verdict: scopeRaw ? strOrNull(scopeRaw.verdict) : null, explanation: scopeRaw ? strOrNull(scopeRaw.explanation) : null, evidence: scopeRaw ? readSpans(scopeRaw.evidence, docs) : [] }
  const counter = o ? readSpans(o.counterEvidence, docs) : []
  const recorded = item !== null && isStr(item.presentation) ? item.presentation : null
  const structure: RelationView['structure'] = item === null ? 'unknown' : item.structure === 'valid' ? 'valid' : item.structure === 'invalid' ? 'invalid' : 'unknown'
  let presentation: RelationPresentation = recorded !== null && PRESENTATIONS.has(recorded) ? (recorded as RelationPresentation) : 'uncertain'
  if (o === null) presentation = 'rejected-structure'
  // Only ever lower: a citation that does not locate in the originals retained here voids a "linked" presentation.
  const cited = [...rule.evidence, ...counterpart.evidence, ...scope.evidence, ...counter]
  const downgraded = (presentation === 'linked' || presentation === 'linked-with-conditions') && (rule.evidence.length === 0 || counterpart.evidence.length === 0 || !cited.every(spanOk))
  if (downgraded) presentation = 'rejected-structure'
  const provenance = readProvenance(item)
  // A relation that named a retrieved pair it did not cite is never shown as a link (lower only, never upgrade).
  if (provenance !== null && provenance.state === 'unbound' && (presentation === 'linked' || presentation === 'linked-with-conditions')) presentation = 'uncertain'
  let abstention: string | null = null
  if (o !== null && o.abstention !== undefined && o.abstention !== null) abstention = isStr(o.abstention) ? o.abstention : isObj(o.abstention) && isStr(o.abstention.reason) ? o.abstention.reason : compactText(o.abstention, 600)
  return {
    key,
    index,
    id: o !== null && isStr(o.id) && o.id !== '' ? o.id : null,
    kind: o ? strOrNull(o.relation) : null,
    presentation,
    recordedPresentation: recorded,
    downgraded,
    rule,
    counterpart,
    scope,
    explanation: o ? strOrNull(o.explanation) : null,
    conditions: o ? readNotes(o.conditions, docs) : [],
    alternatives: o ? readNotes(o.alternativeReadings, docs) : [],
    missingPremises: o ? readNotes(o.missingPremises, docs) : [],
    counter,
    abstention,
    candidateIds: o ? strList(o.candidateIds) : [],
    provenance,
    structure,
    issues: item !== null ? issuesOf(item.issues) : [],
    conflictsWith: item !== null ? strList(item.conflictsWith) : [],
    detail: o ? detailOf(o, RELATION_KNOWN) : [{ key: 'value', value: compactText(raw) }],
  }
}

function readRelations(task: ReviewTaskView, origin: 'result' | 'partial', rec: Record<string, unknown>, docs: readonly ReviewInputDocument[]): RelationsView {
  const list = Array.isArray(rec.relations) ? rec.relations : null
  const validation = isObj(rec.relationValidation) && Array.isArray(rec.relationValidation.items) ? rec.relationValidation.items : []
  const itemAt = (i: number): Record<string, unknown> | null => {
    const hit = validation.find((x) => isObj(x) && x.index === i)
    return isObj(hit) ? hit : null
  }
  const inputRaw = isObj(rec.relationInput) ? rec.relationInput : null
  const propsRaw = inputRaw !== null && isObj(inputRaw.propositions) ? inputRaw.propositions : null
  const propItems = propsRaw !== null && Array.isArray(propsRaw.items) ? propsRaw.items.filter(isObj) : []
  const candRaw = inputRaw !== null && Array.isArray(inputRaw.candidates) ? inputRaw.candidates.filter(isObj) : []
  const trace = inputRaw !== null && isObj(inputRaw.retrieval) ? inputRaw.retrieval : null
  const counts = propsRaw !== null && isObj(propsRaw.counts) ? propsRaw.counts : null
  const sel = trace !== null && isObj(trace.selection) ? trace.selection : null
  const tprops = trace !== null && isObj(trace.propositions) ? trace.propositions : null
  const cov = isObj(rec.relationCoverage) ? rec.relationCoverage : null
  const unaccountedIds = cov !== null ? strList(cov.unaccounted) : []
  const notEvaluated: RelationCandidateView[] = unaccountedIds.map((id): RelationCandidateView => {
    const c = candRaw.find((x) => x.candidateId === id)
    const p = c !== undefined ? propItems.find((x) => x.ref === c.ruleRef) : undefined
    return {
      candidateId: id,
      ruleStatement: p !== undefined ? strOrNull(p.statement) : null,
      passage: c !== undefined ? readSpans([c.passage], docs)[0] ?? { status: 'unavailable', reason: 'malformed' } : { status: 'unavailable', reason: 'malformed' },
      cues: c !== undefined ? strList(c.cues) : [],
      viaReference: c !== undefined && Array.isArray(c.viaReference) ? c.viaReference.filter(isObj).map((v) => strOrNull(v.label)).filter((x): x is string => x !== null) : [],
    }
  })
  const refTrace = trace !== null && isObj(trace.references) ? trace.references : null
  const referenceEdges: ReferenceEdgeView[] =
    refTrace !== null && Array.isArray(refTrace.edges)
      ? refTrace.edges.filter(isObj).filter((e) => isStr(e.edgeId)).map((e): ReferenceEdgeView => ({
          edgeId: e.edgeId as string,
          label: isStr(e.label) ? e.label : '',
          resolution: strOrNull(e.resolution),
          destinations: Array.isArray(e.destinations) ? e.destinations.filter(isObj).map((d) => strOrNull(d.title) ?? strOrNull(d.documentId) ?? '').filter((t) => t !== '') : [],
          destinationsFound: isInt(e.destinationsFound) ? e.destinationsFound : null,
          candidatesSelected: isInt(e.candidatesSelected) ? e.candidatesSelected : null,
        }))
      : []
  const rs = rec.relationState
  const state: RelationsState = rs === 'evaluated' || rs === 'not-evaluated' || rs === 'unavailable' ? rs : list !== null ? 'evaluated' : 'unreadable'
  return {
    taskId: task.id,
    taskState: task.state,
    origin,
    state,
    reason: strOrNull(rec.reason),
    unavailableCode: strOrNull(rec.unavailableCode),
    reportedStatus: strOrNull(rec.status),
    truncated: typeof rec.truncated === 'boolean' ? rec.truncated : null,
    relations: list !== null ? list.map((r, i) => readRelation(r, i, task.id, itemAt(i), docs)) : [],
    notEvaluated,
    skipped: cov !== null && Array.isArray(cov.skipped) ? cov.skipped.filter(isObj).filter((s) => isStr(s.candidateId) && isStr(s.reason)).map((s) => ({ candidateId: s.candidateId as string, reason: s.reason as string })) : [],
    unverifiedLinks:
      cov !== null && Array.isArray(cov.unverifiedLinks)
        ? cov.unverifiedLinks.filter(isObj).filter((s) => isStr(s.candidateId)).map((s) => ({ relationId: strOrNull(s.relationId), candidateId: s.candidateId as string }))
        : [],
    referenceEdges,
    input:
      inputRaw === null
        ? null
        : {
            sent: typeof inputRaw.sentToProvider === 'boolean' ? inputRaw.sentToProvider : null,
            propositions: counts !== null && isInt(counts.propositions) ? counts.propositions : null,
            anchored: counts !== null && isInt(counts.anchored) ? counts.anchored : null,
            candidates: sel !== null && isInt(sel.candidates) ? sel.candidates : candRaw.length,
            droppedByBudget: sel !== null && isInt(sel.droppedByBudget) ? sel.droppedByBudget : null,
            skippedQueries: tprops !== null && Array.isArray(tprops.skippedByQueryLimit) ? tprops.skippedByQueryLimit.length : 0,
            method: trace !== null ? strOrNull(trace.method) : null,
            digest: strOrNull(inputRaw.inputDigest),
          },
    providerCalls: isInt(rec.providerCalls) ? rec.providerCalls : null,
    issues: issuesOf(rec.issues),
  }
}

// ─── Rule anchors given to the reconciliation ───────────────────────────────

/**
 * Rule / exception relations the RECONCILIATION received and judged BEFORE it wrote the final reading
 * (record `ruleAnchors` and `ruleRelations*` of the reconcile task). Read with the same reader as the later relation
 * stage, but kept as a separate view: what the final reading actually had in front of it is not the same fact as a
 * later interpretation of that reading. null = the reconcile record carries no `ruleAnchors` (an older review, or a
 * strategy without a reconciliation): that is "not recorded", never "the reconciliation saw no exception".
 */
function readReconciliationRelations(task: ReviewTaskView, origin: 'result' | 'partial', rec: Record<string, unknown>, docs: readonly ReviewInputDocument[]): RelationsView | null {
  const a = isObj(rec.ruleAnchors) ? rec.ruleAnchors : null
  if (a === null) return null
  const synth: Record<string, unknown> = {
    relations: Array.isArray(rec.ruleRelations) ? rec.ruleRelations : undefined,
    relationValidation: rec.ruleRelationValidation,
    relationCoverage: rec.ruleRelationCoverage,
    relationInput: isObj(a.record) ? a.record : undefined,
    relationState: a.state,
    reason: a.reason,
    unavailableCode: a.unavailableCode,
    // The reconciliation's own technical status says nothing about the relation part: only truncation is carried.
    truncated: rec.truncated,
    issues: rec.ruleRelationIssues,
  }
  const base = readRelations(task, origin, synth, docs)
  return { ...base, anchors: readAnchors(a) }
}

function readAnchors(a: Record<string, unknown>): AnchorsView | null {
  const rec = isObj(a.record) ? a.record : null
  if (rec === null) return null
  const source = isObj(rec.source) ? rec.source : null
  const sel = isObj(rec.anchors) ? rec.anchors : null
  if (source === null && sel === null) return null
  return {
    inventoryDigest: source !== null ? strOrNull(source.digest) : null,
    inventoryStatus: source !== null ? strOrNull(source.status) : null,
    inventoryComplete: source !== null && typeof source.complete === 'boolean' ? source.complete : null,
    included: sel !== null && Array.isArray(sel.included) ? sel.included.filter(isObj).filter((x) => isStr(x.ref)).map((x) => ({ ref: x.ref as string, itemId: strOrNull(x.itemId) })) : [],
    excluded:
      sel !== null && Array.isArray(sel.excluded)
        ? sel.excluded.filter(isObj).filter((x) => isStr(x.reason)).map((x) => ({ ref: strOrNull(x.ref), itemId: strOrNull(x.itemId), reason: x.reason as string }))
        : [],
    omittedByPropositionLimit: sel !== null && isInt(sel.omittedByPropositionLimit) ? sel.omittedByPropositionLimit : 0,
  }
}

// ─── The semantic stages and the whole view ──────────────────────────────────

export interface SemanticStage {
  stage: StageView
  /** null = this stage retained no interpretations list at all (not the same as an empty list). */
  interpretations: InterpretationView[] | null
  validation: ValidationSummary | null
  applicability: ApplicabilitySummary | null
  assessment: StageAssessmentView | null
}

export type InterpretationsState = 'present' | 'recorded-empty' | 'unavailable'

export interface ScenarioGroup {
  stage: StageView
  interpretation: InterpretationView
}

export interface SemanticView {
  /** Anything semantic is retained and shown: interpretations, assessments, observations, comparison. */
  hasContent: boolean
  interpretationsState: InterpretationsState
  /** Final reconciliation's interpretations, when it retained some. */
  finalInterpretations: SemanticStage | null
  /** Source-qualified provisional readings: shown when there is no usable final, or the final kept none. */
  provisionalInterpretations: SemanticStage[]
  /** Earlier stages, collapsed, when a final with interpretations is shown. */
  earlierInterpretations: SemanticStage[]
  finalWithoutInterpretations: boolean
  /** Scenarios and questions of the interpretations shown above (final + provisional). */
  scenarioGroups: ScenarioGroup[]
  contextKind: 'absent' | 'null' | 'known'
  assessmentState: 'recorded' | 'not-recorded' | 'no-stage'
  finalAssessment: SemanticStage | null
  provisionalAssessments: SemanticStage[]
  earlierAssessments: SemanticStage[]
  /** Stages that should carry assessments (challenge / reconcile) but retained none. */
  assessmentMissing: StageView[]
  inventory: InventoryView | null
  comparison: ComparisonView | null
  blind: BlindReviewView
  /** Stages with a semantic record that is partial / not completed. */
  incompleteStages: StageView[]
  /**
   * First vertical: rule / exception relations. null = this review retained no relation stage record (an older
   * review, a strategy without the stage, or the stage has not produced a record yet). That is "not evaluated",
   * never "zero relations".
   */
  relations: RelationsView | null
  /**
   * What the final reconciliation received and judged BEFORE it wrote the final reading (the rule anchors taken from the
   * blind inventory and their candidate counterparts). Distinct from `relations`, which is a later interpretation of the
   * finished reading and did not influence it. null / absent = this review does not record it (never "no exception seen").
   */
  reconciliationRelations?: RelationsView | null
}

function recordOf(t: ReviewTaskView): { rec: Record<string, unknown>; origin: 'result' | 'partial' } | null {
  if (isObj(t.result)) return { rec: t.result, origin: 'result' }
  if (t.result === undefined && isObj(t.partialResult)) return { rec: t.partialResult, origin: 'partial' }
  return null
}

function readValidation(rec: Record<string, unknown>): { raw: Record<string, unknown> | null; summary: ValidationSummary | null } {
  const v = isObj(rec.interpretationValidation) ? rec.interpretationValidation : null
  if (v === null) return { raw: null, summary: null }
  const items = Array.isArray(v.items) ? v.items.filter(isObj) : []
  const valid = items.filter((x) => x.structure === 'valid').length
  return { raw: v, summary: { valid, invalid: items.filter((x) => x.structure === 'invalid').length, total: items.length, scope: strOrNull(v.scope) } }
}

function readApplicability(rec: Record<string, unknown>): ApplicabilitySummary | null {
  const a = isObj(rec.interpretationApplicability) ? rec.interpretationApplicability : null
  if (a === null) return null
  const c: Record<string, unknown> = isObj(a.counts) ? a.counts : {}
  const n = (v: unknown): number | null => (isInt(v) ? v : null)
  return {
    contextSupplied: typeof a.contextSupplied === 'boolean' ? a.contextSupplied : null,
    contextNature: strOrNull(a.contextNature),
    scenarios: n(c.scenarios),
    supplied: n(c.supplied),
    unknown: n(c.unknown),
    conflicting: n(c.conflicting),
    questions: n(c.questions),
  }
}

export function buildSemanticView(env: ReviewEnvelope, view: ReviewView): SemanticView {
  const docs = env.input.dossier.documents
  const rawContext = (env.input as { context?: unknown }).context
  const contextKind: SemanticView['contextKind'] = rawContext === undefined ? 'absent' : rawContext === null ? 'null' : 'known'
  const contextSupplied = contextKind === 'known'
  const stageOf = (id: string): StageView | undefined => view.stages.find((s) => s.taskId === id)

  // Pass 1: interpretations per stage (needed first so assessment targets can be described).
  const interps = new Map<string, InterpretationView[] | null>()
  const sems: SemanticStage[] = []
  let inventory: InventoryView | null = null
  let comparison: ComparisonView | null = null
  let relations: RelationsView | null = null
  let reconciliationRelations: RelationsView | null = null
  const recs = new Map<string, Record<string, unknown>>()
  for (const t of env.job.tasks) {
    const r = recordOf(t)
    const stage = stageOf(t.id)
    if (r === null || stage === undefined) continue
    recs.set(t.id, r.rec)
    const list = Array.isArray(r.rec.interpretations) ? r.rec.interpretations : null
    const val = readValidation(r.rec)
    const corroboration = stage.stageKind === 'reconcile' && list !== null ? makeCorroboration(r.rec.issues, list) : NO_CORROBORATION
    const items = list !== null ? list.map((it, i) => readInterpretation(it, i, t.id, docs, val.raw, rawContext, contextSupplied, stage.stageKind === 'reconcile', corroboration)) : null
    interps.set(t.id, items)
    sems.push({ stage, interpretations: items, validation: val.summary, applicability: readApplicability(r.rec), assessment: null })
    if (t.kind === 'inventory' || r.rec.role === 'inventory') inventory = readInventory(t, r.origin, r.rec, docs)
    if (t.kind === 'omission' && (r.rec.blindReview !== undefined || r.rec.comparison !== undefined)) comparison = readComparison(t, r.origin, r.rec, docs)
    if (t.kind === 'relations' || r.rec.role === 'relations') relations = readRelations(t, r.origin, r.rec, docs)
    if (t.kind === 'reconcile' || r.rec.role === 'reconcile') {
      const rr = readReconciliationRelations(t, r.origin, r.rec, docs)
      if (rr !== null) reconciliationRelations = rr
    }
  }

  // What a target id names, for display only.
  const lookup: TextLookup = (kind, id, producedBy) => {
    if (id === null) return null
    const bare = producedBy !== null && id.startsWith(`${producedBy}~`) ? id.slice(producedBy.length + 1) : id
    if (kind === 'interpretation') {
      for (const s of sems) {
        if (producedBy !== null && s.stage.taskId !== producedBy) continue
        const hit = (s.interpretations ?? []).find((i) => i.id === bare || i.id === id)
        if (hit && hit.summary !== null) return hit.summary
      }
      return null
    }
    if (kind === 'claim') {
      const pool = view.stages.filter((s) => producedBy === null || s.taskId === producedBy)
      for (const s of pool) {
        const hit = s.claims.find((c) => c.claimId === bare || c.claimId === id)
        if (hit && hit.assertion !== null) return hit.assertion
      }
      if (producedBy !== null) {
        for (const s of view.stages) {
          const hit = s.claims.find((c) => c.claimId === id)
          if (hit && hit.assertion !== null) return hit.assertion
        }
      }
    }
    return null
  }

  // Pass 2: assessments.
  for (const s of sems) {
    const rec = recs.get(s.stage.taskId)
    if (rec === undefined) continue
    const a = readStageAssessment(s.stage.taskId, rec, docs, lookup)
    s.assessment = a.recorded ? a : null
  }

  const finalId = view.final !== null ? view.final.taskId : null
  const withInterps = sems.filter((s) => s.interpretations !== null && s.interpretations.length > 0)
  const finalI = finalId !== null ? (withInterps.find((s) => s.stage.taskId === finalId) ?? null) : null
  const otherI = withInterps.filter((s) => s.stage.taskId !== finalId)
  const interpretationsState: InterpretationsState = withInterps.length > 0 ? 'present' : sems.some((s) => s.interpretations !== null) ? 'recorded-empty' : 'unavailable'

  const shown = [...(finalI ? [finalI] : []), ...(finalI ? [] : otherI)]
  const scenarioGroups: ScenarioGroup[] = []
  for (const s of shown) {
    for (const it of s.interpretations ?? []) {
      if (it.scenarios.length > 0 || it.questions.length > 0) scenarioGroups.push({ stage: s.stage, interpretation: it })
    }
  }

  const assessCapable = view.stages.filter((s) => s.stageKind === 'challenge' || s.stageKind === 'reconcile')
  const withAssess = sems.filter((s) => s.assessment !== null)
  const finalA = finalId !== null ? (withAssess.find((s) => s.stage.taskId === finalId) ?? null) : null
  const otherA = withAssess.filter((s) => s.stage.taskId !== finalId)
  const assessmentMissing = assessCapable.filter((s) => s.origin !== 'none' && !withAssess.some((w) => w.stage.taskId === s.taskId))
  const assessmentState: SemanticView['assessmentState'] = withAssess.length > 0 ? 'recorded' : assessCapable.length > 0 ? 'not-recorded' : 'no-stage'

  const blind = readBlindReview(env, inventory, comparison)
  const hasContent =
    withInterps.length > 0 ||
    withAssess.some((s) => (s.assessment?.targets.length ?? 0) > 0) ||
    (inventory !== null && inventory.observations.length > 0) ||
    (comparison !== null && comparison.entries.length > 0) ||
    relations !== null ||
    reconciliationRelations !== null

  return {
    hasContent,
    interpretationsState,
    finalInterpretations: finalI,
    provisionalInterpretations: finalI ? [] : otherI,
    earlierInterpretations: finalI ? otherI : [],
    finalWithoutInterpretations: finalId !== null && finalI === null && otherI.length > 0,
    scenarioGroups,
    contextKind,
    assessmentState,
    finalAssessment: finalA,
    provisionalAssessments: finalA ? [] : otherA,
    earlierAssessments: finalA ? otherA : [],
    assessmentMissing,
    inventory,
    comparison,
    blind,
    incompleteStages: sems.filter((s) => s.stage.origin === 'partial' || s.stage.taskState !== 'completed').map((s) => s.stage),
    relations,
    reconciliationRelations,
  }
}

// ─── Interpretation dimension of change impact (SM4a) ────────────────────────

export type InterpretationImpactStatus = 'not-evaluated' | 'unreadable' | 'available' | 'partial' | 'unavailable'

export interface InterpretationImpactView {
  status: InterpretationImpactStatus
  reason: string | null
  previousStage: { taskId: string; role: string; state: string } | null
  trackingSource: string | null
  upstreamClaimImpact: string | null
  total: number
  stale: { id: string; reasons: ImpactReason[] }[]
  unchanged: string[]
  unverifiable: { id: string; reason: string }[]
  mechanicalOnly: boolean
}

const emptyImpact = (status: InterpretationImpactStatus, reason: string | null = null): InterpretationImpactView => ({
  status,
  reason,
  previousStage: null,
  trackingSource: null,
  upstreamClaimImpact: null,
  total: 0,
  stale: [],
  unchanged: [],
  unverifiable: [],
  mechanicalOnly: true,
})

/**
 * null = the envelope has no revision information at all. A revision record WITHOUT an `interpretations`
 * dimension (stored before SM4a) is 'not-evaluated': never "nothing is stale" and never "unchanged".
 */
export function readInterpretationImpact(changeImpact: unknown): InterpretationImpactView | null {
  if (changeImpact === undefined) return null
  if (!isObj(changeImpact)) return emptyImpact('unreadable')
  const v = changeImpact.interpretations
  if (v === undefined) return emptyImpact('not-evaluated')
  if (!isObj(v)) return emptyImpact('unreadable')
  if (v.status === 'unavailable') return emptyImpact('unavailable', strOrNull(v.reason))
  if ((v.status !== 'available' && v.status !== 'partial') || !Array.isArray(v.staleInterpretationIds) || !Array.isArray(v.unchangedInterpretationIds)) return emptyImpact('unreadable')
  const reasons: Record<string, unknown> = isObj(v.reasons) ? v.reasons : {}
  const prev = isObj(v.previousStage) ? v.previousStage : null
  return {
    status: v.status === 'partial' ? 'partial' : 'available',
    reason: null,
    previousStage: prev && isStr(prev.taskId) && isStr(prev.role) && isStr(prev.state) ? { taskId: prev.taskId, role: prev.role, state: prev.state } : null,
    trackingSource: strOrNull(v.trackingSource),
    upstreamClaimImpact: strOrNull(v.upstreamClaimImpact),
    total: Array.isArray(v.interpretationIds) ? v.interpretationIds.filter(isStr).length : 0,
    stale: v.staleInterpretationIds.filter(isStr).map((id) => ({ id, reasons: Array.isArray(reasons[id]) ? (reasons[id] as unknown[]).map(readReason) : [] })),
    unchanged: v.unchangedInterpretationIds.filter(isStr),
    unverifiable: Array.isArray(v.unverifiableInterpretations)
      ? v.unverifiableInterpretations.filter(isObj).map((u) => ({ id: isStr(u.interpretationId) ? u.interpretationId : '', reason: isStr(u.reason) ? u.reason : '' }))
      : [],
    mechanicalOnly: v.mechanicalOnly === true,
  }
}
