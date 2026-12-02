/**
 * useOriginalSources — K15 SM5c: what the open review screen holds of the ORIGINAL PDF bytes of its sources.
 *
 * Two modes, never mixed:
 *   - live (retainedId null): bytes are read on demand, one explicit request per source, from the review
 *     service by a read-only GET and verified in this browser. Nothing is read until the person asks.
 *   - retained (retainedId set): bytes are read ONLY from this browser's saved copy. No network, ever.
 *
 * Safety:
 *   - A late completion cannot replace another source, job or snapshot: every load carries the scope it was
 *     started in and is dropped if the scope changed (job, snapshot or the media identity of a source).
 *   - A normal poll, reconnect or revision of the SAME job/media keeps what was loaded (the scope key holds
 *     the media identities, not the revision), so verified originals are never silently dropped.
 *   - In-flight reads are aborted on unmount and on scope change.
 *   - Nothing here can create, run, resume or cancel a job.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import {
  IDLE_ORIGINAL,
  createOriginalFetcher,
  mediaDocuments,
  originalServiceConfigured,
  type OriginalFetcher,
  type OriginalState,
} from '../lib/review-original'
import { loadRetainedOriginals } from '../lib/review-original-storage'
import type { ReviewEnvelope } from '../lib/review-types'

export interface OriginalSources {
  /** At least one source of this review has original bytes recorded. */
  readonly hasAny: boolean
  /** Reading the bytes is possible at all (retained: always, from the saved copy; live: a service is configured). */
  readonly canRead: boolean
  readonly mode: 'live' | 'retained'
  stateOf(documentId: string): OriginalState
  /** Starts a read (live) if the source is idle or failed. Resolves to the state afterwards. */
  request(documentId: string): Promise<OriginalState>
  /** The verified bytes the app holds right now, by source id (used by an explicit save). */
  held(): Record<string, OriginalState>
}

export interface UseOriginalSourcesOptions {
  envelope: ReviewEnvelope | null
  /** The saved snapshot id when a saved copy is open; null for a live review. */
  retainedId: string | null
  fetcher?: OriginalFetcher
  storage?: Storage | null
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function useOriginalSources(options: UseOriginalSourcesOptions): OriginalSources {
  const { envelope, retainedId } = options
  const fetcher = useMemo(() => options.fetcher ?? createOriginalFetcher(), []) // eslint-disable-line react-hooks/exhaustive-deps
  const mode: 'live' | 'retained' = retainedId !== null ? 'retained' : 'live'

  const targets = useMemo(() => (envelope === null ? [] : mediaDocuments(envelope.input.dossier.documents)), [envelope])
  // The scope: which review and which original bytes. NOT the revision: a poll must not reset what was loaded.
  const scope = useMemo(
    () => (envelope === null ? '' : `${mode}:${retainedId ?? envelope.job.id}:${targets.map((t) => `${t.doc.id}=${t.media.identity}`).join('|')}`),
    [envelope, mode, retainedId, targets],
  )

  const [states, setStates] = useState<Record<string, OriginalState>>({})
  const statesRef = useRef<Record<string, OriginalState>>({})
  const scopeRef = useRef(scope)
  const inflight = useRef<Map<string, Promise<OriginalState>>>(new Map())
  const aborts = useRef<Set<AbortController>>(new Set())
  const envRef = useRef<ReviewEnvelope | null>(envelope)
  envRef.current = envelope

  const put = useCallback((next: Record<string, OriginalState>) => {
    statesRef.current = next
    setStates(next)
  }, [])

  // Scope change: forget the old scope's states, abort its reads, and (retained) read the saved copy.
  useEffect(() => {
    scopeRef.current = scope
    for (const c of aborts.current) c.abort()
    aborts.current.clear()
    inflight.current.clear()
    put({})
    if (mode !== 'retained' || envelope === null || retainedId === null || targets.length === 0) return undefined
    let live = true
    const mine = scope
    void loadRetainedOriginals(options.storage === undefined ? defaultStorage() : options.storage, retainedId, envelope).then((loaded) => {
      if (!live || scopeRef.current !== mine) return
      put(loaded)
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope])

  useEffect(
    () => () => {
      scopeRef.current = `unmounted:${Math.random()}`
      for (const c of aborts.current) c.abort()
      aborts.current.clear()
    },
    [],
  )

  const stateOf = useCallback((documentId: string): OriginalState => states[documentId] ?? IDLE_ORIGINAL, [states])

  const request = useCallback(
    async (documentId: string): Promise<OriginalState> => {
      const cur = statesRef.current[documentId]
      if (cur !== undefined && cur.status === 'verified') return cur
      if (mode === 'retained') return cur ?? IDLE_ORIGINAL // the saved copy is read once, at open; no network here
      const env = envRef.current
      const target = targets.find((t) => t.doc.id === documentId)
      if (env === null || target === undefined) return { status: 'unavailable', reason: 'not-on-server' }
      const pending = inflight.current.get(documentId)
      if (pending !== undefined) return pending
      const mine = scopeRef.current
      const ctrl = new AbortController()
      aborts.current.add(ctrl)
      put({ ...statesRef.current, [documentId]: { status: 'loading' } })
      const p = fetcher(env.job.id, target.index, target.media, ctrl.signal).then((result) => {
        aborts.current.delete(ctrl)
        inflight.current.delete(documentId)
        if (scopeRef.current !== mine) return result // a different review/snapshot/media is shown now: drop it
        put({ ...statesRef.current, [documentId]: result.status === 'idle' ? IDLE_ORIGINAL : result })
        return result
      })
      inflight.current.set(documentId, p)
      return p
    },
    [mode, targets, fetcher, put],
  )

  const held = useCallback((): Record<string, OriginalState> => {
    const out: Record<string, OriginalState> = {}
    for (const k of Object.keys(statesRef.current)) {
      const s = statesRef.current[k]
      if (s !== undefined && s.status === 'verified') out[k] = s
    }
    return out
  }, [])

  const canRead = mode === 'retained' ? true : originalServiceConfigured()
  return { hasAny: targets.length > 0, canRead, mode, stateOf, request, held }
}
