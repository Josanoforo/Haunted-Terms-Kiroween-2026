/**
 * guide-flow.test.ts — a realistic end-to-end review through the REAL engine with a scripted offline provider
 * (no network, no key, temp directory). The synthetic contract is a small rental lease plus a recall addendum:
 * a one-time fee waiver, a deadline that two sentences key to different events, and an addendum that adds
 * conditions without saying how it relates to the lease.
 *
 * It reproduces the failure classes that kept an earlier guide from becoming usable and checks that each one is
 * now handled structurally, and that the retained job passes the reader's own "usable final guide" reading
 * (job completed, completed final reconciliation, no stage reporting less than complete):
 *   - citations given as a verbatim literal only (compact locators) instead of hand-copied offsets,
 *   - a dispute about an interpretation (its own id namespace),
 *   - a reworded obligation linked with the compact "@owner" target and an obligation declared still open,
 *   - relations that cite candidate passages and propositions by reference, with every candidate accounted for.
 * The invalid counterpart of each case lives in the focused tests of this folder: nothing here makes an
 * incomplete stage look complete.
 */
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createReviewEngine } from '../../backend/review-engine.mjs'
import { buildReviewView } from '../../src/lib/review-evidence'
import { dossier, DOC1, DOC2, FEE, WAIVER, DEADLINE, LATE, CREDIT, CODE, SILENT } from './helpers/lease'

type Msg = { kind: string; name?: string; value?: any }
type Req = { stage: string; messages: Msg[]; model?: string }
const input = (req: Req, name: string) => req.messages.find((m) => m.kind === 'stage_input' && m.name === name)?.value
const final = (output: unknown) => ({ kind: 'final', output })
const documentMap = () =>
  [DOC1, DOC2].map((d) => ({ documentId: d.id, version: d.version, hash: d.hash, coverage: 'examined', note: 'read in full' }))

interface Knobs {
  /** The specialist cites a zero-length placeholder instead of a quotation (the invalid counterpart). */
  specialistPlaceholder?: boolean
  /** The reconciler rewords an exception and gives no continuity entry for it. */
  skipExceptionLink?: boolean
}

function scriptedProvider(knobs: Knobs = {}, seen: string[] = []) {
  return async (req: Req) => {
    seen.push(req.stage)
    switch (req.stage) {
      case 'global-review':
        return final({
          documentMap: documentMap(),
          claims: [
            { id: 'c1', assertion: 'The renter owes a 52 euro annual service fee at the start of each renewed term.', supportingEvidence: [FEE] },
            {
              id: 'c2',
              assertion: 'Only a renter assigned a recalled unit can ask for a one-time waiver of the service fee.',
              supportingEvidence: [WAIVER],
              conditions: ['The renter was assigned a unit that was recalled.'],
              exceptions: ['A pending recall code does not support the waiver.'],
            },
            { id: 'c3', assertion: 'The courtesy credit does not cancel an unpaid service fee.', supportingEvidence: [CREDIT], exceptions: ['Applies only to the service fee, not to the courtesy credit.'] },
          ],
          interpretations: [
            {
              id: 'i1',
              summary: 'Whether the waiver is available depends on the addendum, which does not say how it relates to the lease.',
              possibleEffect: 'A renter may need a recall code and an email request to obtain the waiver.',
              claimIds: ['c2'],
              provision: { evidence: [WAIVER], actor: 'renter', action: 'request a one-time waiver' },
              qualifiers: [{ id: 'q1', kind: 'condition', summary: 'The addendum requires a recall code and an email.', relatesTo: ['provision'], evidence: [CODE], status: 'applies' }],
              unresolved: [
                { description: 'Whether the addendum prevails over, supplements or is subordinate to the lease.', kind: 'precedence', evidence: [SILENT] },
                { description: 'Which event the 14-day deadline governs: receipt of the unit or arrival of the request.', kind: 'ambiguity', evidence: [DEADLINE, LATE] },
              ],
            },
          ],
          tasks: [
            {
              id: 't1',
              kind: 'specialist',
              question: 'Does the addendum amend, supplement or depend on the lease for the waiver?',
              sourceFocus: ['src-1', 'src-2'],
              dependsOn: [],
              reason: 'Neither document states its relationship to the other.',
              consequence: 'If the addendum governs, the code and email are conditions of the waiver.',
              expectedResolution: 'A reading of both texts for precedence or incorporation language.',
              answerability: 'answerable',
              availableSources: ['src-1', 'src-2'],
            },
          ],
          missingSources: [],
        })
      case 'directed-specialist': {
        const placeholder = { documentId: 'src-1', version: DOC1.version, hash: DOC1.hash, start: 0, end: 0, literal: '', note: 'placeholder' }
        return final({
          claims: [
            { id: 'c1', assertion: 'The addendum adds a recall code and an email to the waiver request.', supportingEvidence: [CODE] },
            { id: 'c2', assertion: 'The courtesy credit is separate and does not replace the waiver.', supportingEvidence: [knobs.specialistPlaceholder ? placeholder : CREDIT] },
          ],
          missingPremises: [],
          investigation: { status: 'conditional', summary: 'The texts do not state their relationship.', examinedSources: ['src-1', 'src-2'] },
        })
      }
      case 'directed-inventory':
        return final({
          observations: [
            { id: 'obs-1', assertion: 'A 52 euro annual service fee is charged at each renewal.', supportingEvidence: [FEE] },
            { id: 'obs-2', assertion: 'The waiver is limited to renters assigned a recalled unit.', supportingEvidence: [WAIVER] },
            { id: 'obs-3', assertion: 'A request that arrives late does not waive the fee.', supportingEvidence: [LATE] },
          ],
          missingPremises: [],
          documentMap: documentMap(),
        })
      case 'directed-omission': {
        const inv = input(req, 'inventory')
        const claims = input(req, 'claims')
        return final({
          claims: [],
          missingPremises: [],
          comparison: inv.observations.map((o: { id: string }) => ({ observationId: o.id, relation: 'adequately covered by named claims', claimIds: [claims[0].id] })),
        })
      }
      case 'directed-challenge': {
        const targets = input(req, 'targets') as { kind: string; id: string }[]
        const claims = input(req, 'claims') as any[]
        const interpretations = (input(req, 'interpretations') ?? []) as any[]
        const dt = input(req, 'disputeTargets')
        const evidenceOf = (t: { kind: string; id: string }) =>
          t.kind === 'claim' ? claims.find((c) => c.id === t.id).supportingEvidence.slice(0, 1) : interpretations.find((i) => i.id === t.id).provision.evidence.slice(0, 1)
        return final({
          // The reader may target an interpretation either with interpretationId or, as models do, with claimId.
          disputes: [
            { id: 'd1', claimId: dt.claimIds[0], status: 'unresolved', rationale: 'The fee amount is clear but renewal terms are not.', counterEvidence: [FEE] },
            { id: 'd2', claimId: dt.interpretationIds[0], status: 'unresolved', rationale: 'The addendum may or may not bind the waiver.', counterEvidence: [SILENT] },
            { id: 'd3', interpretationId: dt.interpretationIds[0], status: 'unresolved', rationale: 'The deadline event is unclear.', counterEvidence: [LATE] },
          ],
          assessments: targets.map((t) => ({
            targetKind: t.kind,
            targetId: t.id,
            verdict: 'supported-under-conditions',
            explanation: 'Supported by the quoted sentence if the stated condition holds.',
            evidence: evidenceOf(t),
            conditions: [{ description: 'Holds only if the addendum does not change the rule.' }],
          })),
          missingPremises: [],
        })
      }
      case 'directed-reconciliation': {
        const claims = input(req, 'claims') as any[]
        const challenge = input(req, 'challenge')
        const interpretations = (input(req, 'interpretations') ?? []) as any[]
        const obligations = (input(req, 'obligations') ?? []) as { ref: string; kind: string; origins: { ownerId?: string }[] }[]
        const rule = input(req, 'rule_counterpart_candidates')
        const refOf = (kind: string, owner: string, pick?: (o: any) => boolean) =>
          obligations.find((o) => o.kind === kind && o.origins.some((x) => x.ownerId === owner) && (pick ? pick(o) : true))!.ref
        // Re-write claim c3 (reworded exception) and interpretation i1 (reworded unresolved item).
        const c3 = { ...claims.find((c) => c.id === 'c3'), exceptions: ['Applies to the service fee, not to the courtesy credit.'] }
        const i1 = structuredClone(interpretations.find((i) => i.id === 'i1'))
        i1.unresolved[0].description = 'Whether the addendum binds, supplements or is subordinate to the lease; neither text says.'
        i1.unresolved[1].description = 'Whether the 14-day deadline runs from receipt of the unit or from arrival of the request.'
        const continuity: unknown[] = [
          { from: refOf('unresolved', 'i1', (o) => /prevails/.test(o.original.description)), relation: 'unresolved', note: 'Precedence stays open.' },
          { from: refOf('unresolved', 'i1', (o) => /14-day/.test(o.original.description)), relation: 'carried', to: ['@owner'], note: 'Same open question, reworded.' },
        ]
        if (!knobs.skipExceptionLink) continuity.push({ from: refOf('exception', 'c3'), relation: 'refined', to: ['@owner'], note: 'Wording tightened to the fee.' })
        const out: Record<string, unknown> = {
          claims: [c3],
          disputes: [],
          missingPremises: [],
          resolutions: [],
          interpretations: [i1],
          continuity,
          carryOver: {
            claims: claims.filter((c) => c.id !== 'c3').map((c) => c.id),
            disputes: challenge.disputes.map((d: { id: string }) => d.id),
            interpretations: interpretations.filter((i) => i.id !== 'i1').map((i) => i.id),
            assessments: true,
            missingPremises: true,
          },
        }
        if (rule) {
          const [first, ...rest] = rule.candidates
          out.ruleRelations = [
            {
              id: 'rr-1',
              candidateIds: [first.candidateId],
              relation: 'uncertain',
              rule: { propositionRef: first.ruleRef, statement: 'The rule as stated.', evidence: [{ ref: first.ruleRef }] },
              counterpart: { statement: 'The candidate passage.', evidence: [{ ref: first.candidateId }] },
              scope: { verdict: 'unclear', explanation: 'The sources do not say whether both concern the same case.', evidence: [] },
              explanation: 'Not enough to link the two.',
              abstention: { reason: 'The sources do not settle the relation.' },
            },
          ]
          out.ruleCoverage = { skipped: rest.length > 0 ? [{ candidateIds: rest.map((c: { candidateId: string }) => c.candidateId), reason: 'Not about the same case.' }] : [] }
        }
        return final(out)
      }
      case 'directed-relations': {
        const rel = input(req, 'relation_candidates')
        const [first, second, ...rest] = rel.candidates
        const mk = (id: string, c: { candidateId: string; ruleRef: string }) => ({
          id,
          candidateIds: [c.candidateId],
          relation: 'uncertain',
          rule: { propositionRef: c.ruleRef, statement: 'The rule as stated.', evidence: [{ ref: c.ruleRef }] },
          counterpart: { statement: 'The candidate passage.', evidence: [{ ref: c.candidateId }] },
          scope: { verdict: 'unclear', explanation: 'Scope is not settled by the sources.', evidence: [] },
          explanation: 'Not enough to link the two.',
          abstention: { reason: 'The sources do not settle the relation.' },
        })
        return final({
          relations: [mk('rel-1', first), ...(second ? [mk('rel-2', second)] : [])],
          coverage: { skipped: rest.length > 0 ? [{ candidateIds: rest.map((c: { candidateId: string }) => c.candidateId), reason: 'Different passage of the same sources; not a counterpart.' }] : [] },
          missingPremises: [],
        })
      }
      default:
        throw new Error(`unscripted stage ${req.stage}`)
    }
  }
}

const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

async function runJob(knobs: Knobs = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'ht-guide-flow-'))
  dirs.push(directory)
  const seen: string[] = []
  const engine = await createReviewEngine({
    directory,
    provider: scriptedProvider(knobs, seen) as never,
    procedureDirectory: new URL('../../backend/procedures', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    model: 'claude-haiku-5-5',
  })
  const created = await engine.create({ dossier, strategy: 'coordinated' })
  const job = await engine.run(created.id)
  const inputView = await engine.getInput(created.id)
  return { job, seen, envelope: { job, input: inputView, active: { scheduler: false, schedulerScope: 'this-process', action: null, since: null, runningTaskIds: [], cancelRequested: false } } }
}

const task = (job: any, id: string) => job.tasks.find((t: any) => t.id === id)

describe('realistic review reaches a usable final guide', () => {
  it('completes every stage and passes the reader gate', async () => {
    const { job, seen, envelope } = await runJob()
    const states = Object.fromEntries(job.tasks.map((t: any) => [t.id, t.state]))
    const issues = Object.fromEntries(job.tasks.map((t: any) => [t.id, (t.result?.issues ?? []).map((i: any) => `${i.code}: ${i.message}`)]))
    expect(issues).toEqual(Object.fromEntries(job.tasks.map((t: any) => [t.id, []])))
    expect(states).toMatchObject({ global: 'completed', 'specialist-1': 'completed', inventory: 'completed', omission: 'completed', challenge: 'completed', reconcile: 'completed', relations: 'completed' })
    expect(job.state).toBe('completed')
    expect(seen).toEqual(['global-review', 'directed-specialist', 'directed-inventory', 'directed-omission', 'directed-challenge', 'directed-reconciliation', 'directed-relations'])

    const view = buildReviewView(envelope as never)
    expect(view.final).not.toBeNull()
    expect(view.reconcileUnavailable).toBe(false)
    expect(view.incomplete).toBe(false)
    expect(view.outcome).toBe('results')
  })

  it('records what the host completed instead of hiding it', async () => {
    const { job } = await runJob()
    // Citations were given as bare quotations; the retained claims carry full, resolvable spans.
    const global = task(job, 'global').result
    expect(global.evidenceReferences.located.length).toBeGreaterThan(0)
    expect(global.claims[0].supportingEvidence[0]).toEqual({ documentId: 'src-1', version: DOC1.version, hash: DOC1.hash, start: 0, end: FEE.literal.length, literal: FEE.literal })
    // A dispute that names an interpretation through claimId is recorded as such, and left as written.
    const challenge = task(job, 'challenge').result
    expect(challenge.disputeTargets).toEqual([
      { disputeId: 'd2', kind: 'interpretation', id: 'i1', via: 'claimId' },
      { disputeId: 'd3', kind: 'interpretation', id: 'i1', via: 'interpretationId' },
    ])
    expect(challenge.disputes[1].claimId).toBe('i1')
    // Obligations: a declared-open item is accounted for and the reworded ones are linked through "@owner".
    const reconcile = task(job, 'reconcile').result
    const byState = reconcile.obligationContinuity.summary.counts
    expect(byState['declared-unresolved']).toBe(1)
    expect(byState['unlinked-retained'] ?? 0).toBe(0)
    const links = reconcile.obligationContinuity.links
    expect(links.filter((l: any) => l.verification.structure !== 'valid')).toEqual([])
    expect(links.filter((l: any) => l.to.includes('c3') || l.to.includes('i1')).length).toBe(2)
    // Relations: every candidate is judged by a valid relation or skipped with a reason.
    const relations = task(job, 'relations').result
    expect(relations.relationCoverage.unaccounted).toEqual([])
    expect(relations.relationCoverage.state).toBe('all-accounted')
    expect(relations.relationCoverage.unverifiedLinks).toEqual([])
    expect(relations.evidenceReferences.expanded.length).toBeGreaterThan(0)
  })

  it('does not hide an invalid citation: a placeholder keeps the claim, the stage and the job partial', async () => {
    const { job, envelope } = await runJob({ specialistPlaceholder: true })
    const specialist = task(job, 'specialist-1')
    expect(specialist.state).toBe('partial')
    expect(specialist.result.unverifiedClaimIds).toEqual(['c2'])
    expect(specialist.result.claims.map((c: any) => c.id)).toEqual(['c1', 'c2'])
    expect(specialist.result.issues.map((i: any) => i.code)).toContain('claim-invalid')
    expect(job.state).not.toBe('completed')
    const view = buildReviewView(envelope as never)
    expect(view.incomplete).toBe(true)
  })

  it('does not hide an unlinked reworded obligation: the reconciliation stays partial', async () => {
    const { job, envelope } = await runJob({ skipExceptionLink: true })
    const reconcile = task(job, 'reconcile')
    expect(reconcile.state).toBe('partial')
    expect(reconcile.result.issues.map((i: any) => i.code)).toEqual(['obligation-unlinked'])
    expect(reconcile.result.obligationContinuity.summary.counts['unlinked-retained']).toBe(1)
    expect(job.state).not.toBe('completed')
    expect(buildReviewView(envelope as never).incomplete).toBe(true)
  })
})
