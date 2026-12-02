/**
 * ExampleDesk — the saved fictional Lantern Vault report presented as a case file ("investigation desk").
 *
 * It reads the ARCHIVED report (the static HTML already shipped under /examples) and shows, first: the
 * context the example user wrote, the model's first final finding exactly as saved (with the Team context
 * and the original uncertainty), and the passages that finding cites (the 20-day and 45-day sentences).
 * "View source" opens the exact sentence in its source text with a margin tab and a short lamp cue, and
 * "Back to the finding" returns focus and scroll position. Long identities are in a collapsed details.
 *
 * Not a live model call: opening this screen sends nothing and starts nothing. The only request is a
 * same-origin GET of the static report. Introductory wording written by the team is labeled as editorial;
 * archived model output is labeled as such and is never rewritten. No legal conclusion is added.
 */

import { Fragment } from 'preact'
import type { Ref } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { Lang, LocaleCatalog } from '../lib/locale'
import { cue } from '../lib/source-cue-locale'
import { parseExampleReport, type DeskData, type DeskQuote } from '../lib/example-desk'
import { scrollIntoViewRM } from '../lib/reduced-motion'
import { AppHeader, ArtBand } from './BrandKit'
import { CitationTab, CueFlag, useFlagTop } from './SourceCue'

interface Props {
  lang: Lang
  catalog: LocaleCatalog
  onBack: () => void
  /** Static archived report for the selected language (also the printable full report). */
  reportHref: string
  mainRef?: Ref<HTMLElement>
}

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; data: DeskData }

function ExampleSourceView({ lang, quote, onBack }: { lang: Lang; quote: DeskQuote; onBack: () => void }) {
  const source = quote.source
  const start = quote.start
  const end = quote.end
  const markRef = useRef<HTMLElement | null>(null)
  const pageRef = useRef<HTMLDivElement | null>(null)
  const valid = source !== null && start !== null && end !== null
  const top = useFlagTop(markRef, pageRef, valid, quote)
  useEffect(() => {
    const el = markRef.current
    if (el === null) return
    scrollIntoViewRM(el)
    el.focus({ preventScroll: true })
  }, [quote])
  if (!valid) return null
  return (
    <div class="desk-source">
      <CitationTab lang={lang} sourceLabel={quote.sourceLabel} versionLabel={quote.versionLabel} start={start} end={end} role="support" onBack={onBack} />
      <div class="fr-scroll desk-source__scroll" tabIndex={0} role="region" aria-label={cue(lang, 'desk.source.region', { title: source.title })}>
        <div class="fr-page" ref={pageRef}>
          <div class="fr-text" data-desk-source="">
            {source.text.slice(0, start)}
            <mark class="fr-seg fr-seg--current" tabIndex={-1} data-desk-target="" ref={(el: HTMLElement | null) => { markRef.current = el }}>
              {source.text.slice(start, end)}
            </mark>
            {source.text.slice(end)}
          </div>
          {top !== null && <CueFlag top={top} />}
        </div>
      </div>
    </div>
  )
}

export function ExampleDesk({ lang, onBack, reportHref, mainRef }: Props) {
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [open, setOpen] = useState<number | null>(null)
  const savedScroll = useRef<number | null>(null)
  const returnKey = useRef<number | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let live = true
    setLoad({ status: 'loading' })
    if (typeof fetch !== 'function') {
      setLoad({ status: 'error' })
      return undefined
    }
    fetch(reportHref)
      .then((r) => {
        if (!r.ok) throw new Error('http')
        return r.text()
      })
      .then((html) => {
        if (!live) return
        const data = parseExampleReport(html)
        setLoad(data !== null ? { status: 'ready', data } : { status: 'error' })
      })
      .catch(() => {
        if (live) setLoad({ status: 'error' })
      })
    return () => {
      live = false
    }
  }, [reportHref])

  // Return to the finding: focus the control that opened the source and restore the page position.
  useEffect(() => {
    if (open !== null || returnKey.current === null) return
    const key = returnKey.current
    returnKey.current = null
    const root = rootRef.current
    const btn = root !== null ? Array.from(root.querySelectorAll('[data-desk-key]')).find((n) => n.getAttribute('data-desk-key') === String(key)) : undefined
    if (btn !== undefined && typeof (btn as HTMLElement).focus === 'function') (btn as HTMLElement).focus({ preventScroll: true })
    const y = savedScroll.current
    savedScroll.current = null
    if (y !== null && y !== window.scrollY && typeof window.scrollTo === 'function') {
      try {
        window.scrollTo(0, y)
      } catch {
        /* no scrolling in this environment */
      }
    }
  }, [open])

  const openSource = (i: number): void => {
    savedScroll.current = typeof window !== 'undefined' ? window.scrollY : null
    returnKey.current = i
    setOpen(i)
  }
  const closeSource = (): void => setOpen(null)

  const quoteItem = (q: DeskQuote, i: number) => (
    <li key={i} class="desk-quote">
      <blockquote class="desk-quote__text">{q.literal}</blockquote>
      <p class="note desk-quote__meta">
        {q.sourceLabel} · {q.versionLabel}
      </p>
      {q.source !== null ? (
        <p>
          <button type="button" class="btn btn--secondary btn--sm" data-desk-key={String(i)} aria-expanded={open === i} onClick={() => (open === i ? closeSource() : openSource(i))}>
            {cue(lang, 'desk.viewSource')}
            <span class="vh"> — {q.sourceLabel}</span>
          </button>
        </p>
      ) : (
        <p class="note">{cue(lang, 'desk.unlocated')}</p>
      )}
      {open === i && <ExampleSourceView lang={lang} quote={q} onBack={closeSource} />}
    </li>
  )

  const reportLink = (
    <a class="btn btn--secondary" href={reportHref} target="_blank" rel="noopener noreferrer">
      {cue(lang, 'desk.fullReport')}
      <span class="vh"> {cue(lang, 'desk.fullReport.tab')}</span>
    </a>
  )

  let body
  if (load.status === 'loading') {
    body = <p class="note" role="status">{cue(lang, 'desk.loading')}</p>
  } else if (load.status === 'error') {
    body = (
      <Fragment>
        <p class="alert alert--error" role="alert">{cue(lang, 'desk.error')}</p>
        <p>{reportLink}</p>
      </Fragment>
    )
  } else {
    const d = load.data
    const indexed = d.quotes.map((q, i) => ({ q, i }))
    const primary = indexed.filter((x) => x.q.primary)
    const other = indexed.filter((x) => !x.q.primary)
    body = (
      <Fragment>
        {d.context !== '' && (
          <section class="desk-section" aria-labelledby="desk-question-title">
            <h2 id="desk-question-title" class="review-h2">{cue(lang, 'desk.question.heading')}</h2>
            <blockquote class="desk-question">
              {d.contextLabel !== '' && <span class="desk-question__label">{d.contextLabel}: </span>}
              {d.context}
            </blockquote>
          </section>
        )}

        <section class="desk-section" aria-labelledby="desk-finding-title">
          <h2 id="desk-finding-title" class="review-h2">{cue(lang, 'desk.finding.heading')}</h2>
          <p class="desk-badge">{cue(lang, 'desk.finding.badge')}</p>
          <p class="desk-finding" data-desk-finding="">{d.assertion}</p>
          <p class="note" role="note">{cue(lang, 'desk.finding.note')}</p>
          {d.fields.filter((f) => f.items.length > 0).slice(1).map((f, k) => (
            <div key={k} class="ev-field">
              <h3 class="review-h3">{f.label}</h3>
              <ul class="review-list">{f.items.map((it, j) => <li key={j}>{it}</li>)}</ul>
            </div>
          ))}
        </section>

        <section class="desk-section" aria-labelledby="desk-passages-title">
          <h2 id="desk-passages-title" class="review-h2">{cue(lang, 'desk.passages.heading')}</h2>
          <p class="note">{cue(lang, 'desk.passages.note')}</p>
          <ul class="desk-quotes">{primary.map((x) => quoteItem(x.q, x.i))}</ul>
          {other.length > 0 && (
            <Fragment>
              <h3 class="review-h3">{cue(lang, 'desk.passages.other')}</h3>
              <ul class="desk-quotes">{other.map((x) => quoteItem(x.q, x.i))}</ul>
            </Fragment>
          )}
        </section>

        <p class="review-actions">{reportLink}</p>

        <details class="ev-more desk-details">
          <summary>{cue(lang, 'desk.details')}</summary>
          <p class="note">{cue(lang, 'desk.details.note')}</p>
          {d.fields.length > 0 && d.fields[0] !== undefined && (
            <div class="ev-field">
              <h3 class="review-h3">{d.fields[0].label}</h3>
              <ul class="review-list">{d.fields[0].items.map((it, j) => <li key={j}>{it}</li>)}</ul>
            </div>
          )}
          {d.sources.map((s, k) => (
            <div key={k} class="ev-field">
              <h3 class="review-h3">{s.title}</h3>
              {s.notes.map((n, j) => <p key={j} class="note">{n}</p>)}
            </div>
          ))}
        </details>
      </Fragment>
    )
  }

  return (
    <main class="review-screen example-desk" aria-label={cue(lang, 'desk.aria')} ref={mainRef} tabIndex={-1}>
      <AppHeader onHome={onBack} />
      <div class="desk-band"><ArtBand role="entry-door" /></div>
      <div ref={rootRef} class="desk-root">
        <section class="review-card paper-card on-paper desk-card" aria-labelledby="desk-title">
          <h1 id="desk-title" class="review-title">{cue(lang, 'desk.title')}</h1>
          <p class="desk-editorial" data-desk-editorial="">
            <strong>{cue(lang, 'desk.editorial.label')}.</strong> {cue(lang, 'desk.editorial.body')}
          </p>
          {body}
          <p class="review-actions">
            <button type="button" class="btn btn--ghost" onClick={onBack}>{cue(lang, 'desk.home')}</button>
          </p>
        </section>
      </div>
    </main>
  )
}
