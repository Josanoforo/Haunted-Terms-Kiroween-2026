/**
 * ReviewRevision — K16.6: what the retained review says about an EARLIER review, about the questions it could
 * not close, and about how conditions and exceptions were followed.
 *
 * Two sections, both drawn from the SAME validated envelope the screen already holds (pure readers in
 * ../lib/review-revision). Rendering, expanding a <details> and switching language send nothing: there is no
 * create / run / resume / cancel / provider call anywhere in this file.
 *
 *   ReviewComparison  the explicit link to an earlier review: what changed, what each earlier point became in THIS
 *                     review (pending / linked / superseded / resolved / rejected), earlier questions left pending,
 *                     and new versus reused work. Placed AFTER the current reading, which stays primary.
 *   ReviewOpenPoints  unresolved conditions and exceptions, additional investigations with their outcomes,
 *                     optional requests, and (collapsed) the diagnostic record of procedures and reuse.
 *
 * Boundaries kept here:
 *   - An earlier review's conclusion is HISTORY. It is rendered as plain text under a "history, not a current
 *     finding" label. Its quotes are NEVER run through the current-text span check, never offered as "open in the
 *     original" and never given a position in the current documents; only their identity (earlier document,
 *     version) and a mechanical same / changed / absent relation to the current documents is shown.
 *   - Evidence the CURRENT review cited (links, supersessions, resolutions) goes through SpanList, i.e. it is
 *     verified against the current originals and can open the existing full reader.
 *   - Links, resolutions, purposes and outcomes are labelled as attributed to the model; the host only checked
 *     identities, structure and that cited spans resolve. Nothing is called a legal resolution.
 *   - A missing / older / unreadable record says so. It is never rendered as "nothing pending" or "zero".
 *   - No savings are claimed from reuse; facts are listed as recorded.
 * Model text is untrusted and only ever rendered as text nodes.
 */

import { Fragment, createContext } from 'preact'
import { useContext, useState } from 'preact/hooks'
import { oq } from '../lib/open-questions-locale'
import { copyToClipboard } from './OpenQuestions'
import type { Lang } from '../lib/locale'
import { rt } from '../lib/review-locale'
import { sl, SEMANTIC_KEYS, type SemanticKey } from '../lib/review-semantic-locale'
import { shortVersion } from '../lib/review-evidence'
import type {
  BlockedInput,
  CandidateRow,
  ContinuityRow,
  CurrentLinkView,
  HistoricalNote,
  HistoricalQuote,
  HistoricalStatement,
  InvestigationRow,
  PendingWorkRow,
  RevisionPanelView,
  RuntimeProcedureRow,
  ScopeView,
} from '../lib/review-revision'
import { DetailList, SpanList } from './ReviewEvidence'
import type { PreviousTarget } from '../lib/previous-review'

const KEYS: ReadonlySet<string> = new Set(SEMANTIC_KEYS)
const joinList = (xs: readonly string[]): string => xs.join(', ')

/** A translated label for a value the product knows; otherwise the caller's own wording (usually the literal). */
function known(lang: Lang, prefix: string, value: string, other: (v: string) => string): string {
  const key = `${prefix}${value}`
  // 'unknown' is a placeholder value some records carry; it never maps to a sentence that has its own variable.
  return value !== 'unknown' && KEYS.has(key) ? sl(lang, key as SemanticKey) : other(value)
}

function plain(lang: Lang, prefix: string, value: string): string {
  return known(lang, prefix, value, (v) => v)
}

// ─── Earlier-review text (history) ───────────────────────────────────────────

function QuoteItem({ q, lang }: { q: HistoricalQuote; lang: Lang }) {
  const s = q.source
  const rel = sl(lang, `rev.hist.rel.${s.relation}` as SemanticKey)
  return (
    <li class="ev-span ev-span--history">
      <p class="note ev-meta">{sl(lang, q.role === 'support' ? 'rev.hist.quote.support' : 'rev.hist.quote.counter')}</p>
      {q.literal !== null ? (
        <blockquote class="ev-quote ev-quote--history">{q.literal}</blockquote>
      ) : (
        <p class="ev-text">{q.page !== null ? sl(lang, 'rev.hist.page', { page: q.page }) : '—'}</p>
      )}
      <p class="note ev-meta">
        {sl(lang, 'rev.hist.source', {
          title: s.title !== null ? s.title : s.documentId !== null ? s.documentId : '—',
          version: s.version !== null ? (s.hash !== null ? shortVersion(s.version, s.hash) : s.version) : '—',
        })}
        {' · '}
        {rel}
      </p>
    </li>
  )
}

function HistoricalNotes({ label, notes, lang }: { label: string; notes: HistoricalNote[]; lang: Lang }) {
  if (notes.length === 0) return null
  return (
    <div class="ev-field">
      <h5 class="ev-label">{label}</h5>
      <ul class="ev-notes">
        {notes.map((n, i) => (
          <li key={i} class="ev-note">
            {n.text !== null && <p class="ev-text rev-history-text">{n.text}</p>}
            {n.quotes.length > 0 && (
              <ul class="ev-spans">
                {n.quotes.map((q, k) => (
                  <QuoteItem key={k} q={q} lang={lang} />
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

const FIELD_LABEL: Record<string, Parameters<typeof rt>[1]> = {
  actor: 'ev.field.actor',
  scope: 'ev.field.scope',
  conditions: 'ev.field.conditions',
  exceptions: 'ev.field.exceptions',
  missingPremises: 'ev.field.missingPremises',
  alternatives: 'ev.field.alternatives',
}

/** The body of an earlier review's conclusion: text, conditions, exceptions, quotes. All of it is history. */
export function HistoricalBody({ st, lang, scope }: { st: HistoricalStatement; lang: Lang; scope: string }) {
  return (
    <Fragment>
      {st.text !== null && <p class="ev-text rev-history-text">{st.text}</p>}
      {st.effect !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.hist.effect')}</h5>
          <p class="ev-text rev-history-text">{st.effect}</p>
        </div>
      )}
      {st.fields.map((f) => (
        <HistoricalNotes key={f.key} label={rt(lang, FIELD_LABEL[f.key] ?? 'ev.field.detail')} notes={f.notes} lang={lang} />
      ))}
      {st.quotes.length > 0 && (
        <div class="ev-field">
          <p class="note">{sl(lang, 'rev.hist.note')}</p>
          <ul class="ev-spans">
            {st.quotes.map((q, i) => (
              <QuoteItem key={`${scope}#${i}`} q={q} lang={lang} />
            ))}
          </ul>
        </div>
      )}
      <DetailList items={st.detail} label={rt(lang, 'ev.field.detail')} />
    </Fragment>
  )
}

// ─── Scope ───────────────────────────────────────────────────────────────────

function ScopeBlock({ scope, lang }: { scope: ScopeView | null; lang: Lang }) {
  return (
    <div class="ev-field">
      <h4 class="ev-label">{sl(lang, 'rev.scope.heading')}</h4>
      {scope === null ? (
        <p class="note ev-warning">{sl(lang, 'rev.scope.unknown')}</p>
      ) : (
        <Fragment>
          {scope.changed === false && <p class="ev-text">{sl(lang, 'rev.scope.unchanged')}</p>}
          {scope.changed === null && <p class="note ev-warning">{sl(lang, 'rev.scope.unknown')}</p>}
          {scope.added.length > 0 && <p class="ev-text">{sl(lang, 'rev.scope.added', { list: joinList(scope.added) })}</p>}
          {scope.removed.length > 0 && <p class="ev-text">{sl(lang, 'rev.scope.removed', { list: joinList(scope.removed) })}</p>}
          {scope.reordered && <p class="ev-text">{sl(lang, 'rev.scope.reordered')}</p>}
          {scope.changedDocuments.map((d) => (
            <p key={d.documentId} class="ev-text">
              {sl(lang, 'rev.scope.changedDoc', { id: d.documentId, fields: joinList(d.fields) })}
            </p>
          ))}
          {scope.contextChanged === true && (
            <p class="ev-text">
              {sl(lang, 'rev.scope.context', {
                was: scope.contextWas !== null ? plain(lang, 'rev.scope.ctx.', scope.contextWas) : '?',
                now: scope.contextNow !== null ? plain(lang, 'rev.scope.ctx.', scope.contextNow) : '?',
              })}
            </p>
          )}
        </Fragment>
      )}
      <p class="note" role="note">{sl(lang, 'rev.scope.note')}</p>
    </div>
  )
}

// ─── Candidates ──────────────────────────────────────────────────────────────

const GROUP_ORDER = ['pending', 'revalidated-linked', 'superseded', 'resolved-by-current-evidence', 'rejected'] as const

function reasonWords(lang: Lang, codes: readonly string[]): string {
  return codes.map((c) => plain(lang, 'rev.reason.', c)).join('; ')
}

function CurrentLink({ cur, lang, scope }: { cur: CurrentLinkView; lang: Lang; scope: string }) {
  return (
    <div class="ev-field rev-current">
      <h5 class="ev-label">{sl(lang, 'rev.cand.current.heading')}</h5>
      {cur.relation !== null && <p class="ev-text">{sl(lang, 'rev.cand.current.relation', { relation: plain(lang, 'rev.rel.', cur.relation) })}</p>}
      {cur.to.length > 0 && (
        <Fragment>
          <p class="note">{sl(lang, 'rev.cand.current.to')}</p>
          <ul class="ev-notes">
            {cur.to.map((t) => (
              <li key={t.id} class="ev-note">
                {t.text !== null && <p class="ev-text">{t.text}</p>}
                <p class="note"><span class="ev-literal">{t.id}</span></p>
              </li>
            ))}
          </ul>
        </Fragment>
      )}
      {cur.note !== null && <p class="ev-text">{sl(lang, 'rev.cand.current.note', { note: cur.note })}</p>}
      {cur.evidence.length > 0 ? (
        <SpanList label={sl(lang, 'rev.cand.current.evidence')} spans={cur.evidence} lang={lang} scope={scope} role="support" />
      ) : (
        <p class="note">{sl(lang, 'rev.cand.current.noEvidence')}</p>
      )}
      {cur.modelAttributed && <p class="note" role="note">{sl(lang, 'rev.cand.current.attributed')}</p>}
    </div>
  )
}

function CandidateCard({ c, n, lang }: { c: CandidateRow; n: number; lang: Lang }) {
  const dispText = known(lang, 'rev.cand.disp.', c.disposition, (d) => sl(lang, 'rev.cand.disp.unknown', { disposition: d }))
  const kindLabel = c.kind === 'claim' ? sl(lang, 'rev.cand.kind.claim') : c.kind === 'interpretation' ? sl(lang, 'rev.cand.kind.interpretation') : ''
  const headline = c.statement !== null && c.statement.text !== null ? c.statement.text : c.label
  const reasons = c.disposition === 'rejected' || c.disposition === 'pending' ? c.hostReasons : []
  const reusedNote = c.validatedPriorWork || (c.statement !== null && c.statement.currentUse !== null)
  return (
    <li class={`ev-claim rev-cand rev-cand--${c.disposition}`}>
      <h4 class="ev-claim__title">
        {sl(lang, 'rev.cand.n', { n })}
        {kindLabel !== '' ? ` · ${kindLabel}` : ''}
      </h4>
      <p class="ev-text rev-history-text">{headline !== null ? headline : sl(lang, 'rev.cand.untitled')}</p>
      <p class={c.disposition === 'pending' ? 'note ev-warning' : 'note'}>{dispText}</p>
      {reasons.length > 0 && <p class="note">{sl(lang, 'rev.cand.reason', { reason: reasonWords(lang, reasons) })}</p>}
      {c.reason !== null && <p class="note">{sl(lang, 'rev.cand.reason', { reason: plain(lang, 'rev.reason.', c.reason) })}</p>}
      {c.current !== null && c.disposition !== 'pending' && <CurrentLink cur={c.current} lang={lang} scope={`${c.key}/cur`} />}
      {reusedNote && <p class="note" role="note">{sl(lang, 'rev.hist.reused')}</p>}
      {c.statement !== null && c.statement.currentUse !== null && (
        <div class="ev-field">
          {c.statement.currentUse.question !== null && <p class="ev-text">{sl(lang, 'rev.hist.reusedQuestion', { question: c.statement.currentUse.question })}</p>}
          {c.statement.currentUse.explanation !== null && <p class="ev-text">{sl(lang, 'rev.hist.reusedWhy', { text: c.statement.currentUse.explanation })}</p>}
          <SpanList label={sl(lang, 'rev.hist.reusedEvidence')} spans={c.statement.currentUse.evidence} lang={lang} scope={`${c.key}/use`} role="support" />
        </div>
      )}
      {c.statement === null ? (
        <p class="note ev-warning">{sl(lang, 'rev.cand.noText')}</p>
      ) : (
        <details class="ev-more rev-history">
          <summary>{sl(lang, 'rev.hist.summary')}</summary>
          <HistoricalBody st={c.statement} lang={lang} scope={`${c.key}/hist`} />
        </details>
      )}
      {c.originJobId !== null && (
        <p class="note">
          {sl(lang, 'rev.cand.origin', { job: '' })}
          <code class="review-hash">{c.originJobId}</code>
        </p>
      )}
      {c.sources.length > 0 && (
        <ul class="review-list">
          {c.sources.map((s, i) => (
            <li key={i} class="note">
              {sl(lang, 'rev.hist.source', {
                title: s.title !== null ? s.title : s.documentId !== null ? s.documentId : '—',
                version: s.version !== null ? (s.hash !== null ? shortVersion(s.version, s.hash) : s.version) : '—',
              })}
              {' · '}
              {sl(lang, `rev.hist.rel.${s.relation}` as SemanticKey)}
            </li>
          ))}
        </ul>
      )}
      {c.uncertainty.length > 0 && <p class="note">{sl(lang, 'rev.cand.uncertainty', { list: joinList(c.uncertainty) })}</p>}
      {c.negativeCount > 0 && <p class="note">{sl(lang, 'rev.cand.negative', { n: c.negativeCount })}</p>}
    </li>
  )
}

function CandidateGroups({ rows, lang }: { rows: CandidateRow[]; lang: Lang }) {
  const known = new Set<string>(GROUP_ORDER)
  const other = rows.filter((r) => !known.has(r.disposition))
  let counter = 0
  const renderGroup = (title: string, list: CandidateRow[], keyName: string) =>
    list.length === 0 ? null : (
      <div class="ev-field" key={keyName}>
        <h5 class="ev-label">{title} ({list.length})</h5>
        <ol class="ev-claims">
          {list.map((c) => {
            counter += 1
            return <CandidateCard key={c.key} c={c} n={counter} lang={lang} />
          })}
        </ol>
      </div>
    )
  return (
    <Fragment>
      {GROUP_ORDER.map((g) => renderGroup(sl(lang, `rev.cand.group.${g}` as SemanticKey), rows.filter((r) => r.disposition === g), g))}
      {renderGroup(sl(lang, 'rev.cand.group.unknown'), other, 'unknown')}
    </Fragment>
  )
}

// ─── Pending earlier questions ───────────────────────────────────────────────

function PendingWorkCard({ p, n, lang }: { p: PendingWorkRow; n: number; lang: Lang }) {
  return (
    <li class="ev-claim rev-pending">
      <h4 class="ev-claim__title">{sl(lang, 'rev.pw.n', { n })}</h4>
      <div class="ev-field">
        <h5 class="ev-label">{sl(lang, 'rev.pw.question')}</h5>
        <p class="ev-text">{p.question !== null ? p.question : '—'}</p>
      </div>
      <p class={p.open === true ? 'note ev-warning' : 'note'}>
        {known(lang, 'rev.pw.disp.', p.disposition, (d) => sl(lang, 'rev.pw.disp.unknown', { disposition: d }))}
      </p>
      {p.open === true && <p class="note">{sl(lang, 'rev.pw.open')}</p>}
      {p.open === false && <p class="note">{sl(lang, 'rev.pw.closed')}</p>}
      {p.previousStatus !== null && <p class="note">{sl(lang, 'rev.pw.prevStatus', { status: p.previousStatus })}</p>}
      {p.blockedBy.length > 0 && <p class="ev-text">{sl(lang, 'rev.pw.blocked', { list: p.blockedBy.map((b) => (b.description !== '' ? b.description : b.kind)).join(' · ') })}</p>}
      {p.request !== null && <p class="ev-text">{sl(lang, 'rev.pw.request', { request: p.request })}</p>}
      {p.outcome !== null && <p class="note">{sl(lang, 'rev.pw.outcome', { status: p.outcome })}</p>}
      {p.reason !== null && <p class="note">{sl(lang, 'rev.cand.reason', { reason: plain(lang, 'rev.reason.', p.reason) })}</p>}
    </li>
  )
}

// ─── Work ────────────────────────────────────────────────────────────────────

function WorkBlock({ panel, lang }: { panel: RevisionPanelView; lang: Lang }) {
  const w = panel.execution.work
  const r = panel.execution.workReuse
  return (
    <div class="ev-field">
      <h4 class="ev-label">{sl(lang, 'rev.work.heading')}</h4>
      <p class="note" role="note">{sl(lang, 'rev.work.note')}</p>
      {w === null ? (
        <p class="note ev-warning">{sl(lang, 'rev.work.notRecorded')}</p>
      ) : (
        <Fragment>
          <p class="ev-text">
            {sl(lang, 'rev.work.fresh', { n: w.fresh.length, calls: w.freshProviderCalls !== null ? w.freshProviderCalls : sl(lang, 'rev.work.callsUnknown') })}
          </p>
          <p class="ev-text">{sl(lang, 'rev.work.exact', { n: w.reusedExact.length })}</p>
          <p class="ev-text">{sl(lang, 'rev.work.validated', { n: w.reusedValidated.length })}</p>
          {w.reusedExact.length === 0 && w.reusedValidated.length === 0 && <p class="note">{sl(lang, 'rev.work.noneReused')}</p>}
          {w.reusedValidated.length > 0 && (
            <ul class="review-list">
              {w.reusedValidated.map((v) => (
                <li key={v.taskId} class="note">
                  {sl(lang, 'rev.work.validatedItem', { task: v.taskId, earlier: v.earlierTaskId ?? '?', job: v.earlierJobId ?? '?', by: v.validatedBy ?? '?' })}
                </li>
              ))}
            </ul>
          )}
        </Fragment>
      )}
      {r !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.reuse.heading')}</h5>
          <p class="ev-text">{known(lang, 'rev.reuse.status.', r.status, (s) => s)}</p>
          {r.eligibleEarlierWork !== null && <p class="note">{sl(lang, 'rev.reuse.eligible', { n: r.eligibleEarlierWork })}</p>}
          {r.validationProviderCalls !== null && <p class="note">{sl(lang, 'rev.reuse.calls', { n: r.validationProviderCalls })}</p>}
          {r.targets.length > 0 && (
            <ul class="ev-notes">
              {r.targets.map((t) => (
                <li key={t.targetTaskId} class="ev-note">
                  <p class="note">{sl(lang, 'rev.reuse.target')}</p>
                  <p class="ev-text">{t.question !== null ? t.question : t.targetTaskId}</p>
                  {t.verdict !== null && <p class="note">{sl(lang, 'rev.reuse.verdict', { verdict: plain(lang, 'rev.reuse.verdict.', t.verdict) })}</p>}
                  <p class="note">{known(lang, 'rev.reuse.disp.', t.disposition, (d) => (d === 'unknown' ? sl(lang, 'rev.reuse.disp.unknown') : sl(lang, 'rev.reuse.disp.other', { state: d })))}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Section 1: comparison with the earlier review ───────────────────────────

export interface PreviousOpenProps {
  target: PreviousTarget
  /** Explicit user action: opens the earlier review read-only. Nothing is read before this is called. */
  onOpen: () => void
  /** A review service is configured, so a read-only GET can be attempted at all. */
  canOpen: boolean
  /** The current review is a saved copy (wording only). */
  retainedMode: boolean
}

function PreviousAction({ previous, lang }: { previous: PreviousOpenProps; lang: Lang }) {
  const t = previous.target
  if (t.status === 'none') return null
  if (t.status === 'refused') return <p class="note ev-warning">{sl(lang, `prev.refused.${t.reason}` as SemanticKey)}</p>
  return (
    <div class="ev-field">
      <div class="review-actions">
        <button type="button" class="btn btn--secondary btn--sm" data-prev-open disabled={!previous.canOpen} onClick={previous.onOpen}>
          {sl(lang, 'prev.open')}
        </button>
      </div>
      <p class="note">{sl(lang, 'prev.openNote')}</p>
      {!previous.canOpen && <p class="note ev-warning" role="note">{sl(lang, 'prev.offline')}</p>}
      {previous.retainedMode && <p class="note" role="note">{sl(lang, 'prev.retainedNote')}</p>}
    </div>
  )
}

export function ReviewComparison({ panel, lang, previous }: { panel: RevisionPanelView; lang: Lang; previous?: PreviousOpenProps }) {
  const { lineage, execution } = panel
  if (!panel.showComparison) return null
  const lineageNote =
    lineage.kind === 'not-recorded'
      ? sl(lang, 'rev.lin.not-recorded')
      : lineage.kind === 'not-committed'
        ? sl(lang, 'rev.lin.not-committed')
        : lineage.kind === 'predates'
          ? sl(lang, 'rev.lin.predates')
          : lineage.kind === 'unavailable-record'
            ? sl(lang, 'rev.lin.unavailable-record', { reason: lineage.reason !== null ? lineage.reason : '?' })
            : lineage.kind === 'unreadable'
              ? sl(lang, 'rev.lin.unreadable')
              : null
  const execNote =
    execution.status === 'pending'
      ? sl(lang, 'rev.exec.pending')
      : execution.status === 'settled'
        ? sl(lang, 'rev.exec.settled')
        : execution.status === 'unreadable'
          ? sl(lang, 'rev.exec.unreadable')
          : execution.status === 'not-recorded'
            ? sl(lang, 'rev.exec.not-recorded')
            : null
  const hasExec = execution.status === 'pending' || execution.status === 'settled'
  const pend = execution.pendingWork
  return (
    <section class="review-card paper-card on-paper ev-root sem-root rev-root" aria-labelledby="rev-cmp-heading">
      <h2 id="rev-cmp-heading" class="review-h2" tabIndex={-1}>{sl(lang, 'rev.cmp.heading')}</h2>
      <p class="note" role="note">{sl(lang, 'rev.cmp.lead')}</p>
      {lineage.previousJobId !== null && (
        <p class="note">
          {sl(lang, 'rev.cmp.prev', { job: '' })}
          <code class="review-hash">{lineage.previousJobId}</code>
        </p>
      )}
      {lineage.previousJobId !== null && <p class="note">{sl(lang, 'rev.cmp.prevNote')}</p>}
      {lineage.previousJobId !== null && previous !== undefined && <PreviousAction previous={previous} lang={lang} />}
      {lineageNote !== null && <p class="note ev-warning">{lineageNote}</p>}
      {lineage.relation !== null && (
        <p class={lineage.relation.status === 'verified' ? 'note' : 'note ev-warning'}>
          {lineage.relation.status === 'verified' ? sl(lang, 'rev.lin.relation.verified') : sl(lang, 'rev.lin.relation.other', { status: lineage.relation.status })}
        </p>
      )}
      {execNote !== null && <p class={execution.status === 'pending' || execution.status === 'unreadable' || execution.status === 'not-recorded' ? 'note ev-warning' : 'note'}>{execNote}</p>}
      {lineage.producer !== null && lineage.producer.compatible === false && (
        <p class="note ev-warning">{sl(lang, 'rev.prod.incompatible', { list: lineage.producer.differences.length > 0 ? joinList(lineage.producer.differences) : '?' })}</p>
      )}
      {execution.predecessor !== null && execution.predecessor.status !== 'verified' && (
        <p class="note ev-warning">{sl(lang, 'rev.exec.predecessor', { status: execution.predecessor.status })}</p>
      )}
      {execution.reconciliation !== null && execution.reconciliation.usable === false && (
        <p class="note ev-warning">{sl(lang, 'rev.exec.reconcUnusable', { reason: execution.reconciliation.reason ?? execution.reconciliation.status ?? execution.reconciliation.state ?? '?' })}</p>
      )}

      {(hasExec || lineage.kind === 'linked') && <ScopeBlock scope={execution.scope !== null ? execution.scope : lineage.scope} lang={lang} />}

      {hasExec && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rev.cand.heading')}</h4>
          <p class="note" role="note">{sl(lang, 'rev.cand.note')}</p>
          {execution.candidates.length === 0 && <p class="note">{sl(lang, 'rev.exec.noCandidates')}</p>}
          {execution.omittedCandidates !== null && execution.omittedCandidates > 0 && (
            <p class="note ev-warning">{sl(lang, 'rev.exec.omitted', { n: execution.omittedCandidates })}</p>
          )}
          <CandidateGroups rows={execution.candidates} lang={lang} />
        </div>
      )}

      {pend.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rev.pw.heading')}</h4>
          <p class="note" role="note">{sl(lang, 'rev.pw.note')}</p>
          <ol class="ev-claims">
            {pend.map((p, i) => (
              <PendingWorkCard key={p.key} p={p} n={i + 1} lang={lang} />
            ))}
          </ol>
        </div>
      )}

      {hasExec && <WorkBlock panel={panel} lang={lang} />}
    </section>
  )
}

// ─── Section 2: open points, conditions, investigations ──────────────────────

function ContinuityItem({ r, lang }: { r: ContinuityRow; lang: Lang }) {
  const kind = known(lang, 'rev.ob.kind.', r.kind, (k) => (k !== '' ? k : '—'))
  const stateText = known(lang, 'rev.ob.state.', r.state, (s) => sl(lang, 'rev.ob.state.unknown', { state: s }))
  return (
    <li class={`ev-claim rev-ob rev-ob--${r.group}`}>
      <h4 class="ev-claim__title">{kind}</h4>
      <p class={r.group === 'unresolved' ? 'note ev-warning' : 'note'}>{stateText}</p>
      <div class="ev-field">
        <h5 class="ev-label">{sl(lang, 'rev.ob.original')}</h5>
        {r.historical !== null ? (
          <HistoricalBody st={r.historical} lang={lang} scope={`${r.key}/h`} />
        ) : r.original !== null ? (
          <Fragment>
            {r.original.text !== null && <p class="ev-text">{r.original.text}</p>}
            <SpanList spans={r.original.evidence} lang={lang} scope={`${r.key}/o`} />
            <DetailList items={r.original.detail} />
          </Fragment>
        ) : null}
      </div>
      {r.current !== null && (
        <div class="ev-field rev-current">
          <h5 class="ev-label">{sl(lang, 'rev.ob.current')}</h5>
          {r.current.relation !== null && <p class="ev-text">{sl(lang, 'rev.ob.currentRelation', { relation: plain(lang, 'rev.rel.', r.current.relation) })}</p>}
          {r.current.to.length > 0 && <p class="ev-text">{sl(lang, 'rev.ob.currentTo', { list: joinList(r.current.to) })}</p>}
          {r.current.note !== null && <p class="ev-text">{sl(lang, 'rev.ob.currentNote', { note: r.current.note })}</p>}
          <SpanList spans={r.current.evidence} lang={lang} scope={`${r.key}/c`} role="support" />
          {r.current.modelAttributed && <p class="note">{sl(lang, 'rev.cand.current.attributed')}</p>}
        </div>
      )}
      {r.retained !== null && r.retained.code !== null && <p class="note">{sl(lang, 'rev.ob.retainedCode', { code: r.retained.code })}</p>}
      {r.origins.length > 0 && <p class="note">{sl(lang, 'rev.ob.origin', { list: joinList(r.origins) })}</p>}
    </li>
  )
}

function ContinuitySection({ panel, lang }: { panel: RevisionPanelView; lang: Lang }) {
  const c = panel.continuity
  const unresolved = c.rows.filter((r) => r.group === 'unresolved')
  const discharged = c.rows.filter((r) => r.group === 'discharged')
  const carried = c.rows.filter((r) => r.group === 'carried')
  const odd = c.rows.filter((r) => r.group === 'unknown')
  const list = (rows: ContinuityRow[]) => (
    <ol class="ev-claims">
      {rows.map((r) => (
        <ContinuityItem key={r.key} r={r} lang={lang} />
      ))}
    </ol>
  )
  return (
    <div class="ev-field">
      <h3 class="ev-h">{sl(lang, 'rev.ob.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'rev.ob.lead')}</p>
      {c.status === 'not-recorded' && <p class="note ev-warning">{sl(lang, 'rev.ob.notRecorded')}</p>}
      {c.status === 'unreadable' && <p class="note ev-warning">{sl(lang, 'rev.ob.unreadable')}</p>}
      {c.status === 'recorded' && (
        <Fragment>
          {c.rows.length === 0 && <p class="note ev-warning">{sl(lang, 'rev.ob.empty')}</p>}
          {c.counts.length > 0 && (
            <p class="note">
              {sl(lang, 'rev.ob.counts', {
                inputs: c.inputs !== null ? c.inputs : c.rows.length,
                list: c.counts.map((x) => `${plain(lang, 'rev.ob.short.', x.state)}: ${x.n}`).join(', '),
              })}
            </p>
          )}
          {c.linksInvalid > 0 && <p class="note ev-warning">{sl(lang, 'rev.ob.linksInvalid', { n: c.linksInvalid, total: c.linksTotal })}</p>}
          {unresolved.length > 0 && (
            <Fragment>
              <h4 class="ev-label">{sl(lang, 'rev.ob.group.unresolved')} ({unresolved.length})</h4>
              {list(unresolved)}
            </Fragment>
          )}
          {discharged.length > 0 && (
            <Fragment>
              <h4 class="ev-label">{sl(lang, 'rev.ob.group.discharged')} ({discharged.length})</h4>
              {list(discharged)}
            </Fragment>
          )}
          {odd.length > 0 && (
            <Fragment>
              <h4 class="ev-label">{sl(lang, 'rev.ob.group.unknown')} ({odd.length})</h4>
              {list(odd)}
            </Fragment>
          )}
          {carried.length > 0 && (
            <details class="ev-more ev-earlier">
              <summary>
                {sl(lang, 'rev.ob.group.carried')} — {sl(lang, 'rev.ob.moreSummary', { n: carried.length })}
              </summary>
              {list(carried)}
            </details>
          )}
        </Fragment>
      )}
    </div>
  )
}

function BlockedList({ items, lang }: { items: BlockedInput[]; lang: Lang }) {
  if (items.length === 0) return null
  return (
    <div class="ev-field">
      <h5 class="ev-label">{sl(lang, 'rev.inv.blockedBy')}</h5>
      <ul class="ev-notes">
        {items.map((b, i) => (
          <li key={i} class="ev-note">
            <p class="ev-text">
              {b.kind !== '' ? <strong>{plain(lang, 'rev.req.kind.', b.kind)}: </strong> : null}
              {b.description}
              {b.found ? ` ${sl(lang, 'rev.inv.blockedFound')}` : ''}
            </p>
            {b.request !== null && <p class="note">{sl(lang, 'rev.pw.request', { request: b.request })}</p>}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** What the assisted review received and how it ended; lets each question say so when copied. */
interface ReviewScope {
  state: string
  sources: readonly string[]
}
const ReviewScopeContext = createContext<ReviewScope | null>(null)

function ReviewCopy({ question, outcome, n }: { question: string; outcome: string; n: number }) {
  const scope = useContext(ReviewScopeContext)
  const [msg, setMsg] = useState('')
  const body = [
    `Question: ${question}`,
    `Source: assisted review (state: ${scope !== null ? scope.state : 'unknown'}). The answer below is what the review retained, not a verified finding.`,
    `Outcome: ${outcome}`,
    ...(scope !== null && scope.sources.length > 0 ? [`Sources the review received: ${scope.sources.join('; ')}`] : []),
  ].join('\n')
  return (
    <p>
      <button
        type="button"
        class="btn btn--secondary btn--sm"
        data-ht-oq-copy=""
        data-ht-oq-review-copy=""
        aria-label={`${oq('oq.review.copy.aria')} ${n}`}
        onClick={() => void copyToClipboard(body).then((ok) => setMsg(ok ? oq('oq.copy.done', { n }) : oq('oq.copy.fail')))}
      >
        {oq('oq.review.copy')}
      </button>
      <span class="note" role="status" aria-live="polite" data-ht-oq-live=""> {msg}</span>
    </p>
  )
}
function InvestigationCard({ r, n, lang }: { r: InvestigationRow; n: number; lang: Lang }) {
  const outcome =
    r.outcome === null
      ? sl(lang, 'rev.inv.noOutcome')
      : known(lang, 'rev.inv.outcome.', r.outcome, (s) => sl(lang, 'rev.inv.outcome.other', { status: s }))
  const warn = r.outcome === null || r.outcome === 'blocked' || r.outcome === 'conflicting' || r.outcome === 'conditional' || r.outcome === 'inconclusive' || r.outcome === 'unreported'
  return (
    <li class="ev-claim rev-inv">
      <h4 class="ev-claim__title">{sl(lang, 'rev.inv.n', { n })}</h4>
      <div class="ev-field">
        <h5 class="ev-label">{sl(lang, 'rev.inv.question')}</h5>
        <p class="ev-text">{r.question !== null ? r.question : r.taskId}</p>
        {r.question !== null && <ReviewCopy question={r.question} outcome={outcome} n={n} />}
      </div>
      {r.reason !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.inv.purpose')}</h5>
          <p class="ev-text">{r.reason}</p>
        </div>
      )}
      {r.consequence !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.inv.consequence')}</h5>
          <p class="ev-text">{r.consequence}</p>
        </div>
      )}
      {r.expectedResolution !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.inv.expected')}</h5>
          <p class="ev-text">{r.expectedResolution}</p>
        </div>
      )}
      <p class={warn ? 'note ev-warning' : 'note'}>{outcome}</p>
      {r.summary !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.inv.summary')}</h5>
          <p class="ev-text">{r.summary}</p>
        </div>
      )}
      {r.examined.length > 0 && <p class="note">{sl(lang, 'rev.inv.examined', { list: joinList(r.examined) })}</p>}
      <BlockedList items={r.blockedBy} lang={lang} />
      {r.inputResults.length > 0 && (
        <div class="ev-field">
          <h5 class="ev-label">{sl(lang, 'rev.inv.inputResults')}</h5>
          <ul class="ev-notes">
            {r.inputResults.map((x, i) => (
              <li key={i} class="ev-note">
                <p class="note">{known(lang, 'rev.inv.outcome.', x.status, (s) => s)}</p>
                {x.summary !== null && <p class="ev-text">{x.summary}</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </li>
  )
}

function InvestigationsSection({ panel, lang }: { panel: RevisionPanelView; lang: Lang }) {
  const inv = panel.investigations
  return (
    <div class="ev-field">
      <h3 class="ev-h">{sl(lang, 'rev.inv.heading')}</h3>
      <p class="note" role="note">{sl(lang, 'rev.inv.lead')}</p>
      {inv.status === 'not-recorded' && <p class="note ev-warning">{sl(lang, 'rev.inv.notRecorded')}</p>}
      {inv.status === 'unreadable' && <p class="note ev-warning">{sl(lang, 'rev.inv.unreadable')}</p>}
      {inv.status === 'recorded' && inv.rows.length === 0 && <p class="note">{sl(lang, 'rev.inv.none')}</p>}
      {inv.rows.length > 0 && (
        <ol class="ev-claims">
          {inv.rows.map((r, i) => (
            <InvestigationCard key={r.key} r={r} n={i + 1} lang={lang} />
          ))}
        </ol>
      )}
      {inv.settled.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rev.inv.settled.heading')}</h4>
          <ul class="ev-notes">
            {inv.settled.map((s) => (
              <li key={s.key} class="ev-note">
                {s.question !== null && <p class="ev-text">{s.question}</p>}
                <p class="note ev-warning">{known(lang, 'rev.inv.settled.', s.status, (x) => sl(lang, 'rev.inv.settled.other', { status: x }))}</p>
                <BlockedList items={s.blockedBy} lang={lang} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {inv.requests.length > 0 && (
        <div class="ev-field">
          <h4 class="ev-label">{sl(lang, 'rev.req.heading')}</h4>
          <p class="note" role="note">{sl(lang, 'rev.req.lead')}</p>
          <ul class="ev-notes">
            {inv.requests.map((q) => (
              <li key={q.key} class="ev-note">
                <p class="ev-text">
                  {q.kind !== '' ? <strong>{plain(lang, 'rev.req.kind.', q.kind)}: </strong> : null}
                  {q.description}
                </p>
                {q.request !== null && <p class="note">{sl(lang, 'rev.pw.request', { request: q.request })}</p>}
                {q.verification !== null && <p class="note">{plain(lang, 'rev.req.verification.', q.verification)}</p>}
              </li>
            ))}
          </ul>
          <p class="note">{sl(lang, 'rev.req.how')}</p>
        </div>
      )}
      {inv.supersededRequests.length > 0 && <p class="note">{sl(lang, 'rev.req.superseded', { n: inv.supersededRequests.length })}</p>}
    </div>
  )
}

function ProcedureRow({ r, lang }: { r: RuntimeProcedureRow; lang: Lang }) {
  const list = r.selected.map((s) => `${s.id} ${s.version}`).join(', ')
  const act =
    r.activation === null
      ? sl(lang, 'rev.proc.activation.unknown')
      : r.activation === 'active-in-requests' || r.activation === 'inconsistent'
        ? sl(lang, r.activation === 'active-in-requests' ? 'rev.proc.activation.active-in-requests' : 'rev.proc.activation.inconsistent', {
            n: r.requestsCarrying !== null ? r.requestsCarrying : '?',
            total: r.requests !== null ? r.requests : '?',
          })
        : known(lang, 'rev.proc.activation.', r.activation, (s) => sl(lang, 'rev.proc.activation.other', { status: s }))
  return (
    <li class="ev-note">
      <p class="note">{sl(lang, 'rev.proc.task', { task: r.taskId })}</p>
      <p class="ev-text">
        {r.status === 'selected'
          ? sl(lang, 'rev.proc.status.selected', { list })
          : r.status === 'general'
            ? sl(lang, 'rev.proc.status.general')
            : sl(lang, 'rev.proc.status.other', { status: r.status })}
      </p>
      {r.reason !== null && <p class="note">{plain(lang, 'rev.proc.reason.', r.reason)}</p>}
      {r.selected.filter((s) => s.attributedReason !== null).map((s) => (
        <p key={s.id} class="note">{sl(lang, 'rev.proc.attributed', { reason: s.attributedReason as string })}</p>
      ))}
      {r.unrecognized.length > 0 && <p class="note">{sl(lang, 'rev.proc.unrecognized', { list: joinList(r.unrecognized) })}</p>}
      {r.unavailable.length > 0 && <p class="note">{sl(lang, 'rev.proc.unavailable', { list: joinList(r.unavailable) })}</p>}
      <p class="note">{act}</p>
    </li>
  )
}

export function ReviewOpenPoints({ panel, lang, review }: { panel: RevisionPanelView; lang: Lang; review?: ReviewScope }) {
  const ended = review === undefined ? null : review.state === 'completed' ? 'completed' : review.state === 'failed' || review.state === 'cancelled' || review.state === 'outcome-unknown' ? 'failed' : 'incomplete'
  const statusNote =
    review === undefined || ended === null ? null : (
      <Fragment>
        <p class={ended === 'completed' ? 'note' : 'note ev-warning'} role="note" data-ht-oq-review-status={ended}>
          {oq(('oq.review.status.' + ended) as 'oq.review.status.completed', { state: review.state })}
        </p>
        {review.sources.length > 0 && (
          <p class="note" data-ht-oq-review-sources="">{oq('oq.review.sources')}: <span class="review-literal">{review.sources.join(' · ')}</span></p>
        )}
      </Fragment>
    )
  if (!panel.showQuestions) {
    // Honest empty state: a review that did not finish retained no questions; that is not an answer.
    return review !== undefined && ended !== 'completed' ? (
      <section class="review-card paper-card on-paper ev-root sem-root rev-root" aria-labelledby="rev-q-heading" data-ht-oq-review-empty="">
        <h2 id="rev-q-heading" class="review-h2" tabIndex={-1}>{sl(lang, 'rev.q.heading')}</h2>
        {statusNote}
      </section>
    ) : null
  }
  const o = panel.openCounts
  const showCounts = o.pendingEarlier + o.unresolvedObligations + o.optionalRequests > 0
  return (
    <ReviewScopeContext.Provider value={review ?? null}>
    <section class="review-card paper-card on-paper ev-root sem-root rev-root" aria-labelledby="rev-q-heading">
      <h2 id="rev-q-heading" class="review-h2" tabIndex={-1}>{sl(lang, 'rev.q.heading')}</h2>
      <p class="note" role="note">{sl(lang, 'rev.q.lead')}</p>
      {statusNote}
      {showCounts && (
        <p class="ev-text rev-open-summary">
          <strong>{sl(lang, 'rev.q.openSummary', { pending: o.pendingEarlier, unresolved: o.unresolvedObligations, requests: o.optionalRequests })}</strong>
        </p>
      )}
      <ContinuitySection panel={panel} lang={lang} />
      <InvestigationsSection panel={panel} lang={lang} />
      <details class="ev-more ev-prov">
        <summary>{sl(lang, 'rev.diag.heading')}</summary>
        <p class="note" role="note">{sl(lang, 'rev.diag.note')}</p>
        {panel.lineage.relation !== null && <p class="note">{sl(lang, 'rev.diag.relation', { status: panel.lineage.relation.status })}</p>}
        <h4 class="ev-label">{sl(lang, 'rev.proc.heading')}</h4>
        {panel.procedures.rows.length === 0 ? (
          <p class="note">{sl(lang, 'rev.proc.none')}</p>
        ) : (
          <ul class="ev-notes">
            {panel.procedures.rows.map((r) => (
              <ProcedureRow key={r.taskId} r={r} lang={lang} />
            ))}
          </ul>
        )}
      </details>
    </section>
    </ReviewScopeContext.Provider>
  )
}
