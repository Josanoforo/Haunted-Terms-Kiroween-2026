/**
 * stage-accounting.test.ts — focused valid / invalid cases for the host checks behind a usable final guide
 * (offline, synthetic lease from ./helpers/lease). Each "invalid" case must keep failing: the compact forms
 * only remove copying work, they never turn an unsupported or unaccounted item into a complete one.
 */
import { describe, it, expect } from 'vitest'
import { runChallengeReview, reconcileReview } from '../../backend/directed-review.mjs'
import { createContinuityTracker, buildOutputIndex, refOf, premiseIdentity } from '../../backend/review-obligations.mjs'
import { prepareRelationWork, runRelationReview, validateRelations } from '../../backend/relation-review.mjs'
import { dossier, DOC1, FEE, WAIVER, LATE, CREDIT, CODE, SILENT, LEASE, ADDENDUM } from './helpers/lease'

const span = (literal: string, docId = 'src-1') => {
  const doc = dossier.documents.find((d) => d.id === docId)!
  const text = docId === 'src-1' ? LEASE : ADDENDUM
  const start = text.indexOf(literal)
  return { documentId: docId, version: doc.version, hash: doc.hash, start, end: start + literal.length, literal }
}
const codes = (r: { issues: { code: string }[] }) => r.issues.map((i) => i.code)

// ── disputes: claim ids and interpretation ids are separate namespaces ───────────────────────────

describe('dispute targets', () => {
  const claims = [{ id: 'c1', assertion: 'Fee.', supportingEvidence: [span(FEE.literal)] }]
  const interpretations = [{ id: 'i1', summary: 'Waiver depends on the addendum.', claimIds: ['c1'], provision: { evidence: [span(WAIVER.literal)] } }]
  const run = (disputes: unknown[]) => {
    const sent: { name: string; value: any }[] = []
    const provider = async (req: { messages: { kind: string; name: string; value: any }[] }) => {
      sent.push(...req.messages.filter((m) => m.kind === 'stage_input'))
      return { kind: 'final', output: { disputes, assessments: [], missingPremises: [] } }
    }
    return runChallengeReview({ dossier, claims, interpretations, provider: provider as never }).then((r: any) => ({ r, sent }))
  }

  it('sends the exact target lists as data', async () => {
    const { sent } = await run([])
    expect(sent.find((m) => m.name === 'disputeTargets')?.value).toMatchObject({ claimIds: ['c1'], interpretationIds: ['i1'] })
  })

  it('accepts claimId for a claim and interpretationId for an interpretation', async () => {
    const { r } = await run([
      { id: 'd1', claimId: 'c1', status: 'unresolved', counterEvidence: [span(LATE.literal)] },
      { id: 'd2', interpretationId: 'i1', status: 'unresolved', counterEvidence: [span(SILENT.literal, 'src-2')] },
    ])
    expect(codes(r)).not.toContain('dispute-unknown-claim')
    expect(codes(r)).not.toContain('dispute-unknown-interpretation')
    expect(r.unverifiedDisputeIds).toEqual([])
    expect(r.disputeTargets).toEqual([{ disputeId: 'd2', kind: 'interpretation', id: 'i1', via: 'interpretationId' }])
  })

  it('accepts an interpretation id written in claimId (identity only) and leaves the dispute as written', async () => {
    const { r } = await run([{ id: 'd1', claimId: 'i1', status: 'unresolved' }])
    expect(codes(r)).not.toContain('dispute-unknown-claim')
    expect(r.disputes[0]).toEqual({ id: 'd1', claimId: 'i1', status: 'unresolved' })
    expect(r.disputeTargets).toEqual([{ disputeId: 'd1', kind: 'interpretation', id: 'i1', via: 'claimId' }])
  })

  it('still rejects an id that is neither a claim nor an interpretation', async () => {
    const { r } = await run([
      { id: 'd1', claimId: 'x9', status: 'unresolved' },
      { id: 'd2', interpretationId: 'i9', status: 'unresolved' },
      { id: 'd3', claimId: 'c1', interpretationId: 'c1', status: 'unresolved' },
    ])
    expect(codes(r)).toEqual(expect.arrayContaining(['dispute-unknown-claim', 'dispute-unknown-interpretation']))
    expect(r.unverifiedDisputeIds).toEqual(['d1', 'd2', 'd3'])
    expect(r.status).toBe('partial')
  })

  it('does not reinterpret an id that is also a claim id', async () => {
    const both = { dossier, claims: [{ id: 'x', assertion: 'a', supportingEvidence: [span(FEE.literal)] }], interpretations: [{ id: 'x', summary: 's', provision: { evidence: [span(WAIVER.literal)] } }] }
    const provider = async () => ({ kind: 'final', output: { disputes: [{ id: 'd1', claimId: 'x', status: 'unresolved' }], assessments: [], missingPremises: [] } })
    const r: any = await runChallengeReview({ ...both, provider: provider as never })
    expect(r.disputeTargets).toBeUndefined()
    expect(codes(r)).not.toContain('dispute-unknown-claim')
  })

  it('checks an incoming challenge against both id lists before the reconciliation', async () => {
    const challenge = { status: 'complete', procedure: { id: 'directed-challenger', version: '1.7' }, disputes: [{ id: 'd1', claimId: 'i1', status: 'unresolved' }, { id: 'd2', claimId: 'nope', status: 'unresolved' }], missingPremises: [], issues: [], unverifiedDisputeIds: [] }
    const provider = async () => ({ kind: 'final', output: { claims: [], disputes: [], missingPremises: [], assessments: [], carryOver: { claims: ['c1'], disputes: ['d1'], interpretations: ['i1'], assessments: true, missingPremises: true } } })
    const r: any = await reconcileReview({ dossier, claims, interpretations, challenge, provider: provider as never })
    const input = r.issues.filter((i: { code: string }) => i.code.startsWith('input-dispute'))
    expect(input.map((i: { message: string }) => i.message)).toEqual(['dispute d2: unknown claimId "nope"'])
  })
})

// ── obligation continuity: explicit decisions and abstentions ───────────────────────────────────

describe('obligation continuity', () => {
  const unresolvedItem = { ref: refOf('unresolved', { owner: 'i1', v: 'a' }), kind: 'unresolved', original: { description: 'Which event does the deadline govern?' }, origins: [{ ownerKind: 'interpretation', ownerId: 'i1', field: 'unresolved' }] }
  const exceptionItem = { ref: refOf('exception', { owner: 'c3', v: 'b' }), kind: 'exception', original: 'Applies only to the fee.', origins: [{ ownerKind: 'claim', ownerId: 'c3', field: 'exceptions' }] }
  const premise = 'Who receives the requests?'
  const premiseItem = { ref: refOf('missing-premise', premiseIdentity(premise)), kind: 'missing-premise', original: premise, origins: [{ ownerKind: 'stage', ownerId: 'challenge', field: 'missingPremises' }] }
  const output = {
    claims: [{ id: 'c3', exceptions: ['Applies to the fee.'] }],
    interpretations: [{ id: 'i1', unresolved: [{ description: 'Which event the deadline runs from.' }] }],
    premises: [premise.toUpperCase()],
  }
  const track = (inputs: unknown[], rawLinks: unknown[]) => {
    const issues: { code: string; message: string }[] = []
    const idx = buildOutputIndex({ ...output, disputes: [] })
    const t = createContinuityTracker({ stage: 'directed-reconciliation', inputs, rawLinks, outputIndex: idx, resolved: new Set(), checkEvidence: () => true, issues })
    const final = t.finalize(idx)
    return { final, issues }
  }

  it('accepts an obligation declared still open as an accounted-for decision', () => {
    const { final, issues } = track([unresolvedItem], [{ from: unresolvedItem.ref, relation: 'unresolved', note: 'Stays open.' }])
    expect(issues).toEqual([])
    expect(final.items[0].state).toBe('declared-unresolved')
    expect(final.summary.unresolvedRefs).toEqual([unresolvedItem.ref]) // still listed as open, never closed
  })

  it('keeps an obligation with no decision unlinked and reported', () => {
    const { final, issues } = track([unresolvedItem, exceptionItem], [])
    expect(issues.map((i) => i.code)).toEqual(['obligation-unlinked', 'obligation-unlinked'])
    expect(final.items.map((i: { state: string }) => i.state)).toEqual(['unlinked-retained', 'unlinked-retained'])
  })

  it('resolves "@owner" to the place the obligation came from, if it still exists', () => {
    const { final, issues } = track(
      [unresolvedItem, exceptionItem],
      [
        { from: unresolvedItem.ref, relation: 'carried', to: ['@owner'] },
        { from: exceptionItem.ref, relation: 'refined', to: ['@owner'], note: 'tightened' },
      ],
    )
    expect(issues).toEqual([])
    expect(final.items.map((i: { state: string }) => i.state)).toEqual(['linked', 'linked'])
    expect(final.links.map((l: { to: string[] }) => l.to)).toEqual([['i1'], ['c3']])
  })

  it('resolves "@owner" for a premise to its exact text in the output only when it is there verbatim', () => {
    const { issues } = track([premiseItem], [{ from: premiseItem.ref, relation: 'carried', to: ['@owner'] }])
    // The output holds the premise in different letters: the host does not match by similarity.
    expect(issues.map((i) => i.code)).toEqual(expect.arrayContaining(['continuity-target-unknown']))
  })

  it('rejects "@owner" when the owner is gone from the output, and keeps the obligation unlinked', () => {
    const gone = { ...exceptionItem, origins: [{ ownerKind: 'claim', ownerId: 'c-removed', field: 'exceptions' }] }
    const { final, issues } = track([gone], [{ from: gone.ref, relation: 'carried', to: ['@owner'] }])
    expect(issues.map((i) => i.code)).toEqual(['continuity-target-unknown', 'obligation-unlinked'])
    expect(final.items[0].state).toBe('link-invalid-retained')
  })
})

// ── relations: compact references, accounting, and what stays rejected ─────────────────────────

describe('relation stage', () => {
  const claims = [
    { id: 'c1', assertion: 'Only a renter assigned a recalled unit may ask for a waiver.', supportingEvidence: [span(WAIVER.literal)] },
    { id: 'c2', assertion: 'A late request does not waive the fee.', supportingEvidence: [span(LATE.literal)] },
  ]
  const work = prepareRelationWork({ dossier, results: { global: { role: 'global', claims } } })
  const input = work.input as any
  const ids: string[] = input.candidates.map((c: { candidateId: string }) => c.candidateId)
  const cand = (id: string) => input.candidates.find((c: { candidateId: string }) => c.candidateId === id)
  const rel = (id: string, candidateId: string, evidence: { rule: unknown[]; counterpart: unknown[] }, extra: object = {}) => ({
    id,
    candidateIds: [candidateId],
    relation: 'uncertain',
    rule: { propositionRef: cand(candidateId).ruleRef, statement: 'Rule.', evidence: evidence.rule },
    counterpart: { statement: 'Counterpart.', evidence: evidence.counterpart },
    scope: { verdict: 'unclear', explanation: 'Not settled.', evidence: [] },
    explanation: 'Not enough.',
    abstention: { reason: 'Not settled by the sources.' },
    ...extra,
  })
  const refs = (candidateId: string) => ({ rule: [{ ref: cand(candidateId).ruleRef }], counterpart: [{ ref: candidateId }] })
  // These cases check the first-reply validation; the single correction has its own file (relation-repair.test.ts).
  const run = (output: unknown) => runRelationReview({ dossier, input, allowRepair: false, provider: (async () => ({ kind: 'final', output })) as never }) as Promise<any>

  it('has candidates to judge and tells the model how to account for them', () => {
    expect(ids.length).toBeGreaterThan(1)
    expect(input.accounting.candidateIds).toEqual(ids)
  })

  it('is complete when each candidate is judged through references or skipped in one compact entry', async () => {
    const [first, ...rest] = ids
    const r = await run({ relations: [rel('r1', first, refs(first))], coverage: { skipped: [{ candidateIds: rest, reason: 'Different passage.' }] }, missingPremises: [] })
    expect(r.issues).toEqual([])
    expect(r.status).toBe('complete')
    expect(r.relationCoverage.judged).toEqual([first])
    expect(r.relationCoverage.skipped.map((s: { candidateId: string }) => s.candidateId)).toEqual(rest)
    expect(r.relationCoverage.state).toBe('all-accounted')
    expect(r.relations[0].counterpart.evidence).toEqual([cand(first).passage])
    expect(r.evidenceReferences.expanded.map((e: { ref: string }) => e.ref)).toEqual([cand(first).ruleRef, first])
  })

  it('stays partial when a candidate is neither judged nor skipped', async () => {
    const [first, second, ...rest] = ids
    const r = await run({ relations: [rel('r1', first, refs(first))], coverage: { skipped: [{ candidateIds: rest, reason: 'Different passage.' }] }, missingPremises: [] })
    expect(r.status).toBe('partial')
    expect(r.relationCoverage.unaccounted).toEqual([second])
    expect(codes(r)).toEqual(['relation-candidates-unaccounted'])
  })

  it('does not credit a candidate whose passage the relation does not cite', async () => {
    const [first, second, ...rest] = ids
    const wrong = rel('r1', first, { rule: refs(first).rule, counterpart: [span(CREDIT.literal)] })
    const r = await run({ relations: [wrong, rel('r2', second, refs(second))], coverage: { skipped: [{ candidateIds: rest, reason: 'Different passage.' }] }, missingPremises: [] })
    expect(codes(r)).toEqual(expect.arrayContaining(['relation-candidate-not-consumed', 'relation-candidates-unaccounted']))
    expect(r.relationCoverage.unaccounted).toEqual([first])
    expect(r.status).toBe('partial')
  })

  it('reports a reference nobody supplied and does not judge from it', async () => {
    const [first, ...rest] = ids
    const r = await run({ relations: [rel('r1', first, { rule: refs(first).rule, counterpart: [{ ref: 'cand:999' }] })], coverage: { skipped: [{ candidateIds: rest, reason: 'Different passage.' }] }, missingPremises: [] })
    expect(codes(r)).toEqual(expect.arrayContaining(['evidence-ref-unknown', 'relation-evidence-unresolved', 'relation-candidates-unaccounted']))
    expect(r.relationValidation.items[0].structure).toBe('invalid')
    expect(r.relationCoverage.judged).toEqual([])
  })

  it('keeps an abstained or skipped candidate "not evaluated", never "unrelated"', async () => {
    const r = await run({ relations: [], coverage: { skipped: [{ candidateIds: ids, reason: 'Nothing to compare.' }] }, missingPremises: [] })
    expect(r.relations).toEqual([])
    expect(r.relationCoverage.judged).toEqual([])
    expect(r.relationCoverage.skipped).toHaveLength(ids.length)
  })

  it('ignores skipped entries that name unknown candidates or give no reason', async () => {
    const accounted = validateRelations(dossier, { relations: [], coverage: { skipped: [{ candidateIds: ['cand:999', ids[0]] }, { candidateId: ids[1], reason: '  ' }] } }, { propositions: input.propositions, candidates: input.candidates }, [])
    expect(accounted.relationCoverage.skipped).toEqual([])
    expect(accounted.relationCoverage.unaccounted).toEqual(ids)
  })
})

// ── the lone fixture sanity check ─────────────────────────────────────────────────────────────

describe('fixtures', () => {
  it('cite exact text of the synthetic sources', () => {
    for (const s of [FEE, WAIVER, LATE, CREDIT]) expect(DOC1.text).toContain(s.literal)
    expect(CODE.literal.length).toBeGreaterThan(0)
  })
})
