/**
 * StartEndDutiesPanel — independent card for the local start/end duties check.
 *
 * Presentation only. Renders nothing unless the check found a case. Each of the two source passages
 * is shown with title, version and position, and its exact text with the cited sentence marked
 * (a directly following free-copy sentence is included in the mark). The trigger phrase of each
 * passage is quoted exactly. Nothing here ranks, waives or prices an obligation.
 */

import { useMemo } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import type { LocalRead } from '../lib/local-read'
import { findStartEndDuties, type StartEndDutySide } from '../lib/local-start-end-duties'
import { sd } from '../lib/local-start-end-duties-locale'
import { Side } from './StartSchedulePanel'

interface Props {
  read: LocalRead
  lang: Lang
  numberLocale: string
}

function Trigger({ label, side }: { label: string; side: StartEndDutySide }) {
  return (
    <p class="note">
      <strong>{label}:</strong>{' '}
      <span class="review-literal" style="white-space:pre-wrap;overflow-wrap:anywhere">
        {side.passage.text.slice(side.triggerStart, side.triggerEnd)}
      </span>
    </p>
  )
}

export function StartEndDutiesPanel({ read, lang, numberLocale }: Props) {
  const result = useMemo(() => findStartEndDuties(read.passages), [read])
  if (result.checks.length === 0) return null
  return (
    <section class="local-read__relations" aria-labelledby="local-read-start-end-duties-heading">
      <h3 class="review-h3" id="local-read-start-end-duties-heading">{sd(lang, 'sd.heading')}</h3>
      <ul class="review-list">
        {result.checks.map((c) => (
          <li key={c.key} class="local-read__passage">
            <p class="note">{sd(lang, 'sd.intro')}</p>
            <Side title={sd(lang, 'sd.startTitle')} side={c.start} lang={lang} numberLocale={numberLocale} />
            <Trigger label={sd(lang, 'sd.startTrigger')} side={c.start} />
            <Side title={sd(lang, 'sd.endTitle')} side={c.end} lang={lang} numberLocale={numberLocale} />
            <Trigger label={sd(lang, 'sd.endTrigger')} side={c.end} />
            <p class="note"><strong>{sd(lang, 'sd.result')}</strong></p>
            <p class="form-hint">{sd(lang, 'sd.caveat')}</p>
          </li>
        ))}
      </ul>
      {result.limited && <p class="note">{sd(lang, 'sd.limited')}</p>}
    </section>
  )
}
