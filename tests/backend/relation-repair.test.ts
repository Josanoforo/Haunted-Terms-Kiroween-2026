/**
 * relation-repair.test.ts — the single bounded correction of a structurally invalid relation reply (offline,
 * synthetic lease, scripted providers). The first reply reproduces the real class of failure: every candidate
 * accounted for, one candidate named but cited from another passage, and two incompatible verdicts over the same two
 * passages. The correction may fix it; it may never turn it into a complete result by repeating the contradiction.
 */
import { describe, it, expect } from 'vitest'
import { runRelationReview, RELATION_REPAIR_INPUT_NAME } from '../../backend/relation-review.mjs'
import { dossier, FEE, WAIVER, LATE, CREDIT, CODE, LEASE, ADDENDUM } from './helpers/lease'

const span = (l: { documentId: string; literal: string }) => {
  const doc = dossier.documents.find((d) => d.id === l.documentId)!
  const text = l.documentId === 'src-1' ? LEASE : ADDENDUM
  const start = text.indexOf(l.literal)
  return { documentId: l.documentId, version: doc.version, hash: doc.hash, start, end: start + l.literal.length, literal: l.literal }
}
const passages: Record<string, { documentId: string; literal: string }> = { c1: WAIVER, c2: LATE, c3: CREDIT, c4: CODE }
const input: any = {
  policy: 'ht-relations/2',
  propositions: [{ ref: 'p1', evidence: [{ status: 'resolved', kind: 'span', ...span(FEE) }], counterEvidence: [] }],
  candidates: Object.entries(passages).map(([candidateId, p]) => ({ candidateId, ruleRef: 'p1', passage: span(p) })),
}

type Opts = { id: string; cand: string; cites?: string; kind?: string; verdict?: string }
const rel = ({ id, cand, cites = cand, kind = 'uncertain', verdict = 'unclear' }: Opts) => ({
  id,
  candidateIds: [cand],
  relation: kind,
  rule: { propositionRef: 'p1', statement: 'Fee rule.', evidence: [{ ref: 'p1' }] },
  counterpart: { statement: 'Candidate passage.', evidence: [{ ref: cites }] },
  scope: { verdict, explanation: 'Scope as the sources show it.', evidence: [] },
  explanation: 'Reason.',
  ...(kind === 'uncertain' ? { abstention: { reason: 'The sources do not settle it.' } } : {}),
})

// What the production reply looked like: all four candidates "accounted", r2 names c2 but cites c3's passage (c3 is
// then unaccounted), r3 and r4 give two kinds over the same two passages (c4).
const firstReply = () => ({
  relations: [
    rel({ id: 'r1', cand: 'c1', kind: 'exception', verdict: 'same' }),
    rel({ id: 'r2', cand: 'c2', cites: 'c3', kind: 'different-scope', verdict: 'different' }),
    rel({ id: 'r3', cand: 'c4', kind: 'exception', verdict: 'same' }),
    rel({ id: 'r4', cand: 'c4', kind: 'unrelated', verdict: 'different' }),
  ],
  coverage: { skipped: [] },
  missingPremises: [],
})
const goodRepair = () => ({
  relations: [
    rel({ id: 'n2', cand: 'c2' }),
    rel({ id: 'n3', cand: 'c3', kind: 'different-scope', verdict: 'different' }),
    rel({ id: 'n4', cand: 'c4' }),
  ],
  coverage: { skipped: [] },
  missingPremises: [],
})

const meta = { outcomeKnown: true, stopReason: 'end_turn', usage: { input_tokens: 10, output_tokens: 5 } }
function script(replies: (object | ((req: any) => object))[]) {
  const requests: any[] = []
  const provider = async (req: any) => {
    requests.push(req)
    const r = replies[requests.length - 1]
    if (r === undefined) throw new Error('unscripted call')
    return typeof r === 'function' ? r(req) : r
  }
  return { provider: provider as never, requests }
}
const final = (output: unknown, extra: object = {}) => ({ kind: 'final', output, ...meta, ...extra })
const run = (provider: never, extra: object = {}) => runRelationReview({ dossier, provider, input, ...extra } as never) as Promise<any>
const codes = (r: any) => r.issues.map((i: { code: string }) => i.code)

describe('relation correction: the real failure class', () => {
  it('first reply alone is partial with the three failures (control, no repair allowed)', async () => {
    const { provider, requests } = script([final(firstReply())])
    const r = await run(provider, { allowRepair: false })
    expect(requests).toHaveLength(1)
    expect(r.status).toBe('partial')
    expect(codes(r)).toEqual(expect.arrayContaining(['relation-candidate-not-consumed', 'relation-conflict', 'relation-candidates-unaccounted']))
    expect(r.relationRepair).toBeUndefined()
  })

  it('asks once, keeps the valid relation, validates the merge exactly and ends complete', async () => {
    const { provider, requests } = script([final(firstReply()), final(goodRepair())])
    const r = await run(provider)
    expect(requests).toHaveLength(2)
    expect(r.procedure.version).toBe('1.3')
    expect(r.status).toBe('complete')
    expect(r.issues).toEqual([])
    expect(r.relations.map((x: any) => x.id)).toEqual(['r1', 'n2', 'n3', 'n4'])
    expect(r.relationCoverage.state).toBe('all-accounted')
    expect(r.relationCoverage.judged).toEqual(['c1', 'c2', 'c3', 'c4'])
    // first diagnostics are retained
    const rr = r.relationRepair
    expect(rr.outcome).toBe('repaired')
    expect(rr.trigger).toEqual(expect.arrayContaining(['relation-conflict', 'relation-candidate-not-consumed', 'relation-candidates-unaccounted']))
    expect(rr.initial.issues.map((i: any) => i.code)).toEqual(expect.arrayContaining(['relation-conflict']))
    expect(rr.initial.relations.filter((x: any) => x.conflictsWith).map((x: any) => x.id)).toEqual(['r3', 'r4'])
    expect(rr.request).toMatchObject({ address: ['c2', 'c3', 'c4'], kept: ['r1'] })
  })

  it('sends compact feedback (exact ids, allowed refs) on the same procedure, sources and candidates, with no tool rounds', async () => {
    const { provider, requests } = script([final(firstReply()), final(goodRepair())])
    await run(provider)
    const [a, b] = requests
    const proc = (q: any) => q.messages.find((m: any) => m.kind === 'procedure')
    expect(proc(b)).toEqual(proc(a))
    expect(b.messages.filter((m: any) => m.kind === 'source')).toEqual(a.messages.filter((m: any) => m.kind === 'source'))
    const inputs = b.messages.filter((m: any) => m.kind === 'stage_input')
    expect(inputs.map((m: any) => m.name)).toEqual(['relation_candidates', RELATION_REPAIR_INPUT_NAME])
    expect(inputs[0].value).toEqual(a.messages.find((m: any) => m.kind === 'stage_input').value)
    const fb = inputs[1].value
    expect(fb.problems.unaccounted).toEqual(['c2', 'c3'])
    expect(fb.problems.notConsumed).toEqual([{ relation: 'r2', candidate: 'c2', counterpart: 'does-not-overlap-candidate-passage', rule: 'overlaps-asking-proposition' }])
    expect(fb.problems.conflicts).toEqual([{ relations: ['r3', 'r4'], kinds: ['exception', 'unrelated'], candidates: ['c4'] }])
    expect(fb.address).toEqual([['c2', 'p1'], ['c3', 'p1'], ['c4', 'p1']])
    expect(fb.settled).toEqual(['c1'])
    expect(fb.usedRelationIds).toEqual(['r1'])
    expect(JSON.stringify(fb).length).toBeLessThan(1200) // evidence and prose of the first reply are not echoed
    expect(JSON.stringify(fb)).not.toContain('Fee rule.')
    // a correction cannot use tools: the host would not execute them
    expect(b.messages.some((m: any) => m.kind === 'assistant_tool_calls')).toBe(false)
  })

  it('aggregates both paid attempts and their usage, numbered in order', async () => {
    const { provider } = script([final(firstReply()), final(goodRepair())])
    const r = await run(provider)
    expect(r.providerCalls).toBe(2)
    expect(r.providerAttempts.map((a: any) => a.attempt)).toEqual([1, 2])
    expect(r.providerAttempts.map((a: any) => a.metadata.usage)).toEqual([meta.usage, meta.usage])
    expect(r.relationRepair.calls).toBe(1)
  })

  it('a correction that repeats the contradiction is still partial, never complete', async () => {
    const again = { ...goodRepair(), relations: [rel({ id: 'n4a', cand: 'c4', kind: 'exception', verdict: 'same' }), rel({ id: 'n4b', cand: 'c4', kind: 'unrelated', verdict: 'different' }), rel({ id: 'n2', cand: 'c2' }), rel({ id: 'n3', cand: 'c3' })] }
    const { provider, requests } = script([final(firstReply()), final(again), final(goodRepair())])
    const r = await run(provider)
    expect(requests).toHaveLength(2) // exactly one correction
    expect(r.status).toBe('partial')
    expect(codes(r)).toContain('relation-conflict')
    expect(r.relationRepair.outcome).toBe('still-invalid')
    expect(r.relationCoverage.state).toBe('all-accounted')
  })

  it('does not accept a candidate counted twice or left unaddressed', async () => {
    const dbl = { relations: [rel({ id: 'n1', cand: 'c1', kind: 'unrelated', verdict: 'different' }), rel({ id: 'n2', cand: 'c2' })], coverage: { skipped: [] } }
    const { provider } = script([final(firstReply()), final(dbl)])
    const r = await run(provider)
    expect(r.status).toBe('partial')
    expect(codes(r)).toEqual(expect.arrayContaining(['relation-repair-double-counted', 'relation-repair-not-addressed', 'relation-candidates-unaccounted']))
  })

  it('accepts a reasoned skip for an affected candidate and drops the prior skip of an addressed one', async () => {
    const first = { ...firstReply(), coverage: { skipped: [{ candidateId: 'c3', reason: 'first reply skip' }] } }
    const fix = { relations: [rel({ id: 'n2', cand: 'c2' }), rel({ id: 'n3', cand: 'c3' }), rel({ id: 'n4', cand: 'c4' })], coverage: { skipped: [] } }
    const { provider } = script([final(first), final(fix)])
    const r = await run(provider)
    expect(r.status).toBe('complete')
    expect(r.relationCoverage.skipped).toEqual([])
    const skipFix = { relations: [rel({ id: 'n2', cand: 'c2' }), rel({ id: 'n4', cand: 'c4' })], coverage: { skipped: [{ candidateId: 'c3', reason: 'Credit passage is a separate benefit.' }] } }
    const { provider: p2 } = script([final(firstReply()), final(skipFix)])
    const r2 = await run(p2)
    expect(r2.status).toBe('complete')
    expect(r2.relationCoverage.skipped).toEqual([{ candidateId: 'c3', reason: 'Credit passage is a separate benefit.' }])
  })

  it('a malformed correction is reported and never complete', async () => {
    const { provider } = script([final(firstReply()), final({ relations: 'none', coverage: { skipped: [] } })])
    const r = await run(provider)
    expect(r.status).toBe('partial')
    expect(codes(r)).toContain('relations-malformed')
  })
})

describe('relation correction: when it must NOT ask', () => {
  const okFirst = () => ({
    relations: [rel({ id: 'a', cand: 'c1' }), rel({ id: 'b', cand: 'c2' }), rel({ id: 'c', cand: 'c3' }), rel({ id: 'd', cand: 'c4' })],
    coverage: { skipped: [] },
    missingPremises: [],
  })

  it('a valid reply is complete after one call', async () => {
    const { provider, requests } = script([final(okFirst())])
    const r = await run(provider)
    expect(requests).toHaveLength(1)
    expect(r.status).toBe('complete')
    expect(r.relationRepair).toBeUndefined()
    expect(r.providerCalls).toBe(1)
  })

  it('an unknown outcome or unbooked spend is never asked again', async () => {
    for (const flag of [{ outcomeKnown: false }, { retention: { bookingSaved: false } }, { outcome: 'unknown' }]) {
      const { provider, requests } = script([final(firstReply(), flag), final(goodRepair())])
      const r = await run(provider)
      expect(requests).toHaveLength(1)
      expect(r.status).toBe('partial')
      expect(r.relationRepair).toBeUndefined()
    }
  })

  it('a truncated or non end_turn reply is never asked again', async () => {
    for (const flag of [{ stopReason: 'max_tokens' }, { truncated: true }, { stopReason: 'length' }]) {
      const { provider, requests } = script([final(firstReply(), flag), final(goodRepair())])
      const r = await run(provider)
      expect(requests).toHaveLength(1)
      expect(r.relationRepair).toBeUndefined()
      expect(r.status).toBe('partial')
    }
  })

  it('other structural problems (an unresolved citation) are not corrected', async () => {
    const bad = firstReply()
    ;(bad.relations[0] as any).counterpart.evidence = [{ documentId: 'src-1', literal: 'text that is not in the source' }]
    const { provider, requests } = script([final(bad), final(goodRepair())])
    const r = await run(provider)
    expect(requests).toHaveLength(1)
    expect(r.relationRepair).toBeUndefined()
    expect(r.status).toBe('partial')
  })

  it('a cancelled signal, a provider error and a missing input never reach a second call', async () => {
    const ac = new AbortController()
    ac.abort()
    const a = script([final(firstReply())])
    const ra = await run(a.provider, { signal: ac.signal })
    expect(a.requests).toHaveLength(0)
    expect(ra.status).toBe('incomplete')
    const e = script([{ kind: 'error', code: 'rate-limited', outcomeKnown: true }, final(goodRepair())])
    const re = await run(e.provider)
    expect(e.requests).toHaveLength(1)
    expect(re.status).toBe('failed')
    const n = script([final(firstReply())])
    const rn = await runRelationReview({ dossier, provider: n.provider, input: { ...input, candidates: [] } } as never)
    expect(n.requests).toHaveLength(0)
    expect(rn.status).toBe('failed')
  })

  it('cancellation after the first reply stops the correction', async () => {
    const ac = new AbortController()
    const requests: any[] = []
    const provider = async (req: any) => {
      requests.push(req)
      ac.abort()
      return final(firstReply())
    }
    const r: any = await run(provider as never, { signal: ac.signal })
    expect(requests).toHaveLength(1)
    expect(r.relationRepair).toBeUndefined()
    expect(r.status).toBe('partial')
  })
})

describe('relation correction: failure of the correction itself', () => {
  it('a known refusal (budget) keeps the first reply as partial, with the first diagnostics, and does not retry', async () => {
    const { provider, requests } = script([final(firstReply()), { kind: 'error', code: 'budget-exceeded', outcomeKnown: true }, final(goodRepair())])
    const r = await run(provider)
    expect(requests).toHaveLength(2)
    expect(r.status).toBe('partial')
    expect(codes(r)).toContain('relation-conflict')
    expect(r.relationRepair).toMatchObject({ attempted: true, outcome: 'not-repaired' })
    expect(r.providerCalls).toBe(2)
    expect(r.providerAttempts).toHaveLength(2)
  })

  it('an unknown outcome of the correction fails the stage so the engine treats it as unknown', async () => {
    const { provider, requests } = script([final(firstReply()), () => { throw new Error('socket closed') }, final(goodRepair())])
    const r = await run(provider)
    expect(requests).toHaveLength(2)
    expect(r.status).toBe('failed')
    expect(codes(r)).toEqual(['provider-error'])
    expect(r.error).toMatchObject({ dispatched: true })
    expect(r.relationRepair).toMatchObject({ outcome: 'failed', reason: 'provider-error' })
  })

  it('a tool request in the correction is not executed and not retried', async () => {
    const { provider, requests } = script([final(firstReply()), { kind: 'tool_calls', calls: [{ id: 't1', name: 'search', input: { query: 'fee' } }], ...meta }, final(goodRepair())])
    const r = await run(provider)
    expect(requests).toHaveLength(2)
    expect(r.status).toBe('partial')
    expect(r.relationRepair.outcome).toBe('not-repaired')
    expect(r.toolTranscript).toEqual([])
  })

  it('a truncated correction is not used', async () => {
    const { provider } = script([final(firstReply()), final(goodRepair(), { stopReason: 'max_tokens' })])
    const r = await run(provider)
    expect(r.status).toBe('partial')
    expect(r.relationRepair).toMatchObject({ outcome: 'not-repaired', reason: 'truncated' })
    expect(codes(r)).toContain('relation-conflict')
  })
})
