/**
 * SourceCue — the citation margin tab shared by the case-file example and the ordinary source reader.
 *
 * Three small, purely presentational pieces:
 *   - useFlagTop: measures where the cited line starts, relative to the page that holds the source text.
 *   - CueFlag: the tab in the left margin at that line, with the house lamp (existing logo mark). The lamp
 *     "arrives" with a short CSS animation; under prefers-reduced-motion the animation is removed by CSS and
 *     the lit tab stays as a static marker. No sound.
 *   - CitationTab: a visible caption (source, version, position, role) with a button that returns to the
 *     finding the person came from.
 *
 * The source text itself is never touched: the flag lives in a sibling of the text element, carries no text
 * and is aria-hidden. Nothing here implies legal weight; it only says where a quote is.
 */

import { useLayoutEffect, useState } from 'preact/hooks'
import type { Lang } from '../lib/locale'
import { cue } from '../lib/source-cue-locale'
import { assetUrl } from '../lib/asset-url'

const LAMP = assetUrl('assets/logo/mark-v2.svg')

export function useFlagTop(
  markRef: { current: HTMLElement | null },
  pageRef: { current: HTMLElement | null },
  active: boolean,
  dep: unknown,
): number | null {
  const [top, setTop] = useState<number | null>(null)
  useLayoutEffect(() => {
    const mark = markRef.current
    const page = pageRef.current
    if (!active || mark === null || page === null) {
      setTop(null)
      return undefined
    }
    const measure = (): void => {
      const rect = (typeof mark.getClientRects === 'function' ? mark.getClientRects()[0] : undefined) ?? mark.getBoundingClientRect()
      setTop(Math.max(0, rect.top - page.getBoundingClientRect().top))
    }
    measure()
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(measure) : null
    window.addEventListener('resize', measure)
    return () => {
      window.removeEventListener('resize', measure)
      if (raf !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, dep])
  return top
}

/** The lamp tab in the margin. `top` is in pixels from the top of the page element. */
export function CueFlag({ top }: { top: number }) {
  return (
    <span class="cue-flag" aria-hidden="true" data-cue-flag="" style={{ top: `${top}px` }}>
      <img class="cue-flag__lamp" src={LAMP} width={20} height={20} alt="" draggable={false} />
    </span>
  )
}

export interface CitationTabProps {
  lang: Lang
  sourceLabel: string
  versionLabel: string
  start: number
  end: number
  role?: 'support' | 'counter' | null
  onBack: () => void
}

export function CitationTab({ lang, sourceLabel, versionLabel, start, end, role, onBack }: CitationTabProps) {
  const nl = lang === 'es' ? 'es-MX' : 'en-US'
  return (
    <div class="cue-tab" role="group" aria-label={cue(lang, 'tab.label')} data-cue-tab="">
      <img class="cue-tab__lamp" src={LAMP} width={20} height={20} alt="" aria-hidden="true" draggable={false} />
      <p class="cue-tab__text">
        <strong>{cue(lang, 'tab.cited')}</strong>
        {role === 'support' || role === 'counter' ? <span> · {cue(lang, role === 'support' ? 'tab.role.support' : 'tab.role.counter')}</span> : null}
        <br />
        <span class="cue-tab__meta">
          {sourceLabel} · {versionLabel} · {cue(lang, 'tab.position', { start: start.toLocaleString(nl), end: end.toLocaleString(nl) })}
        </span>
      </p>
      <button type="button" class="btn btn--secondary btn--sm cue-tab__back" data-cue-back="" onClick={onBack}>
        {cue(lang, 'tab.back')}
      </button>
    </div>
  )
}
