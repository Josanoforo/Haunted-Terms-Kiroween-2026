/**
 * ReviewRelations — first vertical: how a rule relates to an exception or limitation, as the retained review says it.
 *
 * Reads ONLY the pure view model of ../lib/review-semantic (`SemanticView.relations`), built from the validated
 * envelope the screen already holds. Rendering and switching language send nothing: there is no create / run /
 * resume / cancel / provider call in this file.
 *
 * Kept distinct on screen, never merged into one signal: what the MODEL judged (relation kind, scope verdict,
 * conditions, alternatives), what the HOST checked (the quotes locate in the retained originals, references exist,
 * the structure is complete) and what the stage could not evaluate. A located quote is never presented as proof that
 * the relation is right, that one passage prevails, or that anything is valid or in force. A missing or uncertain
 * relation never grants a benefit. Model text is untrusted and is only ever rendered as text nodes.
 */

import { Fragment } from 'preact'
import type { Lang } from '../lib/locale'
import { sl, slKnown, type SemanticKey } from '../lib/review-semantic-locale'
import type { RelationProvenanceView, RelationSideView, RelationView, RelationsView, AnchorsView } from '../lib/review-semantic'
import { relationCitationGroups } from '../lib/review-card-citation'
import { CardCitation, DetailList, NoteList, SpanList } from './ReviewEvidence'

const joinList = (xs: readonly string[]): string => xs.join(', ')

function kindText(lang: Lang, kind: string | null): string {
  if (kind === null) return sl(lang, 'rel.kind.unknown')
  return slKnown(lang, 'rel.kind.', kind)
}

function Side({ title, side, lang, scope, role }: { title: string; side: RelationSideView; lang: Lang; scope: string; role: 'support' | 'counter' }) {
  return (
    <div class="ev-field">
      <h4 class="ev-label">{title}</h4>
      {side.statement !== null && (
        <Fragment>
          <p class="note">{sl(lang, 'rel.statement')}</p>
          <p class="ev-text">{side.statement}</p>
        </Fragment>
      )}
      {side.propositionRef !== null && <p class="note">{sl(lang, 'rel.ref', { ref: side.propositionRef })}</p>}
      {side.evidence.length === 0 ? <p class="note ev-warning">{sl(lang, 'rel.noQuotes')}</p> : <SpanList label={sl(lang, 'rel.quotes')} spans={side.evidence} lang={lang} scope={scope} role={role} />}
    </div>
  )
}

function Provenance({ p, lang }: { p: RelationProvenanceView | null; lang: Lang }) {
  if (p === null) return <p class="note">{sl(lang, 'rel.prov.notRecorded')}</p>
  return (
    <div class="ev-field">
      <h4 class="ev-label">{sl(lang, 'rel.prov.label')}</h4>
      <p class={p.state === 'bound' ? 'note' : 'note ev-warning'}>{slKnown(lang, 'rel.prov.state.', p.state)}</p>
      {p.candidates.length > 0 && (
        <ul class="ev-notes">
          {p.candidates.map((c) => (
            <li key={c.candidateId} class="ev-note">
              {sl(lang, 'rel.prov.candidate', { id: c.candidateId, cp: slKnown(lang, 'rel.prov.cp.', c.counterpart), rule: slKnown(lang, 'rel.prov.rule.', c.rule) })}
            </li>
          ))}
        </ul>
      )}
      {p.ruleProposition !== null && p.ruleProposition !== 'no-reference' && <p class="note">{sl(lang, 'rel.prov.prop.rule', { state: slKnown(lang, 'rel.prov.prop.', p.ruleProposition) })}</p>}
      {p.counterpartProposition !== null && p.counterpartProposition !== 'no-reference' && (
        <p class="note">{sl(lang, 'rel.prov.prop.counterpart', { state: slKnown(lang, 'rel.prov.prop.', p.counterpartProposition) })}</p>
      )}
    </div>
  )
}

function RelationCard({ r, n, lang }: { r: RelationView; n: number; lang: Lang }) {
  const presKey: SemanticKey = `rel.pres.${r.presentation}`
  const struct: SemanticKey = r.structure === 'valid' ? 'sem.struct.valid' : r.structure === 'invalid' ? 'sem.struct.invalid' : 'sem.struct.unknown'
  const warn = r.presentation === 'rejected-structure' || r.presentation === 'uncertain'
  return (
    <li class="ev-claim sem-card">
      <h3 class="ev-claim__title">{sl(lang, 'rel.n', { n })}</h3>
      <p class="ev-assertion">{sl(lang, 'rel.kind', { kind: kindText(lang, r.kind) })}</p>
      <CardCitation cardKey={r.key} groups={relationCitationGroups(r)} lang={lang} />
      {r.id !== null && (
        <p class="note">
          {sl(lang, 'rel.id', { id: '' })}
          <span class="ev-literal">{r.id}</span>
        </p>
      )}
      <p class={warn ? 'ev-text ev-warning' : 'ev-text'}>
        <strong>{sl(lang, presKey)}</strong>
      </p>
      {r.downgraded && <p class="note ev-warning">{sl(lang, 'rel.downgraded')}</p>}
      {r.abstention !== null && <p class="note">{sl(lang, 'rel.abstention', { reason: r.abstention })}</p>}
      {r.conflictsWith.length > 0 && <p class="note ev-warning">{sl(lang, 'rel.conflict', { list: joinList(r.conflictsWith) })}</p>}
      <Side title={sl(lang, 'rel.rule')} side={r.rule} lang={lang} scope={`${r.key}/rule`} role="support" />
      <Side title={sl(lang, 'rel.counterpart')} side={r.counterpart} lang={lang} scope={`${r.key}/cp`} role="support" />
      <div class="ev-field">
        <h4 class="ev-label">{sl(lang, 'rel.scope.heading')}</h4>
        {r.scope.verdict !== null ? (
          <p class="ev-text">{sl(lang, 'rel.scope.verdict', { verdict: slKnown(lang, 'rel.scope.verdict.', r.scope.verdict) })}</p>
        ) : (
          <p class="note">{sl(lang, 'rel.scope.none')}</p>
        )}
        {r.scope.explanation !== null && <p class="ev-text">{r.scope.explanation}</p>}
        <SpanList spans={r.scope.evidence} lang={lang} scope={`${r.key}/scope`} role="support" />
      </div>
      {r.explanation !== null && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rel.explanation')}</h4>
          <p class="ev-text">{r.explanation}</p>
        </div>
      )}
      <NoteList label={sl(lang, 'rel.conditions')} notes={r.conditions} lang={lang} scope={`${r.key}/cond`} />
      <NoteList label={sl(lang, 'rel.alternatives')} notes={r.alternatives} lang={lang} scope={`${r.key}/alt`} />
      <NoteList label={sl(lang, 'rel.missing')} notes={r.missingPremises} lang={lang} scope={`${r.key}/miss`} />
      <SpanList label={sl(lang, 'rel.counter')} spans={r.counter} lang={lang} scope={`${r.key}/counter`} role="counter" />
      {r.candidateIds.length > 0 && <p class="note">{sl(lang, 'rel.candidateIds', { list: joinList(r.candidateIds) })}</p>}
      <Provenance p={r.provenance} lang={lang} />
      <div class={`sem-struct sem-struct--${r.structure}`}>
        <p class="note">
          <strong>{sl(lang, 'sem.struct.label')}:</strong> {sl(lang, struct)}
        </p>
        {r.issues.length > 0 && (
          <ul class="review-list">
            {r.issues.map((i, k) => (
              <li key={k}>
                <code>{i.code}</code> {i.message}
              </li>
            ))}
          </ul>
        )}
      </div>
      <DetailList label={sl(lang, 'rel.detail')} items={r.detail} />
    </li>
  )
}

type Variant = 'plain' | 'later' | 'reconciliation'

function stateNote(rel: RelationsView, lang: Lang, variant: Variant = 'plain') {
  const rec = variant === 'reconciliation'
  if (rel.state === 'not-evaluated') {
    const reason = rel.reason !== null ? slKnown(lang, 'rel.reason.', rel.reason) : sl(lang, 'rel.state.unreadable')
    return <p class="ev-warning">{sl(lang, rec ? 'rel.rec.state.not-evaluated' : 'rel.state.not-evaluated', { reason })}</p>
  }
  if (rel.state === 'unavailable') return <p class="ev-warning">{sl(lang, rec ? 'rel.rec.state.unavailable' : 'rel.state.unavailable', { code: rel.unavailableCode ?? '?' })}</p>
  if (rel.state === 'unreadable') return <p class="ev-warning">{sl(lang, rec ? 'rel.rec.state.unreadable' : 'rel.state.unreadable')}</p>
  if (rel.origin === 'partial' || rel.reportedStatus === 'partial' || rel.truncated === true) return <p class="note ev-warning">{sl(lang, rec ? 'rel.rec.state.partial' : 'rel.state.partial')}</p>
  return null
}

function Anchors({ a, lang }: { a: AnchorsView; lang: Lang }) {
  return (
    <div class="ev-field">
      <h4 class="ev-label">{sl(lang, 'rel.rec.anchors.heading')}</h4>
      <p class="note">{sl(lang, 'rel.rec.anchors.note')}</p>
      {a.inventoryDigest !== null && (
        <p class="note">
          {sl(lang, 'rel.rec.source.digest', { digest: '' })}
          <code class="review-hash">{a.inventoryDigest}</code>
        </p>
      )}
      {a.inventoryComplete === false && <p class="note ev-warning">{sl(lang, 'rel.rec.source.partial', { status: a.inventoryStatus ?? '?' })}</p>}
      {a.included.length === 0 ? (
        <p class="note">{sl(lang, 'rel.rec.anchors.noneIncluded')}</p>
      ) : (
        <p class="note">{sl(lang, 'rel.rec.anchors.included', { list: joinList(a.included.map((x) => x.ref)) })}</p>
      )}
      {a.omittedByPropositionLimit > 0 && <p class="note ev-warning">{sl(lang, 'rel.rec.anchors.omittedLimit', { n: a.omittedByPropositionLimit })}</p>}
      {a.excluded.length > 0 && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rel.rec.anchors.excluded')}</h5>
          <ul class="ev-notes">
            {a.excluded.map((x, k) => (
              <li key={`${x.ref ?? x.itemId ?? ''}/${k}`} class="ev-note">
                {sl(lang, 'rel.rec.anchors.excludedItem', { ref: x.ref ?? x.itemId ?? `#${k + 1}`, reason: slKnown(lang, 'rel.rec.excl.', x.reason) })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/**
 * Relations as one section. With `reconciliation` omitted (undefined) it is the single section it always was. With it
 * given (even null), two distinct sections are shown: what the reconciliation received BEFORE the final reading, and the
 * later relation stage, which is labelled as a later interpretation that did not influence the reading.
 */
export function RelationsSection({ rel, lang, reconciliation }: { rel: RelationsView | null; lang: Lang; reconciliation?: RelationsView | null }) {
  if (reconciliation === undefined) return <RelationsBlock rel={rel} lang={lang} variant="plain" />
  return (
    <Fragment>
      {reconciliation !== null && <RelationsBlock rel={reconciliation} lang={lang} variant="reconciliation" />}
      <RelationsBlock rel={rel} lang={lang} variant="later" priorRecorded={reconciliation !== null} />
    </Fragment>
  )
}

function RelationsBlock({ rel, lang, variant, priorRecorded = true }: { rel: RelationsView | null; lang: Lang; variant: Variant; priorRecorded?: boolean }) {
  const recv = variant === 'reconciliation'
  const titleId = recv ? 'rel-rec-title' : 'rel-title'
  if (rel === null) {
    return (
      <section class="ev-section" aria-labelledby={titleId}>
        <h3 id={titleId} class="ev-h">{sl(lang, 'rel.heading')}</h3>
        {variant === 'later' && <p class="note" role="note">{sl(lang, 'rel.later.note')}</p>}
        {variant === 'later' && !priorRecorded && <p class="ev-warning">{sl(lang, 'rel.later.noPrior')}</p>}
        <p class="ev-warning">{sl(lang, 'rel.absent')}</p>
      </section>
    )
  }
  const inp = rel.input
  return (
    <section class="ev-section" aria-labelledby={titleId}>
      <h3 id={titleId} class="ev-h">{sl(lang, recv ? 'rel.rec.heading' : 'rel.heading')}</h3>
      {variant === 'later' && <p class="note" role="note">{sl(lang, 'rel.later.note')}</p>}
      {variant === 'later' && !priorRecorded && <p class="ev-warning">{sl(lang, 'rel.later.noPrior')}</p>}
      <p class="note" role="note">{sl(lang, recv ? 'rel.rec.note' : 'rel.note')}</p>
      {stateNote(rel, lang, variant)}
      {recv && rel.anchors !== undefined && rel.anchors !== null && <Anchors a={rel.anchors} lang={lang} />}
      {inp !== null && inp.sent === true && (
        <p class="note">
          {sl(lang, recv ? 'rel.rec.input.line' : 'rel.input.line', { propositions: inp.propositions ?? '?', anchored: inp.anchored ?? '?', candidates: inp.candidates ?? '?' })}
        </p>
      )}
      {inp !== null && ((inp.droppedByBudget ?? 0) > 0 || inp.skippedQueries > 0) && (
        <p class="note">{sl(lang, 'rel.input.dropped', { n: inp.droppedByBudget ?? 0, q: inp.skippedQueries })}</p>
      )}
      {inp !== null && inp.digest !== null && (
        <p class="note">
          {sl(lang, recv ? 'rel.rec.input.digest' : 'rel.input.digest', { digest: '' })}
          <code class="review-hash">{inp.digest}</code>
        </p>
      )}
      {inp !== null && inp.sent === false && <p class="note">{sl(lang, recv ? 'rel.rec.input.notSent' : 'rel.input.notSent')}</p>}
      {rel.providerCalls !== null && <p class="note">{sl(lang, 'rel.input.calls', { n: rel.providerCalls })}</p>}
      {rel.referenceEdges.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rel.refs.heading')}</h4>
          <p class="note">{sl(lang, 'rel.refs.note')}</p>
          <ul class="ev-notes">
            {rel.referenceEdges.map((e) => (
              <li key={e.edgeId} class="ev-note">
                {sl(lang, 'rel.refs.item', {
                  label: e.label,
                  resolution: e.resolution !== null ? slKnown(lang, 'rel.refs.res.', e.resolution) : '?',
                  destinations: e.destinations.length > 0 ? e.destinations.join('; ') : sl(lang, 'rel.refs.none'),
                  n: e.candidatesSelected ?? '?',
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rel.state === 'evaluated' && rel.relations.length === 0 && <p class="note ev-warning">{sl(lang, recv ? 'rel.rec.empty' : 'rel.empty')}</p>}
      {rel.relations.length > 0 && (
        <ol class="ev-claims">
          {rel.relations.map((r, i) => (
            <RelationCard key={r.key} r={r} n={i + 1} lang={lang} />
          ))}
        </ol>
      )}
      {rel.notEvaluated.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rel.notEvaluated.heading')}</h4>
          <p class="note">{sl(lang, 'rel.notEvaluated.note')}</p>
          <ul class="ev-notes">
            {rel.notEvaluated.map((c) => (
              <li key={c.candidateId} class="ev-note">
                <p class="ev-text">
                  <span class="ev-literal">{c.candidateId}</span>
                </p>
                {c.ruleStatement !== null && <p class="ev-text">{sl(lang, 'rel.notEvaluated.forRule', { statement: c.ruleStatement })}</p>}
                {c.viaReference.length > 0 && <p class="note">{sl(lang, 'rel.via', { list: joinList(c.viaReference) })}</p>}
                <SpanList spans={[c.passage]} lang={lang} scope={`${rel.taskId}/ne/${c.candidateId}`} role="support" />
                {c.cues.length > 0 && <p class="note">{sl(lang, 'rel.cues', { list: joinList(c.cues) })}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rel.unverifiedLinks.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rel.unverified.heading')}</h4>
          <p class="note">{sl(lang, 'rel.unverified.note')}</p>
          <ul class="ev-notes">
            {rel.unverifiedLinks.map((u, k) => (
              <li key={`${u.relationId ?? ''}/${u.candidateId}/${k}`} class="ev-note">
                {sl(lang, 'rel.unverified.item', { id: u.candidateId, relation: u.relationId ?? '?' })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rel.skipped.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rel.skipped.heading')}</h4>
          <ul class="ev-notes">
            {rel.skipped.map((s) => (
              <li key={s.candidateId} class="ev-note">
                {sl(lang, 'rel.skipped.item', { id: s.candidateId, reason: s.reason })}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rel.issues.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rel.issues')}</h4>
          <ul class="review-list">
            {rel.issues.map((i, k) => (
              <li key={k}>
                <code>{i.code}</code> {i.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
