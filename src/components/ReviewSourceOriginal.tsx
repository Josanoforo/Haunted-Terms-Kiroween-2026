/**
 * ReviewSourceOriginal — K15 SM5c: the status of ONE source's original PDF, and the explicit actions on it.
 *
 * It shows what the review itself recorded (attached original, text-only with the recorded reason, edited
 * text, plain text without an original) and, separately, whether the original BYTES are available and
 * verified in this browser right now. Those are different facts: metadata surviving is never reported as the
 * bytes being available. Nothing here sends anything beyond the explicit read-only request of the bytes.
 */

import { Fragment } from 'preact'
import { useState } from 'preact/hooks'
import type { OriginalSources } from '../hooks/useOriginalSources'
import type { Lang } from '../lib/locale'
import { documentOriginalStatus, originalPdfFileName } from '../lib/review-original'
import { ol, olKnown, reasonLabel } from '../lib/review-original-locale'
import type { ReviewInputDocument } from '../lib/review-types'
import { downloadOriginalPdf } from './ReviewOriginalViewer'

export function ReviewSourceOriginal({
  doc,
  lang,
  sources,
  onView,
}: {
  doc: ReviewInputDocument
  lang: Lang
  sources: OriginalSources
  /** Opens page 1 of this source's original; `returnKey` is also written on the button as data-fr-key. */
  onView: (documentId: string, returnKey: string) => void
}) {
  const status = documentOriginalStatus(doc)
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const [downloadFailed, setDownloadFailed] = useState(false)
  const st = sources.stateOf(doc.id)
  const key = `osrc:${doc.id}`

  const onDownload = async (): Promise<void> => {
    if (doc.media === undefined) return
    const got = st.status === 'verified' ? st : await sources.request(doc.id)
    if (got.status !== 'verified') return // the state line below says why; nothing else is offered in its place
    setDownloadFailed(!downloadOriginalPdf(got.bytes, originalPdfFileName(doc.title, doc.media.bytesSha256)))
  }

  return (
    <div class="os-root" data-ht-original-status={status.kind}>
      <h4 class="ev-label">{ol(lang, 'os.heading')}</h4>
      {status.kind === 'none' && <p class="note">{ol(lang, 'os.none')}</p>}
      {status.kind === 'detached-text-edited' && <p class="note ev-warning">{ol(lang, 'os.edited')}</p>}
      {status.kind === 'not-recorded' && <p class="note">{ol(lang, 'os.notRecorded')}</p>}
      {status.kind === 'text-only' && (
        <p class="note ev-warning">{ol(lang, 'os.textOnly', { reason: olKnown(lang, 'os.textOnly.', status.reason) })}</p>
      )}
      {status.kind === 'attached' && (
        <Fragment>
          <p class="note">
            {ol(lang, 'os.attached', {
              count: status.pageCount,
              size: status.byteLength.toLocaleString(numberLocale),
              sha: `${status.bytesSha256.slice(0, 16)}…`,
            })}
          </p>
          <p class="note" role="status">
            {st.status === 'idle' && ol(lang, 'os.avail.idle')}
            {st.status === 'loading' && ol(lang, 'os.avail.loading')}
            {st.status === 'verified' && ol(lang, 'os.avail.verified')}
            {st.status === 'unavailable' && ol(lang, 'os.avail.unavailable', { reason: reasonLabel(lang, st.reason) })}
          </p>
          <div class="review-actions">
            <button type="button" class="btn btn--secondary btn--sm" data-fr-key={key} onClick={() => onView(doc.id, key)}>
              {ol(lang, 'os.view')}
            </button>
            <button type="button" class="btn btn--secondary btn--sm" onClick={() => void onDownload()}>
              {ol(lang, 'os.download')}
            </button>
          </div>
          {downloadFailed && <p class="alert alert--error" role="alert">{ol(lang, 'reason.write-failed')}</p>}
        </Fragment>
      )}
    </div>
  )
}
