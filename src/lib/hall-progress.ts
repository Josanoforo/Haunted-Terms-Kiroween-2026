/**
 * hall-progress.ts — in-memory reading progress per topic room for ONE LocalRead.
 *
 * Holds only passage keys (`<sourceId>#<paragraph>`), never contract text. It lives in component state:
 * no storage, no network. A passage counts only after the reader actually opened it (expanded its text
 * or opened it in the original) inside that topic. Opening a topic group, defaults and "open all" count
 * for nothing. The same passage can be seen in one topic and not in another.
 */

export type RoomStatus = 'unvisited' | 'partly' | 'read'

export interface HallState {
  /** The exact read this progress belongs to; a different read object means start again. */
  readonly read: object
  readonly seen: Readonly<Record<string, readonly string[]>>
  readonly last: Readonly<Record<string, string>>
}

export function freshHall(read: object): HallState {
  return { read, seen: {}, last: {} }
}

/** Records an inspection. Returns the same object when nothing changes. Keys outside the topic are ignored. */
export function inspect(prev: HallState, read: object, topic: string, key: string, valid: ReadonlySet<string> | undefined): HallState {
  const base = prev.read === read ? prev : freshHall(read)
  if (valid === undefined || !valid.has(key)) return base
  const seen = base.seen[topic] ?? []
  const already = seen.includes(key)
  if (already && base.last[topic] === key) return base
  return {
    read,
    seen: already ? base.seen : { ...base.seen, [topic]: [...seen, key] },
    last: { ...base.last, [topic]: key },
  }
}

export function roomProgress(state: HallState, read: object, topic: string, keys: ReadonlySet<string>): { status: RoomStatus; seen: number; total: number; last: string | undefined } {
  const own = state.read === read ? state : freshHall(read)
  const seen = (own.seen[topic] ?? []).filter((k) => keys.has(k)).length
  const total = keys.size
  const status: RoomStatus = seen === 0 ? 'unvisited' : seen >= total ? 'read' : 'partly'
  const last = own.last[topic]
  return { status, seen, total, last: last !== undefined && keys.has(last) ? last : undefined }
}

export function statusText(status: RoomStatus, seen: number, total: number): string {
  const n = (v: number): string => v.toLocaleString('en-US')
  if (status === 'unvisited') return 'Not visited yet'
  if (status === 'read') return `Read: all ${n(total)} ${total === 1 ? 'passage' : 'passages'} opened`
  return `Partly read: ${n(seen)} of ${n(total)} passages opened`
}
