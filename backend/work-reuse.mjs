// K16.4c: validated reuse of EARLIER directed work in a revision job.
//
// Pure functions (no storage, no provider, no clock). The review engine owns scheduling; this module owns
// the work-reuse contract:
//
//   1. COLLECT   (`collectPriorDirectedWork`) the completed directed investigations (specialist tasks) of the
//                explicitly linked previous job, with their immutable bindings (job, task, result digest,
//                procedure, model, previous input identities), their question and attributed purpose, their
//                outcome, and the candidates their claims became. Host rules only mark an entry `eligible`
//                (complete, issue-free, answered, producer-compatible, support not mechanically stale). An
//                eligible entry is NOT valid for the current sources; it is only allowed to be asked about.
//   2. GATE      (`gateSpecialistTasks`) the specialists the CURRENT global reading proposed: they wait for one
//                local-order task, `work-reuse`, that asks the current sources whether any eligible earlier
//                work covers a materially equivalent question and purpose.
//   3. VALIDATE  (`validateReuseDecisions`) the stage's explicit decisions. The host checks identities,
//                shape and that every cited span is verbatim in the CURRENT sources. It never judges meaning.
//                An approval needs: a known target and eligible earlier work (used once), an explicit
//                equivalence statement (question, purpose, actor, conditions/exceptions), current-source
//                quotations, an explicit statement that the changed scope (added / changed / removed documents,
//                changed context) was considered and could not change the answer.
//   4. APPLY     (`approvedReuseFor`, `priorWorkStillBound`, `buildAppliedRecord`) only a valid approval whose
//                earlier work is still bound to the retained previous job may stop the specialist from being
//                dispatched; the specialist's task keeps an attributable record (the current-use decision, its
//                producer / policy and the earlier work's origin). Everything else (reject, qualify, unknown,
//                missing, invalid, unavailable, truncated) leaves the specialist to run: nothing is skipped
//                silently. The earlier conclusions stay pending historical candidates (never accepted as
//                current by this module).
//
// This is not an exact cache hit: an exact cache key is never relabeled across changed input, and the reuse
// is recorded as `validated-prior-directed-work`, never as `task-cache`. No model-free similarity of question
// words, no keyword test and no "unchanged citation" shortcut decides anything here.

import { createHash } from 'node:crypto'

export const WORK_REUSE_POLICY_ID = 'ht-work-reuse/1'
export const WORK_REUSE_TASK_ID = 'work-reuse'
export const WORK_REUSE_KIND = 'work-reuse'
/** Role of the retained record of the validation stage (task `work-reuse`). */
export const WORK_REUSE_ROLE = 'work-reuse'
/** Role of the retained record of a specialist task that was NOT dispatched because validated work covers it. */
export const APPLIED_ROLE = 'work-reuse-applied'
export const APPLIED_SCHEMA = 'ht-work-reuse-applied/1'
export const REUSE_VERDICTS = Object.freeze(['approve', 'reject', 'qualify', 'unknown'])
/** Most eligible earlier investigations offered to the validation stage. */
export const MAX_PRIOR_WORK = 12
/** Most ineligible earlier investigations listed (identity and reasons only). */
export const MAX_LISTED_INELIGIBLE = 24
export const MAX_PRIOR_CLAIMS = 20
const MAX_TEXT = 400
const QUESTION_KEYS = ['question', 'description', 'task', 'objective']

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
const clone = (v) => (v === undefined ? undefined : structuredClone(v))
const sha256 = (data) => createHash('sha256').update(data).digest('hex')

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
const digestOf = (v) => sha256(canonical(v))
const clip = (s, n = MAX_TEXT) => String(s).trim().replace(/\s+/g, ' ').slice(0, n)

function questionOf(proposal) {
  if (!isObject(proposal)) return null
  const t = QUESTION_KEYS.map((k) => proposal[k]).find(nonEmpty)
  return t === undefined ? null : clip(t)
}

function purposeOf(...sources) {
  const out = {}
  for (const s of sources) {
    if (!isObject(s)) continue
    for (const k of ['reason', 'consequence', 'expectedResolution']) {
      if (out[k] === undefined && nonEmpty(s[k])) out[k] = clip(s[k], 1000)
    }
  }
  return out
}

// ------------------------------------------------------------------ 1. collect

/**
 * Completed directed investigations of the linked previous job, with their immutable bindings.
 *
 * @param {{plan: object, previousJob: object, redact: (v:unknown)=>unknown}} a
 *   `plan` is the frozen execution plan, `previousJob` the RETAINED engine view of the previous job (already
 *   verified against the plan by the caller), `redact` removes previous-dossier span coordinates.
 */
export function collectPriorDirectedWork({ plan, previousJob, redact }) {
  const none = (reason) => ({ status: 'unavailable', policy: WORK_REUSE_POLICY_ID, reason, entries: [], omitted: 0, eligibleCount: 0 })
  if (!isObject(plan) || !isObject(plan.previous) || !isObject(previousJob) || !Array.isArray(previousJob.tasks)) return none('predecessor-not-readable')
  const prev = plan.previous
  const prevInput = isObject(prev.input) ? prev.input : {}
  const documents = Array.isArray(prevInput.dossier?.documents)
    ? prevInput.dossier.documents.map((d) => ({ documentId: d.documentId, version: d.version, hash: d.hash }))
    : []
  const inputBinding = { dossierIdentity: prevInput.dossier?.identity ?? null, documents, context: prevInput.context ?? null }

  const admitted = new Map()
  for (const t of previousJob.tasks) {
    const r = t.result
    if (isObject(r) && isObject(r.plan) && Array.isArray(r.plan.accepted)) {
      for (const a of r.plan.accepted) if (isObject(a) && typeof a.taskId === 'string') admitted.set(a.taskId, a)
    }
  }
  const candidatesOf = new Map()
  for (const c of Array.isArray(plan.candidates) ? plan.candidates : []) {
    const k = isObject(c.origin) ? c.origin.producedByTaskId : undefined
    if (typeof k !== 'string') continue
    if (!candidatesOf.has(k)) candidatesOf.set(k, [])
    candidatesOf.get(k).push(c)
  }
  const producerOk = isObject(plan.producer) && plan.producer.compatible === true
  const bindingComplete = !(plan.omittedCandidates > 0)

  const eligible = []
  const listed = []
  let omitted = 0
  for (const t of previousJob.tasks) {
    if (t.kind !== 'specialist') continue
    const r = t.result
    if (!isObject(r) || r.role !== 'specialist') continue
    const proposal = isObject(t.payload) && isObject(t.payload.proposal) ? t.payload.proposal : {}
    const question = questionOf(proposal)
    const reasons = []
    if (t.state !== 'completed') reasons.push('task-not-completed')
    if (r.status !== 'complete' || r.truncated !== false) reasons.push('stage-not-complete')
    if (!Array.isArray(r.issues) || r.issues.length > 0) reasons.push('stage-has-issues')
    if (r.claimGraphValid !== true || !Array.isArray(r.claims)) reasons.push('claims-not-verified')
    if (!producerOk) reasons.push('producer-identity-incompatible')
    if (!bindingComplete) reasons.push('candidate-binding-truncated')
    if (question === null) reasons.push('question-not-recorded')
    const outcome = isObject(r.investigationOutcome) ? r.investigationOutcome : null
    const outcomeStatus = outcome && typeof outcome.status === 'string' ? outcome.status : 'unreported'
    // Blocked / inconclusive / unreported work is the K16.4a reopening path, not reusable as an answer.
    if (!['resolved', 'conditional', 'conflicting'].includes(outcomeStatus)) reasons.push('outcome-not-answered')
    const cands = candidatesOf.get(t.id) ?? []
    // A claim whose own tracked support changed or cannot be verified: the answer must be recomputed.
    if (cands.some((c) => c.state === 'rejected')) reasons.push('support-changed-or-unverifiable')

    const resultDigest = digestOf(t.result)
    const workId = `pw_${digestOf({ jobId: plan.previousJobId, taskId: t.id, resultDigest }).slice(0, 24)}`
    const base = {
      workId,
      eligible: reasons.length === 0,
      reasons,
      question,
      origin: {
        jobId: plan.previousJobId,
        jobIdentity: prev.jobIdentity ?? null,
        taskId: t.id,
        role: 'specialist',
        resultDigest,
        proposedId: isObject(t.payload) && typeof t.payload.proposedId === 'string' ? t.payload.proposedId : null,
      },
    }
    if (reasons.length > 0) {
      if (listed.length < MAX_LISTED_INELIGIBLE) listed.push(base)
      else omitted += 1
      continue
    }
    if (eligible.length >= MAX_PRIOR_WORK) {
      omitted += 1
      continue
    }
    const adm = admitted.get(t.id)
    const attribution = purposeOf(adm && adm.investigation, isObject(t.payload) && isObject(t.payload.admission) ? t.payload.admission.investigation : null, proposal)
    eligible.push({
      ...base,
      origin: {
        ...base.origin,
        procedure: isObject(r.procedure) ? { id: r.procedure.id ?? null, version: r.procedure.version ?? null, contentHash: r.procedure.contentHash ?? null } : null,
        model: r.model ?? null,
        engine: r.engine ?? null,
      },
      sourceFocus: proposal.sourceFocus ?? null,
      attributedPurpose: attribution,
      outcome: {
        status: outcomeStatus,
        ...(outcome && nonEmpty(outcome.summary) ? { summary: clip(outcome.summary, 1000) } : {}),
        examinedSources: outcome && Array.isArray(outcome.examinedSources) ? outcome.examinedSources.slice(0, 50) : [],
      },
      input: inputBinding,
      claimCandidates: cands.map((c) => ({
        candidateId: c.candidateId,
        claimId: c.originalId,
        label: c.label ?? null,
        hostState: c.state,
        mechanical: isObject(c.mechanical) ? c.mechanical.status ?? null : null,
      })),
      // The earlier claims, with previous-dossier coordinates removed (quotations stay readable as history).
      claimItems: r.claims.slice(0, MAX_PRIOR_CLAIMS).map((c) => redact(c)),
      claimItemsOmitted: Math.max(0, r.claims.length - MAX_PRIOR_CLAIMS),
      missingPremises: Array.isArray(r.missingPremises) ? redact(r.missingPremises.slice(0, 20)) : [],
    })
  }
  return {
    status: 'evaluated',
    policy: WORK_REUSE_POLICY_ID,
    entries: [...eligible, ...listed],
    omitted,
    eligibleCount: eligible.length,
  }
}

/** Eligible earlier-work entries of a retained `revision` task result (empty when none / not evaluable). */
export function eligiblePriorWork(revisionResult) {
  const pw = isObject(revisionResult) ? revisionResult.priorDirectedWork : undefined
  if (!isObject(pw) || pw.status !== 'evaluated' || !Array.isArray(pw.entries)) return []
  return pw.entries.filter((e) => isObject(e) && e.eligible === true && typeof e.workId === 'string')
}

/** What the validation stage is shown of the earlier work (DATA; eligible entries only). */
export function priorWorkForStage(entries) {
  return entries.map((e) => ({
    workId: e.workId,
    question: e.question,
    sourceFocus: e.sourceFocus ?? null,
    attributedPurpose: e.attributedPurpose ?? {},
    outcome: e.outcome,
    producedFrom: e.input,
    producer: { jobId: e.origin.jobId, taskId: e.origin.taskId, procedure: e.origin.procedure ?? null, model: e.origin.model ?? null },
    claims: e.claimItems ?? [],
    claimsOmitted: e.claimItemsOmitted ?? 0,
    claimStatus: e.claimCandidates ?? [],
    missingPremises: e.missingPremises ?? [],
    notice:
      'Earlier work on an EARLIER version of the sources. Its quotations belong to that version (offsets removed). It is not a current finding and not evidence.',
  }))
}

/** What changed between the previous and the current input (from the frozen plan scope). */
export function scopeForStage(scope) {
  const s = isObject(scope) ? scope : {}
  const d = isObject(s.dossier) ? s.dossier : {}
  return {
    changed: s.changed === true,
    documents: {
      added: Array.isArray(d.added) ? d.added : [],
      removed: Array.isArray(d.removed) ? d.removed : [],
      changed: Array.isArray(d.changed) ? d.changed : [],
      reordered: d.reordered === true,
    },
    context: isObject(s.context) ? s.context : { changed: false },
  }
}

/** Document ids and context change an approval must explicitly have considered. */
export function requiredAcknowledgement(scope) {
  const v = scopeForStage(scope)
  const ids = [...v.documents.added, ...v.documents.removed, ...v.documents.changed.map((c) => c.documentId)].filter((x) => typeof x === 'string')
  return { documentIds: [...new Set(ids)].sort(), contextChanged: v.context.changed === true }
}

// ------------------------------------------------------------------ 2. gate

/**
 * Makes the specialists the CURRENT global reading proposed wait for the validation task, when eligible
 * earlier work exists. Applied AFTER a global result is produced or restored (the exact cache of the global
 * stage keeps its source-derived identity and its stored next tasks). Returns the same list unchanged when
 * there is nothing to ask. `revisionTaskId` is the id of the local `revision` task.
 */
export function gateSpecialistTasks({ nextTasks, revisionResult, revisionTaskId, globalTaskId = 'global' }) {
  const list = Array.isArray(nextTasks) ? nextTasks : []
  const eligible = eligiblePriorWork(revisionResult)
  if (eligible.length === 0) return { nextTasks: list, gated: false }
  const isTarget = (t) =>
    isObject(t) && t.kind === 'specialist' && isObject(t.payload) && t.payload.parentTaskId === globalTaskId && !(t.dependsOn ?? []).includes(WORK_REUSE_TASK_ID)
  const targets = list.filter(isTarget).map((t) => ({
    taskId: t.id,
    proposedId: typeof t.payload.proposedId === 'string' ? t.payload.proposedId : null,
    question: questionOf(t.payload.proposal),
    sourceFocus: isObject(t.payload.proposal) ? t.payload.proposal.sourceFocus ?? null : null,
    attributedPurpose: purposeOf(isObject(t.payload.admission) ? t.payload.admission.investigation : null, t.payload.proposal),
  }))
  if (targets.length === 0) return { nextTasks: list, gated: false }
  const ids = new Set(targets.map((t) => t.taskId))
  const gate = {
    id: WORK_REUSE_TASK_ID,
    kind: WORK_REUSE_KIND,
    sideEffect: 'provider',
    dependsOn: [globalTaskId, revisionTaskId],
    payload: { policy: WORK_REUSE_POLICY_ID, targets },
  }
  return {
    nextTasks: [gate, ...list.map((t) => (ids.has(t.id) ? { ...t, dependsOn: [...(t.dependsOn ?? []), WORK_REUSE_TASK_ID] } : t))],
    gated: true,
  }
}

// ------------------------------------------------------------------ 3. validate

/**
 * Structure-only validation of the stage's decisions against the CURRENT sources. `checkSpans(list, label,
 * issues)` must return true when every span resolves verbatim in the current sources.
 *
 * Output `items[i]` describes `decisions[i]` (the decisions are kept as the model returned them).
 */
export function validateReuseDecisions({ raw, targets, priorWork, required, checkSpans, issues }) {
  const targetById = new Map(targets.map((t) => [t.taskId, t]))
  const priorById = new Map(priorWork.map((p) => [p.workId, p]))
  const empty = (extra = {}) => ({ decisions: [], items: [], approvedTargetIds: [], undecidedTargetIds: [...targetById.keys()], ...extra })
  if (raw === undefined) {
    issues.push({ code: 'reuse-decisions-missing', message: 'the stage returned no decisions array' })
    return empty()
  }
  if (!Array.isArray(raw)) {
    issues.push({ code: 'reuse-decisions-malformed', message: 'decisions is not an array' })
    return empty()
  }
  const decisions = clone(raw)
  const occurrences = new Map()
  for (const d of decisions) {
    const tid = isObject(d) && typeof d.targetTaskId === 'string' ? d.targetTaskId : null
    if (tid !== null) occurrences.set(tid, (occurrences.get(tid) ?? 0) + 1)
  }
  const usedPrior = new Map()
  decisions.forEach((d, i) => {
    if (isObject(d) && d.verdict === 'approve' && typeof d.priorWorkId === 'string') usedPrior.set(d.priorWorkId, (usedPrior.get(d.priorWorkId) ?? 0) + 1)
  })

  const items = []
  decisions.forEach((d, i) => {
    const bad = []
    const flag = (code, message) => {
      bad.push(code)
      issues.push({ code, message: `decision #${i}: ${message}` })
    }
    if (!isObject(d)) {
      flag('reuse-decision-invalid', 'not an object')
      items.push({ index: i, targetTaskId: null, priorWorkId: null, verdict: null, structure: 'invalid', issues: bad })
      return
    }
    const tid = typeof d.targetTaskId === 'string' ? d.targetTaskId : null
    if (tid === null || !targetById.has(tid)) flag('reuse-decision-unknown-target', 'targetTaskId does not name a supplied target')
    // Contradictory or repeated decisions for one target are not honored (the specialist then runs).
    else if ((occurrences.get(tid) ?? 0) > 1) flag('reuse-decision-duplicate-target', 'more than one decision for the same target; none is honored')
    const verdict = REUSE_VERDICTS.includes(d.verdict) ? d.verdict : null
    if (verdict === null) flag('reuse-decision-invalid', 'verdict must be approve, reject, qualify or unknown')
    let prior = null
    if (d.priorWorkId !== undefined && d.priorWorkId !== null) {
      prior = typeof d.priorWorkId === 'string' ? priorById.get(d.priorWorkId) ?? null : null
      if (prior === null) flag('reuse-decision-unknown-prior-work', 'priorWorkId does not name supplied earlier work')
    }
    const spans = (list, label) => {
      const local = []
      const ok = checkSpans(list, label, local)
      for (const l of local) issues.push(l)
      if (!ok) bad.push('reuse-evidence-invalid')
      return ok
    }
    if (verdict === 'approve') {
      if (prior === null) flag('reuse-decision-invalid', 'approve needs a priorWorkId')
      else {
        if (prior.eligible !== true) flag('reuse-prior-work-ineligible', 'the named earlier work is not eligible')
        if ((usedPrior.get(prior.workId) ?? 0) > 1) flag('reuse-prior-work-reused', 'one earlier investigation cannot be approved for several targets; none is honored')
      }
      if (!nonEmpty(d.explanation)) flag('reuse-decision-invalid', 'approve needs an explanation')
      const eq = isObject(d.equivalence) ? d.equivalence : null
      if (eq === null || eq.holds !== true || !['question', 'purpose', 'actor', 'conditions'].every((k) => nonEmpty(eq[k]))) {
        flag('reuse-equivalence-incomplete', 'approve needs equivalence {holds:true, question, purpose, actor, conditions}, each stated')
      }
      if (!Array.isArray(d.currentEvidence) || d.currentEvidence.length === 0) flag('reuse-evidence-missing', 'approve needs verbatim current-source evidence')
      else spans(d.currentEvidence, `decision #${i} currentEvidence`)
      const cs = isObject(d.changedScope) ? d.changedScope : null
      if (cs === null || cs.couldChangeAnswer !== false || !nonEmpty(cs.note)) {
        flag('reuse-changed-scope-unstated', 'approve needs changedScope {couldChangeAnswer:false, documentsConsidered, contextConsidered, note}')
      } else {
        const considered = new Set(Array.isArray(cs.documentsConsidered) ? cs.documentsConsidered.filter((x) => typeof x === 'string') : [])
        const missing = required.documentIds.filter((id) => !considered.has(id))
        if (missing.length > 0) flag('reuse-changed-scope-unconsidered', 'changedScope.documentsConsidered must name every added, changed and removed document')
        if (required.contextChanged && cs.contextConsidered !== true) flag('reuse-changed-scope-unconsidered', 'the user context changed; changedScope.contextConsidered must be true')
      }
    } else if (verdict === 'reject' || verdict === 'qualify') {
      if (!nonEmpty(d.explanation)) flag('reuse-decision-invalid', `${verdict} needs an explanation`)
      if (d.currentEvidence !== undefined) {
        if (!Array.isArray(d.currentEvidence)) flag('reuse-evidence-missing', 'currentEvidence is not an array')
        else if (d.currentEvidence.length > 0) spans(d.currentEvidence, `decision #${i} currentEvidence`)
      }
    }
    items.push({
      index: i,
      targetTaskId: tid,
      priorWorkId: prior ? prior.workId : null,
      verdict,
      structure: bad.length === 0 ? 'valid' : 'invalid',
      issues: [...new Set(bad)],
    })
  })
  const validTargets = new Set(items.filter((x) => x.structure === 'valid' && x.targetTaskId).map((x) => x.targetTaskId))
  return {
    decisions,
    items,
    approvedTargetIds: items.filter((x) => x.structure === 'valid' && x.verdict === 'approve').map((x) => x.targetTaskId),
    undecidedTargetIds: [...targetById.keys()].filter((id) => !validTargets.has(id)),
  }
}

// ------------------------------------------------------------------ 4. apply

/**
 * Whether the retained validation record carries a valid approval for this specialist task, and which earlier
 * work it names. Re-derived from retained records only (so a restart cannot promote or lose it). The
 * binding of the earlier work to the retained previous job is checked separately (`priorWorkStillBound`).
 */
export function approvedReuseFor({ taskId, workReuseResult, revisionResult }) {
  const no = (reason) => ({ approved: false, reason })
  const rec = workReuseResult
  if (!isObject(rec) || rec.role !== WORK_REUSE_ROLE) return no('no-validation-record')
  if (rec.truncated !== false) return no('validation-truncated')
  if (rec.status !== 'complete' && rec.status !== 'partial') return no('validation-not-usable')
  if (rec.decisionStatus === 'unavailable') return no('validation-unavailable')
  const items = isObject(rec.decisionValidation) ? rec.decisionValidation.items : undefined
  if (!Array.isArray(items) || !Array.isArray(rec.decisions)) return no('validation-without-decisions')
  const item = items.find((x) => isObject(x) && x.targetTaskId === taskId && x.structure === 'valid')
  if (!item) return no('no-valid-decision')
  if (item.verdict !== 'approve') return no(`verdict-${item.verdict}`)
  const decision = rec.decisions[item.index]
  if (!isObject(decision)) return no('decision-unreadable')
  const priorWork = eligiblePriorWork(revisionResult).find((e) => e.workId === item.priorWorkId)
  if (!priorWork) return no('prior-work-not-eligible')
  return { approved: true, decision, item, priorWork }
}

/** Re-check that earlier work still equals what the retained previous job holds (never trust a copy). */
export function priorWorkStillBound(priorWork, previousJob) {
  if (!isObject(previousJob) || !Array.isArray(previousJob.tasks)) return { ok: false, reason: 'predecessor-missing' }
  if (previousJob.identity !== priorWork.origin.jobIdentity) return { ok: false, reason: 'job-identity-differs' }
  const t = previousJob.tasks.find((x) => x.id === priorWork.origin.taskId)
  if (!t || !isObject(t.result)) return { ok: false, reason: 'task-result-missing' }
  if (digestOf(t.result) !== priorWork.origin.resultDigest) return { ok: false, reason: 'task-result-digest-differs' }
  return { ok: true }
}

/**
 * The retained record of a specialist task that was not dispatched. It carries the current-use decision
 * (current evidence, model attribution, producer, policy), the earlier work's origin, and says plainly that
 * the earlier conclusions stay PENDING historical candidates.
 */
export function buildAppliedRecord({ engineId, policyId, model, task, approval, workReuseResult }) {
  const { decision, item, priorWork } = approval
  const payload = isObject(task.payload) ? task.payload : {}
  return {
    engine: engineId,
    taskId: task.id,
    role: APPLIED_ROLE,
    model,
    status: 'complete',
    truncated: false,
    issues: [],
    providerCalls: 0,
    claims: [],
    missingPremises: [],
    reuse: {
      source: 'validated-prior-directed-work',
      cacheHit: false,
      specialistDispatched: false,
      newProviderCalls: 0,
      newChargeUsd: 0,
      policy: WORK_REUSE_POLICY_ID,
    },
    appliedDecision: {
      schema: APPLIED_SCHEMA,
      policy: WORK_REUSE_POLICY_ID,
      currentTask: { taskId: task.id, proposedId: typeof payload.proposedId === 'string' ? payload.proposedId : null, question: questionOf(payload.proposal) },
      decidedBy: {
        taskId: WORK_REUSE_TASK_ID,
        stage: workReuseResult.stage ?? null,
        procedure: workReuseResult.procedure ?? null,
        model: workReuseResult.model ?? null,
        engine: workReuseResult.engine ?? null,
        enginePolicy: policyId,
        recordDigest: digestOf(workReuseResult),
        decisionIndex: item.index,
      },
      decision: {
        verdict: 'approve',
        explanation: decision.explanation,
        equivalence: clone(decision.equivalence),
        changedScope: clone(decision.changedScope),
        currentEvidence: clone(decision.currentEvidence),
        attribution: 'model-attributed; the host verified identities, shape and that every cited span is verbatim in the current sources',
      },
      priorWork: {
        workId: priorWork.workId,
        origin: clone(priorWork.origin),
        question: priorWork.question,
        outcome: clone(priorWork.outcome),
        input: clone(priorWork.input),
        claimCandidateIds: (priorWork.claimCandidates ?? []).map((c) => c.candidateId),
      },
      consequence:
        'The earlier specialist was not dispatched for this question. Its conclusions stay PENDING historical candidates for the current omission, challenge and reconciliation; they are not accepted as current findings by this record.',
      semanticAssurance: 'none',
    },
  }
}

/** Applied-decision records among the retained task results (role `work-reuse-applied`). */
export function appliedDecisionsOf(results) {
  const out = []
  for (const o of Object.values(isObject(results) ? results : {})) {
    if (isObject(o) && o.role === APPLIED_ROLE && isObject(o.appliedDecision)) out.push(o.appliedDecision)
  }
  return out
}

/** Short, bounded form of an applied decision for the statement of a pending candidate. */
export function currentUseSummary(applied) {
  return {
    status: 'validated-equivalent-work-not-rerun',
    note:
      'An earlier directed investigation that produced this candidate was validated against the CURRENT sources as covering a materially equivalent current question, so that specialist was not run again. This does NOT make the candidate a current finding: re-ground it in current text (a claim with its own current evidence) or link it, supersede it, resolve it with current evidence, or leave it pending.',
    priorWorkId: applied.priorWork.workId,
    currentTaskId: applied.currentTask.taskId,
    currentQuestion: applied.currentTask.question,
    decidedBy: { taskId: applied.decidedBy.taskId, procedure: applied.decidedBy.procedure, model: applied.decidedBy.model },
    explanation: applied.decision.explanation,
    equivalence: applied.decision.equivalence,
    changedScope: applied.decision.changedScope,
    currentEvidence: (Array.isArray(applied.decision.currentEvidence) ? applied.decision.currentEvidence : []).slice(0, 5),
  }
}

/** Candidate id -> current-use summary, from the applied decisions retained in this job. */
export function currentUseByCandidate(applied) {
  const m = new Map()
  for (const a of applied) {
    for (const id of a.priorWork.claimCandidateIds ?? []) if (!m.has(id)) m.set(id, currentUseSummary(a))
  }
  return m
}

/** Per-target settlement of the validation, derived from retained tasks only (for the public view). */
export function workReuseView(tasks, revisionResult) {
  const gate = Array.isArray(tasks) ? tasks.find((t) => t.id === WORK_REUSE_TASK_ID && t.kind === WORK_REUSE_KIND) : undefined
  const eligibleCount = eligiblePriorWork(revisionResult).length
  const prior = isObject(revisionResult) && isObject(revisionResult.priorDirectedWork) ? revisionResult.priorDirectedWork : null
  const base = {
    policy: WORK_REUSE_POLICY_ID,
    priorDirectedWork: prior
      ? { status: prior.status, eligible: eligibleCount, listed: Array.isArray(prior.entries) ? prior.entries.length : 0, omitted: prior.omitted ?? 0 }
      : { status: 'not-evaluated', eligible: 0, listed: 0, omitted: 0 },
  }
  if (!gate) {
    return { ...base, status: eligibleCount > 0 ? 'no-gate' : 'not-applicable', reason: eligibleCount > 0 ? 'no-current-specialist-was-proposed-by-the-global-reading' : 'no-eligible-earlier-directed-work' }
  }
  const targets = Array.isArray(gate.payload?.targets) ? gate.payload.targets : []
  const rec = isObject(gate.result) && gate.result.role === WORK_REUSE_ROLE ? gate.result : null
  const byId = new Map((tasks ?? []).map((t) => [t.id, t]))
  const perTarget = targets.map((tg) => {
    const spec = byId.get(tg.taskId)
    const approval = rec ? approvedReuseFor({ taskId: tg.taskId, workReuseResult: rec, revisionResult }) : { approved: false, reason: 'validation-not-run' }
    const item = rec && isObject(rec.decisionValidation) && Array.isArray(rec.decisionValidation.items) ? rec.decisionValidation.items.find((x) => x.targetTaskId === tg.taskId) : undefined
    let disposition;
    if (!spec) disposition = 'unknown'
    else if (isObject(spec.result) && spec.result.role === APPLIED_ROLE) disposition = 'earlier-work-reused-specialist-not-run'
    else if (isObject(spec.result) && spec.result.role === 'specialist') disposition = approval.approved ? 'approved-but-specialist-ran' : 'specialist-ran'
    else if (spec.state === 'queued' || spec.state === 'running') disposition = 'specialist-pending'
    else disposition = `specialist-${spec.state}`
    return {
      targetTaskId: tg.taskId,
      question: tg.question,
      verdict: item ? item.verdict : null,
      decisionStructure: item ? item.structure : 'none',
      priorWorkId: item ? item.priorWorkId : null,
      approval: approval.approved ? 'approved' : approval.reason,
      disposition,
      ...(isObject(spec?.result) && spec.result.role === APPLIED_ROLE ? { appliedDecisionDigest: digestOf(spec.result.appliedDecision) } : {}),
    }
  })
  return {
    ...base,
    status: gate.state === 'completed' || gate.state === 'partial' ? 'decided' : gate.state === 'queued' || gate.state === 'running' ? 'pending' : gate.state,
    taskState: gate.state,
    ...(rec ? { validation: { stageStatus: rec.status, providerCalls: rec.providerCalls ?? null, decisionStatus: rec.decisionStatus ?? 'recorded', undecidedTargetIds: rec.decisionValidation?.undecidedTargetIds ?? [] } } : {}),
    targets: perTarget,
  }
}
