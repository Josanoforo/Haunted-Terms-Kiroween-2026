// SM1: stage-level normalization of the model's `interpretations` output, shared by the global
// reader and the directed stages. Pure and synchronous.
//
// Returns the interpretations exactly as received (never rewritten), the host's structure-only
// validation kept in a SEPARATE record, and a source/claim tracking record for the structurally
// valid ones. Invalid interpretations stay visible and add issues (so the stage is 'partial');
// nothing else in the stage result is discarded because of them.
//
// SM4a: applicability scenarios/questions are checked against the SEPARATELY supplied context, and an
// inspectable record links each retained scenario to its context basis (supplied / unknown /
// conflicting) and to the questions that would distinguish it. Never evaluates correctness.

import { validateInterpretations } from './interpretation.mjs'
import { trackInterpretations } from './claim-graph.mjs'
import { buildApplicabilityRecord } from './applicability.mjs'

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * @param {{dossier:object, context?:unknown, raw:unknown, claims:unknown[], issues:object[]}} a
 * `claims` are this response's claims (as received); interpretations may only refine those.
 */
export function normalizeInterpretationOutput({ dossier, context, raw, claims, issues }) {
  const known = new Set()
  for (const c of Array.isArray(claims) ? claims : []) {
    if (isObject(c) && typeof c.id === 'string' && c.id !== '') known.add(c.id)
  }
  const checked = validateInterpretations(dossier, raw, { knownClaimIds: known, context })
  issues.push(...checked.issues)
  const valid = new Set(checked.validation.validIds)
  const validItems = checked.interpretations.filter((interp, i) => {
    const item = checked.validation.items[i]
    return item && item.structure === 'valid' && valid.has(item.id)
  })
  let tracking = null
  try {
    tracking = trackInterpretations(dossier, validItems, context === undefined ? undefined : { context })
  } catch (e) {
    issues.push({ code: 'interpretation-tracking-invalid', message: String(e?.message ?? e) })
  }
  let applicability = null
  try {
    applicability = buildApplicabilityRecord(validItems, { context })
  } catch (e) {
    issues.push({ code: 'interpretation-applicability-record-invalid', message: String(e?.message ?? e) })
  }
  return {
    interpretations: checked.interpretations,
    interpretationValidation: checked.validation,
    interpretationTracking: tracking,
    interpretationApplicability: applicability,
  }
}
