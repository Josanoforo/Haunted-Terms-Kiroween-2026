/**
 * ReviewPreviousReader — K16.6a: the EARLIER review a current review is linked to, opened read-only with its
 * own documents, its own context and its own original PDFs.
 *
 * What it does and does not do:
 *   - One explicit read-only GET of the earlier job (client.readEarlier). It never creates, runs, resumes or
 *     cancels anything, calls no model, writes no storage and does not touch the job handle or the saved copy
 *     the current screen owns. Its whole state is local to this component.
 *   - The response is accepted only after (a) the client checked its internal identities (hash and length of
 *     every source, dossier identity, original-bytes identity) and (b) checkPreviousEnvelope bound it to the
 *     link record of the CURRENT review (job id, cited document id/version/hash). Anything else is an explicit
 *     error and nothing of it is shown. The current documents or context are never used in its place.
 *   - Quotes of the earlier review are located only against the earlier review's own sources (the same
 *     verified span check as everywhere, just on the earlier envelope). They are history, never current.
 *   - A late answer after the user left, retried or changed the link is dropped (cleanup flag + abort).
 *   - Every sentence of contract / model text is rendered as text; labels are ES/EN, text is never translated.
 */

import { Fragment } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useOriginalSources } from '../hooks/useOriginalSources'
import type { Lang } from '../lib/locale'
import { checkPreviousEnvelope, type PreviousTarget } from '../lib/previous-review'
import { createReviewClient, type ReviewClient } from '../lib/review-client'
import { contextFacts, readerReduce, shortVersion, type ReaderAction, type ReaderState } from '../lib/review-evidence'
import { rt, REVIEW_KEYS, type ReviewKey } from '../lib/review-locale'
import { sl } from '../lib/review-semantic-locale'
import { originalViewReduce, type OriginalViewAction, type OriginalViewState } from '../lib/original-view'
import type { ReviewClientError, ReviewEnvelope } from '../lib/review-types'
import { OriginalNavContext, ReviewEvidence, SourceNavContext, type OriginalNav, type SourceNav } from './ReviewEvidence'
import { ReviewFullReader } from './ReviewFullReader'
import { ReviewOriginalViewer } from './ReviewOriginalViewer'
import { ReviewSourceOriginal } from './ReviewSourceOriginal'

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; env: ReviewEnvelope }
  | { kind: 'error'; failure: PrevFailure }

/** The observed failure kept as data; its words are chosen at render time from the current UI language. */
type PrevFailure =
  | { type: 'not-configured' }
  | { type: 'client'; error: ReviewClientError }
  | { type: 'link-mismatch'; detail: string }

const KEY_SET: ReadonlySet<string> = new Set(REVIEW_KEYS)

function factLabel(lang: Lang, path: string[]): string {
  const key = `ctx.fact.${path.join('.')}`
  return KEY_SET.has(key) ? rt(lang, key as ReviewKey) : path.join(' › ')
}

function factValue(lang: Lang, path: string[], value: string): string {
  if (path.length > 0 && path[path.length - 1] === 'partyType') {
    const key = `ctx.value.${value}`
    if (KEY_SET.has(key)) return rt(lang, key as ReviewKey)
  }
  return value
}

function errorMessage(lang: Lang, e: ReviewClientError): string {
  switch (e.kind) {
    case 'not-configured':
      return sl(lang, 'prev.err.notConfigured')
    case 'network':
    case 'timeout':
      return sl(lang, 'prev.err.network')
    case 'http':
      return e.status === 404 ? sl(lang, 'prev.err.notFound') : sl(lang, 'prev.err.http', { status: e.status ?? '?' })
    case 'identity-mismatch':
      return sl(lang, 'prev.err.mismatch', { detail: e.detail ?? '?' })
    default:
      return sl(lang, 'prev.err.malformed')
  }
}

function failureMessage(lang: Lang, f: PrevFailure): string {
  switch (f.type) {
    case 'not-configured':
      return sl(lang, 'prev.err.notConfigured')
    case 'link-mismatch':
      return sl(lang, 'prev.err.linkMismatch', { detail: f.detail })
    default:
      return errorMessage(lang, f.error)
  }
}

interface Props {
  /** Job id of the CURRENT review (only used to refuse a response that is the current review itself). */
  currentJobId: string
  target: Extract<PreviousTarget, { status: 'ok' }>
  lang: Lang
  /** The current review is a saved copy (wording only). */
  retainedMode: boolean
  /** Injected client (tests). Defaults to the real client built from the build endpoint setting. */
  client?: ReviewClient
  onClose: () => void
}

export function ReviewPreviousReader({ currentJobId, target, lang, retainedMode, client, onClose }: Props) {
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const reviewClient = useMemo(() => client ?? createReviewClient(), []) // eslint-disable-line react-hooks/exhaustive-deps
  const targetRef = useRef(target)
  targetRef.current = target
  const currentRef = useRef(currentJobId)
  currentRef.current = currentJobId

  const [load, setLoad] = useState<Load>({ kind: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)

  // One explicit read-only GET per mount / per explicit retry. A late answer after cleanup is dropped.
  useEffect(() => {
    let live = true
    const ctrl = new AbortController()
    setLoad({ kind: 'loading' })
    void (async () => {
      const read = reviewClient.readEarlier
      if (!reviewClient.configured || read === undefined) {
        if (live) setLoad({ kind: 'error', failure: { type: 'not-configured' } })
        return
      }
      const r = await read.call(reviewClient, target.jobId, ctrl.signal)
      if (!live) return
      if (!r.ok) {
        if (r.error.kind === 'aborted') return
        setLoad({ kind: 'error', failure: { type: 'client', error: r.error } })
        return
      }
      const problem = checkPreviousEnvelope(r.value, currentRef.current, targetRef.current)
      if (problem !== null) {
        setLoad({ kind: 'error', failure: { type: 'link-mismatch', detail: problem } })
        return
      }
      setLoad({ kind: 'ready', env: r.value })
    })()
    return () => {
      live = false
      ctrl.abort()
    }
    // lang is not a dependency: errors are stored as data and worded at render time, so a language
    // change re-renders them without another read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target.jobId, attempt, reviewClient])

  const env = load.kind === 'ready' ? load.env : null

  // Original PDF bytes of the EARLIER review, read on demand (read-only GET) and verified against ITS identity.
  const sources = useOriginalSources({ envelope: env, retainedId: null })

  // Focus moves to the heading when the content or an error appears (never on a language switch).
  useEffect(() => {
    if (load.kind !== 'loading' && headingRef.current) headingRef.current.focus()
  }, [load.kind])

  // ── Local navigation inside the earlier review (the current screen's reader state is not touched).
  const [reader, setReader] = useState<ReaderState | null>(null)
  const readerRef = useRef<ReaderState | null>(null)
  readerRef.current = reader
  const [origView, setOrigView] = useState<OriginalViewState | null>(null)
  const origRef = useRef<OriginalViewState | null>(null)
  origRef.current = origView
  const pendingReturn = useRef<{ key: string | null } | null>(null)
  const dispatchReader = useCallback((action: ReaderAction) => {
    if (action.type === 'close') pendingReturn.current = { key: readerRef.current !== null ? readerRef.current.returnKey : null }
    setReader((prev) => readerReduce(prev, action))
  }, [])
  const dispatchOrig = useCallback((action: OriginalViewAction) => {
    if (action.type === 'close') pendingReturn.current = { key: origRef.current !== null ? origRef.current.returnKey : null }
    setOrigView((prev) => originalViewReduce(prev, action))
  }, [])
  const sourceNav = useMemo<SourceNav>(
    () => ({ open: (t, returnKey) => dispatchReader({ type: 'open', documentId: t.documentId, target: t, returnKey }) }),
    [dispatchReader],
  )
  const originalNav = useMemo<OriginalNav>(
    () => ({
      open: (ref, returnKey) => {
        if (ref.documentId === null || ref.page === null) return
        dispatchOrig({ type: 'open', documentId: ref.documentId, page: ref.page, ref, returnKey })
      },
    }),
    [dispatchOrig],
  )
  const origDocPresent = origView !== null && env !== null && env.input.dossier.documents.some((d) => d.id === origView.documentId && d.media !== undefined)
  useEffect(() => {
    if (origView !== null && !origDocPresent) dispatchOrig({ type: 'close' })
  }, [origView, origDocPresent, dispatchOrig])
  useEffect(() => {
    const pending = pendingReturn.current
    if (reader !== null || origView !== null || pending === null) return
    pendingReturn.current = null
    const root = rootRef.current
    if (root === null) return
    const match = pending.key !== null ? Array.from(root.querySelectorAll('[data-fr-key]')).find((n) => n.getAttribute('data-fr-key') === pending.key) : undefined
    const el = (match ?? root.querySelector('#prev-docs-title')) as HTMLElement | null
    if (el !== null && typeof el.focus === 'function') el.focus()
  }, [reader, origView])

  const ctx = useMemo(() => (env !== null ? contextFacts(env.input.context) : null), [env])
  const overlay = reader !== null || origView !== null

  return (
    <Fragment>
      {env !== null && reader !== null && <ReviewFullReader envelope={env} state={reader} lang={lang} onAction={dispatchReader} />}
      {env !== null && origView !== null && origDocPresent && (
        <ReviewOriginalViewer envelope={env} state={origView} lang={lang} sources={sources} onAction={dispatchOrig} />
      )}
      <div ref={rootRef} class="prev-root" hidden={overlay}>
        <section class="review-card paper-card on-paper ev-root sem-root" aria-labelledby="prev-heading">
          <h2 id="prev-heading" class="review-h2" tabIndex={-1} ref={headingRef}>{sl(lang, 'prev.heading')}</h2>
          <div class="review-actions">
            <button type="button" class="btn btn--secondary" data-prev-close onClick={onClose}>{sl(lang, 'prev.back')}</button>
            {load.kind === 'error' && (
              <button type="button" class="btn btn--ghost" onClick={() => setAttempt((n) => n + 1)}>{sl(lang, 'prev.retry')}</button>
            )}
          </div>
          <p class="note">{sl(lang, 'prev.kept')}</p>
          {retainedMode && <p class="note" role="note">{sl(lang, 'prev.retainedNote')}</p>}
          {load.kind === 'loading' && <p aria-busy="true">{sl(lang, 'prev.loading')}</p>}
          {load.kind === 'error' && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span> {failureMessage(lang, load.failure)} {sl(lang, 'prev.err.keep')}
            </div>
          )}
          {env !== null && (
            <Fragment>
              <p>
                {sl(lang, 'prev.banner', { job: '' })}
                <code class="review-hash">{env.job.id}</code>
              </p>
              <p class="note">{sl(lang, 'prev.state', { state: rt(lang, `state.${env.job.state}` as ReviewKey) })}</p>
              <p class="note" role="note">
                {target.anchors.length > 0 ? sl(lang, 'prev.verified', { n: target.anchors.length }) : sl(lang, 'prev.unanchored')}
              </p>
            </Fragment>
          )}
        </section>

        {env !== null && (
          <Fragment>
            <section class="review-card paper-card on-paper" aria-labelledby="prev-docs-title">
              <h2 id="prev-docs-title" class="review-h2" tabIndex={-1}>{rt(lang, 'src.heading')}</h2>
              <p class="note">{sl(lang, 'prev.docs.note')}</p>
              <ul class="review-source-list">
                {env.input.dossier.documents.map((d) => (
                  <li key={d.id} class="review-source">
                    <p>
                      <strong class="review-literal">{d.title}</strong>
                    </p>
                    <p class="note">
                      {rt(lang, 'retained.version')}: <span class="review-literal">{shortVersion(d.version, d.hash)}</span> · {rt(lang, 'retained.length')}: {d.length.toLocaleString(numberLocale)}
                    </p>
                    <p class="note">{rt(lang, 'retained.hash')}: <code class="review-hash">{d.hash}</code></p>
                    <p>
                      <button
                        type="button"
                        class="btn btn--secondary btn--sm"
                        data-fr-key={`src:${d.id}`}
                        onClick={() => dispatchReader({ type: 'open', documentId: d.id, returnKey: `src:${d.id}` })}
                      >
                        {rt(lang, 'fr.open')}
                      </button>
                    </p>
                    <ReviewSourceOriginal
                      doc={d}
                      lang={lang}
                      sources={sources}
                      onView={(documentId, returnKey) => dispatchOrig({ type: 'open', documentId, page: 1, returnKey })}
                    />
                  </li>
                ))}
              </ul>

              <h3 class="review-h3">{sl(lang, 'prev.ctx.heading')}</h3>
              {env.input.context === undefined ? (
                <p class="note">{sl(lang, 'prev.ctx.absent')}</p>
              ) : ctx === null || ctx.facts.length === 0 ? (
                <p class="note">{sl(lang, 'prev.ctx.empty')}</p>
              ) : (
                <dl class="ev-detail">
                  {ctx.facts.map((f, i) => (
                    <Fragment key={`${f.path.join('.')}-${i}`}>
                      <dt class="ev-detail__key">{factLabel(lang, f.path)}</dt>
                      <dd class="ev-detail__value">{factValue(lang, f.path, f.value)}</dd>
                    </Fragment>
                  ))}
                </dl>
              )}
              {ctx !== null && ctx.truncated && <p class="note">{rt(lang, 'ctx.facts.truncated')}</p>}
            </section>

            <section class="review-card paper-card on-paper" aria-labelledby="prev-history-title">
              <h2 id="prev-history-title" class="review-h2">{sl(lang, 'prev.history.heading')}</h2>
              <p class="note" role="note">{sl(lang, 'prev.history.note')}</p>
            </section>
            <SourceNavContext.Provider value={sourceNav}>
              <OriginalNavContext.Provider value={originalNav}>
                <ReviewEvidence envelope={env} lang={lang} semanticContent={false} />
              </OriginalNavContext.Provider>
            </SourceNavContext.Provider>
          </Fragment>
        )}
      </div>
    </Fragment>
  )
}
