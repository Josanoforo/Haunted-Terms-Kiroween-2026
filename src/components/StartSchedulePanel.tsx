/**
 * StartSchedulePanel — independent card for the local start-schedule check.
 *
 * Presentation only. Renders nothing unless the check found a case. Each of the three source passages
 * is shown with title, version and position, and its exact text with the cited sentence marked.
 * Nothing here chooses a window, states priority or implies a consequence.
 */

import { useMemo } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import type { LocalRead } from '../lib/local-read'
import { formatClock } from '../lib/clock-ranges'
import { lr } from '../lib/local-read-locale'
import { findStartSchedule, type StartScheduleSide } from '../lib/local-start-schedule'
import { ss } from '../lib/local-start-schedule-locale'

interface Props {
  read: LocalRead
  lang: Lang
  numberLocale: string
}

const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'

function cite(lang: Lang, s: StartScheduleSide, numberLocale: string): string {
  const p = s.passage
  const start = (p.start + s.start).toLocaleString(numberLocale)
  const end = (p.start + s.end).toLocaleString(numberLocale)
  if (p.version === '') {
    return lr(lang, 'lr.passage.citeLineNoVersion', {
      title: p.docTitle,
      versionLabel: lr(lang, 'lr.version.none'),
      number: p.number,
      total: p.total,
      start,
      end,
    })
  }
  return lr(lang, 'lr.passage.citeLine', {
    title: p.docTitle,
    versionLabel: p.versionIsFingerprint ? lr(lang, 'lr.version.fingerprint') : lr(lang, 'lr.version'),
    version: p.version,
    number: p.number,
    total: p.total,
    start,
    end,
  })
}

export function Side({ title, side, lang, numberLocale }: { title: string; side: StartScheduleSide; lang: Lang; numberLocale: string }) {
  const text = side.passage.text
  return (
    <div class="local-read__body">
      <p class="note">
        <strong>{title}.</strong> {ss(lang, 'ss.cite')}: {cite(lang, side, numberLocale)}
      </p>
      <blockquote class="review-literal local-read__text" style={LITERAL}>
        {text.slice(0, side.start)}
        <mark>{text.slice(side.start, side.end)}</mark>
        {text.slice(side.end)}
      </blockquote>
    </div>
  )
}

export function StartSchedulePanel({ read, lang, numberLocale }: Props) {
  const result = useMemo(() => findStartSchedule(read.passages), [read])
  if (result.checks.length === 0) return null
  return (
    <section class="local-read__relations" aria-labelledby="local-read-start-schedule-heading">
      <h3 class="review-h3" id="local-read-start-schedule-heading">{ss(lang, 'ss.heading')}</h3>
      <ul class="review-list">
        {result.checks.map((c) => (
          <li key={c.key} class="local-read__passage">
            <p class="note">{ss(lang, 'ss.intro')}</p>
            <Side title={ss(lang, 'ss.restriction')} side={c.restriction} lang={lang} numberLocale={numberLocale} />
            <Side title={ss(lang, 'ss.first')} side={c.first} lang={lang} numberLocale={numberLocale} />
            <Side title={ss(lang, 'ss.second')} side={c.second} lang={lang} numberLocale={numberLocale} />
            {c.context !== undefined && (
              <Side title={ss(lang, 'ss.context')} side={c.context} lang={lang} numberLocale={numberLocale} />
            )}
            <p class="note">
              <strong>
                {ss(lang, 'ss.result', { firstEnds: formatClock(c.firstEnds), nextStarts: formatClock(c.nextStarts) })}
              </strong>
            </p>
            <p class="form-hint">{ss(lang, 'ss.priority')}</p>
          </li>
        ))}
      </ul>
      {result.limited && <p class="note">{ss(lang, 'ss.limited')}</p>}
    </section>
  )
}
