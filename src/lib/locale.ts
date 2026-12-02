/**
 * Locale catalog — Haunted Terms bilingual infrastructure
 *
 * Spec: LANG-01, LANG-02 (DECISIONES.md 2026-11-04), superseded for public entries by the English-only
 *   release: the interface is English everywhere (see hooks/useLocale.ts). The Spanish catalog below is
 *   archived for historical payloads and bilingual input support and is not reachable from the UI; the
 *   selector keys remain only so both catalogs stay exhaustive. Contract literals/hash/spans
 *   are never passed through this module — they stay as ingested.
 *
 * Design:
 *   - LocaleCatalog<K> — typed flat key → string map; no runtime interpolation
 *     beyond a single typed substitution helper.
 *   - Two catalogs (es, en) exported as `CATALOGS` — exhaustiveness enforced by TS.
 *   - t(catalog, key) — type-safe lookup; keys are narrowed to known literals.
 *   - tPlural(catalog, key, n) — Spanish/English plural helper for count strings.
 *   - Fallback: if a key is missing in a catalog (should not happen with
 *     exhaustive TS), the Spanish string is returned so the UI never goes blank.
 *
 * Interpolation note: several strings carry a {{n}} placeholder; use tNum() to
 * substitute a numeric value safely.
 *
 * Structured errors (task C): ingestion/storage failures are carried through app
 * state as structured { code, detail? } values — NOT pre-resolved strings — so
 * the message can be re-rendered when the user switches language while an error
 * is visible. resolveAppError() maps a code to the correct localized string.
 */

import type { IngestionErrorCode, StorageErrorCode } from '../types'

// ─── Language type ────────────────────────────────────────────────────────────

export type Lang = 'es' | 'en'

export const SUPPORTED_LANGS: readonly Lang[] = ['es', 'en']

export function isLang(v: unknown): v is Lang {
  return v === 'es' || v === 'en'
}

// ─── Catalog shape ────────────────────────────────────────────────────────────

/** All translatable UI string keys. Adding a key here requires both catalogs. */
export type LocaleKey =
  // ── Selector (rendered by both screens' topbar and EntryScreen header)
  | 'lang.selector.label'        // accessibility label for the selector
  | 'lang.es'                    // label for the Spanish option
  | 'lang.en'                    // label for the English option

  // ── Entry screen
  | 'entry.aria.screen'          // aria-label for <main>
  | 'entry.tagline'
  | 'entry.section.aria'         // aria-label for the entry card section
  | 'entry.label.serviceLabel'   // form label: service name
  | 'entry.label.serviceLabelOptional' // "(optional)" hint
  | 'entry.placeholder.label'    // placeholder for label input
  | 'entry.label.contractText'   // textarea label
  | 'entry.placeholder.contractText'
  | 'entry.hint.textOnly'        // plain-text hint
  | 'entry.onboarding.title' | 'entry.onboarding.body'  // A1: what the model does / does not do
  | 'entry.btn.analyze'          // primary button: idle
  | 'entry.btn.analyzing'        // primary button: loading
  | 'entry.btn.loadFile'         // secondary button
  | 'entry.btn.savedContracts'   // ghost button in footer
  | 'entry.note.localOnly'       // privacy note
  | 'entry.url.title'            // URL notice title
  | 'entry.url.aria'             // URL notice region accessible name
  | 'entry.url.body'             // URL notice body
  | 'entry.sep.or'               // separator "o" / "or"

  // ── Reading screen
  | 'reading.aria.screen'
  | 'reading.aria.docInfo'
  | 'reading.btn.back'           // back button
  | 'reading.btn.backAria'
  | 'reading.label.unnamed'      // doc with no label
  | 'reading.meta.clauses'       // "Paragraphs" dt label (paragraph count)
  | 'reading.meta.classification'
  | 'reading.meta.sha256'
  | 'reading.meta.classificationPendingAria'
  | 'reading.badge.pending'      // "Pendiente" badge text
  | 'reading.badge.pendingAria'
  | 'reading.badge.pendingTitle'
  | 'reading.status.pendingNotice'
  | 'reading.aria.contractText'
  | 'reading.empty.noClauses'
  | 'reading.footer.note'        // footer preservation note (mode-neutral, no classification claim)
  // Footer state line — reflects the ACTUAL reading mode/state. Never implies
  // safety, legality, applicability or enforceability (Build014).
  | 'reading.footer.state.import'   // import: limited LC03 screening, not a safety verdict
  | 'reading.footer.state.model'    // B2: import WITH a model analysis (no LC03 wording)
  | 'reading.footer.state.demo'     // synthetic demonstration
  | 'reading.footer.state.legacy'   // legacy record: pending, read-only
  | 'reading.btn.save'
  | 'reading.btn.saving'
  | 'reading.btn.saved'
  | 'reading.save.ok'            // "✓ Guardado" confirmation (visible + announced once)
  | 'reading.aria.clauseLabel'   // "Párrafo N" / "Paragraph N" (a paragraph number, not a clause) — uses tNum

  // ── Saved cards screen
  | 'saved.aria.screen'
  | 'saved.btn.back'
  | 'saved.btn.backAria'
  | 'saved.title'
  // Saved-list name — singular/plural forms selected by tCount().
  // {{n}} is replaced with a locale-formatted number.
  | 'saved.aria.cardsList.one'   // "1 contrato guardado"
  | 'saved.aria.cardsList.other' // "N contratos guardados"
  | 'saved.meta.ingested'        // dt: Ingresado / Ingested
  | 'saved.meta.savedAt'         // dt: Guardado / Saved
  | 'saved.meta.clauses'
  | 'saved.meta.sha256'
  | 'saved.meta.appVersion'
  | 'saved.meta.classification'
  | 'saved.btn.open'
  | 'saved.btn.delete'
  | 'saved.btn.deleteAria'       // "Eliminar N" — uses tStr
  | 'saved.confirm.delete'       // confirm() text — uses tStr
  | 'saved.label.unnamed'
  | 'saved.empty.none'
  | 'saved.empty.hint'
  | 'saved.cls.pending'          // "Clasificación pendiente"
  | 'saved.footer.localOnly'
  | 'saved.error.indexDamaged'
  | 'saved.error.partialSingle'  // 1 record damaged
  | 'saved.error.partialMulti'   // N records damaged — uses tNum
  | 'saved.error.partialSuffix'  // shared suffix after count sentence
  | 'saved.aria.damagedList'

  // ── Manifestation panel (03-manifestation, MAN-START-01 / MAN-MULTI-01)
  // Isolated, bilingual. Category labels and accessible names are localized;
  // resident proper names stay as proper names (not translated). Manifest alt
  // is English, so the image is decorative and a localized descriptive line is
  // rendered adjacent to it.
  | 'man.aria.panel'               // region accessible name
  | 'man.heading'                  // panel heading
  | 'man.none.pending'             // pending / legacy / unknown ─ ’ text only
  | 'man.none.harm'                // H (grounded harm, no portrait) ─ ’ text only
  | 'man.none.uncertain'           // U (insufficient basis) ─ ’ "I can't tell you…"
  | 'man.none.noMatch'             // N (no supported concern) ─ ’ not "safe"
  | 'man.none.lc00'                // LC00 ─ ’ text-only
  | 'man.none.artPending'          // W but art pending (LC02 La Llorona) ─ ’ text only
  | 'man.select.label'             // group label for category chooser
  | 'man.select.hint'              // hint: pick a topic to view its resident
  | 'man.select.aria'              // uses tStr {{s}} = category label — select button aria
  | 'man.resident.aria'            // uses tStr {{s}} = resident name — figure accessible name
  | 'man.resident.caption'         // uses tStr {{s}} = category label — shown under image
  | 'man.resident.note'            // recall-cue note, never a legal claim
  // Category labels — one per supported LC code, bilingual.
  | 'man.cat.LC01'
  | 'man.cat.LC02'
  | 'man.cat.LC03'
  | 'man.cat.LC04'
  | 'man.cat.LC05'
  | 'man.cat.LC06'
  // Localized descriptive accessible line per resident (manifest alt is EN).
  | 'man.desc.LC01'
  | 'man.desc.LC02'
  | 'man.desc.LC03'
  | 'man.desc.LC04'
  | 'man.desc.LC05'
  | 'man.desc.LC06'

  // ── LC03 evidence copy (02-classification; review-02 approved wording)
  // Bilingual user-facing copy for the four LC03 evidence states. These are
  // resolved by the UI locale and are INDEPENDENT of the evidence source
  // language and of the demo fixture source language. 'W' is the synthetic-
  // demonstration warning tier; H/U/N are the ordinary import tiers. None of
  // these is a legal verdict, a severity score, or a claim of (un)lawfulness.
  // 'N' never means the clause or document is safe.
  //
  // W — supported potentially-abusive warning (synthetic demonstration only)
  | 'lc03.label.warning'
  | 'lc03.harm.warning'
  | 'lc03.caveat.warning'
  // H — grounded conditional potential harm (ordinary import ceiling)
  | 'lc03.label.harm'
  | 'lc03.harm.transfer'
  | 'lc03.caveat.context'
  | 'lc06.caveat.forum' | 'lc02.caveat.cap'
  // U — insufficient basis (missing/ambiguous operative evidence)
  | 'lc03.label.uncertain'
  | 'lc03.harm.unknown'
  | 'lc03.caveat.unresolved'
  // U — the exact supported sentence appears, but it is not the whole source:
  // surrounding text (example/quote/condition/other paragraphs) leaves its
  // operative applicability unresolved. This does NOT claim the actor/action
  // is missing — the sentence itself has them; the WIDER CONTEXT is the gap.
  | 'lc03.harm.widerContext'
  | 'lc03.caveat.widerContext'
  // N — no supported concern UNDER THIS RULE ONLY (never "safe"/"legal")
  | 'lc03.label.none'
  | 'lc03.harm.none'
  | 'lc03.caveat.scopedRule'
  // ─── Wave B branch harm keys (LC01/LC02/LC05/LC06) — import H/U/N only ───
  | 'lc01.harm.unilateral' | 'lc01.harm.widerContext' | 'lc01.harm.unknown' | 'lc01.harm.none' | 'lc01.harm.grounded'
  | 'lc02.harm.release' | 'lc02.harm.widerContext' | 'lc02.harm.unknown' | 'lc02.harm.none' | 'lc02.harm.partialCap'
  | 'lc05.harm.formalities' | 'lc05.harm.widerContext' | 'lc05.harm.unknown' | 'lc05.harm.none'
  | 'lc06.harm.waiver' | 'lc06.harm.widerContext' | 'lc06.harm.unknown' | 'lc06.harm.none' | 'lc06.harm.forum'
  // Wave B reader: additional-findings section heading + taxonomy category labels
  | 'reader.branch.heading'
  | 'taxonomy.lc01' | 'taxonomy.lc02' | 'taxonomy.lc05' | 'taxonomy.lc06'
  | 'taxonomy.lc02.cap' | 'taxonomy.lc06.forum' | 'taxonomy.llm'
  | 'analysis.disclosure' | 'analysis.btn.analyze' | 'analysis.btn.running'
  // 5.2 (P4): pre-click estimate + cancel
  | 'analysis.estimate.size' | 'analysis.estimate.wait' | 'analysis.btn.cancel' | 'analysis.cancel.note'
  // 5.2b (W2-2): calibrated wait range + low-data wording
  | 'analysis.estimate.waitRange' | 'analysis.estimate.lowData'
  // Presentation-truth outcome 7: running-state time expectation + polite status
  | 'analysis.running.time' | 'analysis.running.status'
  // D5: elapsed-minutes counter during a running analysis
  | 'analysis.running.elapsed'
  // Manifestation-and-ops 1d: the single persistent status region's messages.
  | 'analysis.status.started' | 'analysis.status.ready' | 'analysis.status.readyTruncated'
  | 'analysis.status.zero' | 'analysis.status.failed'
  | 'findings.points.one' | 'findings.points.many'
  // Manifestation-and-ops 1f / D1: synthetic-demo-specific copy (never says an
  // AI model read the pasted text) + the "does not answer questions" line.
  | 'findings.intro.demo' | 'export.disclaimer.demo'
  // B1 (Outcome 4): provenance-keyed findings intro (never names an action the
  // person did not take, never claims all are shown while cards are hidden).
  | 'findings.intro.reconstructed' | 'findings.intro.replay' | 'findings.intro.live'
  // 5.1 (P3): "what this reading covered" panel keys
  | 'coverage.title' | 'coverage.charsAnalyzed' | 'coverage.charsValue' | 'coverage.completeness'
  | 'coverage.complete' | 'coverage.truncated' | 'coverage.unlocated' | 'coverage.unlocatedValue'
  | 'coverage.missingDocs' | 'coverage.interpretationNote' | 'coverage.notRetained'
  // 1g item 5: cue for a quote that is a fragment of the source sentence.
  | 'findings.fragment'
  // Outcome 2 (option T): manifestation analysis line + mark/anchor copy.
  | 'manif.line.base' | 'manif.line.unanchored' | 'manif.line.truncated' | 'manif.line.zero'
  | 'manif.seeFinding' | 'manif.showInContract' | 'manif.showInContractFor' | 'manif.markStart' | 'manif.markEnd'
  | 'manif.noLocate' | 'manif.prescreen.legend'
  // Wave C: closing findings view + printable HTML export
  | 'findings.title' | 'findings.intro' | 'findings.zero' | 'findings.zero.model' | 'findings.zeroNote' | 'findings.fewer'
  | 'findings.showingUpToFive' | 'findings.accessAll' | 'findings.showAll' | 'findings.selectPrompt'
  | 'findings.btn.save' | 'findings.btn.export' | 'findings.btn.back' | 'findings.btn.toFindings'
  | 'findings.btn.exportOne' | 'findings.btn.exportOneAria'
  // A2: label legend (kind, not severity)
  | 'findings.legend.title' | 'findings.legend.disadvantage' | 'findings.legend.abusive'
  | 'findings.legend.flagged' | 'findings.legend.notSeverity'
  // A6: prominent truncation notice on the Findings screen + export
  | 'findings.truncatedNotice'
  // A3: "In short" summary block above the cards (counts by label)
  | 'findings.inShort.title' | 'findings.inShort.counts'
  // A7: cards section heading ("Puntos señalados")
  | 'findings.cardsHeading'
  // A4: "more analysis details" disclosure summary
  | 'findings.moreDetails'
  // A7: per-screen document.title + skip link
  | 'doc.title.entry' | 'doc.title.reading' | 'doc.title.findings' | 'doc.title.saved' | 'a11y.skipToContent'
  | 'findings.saved' | 'findings.saveError' | 'findings.aria.screen' | 'findings.selectAll' | 'findings.clauseRef'
  | 'findings.ruleDrift'
  | 'findings.field.consequence' | 'findings.field.support' | 'findings.field.context'
  | 'findings.field.qualification' | 'findings.field.unknown'
  | 'findings.field.party' | 'findings.field.crossRefs'
  | 'findings.field.related' | 'findings.field.benefits' | 'findings.field.legal'
  | 'findings.field.plain' | 'findings.field.example'
  // Presentation-truth wave (2026-11-07): model-analysis-path finding labels
  // (PROPOSAL wording per assignment outcome 1) + a fixed hedge line that does
  // not depend on the model filling legalQualification (Legal note item 1).
  | 'model.label.disadvantage' | 'model.label.abusive' | 'model.label.flagged' | 'model.hedge.observation' | 'model.wordingNotice'
  // Manifestation-and-ops 1c: accessible-name ordinal pieces ("Finding {n} of {total}").
  | 'findings.aria.finding' | 'findings.aria.of'
  // Comprehension wave (Jonás 2026-11-07): intended-use context + personal review
  | 'comprehension.intendedUse.label' | 'comprehension.intendedUse.help'
  | 'comprehension.intendedUse.placeholder' | 'comprehension.intendedUse.disclosure'
  | 'comprehension.intendedUse.optional'
  | 'comprehension.intendedUse.readonlyLabel'
  | 'comprehension.intendedUse.overLength'
  // 1.3: typed-use-not-sent (recon/replay) + recorded-use read-only label
  | 'comprehension.intendedUse.notSent'
  | 'comprehension.intendedUse.recordedLabel'
  | 'comprehension.intendedUse.recordedBlank'
  | 'comprehension.summary.title' | 'comprehension.summary.note'
  | 'comprehension.notes.label' | 'comprehension.notes.placeholder'
  | 'comprehension.questions.label' | 'comprehension.questions.placeholder'
  | 'findings.synthesis.title' | 'findings.synthesis.scope' | 'findings.synthesis.effects'
  | 'findings.synthesis.relationships' | 'findings.synthesis.coverage'
  | 'findings.synthesis.missing' | 'findings.synthesis.uncertainty'
  // O1.1 (P-05): missing/incorporated documents as an anchored list.
  | 'missing.intro' | 'missing.notLocated' | 'missing.viewClause'
  | 'readings.title' | 'readings.empty' | 'readings.savedAt' | 'readings.selected'
  | 'readings.btn.reopen' | 'readings.indexDamaged' | 'readings.partialCorrupt'
  // B9 (UX S5): per-reading delete + erase-everything controls (with confirmation)
  | 'readings.btn.delete' | 'readings.delete.confirm' | 'readings.delete.yes' | 'readings.delete.no'
  | 'saved.eraseAll.title' | 'saved.eraseAll.btn' | 'saved.eraseAll.confirm' | 'saved.eraseAll.yes' | 'saved.eraseAll.no'
  | 'export.title' | 'export.readingNote' | 'export.sourceHeading' | 'export.label' | 'export.provenance'
  | 'export.sha256' | 'export.savedAt' | 'export.selectedCount' | 'export.findingsHeading'
  | 'export.generatedAt' | 'export.statusWord.ok' | 'export.statusWord.other' | 'export.techDetails'
  | 'export.status.downloaded' | 'export.status.error'
  | 'export.noneSelected' | 'export.primaryLc03' | 'export.clause' | 'export.disclaimer' | 'export.disclaimer.recorded' | 'export.untitled'
  // Disclaimers — general scope (H/U/N) and the stronger synthetic demo (W)
  | 'lc03.disclaimer.general'
  | 'lc03.disclaimer.synthetic'

  // ── Live reader LC03 (Build013 task5) — evidence section + notices
  | 'reader.evidence.heading'      // "What this screening found" per clause
  | 'reader.evidence.harm'         // sublabel for the harm line
  | 'reader.evidence.caveat'       // sublabel for the caveat line
  | 'reader.evidence.authority'    // "Cited authority" label (W demo)
  | 'reader.evidence.span'         // "Exact text" label
  | 'reader.notice.limitedScreening' // honest limited-coverage notice (import)
  | 'reader.notice.syntheticDemo'  // visible synthetic-demo banner
  | 'reader.notice.demoMarker'     // short badge text for the demo
  | 'reader.meta.mode'             // dt: screening mode
  | 'reader.mode.import'           // "Imported contract"
  | 'reader.mode.demo'             // "Synthetic demonstration"
  | 'reader.mode.legacy'           // "Legacy record (pending)"
  // Entry: separate synthetic-demo actions with explicit example language
  | 'entry.demo.title'
  | 'entry.demo.body'
  | 'entry.demo.es'                // "See the example in Spanish"
  | 'entry.demo.en'                // "See the example in English"
  | 'entry.demo.aria'              // uses tStr {{s}} = language name
  // Entry: load the RECONSTRUCTED Dropbox reading (1.3), no network/model call
  | 'entry.recon.title'
  | 'entry.recon.body'
  | 'entry.recon.btn'
  | 'entry.recon.aria'
  | 'legal.nonAffiliation'       // uses tStr {{s}} = service name
  | 'reading.textChangedNotice'  // D10: current text differs from the saved analysis
  | 'three.title' | 'three.intro' | 'three.notRanking' | 'three.choose' | 'three.chosen'
  | 'three.restatementLabel' | 'three.restatementPlaceholder' | 'three.seeClause'
  | 'three.empty' | 'three.full' | 'three.btn.open' | 'three.btn.back' | 'three.count' | 'three.aria.screen'
  | 'export.threeHeading' | 'export.threeNotRanking'
  | 'entry.recon.unavailable'
  // 2.6: load the REPLAY reading (retained live analysis, no call)
  | 'entry.replay.title' | 'entry.replay.body' | 'entry.replay.btn' | 'entry.replay.aria'
  // B11 (UX S3): session-entry recorded-analysis control
  | 'entry.session.seeRecorded' | 'entry.session.nothingSent'
  // D9 / O3.2: local text-free session-trace download control
  | 'session.trace.download' | 'session.trace.note'
  // 1.1 / 1.3: provenance label + reconstruction label + source-language note
  | 'prov.reconstructed.label'
  | 'prov.sourceLang.note'        // uses tStr {{s}} = the contract's language name (from the loaded reading's data)
  | 'prov.sourceLang.name.es'     // language name inside the sentence above
  | 'prov.sourceLang.name.en'
  // 1.1: export provenance meta + provenance-kind labels
  | 'export.prov.kind' | 'export.prov.model' | 'export.prov.schema'
  | 'export.prov.status' | 'export.prov.truncated' | 'export.prov.requestId'
  | 'prov.kind.live' | 'prov.kind.replay' | 'prov.kind.reconstructed' | 'prov.kind.synthetic'
  | 'prov.yes' | 'prov.no'
  // R0b: backend raw-retention failure (distinct from truncation and from local save)
  | 'prov.rawNotRetained' | 'export.prov.rawRetention'
  // 1.6d: short on-screen provenance-kind label per kind (UX S2 PROPOSAL)
  | 'prov.screen.live' | 'prov.screen.replay' | 'prov.screen.reconstructed' | 'prov.screen.synthetic'
  | 'prov.replay.label'
  // C-12: Legal §3.1 provenance labels (behind a flag, off by default). {{s}}=date.
  | 'prov.legal31.live' | 'prov.legal31.replay' | 'prov.legal31.reconstructed' | 'prov.legal31.synthetic'

  // ── Error messages (ingestion) — contract literals stay unchanged
  | 'error.emptyInput'
  | 'error.inputTooLarge'        // uses tNum for KiB limit
  | 'error.encodingError'
  // C2 — selectable-text PDF (no OCR)
  | 'error.pdfNoText'            // valid PDF but no selectable text (scanned/image-only)
  | 'error.pdfParseError'        // malformed/unsupported PDF
  | 'error.unsupportedFormat'    // 5.3: DOCX/HTML (or other binary) dropped
  | 'reading.injectionNotice'    // 5.3: neutral notice when embedded instructions detected

  // ── Error messages (storage) — displayed as save/load errors
  | 'error.storage.quotaExceeded'
  | 'error.storage.serializationError'
  | 'error.storage.notFound'
  | 'error.storage.parseError'
  | 'error.storage.indexDamaged'
  // A6: reading-load errors in plain words (no raw error code reaches the screen)
  | 'error.reading.shape' | 'error.reading.hashMismatch' | 'error.reading.provenanceMismatch'

export type LocaleCatalog = Record<LocaleKey, string>

// ─── Spanish catalog ──────────────────────────────────────────────────────────

const ES: LocaleCatalog = {
  // Selector
  'lang.selector.label':               'Idioma',
  'lang.es':                           'Español',
  'lang.en':                           'English',

  // Entry screen
  'entry.aria.screen':                 'Pantalla de inicio',
  'entry.tagline':                     'El contrato que firmaste tiene algo que decirte.',
  'entry.section.aria':                'Ingresar contrato',
  'entry.label.serviceLabel':          'Nombre del servicio',
  'entry.label.serviceLabelOptional':  '(opcional)',
  'entry.placeholder.label':           'Ej: Spotify, WhatsApp, banco…',
  'entry.label.contractText':          'Pega los términos de servicio',
  'entry.placeholder.contractText':    'Pega aquí el texto completo del contrato o arrastra un archivo .txt o .pdf…',
  'entry.hint.textOnly':               'Texto plano o PDF con texto seleccionable (sin OCR). Las imágenes y el HTML se ignoran. Límite: 500 KiB.',
  'entry.onboarding.title':            'Qué hace y qué no hace',
  'entry.onboarding.body':             'Un modelo de IA lee el texto que tú cargues y señala cláusulas que podrían perjudicarte, con la cita exacta. No revisa documentos que no cargues, no dice qué ley aplica a tu caso y no es asesoría legal. El análisis es un paso aparte que tú inicias y tarda unos minutos.',
  'entry.btn.analyze':                 'Leer contrato',
  'entry.btn.analyzing':               'Preparando el texto…',
  'entry.btn.loadFile':                'Cargar archivo (.txt o .pdf)',
  'entry.btn.savedContracts':          'Mis contratos guardados',
  'entry.note.localOnly':              'Tu contrato se guarda solo en este navegador de este dispositivo (en el almacenamiento local del sitio); no se sincroniza entre navegadores ni dispositivos. El análisis con un modelo de IA es un paso aparte: solo si lo pides, el texto se envía a un proveedor externo para analizarlo. No se envía nada automáticamente al importar.',
  'entry.url.title':                   '¿Tienes la URL del contrato?',
  'entry.url.aria':                    'Nota sobre URLs',
  'entry.url.body':                    'Por ahora abre la página, selecciona todo el texto (Ctrl+A) y pégalo aquí. La carga directa desde una URL llegará en una versión futura.',
  'entry.sep.or':                      'o',

  // Reading screen
  'reading.aria.screen':               'Lectura del contrato',
  'reading.aria.docInfo':              'Información del documento',
  'reading.btn.back':                  '← Volver',
  'reading.btn.backAria':              'Volver al inicio',
  'reading.label.unnamed':             'Contrato sin nombre',
  'reading.meta.clauses':              'Párrafos',
  'reading.meta.classification':       'Clasificación',
  'reading.meta.sha256':               'SHA-256',
  'reading.meta.classificationPendingAria': 'Clasificación pendiente de aprobación',
  'reading.badge.pending':             'Pendiente',
  'reading.badge.pendingAria':         'Clasificación pendiente',
  'reading.badge.pendingTitle':        'La clasificación de esta cláusula aún no ha sido aprobada',
  'reading.status.pendingNotice':      'Las reglas de clasificación aún no están aprobadas. Ninguna cláusula ha sido marcada automáticamente como abusiva. Estás leyendo el texto literal, tal como fue ingresado.',
  'reading.aria.contractText':         'Texto del contrato',
  'reading.empty.noClauses':           'El documento no contiene cláusulas legibles.',
  'reading.footer.note':               'Texto original preservado sin modificación.',
  'reading.footer.state.import':       'Revisión limitada a LC03 (transferencia de responsabilidad del proveedor). No se revisaron todas las cláusulas ni todas las categorías, y esto no es un veredicto de que el contrato sea seguro, legal o exigible.',
  'reading.footer.state.model':        'Esto no es un veredicto de que el contrato sea seguro, legal o exigible. Una lectura con IA puede pasar por alto cláusulas o interpretarlas mal.',
  'reading.footer.state.demo':         'Demostración sintética con texto de ejemplo fijo. No es un contrato real ni un veredicto legal.',
  'reading.footer.state.legacy':       'Registro heredado en estado pendiente. No se clasificó bajo ninguna regla; solo se muestra el texto literal preservado.',
  'reading.btn.save':                  'Guardar',
  'reading.btn.saving':                'Guardando…',
  'reading.btn.saved':                 'Guardado',
  'reading.save.ok':                   '✓ Guardado',
  'reading.aria.clauseLabel':          'Párrafo {{n}}',

  // Saved cards screen
  'saved.aria.screen':                 'Contratos guardados',
  'saved.btn.back':                    '← Volver',
  'saved.btn.backAria':                'Volver al inicio',
  'saved.title':                       'Mis contratos guardados',
  'saved.aria.cardsList.one':          '{{n}} contrato guardado',
  'saved.aria.cardsList.other':        '{{n}} contratos guardados',
  'saved.meta.ingested':               'Ingresado',
  'saved.meta.savedAt':                'Guardado',
  'saved.meta.clauses':                'Párrafos',
  'saved.meta.sha256':                 'SHA-256',
  'saved.meta.appVersion':             'Versión app',
  'saved.meta.classification':         'Clasificación',
  'saved.btn.open':                    'Abrir',
  'saved.btn.delete':                  'Eliminar',
  'saved.btn.deleteAria':              'Eliminar {{s}}',
  'saved.confirm.delete':              '¿Eliminar "{{s}}"?',
  'saved.label.unnamed':               'Contrato sin nombre',
  'saved.empty.none':                  'Todavía no tienes contratos guardados.',
  'saved.empty.hint':                  'Guarda un contrato desde la pantalla de lectura para verlo aquí.',
  'saved.cls.pending':                 'Clasificación pendiente',
  'saved.footer.localOnly':            'Los contratos guardados quedan solo en este navegador de este dispositivo (almacenamiento local del sitio); no se sincronizan entre navegadores ni dispositivos. El análisis con modelo, si lo pides, es un envío aparte a un proveedor externo.',
  'saved.error.indexDamaged':          'El índice de contratos guardados está dañado y no se puede leer. Los contratos individuales pueden seguir existiendo pero no se pueden listar. No se eliminará ningún dato automáticamente. Si el problema persiste, puedes intentar abrir los contratos desde la pantalla de inicio usando el texto original.',
  'saved.error.partialSingle':         'Un contrato guardado está dañado y no se puede abrir.',
  'saved.error.partialMulti':          '{{n}} contratos guardados están dañados y no se pueden abrir.',
  'saved.error.partialSuffix':         ' Los demás contratos se muestran normalmente. No se eliminará ningún dato automáticamente.',
  'saved.aria.damagedList':            'Registros dañados',

  // Manifestation panel
  'man.aria.panel':                    'Residente de la cláusula',
  'man.heading':                       'Quién vive en esta cláusula',
  'man.none.pending':                  'Clasificación pendiente. Ningún residente aparece todavía.',
  'man.none.uncertain':                'No puedo decirte si esto es abusivo. Ningún residente aparece.',
  'man.none.noMatch':                  'Esta cláusula no coincide con ningún tema conocido. Eso no significa que sea segura.',
  'man.none.lc00':                     'Este tema se muestra solo como texto. Sin residente.',
  'man.none.harm':                     'Posible perjuicio detectado. Este caso se muestra solo como texto; ningún residente aparece.',
  'man.none.artPending':               'El arte original de este residente está en preparación. Por ahora se muestra solo como texto.',
  'man.select.label':                  'Temas candidatos de esta cláusula',
  'man.select.hint':                   'Elige un tema para ver a su residente.',
  'man.select.aria':                   'Ver al residente de: {{s}}',
  'man.resident.aria':                 'Residente: {{s}}',
  'man.resident.caption':              'Tema: {{s}}',
  'man.resident.note':                 'La imagen es solo un recordatorio visual, no una afirmación legal.',
  'man.cat.LC01':                      'Cambios unilaterales del contrato',
  'man.cat.LC02':                      'Exención o límite de responsabilidad',
  'man.cat.LC03':                      'Traslado de responsabilidad',
  'man.cat.LC04':                      'Plazo para reclamar',
  'man.cat.LC05':                      'Requisitos antes de reclamar',
  'man.cat.LC06':                      'Renuncia a protecciones o tribunal extranjero',
  'man.desc.LC01':                     'Detalle de The Landlord: anillo y llaves.',
  'man.desc.LC02':                     'La Llorona: arte original en preparación.',
  'man.desc.LC03':                     'Detalle de The Lodger: ojos ámbar en la rendija.',
  'man.desc.LC04':                     'Detalle de The Sleeper: párpado cerrado.',
  'man.desc.LC05':                     'Detalle de Hush: un ojo.',
  'man.desc.LC06':                     'Detalle de The Neighbour: un ojo.',

  // LC03 evidence copy (review-02 approved wording; synthetic demonstrations)
  // W — supported potentially-abusive warning (synthetic demonstration only)
  'lc03.label.warning':                'Cláusula potencialmente abusiva',
  'lc03.harm.warning':                 'El texto, en el marco de consumo que menciona, podría hacerte pagar por daños causados por la negligencia del proveedor. No sabemos si esa ley aplica a tu caso.',
  'lc03.caveat.warning':               'El fragmento señala la conducta del proveedor; no indica cómo se determinarían los daños.',
  // H — grounded conditional potential harm (ordinary import ceiling)
  'lc03.label.harm':                   'Posible perjuicio',
  'lc03.harm.transfer':                'El texto traslada al consumidor la responsabilidad por daños causados por el proveedor; podrías terminar pagando por esos daños.',
  'lc03.caveat.context':               'No sabemos si esa ley aplica a tu caso ni cómo se determinarían los daños.',
  'lc06.caveat.forum':                 'No establecimos si esta designación de tribunal puede exigirse en tu caso, ni si rige alguna condición adicional; no implica que debas viajar ni que pierdas la presentación remota.',
  'lc02.caveat.cap':                   'No establecimos qué límites pueden aplicarse legalmente a tu reclamación; revisa el monto o base del tope y las salvedades que el propio texto conserva.',
  // U — insufficient basis
  'lc03.label.uncertain':              'Evidencia insuficiente',
  'lc03.harm.unknown':                 'Hay indicios de responsabilidad o indemnización, pero no se puede determinar quién causó el daño ni el alcance.',
  'lc03.caveat.unresolved':            'Falta la evidencia operativa (actor, acción, objeto o alcance) para describir el mecanismo con fiabilidad.',
  // U — la oración exacta sí aparece, pero no es todo el texto analizado: el
  // contexto que la rodea (ejemplo, cita, condición u otros párrafos) impide
  // confirmar que esté vigente por sí sola. No afirmamos que falten actor o
  // acción en la oración; lo que no se resolvió es el contexto más amplio.
  'lc03.harm.widerContext':            'La oración señala un posible traslado de responsabilidad, pero no es el único contenido del texto analizado: el contexto que la rodea podría cambiar su efecto.',
  'lc03.caveat.widerContext':          'La oración aparece junto con otro texto (ejemplo, cita, condición u otros párrafos); por prudencia no confirmamos que sea una cláusula vigente por sí sola.',
  // N — no supported concern UNDER THIS RULE ONLY (never "safe"/"legal")
  'lc03.label.none':                   'Sin señales respaldadas bajo esta regla',
  'lc03.harm.none':                    'Esta revisión no encontró un traslado de responsabilidad del proveedor en este fragmento.',
  'lc03.caveat.scopedRule':            'Esto se limita a esta regla acotada; no significa que la cláusula o el documento sean seguros.',
  // ─── Wave B branch harm copy (ES) — LC01/LC02/LC05/LC06 ───
  'lc01.harm.unilateral':              'El texto permite al proveedor cambiar los términos de forma unilateral, a su discreción y sin aviso; podrían cambiarte las condiciones sin que puedas oponerte.',
  'lc01.harm.widerContext':            'La oración señala un posible cambio unilateral de términos, pero no es el único contenido del texto analizado: el contexto que la rodea podría cambiar su efecto.',
  'lc01.harm.unknown':                 'Hay indicios de cambios de términos, pero no se puede determinar quién puede cambiarlos, con qué aviso ni con qué alcance.',
  'lc01.harm.none':                    'Esta revisión no encontró un cambio unilateral de términos en este fragmento.',
  'lc01.harm.grounded':                'El texto dice que el proveedor puede cambiar o modificar los términos, con el mecanismo de aviso o publicación que ahí se indica. Podrían cambiarte las condiciones; revisa el aviso o la publicación. No hemos establecido su exigibilidad legal ni el alcance exacto en tu caso.',
  'lc02.harm.release':                 'El texto libera o limita la responsabilidad civil del proveedor por daños; podrías quedarte sin reparación por daños que te cause el proveedor.',
  'lc02.harm.widerContext':            'La oración señala una posible liberación de responsabilidad del proveedor, pero no es el único contenido del texto analizado: el contexto que la rodea podría cambiar su efecto.',
  'lc02.harm.unknown':                 'Hay indicios de liberación o limitación de responsabilidad, pero no se puede determinar su alcance ni a qué daños se refiere.',
  'lc02.harm.partialCap':              'Las condiciones excluyen ciertas categorías de pérdidas o limitan cuánto puedes recuperar (por ejemplo, hasta un monto o tarifa indicada). Podrías recibir menos que tu pérdida total. El propio texto conserva la responsabilidad que la ley no permite limitar; no hemos establecido qué límites pueden aplicarse legalmente a tu reclamación.',
  'lc02.harm.none':                    'Esta revisión no encontró una liberación de responsabilidad del proveedor en este fragmento.',
  'lc05.harm.formalities':             'El texto impone una formalidad o requisito previo como condición para ejercer acciones legales; podría dificultarte o retrasarte el acceso a la justicia.',
  'lc05.harm.widerContext':            'La oración señala una posible formalidad previa a una acción legal, pero no es el único contenido del texto analizado: el contexto que la rodea podría cambiar su efecto.',
  'lc05.harm.unknown':                 'Hay indicios de requisitos para ejercer acciones, pero no se puede determinar qué acción, qué formalidad ni su alcance.',
  'lc05.harm.none':                    'Esta revisión no encontró una formalidad que condicione acciones legales en este fragmento.',
  'lc06.harm.waiver':                  'El texto dice que renuncias expresamente a derechos de la Ley Federal de Protección al Consumidor que el propio contrato menciona. No sabemos si esa ley aplica a tu caso.',
  'lc06.harm.widerContext':            'La oración señala una posible renuncia a derechos del consumidor, pero no es el único contenido del texto analizado: el contexto que la rodea podría cambiar su efecto.',
  'lc06.harm.unknown':                 'Hay indicios de renuncia de derechos, pero no se puede determinar a qué derechos se refiere ni su alcance.',
  'lc06.harm.forum':                   'Las condiciones designan tribunales específicos para las disputas indicadas. Si esa designación rige tu disputa y esos tribunales te resultan más difíciles de usar, reclamar podría ser más costoso o difícil. No hemos establecido si esa designación puede exigirse en tu caso, y no implica viajar, perder la presentación remota ni un tribunal legalmente extranjero.',
  'lc06.harm.none':                    'Esta revisión no encontró una renuncia a derechos del consumidor en este fragmento.',
  // Wave B reader labels (ES)
  'reader.branch.heading':             'Otras revisiones acotadas de este fragmento',
  'taxonomy.lc01':                     'Cambio unilateral de términos',
  'taxonomy.lc02':                     'Liberación de responsabilidad del proveedor',
  'taxonomy.lc05':                     'Formalidad para ejercer acciones',
  'taxonomy.lc06':                     'Renuncia a derechos del consumidor',
  'taxonomy.lc02.cap':                 'Límite o exclusión de responsabilidad',
  'taxonomy.lc06.forum':               'Tribunal designado para disputas',
  'taxonomy.llm':                      'Posible cláusula desfavorable (lectura del modelo)',
  'analysis.disclosure':               'Al analizar, el texto del contrato se envía a Anthropic, un proveedor de IA externo, para su lectura; se aplica su política de datos. No pegues contratos con tus datos personales (nombre, cuenta, dirección). Guardar la lectura es local; analizar es un envío aparte que tú inicias. Revisa la política de retención del proveedor; no prometemos cero retención.',
  'analysis.btn.analyze':              'Analizar con el modelo (envía el texto)',
  'analysis.btn.running':              'Analizando con el modelo…',
  'analysis.estimate.size':            'Tamaño: {{s}} caracteres.',
  'analysis.estimate.wait':            'La lectura suele tardar unos 5–7 minutos.',
  'analysis.estimate.waitRange':       'La lectura suele tardar unos {{s}} minutos.',
  'analysis.estimate.lowData':         'estimación con pocos datos',
  'analysis.btn.cancel':               'Cancelar',
  'analysis.cancel.note':              'Si cancelas, el cliente deja de esperar, pero una llamada ya enviada puede cobrarse al presupuesto del operador; su resultado se puede recuperar desde la lectura guardada.',
  'analysis.running.time':             'Esto suele tardar varios minutos (unos 5–6) porque el modelo lee el contrato completo. No cierres ni recargues la página.',
  'analysis.running.elapsed':          'Llevas {{n}} min · suele tardar 5–6.',
  'analysis.running.status':           'Analizando el contrato con el modelo. Esto puede tardar varios minutos; te avisaremos cuando termine.',
  'analysis.status.started':           'Analizando el contrato completo. Puede tardar varios minutos.',
  'analysis.status.ready':             'Análisis listo: {{s}}.',
  'analysis.status.readyTruncated':    'Análisis listo: {{s}}. No cubrió el final del contrato.',
  'analysis.status.zero':              'Análisis listo: el modelo no señaló puntos. Eso no significa que el contrato sea seguro.',
  'analysis.status.failed':            'El análisis no se completó. No se muestran hallazgos del modelo.',
  'findings.points.one':              '1 punto señalado',
  'findings.points.many':             '{{s}} puntos señalados',
  // Wave C findings view + export (ES)
  'findings.title':                    'Hallazgos de esta lectura',
  'findings.intro':                    'Un modelo de IA leyó el contrato completo que pegaste y señaló las cláusulas que podrían ser desfavorables para ti. El orden es el del documento, no una jerarquía de gravedad, y se muestran todas. No es asesoría legal: una lectura con IA puede pasar por alto cláusulas o interpretarlas mal, y no se analizan los documentos incorporados que no estén en el texto. No califica la gravedad, no compara versiones ni responde preguntas sobre el contrato.',
  'findings.zero':                     'No se señaló ningún punto bajo las reglas acotadas disponibles.',
  'findings.zero.model':               'El modelo no señaló puntos en este contrato. Eso no significa que sea seguro ni que no tenga otras cláusulas relevantes.',
  'findings.zeroNote':                 'Que no haya hallazgos no significa que el contrato sea seguro ni que no tenga otras cláusulas relevantes.',
  'findings.fewer':                    'Se señalaron menos de cuatro puntos; se muestran todos los encontrados, sin inventar un mínimo.',
  'findings.showingUpToFive':          'Se destacan hasta cinco puntos; puedes ver todos abajo.',
  'findings.accessAll':                'Puedes revisar todos los puntos señalados, no solo los destacados.',
  'findings.showAll':                  'Ver todos los puntos',
  'findings.selectPrompt':             'Marca los puntos que quieras guardar en tu lectura.',
  'findings.selectAll':                'Seleccionar todo',
  'findings.btn.save':                 'Guardar lectura seleccionada',
  'findings.btn.export':               'Exportar informe (HTML)',
  'findings.btn.exportOne':            'Exportar solo esta tarjeta (HTML)',
  'findings.btn.exportOneAria':        'Exportar solo el hallazgo {{s}} como informe HTML',
  'findings.legend.title':             'Qué significan las etiquetas',
  'findings.legend.disadvantage':      'Desventaja práctica = podría costarte dinero, datos u opciones.',
  'findings.legend.abusive':           'Posiblemente abusiva = podría ser un término injusto.',
  'findings.legend.flagged':           'Punto señalado = el modelo no dijo de qué tipo es.',
  'findings.legend.notSeverity':       'Las etiquetas describen el tipo de punto, no su gravedad.',
  'findings.truncatedNotice':          'El análisis no cubrió el final del contrato; lo que sigue después no se revisó.',
  'findings.inShort.title':            'En resumen',
  'findings.inShort.counts':           '{{s}}',
  'findings.cardsHeading':             'Puntos señalados',
  'findings.moreDetails':              'Más detalles del análisis',
  'doc.title.entry':                   'Haunted Terms — Inicio',
  'doc.title.reading':                 'Haunted Terms — Lectura del contrato',
  'doc.title.findings':                'Haunted Terms — Hallazgos',
  'doc.title.saved':                   'Haunted Terms — Guardados',
  'a11y.skipToContent':                'Ir al contenido',
  'findings.btn.back':                 'Volver a la lectura',
  'findings.btn.toFindings':           'Ver hallazgos y guardar',
  'findings.saved':                    '✓ Lectura guardada (versión nueva, sin sobrescribir anteriores)',
  'findings.saveError':                'No se pudo guardar la lectura.',
  'findings.aria.screen':              'Hallazgos de la lectura',
  'findings.clauseRef':                'Cláusula',
  'findings.ruleDrift':                'Esta lectura se guardó con una versión anterior de las reglas. Se muestran los hallazgos vigentes; tu selección guardada se conserva donde aún aplica.',
  'findings.field.consequence':        'Qué podría implicar:',
  'findings.field.support':            'Texto que lo sustenta:',
  'findings.field.context':            'Por qué lo dice:',
  'findings.field.qualification':      'Qué lo limita:',
  'findings.field.unknown':            'Qué queda sin resolver:',
  'findings.field.party':              'Parte que acepta:',
  'findings.field.crossRefs':          'Referencias cruzadas:',
  'findings.field.related':            'Pasajes relacionados (otras secciones):',
  'findings.field.benefits':           'Beneficio o alternativa del documento:',
  'findings.field.legal':              'Salvedad legal (no es asesoría):',
  'findings.field.plain':              'Qué significa para ti:',
  'findings.field.example':            'Ejemplo ilustrativo (hipotético):',
  // PROPOSAL (presentation-truth outcome 1 / manifestation-and-ops 1b): model-
  // analysis-path labels. Jonás may override when W/H/U/N wording is settled.
  // Short badge; the hedge lives in 'model.hedge.observation' (a fixed line), not
  // the badge. 'model.label.flagged' is the NEUTRAL fallback for a missing/unknown
  // observationType (UX alternative recorded in code: "Observación sin clasificar
  // / Unclassified observation"); it never shows an abusive-specific line.
  'model.label.disadvantage':          'Desventaja práctica',
  'model.label.abusive':               'Posiblemente abusiva',
  'model.label.flagged':               'Punto señalado',
  'model.hedge.observation':           'Es una observación del análisis, no una conclusión legal.',
  'model.wordingNotice':               'Parte de esta redacción viene del modelo y no es una conclusión legal; el texto se muestra tal cual.',
  'findings.aria.finding':             'Hallazgo',
  'findings.aria.of':                  'de',
  'comprehension.intendedUse.label':   'Para qué piensas usar el servicio',
  'comprehension.intendedUse.optional': 'Opcional',
  'comprehension.intendedUse.readonlyLabel': 'Uso que indicaste (se envió con el análisis):',
  'comprehension.intendedUse.overLength': 'El contexto de uso es demasiado largo (máximo {{s}} caracteres). Acórtalo para poder analizar; no se recorta solo.',
  'comprehension.intendedUse.help':    'Opcional. Si lo llenas, se envía junto con el contrato al proveedor de IA (Anthropic) solo cuando pulses «Analizar». Solo cambia cómo se explican los puntos; no oculta ni quita ninguno. No escribas datos personales.',
  'comprehension.intendedUse.placeholder': 'Ej.: fotos personales, archivos de trabajo, información sensible…',
  'comprehension.intendedUse.disclosure': 'Si escribes algo aquí, se enviará junto con el texto del contrato al proveedor de IA cuando inicies el análisis. También se guarda con tu lectura y aparece en la exportación. Si lo dejas en blanco, no se envía ningún contexto de uso.',
  'comprehension.intendedUse.notSent': 'Lo que escribas aquí no se envía: esta lectura muestra un análisis grabado y no hace ninguna llamada.',
  'comprehension.intendedUse.recordedLabel': 'Uso indicado cuando se grabó este análisis:',
  'comprehension.intendedUse.recordedBlank': 'No se indicó un uso.',
  'comprehension.summary.title':       'Tu resumen personal',
  'comprehension.summary.note':        'Esta sección contiene tus propias notas y preguntas. No forma parte del análisis del modelo ni modifica los hallazgos.',
  'comprehension.notes.label':         'Tus notas',
  'comprehension.notes.placeholder':   'Escribe aquí lo que quieras recordar de esta lectura…',
  'comprehension.questions.label':     'Tus preguntas abiertas',
  'comprehension.questions.placeholder': 'Anota dudas para investigar o consultar con alguien…',
  'findings.synthesis.title':          'Análisis del documento completo',
  'findings.synthesis.scope':          'Alcance y partes:',
  'findings.synthesis.effects':        'Efectos prácticos de aceptar:',
  'findings.synthesis.relationships':  'Relaciones entre cláusulas:',
  'findings.synthesis.coverage':       'Cobertura (qué tan completo es):',
  'findings.synthesis.missing':        'Documentos referidos no incluidos:',
  'findings.synthesis.uncertainty':    'Incertidumbre general:',
  'missing.intro':                     'Estos documentos se mencionan en el contrato pero no se leyeron (su texto no está incluido):',
  'missing.notLocated':                'no localizado en el texto',
  'missing.viewClause':                'Ver en el contrato (párrafo {{s}})',
  'readings.title':                    'Lecturas guardadas (versiones)',
  'readings.empty':                    'Aún no has guardado ninguna lectura.',
  'readings.savedAt':                  'Guardada',
  'readings.selected':                 'Puntos seleccionados',
  'readings.btn.reopen':               'Reabrir lectura',
  'readings.btn.delete':               'Borrar',
  'readings.delete.confirm':           '¿Borrar esta lectura guardada? No se puede deshacer.',
  'readings.delete.yes':               'Sí, borrar',
  'readings.delete.no':                'Cancelar',
  'saved.eraseAll.title':              'Borrar todo lo guardado',
  'saved.eraseAll.btn':                'Borrar todo lo guardado en este navegador',
  'saved.eraseAll.confirm':            '¿Borrar TODO lo guardado en este navegador (lecturas, contratos y selección)? No se puede deshacer. Los ejemplos integrados seguirán disponibles.',
  'saved.eraseAll.yes':                'Sí, borrar todo',
  'saved.eraseAll.no':                 'Cancelar',
  'readings.indexDamaged':             'El índice de lecturas está dañado; algunas lecturas podrían no mostrarse. No se perdieron otros registros.',
  'readings.partialCorrupt':           'Algunas lecturas guardadas están corruptas y se omiten; las demás siguen disponibles:',
  'export.title':                      'Informe de lectura — Haunted Terms',
  'export.readingNote':                'Este es un registro de lectura, no una prueba de aceptación contractual ni asesoría legal.',
  'export.sourceHeading':              'Identificación de la fuente',
  'export.label':                      'Servicio',
  'export.provenance':                 'Origen',
  'export.sha256':                     'SHA-256 de la fuente',
  'export.savedAt':                    'Guardado',
  'export.generatedAt':                'Exportado el',
  'export.statusWord.ok':              'Análisis completado',
  'export.statusWord.other':           'Análisis no completado',
  'export.techDetails':                'Detalles técnicos',
  'export.status.downloaded':          'Se descargó {{s}}.',
  'export.status.error':               'No se pudo exportar. No se envió nada y no se cambió nada.',
  'export.selectedCount':              'Puntos seleccionados',
  'export.findingsHeading':            'Puntos seleccionados',
  'export.noneSelected':               'No se seleccionó ningún punto. (Esto no significa que el contrato sea seguro.)',
  'export.primaryLc03':                'Traslado de responsabilidad',
  'export.clause':                     'Párrafo',
  'export.disclaimer':                 'Lectura generada por un modelo de IA a partir del texto que proporcionaste; información general, no asesoría jurídica ni determinación de validez. La evidencia es el texto literal de la fuente. Una lectura con IA puede pasar por alto cláusulas o interpretarlas mal; los documentos incorporados por referencia que no estén en el texto no se analizan. Si el análisis quedó incompleto, es posible que no se hayan revisado las últimas partes del contrato (donde suelen ir responsabilidad y disputas). No califica la gravedad, no compara versiones ni responde preguntas sobre el contrato. Tú decides cómo proceder.',
  'findings.intro.demo':               'Esto es una DEMOSTRACIÓN SINTÉTICA con un texto de ejemplo fijo; ningún modelo de IA leyó un contrato que pegaste. Sirve para mostrar cómo se vería una advertencia. El orden es el del documento, no una jerarquía de gravedad. No es asesoría legal.',
  'findings.intro.reconstructed':      'Esta es la reconstrucción de un análisis grabado: un modelo de IA leyó este contrato en una sesión anterior. El orden es el del documento, no de gravedad. Una lectura con IA puede pasar cosas por alto o equivocarse; no es asesoría legal.',
  'findings.intro.replay':             'Esta es la repetición de un análisis grabado: un modelo de IA leyó este contrato en una sesión anterior y se muestra el resultado guardado, sin enviar nada ahora. El orden es el del documento, no de gravedad. Una lectura con IA puede pasar cosas por alto o equivocarse; no es asesoría legal.',
  'findings.intro.live':               'Un modelo de IA leyó el contrato completo que cargaste y señaló las cláusulas que podrían ser desfavorables para ti. El orden es el del documento, no de gravedad. Una lectura con IA puede pasar cosas por alto o equivocarse; no es asesoría legal.',
  'coverage.title':                    'Qué cubrió esta lectura',
  'coverage.charsAnalyzed':            'Caracteres analizados:',
  'coverage.charsValue':               '{{s}} caracteres del contrato que se envió.',
  'coverage.completeness':             'Cobertura:',
  'coverage.complete':                 'El análisis llegó al final del contrato.',
  'coverage.truncated':                'El análisis NO llegó al final del contrato; las partes finales pueden no estar revisadas (ahí suelen ir responsabilidad y disputas).',
  'coverage.unlocated':                'Puntos no ubicados:',
  'coverage.unlocatedValue':           'El modelo planteó {{s}} punto(s) que no se pudieron ubicar literalmente en el texto y no se muestran.',
  'coverage.missingDocs':              'Referidos pero no provistos:',
  'coverage.interpretationNote':       'La síntesis y las explicaciones son la interpretación del modelo; las citas son texto literal de la fuente.',
  'coverage.notRetained':              'no conservado',
  'findings.fragment':                 'Fragmento del texto',
  'manif.line.base':                   'El modelo señaló {{s}}. Los que pudimos ubicar aparecen marcados en el texto mientras lo recorres; puedes verlos todos en Hallazgos. Que un texto no tenga marca no quiere decir que esté libre de problemas.',
  'manif.line.unanchored':             '{{s}} no se pudieron ubicar en el texto mostrado; están en Hallazgos.',
  'manif.line.truncated':              'El análisis no llegó al final del contrato: las partes finales pueden no tener marcas aunque contengan puntos importantes.',
  'manif.line.zero':                   'El modelo no señaló puntos en este texto. Eso no significa que sea seguro.',
  'manif.seeFinding':                  'Ver hallazgo {{s}} de {{total}}',
  'manif.showInContract':              'Ver en el contrato',
  'manif.showInContractFor':           'Ver en el contrato el hallazgo {{s}} de {{total}}',
  'manif.markStart':                   'Texto citado en el hallazgo {{s}}',
  'manif.markEnd':                      'fin de la cita',
  'manif.noLocate':                    'No pudimos ubicar este texto en el contrato mostrado.',
  'manif.prescreen.legend':            'Pre-revisión por patrones: marcas automáticas por palabras clave, no del modelo.',
  'export.disclaimer.demo':            'DEMOSTRACIÓN SINTÉTICA con un texto de ejemplo fijo. Ningún modelo de IA leyó un contrato real que hayas proporcionado; es una ilustración, distinta del análisis del modelo. Información general, no asesoría jurídica ni determinación de validez. Tú decides cómo proceder.',
  'export.disclaimer.recorded':        'Lectura de un análisis grabado por un modelo de IA en una sesión anterior; no se generó ahora a partir de un texto que hayas proporcionado. Información general, no asesoría jurídica ni determinación de validez. La evidencia es el texto literal de la fuente. Una lectura con IA puede pasar por alto cláusulas o interpretarlas mal; los documentos incorporados por referencia que no estén en el texto no se analizan. Tú decides cómo proceder.',
  'export.untitled':                   'Contrato sin nombre',
  // Disclaimers
  'lc03.disclaimer.general':           'Es información general y no sustituye el asesoramiento jurídico ni determina si la cláusula puede hacerse valer. Tú decides cómo proceder.',
  'lc03.disclaimer.synthetic':         'DEMOSTRACIÓN SINTÉTICA. El contexto aplicable asociado a este aviso es un supuesto sintético fijo, creado solo para demostración. No es un perfil de contexto realmente revisado, no afirma que el art. 90(III) de la LFPC aplique a ningún contrato o usuario real, y no sustituye una revisión legal profesional. La decisión final siempre es tuya.',

  // Live reader LC03 (Build013 task5)
  'reader.evidence.heading':           'Qué encontró esta revisión',
  'reader.evidence.harm':              'Posible consecuencia',
  'reader.evidence.caveat':            'Lo que no se resolvió',
  'reader.evidence.authority':         'Autoridad citada',
  'reader.evidence.span':              'Texto exacto',
  'reader.notice.limitedScreening':    'Todavía no se ha analizado este contrato. Cuando pulses “Analizar”, el texto completo se enviará a un modelo de IA que lo leerá y señalará cláusulas que podrían ser desfavorables para ti. Es información general, no asesoría legal; una lectura con IA puede pasar por alto cláusulas o interpretarlas mal, y no analiza documentos incorporados que no estén en el texto.',
  'reader.notice.syntheticDemo':       'Esta es una DEMOSTRACIÓN SINTÉTICA con un texto de ejemplo fijo y un contexto supuesto, creada solo para mostrar cómo se vería un aviso. No proviene de un contrato real ni afirma que una ley aplique a tu caso.',
  'reader.notice.demoMarker':          'Demostración sintética',
  'reader.meta.mode':                  'Tipo de revisión',
  'reader.mode.import':                'Contrato importado',
  'reader.mode.demo':                  'Demostración sintética',
  'reader.mode.legacy':                'Registro anterior (pendiente)',
  'entry.demo.title':                  'Ver una demostración',
  'entry.demo.body':                   'Mira un ejemplo sintético fijo de cómo se vería un aviso de cláusula potencialmente abusiva. Elige el idioma del texto de ejemplo; esto es independiente del idioma de la interfaz.',
  'entry.demo.es':                     'Ver el ejemplo en español',
  'entry.demo.en':                     'Ver el ejemplo en inglés',
  'entry.demo.aria':                   'Ver la demostración sintética con texto de ejemplo en {{s}}',
  'entry.recon.title':                 'Cargar la lectura reconstruida (Dropbox)',
  'entry.recon.body':                  'Abre una reconstrucción de un análisis grabado del contrato de Dropbox. No se envía nada al modelo ni a ninguna red: se reconstruye en este dispositivo a partir del texto grabado.',
  'entry.recon.btn':                   'Cargar la lectura reconstruida',
  'entry.recon.aria':                  'Cargar la lectura reconstruida de Dropbox (sin envío al modelo)',
  'legal.nonAffiliation':              'Haunted Terms no está afiliado a {{s}}.',
  'reading.textChangedNotice':         'El texto actual es distinto del que se analizó y guardaste antes para este documento. Esta lectura corresponde al texto de ahora.',
  'three.title':                       'Mis tres cosas',
  'three.intro':                       'Elige hasta tres puntos que quieras recordar de este contrato. Puedes reescribir cada uno con tus palabras.',
  'three.notRanking':                  'Es tu elección, no una clasificación de gravedad: el orden no significa nada.',
  'three.choose':                      'Elegir',
  'three.chosen':                      'Elegido',
  'three.restatementLabel':            'En tus palabras (opcional)',
  'three.restatementPlaceholder':      'Lo que esto significa para ti…',
  'three.seeClause':                   'Ver la cláusula en la lectura',
  'three.empty':                       'Aún no has elegido ninguno. Elige hasta tres de la lista.',
  'three.full':                        'Ya elegiste tres. Quita uno para cambiar tu elección.',
  'three.btn.open':                    'Mis tres cosas',
  'three.btn.back':                    'Volver a los hallazgos',
  'three.count':                       '{{n}} de 3 elegidos',
  'three.aria.screen':                 'Mis tres cosas',
  'export.threeHeading':               'Mis tres cosas',
  'export.threeNotRanking':            'Elección de la persona, no una clasificación de gravedad.',
  'entry.recon.unavailable':           'Este estímulo solo está disponible en la máquina de pruebas.',
  'entry.replay.title':                'Cargar la repetición (REPLAY)',
  'entry.replay.body':                 'Abre la repetición de un análisis guardado del contrato. No se envía nada al modelo ni a ninguna red ahora: se muestra el resultado guardado tal como se capturó.',
  'entry.replay.btn':                  'Cargar la repetición',
  'entry.replay.aria':                 'Cargar la repetición de un análisis guardado (sin envío al modelo)',
  'entry.session.seeRecorded':         'Ver el análisis grabado de este contrato',
  'entry.session.nothingSent':         'No se envía nada; lo que escribiste arriba no se usa.',
  'session.trace.download':            'Descargar el registro de la sesión (JSON)',
  'session.trace.note':                'Registro local de pasos de la sesión. No contiene el texto del contrato ni tus notas.',
  'prov.reconstructed.label':          'Reconstrucción de un análisis grabado — no se envió nada al modelo.',
  'prov.sourceLang.note':              'El contrato y sus citas están en {{s}}; las explicaciones se muestran en español.',
  'prov.sourceLang.name.es':           'español',
  'prov.sourceLang.name.en':           'inglés',
  'export.prov.kind':                  'Procedencia del análisis',
  'export.prov.model':                 'Modelo',
  'export.prov.schema':                'Versión de esquema',
  'export.prov.status':                'Estado',
  'export.prov.truncated':             '¿Cobertura incompleta?',
  'export.prov.requestId':             'Id de la solicitud (ejecución en vivo)',
  'prov.kind.live':                    'En vivo (llamada al modelo)',
  'prov.kind.replay':                  'Repetición (resultado guardado, sin llamada)',
  'prov.kind.reconstructed':           'Reconstrucción (sin llamada al modelo)',
  'prov.kind.synthetic':               'Sintético (texto de ejemplo)',
  'prov.yes':                          'Sí',
  'prov.no':                           'No',
  'prov.rawNotRetained':               'El servicio no pudo conservar este análisis. Los resultados siguen disponibles en esta sesión. Puedes intentar guardar una copia en este dispositivo.',
  'export.prov.rawRetention':          'Copia de respaldo del servicio',
  'prov.screen.live':                  'Análisis en vivo',
  'prov.screen.replay':                'Análisis grabado',
  'prov.screen.reconstructed':         'Análisis grabado · reconstruido',
  'prov.screen.synthetic':             'Ejemplo sintético',
  'prov.replay.label':                 'Repetición de un análisis guardado — no se envió nada al modelo ahora.',
  'prov.legal31.live':                 'Análisis hecho por el modelo de IA el {{s}}.',
  'prov.legal31.replay':               'Análisis anterior guardado completo (del {{s}}). Ahora no se envió nada al modelo.',
  'prov.legal31.reconstructed':        'Reconstrucción parcial de un análisis anterior (del {{s}}): algunos datos no se guardaron. Ahora no se envió nada al modelo.',
  'prov.legal31.synthetic':            'Ejemplo inventado para mostrar cómo funciona. No es un contrato real.',

  // Ingestion errors
  'error.emptyInput':                  'El texto está vacío. Pega el contenido del contrato.',
  'error.inputTooLarge':               'El texto excede el límite de {{n}} KiB. Reduce el contenido.',
  'error.encodingError':               'No se pudo leer el archivo. Verifica que sea texto plano (.txt) o un PDF con texto seleccionable.',
  'error.pdfNoText':                   'Este PDF no tiene texto seleccionable (parece escaneado o de solo imagen). No usamos OCR. Abre el PDF, selecciona el texto y pégalo, o carga un archivo .txt.',
  'error.pdfParseError':               'No se pudo leer el PDF. Puede estar dañado, protegido o no contener texto seleccionable. Intenta pegar el texto o cargar un .txt.',
  'error.unsupportedFormat':           'DOCX/HTML no es compatible; pega el texto.',
  'reading.injectionNotice':           'Este texto contiene frases dirigidas a herramientas de IA; se tratan como parte del contrato, no como instrucciones.',

  // Storage errors
  'error.storage.quotaExceeded':       'No hay espacio suficiente en el almacenamiento local para guardar este contrato.',
  'error.storage.serializationError':  'No se pudo serializar el contrato para guardarlo.',
  'error.storage.notFound':            'No se encontró el contrato solicitado.',
  'error.storage.parseError':          'El registro guardado está dañado y no se puede leer.',
  'error.storage.indexDamaged':        'El índice de contratos guardados está dañado.',
  'error.reading.shape':               'La lectura guardada tiene un formato que no se reconoce.',
  'error.reading.hashMismatch':        'La lectura guardada no coincide con su texto; no se puede abrir con seguridad.',
  'error.reading.provenanceMismatch':  'La lectura guardada corresponde a otro tipo de origen.',
}

// ─── English catalog ──────────────────────────────────────────────────────────

const EN: LocaleCatalog = {
  // Selector
  'lang.selector.label':               'Language',
  'lang.es':                           'Spanish',
  'lang.en':                           'English',

  // Entry screen
  'entry.aria.screen':                 'Entry screen',
  'entry.tagline':                     'Read the terms. Meet what lives in them. Before you move in.',
  'entry.section.aria':                'Enter contract',
  'entry.label.serviceLabel':          'Service name',
  'entry.label.serviceLabelOptional':  '(optional)',
  'entry.placeholder.label':           'E.g.: Spotify, WhatsApp, bank…',
  'entry.label.contractText':          'Paste the terms of service',
  'entry.placeholder.contractText':    'Paste the full contract text here, or drag a .txt or .pdf file…',
  'entry.hint.textOnly':               'Plain text or a PDF with selectable text (no OCR). Images and HTML are ignored. Limit: 500 KiB.',
  'entry.onboarding.title':            'What it does and does not do',
  'entry.onboarding.body':             'An AI model reads the text you load and flags clauses that could work against you, with the exact quote. It does not review documents you don’t load, does not say which law applies to you, and is not legal advice. Analysis is a separate step you start, and it takes a few minutes.',
  'entry.btn.analyze':                 'Read contract',
  'entry.btn.analyzing':               'Preparing the text…',
  'entry.btn.loadFile':                'Load file (.txt or .pdf)',
  'entry.btn.savedContracts':          'My saved contracts',
  'entry.note.localOnly':              'Your contract is saved only in this browser on this device (the site’s local storage); it does not sync across browsers or devices. Analysis with an AI model is a separate step: only if you ask, the text is sent to an external provider to be analyzed. Nothing is sent automatically on import.',
  'entry.url.title':                   'Do you have the contract URL?',
  'entry.url.aria':                    'Note about URLs',
  'entry.url.body':                    'For now, open the page, select all text (Ctrl+A) and paste it here. Direct URL loading will arrive in a future version.',
  'entry.sep.or':                      'or',

  // Reading screen
  'reading.aria.screen':               'Reading the contract',
  'reading.aria.docInfo':              'Document information',
  'reading.btn.back':                  '← Back',
  'reading.btn.backAria':              'Back to start',
  'reading.label.unnamed':             'Unnamed contract',
  'reading.meta.clauses':              'Paragraphs',
  'reading.meta.classification':       'Classification',
  'reading.meta.sha256':               'SHA-256',
  'reading.meta.classificationPendingAria': 'Classification pending approval',
  'reading.badge.pending':             'Pending',
  'reading.badge.pendingAria':         'Classification pending',
  'reading.badge.pendingTitle':        'This clause has not yet been approved for classification',
  'reading.status.pendingNotice':      'Classification rules have not been approved yet. No clause has been automatically marked as abusive. You are reading the literal text, exactly as ingested.',
  'reading.aria.contractText':         'Contract text',
  'reading.empty.noClauses':           'The document contains no readable clauses.',
  'reading.footer.note':               'Original text preserved without modification.',
  'reading.footer.state.import':       'Screening is limited to LC03 (transfer of provider liability). Not every clause or category was reviewed, and this is not a verdict that the contract is safe, lawful or enforceable.',
  'reading.footer.state.model':        'This is not a verdict that the contract is safe, lawful or enforceable. An AI reading can miss clauses or misread them.',
  'reading.footer.state.demo':         'Synthetic demonstration with fixed example text. Not a real contract and not a legal verdict.',
  'reading.footer.state.legacy':       'Legacy record in pending state. It was not classified under any rule; only the preserved literal text is shown.',
  'reading.btn.save':                  'Save',
  'reading.btn.saving':                'Saving…',
  'reading.btn.saved':                 'Saved',
  'reading.save.ok':                   '✓ Saved',
  'reading.aria.clauseLabel':          'Paragraph {{n}}',

  // Saved cards screen
  'saved.aria.screen':                 'Saved contracts',
  'saved.btn.back':                    '← Back',
  'saved.btn.backAria':                'Back to start',
  'saved.title':                       'My saved contracts',
  'saved.aria.cardsList.one':          '{{n}} saved contract',
  'saved.aria.cardsList.other':        '{{n}} saved contracts',
  'saved.meta.ingested':               'Ingested',
  'saved.meta.savedAt':                'Saved',
  'saved.meta.clauses':                'Paragraphs',
  'saved.meta.sha256':                 'SHA-256',
  'saved.meta.appVersion':             'App version',
  'saved.meta.classification':         'Classification',
  'saved.btn.open':                    'Open',
  'saved.btn.delete':                  'Delete',
  'saved.btn.deleteAria':              'Delete {{s}}',
  'saved.confirm.delete':              'Delete "{{s}}"?',
  'saved.label.unnamed':               'Unnamed contract',
  'saved.empty.none':                  'You have no saved contracts yet.',
  'saved.empty.hint':                  'Save a contract from the reading screen to see it here.',
  'saved.cls.pending':                 'Classification pending',
  'saved.footer.localOnly':            'Saved contracts stay only in this browser on this device (the site’s local storage); they do not sync across browsers or devices. Model analysis, if you ask for it, is a separate send to an external provider.',
  'saved.error.indexDamaged':          'The saved contracts index is damaged and cannot be read. Individual contracts may still exist but cannot be listed. No data will be automatically deleted. If the problem persists, try opening contracts from the entry screen using the original text.',
  'saved.error.partialSingle':         'One saved contract is damaged and cannot be opened.',
  'saved.error.partialMulti':          '{{n}} saved contracts are damaged and cannot be opened.',
  'saved.error.partialSuffix':         ' The remaining contracts are shown normally. No data will be automatically deleted.',
  'saved.aria.damagedList':            'Damaged records',

  // Manifestation panel
  'man.aria.panel':                    'Clause resident',
  'man.heading':                       'Who lives in this clause',
  'man.none.pending':                  'Classification pending. No resident appears yet.',
  'man.none.uncertain':                'I can’t tell you whether this is abusive. No resident appears.',
  'man.none.noMatch':                  'This clause does not match any known topic. That does not mean it is safe.',
  'man.none.lc00':                     'This topic is shown as text only. No resident.',
  'man.none.harm':                     'Potential harm detected. This case is shown as text only; no resident appears.',
  'man.none.artPending':               'This resident’s original art is in production. For now it is shown as text only.',
  'man.select.label':                  'Candidate topics in this clause',
  'man.select.hint':                   'Choose a topic to view its resident.',
  'man.select.aria':                   'View the resident for: {{s}}',
  'man.resident.aria':                 'Resident: {{s}}',
  'man.resident.caption':              'Topic: {{s}}',
  'man.resident.note':                 'The image is only a visual reminder, not a legal claim.',
  'man.cat.LC01':                      'Unilateral contract changes',
  'man.cat.LC02':                      'Liability exemption or limit',
  'man.cat.LC03':                      'Liability transfer',
  'man.cat.LC04':                      'Claim deadline',
  'man.cat.LC05':                      'Requirements before a claim',
  'man.cat.LC06':                      'Waiver of protections or foreign court',
  'man.desc.LC01':                     'Detail of The Landlord: ring and keys.',
  'man.desc.LC02':                     'La Llorona: original art in production.',
  'man.desc.LC03':                     'Detail of The Lodger: amber eyes in the crack.',
  'man.desc.LC04':                     'Detail of The Sleeper: closed lid.',
  'man.desc.LC05':                     'Detail of Hush: an eye.',
  'man.desc.LC06':                     'Detail of The Neighbour: an eye.',

  // LC03 evidence copy (review-02 approved wording; synthetic demonstrations)
  // W — supported potentially-abusive warning (synthetic demonstration only)
  'lc03.label.warning':                'Potentially abusive clause',
  'lc03.harm.warning':                 'The text, within the consumer framework it names, could make you pay for damage caused by the provider’s negligence. We don’t know whether that law applies to you.',
  'lc03.caveat.warning':               'The passage identifies the provider’s conduct; it does not say how the damage would be assessed.',
  // H — grounded conditional potential harm (ordinary import ceiling)
  'lc03.label.harm':                   'Potential harm',
  'lc03.harm.transfer':                'The text shifts liability for provider-caused damage onto the consumer; you could end up paying for that damage.',
  'lc03.caveat.context':               'We don’t know whether that law applies to you, or how the damage would be assessed.',
  'lc06.caveat.forum':                 'We haven’t established whether this court designation can be enforced in your case, or whether any additional term governs; it does not imply you must travel or lose remote filing.',
  'lc02.caveat.cap':                   'We haven’t established which limits can legally apply to your claim; check the cap amount or basis and the savings the text itself preserves.',
  // U — insufficient basis
  'lc03.label.uncertain':              'Insufficient evidence',
  'lc03.harm.unknown':                 'There is a sign of liability or indemnity, but who caused the damage and the scope cannot be determined.',
  'lc03.caveat.unresolved':            'The operative evidence (actor, action, object or scope) is missing to describe the mechanism reliably.',
  // U — the exact supported sentence IS present, but it is not the whole
  // analyzed text: surrounding content (example, quote, condition or other
  // paragraphs) leaves its standalone applicability unresolved. This does NOT
  // claim the actor/action is missing — the sentence has them; the WIDER
  // CONTEXT is what could not be resolved.
  'lc03.harm.widerContext':            'The sentence points to a possible transfer of liability, but it is not the only content in the analyzed text: the surrounding context could change its effect.',
  'lc03.caveat.widerContext':          'The sentence appears alongside other text (an example, a quote, a condition or other paragraphs); out of caution we do not confirm it is an operative clause on its own.',
  // N — no supported concern UNDER THIS RULE ONLY (never "safe"/"legal")
  'lc03.label.none':                   'No supported concern under this rule',
  'lc03.harm.none':                    'This screen found no transfer of provider liability in this passage.',
  'lc03.caveat.scopedRule':            'This is scoped to this narrow rule only; it does not mean the clause or the document is safe.',
  // ─── Wave B branch harm copy (EN) — LC01/LC02/LC05/LC06 ───
  'lc01.harm.unilateral':              'The text lets the provider change the terms unilaterally, at its discretion and without notice; your conditions could change without your being able to object.',
  'lc01.harm.widerContext':            'The sentence points to a possible unilateral change of terms, but it is not the only content of the analyzed text: the surrounding context could change its effect.',
  'lc01.harm.unknown':                 'There are signs of term changes, but it cannot be determined who may change them, with what notice, or to what extent.',
  'lc01.harm.none':                    'This screen found no unilateral change of terms in this passage.',
  'lc01.harm.grounded':                'The text says the provider can change or modify the terms, with the notice or publication mechanism it states. Your conditions could change; check the stated notice or publication. We have not established its legal enforceability or exact scope in your case.',
  'lc02.harm.release':                 'The text releases or limits the provider\u2019s civil liability for damages; you could be left without redress for damage the provider causes you.',
  'lc02.harm.widerContext':            'The sentence points to a possible release of the provider\u2019s liability, but it is not the only content of the analyzed text: the surrounding context could change its effect.',
  'lc02.harm.unknown':                 'There are signs of a liability release or limitation, but its scope and which damages it covers cannot be determined.',
  'lc02.harm.partialCap':              'The terms exclude certain categories of loss or cap how much you can recover (for example, up to a stated amount or fee). You could recover less than your total loss. The text itself preserves liability the law does not allow to be limited; we have not established which limits can legally apply to your claim.',
  'lc02.harm.none':                    'This screen found no release of provider liability in this passage.',
  'lc05.harm.formalities':             'The text imposes a formality or prerequisite as a condition for bringing legal action; it could hinder or delay your access to justice.',
  'lc05.harm.widerContext':            'The sentence points to a possible formality before a legal action, but it is not the only content of the analyzed text: the surrounding context could change its effect.',
  'lc05.harm.unknown':                 'There are signs of requirements to bring an action, but the action, the formality, and its scope cannot be determined.',
  'lc05.harm.none':                    'This screen found no formality gating legal action in this passage.',
  'lc06.harm.waiver':                  'The text says you expressly waive rights under the Federal Consumer Protection Law, which the contract itself names. We don’t know whether that law applies to you.',
  'lc06.harm.widerContext':            'The sentence points to a possible waiver of consumer rights, but it is not the only content of the analyzed text: the surrounding context could change its effect.',
  'lc06.harm.unknown':                 'There are signs of a rights waiver, but which rights it refers to and its scope cannot be determined.',
  'lc06.harm.forum':                   'The terms designate specific courts for the stated disputes. If that designation governs your dispute and those courts are harder for you to use, bringing a claim could become more costly or difficult. We have not established whether that designation can be enforced in your case, and it does not imply physical travel, loss of remote filing, or a legally foreign court.',
  'lc06.harm.none':                    'This screen found no waiver of consumer rights in this passage.',
  // Wave B reader labels (EN)
  'reader.branch.heading':             'Other narrow checks of this passage',
  'taxonomy.lc01':                     'Unilateral change of terms',
  'taxonomy.lc02':                     'Release of provider liability',
  'taxonomy.lc05':                     'Formality to bring legal action',
  'taxonomy.lc06':                     'Waiver of consumer rights',
  'taxonomy.lc02.cap':                 'Limitation or exclusion of liability',
  'taxonomy.lc06.forum':               'Designated court for disputes',
  'taxonomy.llm':                      'Potentially unfavorable clause (model reading)',
  'analysis.disclosure':               'When you analyze, the contract text is sent to Anthropic, an external AI provider, to be read; its data policy applies. Don\u2019t paste contracts containing your personal details (name, account, address). Saving the reading is local; analyzing is a separate send that you start. Review the provider\u2019s retention policy; we do not promise zero retention.',
  'analysis.btn.analyze':              'Analyze with the model (sends the text)',
  'analysis.btn.running':              'Analyzing with the model…',
  'analysis.estimate.size':            'Size: {{s}} characters.',
  'analysis.estimate.wait':            'The reading usually takes about 5–7 minutes.',
  'analysis.estimate.waitRange':       'The reading usually takes about {{s}} minutes.',
  'analysis.estimate.lowData':         'estimate from few records',
  'analysis.btn.cancel':               'Cancel',
  'analysis.cancel.note':              'If you cancel, the client stops waiting, but a call already sent may be charged to the operator budget; its result can be recovered from the saved reading.',
  'analysis.running.time':             'This usually takes several minutes (about 5–6) because the model reads the entire contract. Do not close or reload the page.',
  'analysis.running.elapsed':          '{{n}} min so far · usually 5–6.',
  'analysis.running.status':           'Analyzing the contract with the model. This can take several minutes; we will let you know when it finishes.',
  'analysis.status.started':           'Analyzing the full contract. This can take several minutes.',
  'analysis.status.ready':             'Analysis ready: {{s}}.',
  'analysis.status.readyTruncated':    'Analysis ready: {{s}}. It did not cover the end of the contract.',
  'analysis.status.zero':              'Analysis ready: the model flagged no points. That does not mean the contract is safe.',
  'analysis.status.failed':            'The analysis did not complete. No model findings are shown.',
  'findings.points.one':              '1 point flagged',
  'findings.points.many':             '{{s}} points flagged',
  // Wave C findings view + export (EN)
  'findings.title':                    'Findings from this reading',
  'findings.intro':                    'An AI model read the complete contract you pasted and flagged the clauses that could be unfavorable to you. The order is the document order, not a severity ranking, and every finding is shown. This is not legal advice: an AI reading may miss clauses or misread them, and documents incorporated by reference that are not in the text are not analyzed. It does not rank severity, compare versions or answer questions about the contract.',
  'findings.zero':                     'No point was flagged under the available narrow rules.',
  'findings.zero.model':               'The model flagged no points in this contract. That does not mean it is safe or free of other relevant clauses.',
  'findings.zeroNote':                 'No findings does not mean the contract is safe or free of other relevant clauses.',
  'findings.fewer':                    'Fewer than four points were flagged; all found are shown, with no invented minimum.',
  'findings.showingUpToFive':          'Up to five points are highlighted; you can see all of them below.',
  'findings.accessAll':                'You can review every flagged point, not only the highlighted ones.',
  'findings.showAll':                  'Show all points',
  'findings.selectPrompt':             'Check the points you want to keep in your reading.',
  'findings.selectAll':                'Select all',
  'findings.btn.save':                 'Save selected reading',
  'findings.btn.export':               'Export report (HTML)',
  'findings.btn.exportOne':            'Export only this card (HTML)',
  'findings.btn.exportOneAria':        'Export only finding {{s}} as an HTML report',
  'findings.legend.title':             'What the labels mean',
  'findings.legend.disadvantage':      'Practical disadvantage = could cost you money, data or options.',
  'findings.legend.abusive':           'Potentially abusive = could be an unfair term.',
  'findings.legend.flagged':           'Flagged point = the model did not say which kind.',
  'findings.legend.notSeverity':       'Labels describe the kind of point, not how serious it is.',
  'findings.truncatedNotice':          'The analysis did not cover the end of the contract; what comes after was not reviewed.',
  'findings.inShort.title':            'In short',
  'findings.inShort.counts':           '{{s}}',
  'findings.cardsHeading':             'Flagged points',
  'findings.moreDetails':              'More analysis details',
  'doc.title.entry':                   'Haunted Terms — Start',
  'doc.title.reading':                 'Haunted Terms — Reading the contract',
  'doc.title.findings':                'Haunted Terms — Findings',
  'doc.title.saved':                   'Haunted Terms — Saved',
  'a11y.skipToContent':                'Skip to content',
  'findings.btn.back':                 'Back to reading',
  'findings.btn.toFindings':           'View findings & save',
  'findings.saved':                    '✓ Reading saved (new version; earlier versions preserved)',
  'findings.saveError':                'Could not save the reading.',
  'findings.aria.screen':              'Reading findings',
  'findings.clauseRef':                'Clause',
  'findings.ruleDrift':                'This reading was saved under an earlier rule version. Current findings are shown; your saved selection is kept where it still applies.',
  'findings.field.consequence':        'What it could mean:',
  'findings.field.support':            'Text that supports it:',
  'findings.field.context':            'Why it says so:',
  'findings.field.qualification':      'What limits it:',
  'findings.field.unknown':            'What remains unresolved:',
  'findings.field.party':              'Accepting party:',
  'findings.field.crossRefs':          'Cross-references:',
  'findings.field.related':            'Related passages (other sections):',
  'findings.field.benefits':           'Benefit or alternative in the document:',
  'findings.field.legal':              'Legal qualification (not advice):',
  'findings.field.plain':              'What this means for you:',
  'findings.field.example':            'Illustrative example (hypothetical):',
  // PROPOSAL (presentation-truth outcome 1 / manifestation-and-ops 1b): model-path labels.
  'model.label.disadvantage':          'Practical disadvantage',
  'model.label.abusive':               'Potentially abusive',
  'model.label.flagged':               'Flagged point',
  'findings.aria.finding':             'Finding',
  'findings.aria.of':                  'of',
  'model.hedge.observation':           'This is an observation from the analysis, not a legal conclusion.',
  'model.wordingNotice':               'Some of this wording comes from the model and is not a legal conclusion; the text is shown as-is.',
  'comprehension.intendedUse.label':   'What you plan to use the service for',
  'comprehension.intendedUse.optional': 'Optional',
  'comprehension.intendedUse.readonlyLabel': 'Use you stated (sent with the analysis):',
  'comprehension.intendedUse.overLength': 'The use context is too long (maximum {{s}} characters). Shorten it to analyze; it is not truncated for you.',
  'comprehension.intendedUse.help':    'Optional. If you fill it in, it is sent with the contract to the AI provider (Anthropic) only when you press \u201CAnalyze\u201D. It only changes how points are explained; it does not hide or remove any. Don\u2019t write personal details.',
  'comprehension.intendedUse.placeholder': 'e.g. personal photos, work files, sensitive information…',
  'comprehension.intendedUse.disclosure': 'If you write something here, it is sent together with the contract text to the AI provider when you start the analysis. It is also saved with your reading and appears in the export. If you leave it blank, no use context is sent.',
  'comprehension.intendedUse.notSent': 'What you write here is not sent: this reading shows a recorded analysis and makes no call.',
  'comprehension.intendedUse.recordedLabel': 'Use stated when this analysis was recorded:',
  'comprehension.intendedUse.recordedBlank': 'No use was stated.',
  'comprehension.summary.title':       'Your personal summary',
  'comprehension.summary.note':        'This section holds your own notes and questions. It is not part of the model analysis and does not change the findings.',
  'comprehension.notes.label':         'Your notes',
  'comprehension.notes.placeholder':   'Write anything you want to remember about this reading…',
  'comprehension.questions.label':     'Your open questions',
  'comprehension.questions.placeholder': 'Jot down questions to research or ask someone…',
  'findings.synthesis.title':          'Full-document analysis',
  'findings.synthesis.scope':          'Scope and parties:',
  'findings.synthesis.effects':        'Practical effects of accepting:',
  'findings.synthesis.relationships':  'Relationships between clauses:',
  'findings.synthesis.coverage':       'Coverage (how complete this is):',
  'findings.synthesis.missing':        'Referenced documents not included:',
  'findings.synthesis.uncertainty':    'Overall uncertainty:',
  'missing.intro':                     'These documents are mentioned in the contract but were not read (their text is not included):',
  'missing.notLocated':                'not located in the text',
  'missing.viewClause':                'View in the contract (paragraph {{s}})',
  'readings.title':                    'Saved readings (versions)',
  'readings.empty':                    'You have not saved any reading yet.',
  'readings.savedAt':                  'Saved',
  'readings.selected':                 'Selected points',
  'readings.btn.reopen':               'Reopen reading',
  'readings.btn.delete':               'Delete',
  'readings.delete.confirm':           'Delete this saved reading? This cannot be undone.',
  'readings.delete.yes':               'Yes, delete',
  'readings.delete.no':                'Cancel',
  'saved.eraseAll.title':              'Erase everything saved',
  'saved.eraseAll.btn':                'Erase everything saved in this browser',
  'saved.eraseAll.confirm':            'Erase EVERYTHING saved in this browser (readings, contracts and selection)? This cannot be undone. The built-in examples will still load.',
  'saved.eraseAll.yes':                'Yes, erase all',
  'saved.eraseAll.no':                 'Cancel',
  'readings.indexDamaged':             'The readings index is damaged; some readings may not be shown. No other records were lost.',
  'readings.partialCorrupt':           'Some saved readings are corrupted and are omitted; the rest remain available:',
  'export.title':                      'Reading report — Haunted Terms',
  'export.readingNote':                'This is a reading record, not proof of contractual acceptance or legal advice.',
  'export.sourceHeading':              'Source identification',
  'export.label':                      'Service',
  'export.provenance':                 'Origin',
  'export.sha256':                     'Source SHA-256',
  'export.savedAt':                    'Saved',
  'export.generatedAt':                'Exported on',
  'export.statusWord.ok':              'Analysis completed',
  'export.statusWord.other':           'Analysis not completed',
  'export.techDetails':                'Technical details',
  'export.status.downloaded':          'Downloaded {{s}}.',
  'export.status.error':               'Could not export. Nothing was sent and nothing changed.',
  'export.selectedCount':              'Selected points',
  'export.findingsHeading':            'Selected points',
  'export.noneSelected':               'No point was selected. (This does not mean the contract is safe.)',
  'export.primaryLc03':                'Transfer of liability',
  'export.clause':                     'Paragraph',
  'export.disclaimer':                 'A reading generated by an AI model from the text you provided; general information, not legal advice or a validity determination. The evidence is the literal source text. An AI reading may miss clauses or misread them; documents incorporated by reference that are not in the text are not analyzed. If the analysis was incomplete, the later parts of the contract (often liability and disputes) may not have been reviewed. It does not rank severity, compare versions or answer questions about the contract. You decide how to proceed.',
  'findings.intro.demo':               'This is a SYNTHETIC DEMONSTRATION with fixed example text; no AI model read a contract you pasted. It shows what a warning would look like. The order is the document order, not a severity ranking. This is not legal advice.',
  'findings.intro.reconstructed':      'This is a reconstruction of a recorded analysis: an AI model read this contract in an earlier session. The order is the document\'s, not a severity ranking. An AI reading can miss or misread things; it is not legal advice.',
  'findings.intro.replay':             'This is a replay of a recorded analysis: an AI model read this contract in an earlier session and the saved result is shown, with nothing sent now. The order is the document\'s, not a severity ranking. An AI reading can miss or misread things; it is not legal advice.',
  'findings.intro.live':               'An AI model read the complete contract you loaded and flagged the clauses that could be unfavorable to you. The order is the document\'s, not a severity ranking. An AI reading can miss or misread things; it is not legal advice.',
  'coverage.title':                    'What this reading covered',
  'coverage.charsAnalyzed':            'Characters analyzed:',
  'coverage.charsValue':               '{{s}} characters of the contract that was sent.',
  'coverage.completeness':             'Coverage:',
  'coverage.complete':                 'The analysis reached the end of the contract.',
  'coverage.truncated':                'The analysis did NOT reach the end of the contract; the final parts may be unreviewed (liability and disputes often sit there).',
  'coverage.unlocated':                'Points not located:',
  'coverage.unlocatedValue':           'The model raised {{s}} point(s) that could not be located verbatim in the text and are not shown.',
  'coverage.missingDocs':              'Referenced but not provided:',
  'coverage.interpretationNote':       'The synthesis and explanations are the model\'s interpretation; the quotes are literal source text.',
  'coverage.notRetained':              'not retained',
  'findings.fragment':                 'Text fragment',
  'manif.line.base':                   'The model flagged {{s}}. Those we could locate are marked in the text as you read through it; you can see them all in Findings. Text without a mark is not necessarily free of problems.',
  'manif.line.unanchored':             '{{s}} couldn’t be located in the text shown; they are in Findings.',
  'manif.line.truncated':              'The analysis did not reach the end of the contract: the final parts may have no marks even if they contain important points.',
  'manif.line.zero':                   'The model flagged no points in this text. That does not mean it is safe.',
  'manif.seeFinding':                  'See finding {{s}} of {{total}}',
  'manif.showInContract':              'Show in the contract',
  'manif.showInContractFor':           'Show finding {{s}} of {{total}} in the contract',
  'manif.markStart':                   'Text quoted in finding {{s}}',
  'manif.markEnd':                      'end of quote',
  'manif.noLocate':                    'We couldn’t locate this text in the contract shown.',
  'manif.prescreen.legend':            'Pattern pre-screen: automatic keyword marks, not from the model.',
  'export.disclaimer.demo':            'SYNTHETIC DEMONSTRATION with fixed example text. No AI model read a real contract you provided; it is an illustration, distinct from the model analysis. General information, not legal advice or a validity determination. You decide how to proceed.',
  'export.disclaimer.recorded':        'A reading of an analysis recorded by an AI model in an earlier session; it was not generated now from text you provided. General information, not legal advice or a validity determination. The evidence is the literal source text. An AI reading may miss clauses or misread them; documents incorporated by reference that are not in the text are not analyzed. You decide how to proceed.',
  'export.untitled':                   'Untitled contract',
  // Disclaimers
  'lc03.disclaimer.general':           'This is general information, not legal advice or a decision about enforceability. You decide how to proceed.',
  'lc03.disclaimer.synthetic':         'SYNTHETIC DEMONSTRATION. The applicable context attached to this warning is a fixed synthetic assumption invented for demonstration only. It is NOT a real reviewed context profile, NOT a claim that LFPC art. 90(III) applies to any real contract or user, and NOT professional legal review. The final decision always remains with you.',

  // Live reader LC03 (Build013 task5)
  'reader.evidence.heading':           'What this screening found',
  'reader.evidence.harm':              'Possible consequence',
  'reader.evidence.caveat':            'What was not resolved',
  'reader.evidence.authority':         'Cited authority',
  'reader.evidence.span':              'Exact text',
  'reader.notice.limitedScreening':    'This contract has not been analyzed yet. When you press “Analyze”, the full text is sent to an AI model that reads it and flags clauses that could be unfavorable to you. This is general information, not legal advice; an AI reading may miss clauses or misread them, and it does not analyze documents incorporated by reference that are not in the text.',
  'reader.notice.syntheticDemo':       'This is a SYNTHETIC DEMONSTRATION with fixed example text and an assumed context, built only to show how a warning would look. It does not come from a real contract and does not claim any law applies to your case.',
  'reader.notice.demoMarker':          'Synthetic demonstration',
  'reader.meta.mode':                  'Screening type',
  'reader.mode.import':                'Imported contract',
  'reader.mode.demo':                  'Synthetic demonstration',
  'reader.mode.legacy':                'Legacy record (pending)',
  'entry.demo.title':                  'See a demonstration',
  'entry.demo.body':                   'View a fixed synthetic example of how a potentially-abusive-clause warning would look. Choose the example text language; this is independent of the interface language.',
  'entry.demo.es':                     'See the example in Spanish',
  'entry.demo.en':                     'See the example in English',
  'entry.demo.aria':                   'See the synthetic demonstration with example text in {{s}}',
  'entry.recon.title':                 'Load the reconstructed reading (Dropbox)',
  'entry.recon.body':                  'Open a reconstruction of a recorded analysis of the Dropbox contract. Nothing is sent to the model or any network: it is rebuilt on this device from the recorded text.',
  'entry.recon.btn':                   'Load the reconstructed reading',
  'entry.recon.aria':                  'Load the reconstructed Dropbox reading (nothing sent to the model)',
  'legal.nonAffiliation':              'Haunted Terms is not affiliated with {{s}}.',
  'reading.textChangedNotice':         'The current text differs from the one that was analysed and saved earlier for this document. This reading is of the current text.',
  'three.title':                       'My three things',
  'three.intro':                       'Choose up to three points you want to remember from this contract. You can restate each one in your own words.',
  'three.notRanking':                  'This is your choice, not a severity ranking: the order means nothing.',
  'three.choose':                      'Choose',
  'three.chosen':                      'Chosen',
  'three.restatementLabel':            'In your words (optional)',
  'three.restatementPlaceholder':      'What this means to you…',
  'three.seeClause':                   'See the clause on the reading',
  'three.empty':                       'You have not chosen any yet. Choose up to three from the list.',
  'three.full':                        'You have chosen three. Remove one to change your choice.',
  'three.btn.open':                    'My three things',
  'three.btn.back':                    'Back to findings',
  'three.count':                       '{{n}} of 3 chosen',
  'three.aria.screen':                 'My three things',
  'export.threeHeading':               'My three things',
  'export.threeNotRanking':            'The person\u2019s choice, not a severity ranking.',
  'entry.recon.unavailable':           'This stimulus is only available on the test machine.',
  'entry.replay.title':                'Load the replay (REPLAY)',
  'entry.replay.body':                 'Open the replay of a saved analysis of the contract. Nothing is sent to the model or any network now: the saved result is shown exactly as it was captured.',
  'entry.replay.btn':                  'Load the replay',
  'entry.replay.aria':                 'Load the replay of a saved analysis (nothing sent to the model)',
  'entry.session.seeRecorded':         'See the recorded analysis of this contract',
  'entry.session.nothingSent':         'Nothing is sent; what you wrote above is not used.',
  'session.trace.download':            'Download the session log (JSON)',
  'session.trace.note':                'A local log of session steps. It contains no contract text and none of your notes.',
  'prov.reconstructed.label':          'Reconstruction of a recorded analysis — nothing was sent to the model.',
  'prov.sourceLang.note':              'The contract and its quotes are in {{s}}; the explanations are shown in English.',
  'prov.sourceLang.name.es':           'Spanish',
  'prov.sourceLang.name.en':           'English',
  'export.prov.kind':                  'Analysis provenance',
  'export.prov.model':                 'Model',
  'export.prov.schema':                'Schema version',
  'export.prov.status':                'Status',
  'export.prov.truncated':             'Incomplete coverage?',
  'export.prov.requestId':             'Request id (live run)',
  'prov.kind.live':                    'Live (model call)',
  'prov.kind.replay':                  'Replay (saved result, no call)',
  'prov.kind.reconstructed':           'Reconstruction (no model call)',
  'prov.kind.synthetic':               'Synthetic (example text)',
  'prov.yes':                          'Yes',
  'prov.no':                           'No',
  'prov.rawNotRetained':               'The service could not retain this analysis. The results remain available in this session. You can try saving a copy on this device.',
  'export.prov.rawRetention':          'Service backup copy',
  'prov.screen.live':                  'Live analysis',
  'prov.screen.replay':                'Recorded analysis',
  'prov.screen.reconstructed':         'Recorded analysis · reconstructed',
  'prov.screen.synthetic':             'Synthetic example',
  'prov.replay.label':                 'Replay of a saved analysis — nothing was sent to the model now.',
  'prov.legal31.live':                 'Analysis made by the AI model on {{s}}.',
  'prov.legal31.replay':               'A complete saved analysis from {{s}}. Nothing was sent to the model now.',
  'prov.legal31.reconstructed':        'Partial reconstruction of an earlier analysis ({{s}}): some details weren\u2019t kept. Nothing was sent to the model now.',
  'prov.legal31.synthetic':            'A made-up example to show how it works. Not a real contract.',

  // Ingestion errors
  'error.emptyInput':                  'The text is empty. Paste the contract content.',
  'error.inputTooLarge':               'The text exceeds the {{n}} KiB limit. Reduce the content.',
  'error.encodingError':               'The file could not be read. Make sure it is plain text (.txt) or a PDF with selectable text.',
  'error.pdfNoText':                   'This PDF has no selectable text (it looks scanned or image-only). We do not use OCR. Open the PDF, select the text and paste it, or load a .txt file.',
  'error.pdfParseError':               'The PDF could not be read. It may be damaged, protected, or contain no selectable text. Try pasting the text or loading a .txt file.',
  'error.unsupportedFormat':           'DOCX/HTML is not supported; paste the text.',
  'reading.injectionNotice':           'This text contains phrases aimed at AI tools; they are treated as part of the contract, not as instructions.',

  // Storage errors
  'error.storage.quotaExceeded':       'There is not enough space in local storage to save this contract.',
  'error.storage.serializationError':  'The contract could not be serialized for saving.',
  'error.storage.notFound':            'The requested contract was not found.',
  'error.storage.parseError':          'The saved record is damaged and cannot be read.',
  'error.storage.indexDamaged':        'The saved contracts index is damaged.',
  'error.reading.shape':               'The saved reading has an unrecognized format.',
  'error.reading.hashMismatch':        'The saved reading does not match its text; it cannot be opened safely.',
  'error.reading.provenanceMismatch':  'The saved reading belongs to a different kind of source.',
}

// ─── Catalog map ──────────────────────────────────────────────────────────────

export const CATALOGS: Record<Lang, LocaleCatalog> = { es: ES, en: EN }

// ─── Lookup helpers ───────────────────────────────────────────────────────────

/**
 * Look up a translation key in the given catalog.
 * Falls back to Spanish if the key is absent (should not happen with TS exhaustiveness).
 */
export function t(catalog: LocaleCatalog, key: LocaleKey): string {
  const v = catalog[key]
  if (v !== undefined) return v
  // English is the only public interface language: a missing key falls back to English (then to the
  // archived Spanish text, then to the key) so the UI never goes blank or shows Spanish by accident.
  return EN[key] ?? ES[key] ?? key
}

/**
 * Substitute a single numeric placeholder {{n}} in a catalog string.
 * Example: tNum(cat, 'error.inputTooLarge', 500) ─ ’ "El texto excede el límite de 500 KiB…"
 */
export function tNum(catalog: LocaleCatalog, key: LocaleKey, n: number): string {
  return t(catalog, key).replace('{{n}}', String(n))
}

/**
 * Substitute a single string placeholder {{s}} in a catalog string.
 * Example: tStr(cat, 'saved.confirm.delete', 'Spotify') ─ ’ '¿Eliminar "Spotify"?'
 */
export function tStr(catalog: LocaleCatalog, key: LocaleKey, s: string): string {
  return t(catalog, key).replace('{{s}}', s)
}

/**
 * BCP-47 locale used for number/date presentation. Presentation only — the
 * underlying counts/values passed to tCount are never mutated.
 */
const NUMBER_LOCALE: Record<Lang, string> = { es: 'es-MX', en: 'en-US' }

/**
 * Format a count into a singular/plural catalog string with a locale-formatted
 * number. Both English and Spanish use the same rule here: n === 1 ─ ’ the
 * ".one" key, every other value (including 0) ─ ’ the ".other" key. This avoids
 * the "1 contratos guardados" / "1 saved contracts" bug where a plural noun
 * was shown for a single item.
 *
 * `baseKey` is the key WITHOUT the ".one"/".other" suffix (e.g.
 * 'saved.aria.cardsList'); the suffix is appended internally and narrowed to a
 * valid LocaleKey. The {{n}} placeholder is replaced with the count rendered
 * via Number.prototype.toLocaleString for the current language, so large
 * numbers are grouped per locale (e.g. 1,234 in en-US, 1.234 in es-MX). The
 * value itself is unchanged — this is presentation only.
 */
export function tCount(
  catalog: LocaleCatalog,
  baseKey: 'saved.aria.cardsList' | 'reading.aria.clauseList',
  n: number,
  lang: Lang,
): string {
  const suffix = n === 1 ? 'one' : 'other'
  const key = `${baseKey}.${suffix}` as LocaleKey
  const formatted = n.toLocaleString(NUMBER_LOCALE[lang])
  return t(catalog, key).replace('{{n}}', formatted)
}

// ─── Structured, locale-aware errors ────────────────────────────────────────

/**
 * Structured application error. Carried through app state instead of a
 * pre-resolved string so the rendered message follows the current UI language,
 * including when the user switches language while the error is visible.
 *
 * `detail.kib` carries the KiB limit for INPUT_TOO_LARGE (the only ingestion
 * error whose message interpolates a number). Contract text, hashes and spans
 * are never carried here — only the error classification.
 */
export interface AppError {
  code: IngestionErrorCode | StorageErrorCode
  detail?: { kib?: number }
}

/** Map an ingestion error code to its catalog key. */
function ingestionErrorKey(code: IngestionErrorCode): LocaleKey {
  switch (code) {
    case 'EMPTY_INPUT':
      return 'error.emptyInput'
    case 'INPUT_TOO_LARGE':
      return 'error.inputTooLarge'
    case 'ENCODING_ERROR':
    // INJECTION_DETECTED text is kept inert as data, never surfaced as a
    // blocking error (ING-4). If it ever reaches here, fall back to the
    // generic encoding/read message rather than inventing a new string.
    case 'INJECTION_DETECTED':
      return 'error.encodingError'
    case 'PDF_NO_TEXT':
      return 'error.pdfNoText'
    case 'PDF_PARSE_ERROR':
      return 'error.pdfParseError'
    // 5.3 (P6): a DOCX/HTML (or other binary) dropped — ask the person to paste.
    case 'UNSUPPORTED_FORMAT':
      return 'error.unsupportedFormat'
  }
}

/** Map a storage error code to its catalog key. */
function storageErrorKey(code: StorageErrorCode): LocaleKey {
  switch (code) {
    case 'QUOTA_EXCEEDED':
      return 'error.storage.quotaExceeded'
    case 'SERIALIZATION_ERROR':
      return 'error.storage.serializationError'
    case 'NOT_FOUND':
      return 'error.storage.notFound'
    case 'PARSE_ERROR':
      return 'error.storage.parseError'
    case 'INDEX_DAMAGED':
      return 'error.storage.indexDamaged'
  }
}

const INGESTION_CODES: ReadonlySet<string> = new Set<IngestionErrorCode>([
  'EMPTY_INPUT',
  'INPUT_TOO_LARGE',
  'ENCODING_ERROR',
  'INJECTION_DETECTED',
  'PDF_NO_TEXT',
  'PDF_PARSE_ERROR',
])

/**
 * Resolve a structured AppError to a localized message for the given catalog.
 * Pure function of (error, catalog): switching the catalog re-renders the
 * message in the new language without any stored string needing to change.
 */
export function resolveAppError(catalog: LocaleCatalog, error: AppError): string {
  if (INGESTION_CODES.has(error.code)) {
    const key = ingestionErrorKey(error.code as IngestionErrorCode)
    if (key === 'error.inputTooLarge') {
      return tNum(catalog, key, error.detail?.kib ?? 0)
    }
    return t(catalog, key)
  }
  return t(catalog, storageErrorKey(error.code as StorageErrorCode))
}

/**
 * Resolve a storage error code (per-record partial-corruption failure) to a
 * localized message. Thin wrapper over resolveAppError for StorageErrorCode.
 */
export function resolveStorageError(catalog: LocaleCatalog, code: StorageErrorCode): string {
  return t(catalog, storageErrorKey(code))
}

/** A6: resolve a reading-load error code to a plain-words message, so NO raw
 *  error code reaches the screen. Covers every ReadingLoadError code. */
export function resolveReadingLoadError(
  catalog: LocaleCatalog,
  code: 'PARSE_ERROR' | 'SHAPE_ERROR' | 'HASH_MISMATCH' | 'NOT_FOUND' | 'PROVENANCE_MISMATCH',
): string {
  const key: LocaleKey =
    code === 'PARSE_ERROR' ? 'error.storage.parseError'
      : code === 'NOT_FOUND' ? 'error.storage.notFound'
        : code === 'SHAPE_ERROR' ? 'error.reading.shape'
          : code === 'HASH_MISMATCH' ? 'error.reading.hashMismatch'
            : 'error.reading.provenanceMismatch'
  return t(catalog, key)
}
