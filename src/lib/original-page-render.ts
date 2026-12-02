/**
 * original-page-render.ts — K15 SM5c: draws ONE page of the ORIGINAL PDF bytes onto a canvas.
 *
 * What it is: PDF.js drawing exactly the verified bytes it is given. What it is not: a reconstruction from
 * extracted text or geometry, a screenshot of text, or an OCR. The caller must have verified the bytes first
 * (review-original.verifyOriginalBytes); this module only refuses a PDF whose page count disagrees with the
 * review's record, and never shows another page than the one asked for.
 *
 * Inert by construction: no eval, no embedded JavaScript, annotations (links, form actions) are not drawn or
 * run (static annotation appearances are painted as pixels only; no annotation layer exists), no network
 * fetch (fonts, cmaps, ranges), no XFA, no HTML or SVG output. The result is pixels on a
 * canvas the component owns. The document is destroyed when the render settles or is cancelled.
 *
 * Stale protection: startOriginalPageRender returns a handle; cancel() stops the work and the promise then
 * settles as 'cancelled' without touching the canvas again.
 */

import { loadPdfjs } from './pdf-extract'

export type PageRenderFailure = 'init-failed' | 'open-failed' | 'page-count-mismatch' | 'page-out-of-range' | 'render-failed' | 'cancelled'

export type PageRenderResult =
  | { readonly ok: true; readonly pageCount: number; readonly cssWidth: number; readonly cssHeight: number }
  | { readonly ok: false; readonly reason: PageRenderFailure; readonly pageCount?: number }

export interface PageRenderOptions {
  /** The CSS width the page should fill (clamped; a canvas is never made larger than the pixel budget). */
  readonly targetWidth: number
  /** The page count the review record states for these bytes. A different count is refused. */
  readonly expectedPageCount: number
}

const MIN_CSS_WIDTH = 160
const MAX_CSS_WIDTH = 1200
const MAX_CANVAS_SIDE = 4096
const MAX_CANVAS_PIXELS = 12_000_000

export interface PageRenderHandle {
  readonly promise: Promise<PageRenderResult>
  cancel(): void
}

export function startOriginalPageRender(bytes: Uint8Array, pageNumber: number, canvas: HTMLCanvasElement, options: PageRenderOptions): PageRenderHandle {
  let cancelled = false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let renderTask: any = null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let doc: any = null
  let loadingTask: any = null // eslint-disable-line @typescript-eslint/no-explicit-any

  const destroy = async (): Promise<void> => {
    try {
      if (renderTask && typeof renderTask.cancel === 'function') renderTask.cancel()
    } catch {
      /* already settled */
    }
    try {
      if (doc && typeof doc.destroy === 'function') await doc.destroy()
      else if (loadingTask && typeof loadingTask.destroy === 'function') await loadingTask.destroy()
    } catch {
      /* nothing more to release */
    }
    doc = null
    loadingTask = null
  }

  const run = async (): Promise<PageRenderResult> => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let pdfjs: any
    try {
      pdfjs = await loadPdfjs()
    } catch {
      return { ok: false, reason: 'init-failed' }
    }
    if (cancelled) return { ok: false, reason: 'cancelled' }
    // PDF.js takes ownership of the buffer it is given: hand it a copy, keep the verified bytes intact.
    const data = new Uint8Array(bytes.length)
    data.set(bytes)
    try {
      loadingTask = pdfjs.getDocument({
        data,
        isEvalSupported: false, // never eval embedded content
        enableXfa: false, // no XFA forms
        useSystemFonts: true, // local fonts only for non-embedded fonts (annotation appearances often use them)
        // PDF.js refuses loadSystemFont when disableFontFace is set, which left static callout glyphs unpainted.
        // Embedded fonts load through the FontFace API from the verified bytes (inert data, released on destroy);
        // nothing is fetched and no <style>/<link> element is injected.
        disableFontFace: false,
        useWorkerFetch: false, // no network fetch of cmaps / fonts
        disableAutoFetch: true,
        disableStream: true,
        disableRange: true,
        stopAtErrors: false,
      })
      doc = await loadingTask.promise
    } catch {
      return { ok: false, reason: cancelled ? 'cancelled' : 'open-failed' }
    }
    if (cancelled) return { ok: false, reason: 'cancelled' }
    const pageCount: number = typeof doc.numPages === 'number' ? doc.numPages : 0
    // The review's record and the PDF must agree; otherwise these are not the pages the review cites.
    if (pageCount !== options.expectedPageCount) return { ok: false, reason: 'page-count-mismatch', pageCount }
    if (!Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > pageCount) return { ok: false, reason: 'page-out-of-range', pageCount }
    try {
      const page = await doc.getPage(pageNumber)
      if (cancelled) return { ok: false, reason: 'cancelled', pageCount }
      const base = page.getViewport({ scale: 1 })
      const baseW = typeof base?.width === 'number' && base.width > 0 ? base.width : 612
      const baseH = typeof base?.height === 'number' && base.height > 0 ? base.height : 792
      const cssWidth = Math.min(MAX_CSS_WIDTH, Math.max(MIN_CSS_WIDTH, Math.floor(options.targetWidth)))
      const dpr = Math.min(2, Math.max(1, Number((globalThis as { devicePixelRatio?: number }).devicePixelRatio) || 1))
      let scale = (cssWidth / baseW) * dpr
      scale = Math.min(scale, MAX_CANVAS_SIDE / baseW, MAX_CANVAS_SIDE / baseH, Math.sqrt(MAX_CANVAS_PIXELS / (baseW * baseH)))
      const viewport = page.getViewport({ scale })
      const ctx = canvas.getContext('2d')
      if (!ctx) return { ok: false, reason: 'render-failed', pageCount }
      canvas.width = Math.max(1, Math.floor(viewport.width))
      canvas.height = Math.max(1, Math.floor(viewport.height))
      const shownWidth = Math.floor(viewport.width / dpr)
      const shownHeight = Math.floor(viewport.height / dpr)
      renderTask = page.render({
        canvasContext: ctx,
        canvas,
        viewport,
        // AnnotationMode.ENABLE (1): supplied static annotation appearance streams (e.g. a FreeText callout) are
        // painted as pixels on this canvas. No annotation layer/DOM is created, so no link, form control, action
        // or script is made interactive or run. (ENABLE_FORMS/ENABLE_STORAGE are deliberately not used.)
        annotationMode: 1,
        background: '#ffffff',
      })
      await renderTask.promise
      if (cancelled) return { ok: false, reason: 'cancelled', pageCount }
      if (typeof page.cleanup === 'function') page.cleanup()
      return { ok: true, pageCount, cssWidth: shownWidth, cssHeight: shownHeight }
    } catch {
      return { ok: false, reason: cancelled ? 'cancelled' : 'render-failed', pageCount }
    }
  }

  const promise = run().then(
    async (r) => {
      await destroy()
      return r
    },
    async () => {
      await destroy()
      return { ok: false, reason: 'render-failed' } as PageRenderResult
    },
  )
  return {
    promise,
    cancel() {
      cancelled = true
      try {
        if (renderTask && typeof renderTask.cancel === 'function') renderTask.cancel()
      } catch {
        /* already settled */
      }
    },
  }
}
