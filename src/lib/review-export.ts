/**
 * review-export.ts — K15 S9d: a readable, printable, self-contained HTML report of ONE retained review.
 *
 * Built from the same validated envelope and the same pure readers the screen uses (review-evidence), so
 * the report says what the screen says: exact original texts, conditional claims with their conditions,
 * exceptions and counterevidence, unresolved disputes, missing sources and premises, located or plainly
 * unlocated quotes, sourced calculations, source / procedure identities, retention and provenance as known /
 * unknown, and the lifecycle state AS OBSERVED (never silently upgraded to "completed").
 *
 * Safety:
 *   - Every dynamic string (contract text, titles, versions, ids, model text, error messages) goes through
 *     escapeHtml(). Control characters that HTML cannot carry are shown as a visible \uXXXX marker.
 *   - No <script>, no event handler, no <a>, no <img>, no <link>, no external reference. A restrictive
 *     Content-Security-Policy meta forbids everything except inline CSS.
 *   - The file name is built from a whitelist (reviewExportFileName).
 *   - No credentials, server paths or hidden procedure prompt: the envelope does not carry them and none is
 *     read from anywhere else.
 *   - Labels follow the UI language (es / en). Original texts, hashes, ids and model text are never
 *     translated.
 *
 * Pure: no I/O, no clock (the observation time is an argument), no network.
 */

import type { Lang } from './locale'
import { formatObservedTime, REVIEW_KEYS, rt, type ReviewKey } from './review-locale'
import { ol, olKnown } from './review-original-locale'
import { documentOriginalStatus, originalPdfFileName } from './review-original'
import {
  buildReviewView,
  contextFacts,
  shortVersion,
  type CalcView,
  type ClaimView,
  type DetailEntry,
  type DisputeView,
  type ImpactReason,
  type NoteView,
  type ObjectionView,
  type PageRef,
  type PremiseView,
  type SpanCheck,
  type StageView,
  type ReviewView,
} from './review-evidence'
import { contextKind } from './review-storage'
import type { ReviewEnvelope, ReviewInputDocument } from './review-types'
import {
  buildSemanticView,
  readInterpretationImpact,
  type AssessmentTargetView,
  type InterpretationView,
  type AnchorsView,
  type ObservationView,
  type RelationSideView,
  type RelationView,
  type RelationsView,
  type ScenarioView,
  type SemanticStage,
  type SemanticView,
} from './review-semantic'
import { sl, slKnown, SEMANTIC_KEYS, type SemanticKey } from './review-semantic-locale'
import {
  buildRevisionView,
  type CandidateRow,
  type ContinuityRow,
  type HistoricalQuote,
  type HistoricalStatement,
  type RevisionPanelView,
  type ScopeView,
} from './review-revision'

export interface ReviewExportInput {
  readonly envelope: ReviewEnvelope
  /** ISO time the shown state was observed: the save time of a retained snapshot, else the time of export. */
  readonly observedAt: string
  readonly origin: 'retained' | 'live'
  readonly lang: Lang
}

const KEY_SET: ReadonlySet<string> = new Set(REVIEW_KEYS)
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Escapes text for HTML text and attribute positions. */
export function escapeHtml(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
const e = escapeHtml

/** "haunted-terms-review-<slug>-<date>.html" from a whitelist; never contains path characters or dots. */
export function reviewExportFileName(env: ReviewEnvelope, observedAt: string): string {
  const first = env.input.dossier.documents[0]
  const slug = (first ? first.title : '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(observedAt)
  return `haunted-terms-review-${slug || 'review'}-${m ? m[1] : 'undated'}.html`
}

function lab(lang: Lang, prefix: string, value: string | null): string {
  if (value === null) return ''
  const key = `${prefix}${value}`
  return KEY_SET.has(key) ? rt(lang, key as ReviewKey) : value
}

function stageName(lang: Lang, s: Pick<StageView, 'stageKind' | 'ordinal' | 'ordinalOf'> & { kind?: string }): string {
  const base = s.kind === 'inventory' ? sl(lang, 'sem.stage.inventory') : rt(lang, `ev.stage.${s.stageKind}` as ReviewKey)
  return s.ordinalOf > 1 ? rt(lang, 'ev.stage.numbered', { name: base, i: s.ordinal, n: s.ordinalOf }) : base
}

// ─── Fragments ───────────────────────────────────────────────────────────────

function pageRefHtml(lang: Lang, p: PageRef): string {
  const where =
    p.page === null ? ol(lang, 'pg.noPage') : p.pageCount !== null ? ol(lang, 'pg.page', { page: p.page, count: p.pageCount }) : ol(lang, 'pg.pageOnly', { page: p.page })
  return (
    `<li class="span page"><p class="meta"><strong>${e(ol(lang, 'pg.title'))}</strong> · ${e(ol(lang, 'pg.source'))}: ${e(p.title !== null ? p.title : (p.documentId ?? '—'))} · ${e(where)}</p>` +
    `<p class="meta">${e(ol(lang, 'pg.attributed'))}</p>` +
    `<h5>${e(ol(lang, 'pg.observation'))}</h5>` +
    (p.observation !== null ? `<p>${e(p.observation)}</p>` : `<p class="meta">${e(ol(lang, 'pg.noObservation'))}</p>`) +
    (p.relationToText !== null
      ? `<h5>${e(ol(lang, 'pg.relation'))}</h5><p>${e(p.relationToText)}</p><p class="meta">${e(ol(lang, 'pg.relationNote'))}</p>`
      : '') +
    (p.region !== null
      ? `<h5>${e(ol(lang, 'pg.region'))}</h5><p>${e(ol(lang, 'pg.regionValue', { space: p.region.space, box: p.region.box.join(', ') }))}</p>` +
        (p.region.note !== null ? `<p>${e(p.region.note)}</p>` : '') +
        `<p class="meta">${e(ol(lang, 'pg.regionNote'))}</p>`
      : '') +
    `<p class="${p.link === 'linked' ? 'meta' : 'warn'}">${e(
      p.link === 'linked' ? ol(lang, 'pg.linked') : ol(lang, 'pg.unlinked', { reason: ol(lang, `pg.issue.${p.issue ?? 'malformed'}` as Parameters<typeof ol>[1]) }),
    )}</p>` +
    (p.mediaIdentity !== null ? `<p class="meta">media: ${e(p.mediaIdentity)}</p>` : '') +
    (p.bytesSha256 !== null ? `<p class="meta">SHA-256: ${e(p.bytesSha256)}</p>` : '') +
    detailBlock(p.detail, ol(lang, 'pg.detail')) +
    '</li>'
  )
}

function visualSummaryHtml(lang: Lang, s: StageView): string {
  const v = s.visual
  if (v === undefined || v === null) return ''
  const n = (x: number | null): string => (x === null ? ol(lang, 'vs.unknown') : String(x))
  return (
    `<div class="field"><h5>${e(ol(lang, 'vs.heading'))}</h5>` +
    `<p>${e(ol(lang, 'vs.line', { refs: n(v.references), resolved: n(v.resolved), unresolved: n(v.unresolved), pages: n(v.distinctPages) }))}</p>` +
    `<p class="meta">${e(ol(lang, 'vs.note'))}</p>` +
    (v.hostChecked.length > 0 ? `<p class="meta">${e(ol(lang, 'vs.hostChecked', { list: v.hostChecked.join(', ') }))}</p>` : '') +
    (v.notChecked.length > 0 ? `<p class="meta">${e(ol(lang, 'vs.notChecked', { list: v.notChecked.join(', ') }))}</p>` : '') +
    (v.referencesTruncated ? `<p class="warn">${e(ol(lang, 'vs.truncated'))}</p>` : '') +
    '</div>'
  )
}

/** The status of a source's original PDF, with the companion file name the original can be checked against. */
function originalStatusHtml(lang: Lang, d: ReviewInputDocument): string {
  const nl = lang === 'es' ? 'es-MX' : 'en-US'
  const st = documentOriginalStatus(d)
  const head = `<h4>${e(ol(lang, 'ex.o.heading'))}</h4>`
  switch (st.kind) {
    case 'none':
      return `${head}<p class="meta">${e(ol(lang, 'os.none'))}</p>`
    case 'detached-text-edited':
      return `${head}<p class="warn">${e(ol(lang, 'os.edited'))}</p>`
    case 'not-recorded':
      return `${head}<p class="meta">${e(ol(lang, 'os.notRecorded'))}</p>`
    case 'text-only':
      return `${head}<p class="warn">${e(ol(lang, 'os.textOnly', { reason: olKnown(lang, 'os.textOnly.', st.reason) }))}</p>`
    case 'attached':
      return (
        `${head}<p class="meta">${e(ol(lang, 'os.attached', { count: st.pageCount, size: st.byteLength.toLocaleString(nl), sha: st.bytesSha256 }))}</p>` +
        `<p>${e(ol(lang, 'ex.o.companion', { file: originalPdfFileName(d.title, st.bytesSha256), sha: st.bytesSha256, size: st.byteLength.toLocaleString(nl), count: st.pageCount }))}</p>`
      )
  }
}

function spanLi(lang: Lang, s: SpanCheck): string {
  const nl = lang === 'es' ? 'es-MX' : 'en-US'
  if (s.status === 'unavailable' && s.reason === 'page-reference') return pageRefHtml(lang, s.page)
  if (s.status === 'verified') {
    return (
      `<li class="span located"><blockquote>${e(s.literal)}</blockquote>` +
      `<p class="meta">${e(rt(lang, 'ev.span.located'))} · ${e(rt(lang, 'ev.span.source'))}: ${e(s.title)} · ` +
      `${e(rt(lang, 'ev.span.version'))}: ${e(shortVersion(s.version, s.hash))} · ` +
      `${e(rt(lang, 'ev.span.position', { start: s.start.toLocaleString(nl), end: s.end.toLocaleString(nl) }))}</p></li>`
    )
  }
  const claimed =
    s.claimedLiteral !== undefined
      ? `<p class="meta">${e(rt(lang, 'ev.span.claimed'))}</p><blockquote class="unlocated">${e(s.claimedLiteral)}</blockquote>`
      : ''
  return (
    `<li class="span unlocated"><p><strong>${e(rt(lang, 'ev.span.unavailable'))}</strong>: ` +
    `${e(rt(lang, `ev.span.reason.${s.reason}` as ReviewKey))}</p>${claimed}</li>`
  )
}

function spansBlock(lang: Lang, label: string | undefined, spans: readonly SpanCheck[]): string {
  if (spans.length === 0) return ''
  return `<div class="field">${label !== undefined ? `<h5>${e(label)}</h5>` : ''}<ul>${spans.map((s) => spanLi(lang, s)).join('')}</ul></div>`
}

function detailBlock(items: readonly DetailEntry[], label?: string): string {
  if (items.length === 0) return ''
  return (
    `<div class="field">${label !== undefined ? `<h5>${e(label)}</h5>` : ''}<dl>` +
    items.map((d) => `<dt>${e(d.key)}</dt><dd>${e(d.value)}</dd>`).join('') +
    '</dl></div>'
  )
}

function notesBlock(lang: Lang, label: string, notes: readonly NoteView[]): string {
  if (notes.length === 0) return ''
  return (
    `<div class="field"><h4>${e(label)}</h4><ul>` +
    notes
      .map((n) => `<li>${n.text !== null ? `<p>${e(n.text)}</p>` : ''}${n.hostCarried !== undefined ? `<p class="meta">${e(sl(lang, 'sem.interp.hostCarried', { n: n.hostCarried.count }))}</p>` : ''}${spansBlock(lang, undefined, n.evidence)}${detailBlock(n.detail)}</li>`)
      .join('') +
    '</ul></div>'
  )
}

function objectionHtml(lang: Lang, o: ObjectionView): string {
  const d = o.dispute
  return (
    `<div class="objection"><h5>${e(rt(lang, 'ev.objection.heading'))}</h5>` +
    `<p class="warn">${e(rt(lang, 'ev.objection.note'))}</p>` +
    `<p class="meta">${e(rt(lang, 'ev.objection.from', { stage: stageName(lang, o.stage) }))}</p>` +
    (d.status !== null ? `<p>${e(rt(lang, 'ev.dispute.status'))}: ${e(d.status)}</p>` : '') +
    notesBlock(lang, rt(lang, 'ev.field.alternatives'), d.alternatives) +
    detailBlock(d.detail, rt(lang, 'ev.field.detail')) +
    (d.alternatives.length === 0 && d.detail.length === 0 ? `<p class="meta">${e(rt(lang, 'ev.objection.noDetail'))}</p>` : '') +
    spansBlock(lang, rt(lang, 'ev.field.supporting'), d.supporting) +
    spansBlock(lang, rt(lang, 'ev.field.counter'), d.counter) +
    '</div>'
  )
}

function claimHtml(lang: Lang, c: ClaimView, n: number): string {
  return (
    `<li class="claim"><h4>${e(rt(lang, 'ev.claim.n', { n }))}</h4>` +
    `<p class="assertion">${c.assertion !== null ? e(c.assertion) : e(rt(lang, 'ev.claim.noAssertion'))}</p>` +
    (c.objections ?? []).map((o) => objectionHtml(lang, o)).join('') +
    (c.engineUnchecked ? `<p class="warn">${e(rt(lang, 'ev.claim.unchecked'))}</p>` : '') +
    notesBlock(lang, rt(lang, 'ev.field.actor'), c.actor) +
    notesBlock(lang, rt(lang, 'ev.field.scope'), c.scope) +
    notesBlock(lang, rt(lang, 'ev.field.conditions'), c.conditions) +
    notesBlock(lang, rt(lang, 'ev.field.exceptions'), c.exceptions) +
    notesBlock(lang, rt(lang, 'ev.field.missingPremises'), c.missingPremises) +
    notesBlock(lang, rt(lang, 'ev.field.alternatives'), c.alternatives) +
    (c.supporting.length + c.counter.length === 0 ? `<p class="meta">${e(rt(lang, 'ev.claim.noEvidence'))}</p>` : '') +
    spansBlock(lang, rt(lang, 'ev.field.supporting'), c.supporting) +
    spansBlock(lang, rt(lang, 'ev.field.counter'), c.counter) +
    detailBlock(c.detail, rt(lang, 'ev.field.detail')) +
    '</li>'
  )
}

function claimsList(lang: Lang, claims: readonly ClaimView[]): string {
  return claims.length === 0 ? '' : `<ol class="claims">${claims.map((c, i) => claimHtml(lang, c, i + 1)).join('')}</ol>`
}

function disputeHtml(lang: Lang, d: DisputeView, n: number, claims: readonly ClaimView[]): string {
  const about = d.claimId !== null ? claims.find((c) => c.claimId === d.claimId) : undefined
  return (
    `<li class="dispute"><h4>${e(rt(lang, 'ev.dispute.n', { n }))}</h4>` +
    (about && about.assertion !== null ? `<p class="meta">${e(rt(lang, 'ev.dispute.about'))}: ${e(about.assertion)}</p>` : '') +
    (d.status !== null ? `<p>${e(rt(lang, 'ev.dispute.status'))}: ${e(d.status)}</p>` : '') +
    notesBlock(lang, rt(lang, 'ev.field.alternatives'), d.alternatives) +
    spansBlock(lang, rt(lang, 'ev.field.supporting'), d.supporting) +
    spansBlock(lang, rt(lang, 'ev.field.counter'), d.counter) +
    detailBlock(d.detail, rt(lang, 'ev.field.detail')) +
    '</li>'
  )
}

function stageBlock(lang: Lang, s: StageView, withDisputes: boolean): string {
  return (
    `<div class="stage"><h4>${e(stageName(lang, s))} — ${e(rt(lang, `state.${s.taskState}` as ReviewKey))}` +
    `${s.origin === 'partial' ? ` · ${e(rt(lang, 'ev.stage.partialRecord'))}` : ''}</h4>` +
    `<p class="meta">${e(rt(lang, 'ev.stage.claimsCount', { n: s.claims.length }))}</p>` +
    (s.truncated === true ? `<p class="warn">${e(rt(lang, 'ev.stage.truncated'))}</p>` : '') +
    visualSummaryHtml(lang, s) +
    claimsList(lang, s.claims) +
    notesBlock(lang, rt(lang, 'ev.missing.premises'), s.missingPremises) +
    notesBlock(lang, rt(lang, 'ev.resolutions.heading'), s.resolutions) +
    notesBlock(lang, stageName(lang, s), s.advice) +
    (withDisputes && s.disputes.length > 0 ? `<ol class="disputes">${s.disputes.map((d, i) => disputeHtml(lang, d, i + 1, s.claims)).join('')}</ol>` : '') +
    '</div>'
  )
}

function premisesBlock(lang: Lang, label: string, items: readonly PremiseView[]): string {
  if (items.length === 0) return ''
  return (
    `<div class="field"><h5>${e(label)}</h5><ul>` +
    items
      .map((p) => {
        const head = [
          p.id !== null ? e(p.id) : '',
          p.status !== null ? `${e(rt(lang, 'ev.premise.status'))}: ${e(lab(lang, 'ev.premise.', p.status))}` : '',
          p.required !== null ? e(p.required ? rt(lang, 'ev.premise.required') : rt(lang, 'ev.premise.optional')) : '',
        ].filter((x) => x !== '')
        return `<li><p>${head.join(' · ')}</p>${spansBlock(lang, undefined, p.evidence)}</li>`
      })
      .join('') +
    '</ul></div>'
  )
}

function calcHtml(lang: Lang, c: CalcView, stageLabel: string): string {
  const one = (label: string, text: string | null, span: SpanCheck): string =>
    `<div class="field"><h5>${e(label)}</h5>${text !== null && text !== '' ? `<p>${e(text)}</p>` : ''}<ul>${spanLi(lang, span)}</ul></div>`
  return (
    `<li class="calc"><h4>${e(c.tool === 'quantity' ? rt(lang, 'ev.calc.quantity') : rt(lang, 'ev.calc.deadline'))} — ${e(rt(lang, `ev.calc.${c.status}` as ReviewKey))}</h4>` +
    `<p class="meta">${e(stageLabel)}</p>` +
    (c.status === 'computed' && c.value !== null ? `<p><strong>${e(rt(lang, 'ev.calc.value'))}:</strong> ${e(c.unit !== null ? `${c.value} ${c.unit}` : c.value)}</p>` : '') +
    (c.status === 'computed' && c.dateISO !== null
      ? `<p><strong>${e(rt(lang, 'ev.calc.date'))}:</strong> ${e(c.dateISO)}${c.timezone !== null ? ` (${e(c.timezone)})` : ''}</p>`
      : '') +
    (c.status !== 'computed' ? `<p class="meta">${e(rt(lang, 'ev.calc.noValue'))}</p>` : '') +
    (c.operation !== null ? `<p class="meta">${e(rt(lang, 'ev.calc.operation'))}: ${e(c.operation)}</p>` : '') +
    (c.issues.length > 0
      ? `<div class="field"><h5>${e(rt(lang, 'ev.calc.issues'))}</h5><ul>${c.issues.map((i) => `<li>${e(i.message !== '' ? i.message : i.code)}</li>`).join('')}</ul></div>`
      : '') +
    (c.operands.length > 0
      ? `<div class="field"><h5>${e(rt(lang, 'ev.calc.operands'))}</h5><ul>${c.operands
          .map(
            (o) =>
              `<li><p>${e([o.value, o.unit].filter((x) => x !== null).join(' '))}${o.role !== null ? ` · ${e(rt(lang, 'ev.calc.role'))}: ${e(o.role)}` : ''}</p><ul>${spanLi(lang, o.span)}</ul></li>`,
          )
          .join('')}</ul></div>`
      : '') +
    (c.anchor ? one(rt(lang, 'ev.calc.anchor'), c.anchor.dateISO, c.anchor.span) : '') +
    (c.duration ? one(rt(lang, 'ev.calc.duration'), [c.duration.value, c.duration.unit].filter((x) => x !== null).join(' '), c.duration.span) : '') +
    (c.convention ? one(rt(lang, 'ev.calc.convention'), c.convention.kind, c.convention.span) : '') +
    premisesBlock(lang, rt(lang, 'ev.calc.premises'), c.premises) +
    premisesBlock(lang, rt(lang, 'ev.calc.pending'), c.pendingPremises) +
    premisesBlock(lang, rt(lang, 'ev.calc.optional'), c.optionalUnresolved) +
    spansBlock(lang, rt(lang, 'ev.calc.qualification'), c.qualification) +
    spansBlock(lang, rt(lang, 'ev.calc.basis'), c.basisSpans) +
    '</li>'
  )
}

function impactReason(lang: Lang, r: ImpactReason): string {
  switch (r.code) {
    case 'context-changed':
      return rt(lang, 'impact.reason.context-changed')
    case 'source-removed':
      return rt(lang, 'impact.reason.source-removed', { doc: r.documentId ?? '' })
    case 'source-changed':
      return rt(lang, 'impact.reason.source-changed', { doc: r.documentId ?? '', fields: r.fields.join(', ') })
    case 'upstream-stale':
      return rt(lang, 'impact.reason.upstream-stale', { claim: r.claimId ?? '' })
    case 'dossier-changed': {
      const parts = [rt(lang, 'impact.reason.dossier-changed')]
      if (r.added.length > 0) parts.push(rt(lang, 'impact.dossier.added', { list: r.added.join(', ') }))
      if (r.removed.length > 0) parts.push(rt(lang, 'impact.dossier.removed', { list: r.removed.join(', ') }))
      if (r.reordered) parts.push(rt(lang, 'impact.dossier.reordered'))
      for (const c of r.changed) parts.push(rt(lang, 'impact.reason.source-changed', { doc: c.documentId, fields: c.fields.join(', ') }))
      return parts.join(' · ')
    }
    default:
      return rt(lang, 'impact.reason.other', { code: r.code })
  }
}

function provenanceLine(lang: Lang, d: ReviewInputDocument): string {
  const p = d.provenance
  if (p === undefined) return rt(lang, 'ex.prov.unknown')
  if (isObj(p) && typeof p.sourceKind === 'string') {
    const parts = [rt(lang, 'ex.prov.known', { kind: p.sourceKind })]
    if (typeof p.fileName === 'string') parts.push(rt(lang, 'ex.prov.file', { name: p.fileName }))
    if (p.editedAfterImport === true) parts.push(rt(lang, 'source.edited'))
    return parts.join(' · ')
  }
  return rt(lang, 'ex.prov.unreadable')
}

/** Model ids as the retained records themselves report them (defensive; may be empty). */
function reportedModels(env: ReviewEnvelope): string[] {
  const out: string[] = []
  const add = (v: unknown): void => {
    if (typeof v === 'string' && v !== '' && v.length <= 120 && !out.includes(v)) out.push(v)
  }
  // A model identity as a bare string or as an object that names configured / serving ids.
  const addIdentity = (v: unknown): void => {
    if (typeof v === 'string') return add(v)
    if (!isObj(v)) return
    add(v.model)
    add(v.modelId)
    add(v.configured)
    add(v.configuredModel)
    add(v.serving)
    add(v.servingModel)
    add(v.reported)
    add(v.reportedModel)
  }
  const addSummary = (sum: unknown): void => {
    if (!isObj(sum)) return
    addIdentity(sum)
    if (Array.isArray(sum.models)) sum.models.forEach(addIdentity)
  }
  const addAttempts = (attempts: unknown): void => {
    if (!Array.isArray(attempts)) return
    for (const a of attempts) {
      if (!isObj(a)) continue
      addIdentity(a)
      addIdentity(a.metadata)
    }
  }
  // Job-level recorded identity (what the job was configured with), if the envelope retains one.
  addIdentity((env.job as unknown as Record<string, unknown>).model)
  for (const t of env.job.tasks) {
    for (const rec of [t.result, t.partialResult]) {
      if (!isObj(rec)) continue
      // A record's own identity (kept even when its work was reused from the task cache).
      addIdentity(rec.model)
      addSummary(rec.providerSummary)
      addAttempts(rec.providerAttempts)
      // Reused (cached) records keep the ORIGINAL run's provenance. It is read only to report which model
      // produced the retained content; it is never counted as new calls, usage or charge.
      const orig = rec.originalProvenance
      if (isObj(orig)) {
        addIdentity(orig.model)
        addSummary(orig.providerSummary)
        addAttempts(orig.providerAttempts)
      }
    }
  }
  return out
}

const CSS =
  'body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:1.5rem auto;padding:0 1rem;color:#111;background:#fff}' +
  'h1{font-size:1.6rem}h2{font-size:1.25rem;margin-top:2rem;border-bottom:1px solid #999}h3{font-size:1.1rem}h4{font-size:1rem;margin:.75rem 0 .25rem}h5{font-size:.95rem;margin:.5rem 0 .2rem}' +
  'section{margin-bottom:1.5rem}.warn{border-left:4px solid #b00020;padding:.25rem .75rem;background:#fdf0f0}.note,.meta{color:#444;font-size:.9rem}' +
  'blockquote{margin:.4rem 0;padding:.4rem .75rem;border-left:4px solid #555;background:#f5f5f5;white-space:pre-wrap;overflow-wrap:anywhere}' +
  'blockquote.unlocated{border-left-style:dashed;background:#fff8e1}' +
  'pre{white-space:pre-wrap;overflow-wrap:anywhere;word-break:break-word;border:1px solid #bbb;padding:.75rem;background:#fafafa;font:14px/1.45 ui-monospace,monospace}' +
  'code,dd,dt,p,li{overflow-wrap:anywhere}ul,ol{padding-inline-start:1.25rem}dl{margin:.25rem 0}dt{font-weight:600}dd{margin:0 0 .25rem 1rem}' +
  '.claim,.dispute,.calc,.stage{border:1px solid #ccc;padding:.5rem .75rem;margin:.5rem 0;list-style:none}' +
  '.objection{border:1px dashed #b00020;padding:.25rem .75rem;margin:.5rem 0}' +
  '@media print{body{max-width:none;margin:0}.claim,.dispute,.calc,.stage,.objection{break-inside:avoid}}'

// ─── The report ──────────────────────────────────────────────────────────────

// ─── SM4b: semantic sections (same view-model as the screen) ─────────────────

const stateLab = (lang: Lang, state: string): string => lab(lang, 'state.', state)

function structHtml(lang: Lang, it: InterpretationView): string {
  const key: SemanticKey = it.structure === 'valid' ? 'sem.struct.valid' : it.structure === 'invalid' ? 'sem.struct.invalid' : 'sem.struct.unknown'
  return (
    `<p class="meta"><strong>${e(sl(lang, 'sem.struct.label'))}:</strong> ${e(sl(lang, key))}</p>` +
    (it.structureIssues.length > 0 ? `<ul>${it.structureIssues.map((i) => `<li><code>${e(i.code)}</code> ${e(i.message)}</li>`).join('')}</ul>` : '') +
    (it.unresolvedRefs.length > 0 ? `<ul>${it.unresolvedRefs.map((r) => `<li>${e(sl(lang, 'sem.struct.unresolvedRef', { kind: r.kind, ref: r.ref }))}</li>`).join('')}</ul>` : '')
  )
}

function interpretationHtml(lang: Lang, it: InterpretationView, n: number): string {
  const qualifiers =
    it.qualifiers.length === 0
      ? ''
      : `<div class="field"><h4>${e(sl(lang, 'sem.interp.qualifiers'))}</h4><ul>${it.qualifiers
          .map(
            (q) =>
              `<li><p><strong>${q.kind !== null ? e(sl(lang, 'sem.interp.qualifier', { kind: q.kind })) : ''}</strong>` +
              `${q.status !== null ? ` · ${e(sl(lang, 'sem.interp.qualifierStatus', { status: q.status }))}` : ''}` +
              `${q.relatesTo.length > 0 ? ` · ${e(sl(lang, 'sem.interp.relatesTo', { list: q.relatesTo.join(', ') }))}` : ''}</p>` +
              `${q.note.text !== null ? `<p>${e(q.note.text)}</p>` : ''}${spansBlock(lang, undefined, q.note.evidence)}${detailBlock(q.note.detail)}</li>`,
          )
          .join('')}</ul></div>`
  const distinctions =
    it.distinctions.length === 0
      ? ''
      : `<div class="field"><h4>${e(sl(lang, 'sem.interp.distinctions'))}</h4><ul>${it.distinctions
          .map(
            (d) =>
              `<li>${d.category !== null ? `<p class="meta">${e(sl(lang, 'sem.interp.distinction', { category: d.category }))}</p>` : ''}` +
              `${d.note.text !== null ? `<p>${e(d.note.text)}</p>` : ''}${spansBlock(lang, undefined, d.note.evidence)}${detailBlock(d.note.detail)}</li>`,
          )
          .join('')}</ul></div>`
  const unresolved =
    it.unresolved.length === 0
      ? ''
      : `<div class="field"><h4>${e(sl(lang, 'sem.interp.unresolved'))}</h4><ul>${it.unresolved
          .map(
            (u) =>
              `<li>${u.kind !== null ? `<p class="meta">${e(sl(lang, 'sem.interp.unresolvedKind', { kind: u.kind }))}</p>` : ''}` +
              `${u.note.text !== null ? `<p>${e(u.note.text)}</p>` : ''}${spansBlock(lang, undefined, u.note.evidence)}${detailBlock(u.note.detail)}</li>`,
          )
          .join('')}</ul></div>`
  return (
    `<li class="claim"><h4>${e(sl(lang, 'sem.interp.n', { n }))}</h4>` +
    `<p class="assertion">${e(it.summary !== null ? it.summary : sl(lang, 'sem.interp.noSummary'))}</p>` +
    (it.id !== null ? `<p class="meta">${e(sl(lang, 'sem.interp.id', { id: it.id }))}</p>` : '') +
    (it.possibleEffect !== null ? `<div class="field"><h4>${e(sl(lang, 'sem.interp.effect'))}</h4><p>${e(it.possibleEffect)}</p></div>` : '') +
    structHtml(lang, it) +
    notesBlock(lang, sl(lang, 'sem.interp.actor'), it.actor) +
    notesBlock(lang, sl(lang, 'sem.interp.action'), it.action) +
    notesBlock(lang, sl(lang, 'sem.interp.provNote'), it.provisionNote) +
    spansBlock(lang, sl(lang, 'sem.interp.provQuotes'), it.provisionEvidence) +
    detailBlock(it.provisionDetail) +
    qualifiers +
    distinctions +
    notesBlock(lang, sl(lang, 'sem.interp.alternatives'), it.alternatives) +
    unresolved +
    spansBlock(lang, sl(lang, 'sem.interp.counter'), it.counter) +
    (it.claimIds.length > 0 ? `<p class="meta">${e(sl(lang, 'sem.interp.claims', { list: it.claimIds.join(', ') }))}</p>` : '') +
    notesBlock(lang, sl(lang, 'sem.interp.embedded'), it.embeddedAssessment) +
    detailBlock(it.detail, sl(lang, 'sem.interp.detail')) +
    '</li>'
  )
}

function stageLineHtml(lang: Lang, s: StageView): string {
  return (
    `<p class="meta">${e(
      sl(lang, 'sem.stageState', { name: stageName(lang, s), state: stateLab(lang, s.taskState), partial: s.origin === 'partial' ? ` · ${sl(lang, 'sem.origin.partial')}` : '' }),
    )}${s.truncated === true ? ` · ${e(rt(lang, 'ev.stage.truncated'))}` : ''}</p>`
  )
}

function interpStageHtml(lang: Lang, s: SemanticStage, withName: boolean): string {
  const list = s.interpretations ?? []
  return (
    `<div class="stage">${withName ? `<h4>${e(stageName(lang, s.stage))}</h4>` : ''}${stageLineHtml(lang, s.stage)}` +
    `<p class="meta">${e(sl(lang, 'sem.interp.count', { n: list.length }))}</p>` +
    `<p class="meta">${e(
      s.validation !== null ? sl(lang, 'sem.valid.summary', { valid: s.validation.valid, invalid: s.validation.invalid, total: s.validation.total }) : sl(lang, 'sem.valid.none'),
    )}</p>` +
    `<ol class="claims">${list.map((it, i) => interpretationHtml(lang, it, i + 1)).join('')}</ol></div>`
  )
}

function scenarioHtml(lang: Lang, sc: ScenarioView, n: number): string {
  const refs =
    sc.refs.length === 0
      ? ''
      : `<ul>${sc.refs
          .map((r) => {
            const res: SemanticKey | null =
              r.resolution === 'located' ? 'sem.ctx.ref.located' : r.resolution === 'not-located' ? 'sem.ctx.ref.notLocated' : r.resolution === 'no-context' ? 'sem.ctx.ref.noContext' : null
            return (
              `<li>${r.path !== null ? `<p class="meta">${e(sl(lang, 'sem.ctx.ref.path', { path: r.path === '' ? '/' : r.path }))}</p>` : ''}` +
              `${r.userValue !== null ? `<p>${e(sl(lang, 'sem.ctx.ref.value', { value: r.userValue }))}</p>` : ''}` +
              `${r.quote !== null ? `<p>${e(sl(lang, 'sem.ctx.ref.quote', { quote: r.quote }))}</p>` : ''}` +
              `${r.note !== null ? `<p>${e(r.note)}</p>` : ''}${res !== null ? `<p class="meta">${e(sl(lang, res))}</p>` : ''}</li>`
            )
          })
          .join('')}</ul>`
  const statusKey: SemanticKey = `sem.ctx.status.${sc.contextStatus}`
  return (
    `<li class="claim"><h4>${e(sl(lang, 'sem.ctx.scenarioN', { n }))}</h4>` +
    `<p class="assertion">${e(sc.summary !== null ? sc.summary : sl(lang, 'sem.interp.noSummary'))}</p>` +
    (sc.possibleEffect !== null ? `<div class="field"><h5>${e(sl(lang, 'sem.ctx.possibleEffect'))}</h5><p>${e(sc.possibleEffect)}</p></div>` : '') +
    `<div class="field"><h5>${e(sl(lang, 'sem.ctx.sourceSays'))}</h5>${sc.hostRestored !== null ? `<p class="meta">${e(sl(lang, 'sem.interp.hostCarried', { n: sc.hostRestored.count }))}</p>` : ''}${sc.sourceEvidence.length === 0 ? `<p class="meta">${e(sl(lang, 'sem.ctx.noSourceQuote'))}</p>` : `<ul>${sc.sourceEvidence.map((s) => spanLi(lang, s)).join('')}</ul>`}</div>` +
    `<div class="field"><h5>${e(sl(lang, 'sem.ctx.userSays'))}</h5><p><strong>${e(sl(lang, statusKey))}</strong></p>` +
    (sc.missingFact !== null ? `<p>${e(sl(lang, 'sem.ctx.missingFact', { fact: sc.missingFact }))}</p>` : '') +
    refs +
    (sc.contextNote !== null ? `<p><span class="meta">${e(sl(lang, 'sem.ctx.noteLabel'))}: </span>${e(sc.contextNote)}</p>` : '') +
    '</div>' +
    detailBlock(sc.detail) +
    '</li>'
  )
}

function targetHtml(lang: Lang, t: AssessmentTargetView): string {
  const kindLabel = t.targetKind === 'claim' ? sl(lang, 'sem.assess.kind.claim') : t.targetKind === 'interpretation' ? sl(lang, 'sem.assess.kind.interpretation') : sl(lang, 'sem.assess.kind.unknown')
  const stateKey: SemanticKey = `sem.assess.state.${t.state}`
  const b = t.body
  const verdict = t.verdict !== null ? t.verdict : b !== null ? b.verdict : null
  return (
    `<li class="claim"><h4>${e(kindLabel)}: ${e(t.targetId !== null ? t.targetId : '—')}</h4>` +
    (t.targetText !== null ? `<div class="field"><h5>${e(sl(lang, 'sem.assess.targetText'))}</h5><p>${e(t.targetText)}</p></div>` : '') +
    `<p><strong>${e(sl(lang, stateKey))}</strong></p>` +
    (verdict !== null ? `<p>${e(sl(lang, 'sem.assess.verdict'))}: <strong>${e(slKnown(lang, 'sem.assess.verdict.', verdict))}</strong></p>` : '') +
    (t.origin === 'own' ? `<p class="meta">${e(sl(lang, 'sem.assess.origin.own'))}</p>` : '') +
    (t.origin === 'inherited' ? `<p class="meta">${e(sl(lang, 'sem.assess.origin.inherited', { producer: t.producer ?? '?' }))}</p>` : '') +
    (t.revises !== null
      ? `<p class="meta">${e(
          sl(lang, 'sem.assess.revises', {
            was: t.revises.verdict !== null ? slKnown(lang, 'sem.assess.verdict.', t.revises.verdict) : '?',
            sourced: t.revises.sourced === true ? sl(lang, 'sem.assess.revisesSourced') : t.revises.sourced === false ? sl(lang, 'sem.assess.revisesUnsourced') : '',
          }),
        )}</p>`
      : '') +
    (t.producedBy !== null ? `<p class="meta">${e(sl(lang, 'sem.assess.producedBy', { task: t.producedBy }))}</p>` : '') +
    (t.structureIssues.length > 0
      ? `<div class="field"><h5>${e(sl(lang, 'sem.assess.issues'))}</h5><ul>${t.structureIssues.map((i) => `<li><code>${e(i.code)}</code> ${e(i.message)}</li>`).join('')}</ul></div>`
      : '') +
    (b === null
      ? `<p class="meta">${e(sl(lang, 'sem.assess.noBody'))}</p>`
      : (b.explanation !== null ? `<div class="field"><h5>${e(sl(lang, 'sem.assess.explanation'))}</h5><p>${e(b.explanation)}</p></div>` : '') +
        notesBlock(lang, sl(lang, 'sem.assess.conditions'), b.conditions) +
        spansBlock(lang, sl(lang, 'sem.assess.counter'), b.counter) +
        notesBlock(lang, sl(lang, 'sem.assess.missing'), b.missingPremises) +
        notesBlock(lang, sl(lang, 'sem.assess.alternatives'), b.alternatives) +
        spansBlock(lang, sl(lang, 'sem.assess.evidence'), b.evidence) +
        (b.checks.length > 0 ? `<div class="field"><h5>${e(sl(lang, 'sem.assess.checks'))}</h5>${b.checks.map((c) => notesBlock(lang, c.name, [c.note])).join('')}</div>` : '') +
        detailBlock(b.detail, sl(lang, 'sem.assess.detail'))) +
    '</li>'
  )
}

function assessStageHtml(lang: Lang, s: SemanticStage, withName: boolean): string {
  const a = s.assessment
  if (a === null) return ''
  const cov = a.semanticCoverage
  const covKnown = new Set(['complete', 'partial', 'none', 'unavailable', 'no-targets', 'unassessed'])
  const covText = a.coverageKnown && cov !== null ? (covKnown.has(cov) ? sl(lang, `sem.assess.cov.${cov}` as SemanticKey) : cov) : sl(lang, 'sem.assess.cov.unknown')
  const n = (v: number | null): string => (v === null ? sl(lang, 'sem.assess.countUnknown') : String(v))
  return (
    `<div class="stage">${withName ? `<h4>${e(stageName(lang, s.stage))}</h4>` : ''}${stageLineHtml(lang, s.stage)}` +
    `<p><strong>${e(sl(lang, 'sem.assess.coverage'))}:</strong> ${e(covText)}</p>` +
    (a.coverageKnown
      ? `<p class="meta">${e(
          sl(lang, 'sem.assess.counts', {
            targets: n(a.counts.targets),
            assessed: n(a.counts.assessed),
            unassessed: n(a.counts.unassessed),
            invalid: n(a.counts.invalid),
            conflicting: n(a.counts.conflicting),
            unavailable: n(a.counts.unavailable),
          }),
        )}</p>`
      : '') +
    (a.reason !== null ? `<p class="meta">${e(sl(lang, 'sem.assess.reason', { reason: a.reason }))}</p>` : '') +
    (a.unavailableReason !== null ? `<p class="meta">${e(sl(lang, 'sem.assess.reason', { reason: a.unavailableReason }))}</p>` : '') +
    (a.targets.length === 0 ? `<p class="meta">${e(sl(lang, 'sem.assess.noTargets'))}</p>` : `<ol class="claims">${a.targets.map((t) => targetHtml(lang, t)).join('')}</ol>`) +
    (a.unknownTargets.length > 0
      ? `<div class="field"><h5>${e(sl(lang, 'sem.assess.unknownTargets'))}</h5><ul>${a.unknownTargets
          .map((u) => `<li>${e(sl(lang, 'sem.assess.unknownTarget', { index: u.index !== null ? u.index + 1 : '?', kind: u.targetKind ?? '', id: u.targetId ?? '' }))}</li>`)
          .join('')}</ul></div>`
      : '') +
    '</div>'
  )
}

function observationHtml(lang: Lang, o: ObservationView, n: number): string {
  const vKey: SemanticKey = `sem.inv.verif.${o.verification}`
  return (
    `<li class="claim"><h4>${e(sl(lang, 'sem.inv.observationN', { n }))}</h4>` +
    `<p class="assertion">${e(o.assertion !== null ? o.assertion : sl(lang, 'sem.inv.noAssertion'))}</p>` +
    (o.id !== null ? `<p class="meta">${e(sl(lang, 'sem.interp.id', { id: o.id }))}</p>` : '') +
    `<p class="meta">${e(sl(lang, vKey))}</p>` +
    notesBlock(lang, sl(lang, 'sem.inv.actor'), o.actor) +
    notesBlock(lang, sl(lang, 'sem.inv.scope'), o.scope) +
    notesBlock(lang, sl(lang, 'sem.inv.conditions'), o.conditions) +
    notesBlock(lang, sl(lang, 'sem.inv.exceptions'), o.exceptions) +
    notesBlock(lang, sl(lang, 'sem.inv.missing'), o.missingPremises) +
    notesBlock(lang, sl(lang, 'sem.inv.alternatives'), o.alternatives) +
    spansBlock(lang, sl(lang, 'sem.inv.supporting'), o.supporting) +
    spansBlock(lang, sl(lang, 'sem.inv.counter'), o.counter) +
    detailBlock(o.detail, sl(lang, 'sem.inv.detail')) +
    '</li>'
  )
}

function inventoryHtml(lang: Lang, sem: SemanticView): string {
  const b = sem.blind
  const inv = sem.inventory
  const cmp = sem.comparison
  const blindKey: SemanticKey =
    b.kind === 'completed'
      ? 'sem.inv.blind.completed'
      : b.kind === 'unconfirmed'
        ? 'sem.inv.blind.unconfirmed'
        : b.kind === 'not-performed'
          ? 'sem.inv.blind.not-performed'
          : b.kind === 'inventory-incomplete'
            ? 'sem.inv.blind.inventory-incomplete'
            : b.kind === 'comparison-pending'
              ? 'sem.inv.blind.comparison-pending'
              : b.kind === 'comparison-incomplete'
                ? 'sem.inv.blind.comparison-incomplete'
                : b.kind === 'not-recorded'
                  ? 'sem.inv.blind.not-recorded'
                  : 'sem.inv.blind.unreadable'
  const state = b.kind === 'inventory-incomplete' ? (b.inventoryState ?? '?') : (b.comparisonState ?? '?')
  const parts: string[] = [`<h3>${e(sl(lang, 'sem.inv.heading'))}</h3><p class="note">${e(sl(lang, 'sem.inv.note'))}</p>`]
  parts.push(`<p><strong>${e(sl(lang, blindKey, { state }))}</strong></p>`)
  if (b.reason !== null && b.kind === 'not-performed') {
    parts.push(
      `<p class="meta">${e(
        b.reason === 'baseline-global-only'
          ? sl(lang, 'sem.inv.blind.reason.baseline-global-only')
          : b.reason === 'job-frozen-without-blind-inventory'
            ? sl(lang, 'sem.inv.blind.reason.job-frozen-without-blind-inventory')
            : b.reason,
      )}</p>`,
    )
  }
  if (b.reported !== null) parts.push(`<p class="meta">${e(sl(lang, 'sem.inv.blind.reported', { status: b.reported }))}</p>`)
  if (inv !== null) {
    parts.push(`<h4>${e(sl(lang, 'sem.inv.inventory'))}</h4>`)
    parts.push(`<p class="meta">${e(sl(lang, 'sem.inv.state', { state: stateLab(lang, inv.taskState), partial: inv.origin === 'partial' ? ` · ${sl(lang, 'sem.origin.partial')}` : '' }))}</p>`)
    parts.push(`<p class="${inv.technicalComplete ? 'meta' : 'warn'}">${e(sl(lang, inv.technicalComplete ? 'sem.inv.technicalComplete' : 'sem.inv.technicalIncomplete'))}</p>`)
    if (inv.isolation !== null) {
      parts.push(
        `<div class="field"><h5>${e(sl(lang, 'sem.inv.isolation'))}</h5>` +
          (inv.isolation.policy !== null ? `<p class="meta">${e(sl(lang, 'sem.inv.isolation.policy', { policy: inv.isolation.policy }))}</p>` : '') +
          `<p class="meta">${e(sl(lang, inv.isolation.priorFindingsVisible === false ? 'sem.inv.isolation.prior.no' : inv.isolation.priorFindingsVisible === true ? 'sem.inv.isolation.prior.yes' : 'sem.inv.isolation.prior.unknown'))}</p>` +
          (inv.isolation.visibleInputs.length > 0 ? `<p class="meta">${e(sl(lang, 'sem.inv.isolation.inputs', { list: inv.isolation.visibleInputs.join(', ') }))}</p>` : '') +
          '</div>',
      )
    }
    if (inv.digest !== null) parts.push(`<p class="meta">${e(sl(lang, 'sem.inv.digest', { digest: inv.digest }))}</p>`)
    if (inv.issues.length > 0) {
      parts.push(`<div class="field"><h5>${e(sl(lang, 'sem.inv.issues'))}</h5><ul>${inv.issues.map((i) => `<li><code>${e(i.code)}</code> ${e(i.message)}</li>`).join('')}</ul></div>`)
    }
    if (!inv.observationsKnown) parts.push(`<p class="warn">${e(sl(lang, 'sem.inv.unreadable'))}</p>`)
    else if (inv.observations.length === 0) parts.push(`<p class="meta">${e(sl(lang, 'sem.inv.noObservations'))}</p>`)
    else parts.push(`<ol class="claims">${inv.observations.map((o, i) => observationHtml(lang, o, i + 1)).join('')}</ol>`)
    parts.push(notesBlock(lang, sl(lang, 'sem.inv.missingPremises'), inv.missingPremises))
  }
  if (cmp !== null) {
    parts.push(`<h4>${e(sl(lang, 'sem.cmp.heading'))}</h4>`)
    parts.push(`<p class="meta">${e(sl(lang, 'sem.cmp.state', { state: stateLab(lang, cmp.taskState), partial: cmp.origin === 'partial' ? ` · ${sl(lang, 'sem.origin.partial')}` : '' }))}</p>`)
    if (cmp.blindPerformed === null) parts.push(`<p class="warn">${e(sl(lang, 'sem.cmp.noRecord'))}</p>`)
    if (cmp.blindPerformed === false) {
      const why =
        cmp.blindReason === 'no-inventory-supplied'
          ? ` ${sl(lang, 'sem.cmp.reason.no-inventory-supplied')}`
          : cmp.blindReason === 'inventory-malformed'
            ? ` ${sl(lang, 'sem.cmp.reason.inventory-malformed')}`
            : cmp.blindReason !== null
              ? ` ${cmp.blindReason}`
              : ''
      parts.push(`<p class="warn">${e(sl(lang, 'sem.cmp.nonBlind') + why)}</p>`)
    }
    if (cmp.blindPerformed === true && cmp.inventoryStatus !== null) parts.push(`<p class="meta">${e(sl(lang, 'sem.cmp.inventoryStatus', { status: cmp.inventoryStatus }))}</p>`)
    if (cmp.blindPerformed === true && cmp.independentInventoryComplete === false) parts.push(`<p class="warn">${e(sl(lang, 'sem.cmp.notComplete'))}</p>`)
    if (cmp.hasComparison && cmp.entries.length === 0) parts.push(`<p class="meta">${e(sl(lang, 'sem.cmp.none'))}</p>`)
    if (cmp.entries.length > 0) {
      parts.push(
        `<ul>${cmp.entries
          .map(
            (en, i) =>
              `<li><p><strong>${e(sl(lang, 'sem.cmp.entry', { id: en.observationId !== null ? en.observationId : `#${i + 1}` }))}</strong></p>` +
              (en.relation !== null ? `<p>${e(sl(lang, 'sem.cmp.relation', { relation: en.relation }))}</p>` : '') +
              (en.claimIds.length > 0 ? `<p class="meta">${e(sl(lang, 'sem.cmp.claims', { list: en.claimIds.join(', ') }))}</p>` : '') +
              (en.interpretationIds.length > 0 ? `<p class="meta">${e(sl(lang, 'sem.cmp.interps', { list: en.interpretationIds.join(', ') }))}</p>` : '') +
              (en.note.text !== null ? `<p>${e(en.note.text)}</p>` : '') +
              spansBlock(lang, undefined, en.note.evidence) +
              detailBlock(en.note.detail) +
              '</li>',
          )
          .join('')}</ul>`,
      )
    }
    if (cmp.accounted.length > 0) parts.push(`<p class="meta">${e(sl(lang, 'sem.cmp.accounted', { list: cmp.accounted.join(', ') }))}</p>`)
    if (cmp.unaccounted.length > 0) parts.push(`<p class="warn">${e(sl(lang, 'sem.cmp.unaccounted', { list: cmp.unaccounted.join(', ') }))}</p>`)
    if (cmp.invalidEntryIndexes.length > 0) parts.push(`<p class="warn">${e(sl(lang, 'sem.cmp.invalid', { list: cmp.invalidEntryIndexes.map((i) => String(i + 1)).join(', ') }))}</p>`)
    if (cmp.allAddressed === true) parts.push(`<p class="meta">${e(sl(lang, 'sem.cmp.allAddressed'))}</p>`)
    if (cmp.allAddressed === false) parts.push(`<p class="warn">${e(sl(lang, 'sem.cmp.notAllAddressed'))}</p>`)
    if (cmp.hostNote !== null) parts.push(`<p class="meta">${e(sl(lang, 'sem.cmp.hostNote', { note: cmp.hostNote }))}</p>`)
  }
  return parts.join('')
}

function knownText(lang: Lang, prefix: string, value: string): string {
  const k = slKnown(lang, prefix, value)
  return k
}

// ─── First vertical: rule / exception relations (same view-model as the screen) ──

function relationSideHtml(lang: Lang, title: string, side: RelationSideView): string {
  return (
    `<div class="field"><h5>${e(title)}</h5>` +
    (side.statement !== null ? `<p class="meta">${e(sl(lang, 'rel.statement'))}</p><p>${e(side.statement)}</p>` : '') +
    (side.propositionRef !== null ? `<p class="meta">${e(sl(lang, 'rel.ref', { ref: side.propositionRef }))}</p>` : '') +
    (side.evidence.length === 0 ? `<p class="warn">${e(sl(lang, 'rel.noQuotes'))}</p>` : spansBlock(lang, sl(lang, 'rel.quotes'), side.evidence)) +
    '</div>'
  )
}

function relationProvenanceHtml(lang: Lang, p: RelationView['provenance']): string {
  if (p === null) return `<p class="meta">${e(sl(lang, 'rel.prov.notRecorded'))}</p>`
  return (
    `<div class="field"><h5>${e(sl(lang, 'rel.prov.label'))}</h5><p class="${p.state === 'bound' ? 'meta' : 'warn'}">${e(slKnown(lang, 'rel.prov.state.', p.state))}</p>` +
    (p.candidates.length > 0
      ? `<ul>${p.candidates.map((c) => `<li>${e(sl(lang, 'rel.prov.candidate', { id: c.candidateId, cp: slKnown(lang, 'rel.prov.cp.', c.counterpart), rule: slKnown(lang, 'rel.prov.rule.', c.rule) }))}</li>`).join('')}</ul>`
      : '') +
    (p.ruleProposition !== null && p.ruleProposition !== 'no-reference' ? `<p class="meta">${e(sl(lang, 'rel.prov.prop.rule', { state: slKnown(lang, 'rel.prov.prop.', p.ruleProposition) }))}</p>` : '') +
    (p.counterpartProposition !== null && p.counterpartProposition !== 'no-reference'
      ? `<p class="meta">${e(sl(lang, 'rel.prov.prop.counterpart', { state: slKnown(lang, 'rel.prov.prop.', p.counterpartProposition) }))}</p>`
      : '') +
    '</div>'
  )
}

function relationHtml(lang: Lang, r: RelationView, n: number): string {
  const presKey: SemanticKey = `rel.pres.${r.presentation}`
  const struct: SemanticKey = r.structure === 'valid' ? 'sem.struct.valid' : r.structure === 'invalid' ? 'sem.struct.invalid' : 'sem.struct.unknown'
  const warn = r.presentation === 'rejected-structure' || r.presentation === 'uncertain'
  return (
    `<li class="claim"><h4>${e(sl(lang, 'rel.n', { n }))}</h4>` +
    `<p class="assertion">${e(sl(lang, 'rel.kind', { kind: r.kind === null ? sl(lang, 'rel.kind.unknown') : slKnown(lang, 'rel.kind.', r.kind) }))}</p>` +
    (r.id !== null ? `<p class="meta">${e(sl(lang, 'rel.id', { id: r.id }))}</p>` : '') +
    `<p class="${warn ? 'warn' : ''}"><strong>${e(sl(lang, presKey))}</strong></p>` +
    (r.downgraded ? `<p class="warn">${e(sl(lang, 'rel.downgraded'))}</p>` : '') +
    (r.abstention !== null ? `<p class="meta">${e(sl(lang, 'rel.abstention', { reason: r.abstention }))}</p>` : '') +
    (r.conflictsWith.length > 0 ? `<p class="warn">${e(sl(lang, 'rel.conflict', { list: r.conflictsWith.join(', ') }))}</p>` : '') +
    relationSideHtml(lang, sl(lang, 'rel.rule'), r.rule) +
    relationSideHtml(lang, sl(lang, 'rel.counterpart'), r.counterpart) +
    `<div class="field"><h5>${e(sl(lang, 'rel.scope.heading'))}</h5>` +
    (r.scope.verdict !== null ? `<p>${e(sl(lang, 'rel.scope.verdict', { verdict: slKnown(lang, 'rel.scope.verdict.', r.scope.verdict) }))}</p>` : `<p class="meta">${e(sl(lang, 'rel.scope.none'))}</p>`) +
    (r.scope.explanation !== null ? `<p>${e(r.scope.explanation)}</p>` : '') +
    spansBlock(lang, undefined, r.scope.evidence) +
    '</div>' +
    (r.explanation !== null ? `<div class="field"><h5>${e(sl(lang, 'rel.explanation'))}</h5><p>${e(r.explanation)}</p></div>` : '') +
    notesBlock(lang, sl(lang, 'rel.conditions'), r.conditions) +
    notesBlock(lang, sl(lang, 'rel.alternatives'), r.alternatives) +
    notesBlock(lang, sl(lang, 'rel.missing'), r.missingPremises) +
    spansBlock(lang, sl(lang, 'rel.counter'), r.counter) +
    (r.candidateIds.length > 0 ? `<p class="meta">${e(sl(lang, 'rel.candidateIds', { list: r.candidateIds.join(', ') }))}</p>` : '') +
    relationProvenanceHtml(lang, r.provenance) +
    `<p class="meta"><strong>${e(sl(lang, 'sem.struct.label'))}:</strong> ${e(sl(lang, struct))}</p>` +
    (r.issues.length > 0 ? `<ul>${r.issues.map((i) => `<li><code>${e(i.code)}</code> ${e(i.message)}</li>`).join('')}</ul>` : '') +
    detailBlock(r.detail, sl(lang, 'rel.detail')) +
    '</li>'
  )
}

type RelationsVariant = 'plain' | 'later' | 'reconciliation'

function anchorsHtml(lang: Lang, a: AnchorsView): string {
  const out: string[] = [`<div class="field"><h4>${e(sl(lang, 'rel.rec.anchors.heading'))}</h4><p class="note">${e(sl(lang, 'rel.rec.anchors.note'))}</p>`]
  if (a.inventoryDigest !== null) out.push(`<p class="meta">${e(sl(lang, 'rel.rec.source.digest', { digest: a.inventoryDigest }))}</p>`)
  if (a.inventoryComplete === false) out.push(`<p class="warn">${e(sl(lang, 'rel.rec.source.partial', { status: a.inventoryStatus ?? '?' }))}</p>`)
  out.push(
    a.included.length === 0
      ? `<p class="meta">${e(sl(lang, 'rel.rec.anchors.noneIncluded'))}</p>`
      : `<p class="meta">${e(sl(lang, 'rel.rec.anchors.included', { list: a.included.map((x) => x.ref).join(', ') }))}</p>`,
  )
  if (a.omittedByPropositionLimit > 0) out.push(`<p class="warn">${e(sl(lang, 'rel.rec.anchors.omittedLimit', { n: a.omittedByPropositionLimit }))}</p>`)
  if (a.excluded.length > 0) {
    out.push(
      `<h5>${e(sl(lang, 'rel.rec.anchors.excluded'))}</h5><ul>${a.excluded
        .map((x, k) => `<li>${e(sl(lang, 'rel.rec.anchors.excludedItem', { ref: x.ref ?? x.itemId ?? `#${k + 1}`, reason: slKnown(lang, 'rel.rec.excl.', x.reason) }))}</li>`)
        .join('')}</ul>`,
    )
  }
  out.push('</div>')
  return out.join('')
}

/**
 * `plain` is the single relations section of old; `reconciliation` is what the reconciliation received BEFORE the
 * final reading; `later` is the later relation stage, labelled as an interpretation that did not influence it.
 */
function relationsHtml(lang: Lang, rel: RelationsView | null, variant: RelationsVariant = 'plain', priorRecorded = true): string {
  const recv = variant === 'reconciliation'
  const out: string[] = [`<h3>${e(sl(lang, recv ? 'rel.rec.heading' : 'rel.heading'))}</h3>`]
  if (variant === 'later') {
    out.push(`<p class="note">${e(sl(lang, 'rel.later.note'))}</p>`)
    if (!priorRecorded) out.push(`<p class="warn">${e(sl(lang, 'rel.later.noPrior'))}</p>`)
  }
  if (rel === null) {
    out.push(`<p class="warn">${e(sl(lang, 'rel.absent'))}</p>`)
    return out.join('')
  }
  out.push(`<p class="note">${e(sl(lang, recv ? 'rel.rec.note' : 'rel.note'))}</p>`)
  if (rel.state === 'not-evaluated') {
    out.push(`<p class="warn">${e(sl(lang, recv ? 'rel.rec.state.not-evaluated' : 'rel.state.not-evaluated', { reason: rel.reason !== null ? slKnown(lang, 'rel.reason.', rel.reason) : sl(lang, 'rel.state.unreadable') }))}</p>`)
  } else if (rel.state === 'unavailable') {
    out.push(`<p class="warn">${e(sl(lang, recv ? 'rel.rec.state.unavailable' : 'rel.state.unavailable', { code: rel.unavailableCode ?? '?' }))}</p>`)
  } else if (rel.state === 'unreadable') {
    out.push(`<p class="warn">${e(sl(lang, recv ? 'rel.rec.state.unreadable' : 'rel.state.unreadable'))}</p>`)
  } else if (rel.origin === 'partial' || rel.reportedStatus === 'partial' || rel.truncated === true) {
    out.push(`<p class="warn">${e(sl(lang, recv ? 'rel.rec.state.partial' : 'rel.state.partial'))}</p>`)
  }
  if (recv && rel.anchors !== undefined && rel.anchors !== null) out.push(anchorsHtml(lang, rel.anchors))
  const inp = rel.input
  if (inp !== null && inp.sent === true) {
    out.push(`<p class="meta">${e(sl(lang, recv ? 'rel.rec.input.line' : 'rel.input.line', { propositions: inp.propositions ?? '?', anchored: inp.anchored ?? '?', candidates: inp.candidates ?? '?' }))}</p>`)
  }
  if (inp !== null && ((inp.droppedByBudget ?? 0) > 0 || inp.skippedQueries > 0)) {
    out.push(`<p class="meta">${e(sl(lang, 'rel.input.dropped', { n: inp.droppedByBudget ?? 0, q: inp.skippedQueries }))}</p>`)
  }
  if (inp !== null && inp.digest !== null) out.push(`<p class="meta">${e(sl(lang, recv ? 'rel.rec.input.digest' : 'rel.input.digest', { digest: inp.digest }))}</p>`)
  if (inp !== null && inp.sent === false) out.push(`<p class="meta">${e(sl(lang, recv ? 'rel.rec.input.notSent' : 'rel.input.notSent'))}</p>`)
  if (rel.providerCalls !== null) out.push(`<p class="meta">${e(sl(lang, 'rel.input.calls', { n: rel.providerCalls }))}</p>`)
  if (rel.referenceEdges.length > 0) {
    out.push(
      `<div class="field"><h4>${e(sl(lang, 'rel.refs.heading'))}</h4><p class="note">${e(sl(lang, 'rel.refs.note'))}</p><ul>${rel.referenceEdges
        .map(
          (x) =>
            `<li>${e(
              sl(lang, 'rel.refs.item', {
                label: x.label,
                resolution: x.resolution !== null ? slKnown(lang, 'rel.refs.res.', x.resolution) : '?',
                destinations: x.destinations.length > 0 ? x.destinations.join('; ') : sl(lang, 'rel.refs.none'),
                n: x.candidatesSelected ?? '?',
              }),
            )}</li>`,
        )
        .join('')}</ul></div>`,
    )
  }
  if (rel.state === 'evaluated' && rel.relations.length === 0) out.push(`<p class="warn">${e(sl(lang, recv ? 'rel.rec.empty' : 'rel.empty'))}</p>`)
  if (rel.relations.length > 0) out.push(`<ol class="claims">${rel.relations.map((r, i) => relationHtml(lang, r, i + 1)).join('')}</ol>`)
  if (rel.notEvaluated.length > 0) {
    out.push(
      `<div class="field"><h4>${e(sl(lang, 'rel.notEvaluated.heading'))}</h4><p class="note">${e(sl(lang, 'rel.notEvaluated.note'))}</p><ul>${rel.notEvaluated
        .map(
          (c) =>
            `<li><p><strong>${e(c.candidateId)}</strong></p>` +
            (c.ruleStatement !== null ? `<p>${e(sl(lang, 'rel.notEvaluated.forRule', { statement: c.ruleStatement }))}</p>` : '') +
            (c.viaReference.length > 0 ? `<p class="meta">${e(sl(lang, 'rel.via', { list: c.viaReference.join(', ') }))}</p>` : '') +
            `<ul>${spanLi(lang, c.passage)}</ul>` +
            (c.cues.length > 0 ? `<p class="meta">${e(sl(lang, 'rel.cues', { list: c.cues.join(', ') }))}</p>` : '') +
            '</li>',
        )
        .join('')}</ul></div>`,
    )
  }
  if (rel.unverifiedLinks.length > 0) {
    out.push(
      `<div class="field"><h4>${e(sl(lang, 'rel.unverified.heading'))}</h4><p class="note">${e(sl(lang, 'rel.unverified.note'))}</p><ul>${rel.unverifiedLinks
        .map((u) => `<li>${e(sl(lang, 'rel.unverified.item', { id: u.candidateId, relation: u.relationId ?? '?' }))}</li>`)
        .join('')}</ul></div>`,
    )
  }
  if (rel.skipped.length > 0) {
    out.push(`<div class="field"><h4>${e(sl(lang, 'rel.skipped.heading'))}</h4><ul>${rel.skipped.map((s) => `<li>${e(sl(lang, 'rel.skipped.item', { id: s.candidateId, reason: s.reason }))}</li>`).join('')}</ul></div>`)
  }
  if (rel.issues.length > 0) {
    out.push(`<div class="field"><h4>${e(sl(lang, 'rel.issues'))}</h4><ul>${rel.issues.map((i) => `<li><code>${e(i.code)}</code> ${e(i.message)}</li>`).join('')}</ul></div>`)
  }
  return out.join('')
}

function impactInterpHtml(lang: Lang, env: ReviewEnvelope): string {
  const impact = readInterpretationImpact(env.changeImpact)
  if (impact === null) return ''
  const out: string[] = [`<h3>${e(sl(lang, 'sem.impact.heading'))}</h3><p class="note">${e(sl(lang, 'sem.impact.note'))}</p>`]
  if (impact.status === 'not-evaluated') out.push(`<p class="warn">${e(sl(lang, 'sem.impact.notEvaluated'))}</p>`)
  else if (impact.status === 'unreadable') out.push(`<p class="warn">${e(sl(lang, 'sem.impact.unreadable'))}</p>`)
  else if (impact.status === 'unavailable') {
    out.push(`<p class="warn">${e(sl(lang, 'sem.impact.unavailable', { reason: knownText(lang, 'sem.impact.reasonUnavailable.', impact.reason ?? '') }))}</p>`)
  } else {
    if (impact.status === 'partial') out.push(`<p class="warn">${e(sl(lang, 'sem.impact.partial'))}</p>`)
    if (impact.upstreamClaimImpact === 'unavailable') out.push(`<p class="warn">${e(sl(lang, 'sem.impact.upstreamUnavailable'))}</p>`)
    if (impact.previousStage !== null) out.push(`<p class="meta">${e(sl(lang, 'sem.impact.previousStage', { task: impact.previousStage.taskId, state: impact.previousStage.state }))}</p>`)
    out.push(
      `<h4>${e(sl(lang, 'sem.impact.stale'))}</h4>` +
        (impact.stale.length === 0
          ? `<p class="meta">${e(sl(lang, 'sem.impact.none'))}</p>`
          : `<ul>${impact.stale.map((s) => `<li>${e(s.id)}${s.reasons.length > 0 ? `<ul>${s.reasons.map((r) => `<li>${e(impactReason(lang, r))}</li>`).join('')}</ul>` : ''}</li>`).join('')}</ul>`),
    )
    if (impact.unverifiable.length > 0) {
      out.push(
        `<h4>${e(sl(lang, 'sem.impact.unverifiable'))}</h4><ul>${impact.unverifiable
          .map((u) => `<li>${e(u.id)} — ${e(knownText(lang, 'sem.impact.unverifiableReason.', u.reason))}</li>`)
          .join('')}</ul>`,
      )
    }
    if (impact.unchanged.length > 0) out.push(`<h4>${e(sl(lang, 'sem.impact.unchanged'))}</h4><ul>${impact.unchanged.map((id) => `<li>${e(id)}</li>`).join('')}</ul>`)
  }
  return out.join('')
}

/** The semantic section of the report: same view-model as the screen, every dynamic value escaped. */
function semanticHtml(lang: Lang, env: ReviewEnvelope, view: ReviewView, sem: SemanticView): string {
  const show = view.stages.some((s) => s.origin !== 'none') || env.changeImpact !== undefined
  if (!show) return ''
  const out: string[] = [`<section><h2>${e(sl(lang, 'sem.heading'))}</h2><p class="note">${e(sl(lang, 'sem.disclaimer'))}</p>`]
  if (sem.incompleteStages.length > 0) out.push(`<p class="warn">${e(sl(lang, 'sem.incomplete', { list: sem.incompleteStages.map((s) => stageName(lang, s)).join(', ') }))}</p>`)

  // Interpretations
  out.push(`<h3>${e(sl(lang, 'sem.interp.heading'))}</h3><p class="note">${e(sl(lang, 'sem.interp.note'))}</p>`)
  if (sem.interpretationsState === 'unavailable') out.push(`<p class="warn">${e(sl(lang, 'sem.interp.unavailable'))}</p>`)
  if (sem.interpretationsState === 'recorded-empty') out.push(`<p class="warn">${e(sl(lang, 'sem.interp.recordedEmpty'))}</p>`)
  if (sem.finalInterpretations !== null) {
    out.push(`<h4>${e(sl(lang, 'sem.interp.final'))}</h4><p class="note">${e(sl(lang, 'sem.interp.finalNote'))}</p>`)
    out.push(interpStageHtml(lang, sem.finalInterpretations, false))
  }
  if (sem.provisionalInterpretations.length > 0) {
    out.push(`<h4>${e(sl(lang, 'sem.interp.provisional'))}</h4><p class="note">${e(sl(lang, 'sem.interp.provisionalNote'))}</p>`)
    if (sem.finalWithoutInterpretations) out.push(`<p class="warn">${e(sl(lang, 'sem.interp.finalWithout'))}</p>`)
    for (const s of sem.provisionalInterpretations) out.push(interpStageHtml(lang, s, true))
  }
  if (sem.earlierInterpretations.length > 0) {
    out.push(`<h4>${e(sl(lang, 'sem.interp.earlier'))}</h4><p class="note">${e(sl(lang, 'sem.interp.provisionalNote'))}</p>`)
    for (const s of sem.earlierInterpretations) out.push(interpStageHtml(lang, s, true))
  }

  // Context scenarios and questions
  out.push(`<h3>${e(sl(lang, 'sem.ctx.heading'))}</h3><p class="note">${e(sl(lang, 'sem.ctx.note'))}</p>`)
  out.push(`<p class="note">${e(sl(lang, sem.contextKind === 'absent' ? 'sem.ctx.absent' : sem.contextKind === 'null' ? 'sem.ctx.null' : 'sem.ctx.known'))}</p>`)
  if (sem.scenarioGroups.length === 0) out.push(`<p class="warn">${e(sl(lang, 'sem.ctx.none'))}</p>`)
  for (const g of sem.scenarioGroups) {
    const it = g.interpretation
    out.push(`<h4>${e(sl(lang, 'sem.ctx.about', { summary: it.summary !== null ? it.summary : (it.id ?? '') }))}</h4><p class="meta">${e(stageName(lang, g.stage))}</p>`)
    if (it.scenarios.length > 0) out.push(`<ol class="claims">${it.scenarios.map((sc, i) => scenarioHtml(lang, sc, i + 1)).join('')}</ol>`)
    if (it.questions.length > 0) {
      out.push(
        `<div class="field"><h5>${e(sl(lang, 'sem.ctx.questions'))}</h5><ul>${it.questions
          .map(
            (q) =>
              `<li><p><strong>${e(q.question !== null ? q.question : sl(lang, 'sem.interp.noSummary'))}</strong></p>` +
              (q.why !== null ? `<p><span class="meta">${e(sl(lang, 'sem.ctx.questionWhy'))}: </span>${e(q.why)}</p>` : '') +
              (q.scenarios.length > 0
                ? `<p class="meta">${e(sl(lang, 'sem.ctx.questionScenarios', { list: q.scenarios.map((s) => (s.summary !== null ? s.summary : s.id)).join(' · ') }))}</p>`
                : '') +
              '</li>',
          )
          .join('')}</ul></div>`,
      )
    }
  }
  if (sem.scenarioGroups.some((g) => g.interpretation.questions.length > 0)) out.push(`<p class="note">${e(sl(lang, 'sem.ctx.questionsNote'))}</p>`)

  // Model assessments
  out.push(`<h3>${e(sl(lang, 'sem.assess.heading'))}</h3><p class="note">${e(sl(lang, 'sem.assess.note'))}</p>`)
  if (sem.assessmentState === 'no-stage') out.push(`<p class="meta">${e(sl(lang, 'sem.assess.noStage'))}</p>`)
  if (sem.assessmentState === 'not-recorded') out.push(`<p class="warn">${e(sl(lang, 'sem.assess.notRecorded'))}</p>`)
  if (sem.assessmentState === 'recorded' && sem.assessmentMissing.length > 0) {
    out.push(`<p class="warn">${e(sl(lang, 'sem.assess.missingStage', { list: sem.assessmentMissing.map((s) => stageName(lang, s)).join(', ') }))}</p>`)
  }
  if (sem.finalAssessment !== null) out.push(`<h4>${e(sl(lang, 'sem.assess.final'))}</h4>${assessStageHtml(lang, sem.finalAssessment, false)}`)
  if (sem.provisionalAssessments.length > 0) {
    out.push(`<h4>${e(sl(lang, 'sem.assess.provisional'))}</h4><p class="note">${e(sl(lang, 'sem.assess.provisionalNote'))}</p>`)
    for (const s of sem.provisionalAssessments) out.push(assessStageHtml(lang, s, true))
  }
  if (sem.earlierAssessments.length > 0) {
    out.push(`<h4>${e(sl(lang, 'sem.assess.earlier'))}</h4>`)
    for (const s of sem.earlierAssessments) out.push(assessStageHtml(lang, s, true))
  }

  if (sem.reconciliationRelations === undefined) out.push(relationsHtml(lang, sem.relations))
  else {
    if (sem.reconciliationRelations !== null) out.push(relationsHtml(lang, sem.reconciliationRelations, 'reconciliation'))
    out.push(relationsHtml(lang, sem.relations, 'later', sem.reconciliationRelations !== null))
  }
  out.push(inventoryHtml(lang, sem))
  out.push(impactInterpHtml(lang, env))
  out.push('</section>')
  return out.join('')
}

// ─── K16.6: revision comparison, open points, investigations ─────────────────

const SEM_KEYS: ReadonlySet<string> = new Set(SEMANTIC_KEYS)

/** A translated label for a value the product knows; otherwise the caller's own wording. */
function semKnown(lang: Lang, prefix: string, value: string, other: (v: string) => string): string {
  const key = `${prefix}${value}`
  return value !== 'unknown' && SEM_KEYS.has(key) ? sl(lang, key as SemanticKey) : other(value)
}
const semPlain = (lang: Lang, prefix: string, value: string): string => semKnown(lang, prefix, value, (v) => v)

function histQuoteHtml(lang: Lang, q: HistoricalQuote): string {
  const s = q.source
  const where = sl(lang, 'rev.hist.source', {
    title: s.title !== null ? s.title : (s.documentId ?? '—'),
    version: s.version !== null ? (s.hash !== null ? shortVersion(s.version, s.hash) : s.version) : '—',
  })
  return (
    `<li class="span"><p class="meta">${e(sl(lang, q.role === 'support' ? 'rev.hist.quote.support' : 'rev.hist.quote.counter'))}</p>` +
    (q.literal !== null
      ? `<blockquote class="history" style="border-left:3px dashed #888;padding-left:.6rem;margin-left:0">${e(q.literal)}</blockquote>`
      : `<p>${e(q.page !== null ? sl(lang, 'rev.hist.page', { page: q.page }) : '—')}</p>`) +
    `<p class="meta">${e(where)} · ${e(sl(lang, `rev.hist.rel.${s.relation}` as SemanticKey))}</p></li>`
  )
}

const HIST_FIELD_LABEL: Record<string, ReviewKey> = {
  actor: 'ev.field.actor',
  scope: 'ev.field.scope',
  conditions: 'ev.field.conditions',
  exceptions: 'ev.field.exceptions',
  missingPremises: 'ev.field.missingPremises',
  alternatives: 'ev.field.alternatives',
}

/** An earlier review's conclusion as history. Its quotes are text of the earlier version, never located in the current text. */
function histBodyHtml(lang: Lang, st: HistoricalStatement): string {
  const parts: string[] = []
  if (st.text !== null) parts.push(`<p>${e(st.text)}</p>`)
  if (st.effect !== null) parts.push(`<div class="field"><h5>${e(sl(lang, 'rev.hist.effect'))}</h5><p>${e(st.effect)}</p></div>`)
  for (const f of st.fields) {
    parts.push(
      `<div class="field"><h5>${e(rt(lang, HIST_FIELD_LABEL[f.key] ?? 'ev.field.detail'))}</h5><ul>` +
        f.notes
          .map((n) => `<li>${n.text !== null ? `<p>${e(n.text)}</p>` : ''}${n.quotes.length > 0 ? `<ul>${n.quotes.map((q) => histQuoteHtml(lang, q)).join('')}</ul>` : ''}</li>`)
          .join('') +
        '</ul></div>',
    )
  }
  if (st.quotes.length > 0) parts.push(`<div class="field"><p class="meta">${e(sl(lang, 'rev.hist.note'))}</p><ul>${st.quotes.map((q) => histQuoteHtml(lang, q)).join('')}</ul></div>`)
  parts.push(detailBlock(st.detail, rt(lang, 'ev.field.detail')))
  return parts.join('')
}

function scopeHtml(lang: Lang, scope: ScopeView | null): string {
  const out: string[] = [`<div class="field"><h4>${e(sl(lang, 'rev.scope.heading'))}</h4>`]
  if (scope === null || scope.changed === null) out.push(`<p class="warn">${e(sl(lang, 'rev.scope.unknown'))}</p>`)
  if (scope !== null) {
    if (scope.changed === false) out.push(`<p>${e(sl(lang, 'rev.scope.unchanged'))}</p>`)
    if (scope.added.length > 0) out.push(`<p>${e(sl(lang, 'rev.scope.added', { list: scope.added.join(', ') }))}</p>`)
    if (scope.removed.length > 0) out.push(`<p>${e(sl(lang, 'rev.scope.removed', { list: scope.removed.join(', ') }))}</p>`)
    if (scope.reordered) out.push(`<p>${e(sl(lang, 'rev.scope.reordered'))}</p>`)
    for (const d of scope.changedDocuments) out.push(`<p>${e(sl(lang, 'rev.scope.changedDoc', { id: d.documentId, fields: d.fields.join(', ') }))}</p>`)
    if (scope.contextChanged === true) {
      out.push(
        `<p>${e(sl(lang, 'rev.scope.context', { was: scope.contextWas !== null ? semPlain(lang, 'rev.scope.ctx.', scope.contextWas) : '?', now: scope.contextNow !== null ? semPlain(lang, 'rev.scope.ctx.', scope.contextNow) : '?' }))}</p>`,
      )
    }
  }
  out.push(`<p class="note">${e(sl(lang, 'rev.scope.note'))}</p></div>`)
  return out.join('')
}

function candidateHtml(lang: Lang, c: CandidateRow, n: number): string {
  const disp = c.disposition === 'unknown' ? sl(lang, 'rev.cand.disp.unknown', { disposition: '—' }) : semKnown(lang, 'rev.cand.disp.', c.disposition, (d) => sl(lang, 'rev.cand.disp.unknown', { disposition: d }))
  const kind = c.kind === 'claim' ? sl(lang, 'rev.cand.kind.claim') : c.kind === 'interpretation' ? sl(lang, 'rev.cand.kind.interpretation') : ''
  const headline = c.statement !== null && c.statement.text !== null ? c.statement.text : c.label
  const reasons = c.disposition === 'rejected' || c.disposition === 'pending' ? c.hostReasons : []
  const out: string[] = [`<li class="claim"><h4>${e(sl(lang, 'rev.cand.n', { n }))}${kind !== '' ? ` · ${e(kind)}` : ''}</h4>`]
  out.push(`<p>${e(headline !== null ? headline : sl(lang, 'rev.cand.untitled'))}</p>`)
  out.push(`<p class="${c.disposition === 'pending' ? 'warn' : 'meta'}">${e(disp)}</p>`)
  if (reasons.length > 0) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.reason', { reason: reasons.map((r) => semPlain(lang, 'rev.reason.', r)).join('; ') }))}</p>`)
  if (c.reason !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.reason', { reason: semPlain(lang, 'rev.reason.', c.reason) }))}</p>`)
  if (c.current !== null && c.disposition !== 'pending') {
    const cur = c.current
    out.push(`<div class="field"><h5>${e(sl(lang, 'rev.cand.current.heading'))}</h5>`)
    if (cur.relation !== null) out.push(`<p>${e(sl(lang, 'rev.cand.current.relation', { relation: semPlain(lang, 'rev.rel.', cur.relation) }))}</p>`)
    if (cur.to.length > 0) {
      out.push(`<p class="meta">${e(sl(lang, 'rev.cand.current.to'))}</p><ul>${cur.to.map((t) => `<li>${t.text !== null ? `<p>${e(t.text)}</p>` : ''}<p class="meta">${e(t.id)}</p></li>`).join('')}</ul>`)
    }
    if (cur.note !== null) out.push(`<p>${e(sl(lang, 'rev.cand.current.note', { note: cur.note }))}</p>`)
    out.push(cur.evidence.length > 0 ? spansBlock(lang, sl(lang, 'rev.cand.current.evidence'), cur.evidence) : `<p class="meta">${e(sl(lang, 'rev.cand.current.noEvidence'))}</p>`)
    if (cur.modelAttributed) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.current.attributed'))}</p>`)
    out.push('</div>')
  }
  const use = c.statement !== null ? c.statement.currentUse : null
  if (c.validatedPriorWork || use !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.hist.reused'))}</p>`)
  if (use !== null) {
    if (use.question !== null) out.push(`<p>${e(sl(lang, 'rev.hist.reusedQuestion', { question: use.question }))}</p>`)
    if (use.explanation !== null) out.push(`<p>${e(sl(lang, 'rev.hist.reusedWhy', { text: use.explanation }))}</p>`)
    out.push(spansBlock(lang, sl(lang, 'rev.hist.reusedEvidence'), use.evidence))
  }
  if (c.statement === null) out.push(`<p class="warn">${e(sl(lang, 'rev.cand.noText'))}</p>`)
  else out.push(`<div class="field"><h5>${e(sl(lang, 'rev.hist.summary'))}</h5>${histBodyHtml(lang, c.statement)}</div>`)
  if (c.originJobId !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.origin', { job: c.originJobId }))}</p>`)
  for (const s of c.sources) {
    out.push(
      `<p class="meta">${e(
        sl(lang, 'rev.hist.source', {
          title: s.title !== null ? s.title : (s.documentId ?? '—'),
          version: s.version !== null ? (s.hash !== null ? shortVersion(s.version, s.hash) : s.version) : '—',
        }),
      )} · ${e(sl(lang, `rev.hist.rel.${s.relation}` as SemanticKey))}</p>`,
    )
  }
  if (c.uncertainty.length > 0) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.uncertainty', { list: c.uncertainty.join(', ') }))}</p>`)
  if (c.negativeCount > 0) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.negative', { n: c.negativeCount }))}</p>`)
  out.push('</li>')
  return out.join('')
}

function comparisonHtml(lang: Lang, panel: RevisionPanelView): string {
  if (!panel.showComparison) return ''
  const { lineage, execution } = panel
  const out: string[] = [`<section><h2>${e(sl(lang, 'rev.cmp.heading'))}</h2><p class="note">${e(sl(lang, 'rev.cmp.lead'))}</p>`]
  if (lineage.previousJobId !== null) {
    out.push(`<p class="meta">${e(sl(lang, 'rev.cmp.prev', { job: lineage.previousJobId }))}</p><p class="meta">${e(sl(lang, 'rev.cmp.prevNote'))}</p>`)
  }
  const lin =
    lineage.kind === 'not-recorded'
      ? sl(lang, 'rev.lin.not-recorded')
      : lineage.kind === 'not-committed'
        ? sl(lang, 'rev.lin.not-committed')
        : lineage.kind === 'predates'
          ? sl(lang, 'rev.lin.predates')
          : lineage.kind === 'unavailable-record'
            ? sl(lang, 'rev.lin.unavailable-record', { reason: lineage.reason ?? '?' })
            : lineage.kind === 'unreadable'
              ? sl(lang, 'rev.lin.unreadable')
              : null
  if (lin !== null) out.push(`<p class="warn">${e(lin)}</p>`)
  if (lineage.relation !== null) {
    out.push(
      lineage.relation.status === 'verified'
        ? `<p class="meta">${e(sl(lang, 'rev.lin.relation.verified'))}</p>`
        : `<p class="warn">${e(sl(lang, 'rev.lin.relation.other', { status: lineage.relation.status }))}</p>`,
    )
  }
  const exec =
    execution.status === 'pending'
      ? sl(lang, 'rev.exec.pending')
      : execution.status === 'settled'
        ? sl(lang, 'rev.exec.settled')
        : execution.status === 'unreadable'
          ? sl(lang, 'rev.exec.unreadable')
          : execution.status === 'not-recorded'
            ? sl(lang, 'rev.exec.not-recorded')
            : null
  if (exec !== null) out.push(`<p class="${execution.status === 'settled' ? 'meta' : 'warn'}">${e(exec)}</p>`)
  if (lineage.producer !== null && lineage.producer.compatible === false) {
    out.push(`<p class="warn">${e(sl(lang, 'rev.prod.incompatible', { list: lineage.producer.differences.length > 0 ? lineage.producer.differences.join(', ') : '?' }))}</p>`)
  }
  if (execution.predecessor !== null && execution.predecessor.status !== 'verified') out.push(`<p class="warn">${e(sl(lang, 'rev.exec.predecessor', { status: execution.predecessor.status }))}</p>`)
  if (execution.reconciliation !== null && execution.reconciliation.usable === false) {
    out.push(`<p class="warn">${e(sl(lang, 'rev.exec.reconcUnusable', { reason: execution.reconciliation.reason ?? execution.reconciliation.status ?? execution.reconciliation.state ?? '?' }))}</p>`)
  }
  const hasExec = execution.status === 'pending' || execution.status === 'settled'
  if (hasExec || lineage.kind === 'linked') out.push(scopeHtml(lang, execution.scope !== null ? execution.scope : lineage.scope))
  if (hasExec) {
    out.push(`<h3>${e(sl(lang, 'rev.cand.heading'))}</h3><p class="note">${e(sl(lang, 'rev.cand.note'))}</p>`)
    if (execution.candidates.length === 0) out.push(`<p class="meta">${e(sl(lang, 'rev.exec.noCandidates'))}</p>`)
    if (execution.omittedCandidates !== null && execution.omittedCandidates > 0) out.push(`<p class="warn">${e(sl(lang, 'rev.exec.omitted', { n: execution.omittedCandidates }))}</p>`)
    const order = ['pending', 'revalidated-linked', 'superseded', 'resolved-by-current-evidence', 'rejected']
    let n = 0
    const group = (title: string, rows: CandidateRow[]): void => {
      if (rows.length === 0) return
      out.push(`<h4>${e(title)} (${rows.length})</h4><ol class="claims">${rows.map((c) => candidateHtml(lang, c, ++n)).join('')}</ol>`)
    }
    for (const g of order) group(sl(lang, `rev.cand.group.${g}` as SemanticKey), execution.candidates.filter((c) => c.disposition === g))
    group(sl(lang, 'rev.cand.group.unknown'), execution.candidates.filter((c) => !order.includes(c.disposition)))
  }
  if (execution.pendingWork.length > 0) {
    out.push(`<h3>${e(sl(lang, 'rev.pw.heading'))}</h3><p class="note">${e(sl(lang, 'rev.pw.note'))}</p><ol class="claims">`)
    execution.pendingWork.forEach((p, i) => {
      out.push(
        `<li class="claim"><h4>${e(sl(lang, 'rev.pw.n', { n: i + 1 }))}</h4>` +
          `<h5>${e(sl(lang, 'rev.pw.question'))}</h5><p>${e(p.question ?? '—')}</p>` +
          `<p class="${p.open === true ? 'warn' : 'meta'}">${e(semKnown(lang, 'rev.pw.disp.', p.disposition, (d) => sl(lang, 'rev.pw.disp.unknown', { disposition: d === 'unknown' ? '—' : d })))}</p>` +
          (p.open === true ? `<p class="meta">${e(sl(lang, 'rev.pw.open'))}</p>` : p.open === false ? `<p class="meta">${e(sl(lang, 'rev.pw.closed'))}</p>` : '') +
          (p.previousStatus !== null ? `<p class="meta">${e(sl(lang, 'rev.pw.prevStatus', { status: p.previousStatus }))}</p>` : '') +
          (p.blockedBy.length > 0 ? `<p>${e(sl(lang, 'rev.pw.blocked', { list: p.blockedBy.map((b) => (b.description !== '' ? b.description : b.kind)).join(' · ') }))}</p>` : '') +
          (p.request !== null ? `<p>${e(sl(lang, 'rev.pw.request', { request: p.request }))}</p>` : '') +
          (p.outcome !== null ? `<p class="meta">${e(sl(lang, 'rev.pw.outcome', { status: p.outcome }))}</p>` : '') +
          '</li>',
      )
    })
    out.push('</ol>')
  }
  if (hasExec) {
    out.push(`<h3>${e(sl(lang, 'rev.work.heading'))}</h3><p class="note">${e(sl(lang, 'rev.work.note'))}</p>`)
    const w = execution.work
    if (w === null) out.push(`<p class="warn">${e(sl(lang, 'rev.work.notRecorded'))}</p>`)
    else {
      out.push(`<p>${e(sl(lang, 'rev.work.fresh', { n: w.fresh.length, calls: w.freshProviderCalls !== null ? w.freshProviderCalls : sl(lang, 'rev.work.callsUnknown') }))}</p>`)
      out.push(`<p>${e(sl(lang, 'rev.work.exact', { n: w.reusedExact.length }))}</p>`)
      out.push(`<p>${e(sl(lang, 'rev.work.validated', { n: w.reusedValidated.length }))}</p>`)
      if (w.reusedExact.length === 0 && w.reusedValidated.length === 0) out.push(`<p class="meta">${e(sl(lang, 'rev.work.noneReused'))}</p>`)
      if (w.reusedValidated.length > 0) {
        out.push(
          `<ul>${w.reusedValidated.map((v) => `<li>${e(sl(lang, 'rev.work.validatedItem', { task: v.taskId, earlier: v.earlierTaskId ?? '?', job: v.earlierJobId ?? '?', by: v.validatedBy ?? '?' }))}</li>`).join('')}</ul>`,
        )
      }
    }
    const r = execution.workReuse
    if (r !== null) {
      out.push(`<h4>${e(sl(lang, 'rev.reuse.heading'))}</h4><p>${e(semKnown(lang, 'rev.reuse.status.', r.status, (s) => s))}</p>`)
      if (r.eligibleEarlierWork !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.reuse.eligible', { n: r.eligibleEarlierWork }))}</p>`)
      if (r.validationProviderCalls !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.reuse.calls', { n: r.validationProviderCalls }))}</p>`)
      if (r.targets.length > 0) {
        out.push(
          `<ul>${r.targets
            .map(
              (t) =>
                `<li><p class="meta">${e(sl(lang, 'rev.reuse.target'))}</p><p>${e(t.question ?? t.targetTaskId)}</p>` +
                (t.verdict !== null ? `<p class="meta">${e(sl(lang, 'rev.reuse.verdict', { verdict: semPlain(lang, 'rev.reuse.verdict.', t.verdict) }))}</p>` : '') +
                `<p class="meta">${e(semKnown(lang, 'rev.reuse.disp.', t.disposition, (d) => (d === 'unknown' ? sl(lang, 'rev.reuse.disp.unknown') : sl(lang, 'rev.reuse.disp.other', { state: d }))))}</p></li>`,
            )
            .join('')}</ul>`,
        )
      }
    }
  }
  out.push('</section>')
  return out.join('')
}

function continuityRowHtml(lang: Lang, r: ContinuityRow): string {
  const kind = semKnown(lang, 'rev.ob.kind.', r.kind, (k) => (k !== '' ? k : '—'))
  const state = semKnown(lang, 'rev.ob.state.', r.state, (s) => sl(lang, 'rev.ob.state.unknown', { state: s }))
  const out: string[] = [`<li class="claim"><h4>${e(kind)}</h4><p class="${r.group === 'unresolved' ? 'warn' : 'meta'}">${e(state)}</p>`]
  out.push(`<div class="field"><h5>${e(sl(lang, 'rev.ob.original'))}</h5>`)
  if (r.historical !== null) out.push(histBodyHtml(lang, r.historical))
  else if (r.original !== null) out.push((r.original.text !== null ? `<p>${e(r.original.text)}</p>` : '') + spansBlock(lang, undefined, r.original.evidence) + detailBlock(r.original.detail))
  out.push('</div>')
  if (r.current !== null) {
    out.push(`<div class="field"><h5>${e(sl(lang, 'rev.ob.current'))}</h5>`)
    if (r.current.relation !== null) out.push(`<p>${e(sl(lang, 'rev.ob.currentRelation', { relation: semPlain(lang, 'rev.rel.', r.current.relation) }))}</p>`)
    if (r.current.to.length > 0) out.push(`<p>${e(sl(lang, 'rev.ob.currentTo', { list: r.current.to.join(', ') }))}</p>`)
    if (r.current.note !== null) out.push(`<p>${e(sl(lang, 'rev.ob.currentNote', { note: r.current.note }))}</p>`)
    out.push(spansBlock(lang, undefined, r.current.evidence))
    if (r.current.modelAttributed) out.push(`<p class="meta">${e(sl(lang, 'rev.cand.current.attributed'))}</p>`)
    out.push('</div>')
  }
  if (r.retained !== null && r.retained.code !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.ob.retainedCode', { code: r.retained.code }))}</p>`)
  if (r.origins.length > 0) out.push(`<p class="meta">${e(sl(lang, 'rev.ob.origin', { list: r.origins.join(', ') }))}</p>`)
  out.push('</li>')
  return out.join('')
}

function blockedHtml(lang: Lang, items: readonly { kind: string; description: string; request: string | null; found: boolean }[]): string {
  if (items.length === 0) return ''
  return (
    `<div class="field"><h5>${e(sl(lang, 'rev.inv.blockedBy'))}</h5><ul>` +
    items
      .map(
        (b) =>
          `<li><p>${b.kind !== '' ? `<strong>${e(semPlain(lang, 'rev.req.kind.', b.kind))}: </strong>` : ''}${e(b.description)}${b.found ? ` ${e(sl(lang, 'rev.inv.blockedFound'))}` : ''}</p>` +
          (b.request !== null ? `<p class="meta">${e(sl(lang, 'rev.pw.request', { request: b.request }))}</p>` : '') +
          '</li>',
      )
      .join('') +
    '</ul></div>'
  )
}

function openPointsHtml(lang: Lang, panel: RevisionPanelView): string {
  if (!panel.showQuestions) return ''
  const out: string[] = [`<section><h2>${e(sl(lang, 'rev.q.heading'))}</h2><p class="note">${e(sl(lang, 'rev.q.lead'))}</p>`]
  const o = panel.openCounts
  if (o.pendingEarlier + o.unresolvedObligations + o.optionalRequests > 0) {
    out.push(`<p><strong>${e(sl(lang, 'rev.q.openSummary', { pending: o.pendingEarlier, unresolved: o.unresolvedObligations, requests: o.optionalRequests }))}</strong></p>`)
  }
  // Conditions, exceptions and open points
  const c = panel.continuity
  out.push(`<h3>${e(sl(lang, 'rev.ob.heading'))}</h3><p class="note">${e(sl(lang, 'rev.ob.lead'))}</p>`)
  if (c.status === 'not-recorded') out.push(`<p class="warn">${e(sl(lang, 'rev.ob.notRecorded'))}</p>`)
  if (c.status === 'unreadable') out.push(`<p class="warn">${e(sl(lang, 'rev.ob.unreadable'))}</p>`)
  if (c.status === 'recorded') {
    if (c.rows.length === 0) out.push(`<p class="warn">${e(sl(lang, 'rev.ob.empty'))}</p>`)
    if (c.counts.length > 0) {
      out.push(`<p class="meta">${e(sl(lang, 'rev.ob.counts', { inputs: c.inputs !== null ? c.inputs : c.rows.length, list: c.counts.map((x) => `${semPlain(lang, 'rev.ob.short.', x.state)}: ${x.n}`).join(', ') }))}</p>`)
    }
    if (c.linksInvalid > 0) out.push(`<p class="warn">${e(sl(lang, 'rev.ob.linksInvalid', { n: c.linksInvalid, total: c.linksTotal }))}</p>`)
    const groups: { g: ContinuityRow['group']; key: SemanticKey }[] = [
      { g: 'unresolved', key: 'rev.ob.group.unresolved' },
      { g: 'discharged', key: 'rev.ob.group.discharged' },
      { g: 'unknown', key: 'rev.ob.group.unknown' },
      { g: 'carried', key: 'rev.ob.group.carried' },
    ]
    for (const { g, key } of groups) {
      const rows = c.rows.filter((r) => r.group === g)
      if (rows.length > 0) out.push(`<h4>${e(sl(lang, key))} (${rows.length})</h4><ol class="claims">${rows.map((r) => continuityRowHtml(lang, r)).join('')}</ol>`)
    }
  }
  // Investigations
  const inv = panel.investigations
  out.push(`<h3>${e(sl(lang, 'rev.inv.heading'))}</h3><p class="note">${e(sl(lang, 'rev.inv.lead'))}</p>`)
  if (inv.status === 'not-recorded') out.push(`<p class="warn">${e(sl(lang, 'rev.inv.notRecorded'))}</p>`)
  if (inv.status === 'unreadable') out.push(`<p class="warn">${e(sl(lang, 'rev.inv.unreadable'))}</p>`)
  if (inv.status === 'recorded' && inv.rows.length === 0) out.push(`<p class="meta">${e(sl(lang, 'rev.inv.none'))}</p>`)
  if (inv.rows.length > 0) {
    out.push('<ol class="claims">')
    inv.rows.forEach((r, i) => {
      const outcome = r.outcome === null ? sl(lang, 'rev.inv.noOutcome') : semKnown(lang, 'rev.inv.outcome.', r.outcome, (s) => sl(lang, 'rev.inv.outcome.other', { status: s }))
      out.push(
        `<li class="claim"><h4>${e(sl(lang, 'rev.inv.n', { n: i + 1 }))}</h4>` +
          `<h5>${e(sl(lang, 'rev.inv.question'))}</h5><p>${e(r.question ?? r.taskId)}</p>` +
          (r.reason !== null ? `<h5>${e(sl(lang, 'rev.inv.purpose'))}</h5><p>${e(r.reason)}</p>` : '') +
          (r.consequence !== null ? `<h5>${e(sl(lang, 'rev.inv.consequence'))}</h5><p>${e(r.consequence)}</p>` : '') +
          (r.expectedResolution !== null ? `<h5>${e(sl(lang, 'rev.inv.expected'))}</h5><p>${e(r.expectedResolution)}</p>` : '') +
          `<p class="${r.outcome === 'resolved' ? 'meta' : 'warn'}">${e(outcome)}</p>` +
          (r.summary !== null ? `<h5>${e(sl(lang, 'rev.inv.summary'))}</h5><p>${e(r.summary)}</p>` : '') +
          (r.examined.length > 0 ? `<p class="meta">${e(sl(lang, 'rev.inv.examined', { list: r.examined.join(', ') }))}</p>` : '') +
          blockedHtml(lang, r.blockedBy) +
          (r.inputResults.length > 0
            ? `<h5>${e(sl(lang, 'rev.inv.inputResults'))}</h5><ul>${r.inputResults.map((x) => `<li><p class="meta">${e(semPlain(lang, 'rev.inv.outcome.', x.status))}</p>${x.summary !== null ? `<p>${e(x.summary)}</p>` : ''}</li>`).join('')}</ul>`
            : '') +
          '</li>',
      )
    })
    out.push('</ol>')
  }
  if (inv.settled.length > 0) {
    out.push(`<h4>${e(sl(lang, 'rev.inv.settled.heading'))}</h4><ul>`)
    for (const s of inv.settled) {
      out.push(
        `<li>${s.question !== null ? `<p>${e(s.question)}</p>` : ''}<p class="warn">${e(semKnown(lang, 'rev.inv.settled.', s.status, (x) => sl(lang, 'rev.inv.settled.other', { status: x })))}</p>${blockedHtml(lang, s.blockedBy)}</li>`,
      )
    }
    out.push('</ul>')
  }
  if (inv.requests.length > 0) {
    out.push(`<h4>${e(sl(lang, 'rev.req.heading'))}</h4><p class="note">${e(sl(lang, 'rev.req.lead'))}</p><ul>`)
    for (const q of inv.requests) {
      out.push(
        `<li><p>${q.kind !== '' ? `<strong>${e(semPlain(lang, 'rev.req.kind.', q.kind))}: </strong>` : ''}${e(q.description)}</p>` +
          (q.request !== null ? `<p class="meta">${e(sl(lang, 'rev.pw.request', { request: q.request }))}</p>` : '') +
          (q.verification !== null ? `<p class="meta">${e(semPlain(lang, 'rev.req.verification.', q.verification))}</p>` : '') +
          '</li>',
      )
    }
    out.push(`</ul><p class="note">${e(sl(lang, 'rev.req.how'))}</p>`)
  }
  if (inv.supersededRequests.length > 0) out.push(`<p class="meta">${e(sl(lang, 'rev.req.superseded', { n: inv.supersededRequests.length }))}</p>`)
  // Diagnostic
  out.push(`<h3>${e(sl(lang, 'rev.diag.heading'))}</h3><p class="note">${e(sl(lang, 'rev.diag.note'))}</p>`)
  if (panel.lineage.relation !== null) out.push(`<p class="meta">${e(sl(lang, 'rev.diag.relation', { status: panel.lineage.relation.status }))}</p>`)
  out.push(`<h4>${e(sl(lang, 'rev.proc.heading'))}</h4>`)
  if (panel.procedures.rows.length === 0) out.push(`<p class="meta">${e(sl(lang, 'rev.proc.none'))}</p>`)
  else {
    out.push('<ul>')
    for (const r of panel.procedures.rows) {
      const act =
        r.activation === null
          ? sl(lang, 'rev.proc.activation.unknown')
          : r.activation === 'active-in-requests'
            ? sl(lang, 'rev.proc.activation.active-in-requests', { n: r.requestsCarrying ?? '?', total: r.requests ?? '?' })
            : r.activation === 'inconsistent'
              ? sl(lang, 'rev.proc.activation.inconsistent', { n: r.requestsCarrying ?? '?', total: r.requests ?? '?' })
              : semKnown(lang, 'rev.proc.activation.', r.activation, (s) => sl(lang, 'rev.proc.activation.other', { status: s }))
      out.push(
        `<li><p class="meta">${e(sl(lang, 'rev.proc.task', { task: r.taskId }))}</p><p>${e(
          r.status === 'selected'
            ? sl(lang, 'rev.proc.status.selected', { list: r.selected.map((s) => `${s.id} ${s.version}`).join(', ') })
            : r.status === 'general'
              ? sl(lang, 'rev.proc.status.general')
              : sl(lang, 'rev.proc.status.other', { status: r.status }),
        )}</p>` +
          (r.reason !== null ? `<p class="meta">${e(semPlain(lang, 'rev.proc.reason.', r.reason))}</p>` : '') +
          r.selected.filter((s) => s.attributedReason !== null).map((s) => `<p class="meta">${e(sl(lang, 'rev.proc.attributed', { reason: s.attributedReason as string }))}</p>`).join('') +
          (r.unrecognized.length > 0 ? `<p class="meta">${e(sl(lang, 'rev.proc.unrecognized', { list: r.unrecognized.join(', ') }))}</p>` : '') +
          (r.unavailable.length > 0 ? `<p class="meta">${e(sl(lang, 'rev.proc.unavailable', { list: r.unavailable.join(', ') }))}</p>` : '') +
          `<p class="meta">${e(act)}</p></li>`,
      )
    }
    out.push('</ul>')
  }
  out.push('</section>')
  return out.join('')
}

/** K16.6: open points, then the comparison with an earlier review. Both follow the current reading. Same view-model as the screen. */
function revisionHtml(lang: Lang, env: ReviewEnvelope, view: ReviewView): string {
  const panel = buildRevisionView(env, view)
  return openPointsHtml(lang, panel) + comparisonHtml(lang, panel)
}

export function buildReviewHtml(input: ReviewExportInput): string {
  const { envelope: env, lang } = input
  const view = buildReviewView(env)
  const sem = buildSemanticView(env, view)
  const state = env.job.state
  const time = formatObservedTime(lang, input.observedAt)
  const nl = lang === 'es' ? 'es-MX' : 'en-US'
  const docs = env.input.dossier.documents
  const stateText = rt(lang, `state.${state}` as ReviewKey)
  const stageOf = (taskId: string): StageView | undefined => view.stages.find((s) => s.taskId === taskId)
  const out: string[] = []

  // 1. Status first: what the reader must know before any result.
  out.push(`<h1>${e(rt(lang, 'ex.title'))}</h1>`)
  out.push(`<p class="note">${e(rt(lang, input.origin === 'retained' ? 'ex.subtitle.retained' : 'ex.subtitle.live', { time }))}</p>`)
  out.push(`<section><h2>${e(rt(lang, 'ex.status'))}</h2>`)
  out.push(`<p><strong>${e(stateText)}</strong> · ${e(rt(lang, 'sv.revision'))}: ${e(String(env.job.revision))}</p>`)
  out.push(`<p class="note">${e(rt(lang, 'ex.statusNote', { time }))}</p>`)
  if (state !== 'completed') out.push(`<p class="warn">${e(rt(lang, 'ex.notCompleted', { state: stateText }))}</p>`)
  if (state === 'outcome-unknown' || view.outcomeUnknown) out.push(`<p class="warn">${e(rt(lang, 'ex.outcomeUnknown'))}</p>`)
  if (view.incomplete && view.outcome !== 'not-started') out.push(`<p class="warn">${e(rt(lang, 'ev.incomplete'))}</p>`)
  if (view.rawNotRetained) out.push(`<p class="warn">${e(rt(lang, 'task.rawNotRetained'))}</p>`)
  if (view.bookingNotSaved) out.push(`<p class="warn">${e(rt(lang, 'ev.retention.booking'))}</p>`)
  if (view.outcomeUnknown) out.push(`<p class="warn">${e(rt(lang, 'ev.retention.outcomeUnknown'))}</p>`)
  out.push(`<p>${e(rt(lang, 'ex.semantic'))}</p>`)
  out.push(`<p class="note">${e(rt(lang, 'ev.disclaimer'))}</p>`)
  out.push(`<p class="note">${e(rt(lang, 'job.techNote'))}</p></section>`)

  // 2. Results.
  out.push(`<section><h2>${e(rt(lang, 'ev.heading'))}</h2>`)
  const outcomeKey: ReviewKey | null =
    view.outcome === 'not-started'
      ? 'ev.outcome.notStarted'
      : view.outcome === 'in-progress'
        ? 'ex.outcome.inProgress'
        : view.outcome === 'complete-zero'
          ? 'ev.outcome.completeZero'
          : view.outcome === 'unreadable'
            ? 'ev.outcome.unreadable'
            : view.outcome === 'unknown'
              ? 'ev.outcome.unknown'
              : null
  if (outcomeKey !== null) {
    out.push(
      `<p><strong>${e(view.outcome === 'complete-zero' && sem.hasContent ? sl(lang, 'sem.outcome.zeroClaimsButSemantic') : rt(lang, outcomeKey))}</strong></p>`,
    )
  }
  out.push(`<p class="note">${e(rt(lang, 'ex.unlocatedNote'))}</p>`)

  if (view.final !== null) {
    const f = view.final
    out.push(`<h3>${e(rt(lang, 'ev.final.heading'))}</h3><p class="note">${e(rt(lang, 'ev.final.note'))}</p>`)
    if (f.truncated === true) out.push(`<p class="warn">${e(rt(lang, 'ev.stage.truncated'))}</p>`)
    if (f.claims.length === 0 && !view.finalEmptyButProvisional) out.push(`<p>${e(rt(lang, 'ev.final.none'))}</p>`)
    if (view.finalEmptyButProvisional) out.push(`<p class="warn">${e(rt(lang, 'ev.final.emptyButProvisional'))}</p>`)
    out.push(visualSummaryHtml(lang, f))
    out.push(claimsList(lang, f.claims))
    out.push(notesBlock(lang, rt(lang, 'ev.missing.premises'), f.missingPremises))
    out.push(notesBlock(lang, rt(lang, 'ev.resolutions.heading'), f.resolutions))
  }

  if (view.provisional.length > 0) {
    out.push(`<h3>${e(rt(lang, 'ev.prov.heading'))}</h3><p class="note">${e(rt(lang, 'ev.prov.note'))}</p>`)
    if (view.reconcileUnavailable) out.push(`<p class="note">${e(rt(lang, 'ev.prov.reconcileUnavailable'))}</p>`)
    for (const s of view.provisional) out.push(stageBlock(lang, s, false))
  }

  const missingSources = view.stages.filter((s) => s.missingSources.length > 0)
  if (missingSources.length > 0) {
    out.push(`<h3>${e(rt(lang, 'ev.missing.sources'))}</h3><p class="note">${e(rt(lang, 'ev.missing.sourcesNote'))}</p>`)
    for (const s of missingSources) out.push(notesBlock(lang, stageName(lang, s), s.missingSources))
  }

  const disputeGroups = [...(view.final ? [view.final] : []), ...view.provisional].filter((s) => s.disputes.length > 0)
  const disputesReadable = view.stages.some((s) => s.disputesKnown)
  if (disputeGroups.length > 0 || (disputesReadable && !view.incomplete && view.outcome === 'results')) {
    out.push(`<h3>${e(rt(lang, 'ev.disputes.heading'))}</h3>`)
    if (disputeGroups.length === 0) out.push(`<p class="note">${e(rt(lang, 'ev.disputes.none'))}</p>`)
    for (const s of disputeGroups) {
      out.push(`<h4>${e(stageName(lang, s))}</h4><ol class="disputes">${s.disputes.map((d, i) => disputeHtml(lang, d, i + 1, s.claims)).join('')}</ol>`)
    }
  }

  if (view.calculations.length > 0 || view.unreadableCalculations > 0) {
    out.push(`<h3>${e(rt(lang, 'ev.calc.heading'))}</h3><p class="note">${e(rt(lang, 'ev.calc.note'))}</p>`)
    if (view.unreadableCalculations > 0) out.push(`<p class="note">${e(rt(lang, 'ev.calc.unreadable', { n: view.unreadableCalculations }))}</p>`)
    out.push(`<ol class="claims">${view.calculations.map((c) => calcHtml(lang, c, stageOf(c.taskId) ? stageName(lang, stageOf(c.taskId) as StageView) : '')).join('')}</ol>`)
  }

  const coverage = view.stages.filter((s) => s.coverage.length > 0)
  if (coverage.length > 0) {
    out.push(`<h3>${e(rt(lang, 'ev.coverage.heading'))}</h3>`)
    for (const s of coverage) {
      out.push(
        `<h4>${e(stageName(lang, s))}</h4><ul>${s.coverage
          .map(
            (c) =>
              `<li>${e(c.title !== null ? c.title : (c.documentId ?? ''))}${c.coverage !== null ? ` — ${e(lab(lang, 'ev.coverage.', c.coverage))}` : ''}${c.matchesSource ? '' : ` — ${e(rt(lang, 'ev.coverage.mismatch'))}`}</li>`,
          )
          .join('')}</ul>`,
      )
    }
  }

  if (view.earlier.length > 0) {
    out.push(`<h3>${e(rt(lang, 'ev.earlier.summary'))}</h3><p class="note">${e(rt(lang, 'ev.prov.note'))}</p>`)
    for (const s of view.earlier) out.push(stageBlock(lang, s, true))
  }

  if (view.impact !== null) {
    const im = view.impact
    out.push(`<h3>${e(rt(lang, 'impact.heading'))}</h3><p class="note">${e(rt(lang, 'impact.note'))}</p>`)
    if (im.status === 'unavailable') out.push(`<p>${e(rt(lang, 'impact.unavailable', { reason: im.reason ?? '' }))}</p>`)
    if (im.status === 'unreadable') out.push(`<p>${e(rt(lang, 'impact.unreadable'))}</p>`)
    if (im.status === 'available') {
      out.push(`<p class="note">${e(rt(lang, 'impact.claimsNote'))}</p>`)
      if (im.stale.length > 0) {
        out.push(
          `<h4>${e(rt(lang, 'impact.stale'))}</h4><ul>${im.stale
            .map((s) => `<li>${e(s.claimId)}${s.reasons.length > 0 ? `<ul>${s.reasons.map((r) => `<li>${e(impactReason(lang, r))}</li>`).join('')}</ul>` : ''}</li>`)
            .join('')}</ul>`,
        )
      }
      if (im.unchanged.length > 0) out.push(`<h4>${e(rt(lang, 'impact.unchanged'))}</h4><ul>${im.unchanged.map((id) => `<li>${e(id)}</li>`).join('')}</ul>`)
    }
  }

  const listed = view.stages.filter((s) => s.stageKind !== 'settle')
  if (listed.length > 0) {
    out.push(`<h3>${e(rt(lang, 'ev.stages.heading'))}</h3><ul>`)
    for (const s of listed) {
      out.push(
        `<li><strong>${e(stageName(lang, s))}</strong> — ${e(rt(lang, `state.${s.taskState}` as ReviewKey))}` +
          `${s.claimsKnown ? ` · ${e(rt(lang, 'ev.stage.claimsCount', { n: s.claims.length }))}` : ''}` +
          `${s.origin === 'partial' ? ` · ${e(rt(lang, 'ev.stage.partialRecord'))}` : ''}` +
          `${s.error ? ` · ${e(rt(lang, 'ev.stageError', { code: s.error.code }))} ${e(s.error.message)}` : ''}` +
          `${s.taskState === 'outcome-unknown' ? ` · ${e(rt(lang, 'state.outcome-unknown.note'))}` : ''}</li>`,
      )
    }
    out.push('</ul>')
  }
  out.push('</section>')

  // 2b. Semantic readings: interpretations, scenarios and questions, model judgment, independent inventory.
  out.push(semanticHtml(lang, env, view, sem))

  // 2c. K16.6: open points and the comparison with an earlier review (history is labelled, never a current finding).
  out.push(revisionHtml(lang, env, view))

  // 3. Context: absent, null and known are different statements.
  out.push(`<section><h2>${e(rt(lang, 'ctx.facts.heading'))}</h2>`)
  const ck = contextKind(env.input)
  if (ck === 'absent') out.push(`<p>${e(rt(lang, 'ex.ctx.absent'))}</p>`)
  else if (ck === 'null') out.push(`<p>${e(rt(lang, 'ex.ctx.null'))}</p>`)
  else {
    const ctx = contextFacts(env.input.context)
    if (ctx.facts.length === 0) out.push(`<p>${e(rt(lang, 'ctx.facts.none'))}</p>`)
    else {
      out.push(
        `<dl>${ctx.facts
          .map((f) => {
            const k = `ctx.fact.${f.path.join('.')}`
            const label = KEY_SET.has(k) ? rt(lang, k as ReviewKey) : f.path.join(' › ')
            const last = f.path[f.path.length - 1]
            const v = last === 'partyType' && KEY_SET.has(`ctx.value.${f.value}`) ? rt(lang, `ctx.value.${f.value}` as ReviewKey) : f.value
            return `<dt>${e(label)}</dt><dd>${e(v)}</dd>`
          })
          .join('')}</dl>`,
      )
    }
    if (ctx.truncated) out.push(`<p class="note">${e(rt(lang, 'ctx.facts.truncated'))}</p>`)
  }
  out.push('</section>')

  // 4. Exact originals with their identities.
  out.push(`<section><h2>${e(rt(lang, 'ex.sources'))}</h2>`)
  out.push(`<p class="note">${e(ol(lang, 'ex.o.textNote'))}</p>`)
  for (const d of docs) {
    out.push(
      `<h3>${e(d.title)}</h3><p class="note">${e(rt(lang, 'source.id'))}: ${e(d.id)} · ${e(rt(lang, 'retained.version'))}: ${e(shortVersion(d.version, d.hash))} · ` +
        `${e(rt(lang, 'retained.length'))}: ${e(d.length.toLocaleString(nl))}</p>` +
        `<p class="note">${e(rt(lang, 'retained.hash'))}: ${e(d.hash)}</p>` +
        `<p class="note">${e(provenanceLine(lang, d))}</p>${originalStatusHtml(lang, d)}<pre>${e(d.text)}</pre>`,
    )
  }
  out.push('</section>')

  // 5. Identities, procedure and retention.
  out.push(`<section><h2>${e(rt(lang, 'ex.ids'))}</h2>`)
  out.push(`<p>${e(rt(lang, 'job.id'))}: ${e(env.job.id)}</p>`)
  out.push(`<p>${e(rt(lang, 'retained.dossier'))}: ${e(env.input.dossier.identity)}</p>`)
  out.push(`<p>${e('input')}: ${e(env.input.identity)}</p>`)
  out.push(`<p>${e(rt(lang, 'job.strategy'))}: ${e(env.job.strategy)}</p>`)
  out.push(`<p>${e(rt(lang, 'ex.procedure'))}: ${e(env.job.procedureVersion)}</p>`)
  if (env.job.procedures) out.push(`<p>${e(rt(lang, 'ex.procStatus'))}: ${e(env.job.procedures.status)}${env.job.procedures.code ? ` (${e(env.job.procedures.code)})` : ''}</p>`)
  const models = reportedModels(env)
  out.push(models.length > 0 ? `<p>${e(rt(lang, 'ex.models'))}: ${models.map(e).join(', ')}</p>` : `<p>${e(rt(lang, 'ex.modelsNone'))}</p>`)
  if (env.job.conditions.length > 0) out.push(`<p>${e(rt(lang, 'job.conditions'))}: ${env.job.conditions.map(e).join(', ')}</p>`)
  out.push(`<h3>${e(rt(lang, 'ex.retention'))}</h3><ul>`)
  for (const s of view.stages) {
    const parts: string[] = []
    if (s.origin === 'none') parts.push(rt(lang, 'prov.noRecord'))
    else if (!s.readable) parts.push(rt(lang, 'prov.unreadableRecord'))
    else {
      parts.push(s.retention.rawNotRetained ? rt(lang, 'task.rawNotRetained') : rt(lang, 'ex.ret.noWarning'))
      if (s.retention.bookingNotSaved) parts.push(rt(lang, 'ev.retention.booking'))
      if (s.retention.outcomeUnknown) parts.push(rt(lang, 'ev.retention.outcomeUnknown'))
    }
    out.push(`<li><strong>${e(stageName(lang, s))}</strong>: ${parts.map(e).join(' ')}</li>`)
  }
  out.push('</ul></section>')

  out.push(`<footer><p class="note">${e(rt(lang, 'ex.footer'))}</p></footer>`)

  const title = `${rt(lang, 'ex.title')}${docs[0] ? ` — ${docs[0].title}` : ''}`
  return (
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` +
    `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(title)}</title><style>${CSS}</style></head><body>${out.join('')}</body></html>`
  )
}
