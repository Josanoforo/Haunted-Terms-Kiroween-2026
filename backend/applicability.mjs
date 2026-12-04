// SM4a: inspectable applicability of an interpretation to the user's actual (stated) situation.
//
// Pure and synchronous. This module checks STRUCTURE and REFERENCES only: that a scenario is tied to
// verbatim source evidence (checked with the other interpretation spans), that it names a context
// basis (supplied / unknown / conflicting), and that every reference into the user's context points at
// something that was really supplied. It never decides which scenario is right, whether a fact
// matters, or what the user's situation is. The user's context is the user's own unverified
// statement, never a fact established by the sources; the two are kept in separate fields.
//
// Interpretation fields (both optional; absent means the model saw no material dependence):
//   applicability: [{
//     id           non-empty string, unique within the interpretation
//     summary      the scenario: which possible effect follows if the fact holds (hedged)
//     possibleEffect?  string
//     evidence     [span] REQUIRED, non-empty: the source text the scenario rests on (source assertions)
//     context: {
//       status     'supplied' | 'unknown' | 'conflicting'
//       refs?      [{ path?: JSON Pointer (RFC 6901) into the context, quote?: exact string found in the
//                     context value at that path (or anywhere, without a path), note?: string }]
//                  REQUIRED non-empty for 'supplied' and 'conflicting' (user statements)
//       missingFact  REQUIRED non-empty string for 'unknown'
//       note         REQUIRED non-empty string for 'conflicting' (what conflicts: statements among
//                    themselves or with the sources)
//     }
//     ...          unknown fields are kept verbatim
//   }]
//   questions: [{ id?, question, why, scenarioIds: [applicability ids of the SAME interpretation] }]
//              an optional, non-blocking question: which missing/conflicting fact changes which possible
//              effects and why. The host never answers it and never treats it as a gate.

export const APPLICABILITY_POLICY_ID = 'ht-applicability/1'
export const APPLICABILITY_RECORD_SCHEMA = 'ht-interpretation-applicability/1'
export const CONTEXT_STATUSES = Object.freeze(['supplied', 'unknown', 'conflicting'])

const MAX_LEAVES = 5000

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''

/** RFC 6901 pointer into plain JSON. Own properties only. Returns { found, value }. */
export function resolvePointer(root, pointer) {
  if (typeof pointer !== 'string') return { found: false }
  if (pointer === '') return { found: true, value: root }
  if (!pointer.startsWith('/')) return { found: false }
  let node = root
  for (const raw of pointer.slice(1).split('/')) {
    const token = raw.replace(/~1/g, '/').replace(/~0/g, '~')
    if (token === '__proto__') return { found: false }
    if (Array.isArray(node)) {
      if (!/^(0|[1-9]\d*)$/.test(token)) return { found: false }
      const i = Number(token)
      if (i >= node.length) return { found: false }
      node = node[i]
    } else if (isObject(node)) {
      if (!Object.hasOwn(node, token)) return { found: false }
      node = node[token]
    } else {
      return { found: false }
    }
  }
  return { found: true, value: node }
}

/** Every scalar value under `node` as a string (bounded). */
function leafStrings(node) {
  const out = []
  const stack = [node]
  while (stack.length > 0 && out.length < MAX_LEAVES) {
    const v = stack.pop()
    if (Array.isArray(v)) for (const x of v) stack.push(x)
    else if (isObject(v)) for (const k of Object.keys(v)) stack.push(v[k])
    else if (typeof v === 'string') out.push(v)
    else if (typeof v === 'number' || typeof v === 'boolean') out.push(String(v))
  }
  return out
}

/** null when the reference points at something really supplied; otherwise a short reason. */
function contextRefProblem(ref, context) {
  if (!isObject(ref)) return 'a context reference must be an object'
  const hasPath = ref.path !== undefined
  const hasQuote = ref.quote !== undefined
  if (!hasPath && !hasQuote) return 'a context reference needs a path and/or a quote'
  if (hasPath && typeof ref.path !== 'string') return 'path must be a string (JSON Pointer)'
  if (hasQuote && !nonEmpty(ref.quote)) return 'quote must be a non-empty string'
  if (ref.note !== undefined && typeof ref.note !== 'string') return 'note must be a string'
  if (context === undefined) return 'no context was supplied, so there is nothing to reference'
  let node = context
  if (hasPath) {
    const r = resolvePointer(context, ref.path)
    if (!r.found) return `path "${String(ref.path).slice(0, 80)}" does not exist in the supplied context`
    node = r.value
  }
  if (hasQuote && !leafStrings(node).some((s) => s.includes(ref.quote))) {
    return 'quote does not occur in the supplied context at that location'
  }
  return null
}

/** The model receives the user's context inside a message carrier `{ kind: 'context', value: <context> }`. */
export const CONTEXT_CARRIER_KEY = 'value'

/**
 * Deterministic revalidation of one observed alias: a context reference written against the carrier
 * (`/value/explanation`) instead of the supplied context (`/explanation`). Returns the canonical path
 * only when ALL of these hold; otherwise null and the reference is validated (and rejected) as written:
 *   - the path as written does not resolve in the real context (a real top-level `value` key wins),
 *   - the path starts with the carrier segment,
 *   - the remainder resolves in the real context,
 *   - the reference carries a quote, and that exact quote occurs at the resolved location.
 * Nothing is invented: the quote is the model's own and is checked against the supplied context here.
 */
export function canonicalContextPath(ref, context) {
  if (!isObject(ref) || typeof ref.path !== 'string' || context === undefined) return null
  if (!nonEmpty(ref.quote)) return null
  const lead = `/${CONTEXT_CARRIER_KEY}`
  if (ref.path !== lead && !ref.path.startsWith(`${lead}/`)) return null
  if (resolvePointer(context, ref.path).found) return null
  const stripped = ref.path.slice(lead.length)
  const r = resolvePointer(context, stripped)
  if (!r.found) return null
  if (!leafStrings(r.value).some((s) => s.includes(ref.quote))) return null
  return stripped
}

/**
 * Rewrites carrier-form context reference paths in a COPY of `interpretations` (the input is not
 * touched). Idempotent: canonical paths pass through. Returns { interpretations, normalizations } with
 * one record per rewritten reference, so the original wording stays inspectable.
 */
export function normalizeContextRefPaths(interpretations, context) {
  const normalizations = []
  if (!Array.isArray(interpretations)) return { interpretations, normalizations }
  const out = structuredClone(interpretations)
  if (context === undefined) return { interpretations: out, normalizations }
  out.forEach((interp, i) => {
    if (!isObject(interp) || !Array.isArray(interp.applicability)) return
    interp.applicability.forEach((s, j) => {
      const refs = isObject(s) && isObject(s.context) && Array.isArray(s.context.refs) ? s.context.refs : []
      refs.forEach((ref, k) => {
        const to = canonicalContextPath(ref, context)
        if (to === null) return
        normalizations.push({
          interpretationId: nonEmpty(interp.id) ? interp.id : `#${i}`,
          scenarioId: isObject(s) && nonEmpty(s.id) ? s.id : `#${j}`,
          refIndex: k,
          from: ref.path,
          to,
          reason: 'context-carrier-path',
        })
        ref.path = to
      })
    })
  })
  return { interpretations: out, normalizations }
}

/**
 * Structure and reference problems of one interpretation's `applicability` and `questions`.
 * Returns [{ code, message }]. Evidence spans themselves are resolved by the caller together with
 * every other span of the interpretation.
 */
export function validateApplicability(interp, { context } = {}) {
  const issues = []
  if (!isObject(interp)) return issues
  const bad = (code, message) => issues.push({ code, message })
  const ids = new Set()

  if (Array.isArray(interp.applicability)) {
    interp.applicability.forEach((s, i) => {
      const w = `applicability[${i}]`
      if (!isObject(s)) return void bad('interpretation-applicability-invalid', `${w} is not an object`)
      if (!nonEmpty(s.id)) bad('interpretation-applicability-invalid', `${w}.id must be a non-empty string`)
      else if (ids.has(s.id)) bad('interpretation-applicability-invalid', `${w}: duplicate scenario id "${s.id}"`)
      else ids.add(s.id)
      if (!nonEmpty(s.summary)) bad('interpretation-applicability-invalid', `${w}.summary must be a non-empty string`)
      if (s.possibleEffect !== undefined && typeof s.possibleEffect !== 'string') {
        bad('interpretation-applicability-invalid', `${w}.possibleEffect must be a string`)
      }
      if (!Array.isArray(s.evidence) || s.evidence.length === 0) {
        bad('interpretation-applicability-unsourced', `${w}.evidence must be a non-empty array of source spans`)
      }
      const c = s.context
      if (!isObject(c) || typeof c.status !== 'string' || !CONTEXT_STATUSES.includes(c.status)) {
        return void bad('interpretation-applicability-invalid', `${w}.context.status must be one of ${CONTEXT_STATUSES.join(', ')}`)
      }
      if (c.refs !== undefined && !Array.isArray(c.refs)) {
        bad('interpretation-applicability-invalid', `${w}.context.refs must be an array`)
      }
      const refs = Array.isArray(c.refs) ? c.refs : []
      if ((c.status === 'supplied' || c.status === 'conflicting') && refs.length === 0) {
        bad('interpretation-applicability-invalid', `${w}: status '${c.status}' needs at least one context reference`)
      }
      if (c.status === 'unknown' && !nonEmpty(c.missingFact)) {
        bad('interpretation-applicability-invalid', `${w}: status 'unknown' needs a non-empty missingFact`)
      }
      if (c.status === 'conflicting' && !nonEmpty(c.note)) {
        bad('interpretation-applicability-invalid', `${w}: status 'conflicting' needs a note saying what conflicts`)
      }
      refs.forEach((ref, k) => {
        const why = contextRefProblem(ref, context)
        if (why !== null) bad('interpretation-context-ref-invalid', `${w}.context.refs[${k}]: ${why}`)
      })
    })
  }

  if (interp.questions !== undefined) {
    if (!Array.isArray(interp.questions)) {
      bad('interpretation-applicability-invalid', 'questions must be an array')
    } else {
      const qids = new Set()
      interp.questions.forEach((q, i) => {
        const w = `questions[${i}]`
        if (!isObject(q)) return void bad('interpretation-applicability-invalid', `${w} is not an object`)
        if (q.id !== undefined) {
          if (!nonEmpty(q.id)) bad('interpretation-applicability-invalid', `${w}.id must be a non-empty string`)
          else if (qids.has(q.id)) bad('interpretation-applicability-invalid', `${w}: duplicate question id "${q.id}"`)
          else qids.add(q.id)
        }
        if (!nonEmpty(q.question)) bad('interpretation-applicability-invalid', `${w}.question must be a non-empty string`)
        if (!nonEmpty(q.why)) bad('interpretation-applicability-invalid', `${w}.why must be a non-empty string`)
        if (!Array.isArray(q.scenarioIds) || q.scenarioIds.length === 0 || !q.scenarioIds.every(nonEmpty)) {
          bad('interpretation-applicability-invalid', `${w}.scenarioIds must be a non-empty array of scenario ids`)
        } else {
          for (const id of q.scenarioIds) {
            if (!ids.has(id)) bad('interpretation-applicability-invalid', `${w}.scenarioIds names "${id}", which is not a scenario of this interpretation`)
          }
        }
      })
    }
  }
  return issues
}

/**
 * Inspectable link between the context facts (supplied / unknown / conflicting) and the retained
 * scenarios and questions. Pass structurally valid interpretations. Never evaluates correctness.
 */
export function buildApplicabilityRecord(interpretations, { context } = {}) {
  const items = []
  const counts = { interpretations: 0, scenarios: 0, supplied: 0, unknown: 0, conflicting: 0, questions: 0 }
  for (const interp of Array.isArray(interpretations) ? interpretations : []) {
    if (!isObject(interp) || !nonEmpty(interp.id)) continue
    const scenarios = Array.isArray(interp.applicability) ? interp.applicability.filter(isObject) : []
    const questions = Array.isArray(interp.questions) ? interp.questions.filter(isObject) : []
    if (scenarios.length === 0 && questions.length === 0) continue
    counts.interpretations += 1
    counts.scenarios += scenarios.length
    counts.questions += questions.length
    items.push({
      interpretationId: interp.id,
      scenarios: scenarios.map((s) => {
        const c = isObject(s.context) ? s.context : {}
        if (c.status in counts) counts[c.status] += 1
        const qIdx = []
        questions.forEach((q, i) => {
          if (Array.isArray(q.scenarioIds) && q.scenarioIds.includes(s.id)) qIdx.push(i)
        })
        return {
          id: s.id,
          contextStatus: c.status ?? null,
          contextRefCount: Array.isArray(c.refs) ? c.refs.length : 0,
          ...(typeof c.missingFact === 'string' ? { missingFact: c.missingFact } : {}),
          sourceEvidenceCount: Array.isArray(s.evidence) ? s.evidence.length : 0,
          questionIndexes: qIdx,
        }
      }),
      questions: questions.map((q, i) => ({
        index: i,
        ...(typeof q.id === 'string' ? { id: q.id } : {}),
        question: q.question,
        scenarioIds: Array.isArray(q.scenarioIds) ? [...q.scenarioIds] : [],
      })),
    })
  }
  return {
    schema: APPLICABILITY_RECORD_SCHEMA,
    policy: APPLICABILITY_POLICY_ID,
    contextSupplied: context !== undefined,
    contextNature: 'user-stated; not verified and not a source assertion',
    semantic: 'model-attributed; not evaluated by the host',
    counts,
    items,
  }
}
