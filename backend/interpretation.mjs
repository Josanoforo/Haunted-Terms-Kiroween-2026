// SM1 effective contractual interpretations: contract + host-side STRUCTURAL validation.
//
// An interpretation is a model-authored, source-grounded statement of how an operative
// provision and the qualifiers the model judged material (definitions, actor/scope, conditions,
// exceptions, explicit precedence or amendments, effective dates, incorporated material) jointly
// yield a POSSIBLE contractual effect for the accepting party. It refines already preserved
// conditional claims; it is not a second job system and not a verdict.
//
// Shape (every field except `id`, `summary` and `provision.evidence` is optional; unknown fields,
// including effects the model could not fit anywhere, are kept verbatim; there is no closed list
// of clause kinds):
//   id                 non-empty string, unique within the response
//   summary            concise user-facing explanation (no hidden reasoning)
//   possibleEffect     string, the effect on the accepting party, hedged
//   claimIds           [claim ids of THIS response that this interpretation refines]
//   provision          { evidence:[span] (required, non-empty), actor?, action?, note? }
//   qualifiers         [{ id?, kind:string (open vocabulary), summary?, relatesTo?:[qualifier id | 'provision'],
//                         evidence?:[span], status?:string, materiality?:any, ... }]
//                      A qualifier with no evidence is accepted only when its `status` is one of
//                      'unsupplied' | 'missing' | 'unresolved' (e.g. a policy that was referenced
//                      but not supplied). Materiality is the model's judgment, never checked here.
//   distinctions       [{ category:string, description:string, evidence?:[span] }]  keeps apart actor,
//                      action/right/obligation, owed sums, future charges, accrued charges, refunds...
//   alternativeReadings[{ summary:string, evidence?:[span], basis? }]
//   unresolved         [{ description:string, kind?, evidence?:[span] }]  missing premises/documents/ambiguity
//   counterEvidence    [span]
//   assessment         model-attributed assessment (status/confidence/note); kept verbatim
//
// The host verifies only shape, identities, referenced claim ids, qualifier relations and that every
// evidence entry resolves against the ORIGINAL sources. An evidence entry is a verbatim source span OR (SM5b)
// a page-evidence reference to the original PDF bytes (visual-evidence.mjs): a page reference is never a text
// quote and the host does not check what the page shows. It never decides which text prevails, whether a
// qualifier is material, or whether the interpretation is true: `validation.semantic` says so.

//
// SM4a (optional, see applicability.mjs): `applicability` scenarios, each tied to source evidence and
// to a context basis (supplied / unknown / conflicting, with references into the user's context), and
// optional non-blocking `questions`. Same rule: shape, spans and references only, never truth.

import { resolveEvidence } from './visual-evidence.mjs'
import { validateApplicability, normalizeContextRefPaths } from './applicability.mjs'

export const INTERPRETATION_SCHEMA = 'ht-interpretation/1'
export const INTERPRETATION_VALIDATION_SCHEMA = 'ht-interpretation-validation/1'

const UNSOURCED_OK = new Set(['unsupplied', 'missing', 'unresolved'])
const PART_LISTS = ['qualifiers', 'distinctions', 'alternativeReadings', 'unresolved', 'applicability']

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
const clone = (v) => (v === undefined ? undefined : structuredClone(v))

/** Every evidence span the interpretation carries, with its location. Pure; ignores malformed parts. */
export function collectEvidenceSpans(interp) {
  const out = []
  if (!isObject(interp)) return out
  const add = (path, list) => {
    if (Array.isArray(list)) list.forEach((span, i) => out.push({ path: `${path}[${i}]`, span }))
  }
  if (isObject(interp.provision)) add('provision.evidence', interp.provision.evidence)
  add('counterEvidence', interp.counterEvidence)
  for (const key of PART_LISTS) {
    if (!Array.isArray(interp[key])) continue
    interp[key].forEach((entry, i) => {
      if (isObject(entry)) add(`${key}[${i}].evidence`, entry.evidence)
    })
  }
  return out
}

function checkOne(dossier, interp, knownClaimIds, context) {
  const issues = []
  const unresolved = []
  const sourceIds = new Set()
  const bad = (code, message) => issues.push({ code, message })

  if (!isObject(interp)) {
    bad('interpretation-invalid', 'not an object')
    return { issues, unresolved, sourceIds }
  }
  if (!nonEmpty(interp.summary)) bad('interpretation-invalid', 'summary must be a non-empty string')
  if (interp.possibleEffect !== undefined && typeof interp.possibleEffect !== 'string') {
    bad('interpretation-invalid', 'possibleEffect must be a string')
  }
  if (interp.assessment !== undefined && !isObject(interp.assessment)) {
    bad('interpretation-invalid', 'assessment, when given, must be an object')
  }

  if (!isObject(interp.provision)) {
    bad('interpretation-invalid', 'provision must be an object with source evidence')
  } else if (!Array.isArray(interp.provision.evidence) || interp.provision.evidence.length === 0) {
    bad('interpretation-invalid', 'provision.evidence must be a non-empty array of spans')
  }

  if (interp.claimIds !== undefined) {
    if (!Array.isArray(interp.claimIds) || !interp.claimIds.every(nonEmpty)) {
      bad('interpretation-invalid', 'claimIds must be an array of non-empty strings')
    } else if (knownClaimIds) {
      for (const c of interp.claimIds) {
        if (!knownClaimIds.has(c)) {
          unresolved.push({ kind: 'claim', ref: c })
          bad('interpretation-unknown-claim', `claimIds names "${c}", which is not a claim of this response`)
        }
      }
    }
  }

  for (const key of PART_LISTS) {
    if (interp[key] !== undefined && !Array.isArray(interp[key])) bad('interpretation-invalid', `${key} must be an array`)
  }
  if (interp.counterEvidence !== undefined && !Array.isArray(interp.counterEvidence)) {
    bad('interpretation-invalid', 'counterEvidence must be an array of spans')
  }

  const qualifierIds = new Set()
  if (Array.isArray(interp.qualifiers)) {
    interp.qualifiers.forEach((q, i) => {
      if (isObject(q) && q.id !== undefined) {
        if (!nonEmpty(q.id)) bad('interpretation-invalid', `qualifiers[${i}].id must be a non-empty string`)
        else if (qualifierIds.has(q.id)) bad('interpretation-invalid', `qualifiers[${i}]: duplicate qualifier id "${q.id}"`)
        else qualifierIds.add(q.id)
      }
    })
    interp.qualifiers.forEach((q, i) => {
      const w = `qualifiers[${i}]`
      if (!isObject(q)) return void bad('interpretation-invalid', `${w} is not an object`)
      if (!nonEmpty(q.kind)) bad('interpretation-invalid', `${w}.kind must be a non-empty string`)
      if (q.evidence !== undefined && !Array.isArray(q.evidence)) bad('interpretation-invalid', `${w}.evidence must be an array of spans`)
      const hasEvidence = Array.isArray(q.evidence) && q.evidence.length > 0
      if (!hasEvidence && !(typeof q.status === 'string' && UNSOURCED_OK.has(q.status))) {
        bad(
          'interpretation-qualifier-unsourced',
          `${w} has no source evidence and its status is not 'unsupplied', 'missing' or 'unresolved'`,
        )
      }
      if (q.relatesTo !== undefined) {
        if (!Array.isArray(q.relatesTo) || !q.relatesTo.every(nonEmpty)) {
          bad('interpretation-invalid', `${w}.relatesTo must be an array of non-empty strings`)
        } else {
          for (const r of q.relatesTo) {
            if (r !== 'provision' && !qualifierIds.has(r)) {
              unresolved.push({ kind: 'qualifier', ref: r })
              bad('interpretation-unknown-relation', `${w}.relatesTo names "${r}", which is neither 'provision' nor a qualifier id`)
            }
          }
        }
      }
    })
  }
  if (Array.isArray(interp.distinctions)) {
    interp.distinctions.forEach((d, i) => {
      if (!isObject(d) || !nonEmpty(d.category) || !nonEmpty(d.description)) {
        bad('interpretation-invalid', `distinctions[${i}] needs a non-empty category and description`)
      } else if (d.evidence !== undefined && !Array.isArray(d.evidence)) {
        bad('interpretation-invalid', `distinctions[${i}].evidence must be an array of spans`)
      }
    })
  }
  if (Array.isArray(interp.alternativeReadings)) {
    interp.alternativeReadings.forEach((a, i) => {
      if (!isObject(a) || !nonEmpty(a.summary)) bad('interpretation-invalid', `alternativeReadings[${i}] needs a non-empty summary`)
      else if (a.evidence !== undefined && !Array.isArray(a.evidence)) {
        bad('interpretation-invalid', `alternativeReadings[${i}].evidence must be an array of spans`)
      }
    })
  }
  if (Array.isArray(interp.unresolved)) {
    interp.unresolved.forEach((u, i) => {
      if (!isObject(u) || !nonEmpty(u.description)) bad('interpretation-invalid', `unresolved[${i}] needs a non-empty description`)
      else if (u.evidence !== undefined && !Array.isArray(u.evidence)) {
        bad('interpretation-invalid', `unresolved[${i}].evidence must be an array of spans`)
      }
    })
  }

  for (const is of validateApplicability(interp, { context })) bad(is.code, is.message)

  for (const { path, span } of collectEvidenceSpans(interp)) {
    let r
    try {
      r = resolveEvidence(dossier, span)
    } catch (e) {
      r = { status: 'unavailable', reason: String(e?.message ?? e) }
    }
    if (r?.status !== 'resolved') bad('interpretation-span-invalid', `${path}: ${r?.reason ?? 'unavailable'}`)
    else sourceIds.add(r.documentId)
  }
  return { issues, unresolved, sourceIds }
}

/**
 * Structural validation only. Returns { interpretations (verbatim copies, never altered),
 * validation, issues }. `knownClaimIds` is the set of claim ids of the same response.
 */
export function validateInterpretations(dossier, interpretations, options = {}) {
  const issues = []
  const knownClaimIds = options.knownClaimIds instanceof Set ? options.knownClaimIds : undefined
  const validation = {
    schema: INTERPRETATION_VALIDATION_SCHEMA,
    scope: 'structure-only',
    semantic: 'model-attributed; not evaluated by the host',
    items: [],
    validIds: [],
    invalidIds: [],
    contextRefNormalizations: [],
  }
  if (!Array.isArray(interpretations)) {
    issues.push({ code: 'interpretations-malformed', message: 'interpretations is not an array' })
    return { interpretations: [], validation, issues }
  }
  // Observed alias: a context path written against the message carrier (/value/...) is rewritten to the
  // real context path only when the exact quote occurs there. Every rewrite is recorded; the checks below
  // then run on the canonical form exactly as for any other reference.
  const norm = normalizeContextRefPaths(interpretations, options.context)
  const kept = norm.interpretations
  validation.contextRefNormalizations = norm.normalizations
  const seen = new Set()
  kept.forEach((interp, i) => {
    const hasId = isObject(interp) && nonEmpty(interp.id)
    const label = hasId ? interp.id : `#${i}`
    const r = checkOne(dossier, interp, knownClaimIds, options.context)
    if (!hasId) r.issues.unshift({ code: 'interpretation-invalid', message: 'missing id' })
    else if (seen.has(interp.id)) r.issues.unshift({ code: 'interpretation-duplicate-id', message: 'duplicate id' })
    else seen.add(interp.id)
    for (const is of r.issues) issues.push({ code: is.code, message: `interpretation ${label}: ${is.message}` })
    const ok = r.issues.length === 0
    const itemNorms = norm.normalizations.filter((n) => n.interpretationId === label)
    validation.items.push({
      index: i,
      id: label,
      structure: ok ? 'valid' : 'invalid',
      issues: r.issues,
      unresolvedReferences: r.unresolved,
      sourceDocumentIds: [...r.sourceIds],
      ...(itemNorms.length > 0 ? { contextRefNormalizations: itemNorms } : {}),
    })
    ;(ok ? validation.validIds : validation.invalidIds).push(label)
  })
  return { interpretations: kept, validation, issues }
}
