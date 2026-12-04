/**
 * interop-shapes.test.ts: the two shape mismatches seen in a live review of a small synthetic mailing-terms
 * document (a global interpretation whose context references name the message carrier `/value/explanation`,
 * and an inventory whose observations name their statement `claim`), checked offline.
 *
 * Rules under test: an observed alias is rewritten only when it can be revalidated deterministically
 * (exact quote at the real location; `assertion` absent and `claim` a non-empty string), every rewrite is
 * recorded, and nothing weaker than before is accepted: unsupported evidence, quotes that are not in the
 * context, and genuinely conflicting values stay rejected and keep the stage partial.
 */
import { describe, it, expect, afterAll } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDossier } from '../../backend/source-dossier.mjs'
import { createReviewEngine } from '../../backend/review-engine.mjs'
import { normalizeContextRefPaths, canonicalContextPath } from '../../backend/applicability.mjs'
import { validateInterpretations } from '../../backend/interpretation.mjs'
import { normalizeObservationAliases } from '../../backend/directed-review.mjs'
import { buildReviewView } from '../../src/lib/review-evidence'

const TEXT = [
  'Section 1. The archive charges the subscriber a $27 mailing fee for each quarterly digest, subject to the exception in Section 2.',
  'Section 2. As the sole exception to Section 1, the archive waives the $27 mailing fee when the subscriber selected electronic delivery before the digest was issued. A request made after issue does not waive the fee.',
  'Section 3. Electronic delivery includes one download link. The subscription end date is unchanged.',
].join('\n\n')
const dossier = createDossier({ documents: [{ id: 'src-1', title: 'Bellrush Archive Mailing Terms', text: TEXT, version: 'v1' }] })
const doc = dossier.documents[0]
function span(literal: string) {
  const start = TEXT.indexOf(literal)
  expect(start).toBeGreaterThanOrEqual(0)
  return { documentId: doc.id, version: doc.version, hash: doc.hash, start, end: start + literal.length, literal }
}
const FEE = span('The archive charges the subscriber a $27 mailing fee for each quarterly digest, subject to the exception in Section 2.')
const WAIVER = span('As the sole exception to Section 1, the archive waives the $27 mailing fee when the subscriber selected electronic delivery before the digest was issued.')
const LATE = span('A request made after issue does not waive the fee.')
const LINK = span('Electronic delivery includes one download link.')
const END = span('The subscription end date is unchanged.')

const QUOTE = 'does choosing electronic delivery extend the subscription?'
const context = { schema: 'ht-review-context/1', explanation: `Question for the guide: When is the $27 mailing fee waived, and ${QUOTE}` }

const scenario = (path: string, quote: string | null = QUOTE) => ({
  id: 'a1',
  summary: 'If the user selected electronic delivery before issue, the fee for that digest may be waived.',
  evidence: [WAIVER],
  context: { status: 'unknown', missingFact: 'When the user selected electronic delivery.', refs: [{ path, ...(quote === null ? {} : { quote }) }] },
})
const interp = (path: string, quote: string | null = QUOTE, evidence = [WAIVER]) => ({
  id: 'i1',
  summary: 'The waiver depends on selection before issue.',
  claimIds: ['c2'],
  provision: { evidence: [WAIVER] },
  applicability: [{ ...scenario(path, quote), evidence }],
})

describe('context reference paths written against the message carrier', () => {
  it('rewrites /value/explanation to /explanation only because the exact quote occurs there, and records it', () => {
    const r = normalizeContextRefPaths([interp('/value/explanation')], context)
    expect((r.interpretations as any)[0].applicability[0].context.refs[0].path).toBe('/explanation')
    expect((r.interpretations as any)[0].applicability[0].context.refs[0].quote).toBe(QUOTE)
    expect(r.normalizations).toEqual([
      { interpretationId: 'i1', scenarioId: 'a1', refIndex: 0, from: '/value/explanation', to: '/explanation', reason: 'context-carrier-path' },
    ])
  })

  it('does not touch its input and is idempotent', () => {
    const original = [interp('/value/explanation')]
    const before = JSON.stringify(original)
    const once = normalizeContextRefPaths(original, context)
    expect(JSON.stringify(original)).toBe(before)
    const twice = normalizeContextRefPaths(once.interpretations, context)
    expect(twice.normalizations).toEqual([])
    expect(twice.interpretations).toEqual(once.interpretations)
  })

  it('does not rewrite when the quote is missing, wrong, or only near the text', () => {
    expect(canonicalContextPath({ path: '/value/explanation' }, context)).toBeNull()
    expect(canonicalContextPath({ path: '/value/explanation', quote: 'a quote the user never wrote' }, context)).toBeNull()
    expect(canonicalContextPath({ path: '/value/explanation', quote: QUOTE.toUpperCase() }, context)).toBeNull()
  })

  it('does not invent a location: unknown remainder, other prefixes and a real top-level value field stay as written', () => {
    expect(canonicalContextPath({ path: '/value/nope', quote: QUOTE }, context)).toBeNull()
    expect(canonicalContextPath({ path: '/values/explanation', quote: QUOTE }, context)).toBeNull()
    expect(canonicalContextPath({ path: '/explanation/value', quote: QUOTE }, context)).toBeNull()
    const real = { value: { explanation: QUOTE } }
    expect(canonicalContextPath({ path: '/value/explanation', quote: QUOTE }, real)).toBeNull()
    expect(canonicalContextPath({ path: '/value/explanation', quote: QUOTE }, undefined)).toBeNull()
  })

  it('validation accepts the normalized reference and keeps rejecting everything else', () => {
    const ok = validateInterpretations(dossier, [interp('/value/explanation')], { knownClaimIds: new Set(['c2']), context })
    expect(ok.issues).toEqual([])
    expect(ok.validation.validIds).toEqual(['i1'])
    expect(ok.validation.contextRefNormalizations).toHaveLength(1)
    expect((ok.validation.items[0] as any).contextRefNormalizations[0].to).toBe('/explanation')
    // Canonical form, as retained and sent to later stages, validates identically.
    const again = validateInterpretations(dossier, ok.interpretations, { knownClaimIds: new Set(['c2']), context })
    expect(again.issues).toEqual([])
    expect(again.validation.contextRefNormalizations).toEqual([])

    const wrongQuote = validateInterpretations(dossier, [interp('/value/explanation', 'not in the context')], { knownClaimIds: new Set(['c2']), context })
    expect(wrongQuote.issues.map((i) => i.code)).toEqual(['interpretation-context-ref-invalid'])
    const noQuote = validateInterpretations(dossier, [interp('/value/explanation', null)], { knownClaimIds: new Set(['c2']), context })
    expect(noQuote.issues.map((i) => i.code)).toEqual(['interpretation-context-ref-invalid'])
    const noContext = validateInterpretations(dossier, [interp('/value/explanation')], { knownClaimIds: new Set(['c2']) })
    expect(noContext.issues.map((i) => i.code)).toEqual(['interpretation-context-ref-invalid'])
  })

  it('does not weaken the source check: a normalized reference with unsupported evidence is still invalid', () => {
    const forged = { ...WAIVER, literal: 'The archive waives every fee forever.' }
    const r = validateInterpretations(dossier, [interp('/value/explanation', QUOTE, [forged])], { knownClaimIds: new Set(['c2']), context })
    expect(r.validation.validIds).toEqual([])
    expect(r.issues.map((i) => i.code)).toEqual(['interpretation-span-invalid'])
  })
})

describe('observation statement alias', () => {
  const obs = (extra: Record<string, unknown>) => ({ id: 'obs-1', supportingEvidence: [FEE], ...extra })
  it('renames claim to assertion only when assertion is absent, keeps field order and records it', () => {
    const issues: any[] = []
    const r = normalizeObservationAliases([obs({ claim: 'A $27 fee is charged.', conditions: ['per digest'] })], issues)
    expect(r.observations).toEqual([{ id: 'obs-1', supportingEvidence: [FEE], assertion: 'A $27 fee is charged.', conditions: ['per digest'] }])
    expect(Object.keys((r.observations as any)[0])).toEqual(['id', 'supportingEvidence', 'assertion', 'conditions'])
    expect(r.normalizations).toEqual([{ id: 'obs-1', from: 'claim', to: 'assertion', reason: 'observation-statement-alias' }])
    expect(issues).toEqual([])
  })

  it('leaves a genuine conflict, an empty or non-string claim, and a present assertion alone', () => {
    const issues: any[] = []
    const conflict = obs({ assertion: 'Fee is $27.', claim: 'Fee is $29.' })
    const r = normalizeObservationAliases([conflict, obs({ id: 'o2', claim: '  ' }), obs({ id: 'o3', claim: 5 }), obs({ id: 'o4', assertion: '', claim: 'x' }), obs({ id: 'o5', assertion: 'same', claim: 'same' })], issues)
    expect(r.normalizations).toEqual([])
    expect(r.observations).toEqual([conflict, obs({ id: 'o2', claim: '  ' }), obs({ id: 'o3', claim: 5 }), obs({ id: 'o4', assertion: '', claim: 'x' }), obs({ id: 'o5', assertion: 'same', claim: 'same' })])
    expect(issues.map((i) => i.code)).toEqual(['observation-alias-conflict', 'observation-alias-conflict'])
  })
})

// ---------------------------------------------------------------------------------------------------------
// The whole pipeline, offline, through the real engine.

type Msg = { kind: string; name?: string; value?: any }
type Req = { stage: string; messages: Msg[] }
const input = (req: Req, name: string) => req.messages.find((m) => m.kind === 'stage_input' && m.name === name)?.value
const final = (output: unknown) => ({ kind: 'final', output })
const documentMap = () => [{ documentId: doc.id, version: doc.version, hash: doc.hash, coverage: 'examined', note: 'read in full' }]

interface Knobs {
  /** Inventory writes the statement as `claim` (the observed alias). */
  inventoryAlias?: boolean
  /** Inventory observation whose `claim` has evidence that is not in the source. */
  inventoryForgedEvidence?: boolean
  /** The global reader's context quote is not in the context. */
  wrongQuote?: boolean
}

function provider(k: Knobs, record: Record<string, any>) {
  return async (req: Req) => {
    switch (req.stage) {
      case 'global-review':
        return final({
          documentMap: documentMap(),
          claims: [
            { id: 'c1', assertion: 'The archive charges $27 per quarterly digest.', supportingEvidence: [FEE] },
            { id: 'c2', assertion: 'The fee is waived only for a selection made before issue.', supportingEvidence: [WAIVER], conditions: ['Selection before issue.'] },
            { id: 'c3', assertion: 'Choosing electronic delivery does not extend the subscription.', supportingEvidence: [END], counterEvidence: [LINK] },
          ],
          interpretations: [
            {
              id: 'i1',
              summary: 'Whether the fee is waived depends on when electronic delivery was selected.',
              claimIds: ['c2'],
              provision: { evidence: [WAIVER] },
              applicability: [
                {
                  id: 'a1',
                  summary: 'If the user selected electronic delivery before issue, the fee for that digest may be waived.',
                  evidence: [WAIVER],
                  context: { status: 'unknown', missingFact: 'When the user selected electronic delivery.', refs: [{ path: '/value/explanation', quote: k.wrongQuote ? 'a sentence the user never wrote' : QUOTE }] },
                },
              ],
              unresolved: [{ description: 'How electronic delivery is selected is not stated.', kind: 'missing', evidence: [LATE] }],
            },
          ],
          tasks: [],
          missingSources: [],
        })
      case 'directed-inventory': {
        const statements = [
          ['obs-1', 'A $27 fee is charged per quarterly digest.', FEE],
          ['obs-2', 'The fee is waived only for a selection made before issue.', WAIVER],
          ['obs-3', 'A late request does not waive the fee.', LATE],
        ] as const
        return final({
          observations: statements.map(([id, text, ev], i) => ({
            id,
            ...(k.inventoryAlias ? { claim: text } : { assertion: text }),
            supportingEvidence: [k.inventoryForgedEvidence && i === 0 ? { ...ev, literal: 'The archive charges nothing.' } : ev],
            counterEvidence: [],
            conditions: [],
          })),
          missingPremises: [],
          documentMap: documentMap(),
        })
      }
      case 'directed-omission': {
        record.omission = input(req, 'interpretations')
        const inv = input(req, 'inventory')
        return final({
          claims: [],
          missingPremises: [],
          comparison: inv.observations.map((o: { id: string }) => ({ observationId: o.id, relation: 'adequately covered by named claims', claimIds: ['c1'] })),
        })
      }
      case 'directed-challenge': {
        record.challenge = input(req, 'interpretations')
        const targets = input(req, 'targets') as { kind: string; id: string }[]
        const claims = input(req, 'claims') as any[]
        const interpretations = (input(req, 'interpretations') ?? []) as any[]
        const evidenceOf = (t: { kind: string; id: string }) =>
          t.kind === 'claim' ? claims.find((c) => c.id === t.id).supportingEvidence.slice(0, 1) : interpretations.find((i) => i.id === t.id).provision.evidence.slice(0, 1)
        return final({
          disputes: [],
          assessments: targets.map((t) => ({ targetKind: t.kind, targetId: t.id, verdict: 'supported-under-conditions', explanation: 'Supported by the quoted sentence.', evidence: evidenceOf(t), conditions: [{ description: 'Holds only if the section is read as written.' }] })),
          missingPremises: [],
        })
      }
      case 'directed-reconciliation': {
        record.reconcile = input(req, 'interpretations')
        const claims = input(req, 'claims') as any[]
        const interpretations = (input(req, 'interpretations') ?? []) as any[]
        return final({
          claims: [],
          disputes: [],
          missingPremises: [],
          resolutions: [],
          interpretations: [],
          continuity: [],
          carryOver: { claims: claims.map((c) => c.id), disputes: [], interpretations: interpretations.map((i) => i.id), assessments: true, missingPremises: true },
        })
      }
      case 'directed-relations': {
        const rel = input(req, 'relation_candidates')
        const cs = (rel?.candidates ?? []) as { candidateId: string; ruleRef: string }[]
        return final({
          relations: [],
          coverage: { skipped: cs.length > 0 ? [{ candidateIds: cs.map((c) => c.candidateId), reason: 'Neighbouring sentences of the same section; not a counterpart.' }] : [] },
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

async function runJob(k: Knobs = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'ht-interop-'))
  dirs.push(directory)
  const record: Record<string, any> = {}
  const engine = await createReviewEngine({
    directory,
    provider: provider(k, record) as never,
    procedureDirectory: new URL('../../backend/procedures', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    model: 'claude-haiku-5-5',
  })
  const created = await engine.create({ dossier, strategy: 'coordinated', context })
  const job = await engine.run(created.id)
  const inputView = await engine.getInput(created.id)
  return { job, record, envelope: { job, input: inputView, active: { scheduler: false, schedulerScope: 'this-process', action: null, since: null, runningTaskIds: [], cancelRequested: false } } }
}
const task = (job: any, id: string) => job.tasks.find((t: any) => t.id === id)
const issueList = (job: any) => Object.fromEntries(job.tasks.map((t: any) => [t.id, (t.result?.issues ?? []).map((i: any) => `${i.code}: ${i.message}`)]))
const refPaths = (list: any[]) => list.flatMap((i) => (i.applicability ?? []).flatMap((s: any) => s.context.refs.map((r: any) => r.path)))

describe('Bellrush-style review with both observed aliases', () => {
  it('completes every stage; every stage sees and returns the canonical context path', async () => {
    const { job, record, envelope } = await runJob({ inventoryAlias: true })
    expect(issueList(job)).toEqual(Object.fromEntries(job.tasks.map((t: any) => [t.id, []])))
    expect(Object.fromEntries(job.tasks.map((t: any) => [t.id, t.state]))).toMatchObject({ global: 'completed', inventory: 'completed', omission: 'completed', challenge: 'completed', reconcile: 'completed', relations: 'completed' })
    expect(job.state).toBe('completed')

    const global = task(job, 'global').result
    expect(refPaths(global.interpretations)).toEqual(['/explanation'])
    expect(global.interpretationValidation.contextRefNormalizations).toEqual([
      { interpretationId: 'i1', scenarioId: 'a1', refIndex: 0, from: '/value/explanation', to: '/explanation', reason: 'context-carrier-path' },
    ])
    expect(global.interpretationApplicability.counts.unknown).toBe(1)
    expect(global.interpretationTracking).not.toBeNull()

    // Later stages receive the canonical path, and reconciliation carries it unchanged.
    expect(refPaths(record.omission)).toEqual(['/explanation'])
    expect(refPaths(record.challenge)).toEqual(['/explanation'])
    expect(refPaths(record.reconcile)).toEqual(['/explanation'])
    expect(refPaths(task(job, 'reconcile').result.interpretations)).toEqual(['/explanation'])

    const inventory = task(job, 'inventory').result
    expect(inventory.claimGraphValid).toBe(true)
    expect(inventory.observations.map((o: any) => [o.id, typeof o.assertion, 'claim' in o])).toEqual([
      ['obs-1', 'string', false],
      ['obs-2', 'string', false],
      ['obs-3', 'string', false],
    ])
    expect(inventory.observationNormalizations.map((n: any) => n.id)).toEqual(['obs-1', 'obs-2', 'obs-3'])
    expect(inventory.unverifiedObservationIds).toEqual([])
    expect(inventory.evidenceReferences?.unresolved ?? []).toEqual([])

    const view = buildReviewView(envelope as never)
    expect(view.final).not.toBeNull()
    expect(view.incomplete).toBe(false)
  })

  it('a review without either alias takes the same path with no normalization records', async () => {
    const { job } = await runJob()
    // Only the global reader's carrier path is always scripted; the inventory uses `assertion` here.
    expect(task(job, 'inventory').result.observationNormalizations).toBeUndefined()
    expect(job.state).toBe('completed')
  })

  it('unsupported inventory evidence is still rejected after the alias is applied, and nothing is called final', async () => {
    const { job, envelope } = await runJob({ inventoryAlias: true, inventoryForgedEvidence: true })
    const inventory = task(job, 'inventory')
    expect(inventory.state).toBe('partial')
    expect(inventory.result.unverifiedObservationIds).toEqual(['obs-1'])
    expect(inventory.result.issues.map((i: any) => i.code)).toContain('observation-claim-invalid')
    expect(inventory.result.claimGraphValid).toBe(false)
    expect(job.state).not.toBe('completed')
    expect(buildReviewView(envelope as never).incomplete).toBe(true)
  })

  it('a context quote that is not in the context is rejected everywhere and keeps the guide partial', async () => {
    const { job, record, envelope } = await runJob({ inventoryAlias: true, wrongQuote: true })
    const global = task(job, 'global')
    expect(global.state).toBe('partial')
    expect(global.result.issues.map((i: any) => i.code)).toEqual(['interpretation-context-ref-invalid'])
    expect(global.result.interpretationValidation.contextRefNormalizations).toEqual([])
    expect(refPaths(global.result.interpretations)).toEqual(['/value/explanation'])
    expect(refPaths(record.omission ?? [])).toEqual(['/value/explanation'])
    expect(task(job, 'omission').result.issues.map((i: any) => i.code)).toContain('input-interpretation-context-ref-invalid')
    expect(job.state).not.toBe('completed')
    expect(buildReviewView(envelope as never).incomplete).toBe(true)
  })
})

describe('frozen procedures state both shapes', () => {
  const load = (name: string) => JSON.parse(readFileSync(new URL(`../../backend/procedures/${name}.v1.json`, import.meta.url), 'utf8')).instructions as string
  it.each(['global-reader', 'executor', 'specialist', 'reconciliation'])('%s names context paths relative to the context, never to its carrier', (name) => {
    const text = load(name)
    expect(text).toContain("'/explanation'")
    expect(text).toContain("begins with '/value' is wrong")
  })
  it('the inventory names the statement field exactly assertion', () => {
    expect(load('inventory')).toContain("an 'assertion' field (exactly that name; never 'claim', 'statement' or 'text')")
  })
})
