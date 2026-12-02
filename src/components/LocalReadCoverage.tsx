/**
 * LocalReadCoverage — per-source count of paragraphs under each existing topic of a LocalRead.
 *
 * Presentation only. It re-uses the groups the caller already computed (no text scan, no new keyword
 * logic, no network). Topic order is the stable order of `read.groups`, independent of any intended-use
 * ordering. A paragraph may count in several topic rows, so the counts are never totals of unique
 * paragraphs. Passage text is rendered only while a row is open, by the caller's `renderPassage`
 * (the same Passage component the topic groups use).
 */

import { useMemo, useState } from 'preact/hooks'
import type { ComponentChild } from 'preact'
import type { Lang } from '../lib/locale'
import type { LocalRead, LocalReadGroup, LocalReadPassage } from '../lib/local-read'
import { topicLabel } from '../lib/local-read-locale'

type Topic = LocalReadGroup['topic']

interface Props {
  read: LocalRead
  lang: Lang
  numberLocale: string
  renderPassage: (p: LocalReadPassage, topic: Topic) => ComponentChild
}

const TEXT = {
  es: {
    heading: 'Temas por fuente',
    intro:
      'Para cada fuente incluida, cuántos de sus párrafos tienen señales de palabras clave de cada tema. Un mismo párrafo puede contar en varios temas, así que estos números no se suman como párrafos distintos.',
    caveat:
      'Que no se detecten señales de palabras clave no prueba que el contrato no contenga una cláusula sobre ese tema: la cláusula puede estar redactada con otras palabras, estar en otro documento o no estar incluida en las fuentes.',
    none: 'Sin señales',
    unclassifiedNone: 'No hay párrafos sin clasificar en esta fuente.',
    emptySource: 'Esta fuente no tiene párrafos legibles.',
    paragraphs: (n: number) => (n === 1 ? 'párrafo' : 'párrafos'),
    show: 'Ver párrafos',
    version: 'Versión',
    fingerprint: 'Huella',
    noVersion: 'Sin versión',
  },
  en: {
    heading: 'Topics by source',
    intro:
      'For each included source, how many of its paragraphs have keyword signals for each topic. One paragraph can count under several topics, so these numbers are not a total of distinct paragraphs.',
    caveat:
      'Finding no keyword signals does not prove the contract has no clause on that topic: the clause may use other words, may be in another document, or may not be in the included sources.',
    none: 'No keyword signals',
    unclassifiedNone: 'This source has no unclassified paragraphs.',
    emptySource: 'This source has no readable paragraphs.',
    paragraphs: (n: number) => (n === 1 ? 'paragraph' : 'paragraphs'),
    show: 'Show paragraphs',
    version: 'Version',
    fingerprint: 'Fingerprint',
    noVersion: 'No version',
  },
} as const

const WRAP = 'overflow-wrap:anywhere;word-break:break-word;min-width:0;max-width:100%'

function CoverageRow({
  docId,
  topic,
  passages,
  lang,
  numberLocale,
  renderPassage,
}: {
  docId: string
  topic: Topic
  passages: readonly LocalReadPassage[]
  lang: Lang
  numberLocale: string
  renderPassage: Props['renderPassage']
}) {
  const [open, setOpen] = useState(false)
  const tx = TEXT[lang]
  const n = passages.length
  const label = topicLabel(lang, topic)
  const countText = n.toLocaleString(numberLocale)

  if (topic === 'unclassified' && n === 0) {
    return (
      <li data-coverage-topic={topic} style={`${WRAP};padding:0.25rem 0`}>
        <strong>{label}</strong>: <span data-coverage-count>{countText}</span> · <span class="note">{tx.unclassifiedNone}</span>
      </li>
    )
  }
  if (n === 0) {
    return (
      <li data-coverage-topic={topic} style={`${WRAP};padding:0.25rem 0`}>
        <strong>{label}</strong>: <span data-coverage-count>{countText}</span> · {tx.none}
      </li>
    )
  }
  return (
    <li data-coverage-topic={topic} style={`${WRAP};padding:0.25rem 0`}>
      <details
        open={open}
        onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}
        style="min-width:0;max-width:100%"
      >
        <summary style={WRAP}>
          <strong>{label}</strong>: <span data-coverage-count>{countText}</span> {tx.paragraphs(n)}
          <span class="vh"> — {tx.show}</span>
        </summary>
        {open && (
          <div data-coverage-passages={docId}>
            {passages.map((p) => (
              <div key={p.key}>{renderPassage(p, topic)}</div>
            ))}
          </div>
        )}
      </details>
    </li>
  )
}

export function LocalReadCoverage({ read, lang, numberLocale, renderPassage }: Props) {
  const tx = TEXT[lang]
  // One pass over the existing groups: docId -> topic -> passages (document order is preserved).
  const index = useMemo(() => {
    const byDoc = new Map<string, Map<Topic, LocalReadPassage[]>>()
    for (const g of read.groups) {
      for (const p of g.passages) {
        let topics = byDoc.get(p.docId)
        if (topics === undefined) {
          topics = new Map()
          byDoc.set(p.docId, topics)
        }
        const list = topics.get(g.topic)
        if (list === undefined) topics.set(g.topic, [p])
        else list.push(p)
      }
    }
    return byDoc
  }, [read])

  return (
    <section class="local-read__coverage" aria-labelledby="local-read-coverage-heading" style="min-width:0;max-width:100%">
      <h3 class="review-h3" id="local-read-coverage-heading">{tx.heading}</h3>
      <p class="note">{tx.intro}</p>
      <p class="note" role="note">{tx.caveat}</p>
      {read.documents.map((d, i) => {
        const topics = index.get(d.id)
        const versionLabel =
          d.version === '' ? tx.noVersion : `${d.versionIsFingerprint ? tx.fingerprint : tx.version}: ${d.version}`
        const headingId = `local-read-coverage-source-${i}`
        return (
          <div key={d.id} data-coverage-source={d.id} role="group" aria-labelledby={headingId} style="min-width:0;max-width:100%">
            <h4 class="review-h3" id={headingId} style={WRAP}>
              <span class="review-literal">{d.title}</span> · {versionLabel}
            </h4>
            {d.empty && <p class="note">{tx.emptySource}</p>}
            <ul class="review-list" style="min-width:0;max-width:100%">
              {read.groups.map((g) => (
                <CoverageRow
                  key={g.topic}
                  docId={d.id}
                  topic={g.topic}
                  passages={topics?.get(g.topic) ?? []}
                  lang={lang}
                  numberLocale={numberLocale}
                  renderPassage={renderPassage}
                />
              ))}
            </ul>
          </div>
        )
      })}
    </section>
  )
}
