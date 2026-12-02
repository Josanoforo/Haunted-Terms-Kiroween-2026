/**
 * WindowsPanel — shows the ordinary window / conditional replacement summaries.
 *
 * Presentation only. Quoted contract text, durations and condition wording are rendered as text nodes,
 * exactly as stored; only labels follow the interface language. Reuses the relation side rendering
 * (citation, quote, qualifications, full original paragraph) of RelationsPanel.
 */

import type { Lang } from '../lib/locale'
import type { LocalWindows, ReceiptDefinition, TriggerReference, WindowRelation } from '../lib/local-window'
import { wl } from '../lib/local-window-locale'
import { Side, Terms } from './RelationsPanel'

interface Props {
  windows: LocalWindows
  lang: Lang
  numberLocale: string
}

/** Local container style: inherits into the shared Side citation captions and metadata lines. */
const WRAP = 'overflow-wrap:anywhere'
const LITERAL = 'white-space:pre-wrap;overflow-wrap:anywhere'

function Line({ label, value }: { label: string; value: string }) {
  return (
    <p class="note">
      {label}: <span class="review-literal" style={LITERAL}>{value}</span>
    </p>
  )
}

const ANNEX_LABELS: Record<Lang, Record<'event' | 'ref' | 'def' | 'target' | 'version' | 'note', string>> = {
  en: {
    event: 'Event named in the pointer',
    ref: 'Pointer sentence (says where the event\u2019s effective time is defined)',
    def: 'Definition in the cited document',
    target: 'Cited document',
    version: 'Cited version',
    note: 'The pointer only names where to look. Its wording defines nothing by itself. This does not compute a date or say the event has happened.',
  },
  es: {
    event: 'Evento nombrado en la referencia',
    ref: 'Oraci\u00f3n de referencia (indica d\u00f3nde se define el momento efectivo del evento)',
    def: 'Definici\u00f3n en el documento citado',
    target: 'Documento citado',
    version: 'Versi\u00f3n citada',
    note: 'La referencia solo indica d\u00f3nde buscar. Su texto no define nada por s\u00ed mismo. No se calcula ninguna fecha ni se dice que el evento haya ocurrido.',
  },
}

function AnnexEvidence({ r, lang, numberLocale }: { r: TriggerReference; lang: Lang; numberLocale: string }) {
  const t = ANNEX_LABELS[lang]
  return (
    <div style={WRAP}>
      <Line label={t.event} value={r.event} />
      <Side title={t.ref} side={r.reference} lang={lang} numberLocale={numberLocale} />
      <Line label={t.target} value={r.target.title} />
      {r.citedVersion !== null && <Line label={t.version} value={r.citedVersion} />}
      <Side title={t.def} side={r.definition} lang={lang} numberLocale={numberLocale} />
      <p class="form-hint">{t.note}</p>
    </div>
  )
}

const RECEIPT_LABELS: Record<Lang, Record<'clause' | 'event' | 'heading' | 'ref' | 'def' | 'target' | 'version' | 'note', string>> = {
  en: {
    clause: 'Clause named in the definition',
    event: 'Notice named in the definition',
    heading: 'Clause heading above the duration text',
    ref: 'Pointer sentence (says where the definition of receipt is found)',
    def: 'Sentence that defines when the notice is deemed received',
    target: 'Cited document',
    version: 'Cited version',
    note: 'This only shows where the supplied text says when the notice counts as received. It does not compute a date, say the notice was received, or say which text prevails.',
  },
  es: {
    clause: 'Cl\u00e1usula nombrada en la definici\u00f3n',
    event: 'Aviso nombrado en la definici\u00f3n',
    heading: 'Encabezado de la cl\u00e1usula sobre el texto del plazo',
    ref: 'Oraci\u00f3n de referencia (indica d\u00f3nde se encuentra la definici\u00f3n de recepci\u00f3n)',
    def: 'Oraci\u00f3n que define cu\u00e1ndo se entiende recibido el aviso',
    target: 'Documento citado',
    version: 'Versi\u00f3n citada',
    note: 'Esto solo muestra d\u00f3nde el texto aportado dice cu\u00e1ndo se considera recibido el aviso. No se calcula ninguna fecha, no se dice que el aviso se haya recibido ni qu\u00e9 texto prevalece.',
  },
}

function ReceiptEvidence({ r, lang, numberLocale }: { r: ReceiptDefinition; lang: Lang; numberLocale: string }) {
  const t = RECEIPT_LABELS[lang]
  return (
    <div style={WRAP}>
      <Line label={t.clause} value={r.clause} />
      <Line label={t.event} value={r.event} />
      {r.headings.map((h) => (
        <Side key={`${h.passage.key}:${h.start}`} title={t.heading} side={h} lang={lang} numberLocale={numberLocale} />
      ))}
      {r.reference !== null && <Side title={t.ref} side={r.reference} lang={lang} numberLocale={numberLocale} />}
      {r.target !== null && <Line label={t.target} value={r.target.title} />}
      {r.citedVersion !== null && <Line label={t.version} value={r.citedVersion} />}
      <Side title={t.def} side={r.definition} lang={lang} numberLocale={numberLocale} />
      <p class="form-hint">{t.note}</p>
    </div>
  )
}

function WindowItem({ r, n, lang, numberLocale }: { r: WindowRelation; n: number; lang: Lang; numberLocale: string }) {
  return (
    <li class="local-read__passage" style={WRAP}>
      <p class="note"><strong>{wl(lang, 'win.item', { n })}.</strong> {wl(lang, 'win.intro')}</p>
      <Terms lang={lang} terms={r.sharedTerms} />
      <Side title={wl(lang, 'win.ordinary')} side={r.ordinary} lang={lang} numberLocale={numberLocale} />
      <Line label={wl(lang, 'win.ordinaryDuration')} value={r.ordinaryDuration} />
      <Side title={wl(lang, 'win.exception')} side={r.exception} lang={lang} numberLocale={numberLocale} />
      <Line label={wl(lang, 'win.trigger')} value={r.trigger} />
      <Line label={wl(lang, 'win.replaced')} value={r.replacedDuration} />
      <Line label={wl(lang, 'win.replacement')} value={r.replacementDuration} />
      <p class="note">{wl(lang, r.change === 'larger' ? 'win.change.larger' : r.change === 'smaller' ? 'win.change.smaller' : 'win.change.incomparable')}</p>
      <p class="note">{wl(lang, r.dayType === 'unstated' ? 'win.day.unstated' : r.dayType === 'partial' ? 'win.day.partial' : r.dayType === 'consistent' ? 'win.day.consistent' : 'win.day.differs')}</p>
      {r.direction !== null && <p class="note">{wl(lang, r.direction === 'before' ? 'win.dir.before' : 'win.dir.after')}</p>}
      {r.directionPartial && <p class="note">{wl(lang, 'win.dir.partial')}</p>}
      {r.ordinaryConditional && <p class="note">{wl(lang, 'win.ordCond')}</p>}
      {r.triggerReference != null && <AnnexEvidence r={r.triggerReference} lang={lang} numberLocale={numberLocale} />}
      {r.triggerReference == null && r.triggerDefinition != null && (
        <div style={WRAP}>
          <Line label={wl(lang, 'win.trigDef.event')} value={r.triggerDefinition.event} />
          <Side title={wl(lang, 'win.trigDef.title')} side={r.triggerDefinition.side} lang={lang} numberLocale={numberLocale} />
          <p class="form-hint">{wl(lang, 'win.trigDef.note')}</p>
        </div>
      )}
      {r.receiptDefinition != null && <ReceiptEvidence r={r.receiptDefinition} lang={lang} numberLocale={numberLocale} />}
      <p class="form-hint">{wl(lang, 'win.caveat')}</p>
    </li>
  )
}

/** Renders nothing when no relation was found and no cap was reached. */
export function WindowsPanel({ windows, lang, numberLocale }: Props) {
  if (windows.windows.length === 0 && !windows.limited) return null
  return (
    <section class="local-read__relations" aria-labelledby="local-read-windows-heading">
      <h3 class="review-h3" id="local-read-windows-heading">{wl(lang, 'win.heading')}</h3>
      <p class="form-hint">{wl(lang, 'win.scope')}</p>
      {windows.limited && <p class="note">{wl(lang, 'win.limited')}</p>}
      {windows.windows.length > 0 && (
        <ul class="review-list">
          {windows.windows.map((r, i) => (
            <WindowItem key={r.key} r={r} n={i + 1} lang={lang} numberLocale={numberLocale} />
          ))}
        </ul>
      )}
    </section>
  )
}
