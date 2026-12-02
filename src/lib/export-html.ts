/**
 * export-html.ts — Wave C safe local printable HTML export (C1).
 *
 * Produces a SELF-CONTAINED, SCRIPT-FREE printable HTML report of a saved reading:
 * selected findings, original quotes, source identification, date, uncertainty/
 * limitations and provenance. Contract/user text is DATA: every dynamic value is
 * HTML-escaped (ING-4). No <script>, no external resources, no network, no upload,
 * no public link. The report is labeled a READING, not proof of acceptance.
 */
import type { AggregatedFinding } from './findings'
import type { LocaleCatalog, LocaleKey, Lang } from './locale'
import { contractLanguageNote } from './provenance-label'
import { t, tStr } from './locale'
import { classifyQuoteFragment } from './quote-fragment'

/** Escape the five HTML-significant characters. Applied to EVERY dynamic value. */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface ExportInput {
  readonly label: string
  readonly sourceHash: string
  readonly provenance: 'import' | 'synthetic-demo' | 'legacy-pending'
  readonly fixtureLang?: string
  /** The user-selected findings to include (may be empty — honest zero). */
  readonly selected: readonly AggregatedFinding[]
  /** Total findings available (for an honest "selected X of Y" line). */
  readonly totalAvailable: number
  readonly savedAt: string
  readonly lang: Lang
  /**
   * FULL-ANALYSIS-01 document-level synthesis, resolved for the active locale.
   * Rendered as a document-level section so the export carries the full analysis
   * (not only the selected cards). Optional (absent on rules/demo/legacy paths).
   */
  readonly synthesis?: {
    readonly scopeAndParties: string
    readonly practicalEffects: string
    readonly relationships: string
    readonly coverage: string
    readonly missingDocuments: readonly string[]
    /**
     * O1.1 (P-05): the missing documents with each item anchored to the paragraph
     * that references it (paragraph number when located, not-located marker
     * otherwise). The export can't link in-page, so it renders the paragraph number
     * as text. Absent → the plain joined list is used (parity/legacy).
     */
    readonly missingDocumentsAnchored?: readonly {
      readonly label: string
      readonly paragraphIndex: number | null
    }[]
    readonly overallUncertainty: string
  }
  /**
   * COMPREHENSION-WAVE (Jonás 2026-11-07): the OPTIONAL intended-use context the
   * user supplied before analysis, and their personal notes and open questions.
   * These are the reader's OWN annotations layered on the model analysis; they
   * are rendered in a clearly separate personal-review section, never mixed into
   * the model's findings. Absent/empty strings omit their lines.
   */
  readonly intendedUse?: string
  readonly notes?: string
  readonly questions?: string
  /** D7 / O3.1: the person's three things, resolved for display (label +
   *  optional restatement + the finding's consequence). */
  readonly threeThings?: readonly { readonly label: string; readonly restatement: string; readonly consequence: string }[]
  /**
   * 1.1: the LLM analysis provenance for the exported reading (model path only).
   * The meta list carries model, schema, status and truncation; the provenance
   * LABEL no longer says "Imported contract" for a live/replay/reconstructed
   * analysis. A reconstruction additionally renders the RECONSTRUCTED label as
   * real text. Absent on rules/demo/legacy exports.
   */
  readonly analysisProvenance?: {
    readonly kind: 'live' | 'replay' | 'reconstructed' | 'synthetic'
    readonly model: string | null
    readonly schemaVersion: string
    readonly status: string
    readonly truncated: boolean
    /** O2.2 (N+2): the backend raw-result id of the LIVE call this analysis came
     *  from (live/replay), so the export is traceable to a specific run. */
    readonly requestId?: string | null
    /** R0b: backend raw retention outcome; false renders a warning, absent renders nothing. */
    readonly rawSaved?: boolean
  }
  /** 5.1 (P3): "what this reading covered" for the export. */
  readonly coverage?: {
    readonly charsAnalyzed: number
    readonly truncated: boolean
    readonly rejectedUngrounded: number
    readonly provenanceKind: 'live' | 'replay' | 'reconstructed' | 'synthetic'
  }
  /** 1.5a / Defect 23: source language of the contract quotes (lang="es" on
   *  every quote, incl. the EN export). */
  readonly sourceLang?: 'es' | 'en' | null
  /** 1.3: the intended use RECORDED when a recon/replay analysis was produced,
   *  shown read-only and labelled as recorded (never attributed to the reader).
   *  `intendedUse` above is the TYPED use (marked not sent for recon/replay). */
  readonly recordedIntendedUse?: string
}

/**
 * Build the printable HTML document string. Deterministic for fixed inputs.
 * Caller is responsible for turning this into a Blob/print window; this function
 * performs NO I/O and emits NO script.
 */
export function buildPrintableHtml(input: ExportInput, catalog: LocaleCatalog): string {
  const esc = escapeHtml
  const tk = (k: LocaleKey) => esc(t(catalog, k))
  // K14/K13-F1: the contract-language sentence of a reconstructed export comes from the reading's data only.
  const langNote = contractLanguageNote(catalog, input.lang, input.sourceLang, 'reconstructed')
  const dateLocale = input.lang === 'es' ? 'es-MX' : 'en-US'
  const savedDisplay = (() => {
    try { return new Date(input.savedAt).toLocaleString(dateLocale, { dateStyle: 'medium', timeStyle: 'short' }) } catch { return input.savedAt }
  })()
  const provenanceLabel =
    // 1.1: a model analysis (live/replay/reconstructed/synthetic) is NOT labelled
    // "Imported contract". Prefer the analysis-provenance kind label when present.
    input.analysisProvenance
      ? tk(`prov.kind.${input.analysisProvenance.kind}` as LocaleKey)
      : input.provenance === 'synthetic-demo' ? tk('reader.mode.demo')
      : input.provenance === 'legacy-pending' ? tk('reader.mode.legacy')
      : tk('reader.mode.import')

  const findingRows = input.selected.length === 0
    ? `<p class="none">${tk('export.noneSelected')}</p>`
    : input.selected.map((f) => {
        const inl = f.inline
        const cat = inl ? inl.category : f.categoryKey ? tk(f.categoryKey as LocaleKey) : tk('export.primaryLc03')
        const stateLabel = inl ? inl.stateLabel : tk(f.labelKey as LocaleKey)
        const consequence = inl ? inl.consequence : tk(f.harmKey as LocaleKey)
        const caveat = inl ? inl.caveat : tk(f.caveatKey as LocaleKey)
        // Manifestation-and-ops 1c: export heading uses the same ordinal
        // accessible name as the screen — "Finding {n} of {total} · {location?}
        // · {short disadvantage}". The location segment is omitted when there is
        // no human location (never expose "offset N").
        const n = f.paragraphIndex + 1
        const total = input.totalAvailable
        const firstSentence = (consequence.split(/(?<=[.!?])\s/)[0] || consequence).trim()
        const shortWhat = firstSentence.length > 80
          ? firstSentence.slice(0, 80).replace(/\s+\S*$/, '').trimEnd() + '…'
          : firstSentence
        const locSeg = inl?.locationLabel
          ? `${inl.originLabel ? inl.originLabel + ' · ' : ''}${inl.locationLabel} · `
          : ''
        // 1.5a / Defect 23: every verbatim quote carries the source language.
        const langAttr = input.sourceLang ? ` lang="${input.sourceLang}"` : ''
        const frag = classifyQuoteFragment(f.literal)
        const openE = frag.openFragment ? '…' : ''
        const closeE = frag.closeFragment ? '…' : ''
        // 1.5b/1.5c: card field order MATCHES the screen (closure 2.5):
        // (1) heading + badge; (2) fixed hedge line (abusive only); (3)
        // consequence; (4) plain language; (5) verbatim quote; (6) hypothetical
        // example; (7) remaining fields, party FIRST.
        const parts = [
          '<section class="finding">',
          `<h3>${tk('findings.aria.finding')} ${esc(String(n))} ${tk('findings.aria.of')} ${esc(String(total))} · ${esc(locSeg)}${esc(shortWhat)}</h3>`,
          `<p class="finding-cat">${esc(cat)} — ${esc(stateLabel)}</p>`,
        ]
        // (2) fixed hedge line — abusive cards only, same slot as the screen.
        if (inl?.hedge) {
          parts.push(`<p class="hedge">${esc(inl.hedge)}</p>`)
        }
        // (3) consequence / possible disadvantage.
        parts.push(`<p class="harm"><span class="field-label">${tk('findings.field.consequence')}</span> ${esc(consequence)}</p>`)
        // (4) plain language, immediately before the verbatim quote.
        if (inl?.plainLanguage) {
          parts.push(`<p class="plain"><span class="field-label">${tk('findings.field.plain')}</span> ${esc(inl.plainLanguage)}</p>`)
        }
        // (5) support (operative literal) — verbatim source, escaped, with the
        // source language. 1g rule 5: "…" outside the quote marks + fragment cue.
        parts.push(`<p class="field-label">${tk('findings.field.support')}${frag.isFragment ? ' · ' + tk('findings.fragment') : ''}</p>`)
        parts.push(`<blockquote class="quote"${langAttr}>${esc(openE)}“${esc(f.literal)}”${esc(closeE)}</blockquote>`)
        // (6) hypothetical example, after the quote.
        if (inl?.illustrativeExample) {
          parts.push(`<p class="example"><span class="field-label">${tk('findings.field.example')}</span> ${esc(inl.illustrativeExample)}</p>`)
        }
        // (7) remaining fields — accepting party FIRST (closure 2.5 slot 7).
        if (inl?.party) {
          parts.push(`<p class="party"><span class="field-label">${tk('findings.field.party')}</span> ${esc(inl.party)}</p>`)
        }
        // Grounding context literal, when present.
        if (f.contextLiteral) {
          parts.push(`<p class="field-label">${tk('findings.field.context')}</p>`)
          parts.push(`<blockquote class="quote quote--context"${langAttr}>${esc(f.contextLiteral)}</blockquote>`)
        }
        // Material qualification / exception literal, when present.
        if (f.exceptionLiteral) {
          parts.push(`<p class="field-label">${tk('findings.field.qualification')}</p>`)
          parts.push(`<blockquote class="quote quote--exception"${langAttr}>${esc(f.exceptionLiteral)}</blockquote>`)
        }
        // Conditions / exceptions (LLM path, model-described prose).
        if (inl?.conditions) {
          parts.push(`<p class="conditions"><span class="field-label">${tk('findings.field.qualification')}</span> ${esc(inl.conditions)}</p>`)
        }
        // Cross-references.
        if (inl?.crossReferences && inl.crossReferences.length > 0) {
          parts.push(`<p class="crossrefs"><span class="field-label">${tk('findings.field.crossRefs')}</span> ${esc(inl.crossReferences.join(' · '))}</p>`)
        }
        // FULL-ANALYSIS-01: cross-clause related passages (verbatim, escaped).
        if (inl?.relatedPassages && inl.relatedPassages.length > 0) {
          parts.push(`<p class="field-label">${tk('findings.field.related')}</p>`)
          for (const rp of inl.relatedPassages) {
            const roleLabel = rp.role ? `<em>${esc(rp.role)}:</em> ` : ''
            parts.push(`<blockquote class="quote quote--related"${langAttr}>${roleLabel}${esc(rp.literal)}</blockquote>`)
          }
        }
        // FULL-ANALYSIS-01: benefit / mitigation in the document.
        if (inl?.benefitsOrAlternatives) {
          parts.push(`<p class="benefits"><span class="field-label">${tk('findings.field.benefits')}</span> ${esc(inl.benefitsOrAlternatives)}</p>`)
        }
        // FULL-ANALYSIS-01: HEDGED legal qualification, kept separate from facts.
        if (inl?.legalQualification) {
          parts.push(`<p class="legal"><span class="field-label">${tk('findings.field.legal')}</span> ${esc(inl.legalQualification)}</p>`)
        }
        // Unknown (what is unresolved and why).
        parts.push(`<p class="caveat"><span class="field-label">${tk('findings.field.unknown')}</span> ${esc(caveat)}</p>`)
        // 1.5c: the anchor/locator line appears ONLY when a real human location
        // exists (matching the screen, which shows the anchor only then). It
        // never repeats the category label at the end of a card.
        if (inl?.locationLabel) {
          parts.push(`<p class="anchor">${inl.originLabel ? esc(inl.originLabel) + ' · ' : ''}${esc(inl.locationLabel)}</p>`)
        } else if (!inl) {
          // Rules path only: the clause/source locator.
          parts.push(`<p class="anchor">${tk('export.clause')} §${f.paragraphIndex + 1} · ${esc((f.source ?? 'lc03').toUpperCase())}</p>`)
        }
        parts.push('</section>')
        return parts.join('')
      }).join('')

  // FULL-ANALYSIS-01: document-level synthesis section (full analysis, escaped).
  const synthesisSection = input.synthesis
    ? [
        `<h2>${tk('findings.synthesis.title')}</h2>`,
        '<section class="synthesis">',
        input.synthesis.scopeAndParties ? `<p><span class="field-label">${tk('findings.synthesis.scope')}</span> ${esc(input.synthesis.scopeAndParties)}</p>` : '',
        input.synthesis.practicalEffects ? `<p><span class="field-label">${tk('findings.synthesis.effects')}</span> ${esc(input.synthesis.practicalEffects)}</p>` : '',
        input.synthesis.relationships ? `<p><span class="field-label">${tk('findings.synthesis.relationships')}</span> ${esc(input.synthesis.relationships)}</p>` : '',
        input.synthesis.coverage ? `<p><span class="field-label">${tk('findings.synthesis.coverage')}</span> ${esc(input.synthesis.coverage)}</p>` : '',
        input.synthesis.missingDocuments.length > 0
          ? (input.synthesis.missingDocumentsAnchored && input.synthesis.missingDocumentsAnchored.length > 0
              ? [
                  `<div class="missing-docs"><p><span class="field-label">${tk('findings.synthesis.missing')}</span> ${tk('missing.intro')}</p>`,
                  '<ul class="missing-docs-list">',
                  ...input.synthesis.missingDocumentsAnchored.map((m) =>
                    m.paragraphIndex != null
                      ? `<li>${esc(m.label)} — ${esc(tStr(catalog, 'missing.viewClause', String(m.paragraphIndex + 1)))}</li>`
                      : `<li>${esc(m.label)} (${tk('missing.notLocated')})</li>`,
                  ),
                  '</ul></div>',
                ].join('\n')
              : `<p><span class="field-label">${tk('findings.synthesis.missing')}</span> ${esc(input.synthesis.missingDocuments.join(' · '))}</p>`)
          : '',
        input.synthesis.overallUncertainty ? `<p class="caveat"><span class="field-label">${tk('findings.synthesis.uncertainty')}</span> ${esc(input.synthesis.overallUncertainty)}</p>` : '',
        '</section>',
      ].join('\n')
    : ''

  // 5.1 (P3): "what this reading covered" section in the export (escaped DATA).
  const cov = input.coverage
  const covSection = cov
    ? [
        ...(cov.truncated ? [`<p class="truncated-notice" role="note">${tk('findings.truncatedNotice')}</p>`] : []),
        `<h2>${tk('coverage.title')}</h2>`,
        '<section class="coverage">',
        `<p><span class="field-label">${tk('coverage.charsAnalyzed')}</span> ${cov.provenanceKind === 'reconstructed' ? tk('coverage.notRetained') : esc(tk('coverage.charsValue').replace('{{s}}', cov.charsAnalyzed.toLocaleString(input.lang === 'es' ? 'es-MX' : 'en-US')))}</p>`,
        `<p><span class="field-label">${tk('coverage.completeness')}</span> ${cov.truncated ? tk('coverage.truncated') : tk('coverage.complete')}</p>`,
        `<p><span class="field-label">${tk('coverage.unlocated')}</span> ${cov.provenanceKind === 'reconstructed' ? tk('coverage.notRetained') : esc(tk('coverage.unlocatedValue').replace('{{s}}', String(cov.rejectedUngrounded)))}</p>`,
        `<p class="note">${tk('coverage.interpretationNote')}</p>`,
        '</section>',
      ].join('\n')
    : ''
  // notes and open questions, clearly separated from the model analysis. Each
  // line is escaped DATA; omitted when empty.
  const personalBits: string[] = []
  const isReplayKind = input.analysisProvenance?.kind === 'reconstructed' || input.analysisProvenance?.kind === 'replay'
  const langAttrUse = input.sourceLang ? ` lang="${input.sourceLang}"` : ''
  if (isReplayKind) {
    // 1.3: recorded use shown read-only, labelled as recorded (never "you
    // stated"/"sent"); lang="es" on the recorded value even in the EN export.
    const recorded = input.recordedIntendedUse && input.recordedIntendedUse.trim()
      ? `<span${langAttrUse}>${esc(input.recordedIntendedUse.trim())}</span>`
      : tk('comprehension.intendedUse.recordedBlank')
    personalBits.push(`<p><span class="field-label">${tk('comprehension.intendedUse.recordedLabel')}</span> ${recorded}</p>`)
    // The participant's TYPED use (if any), explicitly marked as NOT sent.
    if (input.intendedUse && input.intendedUse.trim()) {
      personalBits.push(`<p><span class="field-label">${tk('comprehension.intendedUse.label')}</span> ${esc(input.intendedUse.trim())}</p>`)
      personalBits.push(`<p class="note">${tk('comprehension.intendedUse.notSent')}</p>`)
    }
  } else if (input.intendedUse && input.intendedUse.trim()) {
    // Live/paste readings keep the current "use you stated (sent with the
    // analysis)" label — that attribution is truthful there.
    personalBits.push(`<p><span class="field-label">${tk('comprehension.intendedUse.readonlyLabel')}</span> ${esc(input.intendedUse.trim())}</p>`)
  }
  if (input.notes && input.notes.trim()) {
    personalBits.push(`<p><span class="field-label">${tk('comprehension.notes.label')}</span></p><p class="note">${esc(input.notes.trim())}</p>`)
  }
  if (input.questions && input.questions.trim()) {
    personalBits.push(`<p><span class="field-label">${tk('comprehension.questions.label')}</span></p><p class="note">${esc(input.questions.trim())}</p>`)
  }
  const personalSection = personalBits.length > 0
    ? [
        `<h2>${tk('comprehension.summary.title')}</h2>`,
        `<p class="reading-note">${tk('comprehension.summary.note')}</p>`,
        '<section class="personal">',
        ...personalBits,
        '</section>',
      ].join('\n')
    : ''

  // D7 / O3.1: the person's three things (label + optional restatement +
  // consequence). Not a ranking — the fixed line says so.
  const threeSection = (input.threeThings && input.threeThings.length > 0)
    ? [
        `<h2>${tk('export.threeHeading')}</h2>`,
        `<p class="note">${tk('export.threeNotRanking')}</p>`,
        '<ul class="three-things">',
        ...input.threeThings.map((tt) =>
          `<li><span class="field-label">${esc(tt.label)}</span>` +
          (tt.restatement && tt.restatement.trim() ? ` — ${esc(tt.restatement.trim())}` : '') +
          (tt.consequence && tt.consequence.trim() ? `<p class="note">${esc(tt.consequence.trim())}</p>` : '') +
          '</li>'),
        '</ul>',
      ].join('\n')
    : ''

  // Minimal self-contained styles; no external fonts/resources, no script.
  return [
    '<!doctype html>',
    `<html lang="${esc(input.lang)}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${tk('export.title')} — ${esc(input.label || tk('export.untitled'))}</title>`,
    '<style>',
    'body{font-family:Georgia,serif;max-width:48rem;margin:2rem auto;padding:0 1rem;color:#1a1a1a;line-height:1.5}',
    'h1{font-size:1.4rem}h2{font-size:1.1rem;border-bottom:1px solid #ccc;padding-bottom:.25rem}',
    '.meta{font-size:.85rem;color:#444}.meta dt{font-weight:bold}.meta dd{margin:0 0 .4rem 0;word-break:break-all}',
    '.synthesis{margin:1rem 0;padding:.75rem;border:1px solid #cbd;border-radius:4px;background:#f7f8fb}',
    '.finding{margin:1rem 0;padding:.75rem;border:1px solid #ddd;border-radius:4px}',
    '.harm{margin:.25rem 0}.caveat{margin:.25rem 0;color:#555;font-size:.9rem}',
    '.legal{margin:.25rem 0;color:#664;font-size:.9rem}.benefits{margin:.25rem 0;color:#264}',
    '.plain{margin:.25rem 0;color:#234}.example{margin:.25rem 0;color:#425;font-style:italic}',
    '.personal{margin:1rem 0;padding:.75rem;border:1px solid #cbd;border-radius:4px;background:#faf7fb}',
    '.note{margin:.5rem 0;padding:.5rem .75rem;border-left:3px solid #8a6aa0;background:#f6f2f8;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.quote{margin:.5rem 0;padding:.5rem .75rem;border-left:3px solid #999;background:#f6f6f6;font-style:italic;white-space:pre-wrap;overflow-wrap:anywhere}',
    '.quote--context{border-left-color:#6a7fb0}.quote--exception{border-left-color:#b08a3a;background:#fbf7ee}.quote--related{border-left-color:#7a9a6a;background:#f3f7f1}',
    '.field-label{font-weight:bold;font-size:.8rem;text-transform:uppercase;letter-spacing:.03em;color:#444}',
    '.anchor{font-family:monospace;font-size:.8rem;color:#666}',
    '.disclaimer{margin-top:1.5rem;padding:.75rem;border:1px dashed #999;font-size:.85rem;color:#333}',
    '.none{font-style:italic;color:#555}',
    '@media print{body{max-width:none;margin:0;color:#000}.finding,.synthesis,.personal{break-inside:avoid}details{display:block}details>summary{display:none}a[href]:after{content:""}}',
    '</style>',
    '</head>',
    '<body>',
    `<h1>${tk('export.title')}</h1>`,
    `<p class="reading-note">${tk('export.readingNote')}</p>`,
    // §3.5: non-affiliation line wherever a real service is named. The export's
    // `label` is the named service (e.g. "Dropbox") on a model-analysis reading;
    // shown for live/replay/reconstructed, not for the synthetic demo.
    ...(input.label && input.label.trim() && input.analysisProvenance && input.analysisProvenance.kind !== 'synthetic'
      ? [`<p class="non-affiliation" role="note">${esc(tStr(catalog, 'legal.nonAffiliation', input.label.trim()))}</p>`]
      : []),
    // 1.3: RECONSTRUCTED label as real DOM text in the export (never REPLAY/LIVE).
    ...(input.analysisProvenance?.kind === 'reconstructed'
      ? [`<p class="reconstructed-label" data-prov="reconstructed"><strong>RECONSTRUCTED</strong> · ${esc(tk('prov.reconstructed.label'))}${langNote ? ' ' + esc(langNote) : ''}</p>`]
      : []),
    '<section class="meta"><h2>' + tk('export.sourceHeading') + '</h2><dl>',
    `<dt>${tk('export.label')}</dt><dd>${esc(input.label || tk('export.untitled'))}</dd>`,
    // D8: ONE provenance row in words. With a model analysis, the kind label
    // ("Procedencia del análisis") is the single provenance row; the generic
    // "Origen" row is dropped to avoid showing provenance twice. Demo/rules
    // readings (no analysisProvenance) keep the generic origin row.
    ...(input.analysisProvenance
      ? [`<dt>${tk('export.prov.kind')}</dt><dd>${esc(tk(`prov.kind.${input.analysisProvenance.kind}` as LocaleKey))}</dd>`]
      : [`<dt>${tk('export.provenance')}</dt><dd>${esc(provenanceLabel)}</dd>`]),
    // 1.1 / D8: model-analysis meta. Status is shown IN WORDS; the raw status
    // token, model id and request id move under "Detalles técnicos".
    ...(input.analysisProvenance
      ? [
          `<dt>${tk('export.prov.status')}</dt><dd>${esc(input.analysisProvenance.status === 'ok' ? tk('export.statusWord.ok') : tk('export.statusWord.other'))}</dd>`,
          `<dt>${tk('export.prov.truncated')}</dt><dd>${esc(input.analysisProvenance.truncated ? tk('prov.yes') : tk('prov.no'))}</dd>`,
          ...(input.analysisProvenance.rawSaved === false
            ? [`<dt>${tk('export.prov.rawRetention')}</dt><dd class="raw-retention-warning" role="note">${esc(tk('prov.rawNotRetained'))}</dd>`]
            : []),
        ]
      : []),
    `<dt>${tk('export.sha256')}</dt><dd>${esc(input.sourceHash)}</dd>`,
    `<dt>${tk('export.generatedAt')}</dt><dd>${esc(savedDisplay)}</dd>`,
    `<dt>${tk('export.selectedCount')}</dt><dd>${esc(String(input.selected.length))} / ${esc(String(input.totalAvailable))}</dd>`,
    '</dl>',
    // D8: raw technical identifiers (model id, schema, raw status token, request
    // id) under a clearly-labelled technical-details line, not in the main meta.
    ...(input.analysisProvenance
      ? [`<p class="tech-details"><span class="field-label">${tk('export.techDetails')}</span> ` +
         `${tk('export.prov.model')}: ${esc(input.analysisProvenance.model ?? '—')} · ` +
         `${tk('export.prov.schema')}: ${esc(input.analysisProvenance.schemaVersion)} · ` +
         `${tk('export.prov.status')}: ${esc(input.analysisProvenance.status)}` +
         (input.analysisProvenance.requestId ? ` · ${tk('export.prov.requestId')}: ${esc(input.analysisProvenance.requestId)}` : '') +
         '</p>']
      : []),
    '</section>',
    synthesisSection,
    covSection,
    `<h2>${tk('export.findingsHeading')}</h2>`,
    // A2: the same label legend in the export (kind, not severity).
    input.selected.length > 0
      ? `<section class="legend"><p class="field-label">${tk('findings.legend.title')}</p>` +
        `<ul><li>${tk('findings.legend.disadvantage')}</li><li>${tk('findings.legend.abusive')}</li><li>${tk('findings.legend.flagged')}</li></ul>` +
        `<p class="note">${tk('findings.legend.notSeverity')}</p></section>`
      : '',
    findingRows,
    personalSection,
    threeSection,
    `<section class="disclaimer">${
      input.provenance === 'synthetic-demo'
        ? tk('export.disclaimer.demo')
        : isReplayKind
          ? tk('export.disclaimer.recorded')
          : tk('export.disclaimer')
    }</section>`,
    '</body>',
    '</html>',
  ].join('\n')
}
