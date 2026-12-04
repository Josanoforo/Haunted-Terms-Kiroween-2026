/**
 * ReviewEvidence — K15 S9c: what the retained review actually says, with its evidence.
 *
 * Reads ONLY the validated envelope the screen already holds (through the pure readers in
 * ../lib/review-evidence). Rendering, expanding a <details> and switching language send nothing: there is
 * no create / run / resume / cancel / provider call anywhere in this file.
 *
 * Reading order: outcome, final conclusions (or source-qualified provisional readings), missing sources
 * and premises, disagreements, calculations, revision information. Quotes appear as text only after
 * checkSpan() agreed with the retained source (id, version, hash, UTF-16 offsets, literal); otherwise they
 * are plainly "location not available". Technical completion, location validity and the model's
 * interpretation are shown as different things; nothing here claims the interpretation is correct.
 *
 * Model text (assertions, conditions, quotes, ids) is untrusted and is only ever rendered as text nodes.
 */

import { Fragment, createContext } from 'preact'
import type { ComponentChildren } from 'preact'
import { useContext, useEffect, useMemo, useRef } from 'preact/hooks'
import { ExposureRegistryContext, ExposureStatusContext } from '../hooks/useExposureProgress'
import { findingId } from '../lib/review-progress'
import type { Lang } from '../lib/locale'
import { rt, REVIEW_KEYS, type ReviewKey } from '../lib/review-locale'
import { ol } from '../lib/review-original-locale'
import { openActionForRef } from '../lib/original-view'
import { sl } from '../lib/review-semantic-locale'
import {
  calcCitationGroups,
  citationKey,
  citationPreview,
  claimCitationGroups,
  pickCitation,
  type CitationGroup,
} from '../lib/review-card-citation'
import { ArtBand } from './BrandKit'
import type { ReviewEnvelope } from '../lib/review-types'
import {
  buildReviewView,
  readerTargetFromSpan,
  shortVersion,
  type CalcView,
  type ClaimView,
  type DetailEntry,
  type DisputeView,
  type ImpactReason,
  type ImpactView,
  type NoteView,
  type ObjectionView,
  type PageRef,
  type PremiseView,
  type ReaderTarget,
  type SourceMarkRole,
  type SpanCheck,
  type StageView,
} from '../lib/review-evidence'

/**
 * S10a: how a verified quote opens the complete original. Provided by ReviewJobScreen; absent (null) when no
 * reader is available, in which case quotes render exactly as before. `returnKey` is the stable composite key
 * of the control that was pressed (also written on it as data-fr-key) so focus can come back to it.
 */
export interface SourceNav {
  open: (target: ReaderTarget, returnKey: string) => void
}
export const SourceNavContext = createContext<SourceNav | null>(null)

/**
 * SM5c: how a page reference opens the actual page of the original PDF. Provided by ReviewJobScreen; absent
 * (null) when no original view is available, in which case a page reference is shown as information only.
 */
export interface OriginalNav {
  open: (ref: PageRef, returnKey: string) => void
}
export const OriginalNavContext = createContext<OriginalNav | null>(null)

const KEY_SET: ReadonlySet<string> = new Set(REVIEW_KEYS)
const known = (key: string): key is ReviewKey => KEY_SET.has(key)

/** Label for a reported value the product knows how to translate; anything else is shown literally. */
function knownLabel(lang: Lang, prefix: string, value: string | null): string {
  if (value === null) return ''
  const key = `${prefix}${value}`
  return known(key) ? rt(lang, key) : value
}

export function stageName(lang: Lang, s: Pick<StageView, 'stageKind' | 'ordinal' | 'ordinalOf'> & { kind?: string }): string {
  // The independent inventory is classified as 'other' by the pure stage reader; it has its own name.
  const base = s.kind === 'inventory' ? sl(lang, 'sem.stage.inventory') : rt(lang, `ev.stage.${s.stageKind}` as ReviewKey)
  return s.ordinalOf > 1 ? rt(lang, 'ev.stage.numbered', { name: base, i: s.ordinal, n: s.ordinalOf }) : base
}

// ─── Quotes ──────────────────────────────────────────────────────────────────

/**
 * SM5c: the model's reference to a page of the original PDF, with what it said kept apart from what the
 * system checked. The observation, the stated relation to the extracted text and the region are all
 * MODEL-ATTRIBUTED text; nothing here says the page shows it, that the extracted text agrees, or that any
 * coordinates are exact. Used by the evidence lists and by the original-page view.
 */
export function PageRefDetails({ page, lang }: { page: PageRef; lang: Lang }) {
  return (
    <div class="ev-pageref">
      <p class="ev-meta">
        <strong>{ol(lang, 'pg.title')}</strong> · {ol(lang, 'pg.source')}:{' '}
        <span class="ev-literal">{page.title !== null ? page.title : page.documentId !== null ? page.documentId : '—'}</span> ·{' '}
        {page.page === null
          ? ol(lang, 'pg.noPage')
          : page.pageCount !== null
            ? ol(lang, 'pg.page', { page: page.page, count: page.pageCount })
            : ol(lang, 'pg.pageOnly', { page: page.page })}
      </p>
      <p class="note">{ol(lang, 'pg.attributed')}</p>
      <div class="ev-field">
        <h5 class="ev-label">{ol(lang, 'pg.observation')}</h5>
        {page.observation !== null ? <p class="ev-text ev-observation">{page.observation}</p> : <p class="note">{ol(lang, 'pg.noObservation')}</p>}
      </div>
      {page.relationToText !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{ol(lang, 'pg.relation')}</h5>
          <p class="ev-text ev-observation">{page.relationToText}</p>
          <p class="note">{ol(lang, 'pg.relationNote')}</p>
        </div>
      )}
      {page.region !== null && (
        <div class="ev-field">
          <h5 class="ev-label">{ol(lang, 'pg.region')}</h5>
          <p class="ev-text">{ol(lang, 'pg.regionValue', { space: page.region.space, box: page.region.box.join(', ') })}</p>
          {page.region.note !== null && <p class="ev-text">{page.region.note}</p>}
          <p class="note">{ol(lang, 'pg.regionNote')}</p>
        </div>
      )}
      <p class={page.link === 'linked' ? 'note' : 'note ev-warning'}>
        {page.link === 'linked'
          ? ol(lang, 'pg.linked')
          : ol(lang, 'pg.unlinked', { reason: ol(lang, `pg.issue.${page.issue ?? 'malformed'}` as Parameters<typeof ol>[1]) })}
      </p>
      <DetailList items={page.detail} label={ol(lang, 'pg.detail')} />
    </div>
  )
}

function PageRefItem({ page, lang, navKey }: { page: PageRef; lang: Lang; navKey?: string }) {
  const nav = useContext(OriginalNavContext)
  const key = `pg:${navKey !== undefined ? navKey : `${page.documentId ?? ''}:${page.page ?? ''}`}`
  const action = nav !== null ? openActionForRef(page, key) : null
  return (
    <li class="ev-span ev-span--page">
      <PageRefDetails page={page} lang={lang} />
      {nav !== null && action !== null && (
        <p class="ev-meta">
          <button type="button" class="btn btn--secondary btn--sm" data-fr-key={key} onClick={() => nav.open(page, key)}>
            {ol(lang, 'pg.open')}
          </button>
        </p>
      )}
    </li>
  )
}

function VisualSummary({ stage, lang }: { stage: StageView; lang: Lang }) {
  const v = stage.visual
  if (v === undefined || v === null) return null
  const n = (x: number | null): string => (x === null ? ol(lang, 'vs.unknown') : String(x))
  return (
    <div class="ev-field ev-visual">
      <h5 class="ev-label">{ol(lang, 'vs.heading')}</h5>
      <p>{ol(lang, 'vs.line', { refs: n(v.references), resolved: n(v.resolved), unresolved: n(v.unresolved), pages: n(v.distinctPages) })}</p>
      <p class="note">{ol(lang, 'vs.note')}</p>
      {v.hostChecked.length > 0 && <p class="note">{ol(lang, 'vs.hostChecked', { list: v.hostChecked.join(', ') })}</p>}
      {v.notChecked.length > 0 && <p class="note">{ol(lang, 'vs.notChecked', { list: v.notChecked.join(', ') })}</p>}
      {v.referencesTruncated && <p class="note ev-warning">{ol(lang, 'vs.truncated')}</p>}
    </div>
  )
}

function SpanItem({ span, lang, navKey, role }: { span: SpanCheck; lang: Lang; navKey?: string; role?: SourceMarkRole | null }) {
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const nav = useContext(SourceNavContext)
  if (span.status === 'unavailable' && span.reason === 'page-reference') {
    return <PageRefItem page={span.page} lang={lang} {...(navKey !== undefined ? { navKey } : {})} />
  }
  if (span.status === 'verified') {
    const target = nav !== null && navKey !== undefined ? readerTargetFromSpan(span, role ?? null, navKey) : null
    return (
      <li class="ev-span ev-span--located">
        <blockquote class="ev-quote">{span.literal}</blockquote>
        <p class="note ev-meta">
          {rt(lang, 'ev.span.located')} · {rt(lang, 'ev.span.source')}: <span class="ev-literal">{span.title}</span> ·{' '}
          {rt(lang, 'ev.span.version')}: <span class="ev-literal">{shortVersion(span.version, span.hash)}</span> ·{' '}
          {rt(lang, 'ev.span.position', { start: span.start.toLocaleString(numberLocale), end: span.end.toLocaleString(numberLocale) })}
        </p>
        {target !== null && nav !== null && navKey !== undefined && (
          <p class="ev-meta">
            <button type="button" class="btn btn--ghost btn--sm" data-fr-key={navKey} onClick={() => nav.open(target, navKey)}>
              {rt(lang, 'fr.openQuote')}
            </button>
          </p>
        )}
      </li>
    )
  }
  return (
    <li class="ev-span ev-span--unavailable">
      <p>
        <strong>{rt(lang, 'ev.span.unavailable')}</strong>: {rt(lang, `ev.span.reason.${span.reason}` as ReviewKey)}
      </p>
      {span.claimedLiteral !== undefined && (
        <Fragment>
          <p class="note">{rt(lang, 'ev.span.claimed')}</p>
          <blockquote class="ev-quote ev-quote--unlocated">{span.claimedLiteral}</blockquote>
        </Fragment>
      )}
    </li>
  )
}

export function SpanList({ label, spans, lang, scope, role }: { label?: string; spans: SpanCheck[]; lang: Lang; scope?: string; role?: SourceMarkRole }) {
  if (spans.length === 0) return null
  const tag = role === 'support' ? 's' : role === 'counter' ? 'c' : 'n'
  return (
    <div class="ev-field">
      {label !== undefined && <h5 class="ev-label">{label}</h5>}
      <ul class="ev-spans">
        {spans.map((s, i) => (
          <SpanItem key={i} span={s} lang={lang} role={role ?? null} {...(scope !== undefined ? { navKey: `${scope}#${tag}${i}` } : {})} />
        ))}
      </ul>
    </div>
  )
}

export function DetailList({ items, label }: { items: DetailEntry[]; label?: string }) {
  if (items.length === 0) return null
  return (
    <div class="ev-field">
      {label !== undefined && <h5 class="ev-label">{label}</h5>}
      <dl class="ev-detail">
        {items.map((d, i) => (
          <Fragment key={`${d.key}-${i}`}>
            <dt class="ev-detail__key">{d.key}</dt>
            <dd class="ev-detail__value">{d.value}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  )
}

export function NoteList({ label, notes, lang, scope }: { label: string; notes: NoteView[]; lang: Lang; scope?: string }) {
  if (notes.length === 0) return null
  return (
    <div class="ev-field">
      <h4 class="ev-label">{label}</h4>
      <ul class="ev-notes">
        {notes.map((n, i) => (
          <li key={i} class="ev-note">
            {n.text !== null && <p class="ev-text">{n.text}</p>}
            {n.hostCarried !== undefined && <p class="note">{sl(lang, 'sem.interp.hostCarried', { n: n.hostCarried.count })}</p>}
            <SpanList spans={n.evidence} lang={lang} {...(scope !== undefined ? { scope: `${scope}/${i}` } : {})} />
            <DetailList items={n.detail} />
          </li>
        ))}
      </ul>
    </div>
  )
}

// ─── Claims ──────────────────────────────────────────────────────────────────

/**
 * The primary block of a finding (its heading and assertion). Whether the finding was shown on screen is
 * decided by a real IntersectionObserver watching a bounded LEADING ANCHOR of that block: an empty,
 * aria-hidden, non-interactive box laid over the start of the block (its top edge, at most 8rem tall, or the
 * whole block if it is shorter). So what must actually be on screen is the heading and the first part of the
 * assertion, however long the assertion is. The whole assertion is still rendered in full, with no truncation
 * and no change of layout (the anchor is absolutely positioned). Without an exposure registry (a plain
 * render) it only groups the two elements. Registering never sends anything.
 */
function FindingPrimary({ id, children }: { id: string; children: ComponentChildren }) {
  const registry = useContext(ExposureRegistryContext)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current
    if (registry === null || el === null) return undefined
    registry.register(id, el)
    return () => registry.unregister(id, el)
  }, [registry, id])
  return (
    <div class="ev-claim__primary" style={{ position: 'relative' }}>
      <div
        class="ev-claim__anchor"
        data-ht-finding={id}
        aria-hidden="true"
        ref={ref}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 'min(100%, 8rem)', pointerEvents: 'none' }}
      />
      {children}
    </div>
  )
}

/**
 * The source citation of one result card, next to its assertion and independent of any <details> being open.
 * It shows one verified quote the card itself carries (see lib/review-card-citation for what may be chosen),
 * labelled by what it is, and one plain button that opens the original at that quote. The button's stable key
 * is unique per card, so closing the reader returns focus to the card that opened it even when another card
 * quotes the very same passage. Without a reader (no SourceNav) the quote is shown without the button.
 * Renders nothing when the card has no verified quote, and never offers counter-evidence or objections.
 */
export function CardCitation({ cardKey, groups, lang }: { cardKey: string; groups: readonly CitationGroup[]; lang: Lang }) {
  const nav = useContext(SourceNavContext)
  const pick = pickCitation(groups)
  if (pick === null) return null
  const key = citationKey(cardKey)
  const span = pick.span
  const role: SourceMarkRole | null = pick.basis === 'support' || pick.basis === 'rule' ? 'support' : null
  const target = nav !== null ? readerTargetFromSpan(span, role, key) : null
  const shown = citationPreview(span.literal)
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  return (
    <div class="ev-cite" data-ht-cite={cardKey} data-ht-cite-basis={pick.basis}>
      <p class="ev-label ev-cite__label">{rt(lang, `ev.cite.${pick.basis}` as ReviewKey)}</p>
      <blockquote class="ev-quote ev-cite__quote">{shown.text}{shown.truncated ? '…' : ''}</blockquote>
      {shown.truncated && <p class="note ev-meta">{rt(lang, 'ev.cite.preview')}</p>}
      <p class="note ev-meta">
        <span class="ev-literal">{span.title}</span> ·{' '}
        {rt(lang, 'ev.span.position', { start: span.start.toLocaleString(numberLocale), end: span.end.toLocaleString(numberLocale) })}
      </p>
      {target !== null && nav !== null && (
        <p class="ev-meta">
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            data-fr-key={key}
            aria-label={rt(lang, 'ev.cite.openAria', { quote: citationPreview(span.literal, 80).text })}
            onClick={() => nav.open(target, key)}
          >
            {rt(lang, 'ev.cite.open')}
          </button>
        </p>
      )}
    </div>
  )
}

function ObjectionNotice({ objection, claimKey, lang }: { objection: ObjectionView; claimKey: string; lang: Lang }) {
  const d = objection.dispute
  const scope = `${claimKey}/obj/${d.key}`
  const quotes = d.supporting.length + d.counter.length
  return (
    <section class="ev-objection" role="note" aria-label={rt(lang, 'ev.objection.heading')}>
      <h4 class="ev-label">{rt(lang, 'ev.objection.heading')}</h4>
      <p class="note ev-warning">{rt(lang, 'ev.objection.note')}</p>
      <p class="note">{rt(lang, 'ev.objection.from', { stage: stageName(lang, objection.stage) })}</p>
      {d.status !== null && (
        <p>
          {rt(lang, 'ev.dispute.status')}: <span class="ev-literal">{d.status}</span>
        </p>
      )}
      <NoteList label={rt(lang, 'ev.field.alternatives')} notes={d.alternatives} lang={lang} scope={`${scope}/alt`} />
      <DetailList label={rt(lang, 'ev.field.detail')} items={d.detail} />
      {d.alternatives.length === 0 && d.detail.length === 0 && <p class="note">{rt(lang, 'ev.objection.noDetail')}</p>}
      {quotes > 0 && (
        <details class="ev-more">
          <summary>
            {rt(lang, 'ev.objection.quotes')} ({rt(lang, 'ev.claim.counts', { s: d.supporting.length, c: d.counter.length })})
          </summary>
          <SpanList label={rt(lang, 'ev.field.supporting')} spans={d.supporting} lang={lang} scope={scope} role="support" />
          <SpanList label={rt(lang, 'ev.field.counter')} spans={d.counter} lang={lang} scope={scope} role="counter" />
        </details>
      )}
    </section>
  )
}

function ClaimCard({ claim, n, lang }: { claim: ClaimView; n: number; lang: Lang }) {
  const quotes = claim.supporting.length + claim.counter.length
  const id = useMemo(() => findingId(claim), [claim])
  // Presentation hook only: whether this card carries a quote that verified against the retained source.
  const cited = pickCitation(claimCitationGroups(claim)) !== null
  return (
    <li class="ev-claim" data-rv-cited={cited ? 'verified' : 'none'}>
      <FindingPrimary id={id}>
        <h3 class="ev-claim__title">{rt(lang, 'ev.claim.n', { n })}</h3>
        <p class="ev-assertion">{claim.assertion !== null ? claim.assertion : rt(lang, 'ev.claim.noAssertion')}</p>
      </FindingPrimary>
      <CardCitation cardKey={claim.key} groups={claimCitationGroups(claim)} lang={lang} />
      {(claim.objections ?? []).map((o, i) => (
        <ObjectionNotice key={`${o.dispute.key}#${i}`} objection={o} claimKey={claim.key} lang={lang} />
      ))}
      {claim.engineUnchecked && <p class="note ev-warning">{rt(lang, 'ev.claim.unchecked')}</p>}
      <NoteList label={rt(lang, 'ev.field.actor')} notes={claim.actor} lang={lang} scope={`${claim.key}/actor`} />
      <NoteList label={rt(lang, 'ev.field.scope')} notes={claim.scope} lang={lang} scope={`${claim.key}/scope`} />
      <NoteList label={rt(lang, 'ev.field.conditions')} notes={claim.conditions} lang={lang} scope={`${claim.key}/conditions`} />
      <NoteList label={rt(lang, 'ev.field.exceptions')} notes={claim.exceptions} lang={lang} scope={`${claim.key}/exceptions`} />
      <NoteList label={rt(lang, 'ev.field.missingPremises')} notes={claim.missingPremises} lang={lang} scope={`${claim.key}/missing`} />
      <NoteList label={rt(lang, 'ev.field.alternatives')} notes={claim.alternatives} lang={lang} scope={`${claim.key}/alternatives`} />
      <details class="ev-more">
        <summary>
          {rt(lang, 'ev.claim.evidenceSummary')} ({rt(lang, 'ev.claim.counts', { s: claim.supporting.length, c: claim.counter.length })})
        </summary>
        {quotes === 0 && <p class="note">{rt(lang, 'ev.claim.noEvidence')}</p>}
        <SpanList label={rt(lang, 'ev.field.supporting')} spans={claim.supporting} lang={lang} scope={claim.key} role="support" />
        <SpanList label={rt(lang, 'ev.field.counter')} spans={claim.counter} lang={lang} scope={claim.key} role="counter" />
        <DetailList label={rt(lang, 'ev.field.detail')} items={claim.detail} />
      </details>
    </li>
  )
}

function ClaimList({ claims, lang }: { claims: ClaimView[]; lang: Lang }) {
  if (claims.length === 0) return null
  return (
    <ol class="ev-claims">
      {claims.map((c, i) => <ClaimCard key={c.key} claim={c} n={i + 1} lang={lang} />)}
    </ol>
  )
}

// ─── Disputes ────────────────────────────────────────────────────────────────

function DisputeCard({ dispute, n, claims, lang }: { dispute: DisputeView; n: number; claims: ClaimView[]; lang: Lang }) {
  const about = dispute.claimId !== null ? claims.find((c) => c.claimId === dispute.claimId) : undefined
  return (
    <li class="ev-dispute">
      <h4 class="ev-claim__title">{rt(lang, 'ev.dispute.n', { n })}</h4>
      {about && about.assertion !== null && (
        <p class="note">
          {rt(lang, 'ev.dispute.about')}: <span class="ev-literal">{about.assertion}</span>
        </p>
      )}
      {dispute.status !== null && (
        <p>
          {rt(lang, 'ev.dispute.status')}: <span class="ev-literal">{dispute.status}</span>
        </p>
      )}
      <NoteList label={rt(lang, 'ev.field.alternatives')} notes={dispute.alternatives} lang={lang} />
      <SpanList label={rt(lang, 'ev.field.supporting')} spans={dispute.supporting} lang={lang} scope={dispute.key} role="support" />
      <SpanList label={rt(lang, 'ev.field.counter')} spans={dispute.counter} lang={lang} scope={dispute.key} role="counter" />
      <DetailList label={rt(lang, 'ev.field.detail')} items={dispute.detail} />
    </li>
  )
}

// ─── Stage blocks (provisional / earlier readings) ───────────────────────────

function StageBlock({ stage, lang, withDisputes }: { stage: StageView; lang: Lang; withDisputes: boolean }) {
  return (
    <section class="ev-stage" aria-label={stageName(lang, stage)}>
      <h3 class="ev-stage__title">
        {stageName(lang, stage)} — {rt(lang, `state.${stage.taskState}` as ReviewKey)}
        {stage.origin === 'partial' ? ` · ${rt(lang, 'ev.stage.partialRecord')}` : ''}
      </h3>
      <p class="note">{rt(lang, 'ev.stage.claimsCount', { n: stage.claims.length })}</p>
      {stage.truncated === true && <p class="note ev-warning">{rt(lang, 'ev.stage.truncated')}</p>}
      <VisualSummary stage={stage} lang={lang} />
      <ClaimList claims={stage.claims} lang={lang} />
      <NoteList label={rt(lang, 'ev.missing.premises')} notes={stage.missingPremises} lang={lang} />
      <NoteList label={rt(lang, 'ev.resolutions.heading')} notes={stage.resolutions} lang={lang} />
      <NoteList label={stageName(lang, stage)} notes={stage.advice} lang={lang} />
      {withDisputes && stage.disputes.length > 0 && (
        <ol class="ev-disputes">
          {stage.disputes.map((d, i) => <DisputeCard key={d.key} dispute={d} n={i + 1} claims={stage.claims} lang={lang} />)}
        </ol>
      )}
    </section>
  )
}

// ─── Calculations ────────────────────────────────────────────────────────────

function PremiseItems({ label, items, lang }: { label: string; items: PremiseView[]; lang: Lang }) {
  if (items.length === 0) return null
  return (
    <div class="ev-field">
      <h5 class="ev-label">{label}</h5>
      <ul class="ev-notes">
        {items.map((p, i) => (
          <li key={i} class="ev-note">
            <p class="ev-text">
              {p.id !== null ? <span class="ev-literal">{p.id}</span> : null}
              {p.status !== null ? ` · ${rt(lang, 'ev.premise.status')}: ${knownLabel(lang, 'ev.premise.', p.status)}` : ''}
              {p.required !== null ? ` · ${p.required ? rt(lang, 'ev.premise.required') : rt(lang, 'ev.premise.optional')}` : ''}
            </p>
            <SpanList spans={p.evidence} lang={lang} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function CalcCard({ calc, stageLabel, lang }: { calc: CalcView; stageLabel: string; lang: Lang }) {
  return (
    <li class="ev-calc">
      <h3 class="ev-claim__title">
        {calc.tool === 'quantity' ? rt(lang, 'ev.calc.quantity') : rt(lang, 'ev.calc.deadline')} — {rt(lang, `ev.calc.${calc.status}` as ReviewKey)}
      </h3>
      <p class="note">{stageLabel}</p>
      <CardCitation cardKey={calc.key} groups={calcCitationGroups(calc)} lang={lang} />
      {calc.status === 'computed' && calc.value !== null && (
        <p class="ev-calc__result">
          <strong>{rt(lang, 'ev.calc.value')}:</strong> <span class="ev-literal">{calc.unit !== null ? `${calc.value} ${calc.unit}` : calc.value}</span>
        </p>
      )}
      {calc.status === 'computed' && calc.dateISO !== null && (
        <p class="ev-calc__result">
          <strong>{rt(lang, 'ev.calc.date')}:</strong> <span class="ev-literal">{calc.dateISO}</span>
          {calc.timezone !== null ? <span class="ev-literal"> ({calc.timezone})</span> : null}
        </p>
      )}
      {calc.status !== 'computed' && <p class="note">{rt(lang, 'ev.calc.noValue')}</p>}
      {calc.operation !== null && (
        <p class="note">
          {rt(lang, 'ev.calc.operation')}: <span class="ev-literal">{calc.operation}</span>
        </p>
      )}
      {calc.issues.length > 0 && (
        <div class="ev-field">
          <h5 class="ev-label">{rt(lang, 'ev.calc.issues')}</h5>
          <ul class="ev-notes">
            {calc.issues.map((i, k) => (
              <li key={k} class="ev-note">
                <p class="ev-text">{i.message !== '' ? i.message : i.code}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      {calc.operands.length > 0 && (
        <div class="ev-field">
          <h5 class="ev-label">{rt(lang, 'ev.calc.operands')}</h5>
          <ul class="ev-notes">
            {calc.operands.map((o, k) => (
              <li key={k} class="ev-note">
                <p class="ev-text">
                  <span class="ev-literal">{[o.value, o.unit].filter((x) => x !== null).join(' ')}</span>
                  {o.role !== null ? ` · ${rt(lang, 'ev.calc.role')}: ${o.role}` : ''}
                </p>
                <ul class="ev-spans"><SpanItem span={o.span} lang={lang} /></ul>
              </li>
            ))}
          </ul>
        </div>
      )}
      {calc.anchor && (
        <div class="ev-field">
          <h5 class="ev-label">{rt(lang, 'ev.calc.anchor')}</h5>
          {calc.anchor.dateISO !== null && <p class="ev-text"><span class="ev-literal">{calc.anchor.dateISO}</span></p>}
          <ul class="ev-spans"><SpanItem span={calc.anchor.span} lang={lang} /></ul>
        </div>
      )}
      {calc.duration && (
        <div class="ev-field">
          <h5 class="ev-label">{rt(lang, 'ev.calc.duration')}</h5>
          <p class="ev-text"><span class="ev-literal">{[calc.duration.value, calc.duration.unit].filter((x) => x !== null).join(' ')}</span></p>
          <ul class="ev-spans"><SpanItem span={calc.duration.span} lang={lang} /></ul>
        </div>
      )}
      {calc.convention && (
        <div class="ev-field">
          <h5 class="ev-label">{rt(lang, 'ev.calc.convention')}</h5>
          {calc.convention.kind !== null && <p class="ev-text"><span class="ev-literal">{calc.convention.kind}</span></p>}
          <ul class="ev-spans"><SpanItem span={calc.convention.span} lang={lang} /></ul>
        </div>
      )}
      <PremiseItems label={rt(lang, 'ev.calc.premises')} items={calc.premises} lang={lang} />
      <PremiseItems label={rt(lang, 'ev.calc.pending')} items={calc.pendingPremises} lang={lang} />
      <PremiseItems label={rt(lang, 'ev.calc.optional')} items={calc.optionalUnresolved} lang={lang} />
      <SpanList label={rt(lang, 'ev.calc.qualification')} spans={calc.qualification} lang={lang} />
      <SpanList label={rt(lang, 'ev.calc.basis')} spans={calc.basisSpans} lang={lang} />
    </li>
  )
}

// ─── Revision information ────────────────────────────────────────────────────

export function reasonText(lang: Lang, r: ImpactReason): string {
  switch (r.code) {
    case 'context-changed':
      return rt(lang, 'impact.reason.context-changed')
    case 'source-removed':
      return rt(lang, 'impact.reason.source-removed', { doc: r.documentId ?? '' })
    case 'source-changed':
      return rt(lang, 'impact.reason.source-changed', { doc: r.documentId ?? '', fields: r.fields.join(', ') })
    case 'upstream-stale':
      return rt(lang, 'impact.reason.upstream-stale', { claim: r.claimId ?? '' })
    case 'dossier-changed': {
      const parts = [rt(lang, 'impact.reason.dossier-changed')]
      if (r.added.length > 0) parts.push(rt(lang, 'impact.dossier.added', { list: r.added.join(', ') }))
      if (r.removed.length > 0) parts.push(rt(lang, 'impact.dossier.removed', { list: r.removed.join(', ') }))
      if (r.reordered) parts.push(rt(lang, 'impact.dossier.reordered'))
      for (const c of r.changed) parts.push(rt(lang, 'impact.reason.source-changed', { doc: c.documentId, fields: c.fields.join(', ') }))
      return parts.join(' · ')
    }
    default:
      return rt(lang, 'impact.reason.other', { code: r.code })
  }
}

function ImpactSection({ impact, lang }: { impact: ImpactView; lang: Lang }) {
  return (
    <section class="ev-section" aria-labelledby="ev-impact-title">
      <h3 id="ev-impact-title" class="ev-h">{rt(lang, 'impact.heading')}</h3>
      <p class="note" role="note">{rt(lang, 'impact.note')}</p>
      {impact.status === 'unavailable' && <p>{rt(lang, 'impact.unavailable', { reason: impact.reason ?? '' })}</p>}
      {impact.status === 'unreadable' && <p>{rt(lang, 'impact.unreadable')}</p>}
      {impact.status === 'available' && (
        <Fragment>
          <p class="note">{rt(lang, 'impact.claimsNote')}</p>
          {impact.stale.length > 0 && (
            <div class="ev-field">
              <h4 class="ev-label">{rt(lang, 'impact.stale')}</h4>
              <ul class="ev-notes">
                {impact.stale.map((s) => (
                  <li key={s.claimId} class="ev-note">
                    <p class="ev-text"><span class="ev-literal">{s.claimId}</span></p>
                    {s.reasons.length > 0 && (
                      <ul class="review-list">
                        {s.reasons.map((r, i) => <li key={i}>{reasonText(lang, r)}</li>)}
                      </ul>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {impact.unchanged.length > 0 && (
            <div class="ev-field">
              <h4 class="ev-label">{rt(lang, 'impact.unchanged')}</h4>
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

// ─── Shown on screen (optional orientation, never read / understood / accepted) ──

function ShownOnScreen({ lang }: { lang: Lang }) {
  const st = useContext(ExposureStatusContext)
  if (st === null) return null
  const s = st.summary
  const line =
    s.state === 'no-findings'
      ? rt(lang, 'ev.shown.none')
      : s.state === 'none-shown'
        ? rt(lang, 'ev.shown.noneShown', { total: s.total, pending: s.pending })
        : s.state === 'partial'
          ? rt(lang, 'ev.shown.partial', { shown: s.shown, total: s.total, pending: s.pending })
          : rt(lang, 'ev.shown.all', { total: s.total })
  return (
    <section class="ev-section ev-shown" aria-labelledby="ev-shown-title" data-ht-shown-state={s.state}>
      <h3 id="ev-shown-title" class="ev-h">{rt(lang, 'ev.shown.heading')}</h3>
      <p class="note" role="note">{rt(lang, 'ev.shown.note')}</p>
      <p class="ev-shown__line">{line}</p>
      {s.total > 0 && <p class="note">{rt(lang, 'ev.shown.earlierNote')}</p>}
      {!st.supported && <p class="note ev-warning" role="note">{rt(lang, 'ev.shown.unsupported')}</p>}
      {st.load === 'restored' && <p class="note">{rt(lang, 'ev.shown.restored')}</p>}
      {st.load === 'corrupt' && <p class="note ev-warning" role="note">{rt(lang, 'ev.shown.corrupt')}</p>}
      {st.load === 'unavailable' && <p class="note ev-warning" role="note">{rt(lang, 'ev.shown.unavailable')}</p>}
      {st.writeFailed && st.load !== 'unavailable' && <p class="note ev-warning" role="note">{rt(lang, 'ev.shown.writeFailed')}</p>}
      <div class="review-actions">
        <button type="button" class="btn btn--ghost btn--sm" onClick={st.reset}>{rt(lang, 'ev.shown.reset')}</button>
      </div>
      <p class="note">{rt(lang, 'ev.shown.resetNote')}</p>
    </section>
  )
}

// ─── The section ─────────────────────────────────────────────────────────────

export function ReviewEvidence({ envelope, lang, semanticContent = false }: { envelope: ReviewEnvelope; lang: Lang; /** Interpretations, scenarios or an inventory are retained (shown by ReviewSemantic): an empty claim list is then not "zero results". */ semanticContent?: boolean }) {
  const view = useMemo(() => buildReviewView(envelope), [envelope])
  const stageOf = (taskId: string): StageView | undefined => view.stages.find((s) => s.taskId === taskId)

  const outcomeKey: ReviewKey | null =
    view.outcome === 'not-started'
      ? 'ev.outcome.notStarted'
      : view.outcome === 'in-progress'
        ? 'ev.outcome.inProgress'
        : view.outcome === 'complete-zero'
          ? 'ev.outcome.completeZero'
          : view.outcome === 'unreadable'
            ? 'ev.outcome.unreadable'
            : view.outcome === 'unknown'
              ? 'ev.outcome.unknown'
              : null

  const listedStages = view.stages.filter((s) => s.stageKind !== 'settle')
  const missingSourceGroups = view.stages.filter((s) => s.missingSources.length > 0)
  const disputeGroups = [...(view.final ? [view.final] : []), ...view.provisional].filter((s) => s.disputes.length > 0)
  const disputesReadable = view.stages.some((s) => s.disputesKnown)
  const coverageGroups = view.stages.filter((s) => s.coverage.length > 0)
  const finalNoteStage = view.final
  const showPartialWarning = view.incomplete && view.outcome !== 'not-started'
  // The findings band dresses a result only when claims are really shown: final claims or source-qualified
  // provisional readings (a useful partial). It is never used for zero, unreadable or unknown outcomes.
  const usefulClaimCount =
    (view.final !== null ? view.final.claims.length : 0) + view.provisional.reduce((n, s) => n + s.claims.length, 0)
  const showFindingsBand = usefulClaimCount > 0 && view.outcome !== 'unreadable' && view.outcome !== 'unknown'

  return (
    <section class="review-card paper-card on-paper ev-root" aria-labelledby="ev-heading">
      <h2 id="ev-heading" class="review-h2" tabIndex={-1}>{rt(lang, 'ev.heading')}</h2>
      <p class="note" role="note">{rt(lang, 'ev.disclaimer')}</p>

      {outcomeKey !== null && (
        <p class="ev-outcome">{view.outcome === 'complete-zero' && semanticContent ? sl(lang, 'sem.outcome.zeroClaimsButSemantic') : rt(lang, outcomeKey)}</p>
      )}
      {showPartialWarning && <p class="note ev-warning" role="note">{rt(lang, 'ev.incomplete')}</p>}
      {view.rawNotRetained && <p class="note ev-warning" role="note">{rt(lang, 'task.rawNotRetained')}</p>}
      {view.bookingNotSaved && <p class="note ev-warning" role="note">{rt(lang, 'ev.retention.booking')}</p>}
      {view.outcomeUnknown && <p class="note ev-warning" role="note">{rt(lang, 'ev.retention.outcomeUnknown')}</p>}

      {showFindingsBand && <ArtBand role="findings" />}
      {/* Final reconciliation */}
      {finalNoteStage !== null && (
        <section class="ev-section" aria-labelledby="ev-final-title">
          <h3 id="ev-final-title" class="ev-h">{rt(lang, 'ev.final.heading')}</h3>
          <p class="note">{rt(lang, 'ev.final.note')}</p>
          {finalNoteStage.truncated === true && <p class="note ev-warning">{rt(lang, 'ev.stage.truncated')}</p>}
          {finalNoteStage.claims.length === 0 && !view.finalEmptyButProvisional && <p>{rt(lang, 'ev.final.none')}</p>}
          {view.finalEmptyButProvisional && <p class="ev-warning">{rt(lang, 'ev.final.emptyButProvisional')}</p>}
          <VisualSummary stage={finalNoteStage} lang={lang} />
          <ClaimList claims={finalNoteStage.claims} lang={lang} />
          <NoteList label={rt(lang, 'ev.missing.premises')} notes={finalNoteStage.missingPremises} lang={lang} />
          <NoteList label={rt(lang, 'ev.resolutions.heading')} notes={finalNoteStage.resolutions} lang={lang} />
        </section>
      )}

      {/* Provisional, source-qualified readings */}
      {view.provisional.length > 0 && (
        <section class="ev-section" aria-labelledby="ev-prov-title">
          <h3 id="ev-prov-title" class="ev-h">{rt(lang, 'ev.prov.heading')}</h3>
          <p class="note" role="note">{rt(lang, 'ev.prov.note')}</p>
          {view.reconcileUnavailable && <p class="note">{rt(lang, 'ev.prov.reconcileUnavailable')}</p>}
          {view.provisional.map((s) => <StageBlock key={s.taskId} stage={s} lang={lang} withDisputes={false} />)}
        </section>
      )}

      {/* Missing sources */}
      {missingSourceGroups.length > 0 && (
        <section class="ev-section" aria-labelledby="ev-missing-title">
          <h3 id="ev-missing-title" class="ev-h">{rt(lang, 'ev.missing.sources')}</h3>
          <p class="note">{rt(lang, 'ev.missing.sourcesNote')}</p>
          {missingSourceGroups.map((s) => (
            <NoteList key={s.taskId} label={stageName(lang, s)} notes={s.missingSources} lang={lang} />
          ))}
        </section>
      )}

      {/* Disagreements */}
      {(disputeGroups.length > 0 || (disputesReadable && !view.incomplete && view.outcome === 'results')) && (
        <section class="ev-section" aria-labelledby="ev-disputes-title">
          <h3 id="ev-disputes-title" class="ev-h">{rt(lang, 'ev.disputes.heading')}</h3>
          {disputeGroups.length === 0 && <p class="note">{rt(lang, 'ev.disputes.none')}</p>}
          {disputeGroups.map((s) => (
            <div key={s.taskId} class="ev-field">
              {(disputeGroups.length > 1 || s !== view.final) && <h4 class="ev-label">{stageName(lang, s)}</h4>}
              <ol class="ev-disputes">
                {s.disputes.map((d, i) => <DisputeCard key={d.key} dispute={d} n={i + 1} claims={s.claims} lang={lang} />)}
              </ol>
            </div>
          ))}
        </section>
      )}

      {/* Calculations */}
      {(view.calculations.length > 0 || view.unreadableCalculations > 0) && (
        <section class="ev-section" aria-labelledby="ev-calc-title">
          <h3 id="ev-calc-title" class="ev-h">{rt(lang, 'ev.calc.heading')}</h3>
          <p class="note" role="note">{rt(lang, 'ev.calc.note')}</p>
          {view.unreadableCalculations > 0 && <p class="note">{rt(lang, 'ev.calc.unreadable', { n: view.unreadableCalculations })}</p>}
          <ol class="ev-claims">
            {view.calculations.map((c) => {
              const st = stageOf(c.taskId)
              return <CalcCard key={c.key} calc={c} stageLabel={st ? stageName(lang, st) : ''} lang={lang} />
            })}
          </ol>
        </section>
      )}

      {/* Source coverage */}
      {coverageGroups.length > 0 && (
        <section class="ev-section" aria-labelledby="ev-coverage-title">
          <h3 id="ev-coverage-title" class="ev-h">{rt(lang, 'ev.coverage.heading')}</h3>
          {coverageGroups.map((s) => (
            <div key={s.taskId} class="ev-field">
              {coverageGroups.length > 1 && <h4 class="ev-label">{stageName(lang, s)}</h4>}
              <ul class="ev-notes">
                {s.coverage.map((c, i) => (
                  <li key={i} class="ev-note">
                    <span class="ev-literal">{c.title !== null ? c.title : (c.documentId ?? '')}</span>
                    {c.coverage !== null ? ` — ${knownLabel(lang, 'ev.coverage.', c.coverage)}` : ''}
                    {c.matchesSource ? '' : ` — ${rt(lang, 'ev.coverage.mismatch')}`}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      )}

      {/* Earlier stages when a final with claims is shown */}
      {view.earlier.length > 0 && (
        <details class="ev-more ev-earlier">
          <summary>{rt(lang, 'ev.earlier.summary')}</summary>
          <p class="note" role="note">{rt(lang, 'ev.prov.note')}</p>
          {view.earlier.map((s) => <StageBlock key={s.taskId} stage={s} lang={lang} withDisputes={true} />)}
        </details>
      )}

      {/* Optional orientation about what was shown on screen: after the results, conditions, counter-evidence
          and missing sources, never ahead of them. */}
      <ShownOnScreen lang={lang} />

      {/* Revision information */}
      {view.impact !== null && <ImpactSection impact={view.impact} lang={lang} />}

      {/* Stage status */}
      {listedStages.length > 0 && (
        <section class="ev-section" aria-labelledby="ev-stages-title">
          <h3 id="ev-stages-title" class="ev-h">{rt(lang, 'ev.stages.heading')}</h3>
          <ul class="ev-stage-list">
            {listedStages.map((s) => (
              <li key={s.taskId} class={`ev-stage-item ev-stage-item--${s.taskState}`}>
                <strong>{stageName(lang, s)}</strong> — {rt(lang, `state.${s.taskState}` as ReviewKey)}
                {s.claimsKnown ? ` · ${rt(lang, 'ev.stage.claimsCount', { n: s.claims.length })}` : ''}
                {s.origin === 'partial' ? ` · ${rt(lang, 'ev.stage.partialRecord')}` : ''}
                {s.taskState === 'completed' && s.claimsKnown && s.claims.length === 0 && s.stageKind !== 'reconcile'
                  ? ` · ${rt(lang, 'ev.stage.noClaimsComplete')}`
                  : ''}
                {s.error ? <span class="ev-stage-error"> · {rt(lang, 'ev.stageError', { code: s.error.code })} {s.error.message}</span> : null}
                {s.taskState === 'outcome-unknown' ? <span class="note"> · {rt(lang, 'state.outcome-unknown.note')}</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  )
}
