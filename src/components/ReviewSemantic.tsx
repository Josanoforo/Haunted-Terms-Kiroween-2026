/**
 * ReviewSemantic — K15 SM4b: what the retained review says about meaning, not only about claims.
 *
 * Shows, from the SAME validated envelope the screen already holds (through the pure readers in
 * ../lib/review-semantic): the model's interpretations of the contractual effects, the scenarios and optional
 * questions that depend on the user's context, the model's own judgment on each point, the independent
 * (blind) inventory with its later comparison, and the effect of a revision on the interpretations.
 *
 * Rendering, expanding a <details> and switching language send nothing: there is no create / run / resume /
 * cancel / provider call anywhere in this file. The only action is "edit the context in the draft", which
 * just returns to the existing draft screen; a new review still needs its own explicit request.
 *
 * Kept distinct on screen, never merged into one confidence signal: technical stage completion, the system's
 * structure-only check, the location of each quote in the original, and the model's own judgment. Model text
 * is untrusted and is only ever rendered as text nodes. Quotes navigate into the existing full reader through
 * the same SourceNavContext as the claims (verified spans only).
 */

import { Fragment } from 'preact'
import { useMemo } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import { rt, REVIEW_KEYS, type ReviewKey } from '../lib/review-locale'
import { sl, slKnown, type SemanticKey } from '../lib/review-semantic-locale'
import type { ReviewEnvelope } from '../lib/review-types'
import {
  readInterpretationImpact,
  type AssessmentTargetView,
  type ContextRefView,
  type InterpretationView,
  type ObservationView,
  type ScenarioGroup,
  type ScenarioView,
  type SemanticStage,
  type SemanticView,
  type StageAssessmentView,
} from '../lib/review-semantic'
import type { StageView } from '../lib/review-evidence'
import {
  assessmentCitationGroups,
  interpretationCitationGroups,
  observationCitationGroups,
  scenarioCitationGroups,
} from '../lib/review-card-citation'
import { CardCitation, DetailList, NoteList, SpanList, reasonText, stageName } from './ReviewEvidence'
import { RelationsSection } from './ReviewRelations'

const joinList = (xs: readonly string[]): string => xs.join(', ')

/** Label of a job/task state the product knows how to translate (anything else is shown literally). */
function stateText(lang: Lang, state: string): string {
  const key = `state.${state}`
  return REVIEW_KEY_SET.has(key) ? rt(lang, key as ReviewKey) : state
}
const REVIEW_KEY_SET: ReadonlySet<string> = new Set(REVIEW_KEYS)

function stageTitle(lang: Lang, s: StageView): string {
  return stageName(lang, s)
}

function StageStateLine({ stage, lang }: { stage: StageView; lang: Lang }) {
  return (
    <p class="note sem-stage-line">
      {sl(lang, 'sem.stageState', {
        name: stageTitle(lang, stage),
        state: stateText(lang, stage.taskState),
        partial: stage.origin === 'partial' ? ` · ${sl(lang, 'sem.origin.partial')}` : '',
      })}
      {stage.truncated === true ? ` · ${rt(lang, 'ev.stage.truncated')}` : ''}
    </p>
  )
}

// ─── Interpretations ─────────────────────────────────────────────────────────

function StructureLine({ it, lang }: { it: InterpretationView; lang: Lang }) {
  const key: SemanticKey = it.structure === 'valid' ? 'sem.struct.valid' : it.structure === 'invalid' ? 'sem.struct.invalid' : 'sem.struct.unknown'
  return (
    <div class={`sem-struct sem-struct--${it.structure}`}>
      <p class="note">
        <strong>{sl(lang, 'sem.struct.label')}:</strong> {sl(lang, key)}
      </p>
      {it.structureIssues.length > 0 && (
        <ul class="review-list">
          {it.structureIssues.map((i, k) => (
            <li key={k}>
              <code>{i.code}</code> {i.message}
            </li>
          ))}
        </ul>
      )}
      {it.unresolvedRefs.length > 0 && (
        <ul class="review-list">
          {it.unresolvedRefs.map((r, k) => (
            <li key={k}>{sl(lang, 'sem.struct.unresolvedRef', { kind: r.kind, ref: r.ref })}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function InterpretationCard({ it, n, lang }: { it: InterpretationView; n: number; lang: Lang }) {
  return (
    <li class="ev-claim sem-card">
      <h3 class="ev-claim__title">{sl(lang, 'sem.interp.n', { n })}</h3>
      <p class="ev-assertion">{it.summary !== null ? it.summary : sl(lang, 'sem.interp.noSummary')}</p>
      <CardCitation cardKey={it.key} groups={interpretationCitationGroups(it)} lang={lang} />
      {it.id !== null && (
        <p class="note">
          {sl(lang, 'sem.interp.id', { id: '' })}
          <span class="ev-literal">{it.id}</span>
        </p>
      )}
      {it.possibleEffect !== null && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.interp.effect')}</h4>
          <p class="ev-text">{it.possibleEffect}</p>
        </div>
      )}
      <StructureLine it={it} lang={lang} />
      <NoteList label={sl(lang, 'sem.interp.actor')} notes={it.actor} lang={lang} scope={`${it.key}/actor`} />
      <NoteList label={sl(lang, 'sem.interp.action')} notes={it.action} lang={lang} scope={`${it.key}/action`} />
      <NoteList label={sl(lang, 'sem.interp.provNote')} notes={it.provisionNote} lang={lang} scope={`${it.key}/pnote`} />
      <SpanList label={sl(lang, 'sem.interp.provQuotes')} spans={it.provisionEvidence} lang={lang} scope={`${it.key}/prov`} role="support" />
      <DetailList items={it.provisionDetail} />
      {it.qualifiers.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.interp.qualifiers')}</h4>
          <ul class="ev-notes">
            {it.qualifiers.map((q, i) => (
              <li key={i} class="ev-note">
                <p class="ev-text">
                  <strong>{q.kind !== null ? sl(lang, 'sem.interp.qualifier', { kind: q.kind }) : ''}</strong>
                  {q.status !== null ? ` · ${sl(lang, 'sem.interp.qualifierStatus', { status: q.status })}` : ''}
                  {q.relatesTo.length > 0 ? ` · ${sl(lang, 'sem.interp.relatesTo', { list: joinList(q.relatesTo) })}` : ''}
                </p>
                {q.note.text !== null && <p class="ev-text">{q.note.text}</p>}
                <SpanList spans={q.note.evidence} lang={lang} scope={`${it.key}/qual${i}`} />
                <DetailList items={q.note.detail} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {it.distinctions.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.interp.distinctions')}</h4>
          <ul class="ev-notes">
            {it.distinctions.map((d, i) => (
              <li key={i} class="ev-note">
                {d.category !== null && <p class="note">{sl(lang, 'sem.interp.distinction', { category: d.category })}</p>}
                {d.note.text !== null && <p class="ev-text">{d.note.text}</p>}
                <SpanList spans={d.note.evidence} lang={lang} scope={`${it.key}/dist${i}`} />
                <DetailList items={d.note.detail} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <NoteList label={sl(lang, 'sem.interp.alternatives')} notes={it.alternatives} lang={lang} scope={`${it.key}/alt`} />
      {it.unresolved.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.interp.unresolved')}</h4>
          <ul class="ev-notes">
            {it.unresolved.map((u, i) => (
              <li key={i} class="ev-note">
                {u.kind !== null && <p class="note">{sl(lang, 'sem.interp.unresolvedKind', { kind: u.kind })}</p>}
                {u.note.text !== null && <p class="ev-text">{u.note.text}</p>}
                <SpanList spans={u.note.evidence} lang={lang} scope={`${it.key}/unres${i}`} />
                <DetailList items={u.note.detail} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <SpanList label={sl(lang, 'sem.interp.counter')} spans={it.counter} lang={lang} scope={`${it.key}/counter`} role="counter" />
      {it.claimIds.length > 0 && (
        <p class="note">
          {sl(lang, 'sem.interp.claims', { list: '' })}
          <span class="ev-literal">{joinList(it.claimIds)}</span>
        </p>
      )}
      <NoteList label={sl(lang, 'sem.interp.embedded')} notes={it.embeddedAssessment} lang={lang} scope={`${it.key}/emb`} />
      <DetailList label={sl(lang, 'sem.interp.detail')} items={it.detail} />
    </li>
  )
}

function InterpretationStage({ sem, lang, withName }: { sem: SemanticStage; lang: Lang; withName: boolean }) {
  const list = sem.interpretations ?? []
  return (
    <section class="ev-stage" aria-label={stageTitle(lang, sem.stage)}>
      {withName && <h3 class="ev-stage__title">{stageTitle(lang, sem.stage)}</h3>}
      <StageStateLine stage={sem.stage} lang={lang} />
      <p class="note">{sl(lang, 'sem.interp.count', { n: list.length })}</p>
      <p class="note">
        {sem.validation !== null
          ? sl(lang, 'sem.valid.summary', { valid: sem.validation.valid, invalid: sem.validation.invalid, total: sem.validation.total })
          : sl(lang, 'sem.valid.none')}
      </p>
      <ol class="ev-claims">
        {list.map((it, i) => (
          <InterpretationCard key={it.key} it={it} n={i + 1} lang={lang} />
        ))}
      </ol>
    </section>
  )
}

function InterpretationsSection({ sem, lang }: { sem: SemanticView; lang: Lang }) {
  return (
    <section class="ev-section" aria-labelledby="sem-interp-title">
      <h3 id="sem-interp-title" class="ev-h">{sl(lang, 'sem.interp.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'sem.interp.note')}</p>
      {sem.interpretationsState === 'unavailable' && <p class="ev-warning">{sl(lang, 'sem.interp.unavailable')}</p>}
      {sem.interpretationsState === 'recorded-empty' && <p class="ev-warning">{sl(lang, 'sem.interp.recordedEmpty')}</p>}
      {sem.finalInterpretations !== null && (
        <Fragment>
          <h4 class="ev-label">{sl(lang, 'sem.interp.final')}</h4>
          <p class="note">{sl(lang, 'sem.interp.finalNote')}</p>
          <InterpretationStage sem={sem.finalInterpretations} lang={lang} withName={false} />
        </Fragment>
      )}
      {sem.provisionalInterpretations.length > 0 && (
        <Fragment>
          <h4 class="ev-label">{sl(lang, 'sem.interp.provisional')}</h4>
          <p class="note" role="note">{sl(lang, 'sem.interp.provisionalNote')}</p>
          {sem.finalWithoutInterpretations && <p class="note ev-warning">{sl(lang, 'sem.interp.finalWithout')}</p>}
          {sem.provisionalInterpretations.map((s) => (
            <InterpretationStage key={s.stage.taskId} sem={s} lang={lang} withName={true} />
          ))}
        </Fragment>
      )}
      {sem.earlierInterpretations.length > 0 && (
        <details class="ev-more ev-earlier">
          <summary>{sl(lang, 'sem.interp.earlier')}</summary>
          <p class="note" role="note">{sl(lang, 'sem.interp.provisionalNote')}</p>
          {sem.earlierInterpretations.map((s) => (
            <InterpretationStage key={s.stage.taskId} sem={s} lang={lang} withName={true} />
          ))}
        </details>
      )}
    </section>
  )
}

// ─── Scenarios and questions ─────────────────────────────────────────────────

function RefItem({ r, lang }: { r: ContextRefView; lang: Lang }) {
  const res: SemanticKey | null =
    r.resolution === 'located' ? 'sem.ctx.ref.located' : r.resolution === 'not-located' ? 'sem.ctx.ref.notLocated' : r.resolution === 'no-context' ? 'sem.ctx.ref.noContext' : null
  return (
    <li class={`ev-note sem-ref sem-ref--${r.resolution}`}>
      {r.path !== null && (
        <p class="note">
          {sl(lang, 'sem.ctx.ref.path', { path: '' })}
          <span class="ev-literal">{r.path === '' ? '/' : r.path}</span>
        </p>
      )}
      {r.userValue !== null && <p class="ev-text">{sl(lang, 'sem.ctx.ref.value', { value: r.userValue })}</p>}
      {r.quote !== null && <p class="ev-text">{sl(lang, 'sem.ctx.ref.quote', { quote: r.quote })}</p>}
      {r.note !== null && <p class="ev-text">{r.note}</p>}
      {res !== null && <p class="note">{sl(lang, res)}</p>}
    </li>
  )
}

function ScenarioCard({ sc, n, lang }: { sc: ScenarioView; n: number; lang: Lang }) {
  const statusKey: SemanticKey = `sem.ctx.status.${sc.contextStatus}`
  return (
    <li class={`ev-claim sem-scenario sem-scenario--${sc.contextStatus}`}>
      <h4 class="ev-claim__title">{sl(lang, 'sem.ctx.scenarioN', { n })}</h4>
      <p class="ev-assertion">{sc.summary !== null ? sc.summary : sl(lang, 'sem.interp.noSummary')}</p>
      <CardCitation cardKey={sc.key} groups={scenarioCitationGroups(sc)} lang={lang} />
      {sc.possibleEffect !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'sem.ctx.possibleEffect')}</h5>
          <p class="ev-text">{sc.possibleEffect}</p>
        </div>
      )}
      <div class="ev-field sem-source">
        <h5 class="ev-label">{sl(lang, 'sem.ctx.sourceSays')}</h5>
        {sc.hostRestored !== null && (
          <p class="note" role="note">
            {sl(lang, 'sem.interp.hostCarried', { n: sc.hostRestored.count })}
          </p>
        )}
        {sc.sourceEvidence.length === 0 ? (
          <p class="note">{sl(lang, 'sem.ctx.noSourceQuote')}</p>
        ) : (
          <SpanList spans={sc.sourceEvidence} lang={lang} scope={`${sc.key}/src`} role="support" />
        )}
      </div>
      <div class="ev-field sem-user">
        <h5 class="ev-label">{sl(lang, 'sem.ctx.userSays')}</h5>
        <p class="ev-text">
          <strong>{sl(lang, statusKey)}</strong>
        </p>
        {sc.missingFact !== null && <p class="ev-text">{sl(lang, 'sem.ctx.missingFact', { fact: sc.missingFact })}</p>}
        {sc.refs.length > 0 && (
          <ul class="ev-notes">
            {sc.refs.map((r, i) => (
              <RefItem key={i} r={r} lang={lang} />
            ))}
          </ul>
        )}
        {sc.contextNote !== null && (
          <p class="ev-text">
            <span class="note">{sl(lang, 'sem.ctx.noteLabel')}: </span>
            {sc.contextNote}
          </p>
        )}
      </div>
      <DetailList items={sc.detail} />
    </li>
  )
}

function ScenarioGroupBlock({ g, lang }: { g: ScenarioGroup; lang: Lang }) {
  const it = g.interpretation
  return (
    <div class="ev-field sem-group">
      <h3 class="ev-claim__title">{sl(lang, 'sem.ctx.about', { summary: it.summary !== null ? it.summary : (it.id ?? '') })}</h3>
      <p class="note">{stageTitle(lang, g.stage)}</p>
      {it.scenarios.length > 0 && (
        <ol class="ev-claims">
          {it.scenarios.map((sc, i) => (
            <ScenarioCard key={sc.key} sc={sc} n={i + 1} lang={lang} />
          ))}
        </ol>
      )}
      {it.questions.length > 0 && (
        <div class="ev-field sem-questions">
          <h4 class="ev-label">{sl(lang, 'sem.ctx.questions')}</h4>
          <ul class="ev-notes">
            {it.questions.map((q) => (
              <li key={q.key} class="ev-note">
                <p class="ev-text">
                  <strong>{q.question !== null ? q.question : sl(lang, 'sem.interp.noSummary')}</strong>
                </p>
                {q.why !== null && (
                  <p class="ev-text">
                    <span class="note">{sl(lang, 'sem.ctx.questionWhy')}: </span>
                    {q.why}
                  </p>
                )}
                {q.scenarios.length > 0 && (
                  <p class="note">
                    {sl(lang, 'sem.ctx.questionScenarios', {
                      list: q.scenarios.map((s) => (s.summary !== null ? s.summary : s.id)).join(' · '),
                    })}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function ContextSection({ sem, lang, onEditContext }: { sem: SemanticView; lang: Lang; onEditContext?: () => void }) {
  const hasQuestions = sem.scenarioGroups.some((g) => g.interpretation.questions.length > 0)
  const ctxKey: SemanticKey = sem.contextKind === 'absent' ? 'sem.ctx.absent' : sem.contextKind === 'null' ? 'sem.ctx.null' : 'sem.ctx.known'
  return (
    <section class="ev-section" aria-labelledby="sem-ctx-title">
      <h3 id="sem-ctx-title" class="ev-h">{sl(lang, 'sem.ctx.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'sem.ctx.note')}</p>
      <p class="note">{sl(lang, ctxKey)}</p>
      {sem.scenarioGroups.length === 0 ? (
        <p class="ev-warning">{sl(lang, 'sem.ctx.none')}</p>
      ) : (
        sem.scenarioGroups.map((g) => <ScenarioGroupBlock key={g.interpretation.key} g={g} lang={lang} />)
      )}
      {hasQuestions && <p class="note" role="note">{sl(lang, 'sem.ctx.questionsNote')}</p>}
      {onEditContext !== undefined && (
        <Fragment>
          <p>
            <button type="button" class="btn btn--secondary btn--sm" onClick={onEditContext}>{sl(lang, 'sem.ctx.editContext')}</button>
          </p>
          <p class="note">{sl(lang, 'sem.ctx.editNote')}</p>
        </Fragment>
      )}
    </section>
  )
}

// ─── Assessments ─────────────────────────────────────────────────────────────

function TargetCard({ t, lang }: { t: AssessmentTargetView; lang: Lang }) {
  const kindLabel = t.targetKind === 'claim' ? sl(lang, 'sem.assess.kind.claim') : t.targetKind === 'interpretation' ? sl(lang, 'sem.assess.kind.interpretation') : sl(lang, 'sem.assess.kind.unknown')
  const stateKey: SemanticKey = `sem.assess.state.${t.state}`
  const b = t.body
  const verdict = t.verdict !== null ? t.verdict : b !== null ? b.verdict : null
  return (
    <li class={`ev-claim sem-target sem-target--${t.state}`}>
      <h3 class="ev-claim__title">
        {kindLabel}: <span class="ev-literal">{t.targetId !== null ? t.targetId : '—'}</span>
      </h3>
      {t.targetText !== null && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.assess.targetText')}</h4>
          <p class="ev-text">{t.targetText}</p>
        </div>
      )}
      <CardCitation cardKey={t.key} groups={assessmentCitationGroups(t.body)} lang={lang} />
      <p class="ev-text">
        <strong>{sl(lang, stateKey)}</strong>
      </p>
      {verdict !== null && (
        <p class="ev-text">
          {sl(lang, 'sem.assess.verdict')}: <strong>{slKnown(lang, 'sem.assess.verdict.', verdict)}</strong>
        </p>
      )}
      {t.origin === 'own' && <p class="note">{sl(lang, 'sem.assess.origin.own')}</p>}
      {t.origin === 'inherited' && <p class="note">{sl(lang, 'sem.assess.origin.inherited', { producer: t.producer ?? '?' })}</p>}
      {t.revises !== null && (
        <p class="note">
          {sl(lang, 'sem.assess.revises', {
            was: t.revises.verdict !== null ? slKnown(lang, 'sem.assess.verdict.', t.revises.verdict) : '?',
            sourced: t.revises.sourced === true ? sl(lang, 'sem.assess.revisesSourced') : t.revises.sourced === false ? sl(lang, 'sem.assess.revisesUnsourced') : '',
          })}
        </p>
      )}
      {t.producedBy !== null && <p class="note">{sl(lang, 'sem.assess.producedBy', { task: t.producedBy })}</p>}
      {t.structureIssues.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.assess.issues')}</h4>
          <ul class="review-list">
            {t.structureIssues.map((i, k) => (
              <li key={k}>
                <code>{i.code}</code> {i.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {b === null ? (
        <p class="note">{sl(lang, 'sem.assess.noBody')}</p>
      ) : (
        <Fragment>
          {b.explanation !== null && (
            <div class="ev-field">
              <h4 class="ev-label">{sl(lang, 'sem.assess.explanation')}</h4>
              <p class="ev-text">{b.explanation}</p>
            </div>
          )}
          <NoteList label={sl(lang, 'sem.assess.conditions')} notes={b.conditions} lang={lang} scope={`${t.key}/cond`} />
          <SpanList label={sl(lang, 'sem.assess.counter')} spans={b.counter} lang={lang} scope={`${t.key}/counter`} role="counter" />
          <NoteList label={sl(lang, 'sem.assess.missing')} notes={b.missingPremises} lang={lang} scope={`${t.key}/miss`} />
          <NoteList label={sl(lang, 'sem.assess.alternatives')} notes={b.alternatives} lang={lang} scope={`${t.key}/alt`} />
          <SpanList label={sl(lang, 'sem.assess.evidence')} spans={b.evidence} lang={lang} scope={`${t.key}/ev`} role="support" />
          {b.checks.length > 0 && (
            <div class="ev-field">
              <h4 class="ev-label">{sl(lang, 'sem.assess.checks')}</h4>
              {b.checks.map((c, i) => (
                <NoteList key={c.name} label={c.name} notes={[c.note]} lang={lang} scope={`${t.key}/chk${i}`} />
              ))}
            </div>
          )}
          <DetailList label={sl(lang, 'sem.assess.detail')} items={b.detail} />
        </Fragment>
      )}
    </li>
  )
}

function CoverageLine({ a, lang }: { a: StageAssessmentView; lang: Lang }) {
  const cov = a.semanticCoverage
  const key: SemanticKey = a.coverageKnown && cov !== null ? (`sem.assess.cov.${cov}` as SemanticKey) : 'sem.assess.cov.unknown'
  const known = new Set(['complete', 'partial', 'none', 'unavailable', 'no-targets', 'unassessed'])
  const n = (v: number | null): string => (v === null ? sl(lang, 'sem.assess.countUnknown') : String(v))
  return (
    <div class="ev-field">
      <p class="ev-text">
        <strong>{sl(lang, 'sem.assess.coverage')}:</strong>{' '}
        {a.coverageKnown && cov !== null && !known.has(cov) ? cov : sl(lang, key)}
      </p>
      {a.coverageKnown && (
        <p class="note">
          {sl(lang, 'sem.assess.counts', {
            targets: n(a.counts.targets),
            assessed: n(a.counts.assessed),
            unassessed: n(a.counts.unassessed),
            invalid: n(a.counts.invalid),
            conflicting: n(a.counts.conflicting),
            unavailable: n(a.counts.unavailable),
          })}
        </p>
      )}
      {a.reason !== null && <p class="note">{sl(lang, 'sem.assess.reason', { reason: a.reason })}</p>}
      {a.unavailableReason !== null && <p class="note">{sl(lang, 'sem.assess.reason', { reason: a.unavailableReason })}</p>}
    </div>
  )
}

function AssessmentStage({ sem, lang, withName }: { sem: SemanticStage; lang: Lang; withName: boolean }) {
  const a = sem.assessment
  if (a === null) return null
  return (
    <section class="ev-stage" aria-label={stageTitle(lang, sem.stage)}>
      {withName && <h3 class="ev-stage__title">{stageTitle(lang, sem.stage)}</h3>}
      <StageStateLine stage={sem.stage} lang={lang} />
      <CoverageLine a={a} lang={lang} />
      {a.targets.length === 0 && <p class="note">{sl(lang, 'sem.assess.noTargets')}</p>}
      <ol class="ev-claims">
        {a.targets.map((t) => (
          <TargetCard key={t.key} t={t} lang={lang} />
        ))}
      </ol>
      {a.unknownTargets.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.assess.unknownTargets')}</h4>
          <ul class="ev-notes">
            {a.unknownTargets.map((u, i) => (
              <li key={i} class="ev-note">
                {sl(lang, 'sem.assess.unknownTarget', { index: u.index !== null ? u.index + 1 : '?', kind: u.targetKind ?? '', id: u.targetId ?? '' })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function AssessmentsSection({ sem, lang }: { sem: SemanticView; lang: Lang }) {
  return (
    <section class="ev-section" aria-labelledby="sem-assess-title">
      <h3 id="sem-assess-title" class="ev-h">{sl(lang, 'sem.assess.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'sem.assess.note')}</p>
      {sem.assessmentState === 'no-stage' && <p class="note">{sl(lang, 'sem.assess.noStage')}</p>}
      {sem.assessmentState === 'not-recorded' && <p class="ev-warning">{sl(lang, 'sem.assess.notRecorded')}</p>}
      {sem.assessmentState === 'recorded' && sem.assessmentMissing.length > 0 && (
        <p class="note ev-warning">{sl(lang, 'sem.assess.missingStage', { list: sem.assessmentMissing.map((s) => stageTitle(lang, s)).join(', ') })}</p>
      )}
      {sem.finalAssessment !== null && (
        <Fragment>
          <h4 class="ev-label">{sl(lang, 'sem.assess.final')}</h4>
          <AssessmentStage sem={sem.finalAssessment} lang={lang} withName={false} />
        </Fragment>
      )}
      {sem.provisionalAssessments.length > 0 && (
        <Fragment>
          <h4 class="ev-label">{sl(lang, 'sem.assess.provisional')}</h4>
          <p class="note" role="note">{sl(lang, 'sem.assess.provisionalNote')}</p>
          {sem.provisionalAssessments.map((s) => (
            <AssessmentStage key={s.stage.taskId} sem={s} lang={lang} withName={true} />
          ))}
        </Fragment>
      )}
      {sem.earlierAssessments.length > 0 && (
        <details class="ev-more ev-earlier">
          <summary>{sl(lang, 'sem.assess.earlier')}</summary>
          {sem.earlierAssessments.map((s) => (
            <AssessmentStage key={s.stage.taskId} sem={s} lang={lang} withName={true} />
          ))}
        </details>
      )}
    </section>
  )
}

// ─── Inventory and comparison ────────────────────────────────────────────────

function ObservationCard({ o, n, lang }: { o: ObservationView; n: number; lang: Lang }) {
  const vKey: SemanticKey = `sem.inv.verif.${o.verification}`
  return (
    <li class="ev-claim sem-observation">
      <h4 class="ev-claim__title">{sl(lang, 'sem.inv.observationN', { n })}</h4>
      <p class="ev-assertion">{o.assertion !== null ? o.assertion : sl(lang, 'sem.inv.noAssertion')}</p>
      <CardCitation cardKey={o.key} groups={observationCitationGroups(o)} lang={lang} />
      {o.id !== null && (
        <p class="note">
          {sl(lang, 'sem.interp.id', { id: '' })}
          <span class="ev-literal">{o.id}</span>
        </p>
      )}
      <p class="note">{sl(lang, vKey)}</p>
      <NoteList label={sl(lang, 'sem.inv.actor')} notes={o.actor} lang={lang} scope={`${o.key}/actor`} />
      <NoteList label={sl(lang, 'sem.inv.scope')} notes={o.scope} lang={lang} scope={`${o.key}/scope`} />
      <NoteList label={sl(lang, 'sem.inv.conditions')} notes={o.conditions} lang={lang} scope={`${o.key}/cond`} />
      <NoteList label={sl(lang, 'sem.inv.exceptions')} notes={o.exceptions} lang={lang} scope={`${o.key}/exc`} />
      <NoteList label={sl(lang, 'sem.inv.missing')} notes={o.missingPremises} lang={lang} scope={`${o.key}/miss`} />
      <NoteList label={sl(lang, 'sem.inv.alternatives')} notes={o.alternatives} lang={lang} scope={`${o.key}/alt`} />
      <SpanList label={sl(lang, 'sem.inv.supporting')} spans={o.supporting} lang={lang} scope={`${o.key}/s`} role="support" />
      <SpanList label={sl(lang, 'sem.inv.counter')} spans={o.counter} lang={lang} scope={`${o.key}/c`} role="counter" />
      <DetailList label={sl(lang, 'sem.inv.detail')} items={o.detail} />
    </li>
  )
}

function InventorySection({ sem, lang }: { sem: SemanticView; lang: Lang }) {
  const b = sem.blind
  const inv = sem.inventory
  const cmp = sem.comparison
  const blindKey: SemanticKey =
    b.kind === 'completed'
      ? 'sem.inv.blind.completed'
      : b.kind === 'unconfirmed'
        ? 'sem.inv.blind.unconfirmed'
        : b.kind === 'not-performed'
          ? 'sem.inv.blind.not-performed'
          : b.kind === 'inventory-incomplete'
            ? 'sem.inv.blind.inventory-incomplete'
            : b.kind === 'comparison-pending'
              ? 'sem.inv.blind.comparison-pending'
              : b.kind === 'comparison-incomplete'
                ? 'sem.inv.blind.comparison-incomplete'
                : b.kind === 'not-recorded'
                  ? 'sem.inv.blind.not-recorded'
                  : 'sem.inv.blind.unreadable'
  const state = b.kind === 'inventory-incomplete' ? (b.inventoryState ?? '?') : (b.comparisonState ?? '?')
  return (
    <section class="ev-section" aria-labelledby="sem-inv-title">
      <h3 id="sem-inv-title" class="ev-h">{sl(lang, 'sem.inv.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'sem.inv.note')}</p>
      <p class={`ev-text sem-blind sem-blind--${b.kind}`}>
        <strong>{sl(lang, blindKey, { state })}</strong>
      </p>
      {b.reason !== null && b.kind === 'not-performed' && (
        <p class="note">
          {b.reason === 'baseline-global-only'
            ? sl(lang, 'sem.inv.blind.reason.baseline-global-only')
            : b.reason === 'job-frozen-without-blind-inventory'
              ? sl(lang, 'sem.inv.blind.reason.job-frozen-without-blind-inventory')
              : b.reason}
        </p>
      )}
      {b.reported !== null && <p class="note">{sl(lang, 'sem.inv.blind.reported', { status: b.reported })}</p>}

      {inv !== null && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.inv.inventory')}</h4>
          <p class="note">
            {sl(lang, 'sem.inv.state', {
              state: stateText(lang, inv.taskState),
              partial: inv.origin === 'partial' ? ` · ${sl(lang, 'sem.origin.partial')}` : '',
            })}
          </p>
          <p class={inv.technicalComplete ? 'note' : 'note ev-warning'}>{sl(lang, inv.technicalComplete ? 'sem.inv.technicalComplete' : 'sem.inv.technicalIncomplete')}</p>
          {inv.isolation !== null && (
            <div class="ev-field">
              <h5 class="ev-label">{sl(lang, 'sem.inv.isolation')}</h5>
              {inv.isolation.policy !== null && <p class="note">{sl(lang, 'sem.inv.isolation.policy', { policy: inv.isolation.policy })}</p>}
              <p class="note">
                {sl(lang, inv.isolation.priorFindingsVisible === false ? 'sem.inv.isolation.prior.no' : inv.isolation.priorFindingsVisible === true ? 'sem.inv.isolation.prior.yes' : 'sem.inv.isolation.prior.unknown')}
              </p>
              {inv.isolation.visibleInputs.length > 0 && <p class="note">{sl(lang, 'sem.inv.isolation.inputs', { list: joinList(inv.isolation.visibleInputs) })}</p>}
            </div>
          )}
          {inv.digest !== null && (
            <p class="note">
              {sl(lang, 'sem.inv.digest', { digest: '' })}
              <code class="review-hash">{inv.digest}</code>
            </p>
          )}
          {inv.issues.length > 0 && (
            <div class="ev-field">
              <h5 class="ev-label">{sl(lang, 'sem.inv.issues')}</h5>
              <ul class="review-list">
                {inv.issues.map((i, k) => (
                  <li key={k}>
                    <code>{i.code}</code> {i.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!inv.observationsKnown ? (
            <p class="ev-warning">{sl(lang, 'sem.inv.unreadable')}</p>
          ) : inv.observations.length === 0 ? (
            <p class="note">{sl(lang, 'sem.inv.noObservations')}</p>
          ) : (
            <ol class="ev-claims">
              {inv.observations.map((o, i) => (
                <ObservationCard key={o.key} o={o} n={i + 1} lang={lang} />
              ))}
            </ol>
          )}
          <NoteList label={sl(lang, 'sem.inv.missingPremises')} notes={inv.missingPremises} lang={lang} scope={`${inv.taskId}/invmiss`} />
        </div>
      )}

      {cmp !== null && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'sem.cmp.heading')}</h4>
          <p class="note">
            {sl(lang, 'sem.cmp.state', {
              state: stateText(lang, cmp.taskState),
              partial: cmp.origin === 'partial' ? ` · ${sl(lang, 'sem.origin.partial')}` : '',
            })}
          </p>
          {cmp.blindPerformed === null && <p class="note ev-warning">{sl(lang, 'sem.cmp.noRecord')}</p>}
          {cmp.blindPerformed === false && (
            <p class="note ev-warning">
              {sl(lang, 'sem.cmp.nonBlind')}
              {cmp.blindReason === 'no-inventory-supplied'
                ? ` ${sl(lang, 'sem.cmp.reason.no-inventory-supplied')}`
                : cmp.blindReason === 'inventory-malformed'
                  ? ` ${sl(lang, 'sem.cmp.reason.inventory-malformed')}`
                  : cmp.blindReason !== null
                    ? ` ${cmp.blindReason}`
                    : ''}
            </p>
          )}
          {cmp.blindPerformed === true && cmp.inventoryStatus !== null && <p class="note">{sl(lang, 'sem.cmp.inventoryStatus', { status: cmp.inventoryStatus })}</p>}
          {cmp.blindPerformed === true && cmp.independentInventoryComplete === false && <p class="note ev-warning">{sl(lang, 'sem.cmp.notComplete')}</p>}
          {cmp.hasComparison && cmp.entries.length === 0 && <p class="note">{sl(lang, 'sem.cmp.none')}</p>}
          {cmp.entries.length > 0 && (
            <ul class="ev-notes">
              {cmp.entries.map((e, i) => (
                <li key={i} class="ev-note">
                  <p class="ev-text">
                    <strong>{sl(lang, 'sem.cmp.entry', { id: e.observationId !== null ? e.observationId : `#${i + 1}` })}</strong>
                  </p>
                  {e.relation !== null && <p class="ev-text">{sl(lang, 'sem.cmp.relation', { relation: e.relation })}</p>}
                  {e.claimIds.length > 0 && <p class="note">{sl(lang, 'sem.cmp.claims', { list: joinList(e.claimIds) })}</p>}
                  {e.interpretationIds.length > 0 && <p class="note">{sl(lang, 'sem.cmp.interps', { list: joinList(e.interpretationIds) })}</p>}
                  {e.note.text !== null && <p class="ev-text">{e.note.text}</p>}
                  <SpanList spans={e.note.evidence} lang={lang} scope={`${cmp.taskId}/cmp${i}`} />
                  <DetailList items={e.note.detail} />
                </li>
              ))}
            </ul>
          )}
          {cmp.accounted.length > 0 && <p class="note">{sl(lang, 'sem.cmp.accounted', { list: joinList(cmp.accounted) })}</p>}
          {cmp.unaccounted.length > 0 && <p class="note ev-warning">{sl(lang, 'sem.cmp.unaccounted', { list: joinList(cmp.unaccounted) })}</p>}
          {cmp.invalidEntryIndexes.length > 0 && <p class="note ev-warning">{sl(lang, 'sem.cmp.invalid', { list: joinList(cmp.invalidEntryIndexes.map((i) => String(i + 1))) })}</p>}
          {cmp.allAddressed === true && <p class="note">{sl(lang, 'sem.cmp.allAddressed')}</p>}
          {cmp.allAddressed === false && <p class="note ev-warning">{sl(lang, 'sem.cmp.notAllAddressed')}</p>}
          {cmp.hostNote !== null && <p class="note">{sl(lang, 'sem.cmp.hostNote', { note: cmp.hostNote })}</p>}
        </div>
      )}
    </section>
  )
}

// ─── Revision impact on interpretations ──────────────────────────────────────

function ImpactBlock({ envelope, lang }: { envelope: ReviewEnvelope; lang: Lang }) {
  const impact = useMemo(() => readInterpretationImpact(envelope.changeImpact), [envelope])
  if (impact === null) return null
  const reasonKey = (r: string): string => {
    const k = `sem.impact.reasonUnavailable.${r}`
    return slKnownText(lang, k, r)
  }
  return (
    <section class="ev-section" aria-labelledby="sem-impact-title">
      <h3 id="sem-impact-title" class="ev-h">{sl(lang, 'sem.impact.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'sem.impact.note')}</p>
      {impact.status === 'not-evaluated' && <p class="ev-warning">{sl(lang, 'sem.impact.notEvaluated')}</p>}
      {impact.status === 'unreadable' && <p class="ev-warning">{sl(lang, 'sem.impact.unreadable')}</p>}
      {impact.status === 'unavailable' && <p class="ev-warning">{sl(lang, 'sem.impact.unavailable', { reason: reasonKey(impact.reason ?? '') })}</p>}
      {(impact.status === 'available' || impact.status === 'partial') && (
        <Fragment>
          {impact.status === 'partial' && <p class="note ev-warning">{sl(lang, 'sem.impact.partial')}</p>}
          {impact.upstreamClaimImpact === 'unavailable' && <p class="note ev-warning">{sl(lang, 'sem.impact.upstreamUnavailable')}</p>}
          {impact.previousStage !== null && (
            <p class="note">{sl(lang, 'sem.impact.previousStage', { task: impact.previousStage.taskId, state: impact.previousStage.state })}</p>
          )}
          <div class="ev-field">
            <h4 class="ev-label">{sl(lang, 'sem.impact.stale')}</h4>
            {impact.stale.length === 0 ? (
              <p class="note">{sl(lang, 'sem.impact.none')}</p>
            ) : (
              <ul class="ev-notes">
                {impact.stale.map((s) => (
                  <li key={s.id} class="ev-note">
                    <p class="ev-text"><span class="ev-literal">{s.id}</span></p>
                    {s.reasons.length > 0 && (
                      <ul class="review-list">
                        {s.reasons.map((r, i) => <li key={i}>{reasonText(lang, r)}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {impact.unverifiable.length > 0 && (
            <div class="ev-field">
              <h4 class="ev-label">{sl(lang, 'sem.impact.unverifiable')}</h4>
              <ul class="ev-notes">
                {impact.unverifiable.map((u, i) => (
                  <li key={`${u.id}-${i}`} class="ev-note">
                    <span class="ev-literal">{u.id}</span> — {slKnownText(lang, `sem.impact.unverifiableReason.${u.reason}`, u.reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {impact.unchanged.length > 0 && (
            <div class="ev-field">
              <h4 class="ev-label">{sl(lang, 'sem.impact.unchanged')}</h4>
              <ul class="ev-notes">
                {impact.unchanged.map((id) => (
                  <li key={id} class="ev-note"><span class="ev-literal">{id}</span></li>
                ))}
              </ul>
            </div>
          )}
        </Fragment>
      )}
    </section>
  )
}

/** A label for a full key the product knows; anything else is shown literally. */
function slKnownText(lang: Lang, fullKey: string, fallback: string): string {
  const prefixEnd = fullKey.lastIndexOf('.') + 1
  const known = slKnown(lang, fullKey.slice(0, prefixEnd), fullKey.slice(prefixEnd))
  return known === fullKey.slice(prefixEnd) ? fallback : known
}

// ─── The section ─────────────────────────────────────────────────────────────

export function ReviewSemantic({
  envelope,
  sem,
  lang,
  onEditContext,
}: {
  envelope: ReviewEnvelope
  sem: SemanticView
  lang: Lang
  /** Returns to the existing draft screen. Starts nothing by itself. */
  onEditContext?: () => void
}) {
  return (
    <section class="review-card paper-card on-paper ev-root sem-root" aria-labelledby="sem-heading">
      <h2 id="sem-heading" class="review-h2" tabIndex={-1}>{sl(lang, 'sem.heading')}</h2>
      <p class="note" role="note">{sl(lang, 'sem.disclaimer')}</p>
      {sem.incompleteStages.length > 0 && (
        <p class="note ev-warning" role="note">{sl(lang, 'sem.incomplete', { list: sem.incompleteStages.map((s) => stageTitle(lang, s)).join(', ') })}</p>
      )}
      <InterpretationsSection sem={sem} lang={lang} />
      <ContextSection sem={sem} lang={lang} {...(onEditContext !== undefined ? { onEditContext } : {})} />
      <AssessmentsSection sem={sem} lang={lang} />
      <RelationsSection rel={sem.relations} lang={lang} reconciliation={sem.reconciliationRelations} />
      <InventorySection sem={sem} lang={lang} />
      <ImpactBlock envelope={envelope} lang={lang} />
    </section>
  )
}
