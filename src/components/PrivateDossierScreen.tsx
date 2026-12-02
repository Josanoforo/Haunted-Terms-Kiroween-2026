/**
 * PrivateDossierScreen — K15 private dossier mode: the saved dossier, read locally.
 *
 * What it shows: the frozen source text the server stored for this browser session (from the authenticated
 * owner GET, already verified against this browser's identity by the review client), a real local read built
 * from that text with buildLocalRead / LocalReadPanel (source viewer included), and, for sources that have
 * one, the owner's original PDF read through the existing protected original endpoint.
 *
 * What it never shows or does: job state, task lists, "queued" or "running" wording, run / resume / cancel,
 * model findings. Nothing here sends anything; opening a PDF page is the same explicit read-only request the
 * review screens already use. Contract text is rendered as text nodes only.
 */

import type { Ref } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useOriginalSources } from '../hooks/useOriginalSources'
import { buildLocalRead, type LocalReadSource } from '../lib/local-read'
import { detectPurposes } from '../lib/local-read-purpose'
import type { Lang, LocaleCatalog } from '../lib/locale'
import { originalViewReduce, type OriginalViewAction, type OriginalViewState } from '../lib/original-view'
import { pd } from '../lib/private-dossier-locale'
import { clientErrorMessage } from '../lib/review-locale'
import type { ReviewClientError, ReviewEnvelope } from '../lib/review-types'
import { AppHeader } from './BrandKit'
import { LocalReadPanel } from './LocalReadPanel'
import type { LocalSourceView } from './LocalSourceViewer'
import { ReviewOriginalViewer } from './ReviewOriginalViewer'
import { ReviewSourceOriginal } from './ReviewSourceOriginal'

interface Props {
  envelope: ReviewEnvelope | null
  error: ReviewClientError | null
  /** True while the owner GET is in flight. */
  loading: boolean
  /** A local job handle exists, so "open it again" can be offered. */
  hasHandle: boolean
  /** An unsaved draft exists in this page's memory. Decides between "Return to draft" and "Start a new draft". */
  hasDraft: boolean
  /** The last save could not add the dossier to the local list, or had to trim it. Shown as a note only. */
  listNote?: 'not-saved' | 'trimmed' | null
  onReload: () => void
  onBack: () => void
  onAnother: () => void
  lang: Lang
  catalog: LocaleCatalog
  mainRef?: Ref<HTMLElement>
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function usageOf(context: unknown): string {
  if (!isObj(context) || !isObj(context.knownFacts)) return ''
  return typeof context.knownFacts.usage === 'string' ? context.knownFacts.usage : ''
}

function isExtractedPdf(d: ReviewEnvelope['input']['dossier']['documents'][number]): boolean {
  if (d.media !== undefined) return true
  const p = d.provenance
  if (!isObj(p)) return false
  return p.extraction !== undefined || p.extractionSummary !== undefined || (typeof p.fileName === 'string' && /\.pdf$/i.test(p.fileName))
}

export function PrivateDossierScreen({ envelope, error, loading, hasHandle, hasDraft, listNote, onReload, onBack, onAnother, lang, mainRef }: Props) {
  const anotherLabel = pd(lang, hasDraft ? 'pd.screen.another' : 'pd.screen.newDraft')
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const documents = envelope === null ? [] : envelope.input.dossier.documents

  // The local read of the STORED text. Pure and local: no network, no storage, no provider.
  const local = useMemo(() => {
    if (envelope === null) return null
    const sources: LocalReadSource[] = []
    const views: LocalSourceView[] = []
    for (const d of envelope.input.dossier.documents) {
      const noVersion = d.version === d.hash
      const title = d.title.trim() || d.id
      sources.push({ id: d.id, title, version: noVersion ? '' : d.version, fingerprint: noVersion ? d.hash : '', text: d.text })
      views.push({ id: d.id, title, text: d.text, extractedPdf: isExtractedPdf(d) })
    }
    return { read: buildLocalRead(sources), views }
  }, [envelope])

  // The owner's original PDF, through the existing protected endpoint (explicit, read-only, verified here).
  const sources = useOriginalSources({ envelope, retainedId: null })
  const [origView, setOrigView] = useState<OriginalViewState | null>(null)
  const origRef = useRef<OriginalViewState | null>(null)
  origRef.current = origView
  const returnKey = useRef<string | null>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const dispatchOrig = useCallback((action: OriginalViewAction) => {
    if (action.type === 'close') returnKey.current = origRef.current !== null ? origRef.current.returnKey : null
    setOrigView((prev) => originalViewReduce(prev, action))
  }, [])
  // Closing the page view returns keyboard focus to the control that opened it.
  useEffect(() => {
    if (origView !== null || returnKey.current === null) return
    const key = returnKey.current
    returnKey.current = null
    const match = Array.from(contentRef.current?.querySelectorAll('[data-fr-key]') ?? []).find((n) => n.getAttribute('data-fr-key') === key)
    if (match !== undefined) (match as HTMLElement).focus()
  }, [origView])
  const viewable = origView !== null && envelope !== null && documents.some((d) => d.id === origView.documentId && d.media !== undefined)

  const intent = envelope === null ? '' : usageOf(envelope.input.context)
  const gone = error !== null && error.kind === 'http' && (error.status === 404 || error.code === 'job-not-found')

  return (
    <main class="review-screen" aria-label={pd(lang, 'pd.screen.aria')} ref={mainRef} tabIndex={-1} data-ht-screen="private-dossier">
      <AppHeader onHome={onBack} />

      <header class="review-header">
        <button type="button" class="btn btn--ghost" data-ht-action="private-back" onClick={onBack}>
          {pd(lang, 'pd.screen.back')}
        </button>
        <h1 id="private-dossier-title" class="review-title" tabIndex={-1}>{pd(lang, 'pd.screen.heading')}</h1>
      </header>

      {envelope === null ? (
        <section class="review-card paper-card on-paper" aria-labelledby="private-dossier-title" data-ht-private-state={loading ? 'loading' : error !== null ? 'error' : 'none'}>
          {loading && <p class="note" role="status">{pd(lang, 'pd.screen.loading')}</p>}
          {!loading && error === null && <p class="note">{pd(lang, 'pd.screen.none')}</p>}
          {!loading && error !== null && (
            <div class="alert alert--error" role="alert">
              <p>{gone ? pd(lang, 'pd.screen.gone') : pd(lang, 'pd.screen.error')}</p>
              {!gone && clientErrorMessage(lang, error) !== '' && <p class="note">{clientErrorMessage(lang, error)}</p>}
            </div>
          )}
          <div class="review-actions">
            {hasHandle && !loading && (
              <button type="button" class="btn btn--secondary" data-ht-action="private-reload" onClick={onReload}>
                {pd(lang, 'pd.screen.reload')}
              </button>
            )}
            <button type="button" class="btn btn--secondary" data-ht-action="private-another" onClick={onAnother}>
              {anotherLabel}
            </button>
          </div>
        </section>
      ) : (
        <div data-ht-private-state="open">
          {origView !== null && viewable && (
            <ReviewOriginalViewer envelope={envelope} state={origView} lang={lang} sources={sources} onAction={dispatchOrig} />
          )}
          <div class="review-content" ref={contentRef} hidden={origView !== null && viewable}>
            <section class="review-card paper-card on-paper" aria-labelledby="private-where-title">
              <h2 id="private-where-title" class="review-h2">{pd(lang, 'pd.screen.whereHeading')}</h2>
              <p role="note">{pd(lang, 'pd.screen.where')}</p>
              <p class="note" role="note">{pd(lang, 'pd.screen.retention')}</p>
              {listNote != null && <p class="note" role="note">{pd(lang, listNote === 'not-saved' ? 'pd.history.notSaved' : 'pd.history.trimmed')}</p>}
            </section>

            <section class="review-card paper-card on-paper" aria-labelledby="private-sources-title" data-ht-region="private-sources">
              <h2 id="private-sources-title" class="review-h2">{pd(lang, 'pd.screen.sources')}</h2>
              <ul class="review-source-list">
                {documents.map((d) => (
                  <li key={d.id} class="review-source" data-ht-source-id={d.id}>
                    <p>
                      <span class="review-literal">{d.title || d.id}</span>
                    </p>
                    <p class="note">
                      {pd(lang, 'pd.screen.id')}: <code>{d.id}</code> · {pd(lang, 'pd.screen.chars', { n: d.length.toLocaleString(numberLocale) })}
                      {' · '}{pd(lang, 'pd.screen.hash')}: <code>{d.hash.slice(0, 16)}…</code>
                    </p>
                    <ReviewSourceOriginal
                      doc={d}
                      lang={lang}
                      sources={sources}
                      onView={(documentId, returnKey) => dispatchOrig({ type: 'open', documentId, page: 1, returnKey })}
                    />
                    <details>
                      <summary>{pd(lang, 'pd.screen.openText')}</summary>
                      <pre class="review-pre">{d.text}</pre>
                    </details>
                  </li>
                ))}
              </ul>
            </section>

            <section class="review-card paper-card on-paper" aria-labelledby="private-local-title" data-ht-region="private-local-read">
              <h2 id="private-local-title" class="review-h2">{pd(lang, 'pd.screen.localHeading')}</h2>
              <p class="note" role="note">{pd(lang, 'pd.screen.localNote')}</p>
              {local !== null && (
                <LocalReadPanel
                  key={`${envelope.job.id}:${detectPurposes(intent).join('+')}`}
                  read={local.read}
                  sources={local.views}
                  lang={lang}
                  intent={intent}
                />
              )}
            </section>

            <div class="review-actions">
              <button type="button" class="btn btn--secondary" data-ht-action="private-another" onClick={onAnother}>
                {anotherLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
