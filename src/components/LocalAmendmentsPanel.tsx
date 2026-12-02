/**
 * LocalAmendmentsPanel — shows express partial replacements found across supplied sources.
 *
 * Presentation only. Quoted contract text is rendered as text nodes, exactly as stored; only labels
 * follow the interface language. Nothing here states priority, that a date means "in force", or
 * that a condition is met.
 */

import { useMemo, useState } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import type { LocalRead } from '../lib/local-read'
import type { AmendmentRelation, AmendmentSide } from '../lib/local-amendments'
import { findLocalAmendments } from '../lib/local-amendments'
import { lr, markLabel } from '../lib/local-read-locale'
import { am } from '../lib/local-amendments-locale'

interface Props {
  read: LocalRead
  lang: Lang
  numberLocale: string
}

const OPEN_MAX = 1200
const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'
// Citation labels carry the source version/fingerprint, which can be one long unbroken token.
const CITE_WRAP = 'overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%'

function cite(lang: Lang, side: { passage: AmendmentSide['passage']; start: number; end: number }, numberLocale: string): string {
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

function Quote({ title, side, lang, numberLocale }: { title: string; side: AmendmentSide; lang: Lang; numberLocale: string }) {
  const [open, setOpen] = useState(side.passage.text.length <= OPEN_MAX)
  return (
    <div class="local-read__body">
      <p class="note" style={CITE_WRAP}>
        <strong>{title}.</strong> {cite(lang, side, numberLocale)}
      </p>
      <blockquote class="review-literal local-read__text" style={LITERAL}>
        {side.text}
      </blockquote>
      {(side.start !== 0 || side.end !== side.passage.text.length) && (
        <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
          <summary>{am(lang, 'am.full')}</summary>
          <blockquote class="review-literal local-read__text" style={LITERAL}>
            {side.passage.text}
          </blockquote>
        </details>
      )}
    </div>
  )
}

function Literals({ label, items }: { label: string; items: readonly string[] }) {
  return (
    <p class="note">
      {label}: <span class="review-literal" style={LITERAL}>{items.join(' · ')}</span>
    </p>
  )
}

function Item({ r, n, lang, numberLocale }: { r: AmendmentRelation; n: number; lang: Lang; numberLocale: string }) {
  const unresolved = r.targets.length > 1
  const amendPassage = r.amendment.passage
  return (
    <li class="local-read__passage">
      <p class="note">
        <strong>{am(lang, 'am.item', { n })}.</strong> {am(lang, 'am.intro')}
      </p>
      {r.sharedTerms.length > 0 && <Literals label={am(lang, 'am.terms')} items={r.sharedTerms} />}
      <p class="note">{am(lang, r.anchor === 'reference' ? 'am.anchor.reference' : 'am.anchor.wording')}</p>

      <Quote title={am(lang, 'am.sentence')} side={r.amendment} lang={lang} numberLocale={numberLocale} />

      <div>
        <p class="note"><strong>{am(lang, 'am.scopeHeading')}</strong></p>
        {r.references.length > 0 ? <Literals label={am(lang, 'am.refs')} items={r.references} /> : <p class="note">{am(lang, 'am.noRefs')}</p>}
        {r.partWording.length > 0 ? <Literals label={am(lang, 'am.part')} items={r.partWording} /> : <p class="note">{am(lang, 'am.noPart')}</p>}
        {r.limitWording.length > 0 && <Literals label={am(lang, 'am.limit')} items={r.limitWording} />}
        <p class="note">{am(lang, r.narrow ? 'am.narrow' : 'am.notNarrow')}</p>
        {r.preserved.length > 0 ? (
          <div>
            <p class="note"><strong>{am(lang, 'am.preserved')}</strong></p>
            <ul class="review-list">
              {r.preserved.map((s) => (
                <li key={s.start}>
                  <span class="review-literal" style={LITERAL}>{s.text}</span> <span class="form-hint" style={CITE_WRAP}>({cite(lang, s, numberLocale)})</span>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p class="note">{am(lang, 'am.noPreserved')}</p>
        )}
        {r.qualifications.length > 0 && (
          <div>
            <p class="note"><strong>{am(lang, 'am.quals')}</strong></p>
            <ul class="review-list">
              {r.qualifications.map((s) => (
                <li key={s.start}>
                  <em>{s.marks.map((m) => markLabel(lang, m)).join(' · ')}:</em>{' '}
                  <span class="review-literal" style={LITERAL}>{s.text}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div>
        <p class="note"><strong>{am(lang, 'am.eff.heading')}</strong></p>
        {r.effective.length === 0 ? (
          <p class="note">{am(lang, 'am.eff.unknown')}</p>
        ) : (
          <ul class="review-list">
            {r.effective.map((e) => (
              <li key={e.start}>
                <em>{am(lang, e.hasDate ? 'am.eff.date' : 'am.eff.nodate')}:</em>{' '}
                <span class="review-literal" style={LITERAL}>{e.text}</span>{' '}
                <span class="form-hint" style={CITE_WRAP}>
                  ({cite(lang, { passage: amendPassage, start: e.start, end: e.end }, numberLocale)})
                </span>
              </li>
            ))}
          </ul>
        )}
        {r.effective.length > 1 && <p class="note">{am(lang, 'am.eff.several')}</p>}
        <p class="form-hint">{am(lang, 'am.eff.note')}</p>
      </div>

      {unresolved && <p class="note"><strong>{am(lang, 'am.targets.unresolved')}</strong></p>}
      {r.targets.map((t, i) => (
        <Quote
          key={`${t.passage.key}@${t.start}`}
          title={unresolved ? am(lang, 'am.candidate', { n: i + 1 }) : am(lang, 'am.target')}
          side={t}
          lang={lang}
          numberLocale={numberLocale}
        />
      ))}
      {r.targetsTruncated && <p class="note">{am(lang, 'am.targets.truncated')}</p>}

      {r.competing.length > 0 && (
        <div>
          <p class="note"><strong>{am(lang, 'am.competing')}</strong></p>
          <ul class="review-list">
            {r.competing.map((s) => (
              <li key={`${s.passage.key}@${s.start}`}>
                <span class="review-literal" style={LITERAL}>{s.text}</span> <span class="form-hint" style={CITE_WRAP}>({cite(lang, s, numberLocale)})</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p class="form-hint">{am(lang, 'am.caveat')}</p>
    </li>
  )
}

export function LocalAmendmentsPanel({ read, lang, numberLocale }: Props) {
  const result = useMemo(() => findLocalAmendments(read), [read])
  return (
    <section class="local-read__amendments" aria-labelledby="local-read-amendments-heading">
      <h3 class="review-h3" id="local-read-amendments-heading">{am(lang, 'am.heading')}</h3>
      <p class="form-hint">{am(lang, 'am.scope')}</p>
      {result.relations.length === 0 && <p class="note">{am(lang, 'am.none')}</p>}
      {result.limited && <p class="note">{am(lang, 'am.limited')}</p>}
      {result.relations.length > 0 && (
        <ul class="review-list">
          {result.relations.map((r, i) => (
            <Item key={r.key} r={r} n={i + 1} lang={lang} numberLocale={numberLocale} />
          ))}
        </ul>
      )}
    </section>
  )
}
