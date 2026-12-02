/**
 * example-desk.ts — reads the ARCHIVED Lantern Vault report (the static, already generated HTML under
 * public/examples) and extracts what the example case file shows first: the context the example user wrote,
 * the first final finding exactly as saved, and the passages that finding cites with their source texts.
 *
 * Nothing here interprets a contract, calls a model or creates text. Every string returned is copied
 * verbatim from the archived report (so it is in the language of that report and is never rewritten). The
 * positions printed in the report are re-checked against the source texts printed in the same report; a
 * passage whose position does not reproduce its literal is returned without a source (shown as not
 * checkable), never with invented offsets.
 *
 * The HTML is parsed with DOMParser into an inert document: scripts do not run and nothing is attached to
 * the page. Pure apart from DOMParser; no I/O.
 */

export interface DeskSource {
  readonly title: string
  /** The exact extracted text of the source, as printed in the archived report. */
  readonly text: string
  /** The identity lines the report prints for this source (identifier, version, length, fingerprint...). */
  readonly notes: readonly string[]
}

export interface DeskQuote {
  readonly literal: string
  /** "Source: …" and "version: …" exactly as the report prints them. */
  readonly sourceLabel: string
  readonly versionLabel: string
  readonly start: number | null
  readonly end: number | null
  /** The source whose text reproduces `literal` at [start, end); null when that could not be checked. */
  readonly source: DeskSource | null
  /** Presentation only: the passage carries the 20 or 45 day figure the example question turns on. */
  readonly primary: boolean
}

export interface DeskField {
  readonly label: string
  readonly items: readonly string[]
}

export interface DeskData {
  readonly contextLabel: string
  readonly context: string
  readonly assertion: string
  readonly quotes: readonly DeskQuote[]
  /** Fields of the finding other than quotes (who, missing premises, ...), labels as printed. */
  readonly fields: readonly DeskField[]
  readonly sources: readonly DeskSource[]
}

const text = (el: Element | null | undefined): string => (el && el.textContent ? el.textContent : '')
const kids = (el: Element): Element[] => Array.from(el.children)

function headingOf(field: Element): string {
  const h = kids(field).find((c) => /^H[2-6]$/.test(c.tagName))
  return h ? text(h).trim() : ''
}

function readSources(doc: Document): DeskSource[] {
  const out: DeskSource[] = []
  for (const pre of Array.from(doc.querySelectorAll('pre'))) {
    let title = ''
    const notes: string[] = []
    let prev = pre.previousElementSibling
    const between: Element[] = []
    while (prev !== null && prev.tagName !== 'H3') {
      between.unshift(prev)
      prev = prev.previousElementSibling
    }
    if (prev !== null) title = text(prev).trim()
    for (const el of between) if (el.tagName === 'P') notes.push(text(el).trim())
    out.push({ title, text: text(pre), notes })
  }
  return out
}

// One printed integer: plain digits, or digits grouped by thousands with ".", "," or a (non-breaking/thin)
// space ("1.234", "1,234", "1 234"). A zero is only valid as the single digit "0".
const POSITION_NUMBER = '(0|[1-9]\\d*|[1-9]\\d{0,2}(?:[.,\\u00a0\\u202f ]\\d{3})+)'
const POSITION_RANGE = new RegExp(
  '^([^\\d]*?)\\s*' + POSITION_NUMBER + '\\s*[\\u2013\\u2014-]\\s*' + POSITION_NUMBER + '\\s*$',
)

function readPosition(part: string): { start: number; end: number } | null {
  // "UTF-16" is the unit name, not a number: remove it as a whole token before reading digits, so its "16"
  // can never be taken as the first digits of the start offset.
  const cleaned = part.replace(/UTF[-\u2010\u2011\u2013]?16/gi, ' ').replace(/\s+/g, ' ').trim()
  const m = POSITION_RANGE.exec(cleaned)
  if (m === null || m[2] === undefined || m[3] === undefined) return null
  const start = Number(m[2].replace(/\D/g, ''))
  const end = Number(m[3].replace(/\D/g, ''))
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start >= 0 && end > start ? { start, end } : null
}

export function parseExampleReport(html: string): DeskData | null {
  if (typeof DOMParser === 'undefined') return null
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(html, 'text/html')
  } catch {
    return null
  }
  const claim = doc.querySelector('li.claim')
  if (claim === null) return null
  const assertionEl = kids(claim).find((c) => c.tagName === 'P' && c.classList.contains('assertion'))
  if (assertionEl === undefined) return null

  const sources = readSources(doc)
  const quotes: DeskQuote[] = []
  const fields: DeskField[] = []
  for (const field of kids(claim).filter((c) => c.tagName === 'DIV' && c.classList.contains('field'))) {
    const spans = Array.from(field.querySelectorAll('li.span.located'))
    if (spans.length > 0) {
      for (const li of spans) {
        const literal = text(li.querySelector('blockquote'))
        const parts = text(li.querySelector('p.meta')).split(' \u00b7 ').map((p) => p.trim())
        const pos = readPosition(parts[parts.length - 1] ?? '')
        const source =
          pos !== null ? (sources.find((s) => s.text.length >= pos.end && s.text.slice(pos.start, pos.end) === literal) ?? null) : null
        quotes.push({
          literal,
          sourceLabel: parts[1] ?? '',
          versionLabel: parts[2] ?? '',
          start: source !== null && pos !== null ? pos.start : null,
          end: source !== null && pos !== null ? pos.end : null,
          source,
          primary: /\b(20|45)\b/.test(literal),
        })
      }
    } else {
      const items = Array.from(field.querySelectorAll('li')).map((li) => text(li).trim()).filter((s) => s !== '')
      if (items.length > 0) fields.push({ label: headingOf(field), items })
    }
  }
  if (quotes.length === 0) return null
  const anyPrimary = quotes.some((q) => q.primary)

  let contextLabel = ''
  let context = ''
  for (const s of Array.from(doc.querySelectorAll('body > section'))) {
    if (s.querySelector('pre') !== null) continue
    const dl = kids(s).find((c) => c.tagName === 'DL')
    if (dl === undefined) continue
    contextLabel = text(dl.querySelector('dt')).trim()
    context = text(dl.querySelector('dd')).trim()
    break
  }

  return {
    contextLabel,
    context,
    assertion: text(assertionEl).trim(),
    quotes: anyPrimary ? quotes : quotes.map((q) => ({ ...q, primary: true })),
    fields,
    sources,
  }
}
