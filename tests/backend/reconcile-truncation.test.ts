/**
 * reconcile-truncation.test.ts — directed-reconciliation under a small output cap (offline).
 * Fake fetch only: no network, no key (a placeholder string stands in), temp ledger and raw directory.
 * Covers: truthful failure when the reply is cut at max_tokens, metered single attempt, ledger accounting,
 * the compact "carryOver" reply (exact host copies, no fake success) and the frozen procedure text.
 */
import { describe, it, expect } from 'vitest'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDossier } from '../../backend/source-dossier.mjs'
import { createSemanticProvider } from '../../backend/semantic-provider.mjs'
import { reconcileReview } from '../../backend/directed-review.mjs'
import { loadProcedure } from '../../backend/global-reader.mjs'
import { withProviderLimits } from '../../backend/config.mjs'

const HAIKU = 'claude-haiku-5-5'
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
const challenge = {
  status: 'complete',
  procedure: { id: 'directed-challenge', version: '1' },
  disputes: [{ id: 'd-end', claimId: 'c-end', summary: 'Whether notice is owed elsewhere is unknown.', counterEvidence: [PAY] }],
  missingPremises: ['whether a separate notice policy exists'],
  issues: [],
  unverifiedDisputeIds: [],
}

function setup(maxOutputTokens = 8192) {
  const dir = mkdtempSync(join(tmpdir(), 'ht-reconcile-'))
  const ledgerPath = join(dir, 'spend-ledger.json')
  writeFileSync(ledgerPath, JSON.stringify({ ceilingUsd: 25, spentUsd: 0, reservedUsd: 0, calls: 0, updatedAt: null }), 'utf8')
  const rawDir = join(dir, 'raw')
  const requests: Array<{ max_tokens: number }> = []
  let next: () => unknown = () => { throw new Error('no reply queued') }
  const fetch = async (_url: string, init: { body: string }) => {
    requests.push(JSON.parse(init.body))
    const body = next()
    return { ok: true, status: 200, headers: { get: () => 'req_test' }, json: async () => body }
  }
  const cfg = withProviderLimits(
    { model: HAIKU, spendAuthorized: true, spendCeilingUsd: 25, hasAnthropicKey: true, getAnthropicKey: () => 'placeholder-not-a-key' },
    { HT_MAX_OUTPUT_TOKENS: String(maxOutputTokens) },
  )
  return {
    ledger: () => JSON.parse(readFileSync(ledgerPath, 'utf8')),
    requests,
    reply(body: unknown) { next = () => body },
    provider: () => createSemanticProvider(cfg, { ledgerPath, rawDir, fetch: fetch as never }),
  }
}

const message = (text: string, stop: string, input = 4000, output = 8192) => ({
  id: 'msg_test',
  model: HAIKU,
  stop_reason: stop,
  content: [{ type: 'text', text }],
  usage: { input_tokens: input, output_tokens: output, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
})

async function reconcile(provider: unknown) {
  return reconcileReview({ dossier, claims, challenge, provider: provider as never })
}

// A reply that carries everything unchanged by reference (compact).
const compactReply = {
  claims: [],
  disputes: [],
  missingPremises: [],
  resolutions: [],
  assessments: [],
  continuity: [],
  carryOver: { claims: ['c-pay', 'c-fee', 'c-end'], disputes: ['d-end'], missingPremises: true, assessments: true },
}

describe('reconciliation cut off at the output cap', () => {
  it('fails truthfully: no final reading, one metered attempt, booked at reported usage', async () => {
    const t = setup(8192)
    const partial = '{"claims":[{"id":"c-pay","assertion":"Invoices are due within ten days.","supportingEvidence":[{"documentId":"terms","vers'
    t.reply(message(partial, 'max_tokens'))
    const r = await reconcile(await t.provider())

    expect(r.status).toBe('failed')
    expect(r.claims).toEqual([])
    expect(r.providerCalls).toBe(1)
    expect(t.requests).toHaveLength(1) // never retried
    expect(t.requests[0].max_tokens).toBe(8192) // the configured cap is honored, never raised
    expect(r.issues.map((i: { code: string }) => i.code)).toContain('provider-error')
    expect(r.error).toMatchObject({ dispatched: true, code: 'output-truncated', truncated: true, stopReason: 'max_tokens', outputCapTokens: 8192 })
    expect(String(r.error.message)).toContain('8192')
    expect(String(r.error.message)).toContain('not retried')
    expect(r.assessmentCoverage).toMatchObject({ semanticCoverage: 'unavailable', unavailableReason: 'stage-failed', counts: { assessed: 0 } }) // never read as assessed

    // Cumulative ledger: reserved released, spend booked from reported usage (4000 in, 8192 out), one call.
    const l = t.ledger()
    expect(l.calls).toBe(1)
    expect(l.reservedUsd).toBe(0)
    expect(l.spentUsd).toBeCloseTo(4000 * 0.5e-6 + 8192 * 2.5e-6, 9)
    expect(r.providerAttempts?.[0].metadata.retention.bookingSaved).toBe(true)
    expect(r.providerAttempts?.[0].metadata.outcomeKnown).toBe(true)
  })

  it('a length stop that happens to parse is partial and truncated, never complete', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify(compactReply), 'max_tokens'))
    const r = await reconcile(await t.provider())
    expect(r.status).toBe('partial')
    expect(r.truncated).toBe(true)
    expect(r.issues.map((i: { code: string }) => i.code)).toContain('truncated')
  })

  it('the unrepaired full-size path still reports dropped items as issues (partial, not complete)', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify({ claims: [], disputes: [], missingPremises: [], resolutions: [], assessments: [], continuity: [] }), 'end_turn', 4000, 40))
    const r = await reconcile(await t.provider())
    expect(r.status).toBe('partial')
    expect(r.issues.map((i: { code: string }) => i.code)).toContain('claim-dropped')
    expect(r.claims.map((c: { id: string }) => c.id).sort()).toEqual(['c-end', 'c-fee', 'c-pay'])
  })
})

describe('compact reply with carryOver', () => {
  it('keeps exact host copies, re-verifies their spans and records what was carried', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify(compactReply), 'end_turn', 4000, 120))
    const r = await reconcile(await t.provider())
    const codes = r.issues.map((i: { code: string }) => i.code)

    expect(codes).not.toContain('claim-dropped')
    expect(codes).not.toContain('dispute-dropped')
    expect(codes).not.toContain('missing-premise-unlinked')
    expect(r.claims).toHaveLength(3)
    for (const c of r.claims) {
      const original = claims.find((x) => x.id === c.id)!
      expect(c.supportingEvidence).toEqual(original.supportingEvidence) // exact citations, byte for byte
      for (const s of c.supportingEvidence) expect(TEXT.slice(s.start, s.end)).toBe(s.literal)
      expect(c.retainedFromInput).toBe(true)
      expect(c.carriedByReference).toBe(true)
    }
    expect(r.unverifiedClaimIds).toEqual([])
    expect(r.disputes.map((d: { id: string }) => d.id)).toEqual(['d-end'])
    expect(r.disputes[0].carriedByReference).toBe(true)
    expect(r.missingPremises.length).toBeGreaterThan(0)
    expect(r.carryOver.hostCopied.claims.sort()).toEqual(['c-end', 'c-fee', 'c-pay'])
    expect(r.carryOver.hostCopied.disputes).toEqual(['d-end'])
    expect(r.carryOver.attribution).toEqual({ producer: 'model', stage: 'directed-reconciliation' })
    expect(r.extra.carryOver).toBeUndefined()
    // One attempt, tiny output: booked from reported usage.
    expect(t.requests).toHaveLength(1)
    expect(t.ledger().calls).toBe(1)
    expect(t.ledger().spentUsd).toBeCloseTo(4000 * 0.5e-6 + 120 * 2.5e-6, 9)
  })

  it('reports an id that was never supplied and carries nothing for it', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify({ ...compactReply, carryOver: { claims: ['c-pay', 'c-ghost'], disputes: ['d-end'], missingPremises: true } }), 'end_turn', 4000, 100))
    const r = await reconcile(await t.provider())
    const codes = r.issues.map((i: { code: string }) => i.code)
    expect(r.status).toBe('partial')
    expect(codes).toContain('carry-over-unknown-id')
    expect(r.carryOver.hostCopied.claims).toEqual(['c-pay'])
    // The two claims that were NOT carried are retained the old way, with their issue.
    expect(codes.filter((c: string) => c === 'claim-dropped')).toHaveLength(2)
    expect(r.claims.map((c: { id: string }) => c.id).sort()).toEqual(['c-end', 'c-fee', 'c-pay'])
  })

  it('a malformed carryOver carries nothing and the host retains with issues', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify({ ...compactReply, carryOver: { claims: 'all' } }), 'end_turn', 4000, 100))
    const r = await reconcile(await t.provider())
    const codes = r.issues.map((i: { code: string }) => i.code)
    expect(r.status).toBe('partial')
    expect(codes).toContain('carry-over-malformed')
    expect(codes).toContain('claim-dropped')
    expect(r.claims).toHaveLength(3)
    expect(r.claims.every((c: { carriedByReference?: boolean }) => c.carriedByReference !== true)).toBe(true)
  })

  it('a carried claim that is also retired by a sourced resolution stays retired and is reported', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify({
      ...compactReply,
      resolutions: [{ targetId: 'c-fee', note: 'The text states the fee plainly.', evidence: [FEE] }],
    }), 'end_turn', 4000, 150))
    const r = await reconcile(await t.provider())
    expect(r.issues.map((i: { code: string }) => i.code)).toContain('carry-over-conflicts-resolution')
    expect(r.claims.map((c: { id: string }) => c.id).sort()).toEqual(['c-end', 'c-pay'])
  })

  it('a carried item cannot smuggle new text: the host copy ignores anything the model sends in carryOver', async () => {
    const t = setup(8192)
    t.reply(message(JSON.stringify({
      ...compactReply,
      carryOver: { ...compactReply.carryOver, claims: ['c-pay'], assertions: { 'c-pay': 'Invoices are never due.' } },
    }), 'end_turn', 4000, 100))
    const r = await reconcile(await t.provider())
    expect(r.issues.map((i: { code: string }) => i.code)).toContain('carry-over-malformed')
    const pay = r.claims.find((c: { id: string }) => c.id === 'c-pay')
    expect(pay.assertion).toBe('Invoices are due within ten days.')
  })
  it('a carried assessment is the host copy of the challenger entry, marked, with no drop issue', async () => {
    const assessed = {
      targetKind: 'claim', targetId: 'c-pay', verdict: 'source-supported', explanation: 'The sentence states the term.',
      evidence: [PAY], counterEvidence: [], conditions: [], alternativeReadings: [], missingPremises: [],
    }
    const withAssessment = { ...challenge, assessments: [assessed] }
    const run = async (carryAssessments: boolean) => {
      const t = setup(8192)
      t.reply(message(JSON.stringify({ ...compactReply, carryOver: { ...compactReply.carryOver, assessments: carryAssessments ? true : undefined } }), 'end_turn', 4000, 100))
      return reconcileReview({ dossier, claims, challenge: withAssessment, provider: (await t.provider()) as never })
    }
    const carried = await run(true)
    expect(carried.issues.map((i: { code: string }) => i.code)).not.toContain('assessment-dropped')
    const a = carried.assessments.find((x: { targetId: string }) => x.targetId === 'c-pay')
    expect(a).toMatchObject({ verdict: 'source-supported', retainedFromInput: true, carriedByReference: true, evidence: [PAY] })
    expect(carried.carryOver.hostCopied.assessments).toEqual([{ targetKind: 'claim', targetId: 'c-pay' }])

    const notCarried = await run(false)
    expect(notCarried.issues.map((i: { code: string }) => i.code)).toContain('assessment-dropped')
    expect(notCarried.status).toBe('partial')
  })

  it('is much smaller than re-emitting the same items in full', () => {
    const full = JSON.stringify({ claims, disputes: challenge.disputes, missingPremises: challenge.missingPremises, resolutions: [], assessments: [], continuity: [] })
    expect(JSON.stringify(compactReply).length).toBeLessThan(full.length / 2)
  })
})

describe('frozen reconciliation procedure', () => {
  it('asks for a bounded reply and names carryOver; the version moved with the text', async () => {
    const loaded = await loadProcedure(new URL('../../backend/procedures/reconciliation.v1.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
    expect(loaded.ok).toBe(true)
    expect(loaded.meta.id).toBe('directed-reconciliation')
    expect(loaded.meta.version).toBe('1.15')
    const text = loaded.procedure.instructions
    expect(text).toContain('Compact reply.')
    expect(text).toContain('"carryOver"')
    expect(text).toContain('under about 14,000 characters')
    expect(text).toContain('Never shorten a quotation')
    expect(text).toContain('"continuity":[],"carryOver":{}}')
  })
})
