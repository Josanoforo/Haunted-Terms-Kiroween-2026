/**
 * compact-references.test.ts — compact dispute references and '@owner' for places carried by reference (offline).
 * Regression for the live v1.14 reconciliation that returned `disputes: ["d1", ...]` and `to: ["@owner"]` for
 * claims it carried through carryOver. A scripted provider returns the model output; no network, no key.
 */
import { describe, it, expect } from 'vitest'
import { createDossier } from '../../backend/source-dossier.mjs'
import { reconcileReview } from '../../backend/directed-review.mjs'
import { buildOutputIndex, createContinuityTracker } from '../../backend/review-obligations.mjs'

const TEXT =
  'The renter must pay the invoice within ten days. Late payments carry a fee of five percent. The provider may end the service at any time without notice. Fees are not refunded after termination.'
const dossier = createDossier({ documents: [{ id: 'terms', title: 'Terms', text: TEXT, version: 'v1' }] })
const doc = dossier.documents[0]
function span(literal: string) {
  const start = TEXT.indexOf(literal)
  expect(start).toBeGreaterThanOrEqual(0)
  return { documentId: doc.id, version: doc.version, hash: doc.hash, start, end: start + literal.length, literal }
}
const PAY = span('The renter must pay the invoice within ten days.')
const FEE = span('Late payments carry a fee of five percent.')
const END = span('The provider may end the service at any time without notice.')

const claims = [
  { id: 'c-pay', assertion: 'Invoices are due within ten days.', supportingEvidence: [PAY] },
  { id: 'c-fee', assertion: 'Late payment adds a fee.', supportingEvidence: [FEE], missingPremises: ['rate base is not stated'] },
  { id: 'c-end', assertion: 'The provider can end the service without notice.', supportingEvidence: [END] },
]
const challenge = (disputes: unknown[]) => ({
  status: 'complete',
  procedure: { id: 'directed-challenge', version: '1' },
  disputes,
  missingPremises: [],
  issues: [],
  unverifiedDisputeIds: [],
})
const dEnd = { id: 'd-end', claimId: 'c-end', status: 'unresolved', summary: 'Notice may be owed elsewhere.', counterEvidence: [PAY] }
const dBadSpan = { id: 'd-bad', claimId: 'c-end', status: 'unresolved', summary: 'x', counterEvidence: [{ ...PAY, literal: 'not in the source' }] }
const dClosed = { id: 'd-closed', claimId: 'c-pay', status: 'resolved', summary: 'closed', counterEvidence: [PAY] }

const base = { claims: [], disputes: [], missingPremises: [], resolutions: [], assessments: [], continuity: [] as unknown[] }
async function run(output: Record<string, unknown>, disputes: unknown[] = [dEnd], obligations?: unknown) {
  const provider = async () => ({ kind: 'final', output })
  return reconcileReview({ dossier, claims, challenge: challenge(disputes), provider: provider as never, ...(obligations ? { obligations } : {}) } as never)
}
const codes = (r: { issues: { code: string }[] }) => r.issues.map((i) => i.code)

describe('compact dispute references', () => {
  it('maps a bare id of one valid supplied dispute to a carry-by-reference with exact identity', async () => {
    const r = await run({ ...base, disputes: ['d-end'], carryOver: { claims: ['c-pay', 'c-fee', 'c-end'], missingPremises: true, assessments: true } })
    expect(codes(r)).not.toContain('dispute-invalid')
    expect(r.disputes).toHaveLength(1)
    expect(r.disputes[0]).toMatchObject({ id: 'd-end', retainedFromInput: true, carriedByReference: true })
    expect(r.disputeReferences).toEqual([
      expect.objectContaining({ id: 'd-end', inputIndexes: [0], mappedTo: 'carryOver.disputes', attribution: { producer: 'model' } }),
    ])
    expect(r.carryOver.hostCopied.disputes).toEqual(['d-end'])
    expect(r.unverifiedDisputeIds).toEqual([])
  })

  it('does not honor an id that was not supplied, and still reports it', async () => {
    const r = await run({ ...base, disputes: ['d-nope'] })
    expect(codes(r)).toContain('dispute-invalid')
    expect(r.status).not.toBe('complete')
    expect(r.disputeReferences).toBeUndefined()
    expect(r.disputes.filter((d: unknown) => typeof d === 'string')).toEqual(['d-nope'])
  })

  it('does not honor an id near a supplied one (no trimming, case folding or similarity)', async () => {
    const r = await run({ ...base, disputes: [' d-end', 'D-END'] })
    expect(codes(r).filter((c) => c === 'dispute-invalid')).toHaveLength(2)
    expect(r.disputeReferences).toBeUndefined()
  })

  it('does not honor a reference to a supplied dispute that failed input validation', async () => {
    const r = await run({ ...base, disputes: ['d-bad'] }, [dBadSpan])
    expect(codes(r)).toContain('dispute-invalid')
    expect(r.disputeReferences).toBeUndefined()
  })

  it('does not honor a reference to a closed dispute, or one retired by a sourced resolution', async () => {
    const closed = await run({ ...base, disputes: ['d-closed'] }, [dClosed])
    expect(codes(closed)).toContain('dispute-invalid')
    expect(closed.disputeReferences).toBeUndefined()
    const resolved = await run({ ...base, disputes: ['d-end'], resolutions: [{ targetId: 'd-end', evidence: [PAY], rationale: 'settled' }] })
    expect(resolved.disputeReferences).toBeUndefined()
  })

  it('does not guess between two supplied disputes that share an id', async () => {
    const r = await run({ ...base, disputes: ['d-end'] }, [dEnd, { ...dEnd }])
    expect(r.disputeReferences).toBeUndefined()
    expect(codes(r)).toContain('dispute-invalid')
  })

  it('records one reference for a repeated id', async () => {
    const r = await run({ ...base, disputes: ['d-end', 'd-end'] })
    expect(r.disputeReferences).toHaveLength(1)
    expect(r.disputeReferences[0].inputIndexes).toEqual([0, 1])
    expect(r.disputes.filter((d: { id: string }) => d.id === 'd-end')).toHaveLength(1)
  })
})

describe("'@owner' for places carried by reference", () => {
  const carry = { claims: ['c-pay', 'c-fee', 'c-end'], disputes: ['d-end'], missingPremises: true, assessments: true }
  async function refs() {
    const r = await run({ ...base, carryOver: carry })
    return r.obligationContinuity.items.map((i: { ref: string; kind: string; origins: { ownerId: string }[] }) => i)
  }

  it('resolves to the carried claim and links without issues', async () => {
    const items = await refs()
    const premise = items.find((i: { kind: string; origins: { ownerId: string }[] }) => i.kind === 'missing-premise' && i.origins[0].ownerId === 'c-fee')
    expect(premise).toBeTruthy()
    const r = await run({ ...base, carryOver: carry, continuity: [{ from: premise.ref, relation: 'carried', to: ['@owner'] }] })
    expect(codes(r)).toEqual([])
    expect(r.status).toBe('complete')
    expect(r.obligationContinuity.links[0]).toMatchObject({ relation: 'carried', verification: { structure: 'valid' } })
    expect(r.obligationContinuity.links[0].to.length).toBe(1)
  })

  it('does not resolve when the owner is only retained by the host, not carried by the model', async () => {
    const items = await refs()
    const premise = items.find((i: { kind: string; origins: { ownerId: string }[] }) => i.kind === 'missing-premise' && i.origins[0].ownerId === 'c-fee')
    const r = await run({ ...base, carryOver: { ...carry, claims: ['c-pay', 'c-end'], missingPremises: [] }, continuity: [{ from: premise.ref, relation: 'carried', to: ['@owner'] }] })
    expect(codes(r)).toContain('continuity-target-unknown')
    const rec = r.obligationContinuity.items.find((i: { ref: string }) => i.ref === premise.ref)
    expect(rec.state).not.toBe('linked') // never presented as a model-assessed link
    expect(rec.origins[0].ownerId).toBe('c-fee') // still traceable to the supplied source
  })

  it('does not resolve when a sourced resolution retires the carried claim', async () => {
    const items = await refs()
    const premise = items.find((i: { kind: string; origins: { ownerId: string }[] }) => i.kind === 'missing-premise' && i.origins[0].ownerId === 'c-fee')
    const r = await run({
      ...base,
      carryOver: { ...carry, missingPremises: [] },
      resolutions: [{ targetId: 'c-fee', evidence: [FEE], rationale: 'settled' }],
      continuity: [{ from: premise.ref, relation: 'carried', to: ['@owner'] }],
    })
    expect(codes(r)).toContain('continuity-target-unknown')
  })

  it('a dispute linked to itself with @owner stays in the output (carried, not retired)', async () => {
    const r0 = await run({ ...base, carryOver: carry })
    const d = r0.obligationContinuity.items.find((i: { kind: string }) => i.kind === 'dispute')
    expect(d).toBeTruthy()
    const r = await run({ ...base, carryOver: carry, continuity: [{ from: d.ref, relation: 'carried', to: ['@owner'] }] })
    expect(r.disputes.map((x: { id: string }) => x.id)).toEqual(['d-end'])
    expect(r.disputes[0].carriedByReference).toBe(true)
  })

  it('refuses to pick between several grounded owners', () => {
    const item = {
      ref: 'ob:condition:x',
      kind: 'condition',
      original: 'same text',
      origins: [
        { ownerKind: 'claim', ownerId: 'c1', field: 'conditions' },
        { ownerKind: 'claim', ownerId: 'c2', field: 'conditions' },
      ],
    }
    const idx = buildOutputIndex({ claims: [{ id: 'c1' }, { id: 'c2' }], disputes: [], premises: [], interpretations: [] })
    const issues: { code: string }[] = []
    const t = createContinuityTracker({ stage: 's', inputs: [item], rawLinks: [{ from: item.ref, relation: 'carried', to: ['@owner'] }], outputIndex: idx, resolved: new Set(), checkEvidence: () => true, issues } as never)
    expect(issues.map((i) => i.code)).toEqual(['continuity-owner-ambiguous'])
    expect(t.finalize(idx).items[0].state).toBe('link-invalid-retained')
  })

  it('never resolves a claim-origin obligation to a dispute that happens to share the id', () => {
    const item = { ref: 'ob:condition:y', kind: 'condition', original: 'x', origins: [{ ownerKind: 'claim', ownerId: 'same', field: 'conditions' }] }
    const idx = buildOutputIndex({ claims: [], disputes: [{ id: 'same' }], premises: [], interpretations: [] })
    const issues: { code: string }[] = []
    createContinuityTracker({ stage: 's', inputs: [item], rawLinks: [{ from: item.ref, relation: 'carried', to: ['@owner'] }], outputIndex: idx, resolved: new Set(), checkEvidence: () => true, issues } as never)
    expect(issues.map((i) => i.code)).toEqual(['continuity-target-unknown'])
  })
})
