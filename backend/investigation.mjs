// K16.1 investigation admission and settled-outcome registry.
//
// Pure functions (no storage, no provider, no clock). The engine uses them to decide, for each
// proposed follow-up investigation, whether to run it, and to keep an intelligible, durable record
// of what was settled instead of run.
//
// What the host does and does not decide:
//   - The MODEL attributes relevance (reason, affected consequence, expected new evidence) and
//     answerability (which inputs are missing). The host never certifies that attribution, never
//     judges answerability from keywords, and never assumes a legal question is impossible.
//   - The host validates structure and identity (document ids, finite sizes), and applies one
//     deterministic rule: a question that the model itself declares blocked by a named missing
//     input is not commissioned again while the evidence basis (supplied documents, user context,
//     tool capability) is unchanged.
//   - A missing DOCUMENT is first checked against the supplied sources once (a verification
//     investigation) unless the model attests it already searched them. Missing user context,
//     unavailable authority or unavailable capability settle immediately as optional requests.
//   - Proposals with no annotation (older procedures, retained jobs) are admitted exactly as before.
//   - No memory crosses jobs: a revised job has a new basis and an empty registry.

import { createHash } from 'node:crypto'

export const INVESTIGATION_POLICY_ID = 'ht-investigation/1'

/** Missing-input kinds the host understands. Anything else is kept as `other` (label preserved). */
export const INPUT_KINDS = Object.freeze(['document', 'user-context', 'authority', 'capability', 'other'])

const MAX_TEXT = 1000
const MAX_INPUTS = 8
const MAX_SUMMARY_ITEMS = 24

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0
const sha256 = (data) => createHash('sha256').update(data).digest('hex')
const clip = (s, n = MAX_TEXT) => String(s).trim().slice(0, n)
const norm = (s) => String(s).trim().replace(/\s+/g, ' ').toLowerCase()

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : canonical(x))).join(',')}]`
  if (isObject(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/**
 * Identity of the evidence and capability an investigation depends on: every supplied document
 * identity (id, version, hash, original-media identity), the user context and the tool set.
 * Changing any of them gives a different basis, so earlier blocked outcomes no longer apply.
 */
export function computeBasis({ dossier, context, toolsDigest }) {
  const documents = Array.isArray(dossier?.documents)
    ? dossier.documents.map((d) => ({ id: d.id, version: d.version, hash: d.hash, media: d.media === undefined ? null : (d.media.identity ?? null) }))
    : []
  return sha256(canonical({ documents, context: context === undefined ? null : context, tools: toolsDigest ?? null }))
}

const kindOf = (raw) => {
  const k = isNonEmptyString(raw) ? norm(raw) : 'other'
  if (INPUT_KINDS.includes(k)) return k
  if (k === 'user_context' || k === 'context' || k === 'user-fact' || k === 'user') return 'user-context'
  if (k === 'law' || k === 'legal-authority' || k === 'statute') return 'authority'
  if (k === 'tool' || k === 'outside-capability') return 'capability'
  return 'other'
}

/** One missing-input entry; undefined when it names nothing. */
function normalizeInput(raw) {
  if (typeof raw === 'string') raw = { description: raw }
  if (!isObject(raw) || !isNonEmptyString(raw.description)) return undefined
  const kind = kindOf(raw.kind)
  const description = clip(raw.description)
  return {
    kind,
    ...(isNonEmptyString(raw.kind) && kind === 'other' ? { label: clip(raw.kind, 80) } : {}),
    description,
    ...(isNonEmptyString(raw.request) ? { request: clip(raw.request) } : {}),
    searchedSupplied: raw.searchedSupplied === true,
    fingerprint: sha256(canonical({ kind, d: norm(description) })),
  }
}

function normalizeInputs(raw) {
  if (raw === undefined) return { inputs: [], malformed: false }
  if (!Array.isArray(raw)) return { inputs: [], malformed: true }
  const inputs = []
  const seen = new Set()
  let malformed = false
  for (const r of raw.slice(0, MAX_INPUTS)) {
    const e = normalizeInput(r)
    if (!e) {
      malformed = true
      continue
    }
    if (!seen.has(e.fingerprint)) {
      seen.add(e.fingerprint)
      inputs.push(e)
    }
  }
  return { inputs, malformed: malformed || raw.length > MAX_INPUTS }
}

function normalizeAnswerability(raw) {
  if (raw === undefined) return undefined
  if (!isNonEmptyString(raw)) return 'unrecognized'
  const a = norm(raw)
  if (a === 'answerable') return 'answerable'
  if (a === 'blocked' || a === 'unanswerable' || a === 'not-answerable') return 'blocked'
  return 'unrecognized'
}

/**
 * Model-attributed annotation of a proposed investigation. `annotated` is false for a legacy proposal
 * (question only). Nothing here is certified: it is what the model said, bounded and normalized.
 */
export function normalizeInvestigationMeta(raw, docIds) {
  const src = isObject(raw) ? raw : {}
  const has = ['reason', 'consequence', 'expectedResolution', 'answerability', 'availableSources', 'missingInputs'].some((k) => src[k] !== undefined)
  if (!has) return { annotated: false }
  const { inputs, malformed } = normalizeInputs(src.missingInputs)
  const available = Array.isArray(src.availableSources)
    ? [...new Set(src.availableSources.filter((d) => typeof d === 'string' && docIds.has(d)))]
    : []
  const meta = {
    annotated: true,
    ...(isNonEmptyString(src.reason) ? { reason: clip(src.reason) } : {}),
    ...(isNonEmptyString(src.consequence) ? { consequence: clip(src.consequence) } : {}),
    ...(isNonEmptyString(src.expectedResolution) ? { expectedResolution: clip(src.expectedResolution) } : {}),
    answerability: normalizeAnswerability(src.answerability) ?? 'unstated',
    availableSources: available,
    missingInputs: inputs,
    // Informational only: which attribution fields are absent. Never a reason to refuse work.
    attributionComplete: isNonEmptyString(src.reason) && isNonEmptyString(src.consequence) && isNonEmptyString(src.expectedResolution),
    ...(malformed ? { malformedInputs: true } : {}),
  }
  return meta
}

const OUTCOME_STATUSES = ['resolved', 'conditional', 'conflicting', 'blocked', 'inconclusive']
const FP_RE = /^[0-9a-f]{64}$/

/**
 * K16.2: per-input results of ONE verification that covered several missing inputs. Each entry names its
 * input by the fingerprint it was given (admission.verifies) or by its kind + description, and carries its
 * own status. An input with no entry here is NOT answered by anything else in the outcome.
 */
function normalizeInputResults(raw) {
  if (raw === undefined) return { results: [], malformed: false }
  if (!Array.isArray(raw)) return { results: [], malformed: true }
  const results = []
  const seen = new Set()
  let malformed = false
  for (const r of raw.slice(0, MAX_INPUTS * 2)) {
    if (!isObject(r)) {
      malformed = true
      continue
    }
    const fingerprint = typeof r.fingerprint === 'string' && FP_RE.test(r.fingerprint) ? r.fingerprint : normalizeInput(r)?.fingerprint
    let status = isNonEmptyString(r.status) ? norm(r.status) : ''
    if (status === 'found') status = 'resolved'
    if (status === 'absent' || status === 'not-found' || status === 'outside-capability' || status === 'unanswerable') status = 'blocked'
    if (!fingerprint || !OUTCOME_STATUSES.includes(status)) {
      malformed = true
      continue
    }
    if (seen.has(fingerprint)) continue
    seen.add(fingerprint)
    results.push({ fingerprint, status, ...(isNonEmptyString(r.summary) ? { summary: clip(r.summary) } : {}) })
  }
  return { results, malformed: malformed || raw.length > MAX_INPUTS * 2 }
}

/**
 * Normalize what a specialist reported about the investigation it carried out (optional `investigation`
 * object in its output). Absent stays `unreported`; an unusable value is `unreported` with `malformed`.
 * `outside-capability` and blocked-by-input outcomes are one `blocked` status with typed inputs.
 */
export function normalizeOutcome(raw, { basis, docIds }) {
  if (raw === undefined) return { status: 'unreported', basis }
  if (!isObject(raw)) return { status: 'unreported', malformed: true, basis }
  let status = isNonEmptyString(raw.status) ? norm(raw.status) : ''
  if (status === 'outside-capability' || status === 'unanswerable') status = 'blocked'
  if (!OUTCOME_STATUSES.includes(status)) {
    return { status: 'unreported', malformed: true, basis, ...(isNonEmptyString(raw.status) ? { reportedStatus: clip(raw.status, 80) } : {}) }
  }
  const { inputs } = normalizeInputs(raw.blockedBy ?? raw.missingInputs)
  const per = normalizeInputResults(raw.inputs ?? raw.inputResults)
  const examined = Array.isArray(raw.examinedSources)
    ? [...new Set(raw.examinedSources.filter((d) => typeof d === 'string' && docIds.has(d)))]
    : []
  return {
    status,
    basis,
    ...(isNonEmptyString(raw.summary) ? { summary: clip(raw.summary) } : {}),
    examinedSources: examined,
    blockedBy: status === 'blocked' ? inputs : [],
    // K16.2: results the specialist attributed to individual verified inputs (empty when it gave only a
    // generic outcome, which then answers for a verification of exactly ONE input and for no other).
    inputResults: per.results,
    ...(per.malformed ? { malformedInputResults: true } : {}),
    // A "blocked" report that names no missing input is kept but cannot suppress anything.
    attributed: status !== 'blocked' || inputs.length > 0,
  }
}

/**
 * The retained investigation record of a job, derived ONLY from the retained task results
 * (plans and specialist outcomes). Never from similarity or from outside the job.
 */
const FOUND_STATUSES = new Set(['resolved', 'conditional', 'conflicting'])

export function buildRegistry(results) {
  const blockerRecords = [] // every blocker ever recorded, with the retained-task order it was recorded at
  const admittedVerifications = [] // verification investigations that were really admitted (accepted into a plan)
  const entries = []
  const entryOrder = [] // parallel to `entries`
  const taskSeq = new Map()
  const ids = Object.keys(results).sort((a, b) => {
    const na = Number((/(\d+)$/.exec(a) ?? [])[1] ?? -1)
    const nb = Number((/(\d+)$/.exec(b) ?? [])[1] ?? -1)
    return na !== nb ? na - nb : a < b ? -1 : a > b ? 1 : 0
  })
  let seq = 0
  for (const taskId of ids) {
    seq += 1
    taskSeq.set(taskId, seq)
    const o = results[taskId]
    if (!isObject(o)) continue
    const plan = isObject(o.plan) ? o.plan : undefined
    for (const a of plan?.accepted ?? []) {
      if (a.admission === 'verify-missing-input') {
        for (const fp of a.verifies ?? []) admittedVerifications.push({ fingerprint: fp, basis: a.basis, taskId: a.taskId, covers: (a.verifies ?? []).length })
      }
      entries.push({ source: 'admitted', taskId: a.taskId, parentTaskId: a.parentTaskId, ...(a.question ? { question: a.question } : {}), admission: a.admission ?? 'unannotated', ...(a.investigation ? { investigation: a.investigation } : {}) })
      entryOrder.push(seq)
    }
    for (const s of plan?.settled ?? []) {
      if (s.status === 'blocked' || s.status === 'already-blocked') {
        for (const b of s.blockedBy ?? []) {
          blockerRecords.push({ fingerprint: b.fingerprint, basis: s.basis, kind: b.kind, description: b.description, ...(b.request ? { request: b.request } : {}), via: `settled:${taskId}`, order: seq })
        }
      }
      entries.push({ source: 'settled', taskId: o.taskId ?? taskId, ...s })
      entryOrder.push(seq)
    }
    const out = o.investigationOutcome
    if (isObject(out) && o.role === 'specialist') {
      if (out.status === 'blocked' && out.attributed) {
        for (const b of out.blockedBy ?? []) {
          blockerRecords.push({ fingerprint: b.fingerprint, basis: out.basis, kind: b.kind, description: b.description, ...(b.request ? { request: b.request } : {}), via: `outcome:${taskId}`, order: seq })
        }
      }
      entries.push({ source: 'outcome', taskId, basis: out.basis, status: out.status, ...(out.summary ? { summary: out.summary } : {}), blockedBy: out.blockedBy ?? [], ...(Array.isArray(out.inputResults) && out.inputResults.length > 0 ? { inputResults: out.inputResults } : {}) })
      entryOrder.push(seq)
    }
  }

  // Verification state, derived from what actually happened to the verification task (never from the
  // fact that it was proposed): no retained result = pending (not performed). A result counts for an input
  // only when it is ATTRIBUTABLE to that input (K16.2): its own per-input entry; a generic outcome when the
  // verification covered exactly one input; or a blocked outcome that names the input in blockedBy. A
  // generic outcome on a verification that covered several inputs, or one that listed per-input results
  // without this input, leaves that input `unattributed` (still unresolved, never discharged by another
  // input's result). Found-type = found; attributed blocked = absent; anything else performed = unreported.
  const verifications = new Map() // fingerprint -> {basis, taskId, state, status?, examinedSources?, summary?}
  for (const v of admittedVerifications) {
    const r = results[v.taskId]
    let state = 'pending'
    let detail = {}
    if (isObject(r)) {
      const out = r.investigationOutcome
      const same = isObject(out) && out.basis === v.basis
      const per = same && Array.isArray(out.inputResults) ? out.inputResults.find((x) => x.fingerprint === v.fingerprint) : undefined
      const anyPer = same && Array.isArray(out.inputResults) && out.inputResults.length > 0
      const named = same && out.status === 'blocked' && out.attributed && (out.blockedBy ?? []).some((b) => b.fingerprint === v.fingerprint)
      let status
      let attribution
      if (per) {
        status = per.status
        attribution = 'input'
      } else if (same && !anyPer && (v.covers <= 1 || named)) {
        status = out.status
        attribution = v.covers <= 1 ? 'single-input' : 'named-blocker'
      }
      if (status !== undefined && FOUND_STATUSES.has(status)) state = 'found'
      else if (status === 'blocked' && (attribution === 'input' || out.attributed)) state = 'absent'
      else if (status === undefined && same && out.status !== 'unreported') state = 'unattributed'
      else state = 'unreported'
      if (isObject(out)) {
        if (state === 'unattributed') {
          detail = { genericOutcomeStatus: out.status, ...(Array.isArray(out.examinedSources) ? { examinedSources: out.examinedSources } : {}) }
        } else {
          const summary = per?.summary ?? out.summary
          detail = { status: status ?? out.status, ...(summary ? { summary } : {}), ...(attribution ? { attribution } : {}), ...(Array.isArray(out.examinedSources) ? { examinedSources: out.examinedSources } : {}) }
        }
      }
    }
    verifications.set(v.fingerprint, { basis: v.basis, taskId: v.taskId, state, ...detail })
  }

  // A provisional blocker is superseded only by the verification that was attributed to that very
  // input (same fingerprint and basis), and only when that verification reported the input found and
  // was retained after the blocker was recorded. History is kept; nothing else is cleared.
  const supersededBy = (fingerprint, basis, order) => {
    const v = verifications.get(fingerprint)
    if (!v || v.state !== 'found' || v.basis !== basis) return undefined
    const at = taskSeq.get(v.taskId)
    if (at === undefined || order >= at) return undefined
    return { taskId: v.taskId, status: v.status }
  }
  const blockers = new Map() // fingerprint -> {basis, kind, description, request?, via, order}
  const superseded = []
  for (const rec of blockerRecords) {
    const by = supersededBy(rec.fingerprint, rec.basis, rec.order)
    if (by) superseded.push({ ...rec, supersededBy: by })
    else if (!blockers.has(rec.fingerprint)) blockers.set(rec.fingerprint, rec)
  }
  entries.forEach((e, i) => {
    if (!Array.isArray(e.blockedBy) || e.blockedBy.length === 0) return
    e.blockedBy = e.blockedBy.map((b) => {
      const by = typeof b.fingerprint === 'string' ? supersededBy(b.fingerprint, e.basis, entryOrder[i]) : undefined
      return by ? { ...b, supersededBy: by } : b
    })
  })
  return { blockers, verifications, superseded, entries }
}

/** Record that a verification investigation was REALLY admitted (scheduled). Pending until its outcome is retained. */
export function recordVerificationAdmitted(registry, { verifies, basis, taskId }) {
  for (const fp of verifies ?? []) registry.verifications.set(fp, { basis, taskId, state: 'pending' })
}

/**
 * Decide one normalized proposal. Returns:
 *   { decision: 'admit', admission, verifies? }   run it (admission records why)
 *   { decision: 'settle', status, blockedBy }     do not run; keep as a settled, optional request
 * `registry` is updated in place with what this decision implies (so two proposals in one response
 * cannot both commission the same blocked question).
 */
export function classifyProposal(meta, { basis, registry }) {
  if (!meta.annotated) return { decision: 'admit', admission: 'unannotated' }
  if (meta.answerability !== 'blocked' || meta.missingInputs.length === 0) {
    // Answerable, unstated or unrecognized, or "blocked" with no named input: attribution is missing, so
    // nothing is suppressed. The work runs; its outcome is recorded.
    return { decision: 'admit', admission: meta.answerability === 'blocked' ? 'blocked-without-named-input' : 'annotated' }
  }
  const already = []
  const fresh = []
  const toVerify = []
  const pending = []
  const found = []
  for (const input of meta.missingInputs) {
    const known = registry.blockers.get(input.fingerprint)
    if (known && known.basis === basis) {
      already.push(input)
      continue
    }
    if (input.kind === 'document' && !input.searchedSupplied) {
      const v = registry.verifications.get(input.fingerprint)
      if (!v || v.basis !== basis) toVerify.push(input)
      else if (v.state === 'pending') pending.push({ input, taskId: v.taskId })
      else if (v.state === 'found') found.push({ input, taskId: v.taskId })
      else fresh.push(input) // verification performed: absent, or ran without a usable report (kept explicit by the record)
    } else {
      fresh.push(input)
    }
  }
  // Nothing is marked verified here: the caller records a verification only once it is really admitted
  // (recordVerificationAdmitted), so a limit or any other refusal never leaves a false "verified" state.
  if (toVerify.length > 0) {
    return { decision: 'admit', admission: 'verify-missing-input', verifies: toVerify.map((i) => i.fingerprint) }
  }
  const remaining = [...already, ...fresh]
  const settleBlockers = () => {
    for (const input of fresh) {
      registry.blockers.set(input.fingerprint, { basis, kind: input.kind, description: input.description, ...(input.request ? { request: input.request } : {}), via: 'proposal' })
    }
  }
  if (pending.length > 0) {
    // A verification was admitted but has no retained result yet: absence is NOT established.
    settleBlockers()
    return {
      decision: 'settle',
      status: 'verification-pending',
      blockedBy: [...remaining, ...pending.map((p) => p.input)],
      verifiedBy: [...new Set(pending.map((p) => p.taskId))],
    }
  }
  if (found.length > 0 && remaining.length === 0) {
    // The attributed verification reported the input found: the question is no longer blocked by it.
    return { decision: 'admit', admission: 'verified-input-found', verifiedBy: [...new Set(found.map((f) => f.taskId))] }
  }
  settleBlockers()
  return { decision: 'settle', status: fresh.length === 0 ? 'already-blocked' : 'blocked', blockedBy: remaining }
}

/** Compact, bounded view for a specialist's input (what is already settled; never contract text). */
export function settledSummaryForSpecialist(registry) {
  const out = []
  const open = (list) => (list ?? []).filter((b) => !b.supersededBy).map((b) => ({ kind: b.kind, description: b.description }))
  for (const e of registry.entries) {
    if (e.source === 'settled' && (e.status === 'blocked' || e.status === 'already-blocked')) {
      const blockedBy = open(e.blockedBy)
      if (blockedBy.length > 0) out.push({ status: 'blocked', question: e.question, blockedBy })
    } else if (e.source === 'settled' && e.status === 'verification-pending') {
      out.push({ status: 'verification-pending', question: e.question, verifiedBy: e.verifiedBy })
    } else if (e.source === 'outcome' && e.status === 'blocked') {
      out.push({ status: 'blocked', taskId: e.taskId, blockedBy: open(e.blockedBy) })
    } else if (e.source === 'outcome' && e.status !== 'unreported') {
      out.push({ status: e.status, taskId: e.taskId })
    }
  }
  return out.slice(0, MAX_SUMMARY_ITEMS)
}

/** Retained-record view for jobs: what was admitted, settled, and which optional requests remain. */
export function investigationView(results) {
  const reg = buildRegistry(results)
  const requests = []
  for (const [fp, b] of reg.blockers) {
    const v = reg.verifications.get(fp)
    requests.push({
      kind: b.kind,
      description: b.description,
      ...(b.request ? { request: b.request } : {}),
      via: b.via,
      // Explicit when the input was checked against the supplied sources: absent, or not usably reported.
      ...(v && v.basis === b.basis ? { verification: v.state, verifiedBy: v.taskId } : {}),
    })
  }
  return {
    policy: INVESTIGATION_POLICY_ID,
    entries: reg.entries.slice(0, 200),
    // Optional requests to the user: missing documents, context or capabilities. Not errors.
    optionalRequests: requests.slice(0, 50),
    // Provisional blockers later shown found by their attributed verification (history, not requests).
    supersededRequests: reg.superseded.slice(0, 50).map((s) => ({ kind: s.kind, description: s.description, via: s.via, supersededBy: s.supersededBy })),
  }
}
