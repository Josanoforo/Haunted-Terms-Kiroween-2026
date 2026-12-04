/**
 * evidence-refs.test.ts — compact, host-verified citations (offline, synthetic text only).
 * A locator or a reference is completed by the host only when that is unambiguous; everything else stays exactly
 * as the model wrote it and is reported, so an incomplete stage is never marked complete.
 */
import { describe, it, expect } from 'vitest'
import { createDossier, resolveSpan } from '../../backend/source-dossier.mjs'
import { buildEvidenceCatalog, normalizeEvidenceRefs } from '../../backend/evidence-refs.mjs'
import { runSpecialist } from '../../backend/directed-review.mjs'

const BASE =
  'The tenant pays a 30 euro deposit on arrival. The deposit is returned after checkout. A late return keeps the deposit. The tenant pays a 30 euro deposit on arrival.'
const NOTE = 'Pets are welcome on request. Ask the office.'
const dossier = createDossier({
  documents: [
    { id: 'base', title: 'Base', text: BASE, version: 'v1' },
    { id: 'note', title: 'Note', text: NOTE, version: 'v1' },
  ],
})
const [base, note] = dossier.documents

const full = (literal: string, doc = base, text = BASE) => {
  const start = text.indexOf(literal)
  return { documentId: doc.id, version: doc.version, hash: doc.hash, start, end: start + literal.length, literal }
}
const norm = (output: unknown, catalog?: Map<string, object[]>) => normalizeEvidenceRefs(dossier, output, { catalog })

describe('locator {documentId, literal}', () => {
  it('fills version, hash and offsets when the literal occurs exactly once', () => {
    const r = norm({ claims: [{ id: 'c1', assertion: 'a', supportingEvidence: [{ documentId: 'base', literal: 'A late return keeps the deposit.' }] }] })
    const span = (r.output as any).claims[0].supportingEvidence[0]
    expect(span).toEqual(full('A late return keeps the deposit.'))
    expect(resolveSpan(dossier, span).status).toBe('resolved')
    expect(r.record?.located).toEqual([{ path: '$.claims[0].supportingEvidence[0]', documentId: 'base', start: span.start, end: span.end, reason: 'offsets-absent' }])
    expect(r.issues).toEqual([])
  })

  it('finds the document when none is named and the text is unique in the dossier', () => {
    const r = norm({ evidence: [{ literal: 'Pets are welcome on request.' }] })
    expect((r.output as any).evidence[0]).toEqual(full('Pets are welcome on request.', note, NOTE))
  })

  it('corrects wrong offsets of an exact literal and says so', () => {
    const wrong = { ...full('The deposit is returned after checkout.'), start: 3, end: 10 }
    const r = norm({ claims: [{ id: 'c', assertion: 'a', supportingEvidence: [wrong] }] })
    expect((r.output as any).claims[0].supportingEvidence[0]).toEqual(full('The deposit is returned after checkout.'))
    expect(r.record?.located[0].reason).toBe('offsets-corrected')
  })

  it('works inside nested evidence lists (conditions, alternatives, continuity)', () => {
    const lit = 'Ask the office.'
    const r = norm({ continuity: [{ evidence: [{ documentId: 'note', literal: lit }] }], interpretations: [{ alternativeReadings: [{ evidence: [{ documentId: 'note', literal: lit }] }] }] })
    expect((r.output as any).continuity[0].evidence[0]).toEqual(full(lit, note, NOTE))
    expect((r.output as any).interpretations[0].alternativeReadings[0].evidence[0]).toEqual(full(lit, note, NOTE))
  })

  it('does not choose among several occurrences and reports it', () => {
    const entry = { documentId: 'base', literal: 'The tenant pays a 30 euro deposit on arrival.' }
    const r = norm({ claims: [{ id: 'c', assertion: 'a', supportingEvidence: [entry] }] })
    expect((r.output as any).claims[0].supportingEvidence[0]).toEqual(entry)
    expect(r.issues.map((i) => i.code)).toEqual(['evidence-locator-ambiguous'])
    expect(r.record?.unresolved[0].code).toBe('evidence-locator-ambiguous')
  })

  it('leaves a placeholder, an absent text and a stale version exactly as given', () => {
    const placeholder = { documentId: 'base', version: base.version, hash: base.hash, start: 0, end: 0, literal: '', note: 'placeholder' }
    const absent = { documentId: 'base', literal: 'This sentence is not in the source.' }
    const stale = { ...full('Pets are welcome on request.', note, NOTE), version: 'v0' }
    const r = norm({ evidence: [placeholder, absent, stale] })
    expect((r.output as any).evidence).toEqual([placeholder, absent, stale])
    expect(r.record?.unresolved.map((u) => u.code)).toEqual(['evidence-literal-empty', 'evidence-literal-not-found'])
    expect(r.issues).toEqual([])
  })

  it('never touches an entry that already resolves, page evidence or text that is not an evidence list', () => {
    const ok = full('Ask the office.', note, NOTE)
    const page = { kind: 'page-evidence', documentId: 'note', page: 1, observation: 'x' }
    const input = { claims: [{ id: 'c', assertion: 'literal: Ask the office.', supportingEvidence: [ok, page] }], summary: { literal: 'Ask the office.' } }
    const r = norm(input)
    expect(r.output).toEqual(input)
    expect(r.record).toBeNull()
  })

  it('keeps a __proto__ key as data', () => {
    const r = norm(JSON.parse('{"claims":[],"__proto__":{"evidence":[{"literal":"Ask the office."}]}}'))
    expect(Object.getPrototypeOf(r.output)).toBe(Object.prototype)
    expect(Object.keys(r.output as object)).toContain('__proto__')
  })
})

describe('{ref} to a span the host supplied', () => {
  const input = {
    candidates: [{ candidateId: 'cand:1', ruleRef: 'g::c1', passage: full('The deposit is returned after checkout.') }],
    propositions: [{ ref: 'g::c1', evidence: [{ status: 'resolved', kind: 'span', ...full('A late return keeps the deposit.') }, { status: 'unavailable', reason: 'x' }] }],
  }
  const catalog = buildEvidenceCatalog(input)

  it('expands a candidate id and a proposition ref to the exact verified spans', () => {
    const r = norm({ relations: [{ rule: { evidence: [{ ref: 'g::c1' }] }, counterpart: { evidence: [{ ref: 'cand:1' }] } }] }, catalog)
    const rel = (r.output as any).relations[0]
    expect(rel.rule.evidence).toEqual([full('A late return keeps the deposit.')])
    expect(rel.counterpart.evidence).toEqual([full('The deposit is returned after checkout.')])
    expect(r.record?.expanded.map((e) => e.ref)).toEqual(['g::c1', 'cand:1'])
  })

  it('reports a ref nobody supplied and keeps the entry', () => {
    const r = norm({ evidence: [{ ref: 'cand:99' }] }, catalog)
    expect((r.output as any).evidence).toEqual([{ ref: 'cand:99' }])
    expect(r.issues.map((i) => i.code)).toEqual(['evidence-ref-unknown'])
  })

  it('does not accept a ref when no catalog exists (claims stages)', () => {
    const r = norm({ evidence: [{ ref: 'cand:1' }] })
    expect(r.issues.map((i) => i.code)).toEqual(['evidence-ref-unknown'])
  })
})

describe('specialist stage with compact citations', () => {
  const provider = (claims: unknown[]) => async () => ({
    kind: 'final',
    output: { claims, missingPremises: [], investigation: { status: 'resolved', summary: 's', examinedSources: ['base'] } },
  })
  const task = { id: 't1', kind: 'specialist', question: 'q', sourceFocus: ['base'] }

  it('is complete when every citation is a unique locator', async () => {
    const r = await runSpecialist({ dossier, task, provider: provider([{ id: 'c1', assertion: 'Deposit returned.', supportingEvidence: [{ documentId: 'base', literal: 'The deposit is returned after checkout.' }] }]) as never })
    expect(r.status).toBe('complete')
    expect(r.verifiedClaimIds).toEqual(['c1'])
    expect(r.claims[0].supportingEvidence[0]).toEqual(full('The deposit is returned after checkout.'))
    expect(r.evidenceReferences?.located).toHaveLength(1)
  })

  it('stays partial and keeps the claim when its citation is a placeholder', async () => {
    const placeholder = { documentId: 'base', version: base.version, hash: base.hash, start: 0, end: 0, literal: '', note: 'placeholder' }
    const r = await runSpecialist({ dossier, task, provider: provider([{ id: 'c1', assertion: 'Deposit returned.', supportingEvidence: [placeholder] }]) as never })
    expect(r.status).toBe('partial')
    expect(r.unverifiedClaimIds).toEqual(['c1'])
    expect(r.claims).toHaveLength(1)
    expect(r.claims[0].supportingEvidence[0]).toEqual(placeholder)
    expect(r.issues.map((i: { code: string }) => i.code)).toContain('claim-invalid')
  })

  it('stays partial when the locator is ambiguous', async () => {
    const r = await runSpecialist({ dossier, task, provider: provider([{ id: 'c1', assertion: 'Deposit.', supportingEvidence: [{ documentId: 'base', literal: 'The tenant pays a 30 euro deposit on arrival.' }] }]) as never })
    expect(r.status).toBe('partial')
    expect(r.issues.map((i: { code: string }) => i.code)).toEqual(expect.arrayContaining(['evidence-locator-ambiguous', 'claim-invalid']))
  })
})
