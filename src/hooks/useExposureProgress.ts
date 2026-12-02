/**
 * useExposureProgress — K15 S10c: records which findings were actually SHOWN ON SCREEN.
 *
 * A finding counts only when a REAL IntersectionObserver callback reports its primary block inside the
 * viewport (see isExposureShown in lib/review-progress). Component mount, receiving the result, a timeout or
 * selecting a tab never count. Without IntersectionObserver nothing is recorded (reported as unsupported).
 * While the page is hidden callbacks are ignored, and when it becomes visible again everything observed is
 * re-observed so what is on screen then is counted by a fresh real callback.
 *
 * Storage: see lib/review-progress. A corrupt record is not overwritten (shown is session-only until an explicit
 * reset); an unavailable store or a failed write keeps the session set and says so. None of this contacts a
 * server, a model or a job.
 */

import { createContext } from 'preact'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ReviewView } from '../lib/review-evidence'
import type { ReviewEnvelope } from '../lib/review-types'
import {
  EXPOSURE_THRESHOLDS,
  defaultProgressStore,
  isExposureShown,
  listDisplayedFindings,
  loadProgress,
  progressScopeDescriptor,
  resetProgress,
  saveProgress,
  summarizeProgress,
  type ProgressStore,
  type ProgressSummary,
} from '../lib/review-progress'

/** How the stored progress was found for the current scope. */
export type ExposureLoadStatus = 'empty' | 'restored' | 'foreign' | 'corrupt' | 'unavailable'

export interface ExposureStatus {
  /** IntersectionObserver exists in this browser. Without it nothing can be recorded. */
  supported: boolean
  load: ExposureLoadStatus
  /** The last attempt to save failed (the session set is still kept in memory). */
  writeFailed: boolean
  summary: ProgressSummary
  reset: () => void
}

/** Stable (never changes identity) so observed blocks are not re-registered on every render. */
export interface ExposureRegistry {
  register: (id: string, el: Element) => void
  unregister: (id: string, el: Element) => void
}

export const ExposureRegistryContext = createContext<ExposureRegistry | null>(null)
export const ExposureStatusContext = createContext<ExposureStatus | null>(null)

interface Internal {
  descriptor: string
  load: ExposureLoadStatus
  shown: Set<string>
  writeFailed: boolean
}

export interface ExposureApi {
  registry: ExposureRegistry
  status: ExposureStatus | null
}

export function useExposureProgress(envelope: ReviewEnvelope | null, view: ReviewView | null, store?: ProgressStore | null): ExposureApi {
  const descriptor = useMemo(() => (envelope !== null ? progressScopeDescriptor(envelope) : null), [envelope])
  const universe = useMemo(() => (view !== null ? listDisplayedFindings(view) : []), [view])
  const universeIds = useMemo(() => new Set(universe.map((f) => f.id)), [universe])
  const universeRef = useRef(universeIds)
  universeRef.current = universeIds
  const storeRef = useRef<ProgressStore | null | undefined>(store)
  storeRef.current = store
  const resolveStore = useCallback((): ProgressStore | null => (storeRef.current !== undefined ? storeRef.current : defaultProgressStore()), [])

  const [, setTick] = useState(0)
  const bump = useCallback(() => setTick((n) => n + 1), [])

  // The stored progress of the CURRENT scope, read synchronously whenever the scope changes. A different
  // scope never inherits another scope's shown set.
  const internal = useRef<Internal | null>(null)
  if (descriptor === null) {
    internal.current = null
  } else if (internal.current === null || internal.current.descriptor !== descriptor) {
    const loaded = loadProgress(resolveStore(), descriptor)
    internal.current = {
      descriptor,
      load: loaded.status === 'ok' ? 'restored' : loaded.status,
      shown: loaded.status === 'ok' ? loaded.shown : new Set<string>(),
      writeFailed: false,
    }
  }

  const persist = useCallback((): void => {
    const s = internal.current
    if (s === null) return
    // Never replace a corrupt record with session data (that would erase an unknown history), and nothing
    // can be written when the store is unreachable.
    if (s.load === 'corrupt' || s.load === 'unavailable') return
    const r = saveProgress(resolveStore(), s.descriptor, s.shown)
    s.writeFailed = !r.ok
  }, [resolveStore])

  const supported = typeof IntersectionObserver === 'function'
  const observer = useRef<IntersectionObserver | null>(null)
  const byId = useRef(new Map<string, Element>())
  const idOf = useRef(new Map<Element, string>())

  const reobserveAll = useCallback((): void => {
    const io = observer.current
    if (io === null) return
    for (const el of byId.current.values()) {
      io.unobserve(el)
      io.observe(el)
    }
  }, [])

  // One observer per scope. Its callback is bound to the scope that created it: once the scope changes (or the
  // observer is torn down) every callback it still delivers, including entries queued earlier, is ignored, so an
  // observation made for one job is never applied to another. The new observer observes the current elements
  // afresh, so a primary that is really visible now is still counted by a new real callback.
  useEffect(() => {
    if (!supported) return undefined
    const scope = { descriptor, alive: true }
    const io = new IntersectionObserver(
      (entries) => {
        if (!scope.alive) return
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
        const s = internal.current
        if (s === null || scope.descriptor === null || s.descriptor !== scope.descriptor) return
        let changed = false
        for (const e of entries) {
          const id = idOf.current.get(e.target)
          if (id === undefined || byId.current.get(id) !== e.target) continue
          if (!universeRef.current.has(id) || s.shown.has(id)) continue
          const root = e.rootBounds
          const rootHeight = root !== null ? root.height : typeof window !== 'undefined' ? window.innerHeight : 0
          if (
            isExposureShown({
              isIntersecting: e.isIntersecting,
              targetHeight: e.boundingClientRect.height,
              visibleHeight: e.intersectionRect.height,
              visibleWidth: e.intersectionRect.width,
              rootHeight,
            })
          ) {
            s.shown.add(id)
            changed = true
          }
        }
        if (changed) {
          persist()
          bump()
        }
      },
      { threshold: [...EXPOSURE_THRESHOLDS] },
    )
    observer.current = io
    for (const el of byId.current.values()) io.observe(el)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') reobserveAll()
    }
    // The size policy depends on the viewport height, so a resize asks the observer for fresh real entries.
    const onResize = (): void => reobserveAll()
    document.addEventListener('visibilitychange', onVisible)
    if (typeof window !== 'undefined') window.addEventListener('resize', onResize)
    return () => {
      scope.alive = false
      document.removeEventListener('visibilitychange', onVisible)
      if (typeof window !== 'undefined') window.removeEventListener('resize', onResize)
      try {
        io.takeRecords()
      } catch {
        /* discarding queued records is best effort; the alive flag already ignores them */
      }
      io.disconnect()
      if (observer.current === io) observer.current = null
    }
  }, [supported, descriptor, persist, bump, reobserveAll])

  const registry = useMemo<ExposureRegistry>(
    () => ({
      register: (id, el) => {
        const prev = byId.current.get(id)
        if (prev === el) return
        if (prev !== undefined) {
          observer.current?.unobserve(prev)
          idOf.current.delete(prev)
        }
        byId.current.set(id, el)
        idOf.current.set(el, id)
        observer.current?.observe(el)
      },
      unregister: (id, el) => {
        if (byId.current.get(id) !== el) return
        observer.current?.unobserve(el)
        idOf.current.delete(el)
        byId.current.delete(id)
      },
    }),
    [],
  )

  const reset = useCallback((): void => {
    const s = internal.current
    if (s === null) return
    s.shown = new Set<string>()
    if (s.load === 'unavailable') {
      s.writeFailed = false
    } else {
      const r = resetProgress(resolveStore(), s.descriptor)
      if (r.ok) {
        s.load = 'empty'
        s.writeFailed = false
      } else if (r.reason === 'unavailable') {
        s.load = 'unavailable'
        s.writeFailed = false
      } else {
        s.writeFailed = true
      }
    }
    reobserveAll()
    bump()
  }, [resolveStore, reobserveAll, bump])

  const cur = internal.current
  const status: ExposureStatus | null =
    cur === null
      ? null
      : {
          supported,
          load: cur.load,
          writeFailed: cur.writeFailed,
          summary: summarizeProgress(universe, cur.shown),
          reset,
        }
  return { registry, status }
}
