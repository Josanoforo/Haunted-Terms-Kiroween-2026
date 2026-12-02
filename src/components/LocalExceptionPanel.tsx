/**
 * LocalExceptionPanel — first-screen card for a favorable exception that the source makes depend on
 * several cumulative conditions (plan type, acquisition channel, elapsed days).
 *
 * Presentation only. Renders nothing unless the local check found a case. Source text (title, version,
 * position, exact passage, exact condition quotes, ordinary rule) is kept visibly apart from the
 * reader's own declared facts, which are quoted exactly and labelled as not contract evidence. The
 * panel never states that the exception applies.
 *
 * Mount (not wired here): <LocalExceptionPanel read={read} lang={lang} intent={intent} numberLocale={...} />
 * as a sibling of the other first-screen cards, outside any collapsible topic group.
 */

import { useMemo } from 'preact/hooks'
import type { ComponentChildren } from 'preact'
import type { Lang } from '../lib/locale'
import type { LocalRead, LocalReadPassage } from '../lib/local-read'
import { lr } from '../lib/local-read-locale'
import {
  compareDeclaredFacts,
  findLocalExceptions,
  MAX_INTENT_CHARS,
  type ExceptionComparison,
  type ExceptionSpan,
  type FactCheck,
  type LocalException,
} from '../lib/local-exception-scope'
import { xs, type ExceptionScopeKey } from '../lib/local-exception-scope-locale'

interface Props {
  read: LocalRead
  lang: Lang
  /** Optional reader intent text (untrusted user data, never contract evidence). */
  intent?: string
  /** BCP-47 tag used to format offsets; defaults from the interface language. */
  numberLocale?: string
}

const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'
/** Citation lines carry unbroken fingerprints; wrap them visually without changing the text. */
const WRAP = 'overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%'

function cite(lang: Lang, p: LocalReadPassage, start: number, end: number, numberLocale: string): string {
  const s = (p.start + start).toLocaleString(numberLocale)
  const e = (p.start + end).toLocaleString(numberLocale)
  if (p.version === '') {
    return lr(lang, 'lr.passage.citeLineNoVersion', {
      title: p.docTitle,
      versionLabel: lr(lang, 'lr.version.none'),
      number: p.number,
      total: p.total,
      start: s,
      end: e,
    })
  }
  return lr(lang, 'lr.passage.citeLine', {
    title: p.docTitle,
    versionLabel: p.versionIsFingerprint ? lr(lang, 'lr.version.fingerprint') : lr(lang, 'lr.version'),
    version: p.version,
    number: p.number,
    total: p.total,
    start: s,
    end: e,
  })
}

/** Passage text with the exception group marked and the condition quotes emphasised inside it. */
function MarkedPassage({ ex }: { ex: LocalException }) {
  const text = ex.passage.text
  const { start: gs, end: ge } = ex.group
  const inner = [ex.plan.span, ex.channel.span, ex.days.span]
    .filter((s) => s.start >= gs && s.end <= ge)
    .sort((a, b) => a.start - b.start)
  const parts: ComponentChildren[] = []
  let at = gs
  inner.forEach((s, i) => {
    if (s.start < at) return
    if (s.start > at) parts.push(text.slice(at, s.start))
    parts.push(<strong key={i}>{text.slice(s.start, s.end)}</strong>)
    at = s.end
  })
  if (at < ge) parts.push(text.slice(at, ge))
  return (
    <blockquote class="review-literal local-read__text" style={LITERAL}>
      {text.slice(0, gs)}
      <mark>{parts}</mark>
      {text.slice(ge)}
    </blockquote>
  )
}

function Quote({ children }: { children: ComponentChildren }) {
  return <span class="review-literal" style={LITERAL}>{children}</span>
}

function slice(ex: LocalException, s: ExceptionSpan): string {
  return ex.passage.text.slice(s.start, s.end)
}

function FactRow({
  lang,
  label,
  check,
  sourceQuote,
  extra,
}: {
  lang: Lang
  label: string
  check: FactCheck
  sourceQuote: string
  extra?: string
}) {
  const statusKey = `xs.status.${check.status}` as ExceptionScopeKey
  const reasonKey = check.reason === undefined || check.reason === 'missing' ? undefined : (`xs.reason.${check.reason}` as ExceptionScopeKey)
  return (
    <li>
      <strong>{label}:</strong> {xs(lang, statusKey)}
      {reasonKey !== undefined && <> ({xs(lang, reasonKey)})</>}
      <br />
      {xs(lang, 'xs.sourceText')}: <Quote>{sourceQuote}</Quote>
      {extra !== undefined && <> {extra}</>}
      {check.declared.map((d, i) => (
        <span key={i}>
          <br />
          {xs(lang, 'xs.yourText')}: <Quote>{d}</Quote>
        </span>
      ))}
    </li>
  )
}

function Declared({ ex, cmp, lang }: { ex: LocalException; cmp: ExceptionComparison; lang: Lang }) {
  return (
    <div class="local-read__body">
      <h4 class="review-h3">{xs(lang, 'xs.declaredHeading')}</h4>
      {cmp.outcome === 'not-provided' ? (
        <p class="note">{xs(lang, 'xs.declaredNone')}</p>
      ) : (
        <>
          <ul class="review-list">
            <FactRow lang={lang} label={xs(lang, 'xs.fact.plan')} check={cmp.plan} sourceQuote={slice(ex, ex.plan.span)} />
            <FactRow lang={lang} label={xs(lang, 'xs.fact.channel')} check={cmp.channel} sourceQuote={slice(ex, ex.channel.span)} />
            <FactRow
              lang={lang}
              label={xs(lang, 'xs.fact.days')}
              check={cmp.days}
              sourceQuote={slice(ex, ex.days.span)}
              extra={ex.days.dayKind === 'business' ? xs(lang, 'xs.cond.dayKind.business') : undefined}
            />
          </ul>
          <p class="note">
            <strong>{xs(lang, `xs.outcome.${cmp.outcome}` as ExceptionScopeKey)}</strong>
          </p>
          {cmp.ignored.length > 0 && (
            <div>
              <p class="note">{xs(lang, 'xs.ignoredHeading')}</p>
              <ul class="review-list">
                {cmp.ignored.map((t, i) => (
                  <li key={i}><Quote>{t}</Quote></li>
                ))}
              </ul>
            </div>
          )}
          {cmp.truncated && <p class="note">{xs(lang, 'xs.truncated', { n: MAX_INTENT_CHARS })}</p>}
        </>
      )}
    </div>
  )
}

export function LocalExceptionPanel({ read, lang, intent, numberLocale }: Props) {
  const nl = numberLocale ?? (lang === 'es' ? 'es-MX' : 'en-US')
  const result = useMemo(() => findLocalExceptions(read.passages), [read])
  const comparisons = useMemo(
    () => result.exceptions.map((ex) => compareDeclaredFacts(ex, intent)),
    [result, intent],
  )
  if (result.exceptions.length === 0) return null
  return (
    <section class="local-read__relations" aria-labelledby="local-read-exception-heading">
      <h3 class="review-h3" id="local-read-exception-heading">{xs(lang, 'xs.heading')}</h3>
      <ul class="review-list">
        {result.exceptions.map((ex, i) => {
          const cmp = comparisons[i]
          const o = ex.ordinary
          return (
            <li key={ex.key} class="local-read__passage">
              <p class="note">{xs(lang, 'xs.intro')}</p>
              <div class="local-read__body">
                <h4 class="review-h3">{xs(lang, 'xs.sourceHeading')}</h4>
                <p class="note" style={WRAP}>
                  <strong>{xs(lang, 'xs.passage')}.</strong> {cite(lang, ex.passage, ex.group.start, ex.group.end, nl)}
                </p>
                <MarkedPassage ex={ex} />
                <p class="note">
                  <strong>{xs(lang, 'xs.trigger')}:</strong> <Quote>{slice(ex, ex.trigger)}</Quote>
                </p>
                {ex.discretionary && <p class="note">{xs(lang, 'xs.discretion')}</p>}
                <p class="note"><strong>{xs(lang, 'xs.conditions')}</strong></p>
                <ul class="review-list">
                  <li>{xs(lang, 'xs.cond.plan')}: <Quote>{slice(ex, ex.plan.span)}</Quote></li>
                  <li>{xs(lang, 'xs.cond.channel')}: <Quote>{slice(ex, ex.channel.span)}</Quote></li>
                  <li>
                    {xs(lang, 'xs.cond.days')}: <Quote>{slice(ex, ex.days.span)}</Quote>
                    {ex.days.dayKind === 'business' && <> {xs(lang, 'xs.cond.dayKind.business')}</>}
                  </li>
                </ul>
                {o !== undefined ? (
                  <div>
                    <p class="note" style={WRAP}>
                      <strong>{xs(lang, 'xs.ordinary')}.</strong> {cite(lang, o.passage, o.start, o.end, nl)}
                    </p>
                    <blockquote class="review-literal local-read__text" style={LITERAL}>
                      {o.passage.text.slice(o.start, o.end)}
                    </blockquote>
                  </div>
                ) : (
                  <p class="note">{xs(lang, 'xs.ordinaryNone')}</p>
                )}
              </div>
              <Declared ex={ex} cmp={cmp} lang={lang} />
              <p class="form-hint">{xs(lang, 'xs.caveat')}</p>
            </li>
          )
        })}
      </ul>
      {result.limited && <p class="note">{xs(lang, 'xs.limited')}</p>}
    </section>
  )
}
