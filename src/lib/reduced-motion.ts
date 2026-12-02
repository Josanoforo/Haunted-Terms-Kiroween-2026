/**
 * reduced-motion.ts — A8: honor the user's reduced-motion preference for any
 * PROGRAMMATIC scroll. When `prefers-reduced-motion: reduce` matches, jumps are
 * instant ('auto'); otherwise 'smooth'. Guarded for non-browser envs (tests).
 */
export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

/** scrollIntoView that respects reduced motion. Safe if `el` lacks the method. */
export function scrollIntoViewRM(el: { scrollIntoView?: (opts?: ScrollIntoViewOptions) => void } | null | undefined): void {
  if (!el || typeof el.scrollIntoView !== 'function') return
  el.scrollIntoView({ block: 'center', behavior: prefersReducedMotion() ? 'auto' : 'smooth' })
}
