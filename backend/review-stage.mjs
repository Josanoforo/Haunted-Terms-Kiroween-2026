// Reusable bounded source-tool review stage (S4; intended for reuse by S5).
//
// One stage = one fresh provider context: procedure + COMPLETE original sources
// + (separately) supplied user context. The provider may call only the three
// real dossier tools. The host executes each call against the real dossier and
// feeds the exact result (same call id) back in the next turn. Nothing here
// judges semantics; it only runs the loop and reports how it ended.
//
// Stage outcome (`status`):
//   'final'      provider returned a final output (NOT yet validated by the caller)
//   'incomplete' loop ended without a final output (bounded rounds, aborted, ...)
//   'failed'     provider error, malformed response, unsupported action, source mismatch
// A provider error after dispatch is never retried here.

import { createHash } from 'node:crypto'
import { search, resolveSpan, followReference } from './source-dossier.mjs'
import { evaluateQuantity, evaluateDeadline } from './sourced-calculations.mjs'
import { normalizeMedia } from './source-media.mjs'
import { isPageEvidence, resolveEvidence } from './visual-evidence.mjs'

export const DEFAULT_MAX_TOOL_ROUNDS = 8

// Schema of a source span as the dossier verifies it (shared by the calculator tools).
function SPAN_SCHEMA() {
  return {
    type: 'object',
    description:
      'A verbatim span of a supplied source, verified by the host against the original text. Copy documentId, version and hash exactly as supplied.',
    properties: {
      documentId: { type: 'string' },
      version: { type: 'string' },
      hash: { type: 'string' },
      start: { type: 'integer', minimum: 0, description: 'Start offset (UTF-16 code units) in the source text.' },
      end: { type: 'integer', minimum: 0, description: 'End offset (exclusive).' },
      literal: { type: 'string', description: 'The exact source text between start and end.' },
    },
    required: ['documentId', 'version', 'hash', 'start', 'end', 'literal'],
  }
}

export const TOOL_DEFINITIONS = Object.freeze([
  Object.freeze({
    name: 'search',
    description:
      'Literal search over the canonical extracted text of the original sources (it cannot search page images or original PDF bytes). Returns every matching span (documentId, version, hash, start, end, literal). An empty list means the searched extracted text was inspected and has no match; it says nothing about what the visible pages show.',
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string' }, documentId: { type: 'string' } },
      required: ['query'],
    },
  }),
  Object.freeze({
    name: 'resolveSpan',
    description:
      'Verify evidence against the original sources. A span {documentId, version, hash, start, end, literal} is checked against the canonical text and returns resolved or unavailable. Page evidence {kind:"page-evidence", documentId, version, hash, mediaIdentity, bytesSha256, page, observation, region?} for a document that carries original PDF bytes is checked ONLY for those identities, the retained original bytes and the page range: resolved means the associations are real, never that the page shows what you observed (your observation and any region stay your own attributed reading, and the result is never literal verified text). Stale or wrong identities, a missing original or an out-of-range page return unavailable.',
    inputSchema: {
      type: 'object',
      properties: { span: { type: 'object', description: 'A source span, or a page-evidence entry (kind "page-evidence").' } },
      required: ['span'],
    },
  }),
  Object.freeze({
    name: 'followReference',
    description:
      'Follow a reference found in a source span to another supplied document (by targetDocumentId or targetTitle). Returns resolved, missing, ambiguous or unavailable.',
    inputSchema: {
      type: 'object',
      properties: {
        sourceSpan: { type: 'object' },
        targetDocumentId: { type: 'string' },
        targetTitle: { type: 'string' },
      },
      required: ['sourceSpan'],
    },
  }),
  Object.freeze({
    name: 'evaluateQuantity',
    description:
      'Exact decimal arithmetic over quantities quoted in the original sources, run by the host (not by you). Call it only when every operand is a number written in a cited source span and the premises that make the arithmetic applicable are backed; otherwise leave the quantity pending/unknown. The result is status computed (value and unit, CONDITIONAL on the recorded premises; applicability is supplied or model-asserted, not proven), unresolved (issues and pendingPremises, no value) or invalid (issues, no value). It never decides which clause applies, which document prevails, or any legal effect, and it never turns an unresolved quantity into 0. Supported: multiply = exactly one unit-rate operand (unit NUMERATOR/DENOMINATOR, e.g. USD/active-seat) times one count operand whose unit equals the DENOMINATOR (e.g. active-seat), needing at least one required premise with status supplied or source-supported; add = 2 to 8 operands with the same role and the same unit; subtract = exactly 2 operands with the same role and unit. No unit conversion, no duration arithmetic, no tax or invoice computation. Limits: at most 8 operands, 32 premises, 16 evidence spans per premise; values at most 40 characters, 30 significant digits, 18 decimal places.',
    inputSchema: {
      type: 'object',
      properties: {
        request: {
          type: 'object',
          description: 'The typed quantity request. Every span must be a verbatim span from the supplied sources.',
          properties: {
            operation: { type: 'string', enum: ['multiply', 'add', 'subtract'] },
            operands: {
              type: 'array',
              minItems: 1,
              maxItems: 8,
              description: 'Each operand quotes one number from a source span.',
              items: {
                type: 'object',
                properties: {
                  value: {
                    type: 'string',
                    description:
                      'Strict decimal string such as "12" or "0.5" or "-3": optional leading "-", no "+", no exponent, no leading zeros, no spaces. It must appear as a whole numeric token in sourceSpan.literal.',
                  },
                  unit: {
                    type: 'string',
                    description:
                      'A 3-letter uppercase currency code (USD), a lowercase counted-thing atom (active-seat), or a rate NUMERATOR/DENOMINATOR (USD/active-seat) whose denominator is an atom.',
                  },
                  role: {
                    type: 'string',
                    enum: ['unit-rate', 'count', 'amount', 'duration', 'unknown'],
                    description: 'What the number is. A count must be a nonnegative integer. Use unknown if the role is not clear; the result will then stay unresolved.',
                  },
                  sourceSpan: { $ref: '#/definitions/span' },
                },
                required: ['value', 'unit', 'role', 'sourceSpan'],
              },
            },
            premises: {
              type: 'array',
              maxItems: 32,
              description:
                'Conditions that make the arithmetic applicable (for example that the rate is the pricing basis for the counted items). May be empty, but multiply needs at least one required premise that is supplied or source-supported.',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Unique non-empty id within this request.' },
                  status: {
                    type: 'string',
                    enum: ['supplied', 'source-supported', 'unresolved', 'contradicted'],
                    description:
                      'supplied = given by the user context; source-supported = backed by evidenceSpans (at least one required); unresolved or contradicted = not established. A required premise that is unresolved or contradicted makes the result unresolved.',
                  },
                  required: { type: 'boolean', description: 'Whether the calculation depends on this premise.' },
                  evidenceSpans: {
                    type: 'array',
                    maxItems: 16,
                    items: { $ref: '#/definitions/span' },
                  },
                },
                required: ['id', 'status', 'required', 'evidenceSpans'],
              },
            },
            unit: {
              type: 'string',
              description: 'Optional expected result unit in the same grammar. A mismatch with the computed unit returns unresolved; no conversion is made.',
            },
          },
          required: ['operation', 'operands', 'premises'],
        },
      },
      required: ['request'],
      definitions: { span: SPAN_SCHEMA() },
    },
  }),
  Object.freeze({
    name: 'evaluateDeadline',
    description:
      'Calendar-date arithmetic for a deadline stated in the original sources, run by the host (not by you). Call it only when the anchor date, the duration and the counting convention are each written in cited source spans; otherwise leave the deadline pending/unknown. The result is status computed (dateISO, CONDITIONAL on the recorded premises; applicability is supplied or model-asserted, not proven), unresolved (issues and pendingPremises, no date) or invalid (issues, no date). It never decides which clause applies or any legal effect, and a missing or unclear duration, convention, calendar or timezone is never defaulted to 0 or to a date. Supported: calendar-days with an explicit counting convention (exclude-anchor-day: end = anchor + N days; include-anchor-day: the anchor day counts as day 1, end = anchor + N - 1 days, N must be at least 1) in the proleptic Gregorian calendar, date-only anchors or timestamps explicitly in UTC. Business days, other timezones, offsets, holidays and fractional days return unresolved. The anchor date must be stated in the cited span as ISO (YYYY-MM-DD) or as a written month name with day and year (English or Spanish); numeric dd/mm/yyyy forms are not accepted. The counting convention must be evidenced in the cited span as a clause relating exclusion/inclusion to the anchor day (for example "the day of receipt is not counted").',
    inputSchema: {
      type: 'object',
      properties: {
        request: {
          type: 'object',
          description: 'The typed deadline request. Every span must be a verbatim span from the supplied sources.',
          properties: {
            anchor: {
              type: 'object',
              description: 'The date the period starts from.',
              properties: {
                dateISO: {
                  type: 'string',
                  description: 'YYYY-MM-DD, or YYYY-MM-DDTHH:MM:SSZ for a UTC timestamp. Must be an actual calendar date stated in sourceSpan.literal.',
                },
                sourceSpan: { $ref: '#/definitions/span' },
              },
              required: ['dateISO', 'sourceSpan'],
            },
            duration: {
              type: 'object',
              description: 'The length of the period.',
              properties: {
                value: {
                  type: 'number',
                  description: 'Nonnegative integer number of days (at most 3660000). It must appear as a whole numeric token in sourceSpan.literal.',
                },
                unit: { type: 'string', enum: ['calendar-days', 'business-days'], description: 'business-days always returns unresolved.' },
                sourceSpan: { $ref: '#/definitions/span' },
              },
              required: ['value', 'unit', 'sourceSpan'],
            },
            countingConvention: {
              type: 'object',
              description: 'How the anchor day is counted. Required for a computed calendar-days result; the cited span must evidence it.',
              properties: {
                kind: { type: 'string', enum: ['exclude-anchor-day', 'include-anchor-day'] },
                sourceSpan: { $ref: '#/definitions/span' },
              },
              required: ['kind', 'sourceSpan'],
            },
            qualificationSpans: {
              type: 'array',
              maxItems: 16,
              description: 'Optional source spans that qualify or condition the deadline; recorded in the result basis, not interpreted.',
              items: { $ref: '#/definitions/span' },
            },
            premises: {
              type: 'array',
              maxItems: 32,
              description: 'Conditions that make the deadline applicable. May be empty. A required premise that is unresolved or contradicted makes the result unresolved.',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string', description: 'Unique non-empty id within this request.' },
                  status: { type: 'string', enum: ['supplied', 'source-supported', 'unresolved', 'contradicted'], description: 'source-supported needs at least one evidence span.' },
                  required: { type: 'boolean' },
                  evidenceSpans: { type: 'array', maxItems: 16, items: { $ref: '#/definitions/span' } },
                },
                required: ['id', 'status', 'required', 'evidenceSpans'],
              },
            },
            timezone: { type: 'string', description: 'Optional. Only "UTC" is supported; it is required for a timestamp anchor without a Z suffix.' },
            calendar: {
              type: 'object',
              description: 'Optional business calendar record. Business-day arithmetic is not implemented, so supplying it does not make business days computable.',
              properties: {
                id: { type: 'string' },
                version: { type: 'string' },
                weekendDays: { type: 'array', items: { type: 'integer', minimum: 0, maximum: 6 } },
                holidaysISO: { type: 'array', items: { type: 'string', description: 'YYYY-MM-DD' } },
                provenance: { type: 'string', enum: ['explicit-user-supplied', 'source-supported'] },
                evidenceSpans: { type: 'array', maxItems: 16, items: { $ref: '#/definitions/span' } },
              },
              required: ['id', 'version', 'weekendDays', 'holidaysISO', 'provenance', 'evidenceSpans'],
            },
          },
          required: ['anchor', 'duration', 'premises'],
        },
      },
      required: ['request'],
      definitions: { span: SPAN_SCHEMA() },
    },
  }),
])

const TOOL_NAMES = new Set(TOOL_DEFINITIONS.map((t) => t.name))

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Confirm each dossier document still matches its declared length and hash. */
export function verifyDossierSources(dossier) {
  if (!isObject(dossier) || !Array.isArray(dossier.documents) || dossier.documents.length === 0) {
    return { ok: false, message: 'dossier has no documents' }
  }
  for (const d of dossier.documents) {
    if (
      !isObject(d) ||
      typeof d.id !== 'string' ||
      typeof d.text !== 'string' ||
      typeof d.hash !== 'string' ||
      typeof d.version !== 'string'
    ) {
      return { ok: false, message: 'malformed dossier document' }
    }
    const actual = createHash('sha256').update(d.text, 'utf8').digest('hex')
    if (actual !== d.hash || d.text.length !== d.length) {
      return { ok: false, message: `source mismatch for document "${d.id}"` }
    }
    if (d.media !== undefined) {
      // Original visual bytes must still be exactly what was frozen with this source (bytes, hash, identity,
      // binding to this text). Never sent when they do not verify.
      try {
        if (normalizeMedia(d.media, { documentHash: d.hash, provenance: d.provenance }).identity !== d.media.identity) throw new Error('identity')
      } catch {
        return { ok: false, message: `original visual evidence mismatch for document "${d.id}"` }
      }
    }
  }
  return { ok: true }
}

function executeTool(dossier, name, input) {
  try {
    const args = isObject(input) ? input : {}
    if (name === 'search') {
      return search(dossier, { query: args.query, documentId: args.documentId })
    }
    if (name === 'resolveSpan') {
      const target = isObject(args.span) ? args.span : args
      if (isPageEvidence(target)) {
        // SM5b: page evidence (original PDF bytes). Checks identities and page range only, never what the page shows.
        return JSON.parse(JSON.stringify(resolveEvidence(dossier, target)))
      }
      return resolveSpan(dossier, target)
    }
    if (name === 'evaluateQuantity' || name === 'evaluateDeadline') {
      // Host-executed pure calculators against the original dossier. A missing or
      // malformed request is reported by the calculator itself (status invalid).
      const calc = name === 'evaluateQuantity' ? evaluateQuantity : evaluateDeadline
      const outcome = calc(dossier, args.request)
      // Exact JSON-safe result; nothing is added, inferred or defaulted.
      return JSON.parse(JSON.stringify(outcome))
    }
    return followReference(dossier, {
      sourceSpan: args.sourceSpan,
      targetDocumentId: args.targetDocumentId,
      targetTitle: args.targetTitle,
    })
  } catch (e) {
    // Tool-level input errors are reported back to the provider as data.
    return { status: 'error', error: { name: e?.name ?? 'Error', message: String(e?.message ?? e) } }
  }
}

// Provider-reported accounting data (usage, request ids, retention, ...) is kept
// verbatim and additively; nothing is invented when the provider reports none.
const NON_METADATA_KEYS = new Set(['kind', 'calls', 'output', 'name', 'message', 'stack'])
function recordAttempt(result, outcome, source) {
  if (source === null || typeof source !== 'object') return
  const metadata = {}
  for (const [k, v] of Object.entries(source)) {
    if (NON_METADATA_KEYS.has(k) || v === undefined || typeof v === 'function') continue
    try {
      metadata[k] = structuredClone(v)
    } catch {
      /* not cloneable: skipped */
    }
  }
  if (Object.keys(metadata).length === 0) return
  if (!result.providerAttempts) result.providerAttempts = []
  result.providerAttempts.push({ attempt: result.providerCalls, outcome, metadata })
}

function buildBaseMessages({ procedure, dossier, context, stageInputs }) {
  const messages = [
    { kind: 'procedure', id: procedure.id, version: procedure.version, instructions: procedure.instructions },
  ]
  for (const d of dossier.documents) {
    const m = { kind: 'source', documentId: d.id, title: d.title, version: d.version, hash: d.hash, text: d.text }
    if (d.provenance !== undefined) m.provenance = d.provenance
    // SM5a: original visual bytes ride on the source message as separate, attributable evidence. The
    // provider adapter turns them into a native document block; they are never serialized into text.
    if (d.media !== undefined) m.media = d.media
    messages.push(m)
  }
  if (context !== undefined) messages.push({ kind: 'context', value: context })
  // Typed stage data (e.g. task, claims, challenge). Always DATA, never instructions.
  for (const input of stageInputs ?? []) {
    messages.push({ kind: 'stage_input', name: input.name, value: input.value })
  }
  return messages
}

// ── stage session (private lifecycle channel) ────────────────────────────────
//
// Each runReviewStage call owns one stage session. It is attached to every provider request as a
// NON-enumerable symbol property, so it is never copied by JSON/structuredClone, never listed by
// Object.keys/entries, never compared by deep equality, and never part of messages, transcript,
// providerAttempts or any stored output. A provider that holds transient per-stage state (the
// semantic adapter's opaque continuation) may register a release callback on it; the session runs
// every callback exactly once when the stage actually ends (final, incomplete, failed, exception,
// cancellation), whether or not another provider call would follow. Providers that ignore it are unaffected.
// A wrapper that builds a new request object from an old one should call carryStageSession(from, to).
export const STAGE_SESSION = Symbol.for('ht.review-stage.session')

function createStageSession() {
  const cleanups = new Set()
  let ended = false
  return Object.freeze({
    get ended() {
      return ended
    },
    /** Register a release callback. When the stage already ended, it runs at once and false is returned. */
    onEnd(fn) {
      if (typeof fn !== 'function') return false
      if (ended) {
        try { fn() } catch { /* release is best effort */ }
        return false
      }
      cleanups.add(fn)
      return true
    },
    off(fn) {
      cleanups.delete(fn)
    },
    end() {
      if (ended) return
      ended = true
      const list = [...cleanups]
      cleanups.clear()
      for (const fn of list) {
        try { fn() } catch { /* release is best effort */ }
      }
    },
  })
}

/** Copy the private stage session (if any) from one request object to another; returns `to`. */
export function carryStageSession(from, to) {
  if (from !== null && typeof from === 'object' && to !== null && typeof to === 'object') {
    const s = from[STAGE_SESSION]
    if (s !== undefined) Object.defineProperty(to, STAGE_SESSION, { value: s, enumerable: false, configurable: true, writable: false })
  }
  return to
}

/**
 * @param {{
 *   stage: string,
 *   procedure: {id:string, version:string, instructions:string},
 *   dossier: object,
 *   context?: unknown,
 *   provider: (req:{stage:string,messages:object[],tools:object[],signal?:AbortSignal}) => Promise<object>,
 *   maxToolRounds?: number,
 *   signal?: AbortSignal,
 * }} args
 */
export async function runReviewStage(args) {
  const session = createStageSession()
  try {
    return await runStageLoop(args ?? {}, session)
  } finally {
    // The stage has actually ended on every path (including a thrown error): release transient provider state.
    session.end()
  }
}

async function runStageLoop(
  {
    stage,
    procedure,
    dossier,
    context,
    provider,
    maxToolRounds = DEFAULT_MAX_TOOL_ROUNDS,
    signal,
    stageInputs,
  },
  session,
) {
  const result = {
    status: 'failed',
    stage,
    final: undefined,
    truncated: false,
    toolRounds: 0,
    providerCalls: 0,
    transcript: [], // assistant_tool_calls / tool_result messages, in order
    issues: [],
    error: undefined,
  }
  const fail = (code, message, extra) => {
    result.issues.push({ code, message })
    if (extra) result.error = extra
    return result
  }

  if (typeof provider !== 'function') return fail('provider-missing', 'no provider supplied')
  if (!Number.isInteger(maxToolRounds) || maxToolRounds < 0) {
    return fail('bad-limit', 'maxToolRounds must be a non-negative integer')
  }
  const sources = verifyDossierSources(dossier)
  if (!sources.ok) return fail('source-mismatch', sources.message)
  if (
    stageInputs !== undefined &&
    (!Array.isArray(stageInputs) || !stageInputs.every((i) => isObject(i) && typeof i.name === 'string' && i.name !== ''))
  ) {
    return fail('bad-stage-input', 'stageInputs must be an array of {name, value}')
  }

  const base = buildBaseMessages({ procedure, dossier, context, stageInputs })
  const seenCallIds = new Set()

  for (;;) {
    if (signal?.aborted) {
      result.status = 'incomplete'
      return fail('aborted', 'aborted before provider call')
    }

    const request = {
      stage,
      messages: [...base, ...result.transcript],
      tools: TOOL_DEFINITIONS,
    }
    if (signal) request.signal = signal
    Object.defineProperty(request, STAGE_SESSION, { value: session, enumerable: false })

    let response
    result.providerCalls++
    try {
      response = await provider(request)
    } catch (e) {
      // Dispatched; outcome unknown. Never retried silently.
      recordAttempt(result, 'exception', e)
      return fail('provider-error', 'provider call failed; not retried', {
        name: e?.name ?? 'Error',
        message: String(e?.message ?? e),
        dispatched: true,
      })
    }

    if (!isObject(response)) return fail('malformed-response', 'provider response is not an object')
    recordAttempt(result, typeof response.kind === 'string' ? response.kind : 'unknown', response)

    if (response.kind === 'error') {
      return fail('provider-error', 'provider returned an error; not retried', {
        dispatched: true,
        ...(isObject(response.error) ? { detail: response.error } : {}),
        ...(typeof response.code === 'string' ? { code: response.code } : {}),
        ...(typeof response.message === 'string' ? { message: response.message } : {}),
        // A length stop keeps its cause visible on the failed stage (the reply was not used; nothing is retried).
        ...(response.truncated === true || response.code === 'output-truncated' ? { truncated: true } : {}),
        ...(typeof response.stopReason === 'string' ? { stopReason: response.stopReason } : {}),
        ...(Number.isInteger(response.outputCapTokens) ? { outputCapTokens: response.outputCapTokens } : {}),
      })
    }

    if (response.kind === 'final') {
      if (!isObject(response.output)) return fail('malformed-output', 'final output is not an object')
      result.final = response.output
      result.truncated =
        response.truncated === true ||
        response.output.truncated === true ||
        response.stopReason === 'max_tokens' ||
        response.stopReason === 'length'
      result.status = 'final'
      return result
    }

    if (response.kind !== 'tool_calls') {
      return fail('malformed-response', `unsupported provider response kind: ${String(response.kind)}`)
    }

    const calls = response.calls
    // Same three unknown conditions as the engine's unknownAttempts predicate.
    if (
      response.outcomeKnown === false ||
      response.outcome === 'unknown' ||
      (isObject(response.retention) && response.retention.bookingSaved === false)
    ) {
      // The adapter could not confirm this response's outcome/booking: its tool calls are never executed.
      return fail('provider-error', 'provider tool-call response has an unknown outcome; nothing was executed', { dispatched: true })
    }
    if (!Array.isArray(calls) || calls.length === 0) {
      return fail('malformed-response', 'tool_calls without calls')
    }
    for (const c of calls) {
      if (!isObject(c) || typeof c.id !== 'string' || c.id === '' || typeof c.name !== 'string') {
        return fail('malformed-response', 'tool call missing id or name')
      }
      if (seenCallIds.has(c.id)) return fail('malformed-response', `duplicate tool call id "${c.id}"`)
      seenCallIds.add(c.id)
    }
    const unsupported = calls.find((c) => !TOOL_NAMES.has(c.name))
    if (unsupported) {
      // Nothing from this batch is executed.
      return fail('unsupported-action', `unsupported tool "${unsupported.name}"; not executed`)
    }
    if (result.toolRounds >= maxToolRounds) {
      result.status = 'incomplete'
      return fail('tool-rounds-exhausted', `no final output within ${maxToolRounds} tool round(s)`)
    }
    result.toolRounds++

    // Record exactly what the provider asked, then the host-produced results.
    result.transcript.push({
      kind: 'assistant_tool_calls',
      calls: calls.map((c) => ({ id: c.id, name: c.name, input: c.input })),
    })
    for (const c of calls) {
      result.transcript.push({ kind: 'tool_result', callId: c.id, result: executeTool(dossier, c.name, c.input) })
    }
  }
}
