/**
 * BringGuide — "Bring a guide into the house": the invitation and the side-by-side result.
 *
 * Opening or cancelling the invitation sends nothing. Only its final button, "Send selected sources for
 * AI review", calls the existing create/run action. Contract text, titles, the visitor's question and the
 * guide's wording are rendered as text nodes only.
 */

import { createContext, type ComponentChildren } from 'preact'
import { useContext, useEffect, useRef, useState } from 'preact/hooks'
import { assetUrl } from '../lib/asset-url'
import { compareGuide, guideLantern, questionRoom, type GuideEntry, type GuideLantern, type GuideSnapshot } from '../lib/guide'
import { gd } from '../lib/guide-locale'
import { topicLabel } from '../lib/local-read-locale'
import type { Lang } from '../lib/locale'
import type { LocalReadPassage } from '../lib/local-read'
import type { ReviewView, SpanCheck } from '../lib/review-evidence'
import { readerTargetFromSpan } from '../lib/review-evidence'
import { SourceNavContext } from './ReviewEvidence'
import type { ContextDraft, ReviewEnvelope } from '../lib/review-types'

export type GuideOffer =
  | { mode: 'offer'; openKey: string | null; onOpen: (p: LocalReadPassage) => void }
  | { mode: 'off' | 'not-configured' | 'private' }

export const GuideOfferContext = createContext<GuideOffer | null>(null)

const WRAP = 'white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%'

const unavailableKey = { off: 'gd.off', 'not-configured': 'gd.notConfigured', private: 'gd.private' } as const

/** The "Bring a guide" entry on one expanded local passage. Renders nothing outside the dossier screen. */
export function GuideOfferButton({ passage }: { passage: LocalReadPassage }) {
  const offer = useContext(GuideOfferContext)
  if (offer === null) return null
  if (offer.mode !== 'offer') {
    return (
      <p class="note" data-ht-guide-unavailable={offer.mode}>
        {gd(unavailableKey[offer.mode])}
      </p>
    )
  }
  return (
    <div class="guide-offer" data-ht-guide-offer="">
      <button
        type="button"
        class="btn btn--secondary btn--sm"
        data-ht-guide-open={passage.key}
        aria-haspopup="dialog"
        aria-expanded={offer.openKey === passage.key}
        onClick={() => offer.onOpen(passage)}
      >
        {gd('gd.open')}
      </button>
      <span class="form-hint guide-offer__hint">{gd('gd.open.hint')}</span>
    </div>
  )
}

const stillUrl = (name: 'lit' | 'dark'): string => assetUrl(`assets/house/${name}.webp`)

function Lantern({ lantern, text }: { lantern: GuideLantern; text: string }) {
  const state = lantern.state
  return (
    <div class={`guide-lantern guide-lantern--${state}`} data-ht-guide-lantern={state}>
      <img class="guide-lantern__art" src={stillUrl(state)} width={160} height={90} alt="" aria-hidden="true" decoding="async" draggable={false} />
      <p class="guide-lantern__text" role="status">{text}</p>
    </div>
  )
}

const PARTY: Record<string, string> = { personal: 'An individual', organization: 'An organization', other: 'Other' }

export interface GuideInvitationProps {
  /** The local finding asked from; null when opened from the module button. */
  anchor: LocalReadPassage | null
  /** Whether a current local read of the selected sources exists to compare with afterwards. */
  hasBaseline: boolean
  sent: readonly { id: string; title: string }[]
  notSent: readonly { id: string; title: string }[]
  context: ContextDraft
  /** Why sending is not possible right now, as plain text; null when it is possible. */
  blocked: string | null
  sending: boolean
  /** Refusals of the last send, already rendered; shown inside the invitation. */
  errors?: ComponentChildren
  onSend: (question: string) => void
  onCancel: () => void
  lang: Lang
}

export function GuideInvitation({ anchor, hasBaseline, sent, notSent, context, blocked, sending, errors, onSend, onCancel, lang }: GuideInvitationProps) {
  const [question, setQuestion] = useState('')
  const headingRef = useRef<HTMLHeadingElement>(null)
  const room = questionRoom(context.explanation)
  const tooLong = question.trim().length > room
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  useEffect(() => {
    headingRef.current?.focus()
  }, [])
  const ctxRows: [string, string][] = []
  if (context.partyType !== '') ctxRows.push([gd('gd.context.partyType'), PARTY[context.partyType] ?? context.partyType])
  if (context.country.trim() !== '') ctxRows.push([gd('gd.context.country'), context.country.trim()])
  if (context.usage.trim() !== '') ctxRows.push([gd('gd.context.usage'), context.usage.trim()])
  if (context.explanation.trim() !== '') ctxRows.push([gd('gd.context.explanation'), context.explanation.trim()])
  const cannotSend = sending || blocked !== null || sent.length === 0 || tooLong
  return (
    <section
      class="review-card paper-card on-paper guide-invite"
      role="dialog"
      aria-modal="false"
      aria-labelledby="guide-invite-title"
      data-ht-guide-invite=""
      onKeyDown={(e) => {
        if ((e as KeyboardEvent).key === 'Escape' && !sending) {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <Lantern lantern={{ state: 'dark' }} text={gd('gd.lantern.dark')} />
      <h2 id="guide-invite-title" class="review-h2" tabIndex={-1} ref={headingRef}>{gd('gd.heading')}</h2>
      {anchor === null ? (
        <p class="note" data-ht-guide-unanchored="">{gd('gd.from.none')}</p>
      ) : (
        <>
          <p class="note"><strong>{gd('gd.from')}.</strong></p>
          <p class="note" style={WRAP}>
            {gd('gd.from.cite', {
              title: anchor.docTitle,
              number: anchor.number,
              total: anchor.total,
              start: anchor.start.toLocaleString(numberLocale),
              end: anchor.end.toLocaleString(numberLocale),
            })}
          </p>
          <blockquote class="review-literal local-read__text" style={WRAP} data-ht-guide-anchor="">{anchor.text}</blockquote>
        </>
      )}
      <p class="note" role="note" data-ht-guide-baseline={hasBaseline ? 'ready' : 'none'}>{hasBaseline ? gd('gd.baseline.ready') : gd('gd.baseline.none')}</p>
      <p class="note" role="note">{gd('gd.scope')}</p>

      <div data-ht-guide-sent="">
        <p class="note"><strong>{gd('gd.sent.heading')}</strong></p>
        {sent.length === 0 ? (
          <p class="note">{gd('gd.sent.none')}</p>
        ) : (
          <ul class="review-list">
            {sent.map((s) => (
              <li key={s.id} data-ht-guide-source={s.id}><span class="review-literal" style={WRAP}>{s.title}</span></li>
            ))}
          </ul>
        )}
      </div>
      {notSent.length > 0 && (
        <div data-ht-guide-not-sent="">
          <p class="note"><strong>{gd('gd.notSent.heading')}</strong></p>
          <ul class="review-list">
            {notSent.map((s) => (
              <li key={s.id} data-ht-guide-source={s.id}><span class="review-literal" style={WRAP}>{s.title}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div data-ht-guide-context="">
        <p class="note"><strong>{gd('gd.context.heading')}</strong></p>
        {ctxRows.length === 0 ? (
          <p class="note">{gd('gd.context.none')}</p>
        ) : (
          <ul class="review-list">
            {ctxRows.map(([label, value]) => (
              <li key={label}><em>{label}:</em> <span class="review-literal" style={WRAP}>{value}</span></li>
            ))}
          </ul>
        )}
      </div>

      <div class="form-group">
        <label class="form-label" for="guide-question">{gd('gd.question.label')}</label>
        <textarea
          id="guide-question"
          class="form-textarea"
          rows={3}
          value={question}
          disabled={sending}
          aria-describedby="guide-question-help guide-question-count"
          aria-invalid={tooLong ? 'true' : undefined}
          onInput={(e) => setQuestion((e.currentTarget as HTMLTextAreaElement).value)}
        />
        <p class="form-hint" id="guide-question-help">{gd('gd.question.help')}</p>
        <p class="form-hint" id="guide-question-count">{gd('gd.question.count', { n: Math.max(0, room - question.trim().length), max: room })}</p>
        {tooLong && <p class="alert alert--error" role="alert">{gd('gd.question.tooLong')}</p>}
      </div>

      <p class="note" role="note" data-ht-guide-disclosure="">{gd('gd.disclosure')}</p>
      <p class="note" role="note">{gd('gd.private.note')}</p>
      {blocked !== null && <p class="note ev-warning" role="note" data-ht-guide-blocked="">{blocked}</p>}
      {errors}
      <div class="review-actions">
        <button
          type="button"
          class="btn btn--primary"
          data-ht-action="guide-send"
          disabled={cannotSend}
          aria-busy={sending}
          onClick={() => onSend(question.trim())}
        >
          {sending ? gd('gd.sending') : gd('gd.send')}
        </button>
        <button type="button" class="btn btn--secondary" data-ht-action="guide-cancel" disabled={sending} onClick={onCancel}>
          {gd('gd.cancel')}
        </button>
      </div>
    </section>
  )
}

function relationText(e: GuideEntry): string {
  const r = e.relation
  if (r.kind === 'same') return gd('gc.rel.same')
  if (r.kind === 'overlap') return gd('gc.rel.overlap')
  if (r.kind === 'none') return gd('gc.rel.none')
  const why = r.why === 'no-cite' ? gd('gc.rel.cannot.noCite') : r.why === 'baseline' ? gd('gc.rel.cannot.baseline') : gd('gc.rel.cannot.source')
  return `${gd('gc.rel.cannot')}: ${why}`
}

export interface GuideComparisonProps {
  snapshot: GuideSnapshot
  envelope: ReviewEnvelope
  view: ReviewView
  retained: boolean
  lang: Lang
}

/** One verified quote of the comparison, with its own "Open in original" through the shared SourceNavContext. */
function GuideCitation({ span, navKey, lang, numberLocale }: { span: Extract<SpanCheck, { status: 'verified' }>; navKey: string; lang: Lang; numberLocale: string }) {
  const nav = useContext(SourceNavContext)
  const target = nav !== null ? readerTargetFromSpan(span, 'support', navKey) : null
  const start = span.start.toLocaleString(numberLocale)
  const end = span.end.toLocaleString(numberLocale)
  void lang
  return (
    <figure data-ht-guide-cite="">
      <figcaption class="note">{gd('gc.cite.line', { title: span.title, start, end })}</figcaption>
      <blockquote class="review-literal local-read__text" style={WRAP}>{span.literal}</blockquote>
      {nav !== null && target !== null && (
        <p class="ev-meta">
          <button
            type="button"
            class="btn btn--secondary btn--sm"
            data-fr-key={navKey}
            data-ht-guide-cite-open=""
            aria-label={gd('gc.cite.openAria', { title: span.title, start, end })}
            onClick={() => nav.open(target, navKey)}
          >
            {gd('gc.cite.open')}
          </button>
        </p>
      )}
    </figure>
  )
}

/** The returned job beside what the local read already located. Rendered only for a snapshot bound to this job. */
export function GuideComparisonPanel({ snapshot, envelope, view, retained, lang }: GuideComparisonProps) {
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const lantern = guideLantern(envelope, retained)
  const cmp = compareGuide(snapshot, envelope, view)
  const a = snapshot.anchor
  const lanternText =
    lantern.state === 'lit' ? (lantern.why === 'running' ? gd('gd.lantern.lit.running') : gd('gd.lantern.lit.reviewed')) : gd('gd.lantern.dark.after')
  const kinds = { overlap: 0, none: 0, cannot: 0 }
  for (const e of cmp.entries) {
    if (e.relation.kind === 'same' || e.relation.kind === 'overlap') kinds.overlap += 1
    else if (e.relation.kind === 'none') kinds.none += 1
    else kinds.cannot += 1
  }
  const empty =
    cmp.entries.length === 0
      ? cmp.outcome === 'complete-zero'
        ? gd('gc.zero')
        : cmp.outcome === 'not-started' || cmp.outcome === 'in-progress'
          ? gd('gc.wait')
          : gd('gc.none')
      : null
  return (
    <section class="review-card paper-card on-paper guide-compare" aria-labelledby="guide-compare-title" data-ht-guide-compare="">
      <Lantern lantern={lantern} text={lanternText} />
      <h2 id="guide-compare-title" class="review-h2" tabIndex={-1}>{gd('gc.heading')}</h2>
      <p class="note" role="note">{gd('gc.intro')}</p>
      <div data-ht-guide-anchor-card="">
        {a === null ? (
          <p class="note" data-ht-guide-unanchored="">{gd('gc.anchor.none')}</p>
        ) : (
          <>
            <p class="note"><strong>{gd('gc.anchor')}.</strong></p>
            <p class="note" style={WRAP}>
              {gd('gd.from.cite', { title: a.docTitle, number: a.number, total: a.total, start: a.start.toLocaleString(numberLocale), end: a.end.toLocaleString(numberLocale) })}
            </p>
            <blockquote class="review-literal local-read__text" style={WRAP}>{a.text}</blockquote>
          </>
        )}
        {snapshot.read === null && <p class="note ev-warning" role="note" data-ht-guide-baseline="none">{gd('gc.baseline.none')}</p>}
      </div>
      {snapshot.question !== '' && (
        <div data-ht-guide-question="">
          <p class="note"><strong>{gd('gc.question')}.</strong></p>
          <blockquote class="review-literal" style={WRAP}>{snapshot.question}</blockquote>
          <p class="form-hint">{gd('gc.question.note')}</p>
        </div>
      )}
      {cmp.incomplete && cmp.entries.length > 0 && <p class="note ev-warning" role="note">{gd('gc.incomplete')}</p>}
      {cmp.provisional && <p class="note ev-warning" role="note">{gd('gc.provisional')}</p>}
      {empty !== null ? (
        <p class="note" data-ht-guide-empty="">{empty}</p>
      ) : (
        <>
          <p class="note" data-ht-guide-summary="">
            {gd('gc.summary', { shown: cmp.entries.length, overlap: kinds.overlap, none: kinds.none, cannot: kinds.cannot })}
          </p>
          <ol class="review-list guide-compare__list">
            {cmp.entries.map((e, i) => (
              <li key={e.key} data-ht-guide-entry={e.relation.kind} data-ht-guide-entry-key={e.key}>
                <p class="note"><strong>{gd('gc.observation', { n: i + 1 })}.</strong></p>
                {e.assertion !== null && (
                  <p class="note">
                    <em>{gd('gc.assertion')}:</em> <span class="review-literal" style={WRAP}>{e.assertion}</span>
                  </p>
                )}
                {e.citations.length === 0 ? (
                  <p class="note">{gd('gc.noCite')}</p>
                ) : (
                  <div>
                    <p class="form-hint">{gd('gc.cites')}</p>
                    {e.citations.map((c, ci) => (
                      <GuideCitation key={`${c.documentId}:${c.start}:${c.end}`} span={c} navKey={`guide:${e.key}#gc${ci}`} lang={lang} numberLocale={numberLocale} />
                    ))}
                  </div>
                )}
                {e.unlocated > 0 && <p class="note ev-warning" role="note">{gd('gc.unlocated', { n: e.unlocated })}</p>}
                {e.engineUnchecked && <p class="note ev-warning" role="note">{gd('gc.unchecked')}</p>}
                {e.objections > 0 && <p class="note ev-warning" role="note">{gd('gc.objection')}</p>}
                {e.provisional && <p class="form-hint">{gd('gc.provisional')}</p>}
                <p class="note" data-ht-guide-relation={e.relation.kind}><strong>{relationText(e)}.</strong></p>
                {(e.relation.kind === 'same' || e.relation.kind === 'overlap') && (
                  <ul class="review-list" data-ht-guide-local="">
                    {e.relation.passages.map((p) => (
                      <li key={p.key} data-ht-guide-local-passage={p.key}>
                        {p.topics.length > 0
                          ? gd('gc.local.topics', { topics: p.topics.map((t) => topicLabel(lang, t)).join(', '), number: p.number, total: p.total, title: p.docTitle })
                          : gd('gc.local.noTopic', { number: p.number, total: p.total, title: p.docTitle })}
                      </li>
                    ))}
                  </ul>
                )}
                {e.overlapsAnchor && <p class="note" data-ht-guide-anchor-hit="">{gd('gc.anchorHit')}</p>}
                <p class="form-hint" data-ht-guide-novelty="">{gd('gc.novelty')}</p>
                {e.duplicates > 0 && <p class="form-hint">{gd('gc.dup', { n: e.duplicates })}</p>}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  )
}
