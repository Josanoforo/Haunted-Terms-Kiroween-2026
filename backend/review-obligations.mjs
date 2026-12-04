// K16.2 attributable semantic-obligation continuity.
//
// Conditions, exceptions, missing premises, disputes, applicability scenarios, sourced alternative
// readings, unresolved items, user questions and pending investigations are carried through the backend
// stages as OBLIGATIONS: each one has a stable reference (`ref`), its verbatim original form, and the
// origins (stage task, owner, field) it came from. A later stage may restate an obligation in other words;
// it then says so in an explicit, model-attributed `continuity` link (from -> to, with source evidence for
// a resolution or a supersession).
//
// What the host does and does not decide (same rule as the rest of the engine):
//   - The HOST verifies identities and structure: the `from` names a supplied obligation, every `to` names
//     something that really exists in the stage output, every cited span resolves in the original sources,
//     and a resolution/supersession cites at least one span. It also keeps every original, always.
//   - The HOST never decides that two texts mean the same thing, never infers equivalence from prose
//     (no similarity, keywords or normalization beyond exact identity), and never certifies a link or a
//     resolution as semantically right or as a legal resolution. A valid link is a model attribution.
//   - An obligation with no valid attribution is conservatively RETAINED and reported as UNLINKED. That is
//     uncertain linkage, not demonstrated loss of meaning; the host cannot demonstrate semantic loss.
//   - Legacy stage output without `continuity` stays readable: every item then falls back to exact-form
//     presence, otherwise it is retained as unlinked.
//
// Pure functions: no storage, provider, clock or environment access.

import { createHash } from 'node:crypto'

export const OBLIGATION_POLICY_ID = 'ht-obligation-continuity/1'
export const OBLIGATION_SCHEMA = 'ht-obligation-continuity/1'

export const OBLIGATION_KINDS = Object.freeze([
  'missing-premise',
  'condition',
  'exception',
  'dispute',
  'applicability',
  'alternative-reading',
  'unresolved',
  'question',
  'investigation',
  // K16.4a: a conclusion of an EARLIER review of an earlier version of the sources, considered provisionally
  // by the current omission / challenge / reconciliation stages (see revision-candidates.mjs).
  'revision-candidate',
])
/** Relations a stage may attribute between an earlier obligation and its current form. */
export const LINK_RELATIONS = Object.freeze(['carried', 'refined', 'merged', 'superseded', 'resolved', 'unresolved'])
/** Final per-obligation states in `obligationContinuity.items[].state`. */
export const CONTINUITY_STATES = Object.freeze([
  'carried-verbatim', // the same form is present in the current output
  'linked', // model-attributed link to a current item; host verified that the reference exists
  'superseded', // model-attributed justified alternative; link and source spans verified
  'resolved', // model-attributed sourced resolution; spans verified (not host-certified legal resolution)
  'unlinked-retained', // no valid attribution; retained conservatively (uncertain linkage)
  'link-invalid-retained', // a link was supplied but failed the host's structural checks; retained
  'declared-unresolved', // the stage itself says it remains open; retained
  'retained-with-owner', // retained together with its wholesale-retained owner (claim/interpretation)
  'host-carried', // pending investigation record carried by the host, never silently closed
  'pending-candidate', // historical revision candidate with no valid revalidation: stays pending, not a warning
])

const MAX_TEXT = 1000
const MAX_LINKS = 400
const NEEDS_TARGET = new Set(['carried', 'refined', 'merged', 'superseded'])
const NEEDS_EVIDENCE = new Set(['superseded', 'resolved'])
const PART_LISTS = ['qualifiers', 'applicability', 'questions', 'alternativeReadings', 'unresolved', 'distinctions']
const HOST_RETAINED_KINDS = new Set(['missing-premise', 'dispute', 'applicability', 'alternative-reading'])

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== ''
const clone = (v) => (v === undefined ? undefined : structuredClone(v))
const sha = (s) => createHash('sha256').update(s, 'utf8').digest('hex')
const clip = (s, n = MAX_TEXT) => String(s).trim().slice(0, n)
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v])
const hasContent = (v) => (typeof v === 'string' ? v.trim() !== '' : v !== null && v !== undefined)

function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (isObject(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

// ------------------------------------------------------------ identities

/** Exact identity of a missing premise (the exact string, or the canonical form of a structured one). */
export const premiseKey = (p) => (typeof p === 'string' ? p : canonical(p))

export function refOf(kind, identity) {
  return `ob:${kind}:${sha(canonical({ kind, identity })).slice(0, 20)}`
}
export const premiseIdentity = (p) => premiseKey(p)
export const disputeIdentity = (d) => ({ id: d.id })
export const applicabilityIdentity = (ownerId, s) => ({ owner: ownerId, part: s.id })
export const alternativeIdentity = (ownerId, a) => {
  const { retainedFromInput: _r, ...rest } = isObject(a) ? a : {}
  return { owner: ownerId, v: canonical(rest) }
}
const partIdentity = (ownerId, partId) => ({ owner: ownerId, part: partId })
const valueIdentity = (ownerId, v) => ({ owner: ownerId, v: premiseKey(v) })

function makeItem(kind, original, identity, origin, digestSource = original) {
  return {
    ref: refOf(kind, identity),
    kind,
    digest: sha(canonical(digestSource)),
    original: clone(original),
    origins: [origin],
  }
}

// Where an obligation came from, ignoring which stage task reported it (so a derived and an engine-supplied
// origin of the same owner/field are one origin).
const originKey = (o) => canonical({ ownerKind: o?.ownerKind, ownerId: o?.ownerId, field: o?.field, partId: o?.partId })

/** Merge lists of obligations by ref; origins accumulate (same owner/field is not repeated). */
export function mergeObligationInputs(...lists) {
  const byRef = new Map()
  for (const l of lists) {
    for (const item of Array.isArray(l) ? l : []) {
      const existing = byRef.get(item.ref)
      if (!existing) {
        byRef.set(item.ref, { ...item, origins: [...(item.origins ?? [])] })
        continue
      }
      for (const o of item.origins ?? []) {
        const k = originKey(o)
        const at = existing.origins.findIndex((x) => originKey(x) === k)
        if (at === -1) existing.origins.push(o)
        else if (!existing.origins[at].taskId && o.taskId) existing.origins[at] = { ...existing.origins[at], ...o }
      }
    }
  }
  return [...byRef.values()]
}

// ------------------------------------------------------------ extraction

const orig = (taskId, rest) => ({ ...(taskId ? { taskId } : {}), ...rest })

/** Missing premises listed by a stage (or by a claim: pass ownerKind/ownerId in `origin`). */
export function extractPremises(premises, origin) {
  const out = []
  for (const p of list(premises)) if (hasContent(p)) out.push(makeItem('missing-premise', p, premiseIdentity(p), { ...origin }))
  return out
}

export function extractFromClaims(claims, taskOf) {
  const out = []
  for (const c of Array.isArray(claims) ? claims : []) {
    if (!isObject(c) || !nonEmpty(c.id)) continue
    const taskId = taskOf instanceof Map ? taskOf.get(c.id) : undefined
    const o = (field) => orig(taskId, { ownerKind: 'claim', ownerId: c.id, field })
    out.push(...extractPremises(c.missingPremises, o('missingPremises')))
    for (const [field, kind] of [['conditions', 'condition'], ['exceptions', 'exception']]) {
      for (const v of list(c[field])) if (hasContent(v)) out.push(makeItem(kind, v, valueIdentity(c.id, v), o(field)))
    }
  }
  return out
}

export function extractFromInterpretations(interpretations, taskOf) {
  const out = []
  for (const it of Array.isArray(interpretations) ? interpretations : []) {
    if (!isObject(it) || !nonEmpty(it.id)) continue
    const taskId = taskOf instanceof Map ? taskOf.get(it.id) : undefined
    const o = (field, partId) => orig(taskId, { ownerKind: 'interpretation', ownerId: it.id, field, ...(partId ? { partId } : {}) })
    for (const s of list(it.applicability)) {
      if (isObject(s) && nonEmpty(s.id)) out.push(makeItem('applicability', s, applicabilityIdentity(it.id, s), o('applicability', s.id)))
    }
    for (const a of list(it.alternativeReadings)) {
      // Only SOURCED alternatives must survive (same rule as the retention in directed review).
      if (isObject(a) && Array.isArray(a.evidence) && a.evidence.length > 0) {
        const { retainedFromInput: _r, ...rest } = a
        out.push(makeItem('alternative-reading', a, alternativeIdentity(it.id, a), o('alternativeReadings'), rest))
      }
    }
    for (const u of list(it.unresolved)) if (isObject(u) && hasContent(u.description)) out.push(makeItem('unresolved', u, valueIdentity(it.id, u), o('unresolved')))
    for (const q of list(it.questions)) {
      if (!isObject(q)) continue
      const identity = nonEmpty(q.id) ? partIdentity(it.id, q.id) : valueIdentity(it.id, q)
      out.push(makeItem('question', q, identity, o('questions', nonEmpty(q.id) ? q.id : undefined)))
    }
    for (const q of list(it.qualifiers)) {
      if (!isObject(q) || !nonEmpty(q.id)) continue
      const kind = typeof q.kind === 'string' ? q.kind.trim().toLowerCase() : ''
      if (kind === 'condition' || kind === 'exception') out.push(makeItem(kind, q, partIdentity(it.id, q.id), o('qualifiers', q.id)))
    }
  }
  return out
}

/** Unresolved disputes (a closed one is not an open obligation). Compact original, full digest. */
export function extractDisputes(disputes, origin) {
  const out = []
  for (const d of Array.isArray(disputes) ? disputes : []) {
    if (!isObject(d) || !nonEmpty(d.id) || d.status === 'resolved') continue
    const compact = { id: d.id }
    for (const k of ['claimId', 'status']) if (typeof d[k] === 'string') compact[k] = d[k]
    for (const k of ['summary', 'rationale', 'description', 'question']) if (typeof d[k] === 'string') compact[k] = clip(d[k], 600)
    out.push(makeItem('dispute', compact, disputeIdentity(d), { ...origin, ownerKind: 'dispute', ownerId: d.id }, d))
  }
  return out
}

/**
 * Investigations the planner settled without a (completed) run: still pending verification, or blocked by
 * a named missing input. Derived from a K16.1 investigation registry (`buildRegistry`). Each open input
 * carries its CURRENT verification state, so a verification that reported on other inputs only shows as
 * `unattributed`, not as found. Items superseded by a found verification are not obligations any more.
 */
export function investigationObligations(registry) {
  const out = []
  for (const e of registry?.entries ?? []) {
    if (e?.source !== 'settled' || !['verification-pending', 'blocked', 'already-blocked'].includes(e.status)) continue
    const open = (Array.isArray(e.blockedBy) ? e.blockedBy : []).filter((b) => isObject(b) && !b.supersededBy)
    if (open.length === 0) continue
    const fingerprints = open.map((b) => b.fingerprint).filter((f) => typeof f === 'string').sort()
    const blockedBy = open.map((b) => {
      const v = typeof b.fingerprint === 'string' ? registry.verifications?.get(b.fingerprint) : undefined
      return {
        kind: b.kind,
        description: b.description,
        ...(b.fingerprint ? { fingerprint: b.fingerprint } : {}),
        ...(v && v.basis === e.basis ? { verification: v.state } : {}),
      }
    })
    const original = {
      question: e.question ?? null,
      status: e.status,
      blockedBy,
      ...(Array.isArray(e.verifiedBy) ? { verifiedBy: e.verifiedBy } : {}),
    }
    out.push(makeItem('investigation', original, { question: e.question ?? null, fingerprints }, { taskId: e.taskId, ownerKind: 'plan', ownerId: e.id ?? e.taskId, field: 'settled' }))
  }
  return out
}

// ------------------------------------------------------------ input views

/** Structure-only check of externally supplied obligation items (e.g. from the engine). */
export function normalizeObligationInputs(raw) {
  const issues = []
  if (raw === undefined) return { items: [], issues }
  if (!Array.isArray(raw)) return { items: [], issues: [{ code: 'obligations-malformed', message: 'obligations is not an array' }] }
  const items = []
  const seen = new Set()
  raw.forEach((x, i) => {
    const ok =
      isObject(x) && nonEmpty(x.ref) && x.ref.startsWith('ob:') && OBLIGATION_KINDS.includes(x.kind) && x.original !== undefined &&
      Array.isArray(x.origins)
    if (!ok) return void issues.push({ code: 'obligation-invalid', message: `obligation #${i} is malformed and was not used` })
    if (seen.has(x.ref)) return
    seen.add(x.ref)
    items.push({ ref: x.ref, kind: x.kind, digest: typeof x.digest === 'string' ? x.digest : sha(canonical(x.original)), original: clone(x.original), origins: clone(x.origins) })
  })
  return { items, issues }
}

/** What a stage is shown (DATA): reference, kind, verbatim original and origins. */
export function obligationStageView(items) {
  return items.map(({ ref, kind, original, origins }) => ({ ref, kind, original: clone(original), origins: clone(origins) }))
}

/** Compact retained summary of the obligations a stage was given. */
export function summarizeObligationInput(items) {
  return {
    policy: OBLIGATION_POLICY_ID,
    count: items.length,
    digest: sha(canonical(items.map((i) => [i.ref, i.digest]))),
    refs: items.map((i) => i.ref),
  }
}

// ------------------------------------------------------------ output index

/**
 * Index of what a stage output contains, for reference checks and presence checks. `targets` are the names
 * a link's `to` may use: claim / dispute / interpretation ids, `<interpretationId>#<partId>` for an
 * identified part, and the exact text (key) of a missing premise in the output.
 */
export function buildOutputIndex({ claims, disputes, premises, interpretations }) {
  const claimsById = new Map()
  const disputeIds = new Set()
  const premiseKeys = new Set()
  const interpById = new Map()
  const targets = new Set()
  for (const c of Array.isArray(claims) ? claims : []) if (isObject(c) && nonEmpty(c.id)) (claimsById.set(c.id, c), targets.add(c.id))
  for (const d of Array.isArray(disputes) ? disputes : []) if (isObject(d) && nonEmpty(d.id)) (disputeIds.add(d.id), targets.add(d.id))
  for (const p of Array.isArray(premises) ? premises : []) {
    if (!hasContent(p)) continue
    const k = premiseKey(p)
    premiseKeys.add(k)
    targets.add(k)
  }
  for (const it of Array.isArray(interpretations) ? interpretations : []) {
    if (!isObject(it) || !nonEmpty(it.id)) continue
    interpById.set(it.id, it)
    targets.add(it.id)
    for (const key of PART_LISTS) {
      for (const part of list(it[key])) if (isObject(part) && nonEmpty(part.id)) targets.add(`${it.id}#${part.id}`)
    }
  }
  return { claimsById, disputeIds, premiseKeys, interpById, targets }
}

// ------------------------------------------------------------ tracker

/** Compact `to` value: "the place this obligation came from". */
export const OWNER_TOKEN = '@owner'

/**
 * Resolve '@owner' by stable identity only. Returns { target } (exactly one grounded place), { ambiguous }
 * (several different places in the output could be the owner: the host never picks one) or { target: null }
 * (no origin names a place that exists in this output). Origin kinds are checked against the matching
 * namespace, so a claim id never resolves a dispute and vice versa.
 */
function ownerTarget(item, idx) {
  if (!item) return { target: null }
  if (item.kind === 'missing-premise' && idx.targets.has(premiseKey(item.original))) return { target: premiseKey(item.original) }
  const found = new Set()
  for (const o of item.origins ?? []) {
    if (!o || o.ownerId === undefined) continue
    if (o.ownerKind === 'interpretation' && o.partId !== undefined && idx.targets.has(`${o.ownerId}#${o.partId}`)) found.add(`${o.ownerId}#${o.partId}`)
    else if (o.ownerKind === 'claim' && idx.claimsById.has(o.ownerId)) found.add(o.ownerId)
    else if (o.ownerKind === 'dispute' && idx.disputeIds.has(o.ownerId)) found.add(o.ownerId)
    else if (o.ownerKind === 'interpretation' && idx.interpById.has(o.ownerId)) found.add(o.ownerId)
  }
  if (found.size > 1) return { ambiguous: [...found] }
  return { target: found.size === 1 ? [...found][0] : null }
}

/**
 * One reconciliation's continuity state. `checkEvidence(list, label, issues, code)` must return true when
 * every span resolves against the original sources (it appends problems to `issues`).
 */
export function createContinuityTracker({ stage, inputs, rawLinks, outputIndex, resolved, checkEvidence, issues }) {
  const items = Array.isArray(inputs) ? inputs : []
  const byRef = new Map(items.map((i) => [i.ref, i]))
  const aliasToRef = new Map()
  for (const it of items) {
    if (it.kind === 'missing-premise') aliasToRef.set(premiseKey(it.original), it.ref)
    else if (it.kind === 'dispute' && nonEmpty(it.original?.id)) aliasToRef.set(it.original.id, it.ref)
  }

  // ---- links (model-attributed; host checks references and spans only)
  const entries = []
  const linksByRef = new Map()
  if (rawLinks !== undefined && !Array.isArray(rawLinks)) {
    issues.push({ code: 'continuity-malformed', message: 'continuity is not an array' })
  } else if (Array.isArray(rawLinks)) {
    rawLinks.slice(0, MAX_LINKS).forEach((raw, i) => {
      const reasons = []
      const bad = (code, message) => {
        reasons.push(code)
        issues.push({ code, message: `continuity entry #${i}: ${message}` })
      }
      if (!isObject(raw)) {
        bad('continuity-invalid', 'not an object')
        entries.push({ index: i, relation: null, to: [], verification: { structure: 'invalid', semantic: 'not-evaluated' }, reasons })
        return
      }
      const from = typeof raw.from === 'string' ? (byRef.has(raw.from) ? raw.from : aliasToRef.get(raw.from)) : undefined
      if (from === undefined) bad('continuity-unknown-input', 'from does not name an obligation that was supplied to this stage')
      const relation = typeof raw.relation === 'string' ? raw.relation.trim().toLowerCase() : ''
      if (!LINK_RELATIONS.includes(relation)) bad('continuity-invalid', `relation must be one of ${LINK_RELATIONS.join(', ')}`)
      let to = []
      if (raw.to !== undefined) {
        if (!Array.isArray(raw.to) || !raw.to.every(nonEmpty)) bad('continuity-invalid', 'to must be an array of non-empty strings')
        else to = [...new Set(raw.to)]
      }
      if (NEEDS_TARGET.has(relation) && to.length === 0) bad('continuity-target-missing', `a "${relation}" link must name where the meaning now is (to)`)
      // Compact reference: '@owner' names the place the obligation came from (its claim, interpretation part,
      // dispute or exact premise text), resolved by identity only and only if that place exists in this output.
      to = to.flatMap((t) => {
        if (t !== OWNER_TOKEN) return [t]
        const r = from === undefined ? { target: null } : ownerTarget(byRef.get(from), outputIndex)
        if (r.ambiguous) {
          bad('continuity-owner-ambiguous', `to "${OWNER_TOKEN}" is ambiguous: the obligation came from several places that are all in this stage's output (${r.ambiguous.map((x) => clip(x, 60)).join(', ')}); name one explicitly`)
          return []
        }
        if (r.target === null) {
          bad('continuity-target-unknown', `to "${OWNER_TOKEN}" names no place: the obligation's owner is not in this stage's output`)
          return []
        }
        return [r.target]
      })
      to = [...new Set(to)]
      for (const t of to) if (!outputIndex.targets.has(t)) bad('continuity-target-unknown', `to "${clip(t, 120)}" names nothing in this stage's output`)
      const evidence = raw.evidence
      if (evidence !== undefined) {
        const local = []
        if (!checkEvidence(evidence, `continuity entry #${i} evidence`, local, 'continuity-evidence-invalid')) {
          for (const x of local) bad(x.code, x.message)
        }
      }
      if (NEEDS_EVIDENCE.has(relation) && !(Array.isArray(evidence) && evidence.length > 0)) {
        bad('continuity-resolution-unsourced', `a "${relation}" link needs source evidence`)
      }
      const entry = {
        index: i,
        from: from ?? (typeof raw.from === 'string' ? clip(raw.from, 200) : null),
        relation: relation || null,
        to,
        ...(Array.isArray(evidence) ? { evidence: clone(evidence) } : {}),
        ...(typeof raw.note === 'string' ? { note: clip(raw.note) } : {}),
        attribution: { producer: 'model', stage },
        verification: { structure: reasons.length === 0 ? 'valid' : 'invalid', checked: ['reference-exists', 'spans-resolve'], semantic: 'not-evaluated' },
        ...(reasons.length > 0 ? { reasons } : {}),
      }
      entries.push(entry)
      if (from !== undefined) {
        const l = linksByRef.get(from) ?? []
        l.push(entry)
        linksByRef.set(from, l)
      }
    })
    if (rawLinks.length > MAX_LINKS) issues.push({ code: 'continuity-truncated', message: `only the first ${MAX_LINKS} continuity entries were examined` })
  }

  const validLinks = (ref) => (linksByRef.get(ref) ?? []).filter((e) => e.verification.structure === 'valid')
  const discharged = new Map() // ref -> { state, link? }
  const retained = new Map() // ref -> code
  const ownersRetained = new Set() // `${ownerKind}\0${ownerId}`
  const flags = new Map() // ref -> { key: value }

  /** A sourced resolution (resolutions[] or a valid `resolved` link) or a valid link settles this item. */
  function discharge(ref, aliases = []) {
    if (discharged.has(ref)) return discharged.get(ref)
    let decision = null
    if (resolved.has(ref) || aliases.some((a) => resolved.has(a))) {
      decision = { state: 'resolved', via: 'resolution' }
    } else {
      const open = validLinks(ref)
      const res = open.find((e) => e.relation === 'resolved')
      const sup = open.find((e) => e.relation === 'superseded')
      const mov = open.find((e) => e.relation === 'carried' || e.relation === 'refined' || e.relation === 'merged')
      if (res) decision = { state: 'resolved', via: 'link', link: res }
      else if (sup) decision = { state: 'superseded', via: 'link', link: sup }
      else if (mov) decision = { state: 'linked', via: 'link', link: mov }
    }
    if (decision) discharged.set(ref, decision)
    return decision
  }

  function retain(ref, code) {
    retained.set(ref, code)
  }
  function retainOwner(ownerKind, ownerId) {
    ownersRetained.add(`${ownerKind}\0${ownerId}`)
  }
  function flag(ref, key, value) {
    flags.set(ref, { ...(flags.get(ref) ?? {}), [key]: value })
  }

  function presentInOutput(item, idx) {
    const o = (item.origins ?? []).find((x) => x?.ownerKind === 'claim' || x?.ownerKind === 'interpretation')
    if (!o) return false
    if (o.ownerKind === 'claim') {
      const claim = idx.claimsById.get(o.ownerId)
      return !!claim && list(claim[o.field]).some((v) => hasContent(v) && premiseKey(v) === premiseKey(item.original))
    }
    const it = idx.interpById.get(o.ownerId)
    if (!it) return false
    if (item.kind === 'condition' || item.kind === 'exception') {
      const q = list(it.qualifiers).find((x) => isObject(x) && x.id === o.partId)
      return !!q && typeof q.kind === 'string' && q.kind.trim().toLowerCase() === item.kind
    }
    if (item.kind === 'unresolved') return list(it.unresolved).some((u) => isObject(u) && premiseKey(u) === premiseKey(item.original))
    if (item.kind === 'question') {
      return list(it.questions).some((q) => isObject(q) && (o.partId ? q.id === o.partId : premiseKey(q) === premiseKey(item.original)))
    }
    return false
  }

  /** Final per-obligation record, computed from what the final output actually contains. */
  function finalize(finalIndex) {
    const out = []
    const counts = {}
    for (const item of items) {
      const base = { ref: item.ref, kind: item.kind, origins: clone(item.origins), original: clone(item.original) }
      const f = flags.get(item.ref)
      const ownerInfo = (item.origins ?? []).find((x) => x?.ownerKind && x.ownerId !== undefined)
      const aliases = ownerInfo ? [ownerInfo.ownerId] : []
      let rec
      if (item.kind === 'investigation') {
        const d = discharge(item.ref)
        rec = d ? { state: d.state, ...(d.link ? { current: currentOf(d.link) } : {}), via: d.via } : { state: 'host-carried', retained: { code: 'investigation-pending' } }
      } else if (retained.has(item.ref)) {
        rec = retainedRecord(item, retained.get(item.ref))
      } else if (discharged.has(item.ref)) {
        const d = discharged.get(item.ref)
        rec = { state: d.state, via: d.via, ...(d.link ? { current: currentOf(d.link) } : {}) }
      } else if (HOST_RETAINED_KINDS.has(item.kind)) {
        // The host retention code ran and had nothing to retain or discharge: the form is present.
        rec = { state: 'carried-verbatim' }
      } else if (presentInOutput(item, finalIndex)) {
        rec = { state: 'carried-verbatim' }
      } else {
        const d = discharge(item.ref, aliases)
        if (d) rec = { state: d.state, via: d.via, ...(d.link ? { current: currentOf(d.link) } : {}) }
        else if (item.kind === 'revision-candidate') {
          // A historical candidate nobody revalidated stays PENDING. That is a valid outcome, not uncertain
          // linkage of a current obligation: no issue is raised and the stage is not demoted for it.
          const r = retainedRecord(item, 'candidate-pending-revalidation')
          rec = r.state === 'unlinked-retained' ? { state: 'pending-candidate', retained: r.retained } : r
        }
        else if (ownerInfo && ownersRetained.has(`${ownerInfo.ownerKind}\0${ownerInfo.ownerId}`)) rec = { state: 'retained-with-owner', retained: { code: 'owner-retained', owner: ownerInfo.ownerId } }
        else {
          rec = retainedRecord(item, 'obligation-unlinked')
          rec.retained.where = 'continuity-record'
          if (rec.state === 'declared-unresolved') {
            // An explicit, structurally valid statement by the stage that this obligation stays open is an
            // accounted-for decision (the original stays in the continuity record). It is not uncertain linkage.
            rec.retained.code = 'declared-unresolved'
          } else {
            issues.push({
              code: 'obligation-unlinked',
              message: `${item.kind} ${ref6(item)} is not present in the same form in the output and has no attributable link or sourced resolution; it stays in the continuity record. This is uncertain linkage, not demonstrated loss of meaning.`,
            })
          }
        }
      }
      if (f) rec.flags = clone(f)
      counts[rec.state] = (counts[rec.state] ?? 0) + 1
      out.push({ ...base, ...rec })
    }
    const unresolvedRefs = out
      .filter((x) => ['unlinked-retained', 'link-invalid-retained', 'declared-unresolved', 'host-carried', 'retained-with-owner', 'pending-candidate'].includes(x.state))
      .map((x) => x.ref)
    return {
      schema: OBLIGATION_SCHEMA,
      policy: OBLIGATION_POLICY_ID,
      stage,
      scope: 'structure-only',
      semantic: 'Links and resolutions are model-attributed. The host verified that referenced items exist and that cited spans resolve; it did not judge that meaning was kept, and a resolution is not a certified legal resolution.',
      inputs: items.length,
      items: out,
      links: clone(entries),
      summary: { counts, unresolvedRefs },
    }
  }

  function currentOf(link) {
    return {
      relation: link.relation,
      to: [...link.to],
      ...(link.evidence ? { evidence: clone(link.evidence) } : {}),
      ...(link.note ? { note: link.note } : {}),
      attribution: link.attribution,
    }
  }

  function retainedRecord(item, code) {
    const entriesFor = linksByRef.get(item.ref) ?? []
    const declared = entriesFor.some((e) => e.verification.structure === 'valid' && e.relation === 'unresolved')
    const invalid = entriesFor.some((e) => e.verification.structure !== 'valid')
    const state = declared ? 'declared-unresolved' : invalid ? 'link-invalid-retained' : 'unlinked-retained'
    return { state, retained: { code } }
  }

  return { entries, discharge, retain, retainOwner, flag, finalize, hasItem: (ref) => byRef.has(ref) }
}

const ref6 = (item) => `"${item.ref.slice(0, 40)}"`
