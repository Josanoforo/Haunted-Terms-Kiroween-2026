/**
 * RelationsPanel — shows the local relationship summaries (fee + amendment, exclusive channels).
 *
 * Presentation only. Quoted contract text is rendered as text nodes, exactly as stored; only labels
 * follow the interface language. Both original passages are exposed with source title, version and
 * position. Nothing here states priority, applicability or that a condition is met.
 */

import { useState } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import type { ChannelConflictRelation, FeeAmendmentRelation, LocalRelations, RelationSide } from '../lib/local-relations'
import { lr } from '../lib/local-read-locale'
import { markLabel } from '../lib/local-read-locale'
import { rl } from '../lib/local-relations-locale'

interface Props {
  relations: LocalRelations
  lang: Lang
  numberLocale: string
}

const OPEN_MAX = 1200

function cite(lang: Lang, side: RelationSide, numberLocale: string): string {
  const p = side.passage
  const start = (p.start + side.start).toLocaleString(numberLocale)
  const end = (p.start + side.end).toLocaleString(numberLocale)
  if (p.version === '') {
    return lr(lang, 'lr.passage.citeLineNoVersion', {
      title: p.docTitle,
      versionLabel: lr(lang, 'lr.version.none'),
      number: p.number,
      total: p.total,
      start,
      end,
    })
  }
  return lr(lang, 'lr.passage.citeLine', {
    title: p.docTitle,
    versionLabel: p.versionIsFingerprint ? lr(lang, 'lr.version.fingerprint') : lr(lang, 'lr.version'),
    version: p.version,
    number: p.number,
    total: p.total,
    start,
    end,
  })
}

const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'

export function Side({ title, side, lang, numberLocale }: { title: string; side: RelationSide; lang: Lang; numberLocale: string }) {
  const [open, setOpen] = useState(side.passage.text.length <= OPEN_MAX)
  return (
    <div class="local-read__body">
      <p class="note">
        <strong>{title}.</strong> {rl(lang, 'rel.cite')}: {cite(lang, side, numberLocale)}
      </p>
      <blockquote class="review-literal local-read__text" style={LITERAL}>
        {side.text}
      </blockquote>
      {side.qualifications.length > 0 && (
        <div>
          <p class="note"><strong>{rl(lang, 'rel.quals')}</strong></p>
          <ul class="review-list">
            {side.qualifications.map((s) => (
              <li key={s.start}>
                <em>{s.marks.map((m) => markLabel(lang, m)).join(' · ')}:</em>{' '}
                <span class="review-literal" style={LITERAL}>{s.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>{rl(lang, 'rel.full')}</summary>
        <blockquote class="review-literal local-read__text" style={LITERAL}>
          {side.passage.text}
        </blockquote>
      </details>
    </div>
  )
}

export function Terms({ lang, terms }: { lang: Lang; terms: readonly string[] }) {
  return (
    <p class="note">
      {rl(lang, 'rel.terms')}: <span class="review-literal">{terms.join(' · ')}</span>
    </p>
  )
}

function FeeItem({ r, n, lang, numberLocale }: { r: FeeAmendmentRelation; n: number; lang: Lang; numberLocale: string }) {
  return (
    <li class="local-read__passage">
      <p class="note"><strong>{rl(lang, 'rel.fee.item', { n })}.</strong> {rl(lang, 'rel.fee.intro')}</p>
      <Terms lang={lang} terms={r.sharedTerms} />
      <Side title={rl(lang, 'rel.fee.rule')} side={r.fee} lang={lang} numberLocale={numberLocale} />
      <Side title={rl(lang, 'rel.fee.amend')} side={r.amendment} lang={lang} numberLocale={numberLocale} />
      {r.bearerWording !== null ? (
        <p class="note">
          <strong>{rl(lang, 'rel.fee.bearer')}:</strong> <span class="review-literal" style={LITERAL}>{r.bearerWording}</span>
        </p>
      ) : (
        <p class="note">{rl(lang, 'rel.fee.noBearer')}</p>
      )}
      <p class="note">{rl(lang, r.amendmentConditional ? 'rel.fee.cond' : 'rel.fee.noCond')}</p>
      <p class="form-hint">{rl(lang, 'rel.fee.caveat')}</p>
    </li>
  )
}

function ChannelItem({ r, n, lang, numberLocale }: { r: ChannelConflictRelation; n: number; lang: Lang; numberLocale: string }) {
  return (
    <li class="local-read__passage">
      <p class="note"><strong>{rl(lang, 'rel.chan.item', { n })}.</strong> {rl(lang, 'rel.chan.intro')}</p>
      <Terms lang={lang} terms={r.sharedTerms} />
      {r.population !== null ? (
        <p class="note">
          {rl(lang, 'rel.chan.population')}: <span class="review-literal">{r.population}</span>
        </p>
      ) : (
        <p class="note">{rl(lang, 'rel.chan.scoped')}</p>
      )}
      <Side title={rl(lang, 'rel.chan.first')} side={r.a} lang={lang} numberLocale={numberLocale} />
      <p class="note">
        {rl(lang, 'rel.chan.channels')}: <span class="review-literal">{r.channelsA.join(' · ')}</span>
      </p>
      <Side title={rl(lang, 'rel.chan.second')} side={r.b} lang={lang} numberLocale={numberLocale} />
      <p class="note">
        {rl(lang, 'rel.chan.channels')}: <span class="review-literal">{r.channelsB.join(' · ')}</span>
      </p>
      <p class="note"><strong>{rl(lang, 'rel.chan.conflict')}</strong></p>
    </li>
  )
}

export function RelationsPanel({ relations, lang, numberLocale }: Props) {
  const none = relations.fee.length === 0 && relations.channels.length === 0
  return (
    <section class="local-read__relations" aria-labelledby="local-read-relations-heading">
      <h3 class="review-h3" id="local-read-relations-heading">{rl(lang, 'rel.heading')}</h3>
      <p class="form-hint">{rl(lang, 'rel.scope')}</p>
      {none && <p class="note">{rl(lang, 'rel.none')}</p>}
      {relations.limited && <p class="note">{rl(lang, 'rel.limited')}</p>}
      {relations.fee.length > 0 && (
        <div>
          <h4>{rl(lang, 'rel.fee.heading')}</h4>
          <ul class="review-list">
            {relations.fee.map((r, i) => (
              <FeeItem key={r.key} r={r} n={i + 1} lang={lang} numberLocale={numberLocale} />
            ))}
          </ul>
        </div>
      )}
      {relations.channels.length > 0 && (
        <div>
          <h4>{rl(lang, 'rel.chan.heading')}</h4>
          <ul class="review-list">
            {relations.channels.map((r, i) => (
              <ChannelItem key={r.key} r={r} n={i + 1} lang={lang} numberLocale={numberLocale} />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
