// SM2 explicit semantic contrast: one MODEL-ATTRIBUTED assessment per input claim / effective
// interpretation, plus a host record of which targets actually got one.
//
// What the host does here (and only this): checks the SHAPE of each assessment, that it names a
// target of this input by (kind, id), and that every cited span resolves against the ORIGINAL
// sources. It never decides what the sources mean, whether a verdict is right, or whether a
// qualifier is material. `semanticCoverage` therefore says "every target has a structurally valid
// assessment", never "every target is semantically sound". A target nobody assessed stays
// 'unassessed' (or 'unavailable' when the producing stage did not finish); it is never promoted to
// supported.
//
// Assessment (model-authored; unknown fields kept verbatim):
//   targetKind   'claim' | 'interpretation'
//   targetId     id of a claim / interpretation of THIS input (identity = kind + id)
//   verdict      'source-supported' | 'supported-under-conditions' | 'contradicted' | 'indeterminate'
//   explanation  concise user-facing, source-grounded reasoning (no hidden reasoning)
//   evidence?, counterEvidence?   [span | page-evidence]  (a verdict other than 'indeterminate' needs at least one entry)
//   conditions?  [{description, evidence?}]  (required, non-empty, for 'supported-under-conditions')
//   alternativeReadings? [{summary, evidence?}]
//   missingPremises?     [string | object]
//   checks?      { <free key: actor, scope, conditions, exceptions, ...>: string | {note?, evidence?} }
//
// No confidence number and no legal verdict is part of the contract.

import { resolveEvidence } from './visual-evidence.mjs'

export const ASSESSMENT_VALIDATION_SCHEMA = 'ht-claim-assessment-validation/1'
export const ASSESSMENT_COVERAGE_SCHEMA = 'ht-assessment-coverage/1'
export const ASSESSMENT_VERDICTS = Object.freeze(['source-supported', 'supported-under-conditions', 'contradicted', 'indeterminate'])
export const ASSESSMENT_TARGET_KINDS = Object.freeze(['claim', 'interpretation'])

const SEMANTIC_NOTE = 'model-attributed; the host checks target identity, shape and cited spans, never meaning'

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
const clone = (v) => (v === undefined ? undefined : structuredClone(v))
const keyOf = (kind, id) => `${kind}\u0000${id}`
const hasSpans = (a) =>
  (Array.isArray(a?.evidence) && a.evidence.length > 0) || (Array.isArray(a?.counterEvidence) && a.counterEvidence.length > 0)

/**
 * Targets of an input: every claim and every interpretation that has a usable id. Identity is the
 * pair (kind, id). `producedBy` (the engine task that produced the item) is added when origins are
 * supplied, so a same-named item of another stage can never be mistaken for it.
 */
export function buildAssessmentTargets({ claims, interpretations, claimOrigins, interpretationOrigins } = {}) {
  const byField = (origins, field) => {
    const m = new Map()
    for (const o of Array.isArray(origins) ? origins : []) {
      if (isObject(o) && nonEmpty(o[field]) && nonEmpty(o.taskId)) m.set(o[field], o.taskId)
    }
    return m
  }
  const out = []
  const seen = new Set()
  const add = (kind, list, origins) => {
    for (const item of Array.isArray(list) ? list : []) {
      if (!isObject(item) || !nonEmpty(item.id) || seen.has(keyOf(kind, item.id))) continue
      seen.add(keyOf(kind, item.id))
      const by = origins.get(item.id)
      out.push({ kind, id: item.id, ...(by !== undefined ? { producedBy: by } : {}) })
    }
  }
  add('claim', claims, byField(claimOrigins, 'claimId'))
  add('interpretation', interpretations, byField(interpretationOrigins, 'interpretationId'))
  return out
}

/** Every span an assessment carries, with its location. Pure; ignores malformed parts. */
export function collectAssessmentSpans(a) {
  const out = []
  if (!isObject(a)) return out
  const add = (path, list) => {
    if (Array.isArray(list)) list.forEach((span, i) => out.push({ path: `${path}[${i}]`, span }))
  }
  add('evidence', a.evidence)
  add('counterEvidence', a.counterEvidence)
  for (const key of ['conditions', 'alternativeReadings']) {
    if (Array.isArray(a[key])) a[key].forEach((e, i) => isObject(e) && add(`${key}[${i}].evidence`, e.evidence))
  }
  if (isObject(a.checks)) {
    for (const [k, v] of Object.entries(a.checks)) if (isObject(v)) add(`checks.${k}.evidence`, v.evidence)
  }
  return out
}

function checkOne(dossier, a, targetKeys) {
  const issues = []
  const sourceIds = new Set()
  const bad = (code, message) => issues.push({ code, message })
  if (!isObject(a)) {
    bad('assessment-invalid', 'not an object')
    return { issues, sourceIds }
  }
  const kindOk = ASSESSMENT_TARGET_KINDS.includes(a.targetKind)
  if (!kindOk) bad('assessment-invalid', `targetKind must be one of ${ASSESSMENT_TARGET_KINDS.join(', ')}`)
  if (!nonEmpty(a.targetId)) bad('assessment-invalid', 'targetId must be a non-empty string')
  if (kindOk && nonEmpty(a.targetId) && targetKeys && !targetKeys.has(keyOf(a.targetKind, a.targetId))) {
    bad('assessment-unknown-target', `${a.targetKind} "${a.targetId}" is not a target of this input`)
  }
  if (!ASSESSMENT_VERDICTS.includes(a.verdict)) bad('assessment-invalid', `verdict must be one of ${ASSESSMENT_VERDICTS.join(', ')}`)
  if (!nonEmpty(a.explanation)) bad('assessment-invalid', 'explanation must be a non-empty string')
  for (const k of ['evidence', 'counterEvidence']) {
    if (a[k] !== undefined && !Array.isArray(a[k])) bad('assessment-invalid', `${k} must be an array of spans`)
  }
  if (a.conditions !== undefined) {
    if (!Array.isArray(a.conditions)) bad('assessment-invalid', 'conditions must be an array')
    else {
      a.conditions.forEach((c, i) => {
        if (!isObject(c) || !nonEmpty(c.description)) bad('assessment-invalid', `conditions[${i}] needs a non-empty description`)
        else if (c.evidence !== undefined && !Array.isArray(c.evidence)) bad('assessment-invalid', `conditions[${i}].evidence must be an array of spans`)
      })
    }
  }
  if (a.alternativeReadings !== undefined) {
    if (!Array.isArray(a.alternativeReadings)) bad('assessment-invalid', 'alternativeReadings must be an array')
    else {
      a.alternativeReadings.forEach((r, i) => {
        if (!isObject(r) || !nonEmpty(r.summary)) bad('assessment-invalid', `alternativeReadings[${i}] needs a non-empty summary`)
        else if (r.evidence !== undefined && !Array.isArray(r.evidence)) bad('assessment-invalid', `alternativeReadings[${i}].evidence must be an array of spans`)
      })
    }
  }
  if (a.missingPremises !== undefined && !Array.isArray(a.missingPremises)) bad('assessment-invalid', 'missingPremises must be an array')
  if (a.checks !== undefined) {
    if (!isObject(a.checks)) bad('assessment-invalid', 'checks must be an object')
    else {
      for (const [k, v] of Object.entries(a.checks)) {
        if (typeof v === 'string') continue
        if (!isObject(v)) bad('assessment-invalid', `checks.${k} must be a string or an object`)
        else if (v.evidence !== undefined && !Array.isArray(v.evidence)) bad('assessment-invalid', `checks.${k}.evidence must be an array of spans`)
      }
    }
  }
  if (ASSESSMENT_VERDICTS.includes(a.verdict) && a.verdict !== 'indeterminate' && !hasSpans(a)) {
    bad('assessment-unsourced', `verdict '${a.verdict}' needs at least one source span in evidence or counterEvidence`)
  }
  if (a.verdict === 'supported-under-conditions' && !(Array.isArray(a.conditions) && a.conditions.length > 0)) {
    bad('assessment-invalid', "verdict 'supported-under-conditions' needs a non-empty conditions list")
  }
  for (const { path, span } of collectAssessmentSpans(a)) {
    let r
    try {
      r = resolveEvidence(dossier, span)
    } catch (e) {
      r = { status: 'unavailable', reason: String(e?.message ?? e) }
    }
    if (r?.status !== 'resolved') bad('assessment-span-invalid', `${path}: ${r?.reason ?? 'unavailable'}`)
    else sourceIds.add(r.documentId)
  }
  return { issues, sourceIds }
}

/**
 * Structure/identity/span validation only. Returns verbatim copies, a SEPARATE validation record and
 * issues. Two valid assessments of one target with the same verdict: the later one is flagged as a
 * duplicate; with different verdicts every one of them is flagged (the host does not pick).
 */
export function validateAssessments(dossier, assessments, options = {}) {
  const targets = Array.isArray(options.targets) ? options.targets : undefined
  const targetKeys = targets ? new Set(targets.map((t) => keyOf(t.kind, t.id))) : undefined
  const issues = []
  const validation = {
    schema: ASSESSMENT_VALIDATION_SCHEMA,
    scope: 'structure-only',
    semantic: SEMANTIC_NOTE,
    items: [],
  }
  if (!Array.isArray(assessments)) {
    issues.push({ code: 'assessments-malformed', message: 'assessments is not an array' })
    return { assessments: [], validation, issues }
  }
  const kept = clone(assessments)
  kept.forEach((a, i) => {
    const r = checkOne(dossier, a, targetKeys)
    validation.items.push({
      index: i,
      targetKind: isObject(a) && typeof a.targetKind === 'string' ? a.targetKind : null,
      targetId: isObject(a) && typeof a.targetId === 'string' ? a.targetId : null,
      structure: r.issues.length === 0 ? 'valid' : 'invalid',
      issues: r.issues,
      sourceDocumentIds: [...r.sourceIds],
    })
  })
  const groups = new Map()
  validation.items.forEach((it) => {
    if (it.structure !== 'valid') return
    const k = keyOf(it.targetKind, it.targetId)
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(it)
  })
  for (const group of groups.values()) {
    if (group.length < 2) continue
    const verdicts = new Set(group.map((it) => kept[it.index].verdict))
    const conflicting = verdicts.size > 1
    const flagged = conflicting ? group : group.slice(1)
    for (const it of flagged) {
      it.structure = 'invalid'
      it.issues.push(
        conflicting
          ? { code: 'assessment-conflicting-target', message: `${it.targetKind} "${it.targetId}" has assessments with different verdicts` }
          : { code: 'assessment-duplicate-target', message: `${it.targetKind} "${it.targetId}" was assessed more than once` },
      )
    }
  }
  for (const it of validation.items) {
    for (const is of it.issues) issues.push({ code: is.code, message: `assessment #${it.index}: ${is.message}` })
  }
  return { assessments: kept, validation, issues }
}

/**
 * Per-target state, from target identities and the validation record only.
 *   assessed     a structurally valid assessment exists (its verdict is the model's)
 *   unassessed   nothing was given for the target
 *   invalid      something was given but is malformed / unsourced / names a bad span
 *   conflicting  several valid assessments with different verdicts
 *   unavailable  the producing stage did not complete, so no assessment could exist
 */
export function computeAssessmentCoverage({ targets, assessments, validation, producer, unavailable }) {
  const list = Array.isArray(targets) ? targets : []
  const items = Array.isArray(validation?.items) ? validation.items : []
  const byKey = new Map()
  for (const it of items) {
    if (typeof it.targetKind !== 'string' || typeof it.targetId !== 'string') continue
    const k = keyOf(it.targetKind, it.targetId)
    if (!byKey.has(k)) byKey.set(k, [])
    byKey.get(k).push(it)
  }
  const counts = { targets: list.length, assessed: 0, unassessed: 0, invalid: 0, conflicting: 0, unavailable: 0, byVerdict: {} }
  const rows = list.map((t) => {
    const row = { kind: t.kind, id: t.id, ...(t.producedBy !== undefined ? { producedBy: t.producedBy } : {}) }
    let state
    if (unavailable) state = 'unavailable'
    else {
      const its = byKey.get(keyOf(t.kind, t.id)) ?? []
      const ok = its.find((it) => it.structure === 'valid')
      if (ok) {
        state = 'assessed'
        row.assessmentIndex = ok.index
        row.verdict = assessments?.[ok.index]?.verdict
        counts.byVerdict[row.verdict] = (counts.byVerdict[row.verdict] ?? 0) + 1
      } else if (its.some((it) => it.issues.some((x) => x.code === 'assessment-conflicting-target'))) state = 'conflicting'
      else if (its.length > 0) state = 'invalid'
      else state = 'unassessed'
    }
    counts[state] += 1
    return { ...row, state }
  })
  const known = new Set(list.map((t) => keyOf(t.kind, t.id)))
  const unknownTargets = items
    .filter((it) => it.issues.some((x) => x.code === 'assessment-unknown-target'))
    .map((it) => ({ index: it.index, targetKind: it.targetKind, targetId: it.targetId }))
    .filter((u) => !known.has(keyOf(u.targetKind, u.targetId)))
  let semanticCoverage
  if (list.length === 0) semanticCoverage = 'no-targets'
  else if (unavailable) semanticCoverage = 'unavailable'
  else if (counts.assessed === list.length) semanticCoverage = 'complete'
  else if (counts.assessed === 0) semanticCoverage = 'none'
  else semanticCoverage = 'partial'
  return {
    schema: ASSESSMENT_COVERAGE_SCHEMA,
    scope: 'target-identity-and-shape-only',
    semantic: SEMANTIC_NOTE,
    ...(producer !== undefined ? { producer: clone(producer) } : {}),
    semanticCoverage,
    counts,
    targets: rows,
    unknownTargets,
    ...(unavailable ? { unavailableReason: String(unavailable) } : {}),
  }
}

/** Coverage for a stage that produced no usable output: every target is 'unavailable', never supported. */
export function unavailableAssessmentCoverage(targets, reason, producer) {
  return computeAssessmentCoverage({ targets, assessments: [], validation: { items: [] }, producer, unavailable: reason || 'stage-not-final' })
}

/** The record's coverage, or an explicit 'unassessed' for legacy / global-only records that have none. */
export function describeAssessmentCoverage(record) {
  if (isObject(record) && isObject(record.assessmentCoverage) && record.assessmentCoverage.schema === ASSESSMENT_COVERAGE_SCHEMA) {
    return clone(record.assessmentCoverage)
  }
  return {
    schema: ASSESSMENT_COVERAGE_SCHEMA,
    scope: 'target-identity-and-shape-only',
    semantic: SEMANTIC_NOTE,
    semanticCoverage: 'unassessed',
    reason: 'no-assessment-recorded',
    counts: { targets: null },
    targets: [],
    unknownTargets: [],
  }
}

/**
 * Stage-level normalization shared by the challenge and the reconciliation.
 *   raw        the model's `assessments` as received (undefined when absent)
 *   targets    buildAssessmentTargets(...) of the FINAL claims/interpretations of this stage
 *   producer   { stage, procedure } of this stage
 *   inherited  (reconciliation) { producer, entries: valid assessments of the challenge }
 *   resolvedIds ids retired by a sourced resolution
 * Inherited assessments the stage did not carry over are retained (marked retainedFromInput, with an
 * issue), like claims; a verdict changed relative to the inherited one without any source span is
 * reported. Own and inherited verdicts both stay visible: nothing is voted or dropped silently.
 */
export function normalizeAssessmentOutput({ dossier, raw, targets, producer, issues, inherited, resolvedIds, carry }) {
  const targetKeys = new Set(targets.map((t) => keyOf(t.kind, t.id)))
  let own = []
  if (raw !== undefined) {
    if (Array.isArray(raw)) own = clone(raw)
    else issues.push({ code: 'assessments-malformed', message: 'assessments is not an array' })
  }
  const inheritedEntries = inherited && Array.isArray(inherited.entries) ? inherited.entries : []
  let combined = own
  const carriedByReference = []
  if (inheritedEntries.length > 0) {
    const pre = validateAssessments(dossier, own, { targets })
    const ownValid = new Set()
    pre.validation.items.forEach((it) => {
      if (it.structure === 'valid') ownValid.add(keyOf(it.targetKind, it.targetId))
    })
    const retained = []
    for (const e of inheritedEntries) {
      if (!isObject(e)) continue
      const k = keyOf(e.targetKind, e.targetId)
      if (!targetKeys.has(k) || ownValid.has(k) || (resolvedIds && resolvedIds.has(e.targetId))) continue
      // Compact reply: the reconciler named this assessment (or all inherited ones) as carried unchanged.
      // The host's own validated copy is kept, marked, and no drop is reported; it is not a new judgment.
      if (carry && (carry.all === true || (carry.keys instanceof Set && carry.keys.has(`${e.targetKind}\0${e.targetId}`)))) {
        retained.push({ ...clone(e), retainedFromInput: true, carriedByReference: true })
        carriedByReference.push({ targetKind: e.targetKind, targetId: e.targetId })
        continue
      }
      retained.push({ ...clone(e), retainedFromInput: true })
      issues.push({
        code: 'assessment-dropped',
        message: `input assessment of ${e.targetKind} "${e.targetId}" was not carried over and has no sourced resolution; retained`,
      })
    }
    combined = [...own, ...retained]
  }
  const checked = validateAssessments(dossier, combined, { targets })
  issues.push(...checked.issues)

  const inheritedByKey = new Map()
  for (const e of inheritedEntries) if (isObject(e)) inheritedByKey.set(keyOf(e.targetKind, e.targetId), e)
  const provenance = []
  checked.assessments.forEach((a, i) => {
    if (!isObject(a)) return
    const isInherited = i >= own.length
    const entry = {
      index: i,
      targetKind: a.targetKind ?? null,
      targetId: a.targetId ?? null,
      origin: isInherited ? 'inherited' : 'own',
      producer: clone(isInherited ? inherited?.producer : producer) ?? null,
    }
    const prior = isInherited ? undefined : inheritedByKey.get(keyOf(a.targetKind, a.targetId))
    if (prior && checked.validation.items[i].structure === 'valid' && prior.verdict !== a.verdict) {
      const sourced = hasSpans(a)
      entry.revises = { producer: clone(inherited?.producer) ?? null, verdict: prior.verdict, sourced }
      if (!sourced) {
        issues.push({
          code: 'assessment-revision-unsourced',
          message: `assessment of ${a.targetKind} "${a.targetId}" changes the earlier verdict without a source span; the earlier verdict stays in the input history`,
        })
      }
    }
    provenance.push(entry)
  })
  const coverage = computeAssessmentCoverage({ targets, assessments: checked.assessments, validation: checked.validation, producer })
  return {
    assessments: checked.assessments,
    assessmentValidation: checked.validation,
    assessmentCoverage: coverage,
    assessmentProvenance: provenance,
    carriedByReference,
  }
}
