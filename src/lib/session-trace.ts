/**
 * session-trace.ts — D9 / O3.2 local, text-free session timeline.
 *
 * Behind the B11 session flag ONLY, the client keeps a local timeline of what
 * the participant did during a comprehension session: screen changes, marks
 * focused, cards opened, examples and clauses expanded, three-things choices,
 * and save/export events.
 *
 * Hard invariant (tested): the timeline holds NO contract text, NO note text,
 * and NO network traffic. Every event is a small record of a `kind` plus a
 * fixed set of NON-TEXT fields — enumerated screen names, finding ids, small
 * integer indices/counts and booleans. The recorder's API makes it impossible
 * to pass free text: it accepts only these typed fields, never a raw string of
 * participant/contract content.
 *
 * D9 ("es un hackathon … paremos de ser tan exquisitos"): no consent screen, no
 * extra sign-off. The trace is created only when the session flag is on; with
 * the flag off, `createSessionTrace(false)` returns a no-op recorder that
 * records nothing.
 *
 * A finding id is an opaque analysis-local identifier (e.g. "f3" / a hash-like
 * token), NOT contract text. We still never store the finding's label, quote,
 * harm or the person's restatement — only its id — so the timeline cannot leak
 * contract or note content even if ids were derived from text upstream.
 */

/** The closed set of event kinds the session timeline records. */
export type SessionEventKind =
  | 'screen' // navigated to a screen
  | 'mark-focused' // a finding mark/card received focus
  | 'card-opened' // a finding card was opened/expanded
  | 'example-expanded' // the plain-language example was expanded
  | 'clause-expanded' // the literal clause was expanded on the Reading screen
  | 'three-chosen' // a finding was added to "my three things"
  | 'three-removed' // a finding was removed from "my three things"
  | 'three-restated' // a three-things restatement was edited (length only, no text)
  | 'saved' // the reading was saved locally
  | 'exported' // the reading was exported to local HTML

/** The enumerated screens the trace may name (mirrors AppScreen). */
export type SessionScreen = 'entry' | 'reading' | 'findings' | 'three-things' | 'saved-cards'

/**
 * One timeline entry. Only NON-TEXT fields are allowed:
 *  - `kind`      the event kind
 *  - `at`        a monotonic offset in ms from trace start (not wall-clock PII)
 *  - `screen`    an enumerated screen name (for 'screen')
 *  - `findingId` an opaque analysis-local id (never a label/quote/harm)
 *  - `count`     a small integer (e.g. how many things are now chosen)
 *  - `length`    a character COUNT only (e.g. restatement length) — never the text
 */
export interface SessionEvent {
  readonly kind: SessionEventKind
  readonly at: number
  readonly screen?: SessionScreen
  readonly findingId?: string
  readonly count?: number
  readonly length?: number
}

export interface SessionTraceJson {
  readonly schema: 'ht-session-trace/1'
  /** True only when recording was actually enabled (the B11 flag was on). */
  readonly enabled: boolean
  /** ISO timestamp of trace creation (session start). No participant data. */
  readonly startedAt: string
  readonly events: readonly SessionEvent[]
}

export interface SessionTrace {
  /** Whether this recorder actually records (B11 flag on). */
  readonly enabled: boolean
  screen(screen: SessionScreen): void
  markFocused(findingId: string): void
  cardOpened(findingId: string): void
  exampleExpanded(findingId: string): void
  clauseExpanded(findingId: string): void
  threeChosen(findingId: string, count: number): void
  threeRemoved(findingId: string, count: number): void
  /** Records ONLY the restatement's character length, never its text. */
  threeRestated(findingId: string, length: number): void
  saved(): void
  exported(): void
  /** A snapshot of the timeline so far as a plain, serialisable object. */
  toJson(): SessionTraceJson
  /** The number of events recorded so far. */
  size(): number
}

/** A recorder that records nothing (B11 flag off, or non-session use). */
function createNoopTrace(startedAt: string): SessionTrace {
  const json: SessionTraceJson = { schema: 'ht-session-trace/1', enabled: false, startedAt, events: [] }
  return {
    enabled: false,
    screen() {},
    markFocused() {},
    cardOpened() {},
    exampleExpanded() {},
    clauseExpanded() {},
    threeChosen() {},
    threeRemoved() {},
    threeRestated() {},
    saved() {},
    exported() {},
    toJson() { return json },
    size() { return 0 },
  }
}

/**
 * Create a session trace. When `enabled` is false (the B11 flag is off) this
 * returns a no-op recorder whose `toJson().events` is always empty — nothing is
 * recorded. `now` is injectable for deterministic tests.
 */
export function createSessionTrace(
  enabled: boolean,
  now: () => number = () => Date.now(),
): SessionTrace {
  const startIso = new Date(now()).toISOString()
  if (!enabled) return createNoopTrace(startIso)

  const start = now()
  const events: SessionEvent[] = []
  const at = () => Math.max(0, Math.round(now() - start))
  const push = (e: Omit<SessionEvent, 'at'>) => { events.push({ ...e, at: at() }) }

  return {
    enabled: true,
    screen(screen) { push({ kind: 'screen', screen }) },
    markFocused(findingId) { push({ kind: 'mark-focused', findingId }) },
    cardOpened(findingId) { push({ kind: 'card-opened', findingId }) },
    exampleExpanded(findingId) { push({ kind: 'example-expanded', findingId }) },
    clauseExpanded(findingId) { push({ kind: 'clause-expanded', findingId }) },
    threeChosen(findingId, count) { push({ kind: 'three-chosen', findingId, count }) },
    threeRemoved(findingId, count) { push({ kind: 'three-removed', findingId, count }) },
    threeRestated(findingId, length) { push({ kind: 'three-restated', findingId, length: Math.max(0, Math.round(length)) }) },
    saved() { push({ kind: 'saved' }) },
    exported() { push({ kind: 'exported' }) },
    toJson() {
      return { schema: 'ht-session-trace/1', enabled: true, startedAt: startIso, events: [...events] }
    },
    size() { return events.length },
  }
}

/** Serialise a trace to a pretty JSON string for a local, text-free export. */
export function sessionTraceToJsonString(trace: SessionTrace): string {
  return JSON.stringify(trace.toJson(), null, 2)
}
