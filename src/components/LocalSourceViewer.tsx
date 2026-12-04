/**
 * LocalSourceViewer — "Open in original": the full extracted text of ONE local source, with the exact
 * selected occurrence highlighted among its neighbouring clauses, and a way back to the trigger.
 *
 * Reuses real data only: the source text and the UTF-16 offsets already held by the local read
 * (LocalReadPassage.start/end, clock occurrence start/end). Nothing is searched for, so a quote that
 * appears several times can never be attached to the wrong place. Before highlighting, the slice at
 * the offsets is compared with the literal that was selected; if it differs, nothing is highlighted
 * and the viewer says so. Contract text is rendered as text nodes only.
 *
 * Local only: no network, no storage, no provider. For a PDF the text shown is the plain text that was
 * extracted from it, not the original pages (those are shown only by the retained-original viewer of
 * a submitted review).
 */

import { createContext } from 'preact'
import { useContext, useEffect, useRef } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import { lr, topicLabel } from '../lib/local-read-locale'
import type { LocalReadTopic } from '../lib/local-read'
import { scrollIntoViewRM } from '../lib/reduced-motion'

/** One included source exactly as the local read used it (canonical text). */
export interface LocalSourceView {
  readonly id: string
  readonly title: string
  readonly text: string
  /** The text came from selectable-text PDF extraction. */
  readonly extractedPdf: boolean
}

export interface OriginalRequest {
  readonly docId: string
  /** Offsets in the canonical source text. */
  readonly start: number
  readonly end: number
  /** The exact text that was selected; the slice at the offsets must equal it. */
  readonly literal: string
  /** The topic the passage was opened from, when known. Display only; never used to locate the text. */
  readonly topic?: LocalReadTopic | 'unclassified'
  /** The control that opened the viewer; focus returns here. */
  readonly trigger: HTMLElement | null
}

interface Ctx {
  readonly sources: ReadonlyMap<string, LocalSourceView>
  readonly open: (req: OriginalRequest) => void
}

export const LocalOriginalContext = createContext<Ctx | null>(null)

export function OpenInOriginalButton({
  docId,
  start,
  end,
  literal,
  topic,
  lang,
  numberLocale,
  firstDoor,
}: {
  docId: string
  start: number
  end: number
  literal: string
  topic?: LocalReadTopic | 'unclassified'
  lang: Lang
  numberLocale: string
  /** Marks the one button in the "first door" block (QA hook only). */
  firstDoor?: boolean
}) {
  const ctx = useContext(LocalOriginalContext)
  const source = ctx?.sources.get(docId)
  if (!ctx || !source) return null
  const label = lr(lang, 'lr.orig.open')
  return (
    <p>
      <button
        type="button"
        class="btn btn--secondary btn--sm"
        data-ht-open-original=""
        data-ht-first-door-open={firstDoor ? '' : undefined}
        aria-label={`${label}: ${source.title}, ${lr(lang, 'lr.orig.chars', {
          start: start.toLocaleString(numberLocale),
          end: end.toLocaleString(numberLocale),
        })}`}
        onClick={(e) => ctx.open({ docId, start, end, literal, topic, trigger: e.currentTarget as HTMLElement })}
      >
        {label}
      </button>
    </p>
  )
}

export function LocalSourceViewer({
  source,
  request,
  lang,
  numberLocale,
  onClose,
}: {
  source: LocalSourceView
  request: OriginalRequest
  lang: Lang
  numberLocale: string
  onClose: () => void
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  const markRef = useRef<HTMLElement>(null)
  const { start, end, literal } = request
  const text = source.text
  // Exact offsets only: in range, and the slice is the very text that was selected.
  const exact = Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= text.length && text.slice(start, end) === literal
  const fmt = (n: number): string => n.toLocaleString(numberLocale)

  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
    if (markRef.current) scrollIntoViewRM(markRef.current)
    // Runs once per opening; the parent remounts this component for each new request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <section
      class="review-card paper-card on-paper"
      aria-labelledby="lr-orig-h"
      data-ht-local-original={source.id}
      onKeyDown={(e) => {
        if ((e as KeyboardEvent).key === 'Escape') onClose()
      }}
    >
      <div class="review-actions">
        <button type="button" class="btn btn--ghost" onClick={onClose}>
          {lr(lang, 'lr.orig.back')}
        </button>
      </div>
      <nav class="local-read__route local-read__route--original" aria-label={lr(lang, 'lr.route.label')} data-ht-route="original">
        <ol>
          <li>{lr(lang, 'lr.route.results')}</li>
          {request.topic !== undefined && (
            <li>
              {lr(lang, 'lr.route.topic')}: <strong>{topicLabel(lang, request.topic)}</strong>
            </li>
          )}
          <li>
            {lr(lang, 'lr.route.source')}: <strong class="review-literal">{source.title}</strong>
          </li>
          <li aria-current="location">{exact ? lr(lang, 'lr.route.position', { start: fmt(start), end: fmt(end) }) : lr(lang, 'lr.orig.heading')}</li>
        </ol>
      </nav>
      <h3 id="lr-orig-h" class="review-h3" tabIndex={-1} ref={headingRef}>
        {lr(lang, 'lr.orig.heading')}
      </h3>
      <p>
        {lr(lang, 'lr.orig.source')}: <span class="review-literal">{source.title}</span>
      </p>
      <p class="note" role="note">
        {source.extractedPdf ? lr(lang, 'lr.orig.pdfNote') : lr(lang, 'lr.orig.textNote')}
      </p>
      {exact ? (
        <p class="note" role="status">
          {lr(lang, 'lr.orig.where', { start: fmt(start), end: fmt(end), total: fmt(text.length) })}
        </p>
      ) : (
        <p class="alert alert--error" role="alert">
          {lr(lang, 'lr.orig.mismatch')}
        </p>
      )}
      <div
        class="review-literal local-read__text"
        tabIndex={0}
        role="region"
        aria-label={lr(lang, 'lr.orig.textLabel', { title: source.title })}
        style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:70vh;overflow:auto"
      >
        {exact ? (
          <>
            {text.slice(0, start)}
            <mark ref={markRef} class="local-read__spotlight" data-ht-selected="">
              {text.slice(start, end)}
            </mark>
            {text.slice(end)}
          </>
        ) : (
          text
        )}
      </div>
      <div class="review-actions">
        <button type="button" class="btn btn--secondary btn--sm" onClick={onClose}>
          {lr(lang, 'lr.orig.back')}
        </button>
      </div>
    </section>
  )
}
