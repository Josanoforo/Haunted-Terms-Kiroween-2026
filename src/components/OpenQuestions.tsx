/**
 * OpenQuestions — "The room that stays dark": open questions about the sources of one local read.
 *
 * Presentation only. Quoted passages are rendered as text nodes, exactly as stored, each with its own
 * "Open in original" at its own offsets (the viewer returns focus to that button). Questions written by
 * the reader live in component state only: nothing is stored, sent or searched.
 */

import { useId, useMemo, useRef, useState } from 'preact/hooks'
import { assetUrl } from '../lib/asset-url'
import type { Lang } from '../lib/locale'
import type { LocalRead } from '../lib/local-read'
import { copyText, findOpenQuestions, MAX_READER_QUESTION, readerQuestion, type OpenQuestion, type OpenQuestionScan, type QuestionLiteral } from '../lib/open-questions'
import { oq } from '../lib/open-questions-locale'
import { OpenInOriginalButton } from './LocalSourceViewer'

const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'
const WRAP = 'overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%'

/** Copies text. Resolves false when the browser refuses (no clipboard, no permission). */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // fall through to the textarea route
  }
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
    document.body.appendChild(ta)
    ta.select()
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy')
    ta.remove()
    return ok === true
  } catch {
    return false
  }
}

function citeOf(l: QuestionLiteral, numberLocale: string): string {
  return oq('oq.cite.line', {
    title: l.passage.docTitle,
    number: l.passage.number,
    total: l.passage.total,
    start: l.start.toLocaleString(numberLocale),
    end: l.end.toLocaleString(numberLocale),
  })
}

function Literal({ l, term, lang, numberLocale }: { l: QuestionLiteral; term: string; lang: Lang; numberLocale: string }) {
  const at = l.role === 'trigger' && term !== '' ? l.text.indexOf(term) : -1
  return (
    <div class="oq-literal" data-ht-oq-literal={l.role}>
      <p class="note oq-literal__role"><strong>{oq(`oq.role.${l.role}` as const)}.</strong></p>
      <p class="note" style={WRAP}><strong>{oq('oq.cite')}.</strong> {citeOf(l, numberLocale)}</p>
      <blockquote class="review-literal local-read__text oq-literal__text" style={LITERAL}>
        {at < 0 ? l.text : (
          <>
            {l.text.slice(0, at)}
            <mark>{l.text.slice(at, at + term.length)}</mark>
            {l.text.slice(at + term.length)}
          </>
        )}
      </blockquote>
      <OpenInOriginalButton docId={l.passage.docId} start={l.start} end={l.end} literal={l.text} lang={lang} numberLocale={numberLocale} />
    </div>
  )
}

function Card({ q, n, scan, lang, numberLocale, onCopy, onRemove }: { q: OpenQuestion; n: number; scan: OpenQuestionScan; lang: Lang; numberLocale: string; onCopy: (n: number, text: string) => void; onRemove?: () => void }) {
  return (
    <li class="oq-card" data-ht-question={q.key} data-ht-question-kind={q.kind} data-ht-question-state={q.state}>
      <h4 class="oq-card__title">{oq('oq.item', { n })}</h4>
      <p class="oq-card__question" data-ht-oq-question="" style={WRAP}>
        <span class="vh">{oq('oq.question')}: </span>
        <span class={q.kind === 'reader' ? 'review-literal' : undefined}>{q.question}</span>
      </p>
      <p class={`oq-state oq-state--${q.state}`} data-ht-oq-state={q.state}>
        <strong>{oq(`oq.state.${q.state}` as const)}</strong>
      </p>
      <p class="form-hint">{oq(`oq.state.${q.state}.note` as const)}</p>
      {q.literals.map((l) => (
        <Literal key={`${l.role}:${l.passage.docId}:${l.start}`} l={l} term={q.term} lang={lang} numberLocale={numberLocale} />
      ))}
      <div class="oq-card__actions">
        <button type="button" class="btn btn--secondary btn--sm" data-ht-oq-copy="" aria-label={oq('oq.copy.aria', { n })} onClick={() => onCopy(n, copyText(q, scan))}>
          {oq('oq.copy')}
        </button>
        {onRemove !== undefined && (
          <button type="button" class="btn btn--ghost btn--sm" data-ht-oq-remove="" aria-label={oq('oq.remove.aria', { n })} onClick={onRemove}>
            {oq('oq.remove')}
          </button>
        )}
      </div>
    </li>
  )
}

export function OpenQuestions({ read, lang, numberLocale }: { read: LocalRead; lang: Lang; numberLocale: string }) {
  const scan = useMemo(() => findOpenQuestions(read), [read])
  const [mine, setMine] = useState<{ read: LocalRead; items: readonly OpenQuestion[]; serial: number }>({ read, items: [], serial: 0 })
  const own = mine.read === read ? mine : { read, items: [] as readonly OpenQuestion[], serial: 0 }
  const [passageKey, setPassageKey] = useState('')
  const [text, setText] = useState('')
  const [message, setMessage] = useState('')
  const formId = useId()
  const textRef = useRef<HTMLTextAreaElement>(null)

  const readable = read.passages.length > 0
  const state: 'unreadable' | 'none' | 'found' = !readable ? 'unreadable' : scan.questions.length === 0 ? 'none' : 'found'
  const copy = (n: number, body: string): void => {
    void copyToClipboard(body).then((ok) => setMessage(ok ? oq('oq.copy.done', { n }) : oq('oq.copy.fail')))
  }
  const add = (): void => {
    const q = readerQuestion(read, passageKey, text, own.serial + 1)
    if (q === null) {
      setMessage(oq('oq.form.need'))
      return
    }
    setMine({ read, items: [...own.items, q], serial: own.serial + 1 })
    setText('')
    setMessage(oq('oq.form.added'))
  }
  const remove = (key: string): void => {
    setMine({ read, items: own.items.filter((q) => q.key !== key), serial: own.serial })
    setMessage(oq('oq.removed'))
    textRef.current?.focus()
  }

  return (
    <section class="oq-room" id="local-read-questions" aria-labelledby="local-read-questions-heading" data-ht-room="questions" data-ht-room-state={state}>
      <header class="oq-arrival" data-ht-oq-arrival="">
        <div class="oq-arrival__art" aria-hidden="true">
          <img src={assetUrl('assets/house/hall.webp')} width={1280} height={720} alt="" decoding="async" draggable={false} />
        </div>
        <div class="oq-arrival__text">
          <h3 id="local-read-questions-heading" class="review-h3 oq-room__title" tabIndex={-1}>{oq('oq.heading')}</h3>
          <p class="oq-room__intro">{oq('oq.intro')}</p>
        </div>
      </header>
      <div class="oq-room__body">
        <p class="form-hint oq-room__scope" data-ht-oq-scope="">{oq('oq.scope')}</p>

        <div class="oq-sources" data-ht-oq-sources="">
          <h4 class="oq-sub">{oq('oq.examined')}</h4>
          {scan.examined.length === 0 ? (
            <p class="note">{oq('oq.examined.none')}</p>
          ) : (
            <ul class="review-list" style={WRAP}>
              {scan.examined.map((s) => (
                <li key={s.id}>
                  <span class="review-literal">{s.title}</span>
                  {s.version !== '' && <> · {s.versionIsFingerprint ? 'Fingerprint' : 'Version'}: <span class="review-literal">{s.version}</span></>} · {oq('oq.examined.item', { paragraphs: s.paragraphs.toLocaleString(numberLocale) })}
                </li>
              ))}
            </ul>
          )}
          {scan.unreadable.length > 0 && (
            <div class="oq-failed" role="note" data-ht-oq-unreadable="">
              <p class="note"><strong>{oq('oq.unreadable')}</strong></p>
              <ul class="review-list" style={WRAP}>
                {scan.unreadable.map((s) => (
                  <li key={s.id}><span class="review-literal">{s.title}</span></li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {state === 'unreadable' && <p class="note oq-failed" role="note" data-ht-oq-failed="">{oq('oq.failed.all')}</p>}
        {scan.limited && <p class="note" role="note">{oq('oq.limited')}</p>}

        {state !== 'unreadable' && (
          <>
            <h4 class="oq-sub">{oq('oq.auto.heading')}</h4>
            {scan.questions.length === 0 ? (
              <p class="note" data-ht-oq-auto-none="">{oq('oq.auto.none')}</p>
            ) : (
              <ol class="oq-list" data-ht-oq-list="auto">
                {scan.questions.map((q, i) => (
                  <Card key={q.key} q={q} n={i + 1} scan={scan} lang={lang} numberLocale={numberLocale} onCopy={copy} />
                ))}
              </ol>
            )}

            <h4 class="oq-sub">{oq('oq.reader.heading')}</h4>
            {own.items.length === 0 ? (
              <p class="note" data-ht-oq-reader-none="">{oq('oq.reader.none')}</p>
            ) : (
              <ol class="oq-list" data-ht-oq-list="reader">
                {own.items.map((q, i) => (
                  <Card key={q.key} q={q} n={scan.questions.length + i + 1} scan={scan} lang={lang} numberLocale={numberLocale} onCopy={copy} onRemove={() => remove(q.key)} />
                ))}
              </ol>
            )}

            <form
              class="oq-form"
              data-ht-oq-form=""
              onSubmit={(e) => {
                e.preventDefault()
                add()
              }}
            >
              <h4 class="oq-sub">{oq('oq.form.heading')}</h4>
              <label class="oq-form__label" for={`${formId}-passage`}>{oq('oq.form.passage')}</label>
              <select id={`${formId}-passage`} class="oq-form__select" data-ht-oq-passage="" value={passageKey} onChange={(e) => setPassageKey((e.currentTarget as HTMLSelectElement).value)}>
                <option value="">—</option>
                {read.passages.map((p) => (
                  <option key={p.key} value={p.key}>{`${p.docTitle} · ${p.number}/${p.total} — ${p.text.replace(/\s+/gu, ' ').trim().slice(0, 70)}`}</option>
                ))}
              </select>
              <label class="oq-form__label" for={`${formId}-text`}>{oq('oq.form.question')}</label>
              <textarea
                id={`${formId}-text`}
                ref={textRef}
                class="oq-form__text"
                data-ht-oq-text=""
                rows={3}
                maxLength={MAX_READER_QUESTION}
                aria-describedby={`${formId}-hint`}
                value={text}
                onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)}
              />
              <p id={`${formId}-hint`} class="form-hint">{oq('oq.form.hint', { max: MAX_READER_QUESTION })}</p>
              <button type="submit" class="btn btn--secondary btn--sm" data-ht-oq-add="">{oq('oq.form.add')}</button>
            </form>
          </>
        )}
        <p class="note oq-live" role="status" aria-live="polite" data-ht-oq-live="">{message}</p>
      </div>
    </section>
  )
}
