/**
 * ReviewOriginalViewer — K15 SM5c: one page of the ORIGINAL PDF, drawn from the retained, verified bytes.
 *
 * What is on screen is the page as PDF.js draws it from exactly the bytes whose SHA-256 was checked in this
 * browser against the review's identity record. It is NOT the extracted text (the text reader shows that, and
 * says so), not a reconstruction and not an OCR. When the bytes are missing or fail verification the view says
 * exactly why and shows nothing in their place; the extracted text and the rest of the review stay usable.
 *
 * Opened from a model's page reference, the model's own description is shown beside the page and labelled as
 * the model's, never as verified. Coordinates, when given, are listed as text and not drawn.
 *
 * Nothing here creates, runs, resumes or cancels a job. The only I/O is the explicit read-only request made
 * through `sources`. Late completions cannot replace another source or page: every render carries the
 * source/page/bytes it was started for and is cancelled when they change or the view closes.
 */

import { Fragment } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { OriginalSources } from '../hooks/useOriginalSources'
import { startOriginalPageRender, type PageRenderHandle, type PageRenderResult } from '../lib/original-page-render'
import type { OriginalViewAction, OriginalViewState } from '../lib/original-view'
import type { Lang } from '../lib/locale'
import { ol, reasonLabel } from '../lib/review-original-locale'
import { originalPdfFileName, verifyOriginalBytes } from '../lib/review-original'
import type { ReviewEnvelope } from '../lib/review-types'
import { PageRefDetails } from './ReviewEvidence'

type RenderStatus =
  | { kind: 'idle' }
  | { kind: 'rendering' }
  | { kind: 'done' }
  | { kind: 'failed' }
  | { kind: 'unverified'; reason: string }
  | { kind: 'count-mismatch'; actual: number }
  | { kind: 'page-invalid'; count: number }

/** Downloads verified bytes as a file. Local only: a Blob, an anchor click and an immediate release. */
export function downloadOriginalPdf(bytes: Uint8Array, fileName: string): boolean {
  try {
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = fileName
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 0)
    return true
  } catch {
    return false
  }
}

export function ReviewOriginalViewer({
  envelope,
  state,
  lang,
  sources,
  onAction,
}: {
  envelope: ReviewEnvelope
  state: OriginalViewState
  lang: Lang
  sources: OriginalSources
  onAction: (action: OriginalViewAction) => void
}) {
  const doc = useMemo(() => envelope.input.dossier.documents.find((d) => d.id === state.documentId), [envelope, state.documentId])
  const media = doc !== undefined ? doc.media : undefined
  const st = sources.stateOf(state.documentId)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [render, setRender] = useState<RenderStatus>({ kind: 'idle' })
  const [resizeTick, setResizeTick] = useState(0)
  const [downloadFailed, setDownloadFailed] = useState(false)
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'

  // Ask for the bytes when this source is opened (live: one read-only GET; saved copy: already read at open).
  useEffect(() => {
    if (media === undefined) return
    void sources.request(state.documentId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.documentId, media === undefined ? '' : media.identity])

  // Focus moves to the heading on an actual navigation (open or page change), never on a poll or a retry.
  useEffect(() => {
    headingRef.current?.focus()
  }, [state.seq])

  // Re-draw when the width really changes (debounced); never on every pixel.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastWidth = frameRef.current !== null ? frameRef.current.clientWidth : 0
    const onResize = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        const w = frameRef.current !== null ? frameRef.current.clientWidth : 0
        if (Math.abs(w - lastWidth) >= 24) {
          lastWidth = w
          setResizeTick((n) => n + 1)
        }
      }, 200)
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      if (timer !== null) clearTimeout(timer)
    }
  }, [])

  const bytes = st.status === 'verified' ? st.bytes : null
  useEffect(() => {
    const canvas = canvasRef.current
    if (bytes === null || media === undefined || canvas === null) {
      setRender({ kind: 'idle' })
      return undefined
    }
    setRender({ kind: 'rendering' })
    const width = frameRef.current !== null && frameRef.current.clientWidth > 0 ? frameRef.current.clientWidth : 640
    let live = true
    const holder: { handle: PageRenderHandle | null } = { handle: null }
    // The association is rechecked right before a page is shown as the original: the bytes in hand must
    // still be exactly the ones the review's identity record names.
    void verifyOriginalBytes(bytes, media).then((problem) => {
      if (!live) return
      if (problem !== null) {
        setRender({ kind: 'unverified', reason: problem })
        return
      }
      const started = startOriginalPageRender(bytes, state.page, canvas, { targetWidth: width, expectedPageCount: media.pageCount })
      holder.handle = started
      void started.promise.then((r: PageRenderResult) => {
        if (!live) return // another source, page or bytes are shown now (or the view closed): drop this result
        if (r.ok) {
          canvas.style.width = `${r.cssWidth}px`
          canvas.style.height = `${r.cssHeight}px`
          setRender({ kind: 'done' })
        } else if (r.reason === 'page-count-mismatch') setRender({ kind: 'count-mismatch', actual: r.pageCount ?? 0 })
        else if (r.reason === 'page-out-of-range') setRender({ kind: 'page-invalid', count: r.pageCount ?? media.pageCount })
        else if (r.reason === 'cancelled') setRender({ kind: 'idle' })
        else setRender({ kind: 'failed' })
      })
    })
    return () => {
      live = false
      if (holder.handle !== null) holder.handle.cancel()
    }
    // The bytes object identity is stable per verified load; page / source / width changes redraw.
  }, [bytes, state.page, state.documentId, resizeTick, media === undefined ? '' : media.identity])

  const onDownload = useCallback(() => {
    if (bytes === null || doc === undefined || media === undefined) return
    setDownloadFailed(!downloadOriginalPdf(bytes, originalPdfFileName(doc.title, media.bytesSha256)))
  }, [bytes, doc, media])

  const title = doc !== undefined ? doc.title : state.documentId
  const pageCount = media !== undefined ? media.pageCount : null
  const inRange = pageCount !== null && state.page >= 1 && state.page <= pageCount
  const sha = media !== undefined ? `${media.bytesSha256.slice(0, 16)}…` : ''

  return (
    <section class="review-card paper-card on-paper ov-root" aria-labelledby="ov-heading" data-ht-original-view={state.documentId}>
      <div class="review-actions">
        <button type="button" class="btn btn--ghost" onClick={() => onAction({ type: 'close' })}>
          {ol(lang, 'ov.back')}
        </button>
      </div>
      <h2 id="ov-heading" class="review-h2" tabIndex={-1} ref={headingRef}>
        {ol(lang, 'ov.heading')}
      </h2>
      <p>
        {ol(lang, 'ov.source', { title: '' })}
        <span class="review-literal">{title}</span>
      </p>
      <p class="note" role="note">{ol(lang, 'ov.note')}</p>

      {media === undefined ? (
        <Fragment>
          <p class="alert alert--error" role="alert">{ol(lang, 'ov.unavailable', { reason: reasonLabel(lang, 'not-retained') })}</p>
          <p class="note">{ol(lang, 'ov.unavailableTextOk')}</p>
        </Fragment>
      ) : (
        <Fragment>
          <p class="note">
            {ol(lang, 'ov.identity', { size: media.byteLength.toLocaleString(numberLocale), count: media.pageCount, sha })}
          </p>

          {pageCount !== null && (
            <div class="review-actions ov-pager" role="group" aria-label={ol(lang, 'ov.pageOf', { page: state.page, count: pageCount })}>
              <button
                type="button"
                class="btn btn--secondary btn--sm"
                disabled={state.page <= 1}
                onClick={() => onAction({ type: 'page', page: state.page - 1 })}
              >
                {ol(lang, 'ov.prev')}
              </button>
              <span class="ov-pageof" aria-live="polite">{ol(lang, 'ov.pageOf', { page: state.page, count: pageCount })}</span>
              <button
                type="button"
                class="btn btn--secondary btn--sm"
                disabled={state.page >= pageCount}
                onClick={() => onAction({ type: 'page', page: state.page + 1 })}
              >
                {ol(lang, 'ov.next')}
              </button>
            </div>
          )}

          {st.status === 'loading' && <p aria-busy="true">{ol(lang, 'ov.loading')}</p>}
          {st.status === 'idle' && <p class="note">{ol(lang, 'os.avail.idle')}</p>}
          {st.status === 'unavailable' && (
            <Fragment>
              <p class="alert alert--error" role="alert">{ol(lang, 'ov.unavailable', { reason: reasonLabel(lang, st.reason) })}</p>
              <p class="note">{ol(lang, 'ov.unavailableTextOk')}</p>
              {sources.mode === 'live' && sources.canRead && (
                <p>
                  <button type="button" class="btn btn--secondary btn--sm" onClick={() => void sources.request(state.documentId)}>
                    {ol(lang, 'ov.retry')}
                  </button>
                </p>
              )}
            </Fragment>
          )}

          {st.status === 'verified' && (
            <Fragment>
              <p class="note">{ol(lang, st.from === 'service' ? 'ov.from.service' : 'ov.from.local-copy')}</p>
              {!inRange && pageCount !== null && <p class="alert alert--error" role="alert">{ol(lang, 'ov.pageInvalid', { page: state.page, count: pageCount })}</p>}
              {render.kind === 'rendering' && <p aria-busy="true">{ol(lang, 'ov.rendering')}</p>}
              {render.kind === 'failed' && <p class="alert alert--error" role="alert">{ol(lang, 'ov.renderFailed')}</p>}
              {render.kind === 'unverified' && <p class="alert alert--error" role="alert">{ol(lang, 'ov.unavailable', { reason: reasonLabel(lang, render.reason) })}</p>}
              {render.kind === 'count-mismatch' && (
                <p class="alert alert--error" role="alert">
                  {ol(lang, 'ov.pageCountMismatch', { actual: render.actual, recorded: media.pageCount })}
                </p>
              )}
              {render.kind === 'page-invalid' && <p class="alert alert--error" role="alert">{ol(lang, 'ov.pageInvalid', { page: state.page, count: render.count })}</p>}
              <div class="ov-frame" ref={frameRef} hidden={!inRange || render.kind === 'failed' || render.kind === 'unverified' || render.kind === 'count-mismatch' || render.kind === 'page-invalid'}>
                <canvas
                  ref={canvasRef}
                  class="ov-canvas"
                  role="img"
                  aria-label={ol(lang, 'ov.canvasLabel', { page: state.page, title })}
                />
              </div>
              <p class="note">{ol(lang, 'ov.fullPage')}</p>
              <div class="review-actions">
                <button type="button" class="btn btn--secondary btn--sm" onClick={onDownload}>
                  {ol(lang, 'ov.download')}
                </button>
              </div>
              <p class="note">{ol(lang, 'ov.downloadNote')}</p>
              {downloadFailed && <p class="alert alert--error" role="alert">{ol(lang, 'reason.write-failed')}</p>}
            </Fragment>
          )}
        </Fragment>
      )}

      {state.ref !== null && (
        <div class="ov-ref">
          <h3 class="review-h3">{ol(lang, 'ov.modelNote')}</h3>
          <PageRefDetails page={state.ref} lang={lang} />
        </div>
      )}
    </section>
  )
}
