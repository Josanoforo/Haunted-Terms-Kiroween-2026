/**
 * compact-omitted-arrays.test.ts — reconcile reply that omits disputes / missingPremises and carries them via carryOver (offline).
 * Regression for the retained Bellrush reconcile reply. A scripted provider returns the output; no network, no key.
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

const dFee = { id: 'd-fee', claimId: 'c-fee', status: 'unresolved', summary: 'Rate base may be defined elsewhere.', counterEvidence: [FEE] }
const carryClaims = { claims: ['c-pay', 'c-fee', 'c-end'], assessments: true }
const compactOut = (carryOver: Record<string, unknown>) => ({ claims: [], resolutions: [], assessments: [], continuity: [], carryOver: { ...carryClaims, ...carryOver } })

describe('omitted disputes / missingPremises with matching carryOver', () => {
  it('reconstructs every carried dispute and premise from host history and completes', async () => {
    const r = await run(compactOut({ disputes: ['d-end', 'd-fee'], missingPremises: true }), [dEnd, dFee])
    expect(codes(r)).not.toContain('disputes-malformed')
    expect(codes(r)).not.toContain('missing-premises-malformed')
    expect(r.status).toBe('complete')
    expect(r.disputes.map((d: { id: string }) => d.id).sort()).toEqual(['d-end', 'd-fee'])
    for (const d of r.disputes) expect(d).toMatchObject({ retainedFromInput: true, carriedByReference: true })
    expect(r.disputes.find((d: { id: string }) => d.id === 'd-end').counterEvidence).toEqual(dEnd.counterEvidence)
    expect(r.missingPremises).toEqual(['rate base is not stated'])
    expect(r.unverifiedDisputeIds).toEqual([])
  })

  it('accepts an explicit premise key list that names each earlier premise', async () => {
    const r = await run(compactOut({ disputes: ['d-end'], missingPremises: ['rate base is not stated'] }))
    expect(r.status).toBe('complete')
    expect(r.missingPremises).toEqual(['rate base is not stated'])
  })

  it('does not fake completion when a dispute is left out of carryOver', async () => {
    const r = await run(compactOut({ disputes: ['d-end'], missingPremises: true }), [dEnd, dFee])
    expect(codes(r)).toContain('dispute-dropped')
    expect(r.status).not.toBe('complete')
    expect(r.disputes.map((d: { id: string }) => d.id).sort()).toEqual(['d-end', 'd-fee'])
  })

  it('preserves earlier missing premises when carryOver omits them', async () => {
    const r = await run(compactOut({ disputes: ['d-end'] }))
    expect(codes(r)).toContain('missing-premises-malformed')
    expect(r.status).not.toBe('complete')
  })

  it.each([
    ['unknown id', { disputes: ['d-end', 'd-nope'], missingPremises: true }],
    ['near id', { disputes: [' d-end'], missingPremises: true }],
    ['duplicate id', { disputes: ['d-end', 'd-end'], missingPremises: true }],
    ['non-array', { disputes: 'd-end', missingPremises: true }],
    ['missing carry field', { missingPremises: true }],
  ])('keeps disputes-malformed for %s', async (_label, carry) => {
    const r = await run(compactOut(carry))
    expect(codes(r)).toContain('disputes-malformed')
    expect(r.status).not.toBe('complete')
  })

  it('rejects a carried dispute whose supplied input failed validation', async () => {
    const r = await run(compactOut({ disputes: ['d-bad'], missingPremises: true }), [dBadSpan])
    expect(codes(r)).toContain('disputes-malformed')
    expect(r.status).not.toBe('complete')
  })

  it('rejects an unknown premise key and a malformed premise carry', async () => {
    for (const mp of [['rate base is not stated', 'invented premise'], 'all', null]) {
      const r = await run(compactOut({ disputes: ['d-end'], missingPremises: mp }))
      expect(codes(r)).toContain('missing-premises-malformed')
      expect(r.status).not.toBe('complete')
    }
  })

  it('still rejects null arrays even with a matching carryOver', async () => {
    const r = await run({ ...compactOut({ disputes: ['d-end'], missingPremises: true }), disputes: null, missingPremises: null })
    expect(codes(r)).toContain('disputes-malformed')
    expect(codes(r)).toContain('missing-premises-malformed')
    expect(r.status).not.toBe('complete')
  })
})