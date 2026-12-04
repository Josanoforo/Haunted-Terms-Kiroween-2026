/**
 * LocalReadPanel — shows a LocalRead (browser-local first pass over the included sources).
 *
 * Presentation only. Contract text is rendered as text nodes, exactly as stored; only the labels and
 * the per-paragraph context sentence follow the interface language. To keep long contracts usable:
 * topic groups are collapsible and mostly closed by default, and a passage's full text is rendered
 * only while that passage is expanded, so a paragraph that belongs to several topics is never
 * duplicated in the page unless the reader opens it in each place.
 */

import { useMemo, useState } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import type { LocalRead, LocalReadGroup, LocalReadPassage } from '../lib/local-read'
import { clockOccurrences, compareClockRanges, formatClock, type ClockOccurrence } from '../lib/clock-ranges'
import { lr, markLabel, topicLabel } from '../lib/local-read-locale'
import { orderByPurpose, priorityPassages, renewalInterest } from '../lib/local-read-purpose'
import { findLocalRelations } from '../lib/local-relations'
import { findLocalWindows } from '../lib/local-window'
import { LocalReadCoverage } from './LocalReadCoverage'
import { RelationsPanel } from './RelationsPanel'
import { LocalAmendmentsPanel } from './LocalAmendmentsPanel'
import { WindowsPanel } from './WindowsPanel'
import { StartSchedulePanel } from './StartSchedulePanel'
import { StartEndDutiesPanel } from './StartEndDutiesPanel'
import { LocalExceptionPanel } from './LocalExceptionPanel'
import { LocalOriginalContext, LocalSourceViewer, OpenInOriginalButton, type LocalSourceView, type OriginalRequest } from './LocalSourceViewer'

interface Props {
  read: LocalRead
  lang: Lang
  /** Optional intended-use text (untrusted user data); only affects display order. */
  intent?: string
  /** The exact canonical source texts this read was built from; enables "Open in original". */
  sources?: readonly LocalSourceView[]
}

/** A group opens by default only when it is the first non-empty one and short enough to skim. */
const DEFAULT_OPEN_MAX = 5

function defaultOpen(read: LocalRead): Record<string, boolean> {
  const first = read.groups.find((g) => g.passages.length > 0)
  return first && first.passages.length <= DEFAULT_OPEN_MAX ? { [first.topic]: true } : {}
}

function previewOf(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length > 140 ? `${flat.slice(0, 140)}…` : flat
}

function versionText(lang: Lang, p: { version: string; versionIsFingerprint: boolean }): string {
  if (p.version === '') return lr(lang, 'lr.version.none')
  return `${p.versionIsFingerprint ? lr(lang, 'lr.version.fingerprint') : lr(lang, 'lr.version')}: ${p.version}`
}

function citeOf(p: LocalReadPassage, lang: Lang, numberLocale: string): string {
  const fmt = (n: number): string => n.toLocaleString(numberLocale)
  return p.version === ''
    ? lr(lang, 'lr.passage.citeLineNoVersion', {
        title: p.docTitle,
        versionLabel: lr(lang, 'lr.version.none'),
        number: p.number,
        total: p.total,
        start: fmt(p.start),
        end: fmt(p.end),
      })
    : lr(lang, 'lr.passage.citeLine', {
        title: p.docTitle,
        versionLabel: p.versionIsFingerprint ? lr(lang, 'lr.version.fingerprint') : lr(lang, 'lr.version'),
        version: p.version,
        number: p.number,
        total: p.total,
        start: fmt(p.start),
        end: fmt(p.end),
      })
}

function Passage({ p, group, lang, numberLocale }: { p: LocalReadPassage; group: LocalReadGroup['topic']; lang: Lang; numberLocale: string }) {
  const [open, setOpen] = useState(false)
  const topics = p.topics.map((t) => topicLabel(lang, t)).join(', ')
  const others = p.topics.filter((t) => t !== group).map((t) => topicLabel(lang, t)).join(', ')
  const cite = citeOf(p, lang, numberLocale)
  return (
    <details class="local-read__passage" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span class="review-literal">{p.docTitle}</span>
        {' · '}
        {p.wholeSource ? lr(lang, 'lr.passage.whole') : `${p.number}/${p.total}`}
        {' — '}
        <span class="review-literal">{previewOf(p.text)}</span>
        <span class="vh"> ({lr(lang, 'lr.passage.show')})</span>
      </summary>
      {open && (
        <div class="local-read__body">
          <p class="note">
            <strong>{lr(lang, 'lr.passage.cite')}.</strong> {cite}
          </p>
          <blockquote class="review-literal local-read__text" style="white-space:pre-wrap;overflow-wrap:anywhere">
            {p.text}
          </blockquote>
          <OpenInOriginalButton docId={p.docId} start={p.start} end={p.end} literal={p.text} topic={group} lang={lang} numberLocale={numberLocale} />
          <p class="note">
            {p.topics.length > 0
              ? lr(lang, 'lr.passage.context', { number: p.number, total: p.total, topics })
              : lr(lang, 'lr.passage.contextNone', { number: p.number, total: p.total })}
          </p>
          {others !== '' && <p class="note">{lr(lang, 'lr.passage.alsoIn', { topics: others })}</p>}
          {p.topics.map((t) => {
            const words = p.matched[t] ?? []
            return words.length === 0 ? null : (
              <p key={t} class="note">
                {lr(lang, 'lr.passage.matched', { topic: topicLabel(lang, t) })}:{' '}
                <span class="review-literal">{words.join(' · ')}</span>
              </p>
            )
          })}
          {p.marked.length > 0 && (
            <div>
              <p class="note"><strong>{lr(lang, 'lr.passage.marked')}</strong></p>
              <p class="form-hint">{lr(lang, 'lr.passage.markedNote')}</p>
              <ul class="review-list">
                {p.marked.map((s) => (
                  <li key={s.start}>
                    <em>{s.marks.map((m) => markLabel(lang, m)).join(' · ')}:</em>{' '}
                    <span class="review-literal" style="white-space:pre-wrap;overflow-wrap:anywhere">{s.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </details>
  )
}

function whereText(lang: Lang, o: ClockOccurrence, numberLocale: string): string {
  const p = o.passage
  return lr(lang, 'lr.clock.where', {
    title: p.docTitle,
    versionLabel: versionText(lang, p),
    number: p.number,
    total: p.total,
    start: o.start.toLocaleString(numberLocale),
    end: o.end.toLocaleString(numberLocale),
  })
}

function ClockCompare({ read, lang, numberLocale }: { read: LocalRead; lang: Lang; numberLocale: string }) {
  const [open, setOpen] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  // Detected only once the reader opts in; computed from each unique passage once.
  const occurrences = useMemo(() => (open ? clockOccurrences(read.passages) : []), [open, read])
  const picked = chosen
    .map((k) => occurrences.find((o) => o.key === k))
    .filter((o): o is ClockOccurrence => o !== undefined)
  const toggle = (key: string): void =>
    setChosen((c) => (c.includes(key) ? c.filter((k) => k !== key) : c.length >= 2 ? c : [...c, key]))
  const result = picked.length === 2 ? compareClockRanges(picked[0], picked[1]) : null

  return (
    <details
      class="local-read__group"
      open={open}
      onToggle={(e) => {
        const value = (e.currentTarget as HTMLDetailsElement).open
        setOpen(value)
        if (!value) setChosen([])
      }}
    >
      <summary><strong>{lr(lang, 'lr.clock.heading')}</strong></summary>
      {open && (
        <div>
          <p class="form-hint">{lr(lang, 'lr.clock.format')}</p>
          {occurrences.length === 0 ? (
            <p class="note">{lr(lang, 'lr.clock.none')}</p>
          ) : (
            <>
              <p class="note">{lr(lang, 'lr.clock.count', { n: occurrences.length.toLocaleString(numberLocale) })}</p>
              <ul class="review-list">
                {occurrences.map((o) => {
                  const on = chosen.includes(o.key)
                  return (
                    <li key={o.key}>
                      <label>
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={!on && chosen.length >= 2}
                          onChange={() => toggle(o.key)}
                        />{' '}
                        <span class="vh">{lr(lang, 'lr.clock.pick')}: </span>
                        <span class="review-literal">{o.literal}</span> — {whereText(lang, o, numberLocale)}
                      </label>
                    </li>
                  )
                })}
              </ul>
              {chosen.length > 0 && (
                <button type="button" class="btn btn--ghost btn--sm" onClick={() => setChosen([])}>{lr(lang, 'lr.clock.clear')}</button>
              )}
              {picked.map((o, i) => (
                <div key={o.key}>
                  <p class="note">
                    <strong>{lr(lang, i === 0 ? 'lr.clock.first' : 'lr.clock.second')}.</strong> {whereText(lang, o, numberLocale)}
                  </p>
                  <blockquote class="review-literal local-read__text" style="white-space:pre-wrap;overflow-wrap:anywhere">
                    {o.passage.text.slice(0, o.localStart)}
                    <mark>{o.passage.text.slice(o.localStart, o.localEnd)}</mark>
                    {o.passage.text.slice(o.localEnd)}
                  </blockquote>
                  <OpenInOriginalButton
                    docId={o.passage.docId}
                    start={o.start}
                    end={o.end}
                    literal={o.passage.text.slice(o.localStart, o.localEnd)}
                    lang={lang}
                    numberLocale={numberLocale}
                  />
                </div>
              ))}
              <div aria-live="polite">
                {picked.length === 1 && <p class="note">{lr(lang, 'lr.clock.need')}</p>}
                {result !== null && (
                  <p class="note">
                    {lr(lang, 'lr.clock.assume')}{' '}
                    {result.kind === 'overlap'
                      ? lr(lang, 'lr.clock.overlap', { from: formatClock(result.from), to: formatClock(result.to), minutes: result.minutes })
                      : result.kind === 'touch'
                        ? lr(lang, 'lr.clock.touch', { at: formatClock(result.at) })
                        : lr(lang, 'lr.clock.separate', {
                            firstEnds: formatClock(result.firstEnds),
                            nextStarts: formatClock(result.nextStarts),
                            gap: result.gap,
                          })}{' '}
                    {lr(lang, 'lr.clock.caveat')}
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </details>
  )
}

export function LocalReadPanel({ read, lang, intent, sources }: Props) {
  const numberLocale = lang === 'es' ? 'es-MX' : 'en-US'
  const sourceMap = useMemo(() => new Map((sources ?? []).map((s) => [s.id, s] as const)), [sources])
  const [view, setView] = useState<OriginalRequest | null>(null)
  const ctx = useMemo(() => ({ sources: sourceMap, open: (req: OriginalRequest) => setView(req) }), [sourceMap])
  const viewSource = view !== null ? sourceMap.get(view.docId) : undefined
  const closeView = (): void => {
    const trigger = view?.trigger ?? null
    setView(null)
    // The passage stays mounted (only hidden) while the viewer is open, so the trigger still exists.
    setTimeout(() => {
      if (trigger !== null && trigger.isConnected) {
        trigger.focus()
        trigger.scrollIntoView?.({ block: 'center' })
      }
    }, 0)
  }
  // Presentation order only; identical to read.groups when the intent is blank or unsupported.
  const ordering = useMemo(() => orderByPurpose(read.groups, intent), [read, intent])
  const [open, setOpen] = useState<Record<string, boolean>>(() => defaultOpen({ ...read, groups: ordering.groups }))
  const setAll = (value: boolean): void => setOpen(Object.fromEntries(read.groups.map((g) => [g.topic, value])))
  const goto = (topic: string): void => {
    setOpen((o) => ({ ...o, [topic]: true }))
    // Once the group is open, move keyboard focus to its summary and bring it into view. Scrolling follows
    // the page's scroll-behavior, which is instant under prefers-reduced-motion.
    setTimeout(() => {
      const el = document.getElementById(`local-read-group-${topic}`)
      if (el === null) return
      el.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true })
      el.scrollIntoView?.({ block: 'start' })
    }, 0)
  }
  // Computed from this exact read only; the parent stops rendering the panel when the draft changes.
  const relations = useMemo(() => findLocalRelations(read.passages), [read])
  const windows = useMemo(() => findLocalWindows(read.passages), [read])
  const visibleGroups = ordering.groups.filter((g) => g.passages.length > 0)
  // Route shown early in the results: the source(s) read and the topic(s) currently open. Display only.
  const openTopics = visibleGroups.filter((g) => open[g.topic] === true)
  const routeSource = read.documents.length === 1 ? read.documents[0].title : lr(lang, 'lr.route.sources', { n: read.documents.length.toLocaleString(numberLocale) })
  const routeTopic =
    openTopics.length === 0
      ? lr(lang, 'lr.route.topicNone')
      : openTopics.length === 1
        ? topicLabel(lang, openTopics[0].topic)
        : lr(lang, 'lr.route.topicsOpen', { n: openTopics.length.toLocaleString(numberLocale) })
  // Renewal/charges: real passages shown up front, several allowed. Derived from the current intent only.
  const priority = useMemo(() => priorityPassages(read.passages, intent), [read, intent])
  // First passage for the other supported purposes (ownership, cancellation); null keeps the prior layout.
  const focusOrdering = useMemo(() => orderByPurpose(read.groups, intent, ['renewal']), [read, intent])
  const focusGroups = focusOrdering.groups.filter((g) => g.passages.length > 0)
  const focusPassage: LocalReadPassage | null = focusOrdering.matched.length > 0 ? (focusGroups[0]?.passages[0] ?? null) : null
  const chargesOnly = useMemo(() => {
    const i = renewalInterest(intent)
    return i.charges && !i.renewal
  }, [intent])
  const purposeNote =
    ordering.matched.length > 0 ? (
      <p class="note" role="note">
        {lr(lang, 'lr.purpose.note', {
          purposes: ordering.matched
            .map((id) => (id === 'renewal' && chargesOnly ? lr(lang, 'lr.purpose.charges') : lr(lang, `lr.purpose.${id}` as const)))
            .join(', '),
        })}
      </p>
    ) : null
  const noteShownInFocus = focusPassage !== null || priority.length > 0

  return (
    <LocalOriginalContext.Provider value={ctx}>
    <div class="local-read">
      {view !== null && viewSource !== undefined && (
        <LocalSourceViewer
          key={`${view.docId}:${view.start}:${view.end}`}
          source={viewSource}
          request={view}
          lang={lang}
          numberLocale={numberLocale}
          onClose={closeView}
        />
      )}
      <div hidden={view !== null && viewSource !== undefined}>
      <h3 id="local-read-results-heading" class="review-h3 local-read__results-h" tabIndex={-1}>{lr(lang, 'lr.results.heading')}</h3>
      <p class="note">
        {lr(lang, 'lr.current', { docs: read.documents.length, n: read.passageCount.toLocaleString(numberLocale) })}
      </p>

      <nav class="local-read__route" aria-label={lr(lang, 'lr.route.label')} data-ht-route="results">
        <ol>
          <li>
            {lr(lang, 'lr.route.source')}: <strong class={read.documents.length === 1 ? 'review-literal' : undefined}>{routeSource}</strong>
          </li>
          <li>
            {lr(lang, 'lr.route.topicOpen')}: <strong>{routeTopic}</strong>
          </li>
        </ol>
      </nav>

      <h3 id="local-read-topics-heading" class="review-h3">{lr(lang, 'lr.groups.heading')}</h3>
      <nav class="local-read__nav" aria-label={lr(lang, 'lr.nav.label')}>
        <p class="form-hint">{visibleGroups.length > 0 ? lr(lang, 'lr.nav.intro') : lr(lang, 'lr.nav.none')}</p>
        <ul class="local-read__nav-list">
          {visibleGroups.map((g) => {
            const count = g.passages.length.toLocaleString(numberLocale)
            return (
              <li key={g.topic}>
                <a
                  class="local-read__nav-link"
                  href={`#local-read-group-${g.topic}`}
                  aria-label={`${topicLabel(lang, g.topic)}, ${lr(lang, 'lr.group.count', { n: count })}`}
                  onClick={(e) => {
                    e.preventDefault()
                    goto(g.topic)
                  }}
                >
                  <span class="local-read__nav-name">{topicLabel(lang, g.topic)}</span>
                  <span class="local-read__nav-count" aria-hidden="true">{count}</span>
                </a>
              </li>
            )
          })}
        </ul>
      </nav>

      {focusPassage !== null && (
        <section class="local-read__focus" aria-labelledby="local-read-focus-h" style="min-width:0;max-width:100%">
          <h3 class="review-h3" id="local-read-focus-h">{lr(lang, 'lr.purpose.first')}</h3>
          {purposeNote}
          <p class="note" style="overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%">
            <strong>{lr(lang, 'lr.passage.cite')}.</strong> {citeOf(focusPassage, lang, numberLocale)}
          </p>
          <blockquote class="review-literal local-read__text" style="white-space:pre-wrap;overflow-wrap:anywhere">
            {focusPassage.text}
          </blockquote>
          <OpenInOriginalButton docId={focusPassage.docId} start={focusPassage.start} end={focusPassage.end} literal={focusPassage.text} lang={lang} numberLocale={numberLocale} />
        </section>
      )}

      {priority.length > 0 && (
        <section class="local-read__focus" aria-labelledby="local-read-priority-h" style="min-width:0;max-width:100%">
          <h3 class="review-h3" id="local-read-priority-h">{lr(lang, chargesOnly ? 'lr.priority.headingCharges' : 'lr.priority.heading')}</h3>
          {focusPassage === null && purposeNote}
          <p class="form-hint">{lr(lang, 'lr.priority.note')}</p>
          <ul class="review-list" style="min-width:0;max-width:100%">
            {priority.map(({ passage, cues }) => (
              <li key={passage.key} style="min-width:0;max-width:100%">
                <p class="note" style="overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%">
                  <strong>{cues.map((c) => lr(lang, `lr.priority.cue.${c}` as const)).join(' · ')}.</strong>{' '}
                  <strong>{lr(lang, 'lr.passage.cite')}.</strong> {citeOf(passage, lang, numberLocale)}
                </p>
                <blockquote class="review-literal local-read__text" style="white-space:pre-wrap;overflow-wrap:anywhere">
                  {passage.text}
                </blockquote>
                <OpenInOriginalButton docId={passage.docId} start={passage.start} end={passage.end} literal={passage.text} lang={lang} numberLocale={numberLocale} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {!noteShownInFocus && purposeNote}
      {visibleGroups.length > 1 && (
        <div class="review-actions">
          <button type="button" class="btn btn--secondary btn--sm" onClick={() => setAll(true)}>{lr(lang, 'lr.groups.openAll')}</button>
          <button type="button" class="btn btn--secondary btn--sm" onClick={() => setAll(false)}>{lr(lang, 'lr.groups.closeAll')}</button>
        </div>
      )}

      {visibleGroups.map((g) => (
        <details
          key={g.topic}
          id={`local-read-group-${g.topic}`}
          class="local-read__group"
          open={open[g.topic] === true}
          onToggle={(e) => {
            const value = (e.currentTarget as HTMLDetailsElement).open
            setOpen((o) => (o[g.topic] === value ? o : { ...o, [g.topic]: value }))
          }}
        >
          <summary>
            <strong>{topicLabel(lang, g.topic)}</strong>{' '}
            ({lr(lang, 'lr.group.count', { n: g.passages.length.toLocaleString(numberLocale) })})
          </summary>
          {open[g.topic] === true && (
            <div>
              {g.passages.map((p) => (
                <Passage key={p.key} p={p} group={g.topic} lang={lang} numberLocale={numberLocale} />
              ))}
            </div>
          )}
        </details>
      ))}

      <ClockCompare read={read} lang={lang} numberLocale={numberLocale} />

      <h3 class="review-h3">{lr(lang, 'lr.supporting.heading')}</h3>
      <h3 class="review-h3">{lr(lang, 'lr.docs.heading')}</h3>
      <ul class="review-list" style="overflow-wrap:anywhere">
        {read.documents.map((d) => (
          <li key={d.id}>
            <span class="review-literal">{d.title}</span> · {versionText(lang, d)} ·{' '}
            {d.empty
              ? lr(lang, 'lr.docs.empty')
              : lr(lang, 'lr.docs.item', { paragraphs: d.paragraphs, withTopic: d.withTopic, unclassified: d.unclassified })}
            {d.wholeSource ? ` ${lr(lang, 'lr.docs.whole')}` : ''}
          </li>
        ))}
      </ul>

      <LocalReadCoverage
        read={read}
        lang={lang}
        numberLocale={numberLocale}
        renderPassage={(p, topic) => <Passage p={p} group={topic} lang={lang} numberLocale={numberLocale} />}
      />

      <StartSchedulePanel read={read} lang={lang} numberLocale={numberLocale} />
      <StartEndDutiesPanel read={read} lang={lang} numberLocale={numberLocale} />

      <RelationsPanel relations={relations} lang={lang} numberLocale={numberLocale} />
      <LocalAmendmentsPanel read={read} lang={lang} numberLocale={numberLocale} />
      <WindowsPanel windows={windows} lang={lang} numberLocale={numberLocale} />
      <LocalExceptionPanel read={read} lang={lang} intent={intent} numberLocale={numberLocale} />

      </div>
    </div>
    </LocalOriginalContext.Provider>
  )
}
