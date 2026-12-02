/**
 * SavedCardsScreen — list and reopen saved snapshots
 *
 * Spec: CARD-1/2/3. No upload, no share. Honest classification status shown.
 * Surfaces indexDamaged state honestly — does not silently show empty list.
 * Surfaces partialErrors (individual corrupt records) — does not silently omit them.
 * Brand: Night shell, Paper reading surfaces (on-paper + paper-card).
 *
 * LANG-01/LANG-02 (task C): all user-visible text, accessible labels, empty/
 * index-damaged/partial-corruption states, dates, numbers, the delete
 * confirmation and the unnamed-contract fallback are sourced from the locale
 * catalog. Error messages are resolved from structured codes, so switching the
 * UI language while an error (including a reopen failure) is visible re-renders
 * the message in the new language.
 *
 * Reopen failure (task C): `reopenError` is rendered here on the Saved screen —
 * where the user actually is when a reopen fails — instead of being dropped.
 *
 * Invariance: stored values (source text, hash, span offsets, saved/captured
 * ISO timestamps, clause counts) are rendered exactly as stored. Only their
 * presentation (date/number locale) follows the UI language; the underlying
 * values are never mutated and are never translated.
 */

import type { Ref } from 'preact'
import { useState } from 'preact/hooks'
import type { HauntedSnapshot, HauntedDocumentSnapshot } from '../types'
import type { SnapshotLoadError, DocIndexDescriptor, LoadedDocRecord } from '../lib/storage'
import type { LoadedReading, ReadingLoadError, ReadingDescriptor } from '../lib/reading-history'
import type { AppError, Lang, LocaleCatalog, LocaleKey } from '../lib/locale'
import { t, tNum, tStr, tCount, resolveAppError, resolveStorageError, resolveReadingLoadError } from '../lib/locale'
import { AppHeader, StateFrame } from './BrandKit'
import { formatObservedTime, rt, type ReviewKey } from '../lib/review-locale'
import type { ReviewListing } from '../lib/review-storage'

/** Map the UI language to a BCP-47 locale for date/number presentation.
 *  Presentation only — underlying stored ISO/number values are unchanged. */
const DATE_LOCALE: Record<Lang, string> = { es: 'es-MX', en: 'en-US' }

interface Props {
  // schema-1 legacy pending records
  snapshots: HauntedSnapshot[]
  indexDamaged: boolean
  partialErrors: SnapshotLoadError[]
  // schema-2 document records (import / synthetic-demo)
  docRecords: LoadedDocRecord[]
  docIndexDamaged: boolean
  docPartialErrors: SnapshotLoadError[]
  /** Structured reopen failure to surface on this screen (null when none). */
  reopenError: AppError | null
  // Wave C C1: saved reading history (versions) + partial/corrupt reporting.
  readings: readonly LoadedReading[]
  readingsIndexDamaged: boolean
  readingsPartialErrors: readonly ReadingLoadError[]
  onReopenReading: (descriptor: ReadingDescriptor) => void
  /** B9 (UX S5): delete one saved reading version (with confirmation in the UI). */
  onDeleteReading?: (descriptor: ReadingDescriptor) => void
  /** B9 (UX S5): erase everything saved in this browser (with confirmation). */
  onEraseAll?: () => void
  onReopenDocument: (descriptor: DocIndexDescriptor) => void
  onReopenLegacy: (hash: string) => void
  onDeleteDocument: (descriptor: DocIndexDescriptor) => void
  onDeleteLegacy: (hash: string) => void
  /** S9d: retained multi-document reviews (every entry validated). Undefined = not wired. */
  reviewListing?: ReviewListing | null
  onOpenReview?: (id: string) => void
  onDeleteReview?: (id: string) => void
  /** Why the last attempt to open a retained review was refused (LoadFailure), or null. */
  reviewOpenError?: string | null
  reviewNotice?: 'delete-failed' | 'erase-failed' | null
  onBack: () => void
  lang: Lang
  catalog: LocaleCatalog
  mainRef?: Ref<HTMLElement>
}

const MODE_KEY: Record<'import' | 'synthetic-demo', LocaleKey> = {
  import: 'reader.mode.import',
  'synthetic-demo': 'reader.mode.demo',
}

export function SavedCardsScreen({
  snapshots,
  indexDamaged,
  partialErrors,
  docRecords,
  docIndexDamaged,
  docPartialErrors,
  reopenError,
  readings,
  readingsIndexDamaged,
  readingsPartialErrors,
  onReopenReading,
  onDeleteReading,
  onEraseAll,
  onReopenDocument,
  onReopenLegacy,
  onDeleteDocument,
  onDeleteLegacy,
  reviewListing,
  onOpenReview,
  onDeleteReview,
  reviewOpenError,
  reviewNotice,
  onBack,
  lang,
  catalog,
  mainRef,
}: Props) {
  const totalCount = snapshots.length + docRecords.length
  const reviewCount = reviewListing ? reviewListing.entries.length + reviewListing.errors.length : 0
  const reviewProblem = reviewListing ? reviewListing.status !== 'ok' : false
  const anyDamaged = indexDamaged || docIndexDamaged
  const allPartial = [...partialErrors, ...docPartialErrors]
  const archiveGenuinelyEmpty =
    !anyDamaged &&
    totalCount === 0 &&
    allPartial.length === 0 &&
    readings.length === 0 &&
    !readingsIndexDamaged &&
    readingsPartialErrors.length === 0 &&
    reviewListing !== null &&
    (reviewListing === undefined ||
      (reviewListing.status === 'ok' && reviewListing.entries.length === 0 && reviewListing.errors.length === 0))
  // B9: two-step confirmation state — the id of the reading pending delete
  // confirmation, and whether the "erase everything" confirm is showing.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [confirmEraseAll, setConfirmEraseAll] = useState(false)
  const [confirmReviewId, setConfirmReviewId] = useState<string | null>(null)
  return (
    <main class="saved-cards-screen" aria-label={t(catalog, 'saved.aria.screen')} ref={mainRef} tabIndex={-1}>
      <AppHeader onHome={onBack} />
      <div class="saved-cards-topbar">
        <button class="btn btn--ghost btn--sm" onClick={onBack} aria-label={t(catalog, 'saved.btn.backAria')}>
          {t(catalog, 'saved.btn.back')}
        </button>
        <h2 class="saved-cards-title">{t(catalog, 'saved.title')}</h2>
      </div>

      {/* Reopen failure — surfaced here (where the user is), localized via code */}
      {reopenError && (
        <div class="alert alert--error" role="alert">
          <span class="alert__icon" aria-hidden="true">⚠</span>
          {resolveAppError(catalog, reopenError)}
        </div>
      )}

      {/* Honest damaged-index state — not silently empty (either generation) */}
      {anyDamaged && (
        <div class="alert alert--error" role="alert">
          <span class="alert__icon" aria-hidden="true">⚠</span>
          {t(catalog, 'saved.error.indexDamaged')}
        </div>
      )}

      {/* Partial corruption across both generations (not silently omitted) */}
      {allPartial.length > 0 && (
        <div class="alert alert--error" role="alert">
          <span class="alert__icon" aria-hidden="true">⚠</span>
          {allPartial.length === 1
            ? t(catalog, 'saved.error.partialSingle')
            : tNum(catalog, 'saved.error.partialMulti', allPartial.length)}
          {t(catalog, 'saved.error.partialSuffix')}
          <ul class="partial-errors-list" aria-label={t(catalog, 'saved.aria.damagedList')}>
            {allPartial.map((err) => (
              <li key={err.hash} class="partial-error-item">
                <code class="snapshot-hash" title={err.hash}>{err.hash.slice(0, 12)}…</code>
                {' — '}{resolveStorageError(catalog, err.errorCode)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {!anyDamaged && totalCount === 0 && allPartial.length === 0 && reviewCount === 0 && !reviewProblem && (
        <div class="empty-cards on-paper paper-card">
          {/* The empty-archive picture only when EVERY part of the combined archive was read and is empty:
              no damaged or unreadable index, no corrupt record, no saved reading, no retained review, and
              the retained-review listing has actually loaded. An unknown or damaged archive gets text only. */}
          {archiveGenuinelyEmpty && <StateFrame kind="saved-empty" />}
          <p>{t(catalog, 'saved.empty.none')}</p>
          <p class="empty-note">{t(catalog, 'saved.empty.hint')}</p>
        </div>
      )}

      {totalCount > 0 && (
        <ul class="cards-list" aria-label={tCount(catalog, 'saved.aria.cardsList', totalCount, lang)}>
          {/* schema-2 document records (import / synthetic-demo, validated reopen).
              The key is provenance-qualified, so a same-hash import and demo
              render as DISTINCT cards (both survive — Build014). */}
          {docRecords.map(({ snapshot: snap, descriptor }) => (
            <DocumentCard
              key={`doc:${descriptor.legacy ? 'legacy:' : ''}${snap.provenance}:${snap.fixtureLang ?? ''}:${snap.source.hash}`}
              snapshot={snap}
              descriptor={descriptor}
              onReopen={onReopenDocument}
              onDelete={onDeleteDocument}
              lang={lang}
              catalog={catalog}
            />
          ))}
          {/* schema-1 legacy pending records — shown accurately, never relabeled */}
          {snapshots.map((snap) => (
            <LegacyCard
              key={`legacy:${snap.source.hash}`}
              snapshot={snap}
              onReopen={onReopenLegacy}
              onDelete={onDeleteLegacy}
              lang={lang}
              catalog={catalog}
            />
          ))}
        </ul>
      )}

      {/* Wave C C1: saved readings history (versions). Corrupt entries are
          surfaced; a damaged index is reported (never silently empty). */}
      <section class="readings-section" aria-label={t(catalog, 'readings.title')}>
        <h3 class="readings-title">{t(catalog, 'readings.title')}</h3>
        {readingsIndexDamaged && (
          <div class="alert alert--error" role="alert">
            <span class="alert__icon" aria-hidden="true">⚠</span>
            {t(catalog, 'readings.indexDamaged')}
          </div>
        )}
        {readingsPartialErrors.length > 0 && (
          <div class="alert alert--error" role="alert">
            <span class="alert__icon" aria-hidden="true">⚠</span>
            {t(catalog, 'readings.partialCorrupt')}
            <ul class="partial-errors-list">
              {readingsPartialErrors.map((err) => (
                <li key={`${err.descriptor.hash}:${err.descriptor.version}`} class="partial-error-item">
                  <code class="snapshot-hash" title={err.descriptor.hash}>{err.descriptor.hash.slice(0, 12)}…</code>
                  {' v'}{err.descriptor.version}{' — '}{resolveReadingLoadError(catalog, err.errorCode)}
                </li>
              ))}
            </ul>
          </div>
        )}
        {readings.length === 0 && !readingsIndexDamaged && readingsPartialErrors.length === 0 && (
          <p class="readings-empty">{t(catalog, 'readings.empty')}</p>
        )}
        {readings.length > 0 && (
          <ul class="readings-list" aria-label={t(catalog, 'readings.title')}>
            {readings.map(({ descriptor, entry }) => (
              <li key={`${entry.provenance}:${entry.fixtureLang ?? ''}:${entry.sourceHash}:v${entry.version}`} class="reading-card on-paper paper-card">
                <div class="reading-card__header">
                  <h4 class="reading-card__label">{entry.label || t(catalog, 'saved.label.unnamed')}</h4>
                  <span class="reading-card__version">v{entry.version}</span>
                </div>
                <dl class="reading-card__meta">
                  <div><dt>{t(catalog, 'readings.savedAt')}</dt><dd>{new Date(entry.savedAt).toLocaleString(DATE_LOCALE[lang], { dateStyle: 'medium', timeStyle: 'short' })}</dd></div>
                  <div><dt>{t(catalog, 'readings.selected')}</dt><dd>{entry.selectedFindings.length.toLocaleString(DATE_LOCALE[lang])}</dd></div>
                  {/* 1.1: the saved model analysis's provenance kind, when the
                      reading was produced by the model path (live/replay/
                      reconstructed/synthetic). Honest — not "imported". */}
                  {entry.llmFindings?.provenance && (
                    <div><dt>{t(catalog, 'export.prov.kind')}</dt><dd>{t(catalog, `prov.kind.${entry.llmFindings.provenance.kind}` as LocaleKey)}</dd></div>
                  )}
                  <div><dt>{t(catalog, 'saved.meta.sha256')}</dt><dd class="snapshot-hash" title={entry.sourceHash}>{entry.sourceHash.slice(0, 12)}…</dd></div>
                </dl>
                <div class="reading-card__actions">
                  <button class="btn btn--primary btn--sm" onClick={() => onReopenReading(descriptor)}>
                    {t(catalog, 'readings.btn.reopen')}
                  </button>
                  {onDeleteReading && (() => {
                    const rid = `${entry.provenance}:${entry.fixtureLang ?? ''}:${entry.sourceHash}:v${entry.version}`
                    return confirmDeleteId === rid ? (
                      <span class="reading-card__confirm" role="group" aria-label={t(catalog, 'readings.delete.confirm')}>
                        <span class="reading-card__confirm-q">{t(catalog, 'readings.delete.confirm')}</span>
                        <button class="btn btn--danger btn--sm" onClick={() => { setConfirmDeleteId(null); onDeleteReading(descriptor) }}>
                          {t(catalog, 'readings.delete.yes')}
                        </button>
                        <button class="btn btn--ghost btn--sm" onClick={() => setConfirmDeleteId(null)}>
                          {t(catalog, 'readings.delete.no')}
                        </button>
                      </span>
                    ) : (
                      <button class="btn btn--ghost btn--sm" onClick={() => setConfirmDeleteId(rid)}>
                        {t(catalog, 'readings.btn.delete')}
                      </button>
                    )
                  })()}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* S9d: retained multi-document reviews. Validated on listing; unreadable / altered / un-indexed
          entries and a damaged index are reported, never shown as an empty archive. */}
      {reviewListing !== undefined && reviewListing !== null && (
        <section class="readings-section sv-reviews" aria-label={rt(lang, 'sv.heading')}>
          <h3 class="readings-title">{rt(lang, 'sv.heading')}</h3>
          {reviewListing.status === 'unavailable' && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span>
              {rt(lang, 'sv.unavailable')}
            </div>
          )}
          {reviewListing.status === 'index-damaged' && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span>
              {rt(lang, 'sv.indexDamaged')}
            </div>
          )}
          {reviewOpenError && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span>
              {rt(lang, 'sv.openError', { reason: rt(lang, `sv.err.${reviewOpenError}` as ReviewKey) })}
            </div>
          )}
          {reviewNotice && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span>
              {rt(lang, reviewNotice === 'delete-failed' ? 'sv.deleteFailed' : 'sv.eraseFailed')}
            </div>
          )}
          {reviewListing.errors.length > 0 && (
            <div class="alert alert--error" role="alert">
              <span class="alert__icon" aria-hidden="true">⚠</span>
              {rt(lang, 'sv.errors')}
              <ul class="partial-errors-list">
                {reviewListing.errors.map((err) => (
                  <li key={`${err.id}:${err.code}`} class="partial-error-item">
                    <code class="snapshot-hash" title={err.id}>{err.id.slice(0, 12)}…</code>
                    {' — '}{rt(lang, `sv.err.${err.code}` as ReviewKey)}
                    {onDeleteReview && (
                      <button class="btn btn--ghost btn--sm" onClick={() => onDeleteReview(err.id)}>{rt(lang, 'sv.delete')}</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {reviewListing.entries.length === 0 && reviewListing.status === 'ok' && reviewListing.errors.length === 0 && (
            <p class="readings-empty">{rt(lang, 'sv.empty')}</p>
          )}
          {reviewListing.entries.length > 0 && (
            <ul class="readings-list" aria-label={rt(lang, 'sv.heading')}>
              {reviewListing.entries.map((entry) => (
                <li key={entry.id} class="reading-card on-paper paper-card">
                  <div class="reading-card__header">
                    <h4 class="reading-card__label sv-title">{entry.titles.join(' · ')}</h4>
                  </div>
                  <dl class="reading-card__meta">
                    <div><dt>{rt(lang, 'sv.savedAt')}</dt><dd>{formatObservedTime(lang, entry.savedAt)}</dd></div>
                    <div><dt>{rt(lang, 'sv.observed')}</dt><dd>{rt(lang, `state.${entry.observedState}` as ReviewKey)}</dd></div>
                    <div><dt>{rt(lang, 'sv.revision')}</dt><dd>{entry.revision.toLocaleString(DATE_LOCALE[lang])}</dd></div>
                    <div>
                      <dt>{rt(lang, 'retained.sources')}</dt>
                      <dd>{rt(lang, 'sv.docs', { n: entry.documentCount })} · <span class="snapshot-hash" title={entry.jobId}>{entry.jobId.slice(0, 12)}…</span></dd>
                    </div>
                  </dl>
                  <div class="reading-card__actions">
                    {onOpenReview && (
                      <button class="btn btn--primary btn--sm" onClick={() => onOpenReview(entry.id)}>{rt(lang, 'sv.open')}</button>
                    )}
                    {onDeleteReview && (confirmReviewId === entry.id ? (
                      <span class="reading-card__confirm" role="group" aria-label={rt(lang, 'sv.delete.confirm')}>
                        <span class="reading-card__confirm-q">{rt(lang, 'sv.delete.confirm')}</span>
                        <button class="btn btn--danger btn--sm" onClick={() => { setConfirmReviewId(null); onDeleteReview(entry.id) }}>
                          {rt(lang, 'sv.delete.yes')}
                        </button>
                        <button class="btn btn--ghost btn--sm" onClick={() => setConfirmReviewId(null)}>{rt(lang, 'sv.delete.no')}</button>
                      </span>
                    ) : (
                      <button class="btn btn--ghost btn--sm" onClick={() => setConfirmReviewId(entry.id)}>{rt(lang, 'sv.delete')}</button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* B9 (UX S5): erase EVERYTHING saved in this browser, with confirmation.
          The bundled stimuli remain loadable afterwards. */}
      {onEraseAll && (
        <section class="saved-erase-all" aria-label={t(catalog, 'saved.eraseAll.title')}>
          {confirmEraseAll ? (
            <div class="saved-erase-all__confirm" role="group" aria-label={t(catalog, 'saved.eraseAll.confirm')}>
              <p class="saved-erase-all__q">{t(catalog, 'saved.eraseAll.confirm')}</p>
              <button class="btn btn--danger btn--sm" onClick={() => { setConfirmEraseAll(false); onEraseAll() }}>
                {t(catalog, 'saved.eraseAll.yes')}
              </button>
              <button class="btn btn--ghost btn--sm" onClick={() => setConfirmEraseAll(false)}>
                {t(catalog, 'saved.eraseAll.no')}
              </button>
            </div>
          ) : (
            <button class="btn btn--danger btn--sm" onClick={() => setConfirmEraseAll(true)}>
              {t(catalog, 'saved.eraseAll.btn')}
            </button>
          )}
        </section>
      )}
      <footer class="saved-cards-footer">
        <p class="saved-cards-note">{t(catalog, 'saved.footer.localOnly')}</p>
      </footer>
    </main>
  )
}

/** A schema-2 document record card (import or synthetic-demo). Reopen goes
 *  through the validated async path; the mode is shown honestly. */
function DocumentCard({
  snapshot,
  descriptor,
  onReopen,
  onDelete,
  lang,
  catalog,
}: {
  snapshot: HauntedDocumentSnapshot
  descriptor: DocIndexDescriptor
  onReopen: (descriptor: DocIndexDescriptor) => void
  onDelete: (descriptor: DocIndexDescriptor) => void
  lang: Lang
  catalog: LocaleCatalog
}) {
  const savedDate = new Date(snapshot.savedAt).toLocaleString(DATE_LOCALE[lang], { dateStyle: 'medium', timeStyle: 'short' })
  const capturedDate = new Date(snapshot.source.capturedAt).toLocaleString(DATE_LOCALE[lang], { dateStyle: 'medium', timeStyle: 'short' })
  const displayLabel = snapshot.source.label || t(catalog, 'saved.label.unnamed')
  const modeLabel = t(catalog, MODE_KEY[snapshot.provenance])

  return (
    <li class="snapshot-card on-paper paper-card">
      <div class="snapshot-card__header">
        <h3 class="snapshot-card__label">{displayLabel}</h3>
        <span class="snapshot-card__cls-status">{modeLabel}</span>
      </div>
      <dl class="snapshot-card__meta">
        <div>
          <dt>{t(catalog, 'saved.meta.ingested')}</dt>
          <dd>{capturedDate}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.savedAt')}</dt>
          <dd>{savedDate}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.clauses')}</dt>
          <dd>{snapshot.paragraphs.length.toLocaleString(DATE_LOCALE[lang])}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'reader.meta.mode')}</dt>
          <dd>{modeLabel}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.sha256')}</dt>
          <dd class="snapshot-hash" title={snapshot.source.hash}>{snapshot.source.hash.slice(0, 12)}…</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.appVersion')}</dt>
          <dd>{snapshot.appVersion}</dd>
        </div>
      </dl>
      <div class="snapshot-card__actions">
        <button class="btn btn--primary btn--sm" onClick={() => onReopen(descriptor)}>
          {t(catalog, 'saved.btn.open')}
        </button>
        <button
          class="btn btn--ghost btn--sm btn--danger"
          onClick={() => {
            if (confirm(tStr(catalog, 'saved.confirm.delete', displayLabel))) onDelete(descriptor)
          }}
          aria-label={tStr(catalog, 'saved.btn.deleteAria', displayLabel)}
        >
          {t(catalog, 'saved.btn.delete')}
        </button>
      </div>
    </li>
  )
}

/** A schema-1 legacy pending record. Shown accurately as pending; it is NEVER
 *  silently reclassified or upgraded. Reopen (Build014) opens the preserved
 *  literal read-only with every clause pending — no evaluation runs and the
 *  stored record is never mutated. */
function LegacyCard({
  snapshot,
  onReopen,
  onDelete,
  lang,
  catalog,
}: {
  snapshot: HauntedSnapshot
  onReopen: (hash: string) => void
  onDelete: (hash: string) => void
  lang: Lang
  catalog: LocaleCatalog
}) {
  const savedDate = new Date(snapshot.savedAt).toLocaleString(DATE_LOCALE[lang], { dateStyle: 'medium', timeStyle: 'short' })
  const capturedDate = new Date(snapshot.source.capturedAt).toLocaleString(DATE_LOCALE[lang], { dateStyle: 'medium', timeStyle: 'short' })
  const displayLabel = snapshot.source.label || t(catalog, 'saved.label.unnamed')

  return (
    <li class="snapshot-card on-paper paper-card">
      <div class="snapshot-card__header">
        <h3 class="snapshot-card__label">{displayLabel}</h3>
        <span class="snapshot-card__cls-status">{t(catalog, 'reader.mode.legacy')}</span>
      </div>
      <dl class="snapshot-card__meta">
        <div>
          <dt>{t(catalog, 'saved.meta.ingested')}</dt>
          <dd>{capturedDate}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.savedAt')}</dt>
          <dd>{savedDate}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.clauses')}</dt>
          <dd>{snapshot.paragraphs.length.toLocaleString(DATE_LOCALE[lang])}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.classification')}</dt>
          <dd>{t(catalog, 'saved.cls.pending')}</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.sha256')}</dt>
          <dd class="snapshot-hash" title={snapshot.source.hash}>{snapshot.source.hash.slice(0, 12)}…</dd>
        </div>
        <div>
          <dt>{t(catalog, 'saved.meta.appVersion')}</dt>
          <dd>{snapshot.appVersion}</dd>
        </div>
      </dl>
      <div class="snapshot-card__actions">
        <button class="btn btn--primary btn--sm" onClick={() => onReopen(snapshot.source.hash)}>
          {t(catalog, 'saved.btn.open')}
        </button>
        <button
          class="btn btn--ghost btn--sm btn--danger"
          onClick={() => {
            if (confirm(tStr(catalog, 'saved.confirm.delete', displayLabel))) onDelete(snapshot.source.hash)
          }}
          aria-label={tStr(catalog, 'saved.btn.deleteAria', displayLabel)}
        >
          {t(catalog, 'saved.btn.delete')}
        </button>
      </div>
    </li>
  )
}
