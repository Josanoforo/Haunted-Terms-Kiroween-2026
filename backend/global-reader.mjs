// S4 global original-source reader.
//
// Reads an explicit, versioned procedure file, runs the bounded source-tool
// stage (review-stage.mjs) over the COMPLETE original sources, and validates the
// final output structurally. Structural validity and verified spans are not
// semantic proof; a coverage declaration is a model claim, not evidence of
// reading. No finding is ever fabricated, and an invalid claim is reported,
// never silently dropped to look complete.
//
// Result status:
//   'complete'   valid final output, exact coverage identities, every claim's
//                evidence verified, claim graph built
//   'partial'    a final output was received but is truncated or has problems;
//                usable pieces are kept with explicit issues
//   'incomplete' loop ended without a final output (e.g. tool rounds exhausted)
//   'failed'     procedure/provider/source/protocol failure

import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { buildClaimGraph } from './claim-graph.mjs'
import { runReviewStage } from './review-stage.mjs'
import { normalizeInterpretationOutput } from './interpretation-stage.mjs'
import { attachVisualEvidence } from './visual-evidence.mjs'
import { normalizeEvidenceRefs } from './evidence-refs.mjs'

export const GLOBAL_STAGE = 'global-review'
export const DEFAULT_PROCEDURE_PATH = fileURLToPath(new URL('./procedures/global-reader.v1.json', import.meta.url))

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const clone = (v) => (v === undefined ? undefined : structuredClone(v))

/** Validate the exact bytes of one procedure file, in memory. Never throws; touches no file. */
export function parseProcedureBytes(raw) {
  let parsed
  try {
    parsed = JSON.parse(Buffer.from(raw).toString('utf8'))
  } catch {
    return { ok: false, code: 'procedure-malformed', message: 'procedure is not valid JSON' }
  }
  if (
    !isObject(parsed) ||
    typeof parsed.id !== 'string' || parsed.id.trim() === '' ||
    typeof parsed.version !== 'string' || parsed.version.trim() === '' ||
    typeof parsed.instructions !== 'string' || parsed.instructions.trim() === ''
  ) {
    return { ok: false, code: 'procedure-malformed', message: 'procedure needs non-empty string id, version and instructions' }
  }
  return {
    ok: true,
    procedure: { id: parsed.id, version: parsed.version, instructions: parsed.instructions },
    meta: {
      id: parsed.id,
      version: parsed.version,
      contentHash: createHash('sha256').update(raw).digest('hex'),
    },
  }
}

/** Read and validate a procedure file. Never throws. */
export async function loadProcedure(procedurePath) {
  if (typeof procedurePath !== 'string' || procedurePath === '') {
    return { ok: false, code: 'procedure-missing', message: 'no procedurePath supplied' }
  }
  let raw
  try {
    raw = await readFile(procedurePath)
  } catch (e) {
    return { ok: false, code: 'procedure-unavailable', message: `cannot read procedure: ${e?.code ?? e?.message}` }
  }
  return parseProcedureBytes(raw)
}

function validateDocumentMap(dossier, documentMap, issues) {
  if (!Array.isArray(documentMap)) {
    issues.push({ code: 'document-map-malformed', message: 'documentMap is not an array' })
    return []
  }
  const byId = new Map(dossier.documents.map((d) => [d.id, d]))
  const seen = new Set()
  const valid = []
  documentMap.forEach((entry, i) => {
    if (!isObject(entry) || typeof entry.documentId !== 'string') {
      issues.push({ code: 'document-map-malformed', message: `documentMap[${i}] has no documentId` })
      return
    }
    const doc = byId.get(entry.documentId)
    if (!doc) {
      issues.push({ code: 'document-map-unknown-source', message: `documentMap[${i}] names unsupplied document "${entry.documentId}"` })
      return
    }
    if (seen.has(doc.id)) {
      issues.push({ code: 'document-map-duplicate', message: `document "${doc.id}" appears more than once` })
      return
    }
    if (entry.version !== doc.version || entry.hash !== doc.hash) {
      issues.push({ code: 'source-mismatch', message: `documentMap identity for "${doc.id}" does not match the supplied version/hash` })
      return
    }
    if (entry.coverage !== 'examined' && entry.coverage !== 'unknown') {
      issues.push({ code: 'document-map-malformed', message: `coverage for "${doc.id}" must be 'examined' or 'unknown'` })
      return
    }
    if (entry.coverage === 'unknown') {
      // Retained in the map, but a technically complete reader needs every supplied
      // source declared examined (a declaration, not semantic proof).
      issues.push({ code: 'coverage-unknown', message: `coverage for "${doc.id}" is 'unknown'; the source is not declared examined` })
    }
    seen.add(doc.id)
    valid.push(clone(entry))
  })
  for (const d of dossier.documents) {
    if (!seen.has(d.id)) {
      issues.push({ code: 'document-map-missing-source', message: `supplied document "${d.id}" is not covered by documentMap` })
    }
  }
  return valid
}

function validateClaims(dossier, claims, context, issues) {
  if (!Array.isArray(claims)) {
    issues.push({ code: 'claims-malformed', message: 'claims is not an array' })
    return { claims: [], verifiedClaimIds: [], unverifiedClaimIds: [], claimGraph: null }
  }
  const kept = clone(claims)
  const verified = []
  const unverified = []
  kept.forEach((claim, i) => {
    const label = isObject(claim) && typeof claim.id === 'string' ? claim.id : `#${i}`
    try {
      // Per-claim evidence check; cross-claim dependencies are checked on the whole graph.
      const { dependsOnClaimIds: _omit, ...single } = isObject(claim) ? claim : {}
      buildClaimGraph(dossier, [single])
      verified.push(label)
    } catch (e) {
      unverified.push(label)
      issues.push({ code: 'claim-invalid', message: `claim ${label}: ${String(e?.message ?? e)}` })
    }
  })
  let claimGraph = null
  if (unverified.length === 0) {
    try {
      claimGraph = buildClaimGraph(dossier, kept, context === undefined ? undefined : { context })
    } catch (e) {
      issues.push({ code: 'claim-graph-invalid', message: String(e?.message ?? e) })
    }
  }
  return { claims: kept, verifiedClaimIds: verified, unverifiedClaimIds: unverified, claimGraph }
}

/**
 * @param {{dossier:object, context?:unknown, procedurePath:string, provider:Function,
 *          maxToolRounds?:number, signal?:AbortSignal}} args
 */
export async function runGlobalReview({ dossier, context, procedurePath, provider, maxToolRounds, signal }) {
  const result = {
    status: 'failed',
    stage: GLOBAL_STAGE,
    procedure: null,
    documentMap: [],
    claims: [],
    tasks: [],
    missingSources: [],
    verifiedClaimIds: [],
    unverifiedClaimIds: [],
    claimGraph: null,
    extra: {},
    truncated: false,
    toolRounds: 0,
    providerCalls: 0,
    toolTranscript: [],
    issues: [],
    error: undefined,
  }

  const loaded = await loadProcedure(procedurePath)
  if (!loaded.ok) {
    result.issues.push({ code: loaded.code, message: loaded.message })
    return result // provider is never called
  }
  result.procedure = loaded.meta

  const args = { stage: GLOBAL_STAGE, procedure: loaded.procedure, dossier, context, provider, signal }
  if (maxToolRounds !== undefined) args.maxToolRounds = maxToolRounds
  const stage = await runReviewStage(args)

  result.truncated = stage.truncated
  result.toolRounds = stage.toolRounds
  result.providerCalls = stage.providerCalls
  result.toolTranscript = stage.transcript
  result.issues.push(...stage.issues)
  result.error = stage.error
  // Only when the stage reported attempts; absent metadata stays absent, never zero.
  if (stage.providerAttempts) result.providerAttempts = stage.providerAttempts

  if (stage.status !== 'final') {
    result.status = stage.status
    return result
  }

  const normalized = normalizeEvidenceRefs(dossier, stage.final)
  const out = normalized.output
  const issues = result.issues
  if (normalized.record !== null) result.evidenceReferences = normalized.record
  issues.push(...normalized.issues)
  if (stage.truncated) {
    issues.push({ code: 'truncated', message: 'provider output was truncated; later parts may not have been read' })
  }

  result.documentMap = validateDocumentMap(dossier, out.documentMap, issues)

  const claimPart = validateClaims(dossier, out.claims, context, issues)
  result.claims = claimPart.claims
  result.verifiedClaimIds = claimPart.verifiedClaimIds
  result.unverifiedClaimIds = claimPart.unverifiedClaimIds
  result.claimGraph = claimPart.claimGraph

  if (Array.isArray(out.tasks)) result.tasks = clone(out.tasks)
  else issues.push({ code: 'tasks-malformed', message: 'tasks is not an array' })

  // Missing references are domain uncertainty, retained as-is; not an error.
  if (Array.isArray(out.missingSources)) result.missingSources = clone(out.missingSources)
  else issues.push({ code: 'missing-sources-malformed', message: 'missingSources is not an array' })

  // SM1: effective interpretations are optional; absent stays absent (legacy output unchanged).
  // Structure-only validation is kept apart from the model's own assessment; an invalid
  // interpretation is reported (stage becomes partial) without discarding claims or other output.
  if (out.interpretations !== undefined) {
    const part = normalizeInterpretationOutput({
      dossier, context, raw: out.interpretations, claims: result.claims, issues,
    })
    result.interpretations = part.interpretations
    result.interpretationValidation = part.interpretationValidation
    result.interpretationTracking = part.interpretationTracking
    result.interpretationApplicability = part.interpretationApplicability
  }

  for (const [k, v] of Object.entries(out)) {
    if (!['documentMap', 'claims', 'tasks', 'missingSources', 'interpretations'].includes(k)) result.extra[k] = clone(v)
  }

  // SM5b: page evidence retained by this stage (identities and statuses only); absent when the dossier has
  // no original bytes and nothing cites a page, so text-only records keep their shape.
  attachVisualEvidence(
    dossier,
    result,
    { claims: result.claims, interpretations: result.interpretations, tasks: result.tasks, missingSources: result.missingSources, extra: result.extra },
    issues,
  )

  result.status = issues.length === 0 ? 'complete' : 'partial'
  return result
}
