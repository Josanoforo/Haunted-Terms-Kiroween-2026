/**
 * LookAgain — the "Read the exception" reveal on a rule/fee passage card.
 *
 * Rendered only where findLookAgain() holds an explicitly supported link for this passage; every other
 * card keeps its plain source reading. Presentation only: contract text is rendered as text nodes,
 * exactly as stored, and each quoted sentence has its own "Open in original" at its own offsets.
 * Nothing is written, stored or sent.
 */

import { createContext } from 'preact'
import { useContext, useId, useRef, useState } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import type { LocalReadPassage, LocalReadTopic } from '../lib/local-read'
import { lr } from '../lib/local-read-locale'
import { la } from '../lib/look-again-locale'
import type { LookAgainLink, LookAgainSide } from '../lib/look-again'
import { OpenInOriginalButton } from './LocalSourceViewer'

export const LookAgainContext = createContext<ReadonlyMap<string, readonly LookAgainLink[]>>(new Map())

const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'
const WRAP = 'overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%'

function cite(lang: Lang, side: LookAgainSide, numberLocale: string): string {
  const p = side.passage
  const start = side.start.toLocaleString(numberLocale)
  const end = side.end.toLocaleString(numberLocale)
  return p.version === ''
    ? lr(lang, 'lr.passage.citeLineNoVersion', { title: p.docTitle, versionLabel: lr(lang, 'lr.version.none'), number: p.number, total: p.total, start, end })
    : lr(lang, 'lr.passage.citeLine', {
        title: p.docTitle,
        versionLabel: p.versionIsFingerprint ? lr(lang, 'lr.version.fingerprint') : lr(lang, 'lr.version'),
        version: p.version,
        number: p.number,
        total: p.total,
        start,
        end,
      })
}

function Page({ role, title, side, topic, lang, numberLocale }: { role: 'rule' | 'exception'; title: string; side: LookAgainSide; topic?: LocalReadTopic | 'unclassified'; lang: Lang; numberLocale: string }) {
  return (
    <div class={`look-again__page look-again__page--${role}`} data-ht-look-again-page={role}>
      <p class="note look-again__label">
        <strong>{title}.</strong>{' '}
        <span class="review-literal" data-ht-look-again-title="">{side.passage.docTitle}</span>
      </p>
      <p class="note" style={WRAP}>
        <strong>{la('la.cite')}.</strong> {cite(lang, side, numberLocale)}
      </p>
      <blockquote class="review-literal local-read__text" style={LITERAL} data-ht-look-again-literal={role}>
        {side.text}
      </blockquote>
      <OpenInOriginalButton docId={side.passage.docId} start={side.start} end={side.end} literal={side.text} topic={topic} lang={lang} numberLocale={numberLocale} />
    </div>
  )
}

function Link({ link, n, total, topic, lang, numberLocale }: { link: LookAgainLink; n: number; total: number; topic?: LocalReadTopic | 'unclassified'; lang: Lang; numberLocale: string }) {
  return (
    <li class="look-again__item" data-ht-look-again-item={link.kind}>
      {total > 1 && <p class="note"><strong>{la('la.item', { n, total })}.</strong></p>}
      <p class="form-hint">{la(`la.kind.${link.kind}` as const)}</p>
      <div class="look-again__pages">
        <Page role="rule" title={la('la.rule')} side={link.rule} topic={topic} lang={lang} numberLocale={numberLocale} />
        <Page role="exception" title={la('la.exception')} side={link.exception} lang={lang} numberLocale={numberLocale} />
      </div>
      <div class="look-again__scope" data-ht-look-again-scope="">
        <p class="note"><strong>{la('la.scope')}</strong></p>
        <ul class="review-list">
          {link.scope.map((s) => (
            <li key={s.kind} data-ht-look-again-scope-kind={s.kind}>
              {s.text === '' ? (
                la(`la.scope.${s.kind}` as const)
              ) : (
                <>
                  <em>{la(`la.scope.${s.kind}` as const)}:</em> <span class="review-literal" style={LITERAL}>{s.text}</span>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </li>
  )
}

/** The reveal for one passage card; renders nothing when that passage has no supported exception. */
export function LookAgain({ passage, topic, lang, numberLocale }: { passage: LocalReadPassage; topic?: LocalReadTopic | 'unclassified'; lang: Lang; numberLocale: string }) {
  const links = useContext(LookAgainContext).get(passage.key)
  const [open, setOpen] = useState(false)
  const toggleRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  if (links === undefined || links.length === 0) return null
  const close = (): void => {
    setOpen(false)
    toggleRef.current?.focus()
  }
  return (
    <div class="look-again" data-ht-look-again="" data-ht-look-again-state={open ? 'open' : 'closed'}>
      <p>
        <button
          ref={toggleRef}
          type="button"
          class="btn btn--secondary btn--sm look-again__toggle"
          data-ht-look-again-toggle=""
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? la('la.toggleHide') : la('la.toggle')}
        </button>
      </p>
      {open && (
        <section
          id={id}
          class="look-again__stage"
          data-ht-look-again-panel=""
          aria-label={la('la.heading')}
          onKeyDown={(e) => {
            if ((e as KeyboardEvent).key === 'Escape') {
              e.stopPropagation()
              close()
            }
          }}
        >
          <p class="form-hint">{la('la.hint')}</p>
          <ol class="look-again__list">
            {links.map((l, i) => (
              <Link key={l.key} link={l} n={i + 1} total={links.length} topic={topic} lang={lang} numberLocale={numberLocale} />
            ))}
          </ol>
          <p class="form-hint">{la('la.caveat')}</p>
        </section>
      )}
    </div>
  )
}
