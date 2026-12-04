/**
 * ReviewFullReader — K15 S10a: the complete retained original, as one continuous readable document.
 *
 * What this renders is the WHOLE canonical source text of the envelope this screen already holds (live or
 * offline saved copy): not an excerpt, not selected paragraphs, not text rebuilt from quotes. The text of
 * the source region round-trips exactly to the retained UTF-16 text: partitionSource() splits it into
 * contiguous segments (each character once, even where support and counter-evidence spans overlap) and
 * the only things added are wrapper elements; no label, marker or generated text is placed inside it.
 *
 * Highlights come only from spans that checkSpan() verified (id, version, hash, offsets, literal) in
 * review-evidence.ts. The target the person opened is re-verified here against the envelope being
 * rendered now; a target that no longer verifies is reported as such and highlights nothing. No quote is
 * ever searched for or given invented offsets. Contract text is rendered as text nodes only (no HTML).
 *
 * Reading never changes anything: no model call, no job action, no network, no save. Focus and scrolling
 * move only on an actual navigation (state.seq changes: open, or go to a quote), never on a poll or a
 * language switch, and switching documents keeps each document's reading position.
 *
 * S10b adds a literal search (case/accent-insensitive, never regex/fuzzy/semantic; see lib/review-search)
 * and a tour of the verified quotes. Search hits are an extra highlight over the SAME text (the segments
 * still cover every source character once). Typing in the search box never moves focus or scroll; Enter,
 * previous and next do. The query, scope and navigation are local state only.
 */

import { Fragment } from 'preact'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import { sha256Hex } from '../lib/hash'
import { scrollIntoViewRM } from '../lib/reduced-motion'
import { CitationTab, CueFlag, useFlagTop } from './SourceCue'
import { rt, type ReviewKey } from '../lib/review-locale'
import { documentOriginalStatus } from '../lib/review-original'
import { ol } from '../lib/review-original-locale'
import {
  buildReviewView,
  checkSourceReadable,
  collectSourceMarks,
  marksForDocument,
  partitionSource,
  previewLiteral,
  recheckReaderTarget,
  shortVersion,
  type ReaderAction,
  type ReaderNavigationEvent,
  type ReaderState,
  type ReaderTarget,
  type SourceInterval,
  type SourceMark,
} from '../lib/review-evidence'
import type { ReviewEnvelope } from '../lib/review-types'
import {
  buildSearchIndex,
  buildTourSteps,
  countUnlocatedCitations,
  decodeScope,
  encodeScope,
  MAX_SEARCH_HITS,
  readerTargetForStep,
  searchSources,
  stepHit,
  stepTour,
  tourPosition,
  type SearchIndex,
  type SearchScope,
  type SearchSource,
} from '../lib/review-search'

const TARGET_KEY = '__target__'
const HIT_KEY = '__hit__'
const HIT_CURRENT_KEY = '__hitcur__'
const MAX_LISTED_CITATIONS = 200

type Integrity = 'checking' | 'ok' | 'mismatch' | 'unchecked'

interface Props {
  envelope: ReviewEnvelope
  state: ReaderState
  lang: Lang
  onAction: (action: ReaderAction) => void
  /** Optional navigation events (for later search / tour / progress). Reporting them changes nothing. */
  onEvent?: (event: ReaderNavigationEvent) => void
}

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

export function ReviewFullReader({ envelope, state, lang, onAction, onEvent }: Props) {
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const docs = envelope.input.dossier.documents
  const doc = docs.find((d) => d.id === state.documentId)
  const docKey = doc ? `${doc.id}\u0000${doc.hash}` : `missing\u0000${state.documentId}`

  const view = useMemo(() => buildReviewView(envelope), [envelope])
  const allMarks = useMemo(() => collectSourceMarks(view), [view])
  const docMarks = useMemo(() => (doc ? marksForDocument(allMarks, doc.id) : []), [allMarks, doc])

  const readable = checkSourceReadable(doc)

  // Re-check the retained text against its recorded SHA-256 in this browser.
  // The result is scoped to the exact document id, version, hash and text it was computed for, so an
  // older async result can never authorize a different or changed source.
  const [integrity, setIntegrity] = useState<{ key: string; value: Integrity }>({ key: '', value: 'checking' })
  const docText = doc ? doc.text : ''
  const docHash = doc ? doc.hash : ''
  const docVersion = doc ? doc.version : ''
  const integrityKey = doc ? `${doc.id}\u0000${docVersion}\u0000${docHash}\u0000${docText}` : 'missing'
  const canCheck = readable.status === 'readable'
  useEffect(() => {
    if (!canCheck) return undefined
    let live = true
    sha256Hex(docText).then(
      (h) => {
        if (live) setIntegrity({ key: integrityKey, value: h === docHash ? 'ok' : 'mismatch' })
      },
      () => {
        if (live) setIntegrity({ key: integrityKey, value: 'unchecked' })
      },
    )
    return () => {
      live = false
    }
  }, [canCheck, integrityKey, docText, docHash])
  const integrityNow: Integrity = integrity.key === integrityKey ? integrity.value : 'checking'
  const verified = canCheck && integrityNow === 'ok'

  const unavailableReason: ReviewKey | null =
    doc === undefined
      ? 'fr.unavailable.unknown-document'
      : readable.status === 'unavailable'
        ? (`fr.unavailable.${readable.reason}` as ReviewKey)
        : integrityNow === 'mismatch'
          ? 'fr.unavailable.hash-mismatch'
          : null

  // The target: re-verified against THIS envelope; only a verified target of the shown document is highlighted.
  const target: ReaderTarget | null = state.target
  const targetCheck = target !== null ? recheckReaderTarget(target, docs) : null
  const targetValid = targetCheck !== null && targetCheck.status === 'verified'
  const targetHere = verified && targetValid && target !== null && doc !== undefined && target.documentId === doc.id
  const targetDoc = targetValid && target !== null ? docs.find((d) => d.id === target.documentId) : undefined

  const roleOf = useMemo(() => {
    const m = new Map<string, SourceMark['role']>()
    for (const k of docMarks) m.set(k.key, k.role)
    return m
  }, [docMarks])

  // ── S10b: literal search and the verified-citation tour (local UI state only: no model, no job, no network,
  // no save; changing language, query or scope never starts or resumes anything).
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<SearchScope | null>(() => ({ kind: 'document', documentId: state.documentId }))
  const [toolsOpen, setToolsOpen] = useState(false)
  const [hitNav, setHitNav] = useState<{ n: number; index: number } | null>(null)
  const hitCounter = useRef(0)
  const indexCache = useRef(new Map<string, { text: string; index: SearchIndex }>())
  const searchSrc = useMemo<SearchSource[]>(
    () =>
      docs.map((d) => {
        const readableDoc = checkSourceReadable(d).status === 'readable'
        const isShown = doc !== undefined && d.id === doc.id
        // The shown document is searched only once its fingerprint was rechecked; the others by their retained text.
        return { id: d.id, text: readableDoc && (!isShown || verified) ? d.text : null }
      }),
    [docs, doc, verified],
  )
  const search = useMemo(
    () =>
      searchSources(searchSrc, scope, query, {
        getIndex: (id, text) => {
          const cached = indexCache.current.get(id)
          if (cached !== undefined && cached.text === text) return cached.index
          const index = buildSearchIndex(text)
          indexCache.current.set(id, { text, index })
          return index
        },
      }),
    [searchSrc, scope, query],
  )
  const docHits = useMemo(
    () => (doc !== undefined && search.status === 'results' ? search.hits.filter((h) => h.documentId === doc.id) : []),
    [search, doc],
  )
  const currentHit = hitNav !== null && search.status === 'results' ? (search.hits[hitNav.index] ?? null) : null
  const currentHere = currentHit !== null && doc !== undefined && currentHit.documentId === doc.id ? currentHit : null

  const tour = useMemo(
    () => ({ steps: buildTourSteps(allMarks, docs.map((d) => d.id)), unlocated: countUnlocatedCitations(view) }),
    [allMarks, docs, view],
  )
  const lastTourKey = useRef<string | null>(null)
  const tourPos = targetValid && target !== null ? tourPosition(tour.steps, target, lastTourKey.current) : null

  const segments = useMemo(() => {
    if (unavailableReason !== null || doc === undefined || !verified) return []
    const intervals: SourceInterval[] = docMarks.map((k) => ({ key: k.key, start: k.start, end: k.end }))
    if (targetHere && target !== null) intervals.push({ key: TARGET_KEY, start: target.start, end: target.end })
    // S10b: search hits are only an extra highlight over the same text; they never alter or replace it.
    for (const h of docHits) intervals.push({ key: HIT_KEY, start: h.start, end: h.end })
    if (currentHere !== null) intervals.push({ key: HIT_CURRENT_KEY, start: currentHere.start, end: currentHere.end })
    return partitionSource(doc.text, intervals)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unavailableReason, doc, docMarks, verified, targetHere, target ? target.start : -1, target ? target.end : -1, docHits, currentHere ? currentHere.start : -1, currentHere ? currentHere.end : -1])

  const firstTargetIndex = targetHere ? segments.findIndex((s) => s.keys.includes(TARGET_KEY)) : -1
  const firstHitIndex = currentHere !== null ? segments.findIndex((s) => s.keys.includes(HIT_CURRENT_KEY)) : -1

  const headingRef = useRef<HTMLHeadingElement>(null)
  const targetRef = useRef<HTMLElement | null>(null)
  const hitRef = useRef<HTMLElement | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const positions = useRef(new Map<string, number>())
  const showingText = unavailableReason === null

  // Margin tab: where the cited line starts, measured against the page that holds the (untouched) source text.
  const pageRef = useRef<HTMLDivElement>(null)
  const flagTop = useFlagTop(targetRef, pageRef, targetHere, `${state.seq}:${firstTargetIndex}:${segments.length}`)
  const closeReader = (): void => {
    if (onEvent) onEvent({ type: 'closed', returnKey: state.returnKey })
    onAction({ type: 'close' })
  }

  // S10b: moving through search hits. Search hits are text matches, not verified findings. A navigation
  // (Enter, previous, next) scrolls to the hit and moves focus to it; typing never does. A hit in another
  // document first selects that document (local state only) and is then reached once its text is verified.
  const handledHit = useRef(0)
  useEffect(() => {
    if (hitNav === null || handledHit.current === hitNav.n) return
    if (search.status !== 'results') {
      handledHit.current = hitNav.n
      return
    }
    const hit = search.hits[hitNav.index]
    if (hit === undefined) {
      handledHit.current = hitNav.n
      return
    }
    if (doc === undefined || hit.documentId !== doc.id) return
    if (!verified) return
    const el = hitRef.current
    if (el === null) return
    handledHit.current = hitNav.n
    scrollIntoViewRM(el)
    el.focus({ preventScroll: true })
  }, [hitNav, search, doc, verified, segments])

  const goHit = (direction: 1 | -1): void => {
    if (search.status !== 'results' || search.hits.length === 0) return
    const index = stepHit(search.hits.length, hitNav !== null && hitNav.index < search.hits.length ? hitNav.index : null, direction)
    if (index === null) return
    const hit = search.hits[index]
    if (hit === undefined) return
    hitCounter.current += 1
    setHitNav({ n: hitCounter.current, index })
    if (doc === undefined || hit.documentId !== doc.id) {
      if (onEvent) onEvent({ type: 'document-selected', documentId: hit.documentId })
      onAction({ type: 'select', documentId: hit.documentId })
    }
  }

  // S10b: the tour of verified quotes. Goes through the same navigation as "go to this quote" (focus and
  // scroll to the verified target); only quotes that verified have a step.
  const goTour = (direction: 1 | -1): void => {
    const next = stepTour(tour.steps, tourPos, direction)
    if (next === null) return
    const step = tour.steps[next]
    if (step === undefined) return
    const t = readerTargetForStep(step, docs, state.returnKey)
    if (t === null) return
    lastTourKey.current = step.key
    onAction({ type: 'goto', target: t })
  }

  // Each document keeps its own reading position while the reader is open.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!showingText || el === null) return
    const saved = positions.current.get(docKey)
    el.scrollTop = saved !== undefined ? saved : 0
  }, [docKey, showingText])

  // Focus and scrolling follow an actual navigation only. A navigation (state.seq) is consumed exactly once:
  // an explicit target waits until its current source is verified, then is focused once. Hashing state,
  // polls, language switches and unrelated renders never repeat it.
  // The document shown when a navigation was first seen is its source. If the selection later moves away
  // from that source before the navigation is handled, the intent is obsolete: it is consumed without
  // scrolling, focusing or emitting target-focused (selecting a document is not a new navigation).
  const handledSeq = useRef<number | null>(null)
  const originRef = useRef<{ seq: number; docId: string | null } | null>(null)
  const shownDocId = doc !== undefined ? doc.id : null
  useEffect(() => {
    if (handledSeq.current === state.seq) return
    if (originRef.current === null || originRef.current.seq !== state.seq) {
      originRef.current = { seq: state.seq, docId: shownDocId }
    } else if (originRef.current.docId !== shownDocId) {
      handledSeq.current = state.seq
      return
    }
    const el = targetRef.current
    if (el !== null && targetHere && target !== null) {
      handledSeq.current = state.seq
      scrollIntoViewRM(el)
      el.focus({ preventScroll: true })
      if (onEvent) onEvent({ type: 'target-focused', documentId: target.documentId, start: target.start, end: target.end })
      return
    }
    // A requested target that could still verify (source being checked) stays pending.
    const pending = target !== null && targetValid && doc !== undefined && target.documentId === doc.id && canCheck && integrityNow === 'checking'
    if (pending) return
    handledSeq.current = state.seq
    if (headingRef.current !== null) headingRef.current.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.seq, integrityNow, targetHere, showingText, shownDocId])

  const gotoMark = (m: SourceMark): void => {
    if (doc === undefined) return
    onAction({
      type: 'goto',
      target: {
        documentId: doc.id,
        version: doc.version,
        hash: doc.hash,
        start: m.start,
        end: m.end,
        literal: doc.text.slice(m.start, m.end),
        role: m.role,
        navKey: state.returnKey,
      },
    })
  }

  const prov = doc !== undefined && isObj(doc.provenance) && typeof doc.provenance.sourceKind === 'string' ? doc.provenance.sourceKind : null
  const listed = docMarks.slice(0, MAX_LISTED_CITATIONS)

  // Status text of the search (S10b). Empty query, unavailable and a genuine zero are three different things.
  const titleOf = (id: string): string => {
    const d = docs.find((x) => x.id === id)
    return d !== undefined ? d.title : id
  }
  let searchLine = ''
  const searchExtra: string[] = []
  if (search.status === 'unavailable') {
    searchLine = rt(lang, `fr.search.unavailable.${search.reason}` as ReviewKey)
  } else if (search.status === 'empty-query') {
    searchLine = rt(lang, 'fr.search.hint')
  } else {
    const missing = search.unavailableSources.map(titleOf).join(', ')
    if (search.hits.length === 0) {
      searchLine = search.complete ? rt(lang, 'fr.search.zero') : rt(lang, 'fr.search.zeroIncomplete', { titles: missing })
    } else {
      const cur = hitNav !== null ? search.hits[hitNav.index] : undefined
      searchLine =
        cur !== undefined && hitNav !== null
          ? rt(lang, 'fr.search.position', {
              i: hitNav.index + 1,
              n: search.hits.length,
              title: titleOf(cur.documentId),
              start: cur.start.toLocaleString(numberLocale),
              end: cur.end.toLocaleString(numberLocale),
            })
          : rt(lang, 'fr.search.count', { n: search.hits.length, d: search.perDocument.filter((p) => p.count > 0).length })
      if (!search.complete) searchExtra.push(rt(lang, 'fr.search.partial', { titles: missing }))
    }
    if (search.truncated) searchExtra.push(rt(lang, 'fr.search.truncated', { n: MAX_SEARCH_HITS }))
  }
  const canStepHits = search.status === 'results' && search.hits.length > 0

  return (
    <div class="fr-room" data-art-role="ht-room-backdrop" data-rv-lit={targetHere ? 'true' : 'false'}>
    <section
      class="review-card fr-root"
      aria-labelledby="fr-heading"
      data-fr-reader=""
      onKeyDown={(e) => {
        // Escape leaves the reader exactly like the Back button (focus then returns to the control that opened it).
        if ((e as KeyboardEvent).key !== 'Escape' || (e as KeyboardEvent).defaultPrevented) return
        e.preventDefault()
        if (onEvent) onEvent({ type: 'closed', returnKey: state.returnKey })
        onAction({ type: 'close' })
      }}
    >
      <div class="fr-bar">
        <button
          type="button"
          class="btn btn--secondary btn--sm"
          onClick={() => {
            if (onEvent) onEvent({ type: 'closed', returnKey: state.returnKey })
            onAction({ type: 'close' })
          }}
        >
          {rt(lang, 'fr.close')}
        </button>
        <h2 id="fr-heading" class="review-h2" tabIndex={-1} ref={headingRef}>{rt(lang, 'fr.heading')}</h2>
      </div>
      {doc !== undefined && (
        <p class="fr-title">
          <strong class="review-literal">{doc.title}</strong>{' '}
          <span class="note">
            ({rt(lang, 'retained.version')}: <span class="review-literal">{shortVersion(doc.version, doc.hash)}</span>)
          </span>
        </p>
      )}

      {docs.length > 1 && (
        <p class="fr-selector">
          <label for="fr-doc-select">{rt(lang, 'fr.select')}</label>{' '}
          <select
            id="fr-doc-select"
            class="fr-select"
            value={state.documentId}
            onChange={(e) => {
              const id = (e.currentTarget as HTMLSelectElement).value
              if (id === state.documentId) return
              if (onEvent) onEvent({ type: 'document-selected', documentId: id })
              onAction({ type: 'select', documentId: id })
            }}
          >
            {docs.map((d) => (
              <option key={d.id} value={d.id}>{`${d.title} (${shortVersion(d.version, d.hash)})`}</option>
            ))}
          </select>
        </p>
      )}

      <p class="note fr-note" role="note">{rt(lang, 'fr.note')}</p>
      {doc !== undefined && documentOriginalStatus(doc).kind !== 'none' && (
        <p class="note fr-note" role="note">{ol(lang, 'fr.extractedNote')}</p>
      )}

      {target !== null && targetCheck !== null && !targetValid && (
        <p class="note ev-warning" role="note">{rt(lang, 'fr.target.stale')}</p>
      )}
      {targetValid && target !== null && doc !== undefined && target.documentId !== doc.id && targetDoc !== undefined && (
        <p class="note" role="note">{rt(lang, 'fr.target.elsewhere', { title: targetDoc.title })}</p>
      )}
      {targetHere && target !== null && (
        <p class="note" role="status">
          {rt(lang, 'fr.target.current', { start: target.start.toLocaleString(numberLocale), end: target.end.toLocaleString(numberLocale) })}
        </p>
      )}
      {targetHere && target !== null && doc !== undefined && (
        <CitationTab
          lang={lang}
          sourceLabel={`${rt(lang, 'ev.span.source')}: ${doc.title}`}
          versionLabel={`${rt(lang, 'ev.span.version')}: ${shortVersion(doc.version, doc.hash)}`}
          start={target.start}
          end={target.end}
          role={target.role ?? null}
          onBack={closeReader}
        />
      )}

      <details
        class="fr-tools-box"
        open={toolsOpen}
        onToggle={(e) => setToolsOpen((e.currentTarget as HTMLDetailsElement).open)}
      >
      <summary class="fr-tools-summary">{rt(lang, 'fr.search.heading')} · {rt(lang, 'fr.tour.heading')}</summary>
      <section class="fr-tools" aria-label={rt(lang, 'fr.search.heading')}>
        <div class="fr-search" role="search">
          <h3 class="review-h3">{rt(lang, 'fr.search.heading')}</h3>
          <div class="fr-search__row">
            <label for="fr-search-input">{rt(lang, 'fr.search.label')}</label>
            <input
              id="fr-search-input"
              class="fr-search__input"
              type="search"
              value={query}
              autoComplete="off"
              spellcheck={false}
              onInput={(e) => {
                setQuery((e.currentTarget as HTMLInputElement).value)
                setHitNav(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  goHit(e.shiftKey ? -1 : 1)
                }
              }}
            />
          </div>
          <div class="fr-search__row">
            <label for="fr-search-scope">{rt(lang, 'fr.search.scope')}</label>
            <select
              id="fr-search-scope"
              class="fr-select"
              value={encodeScope(scope)}
              onChange={(e) => {
                setScope(decodeScope((e.currentTarget as HTMLSelectElement).value))
                setHitNav(null)
              }}
            >
              {scope === null && <option value="">{rt(lang, 'fr.search.scope.choose')}</option>}
              {docs.map((d) => (
                <option key={d.id} value={`doc:${d.id}`}>{d.title}</option>
              ))}
              {docs.length > 1 && <option value="all">{rt(lang, 'fr.search.scope.all')}</option>}
              {scope !== null && scope.kind === 'document' && !docs.some((d) => d.id === scope.documentId) && (
                <option value={`doc:${scope.documentId}`}>{scope.documentId}</option>
              )}
            </select>
          </div>
          <div class="review-actions">
            <button type="button" class="btn btn--secondary btn--sm" disabled={!canStepHits} onClick={() => goHit(-1)}>
              {rt(lang, 'fr.search.prev')}
            </button>
            <button type="button" class="btn btn--secondary btn--sm" disabled={!canStepHits} onClick={() => goHit(1)}>
              {rt(lang, 'fr.search.next')}
            </button>
          </div>
          <p class="note fr-search__status" role="status" aria-live="polite">{searchLine}</p>
          {searchExtra.map((line, i) => (
            <p key={i} class="note">{line}</p>
          ))}
          <p class="note">{rt(lang, 'fr.search.note')}</p>
        </div>

        <div class="fr-tour">
          <h3 class="review-h3">{rt(lang, 'fr.tour.heading')}</h3>
          <p class="note">{rt(lang, 'fr.tour.note')}</p>
          {tour.steps.length === 0 ? (
            <p class="note">{rt(lang, 'fr.tour.none')}</p>
          ) : (
            <Fragment>
              <div class="review-actions">
                <button
                  type="button"
                  class="btn btn--secondary btn--sm"
                  disabled={tourPos !== null && tourPos <= 0}
                  onClick={() => goTour(-1)}
                >
                  {rt(lang, 'fr.tour.prev')}
                </button>
                <button
                  type="button"
                  class="btn btn--secondary btn--sm"
                  disabled={tourPos !== null && tourPos >= tour.steps.length - 1}
                  onClick={() => goTour(1)}
                >
                  {rt(lang, 'fr.tour.next')}
                </button>
              </div>
              <p class="note" role="status" aria-live="polite">
                {tourPos !== null
                  ? rt(lang, 'fr.tour.position', { i: tourPos + 1, n: tour.steps.length })
                  : rt(lang, 'fr.tour.ready', { n: tour.steps.length })}
              </p>
            </Fragment>
          )}
          {tour.unlocated > 0 && <p class="note">{rt(lang, 'fr.tour.unlocated', { n: tour.unlocated })}</p>}
        </div>
      </section>
      </details>

      {readable.status === 'readable' && !verified && integrityNow !== 'mismatch' && (
        <p class="note" role="note">
          {integrityNow === 'unchecked' ? rt(lang, 'fr.integrity.unchecked') : rt(lang, 'fr.integrity.checking')}
        </p>
      )}

      {unavailableReason !== null ? (
        <div class="fr-unavailable" role="note">
          <p><strong>{rt(lang, 'fr.unavailable.heading')}</strong></p>
          <p>{rt(lang, unavailableReason)}</p>
        </div>
      ) : (
        doc !== undefined && (
          <div
            class="fr-scroll"
            ref={scrollRef}
            tabIndex={0}
            role="region"
            aria-label={rt(lang, 'fr.textLabel', { title: doc.title })}
            onScroll={(e) => {
              positions.current.set(docKey, (e.currentTarget as HTMLDivElement).scrollTop)
            }}
          >
            <div class="fr-page" ref={pageRef}>
            <div class="fr-text" data-fr-source={doc.id}>
              {verified
                ? segments.map((seg, i) => {
                if (seg.keys.length === 0) return seg.text
                let support = false
                let counter = false
                let current = false
                let hit = false
                let hitCur = false
                for (const k of seg.keys) {
                  if (k === TARGET_KEY) current = true
                  else if (k === HIT_KEY) hit = true
                  else if (k === HIT_CURRENT_KEY) hitCur = true
                  else if (roleOf.get(k) === 'support') support = true
                  else if (roleOf.get(k) === 'counter') counter = true
                }
                const cls = `fr-seg${support ? ' fr-seg--support' : ''}${counter ? ' fr-seg--counter' : ''}${current ? ' fr-seg--current' : ''}${hit || hitCur ? ' fr-seg--hit' : ''}${hitCur ? ' fr-seg--hit-current' : ''}`
                const isFirstTarget = i === firstTargetIndex
                const isFirstHit = i === firstHitIndex
                if (isFirstTarget || isFirstHit) {
                  return (
                    <mark
                      key={seg.start}
                      class={cls}
                      data-fr-start={seg.start}
                      data-fr-target={isFirstTarget ? '' : undefined}
                      data-fr-hit-current={isFirstHit ? '' : undefined}
                      aria-current={isFirstHit ? 'true' : undefined}
                      tabIndex={-1}
                      ref={(el: HTMLElement | null) => {
                        if (isFirstTarget) targetRef.current = el
                        if (isFirstHit) hitRef.current = el
                      }}
                      onKeyDown={
                        isFirstHit
                          ? (e: KeyboardEvent) => {
                              if (e.key === 'Enter') {
                                e.preventDefault()
                                goHit(e.shiftKey ? -1 : 1)
                              }
                            }
                          : undefined
                      }
                    >
                      {seg.text}
                    </mark>
                  )
                }
                return <mark key={seg.start} class={cls} data-fr-start={seg.start}>{seg.text}</mark>
                })
                : doc.text}
            </div>
            {targetHere && flagTop !== null && <CueFlag key={state.seq} top={flagTop} />}
            </div>
          </div>
        )
      )}

      {unavailableReason === null && doc !== undefined && verified && (
        <section class="fr-citations" aria-labelledby="fr-citations-title">
          <h3 id="fr-citations-title" class="review-h3">{rt(lang, 'fr.citations.heading')}</h3>
          {listed.length === 0 ? (
            <p class="note">{rt(lang, 'fr.citations.none')}</p>
          ) : (
            <Fragment>
              <p class="note">{rt(lang, 'fr.legend')}</p>
              <ul class="fr-citation-list">
                {listed.map((m) => (
                  <li key={m.key} class="fr-citation">
                    <button type="button" class="btn btn--ghost btn--sm fr-citation__btn" data-fr-nav={m.key} onClick={() => gotoMark(m)}>
                      <span class="fr-citation__label">
                        {rt(lang, 'fr.citation.item', {
                          role: rt(lang, m.role === 'support' ? 'fr.role.support' : 'fr.role.counter'),
                          start: m.start.toLocaleString(numberLocale),
                          end: m.end.toLocaleString(numberLocale),
                        })}
                      </span>{' '}
                      <span class="review-literal fr-citation__preview">{previewLiteral(doc.text.slice(m.start, m.end))}</span>
                    </button>
                  </li>
                ))}
              </ul>
              {docMarks.length > listed.length && <p class="note">{rt(lang, 'fr.citations.more', { n: listed.length })}</p>}
            </Fragment>
          )}
        </section>
      )}

      {doc !== undefined && (
        <details class="ev-more fr-details">
          <summary>{rt(lang, 'fr.details')}</summary>
          <p class="note">{rt(lang, 'retained.version')}: <span class="review-literal">{doc.version}</span> · {rt(lang, 'retained.length')}: {doc.length.toLocaleString(numberLocale)}</p>
          <p class="note">{rt(lang, 'retained.hash')}: <code class="review-hash">{doc.hash}</code></p>
          <p class="note"><code class="review-hash">{doc.id}</code></p>
          {prov !== null && <p class="note">{rt(lang, 'retained.provenance')}: {prov}</p>}
          <p class="note">{rt(lang, 'fr.layoutNote')}</p>
          {readable.status === 'readable' && integrityNow !== 'mismatch' && (
            <p class="note">
              {integrityNow === 'checking'
                ? rt(lang, 'fr.integrity.checking')
                : integrityNow === 'ok'
                  ? rt(lang, 'fr.integrity.ok')
                  : integrityNow === 'unchecked'
                    ? rt(lang, 'fr.integrity.unchecked')
                    : ''}
            </p>
          )}
        </details>
      )}
    </section>
    </div>
  )
}
