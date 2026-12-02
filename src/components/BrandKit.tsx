/**
 * BrandKit — K15 S10d: the shared, purely decorative visual kit.
 *
 * Markup only. It uses the delivered FINAL logo and the eight K15 art roles (small WebP files already
 * copied under /assets/k15; PNG masters are never loaded). Every image is decorative: `alt=""` and
 * `aria-hidden`, so the real state is always the text next to it. Nothing here carries data, sends
 * anything, changes state or implies legal safety, comprehension or acceptance. Each component only
 * decides HOW a state is dressed; the CALLER decides WHETHER the state is true (for example the wait
 * corridor is rendered only while a live scheduler is active, never for a retained snapshot).
 *
 * Art roles and their files (exact public paths):
 *   ht-entry-door-band    ArtBand role="entry-door"   720x180 / 1440x360
 *   ht-findings-band      ArtBand role="findings"     720x180 / 1440x360
 *   ht-three-lamps-band   ArtBand role="three-lamps"  720x180 / 1440x360
 *   ht-horizon-footer     ArtBand role="horizon"      720x180 / 1440x360 (inside BrandFooter)
 *   ht-wait-corridor      StateFrame kind="wait"      600x400 / 1200x800
 *   ht-saved-empty        StateFrame kind="saved-empty" 256 / 512
 *   ht-room-backdrop      CSS background of .fr-room (ReviewFullReader), 1536x864
 *   ht-paper-grain        CSS tile of .art-grain (nonliteral chrome only), 768x512, opacity <= .15
 */

import { Fragment } from 'preact'
import type { ComponentChildren, ImgHTMLAttributes } from 'preact'
import { useState } from 'preact/hooks'
import { assetUrl } from '../lib/asset-url'

const BASE = assetUrl('assets/k15/')

/**
 * A decorative image that degrades quietly. If the file cannot be loaded (for example when the app is
 * opened offline and the lazy art was never cached) the image is marked `data-art-state="unavailable"`
 * and CSS hides it (visibility only), so there is no broken-image icon while its frame keeps its size and
 * flat background. No retry, no network request, no stored state: it only reacts to the browser's own
 * error event. The image never carries text, so nothing meaningful is lost.
 */
function DecorImg(props: ImgHTMLAttributes<HTMLImageElement>) {
  const [failed, setFailed] = useState(false)
  return <img {...props} onError={() => setFailed(true)} data-art-state={failed ? 'unavailable' : undefined} />
}

export type BandRole = 'entry-door' | 'findings' | 'three-lamps' | 'horizon'

const BAND_STEM: Record<BandRole, string> = {
  'entry-door': 'ht-entry-door-band',
  findings: 'ht-findings-band',
  'three-lamps': 'ht-three-lamps-band',
  horizon: 'ht-horizon-footer',
}

/** A wide decorative band. Fixed intrinsic aspect (4:1) so it never shifts the layout. */
export function ArtBand({ role }: { role: BandRole }) {
  const stem = BAND_STEM[role]
  const small = `${BASE}${stem}-720x180.webp`
  const large = `${BASE}${stem}-1440x360.webp`
  return (
    <div class={`art-band art-band--${role}`} aria-hidden="true" data-art-role={stem}>
      <DecorImg
        src={small}
        srcset={`${small} 720w, ${large} 1440w`}
        sizes="(min-width: 960px) 896px, 100vw"
        width={1440}
        height={360}
        alt=""
        aria-hidden="true"
        decoding="async"
        loading="lazy"
        draggable={false}
      />
    </div>
  )
}

export type FrameKind = 'wait' | 'saved-empty'

/**
 * A small decorative picture with an optional text body. `wait` is the corridor and must be rendered
 * only for a live active task. `saved-empty` must be rendered only for a genuinely empty archive.
 */
export function StateFrame({ kind, children }: { kind: FrameKind; children?: ComponentChildren }) {
  return (
    <div class={`state-frame state-frame--${kind}`}>
      {kind === 'wait' ? (
        <DecorImg
          class="state-frame__art"
          src={`${BASE}ht-wait-corridor-600x400.webp`}
          srcset={`${BASE}ht-wait-corridor-600x400.webp 600w, ${BASE}ht-wait-corridor-1200x800.webp 1200w`}
          sizes="(min-width: 640px) 280px, 200px"
          width={600}
          height={400}
          alt=""
          aria-hidden="true"
          data-art-role="ht-wait-corridor"
          decoding="async"
          loading="lazy"
          draggable={false}
        />
      ) : (
        <DecorImg
          class="state-frame__art"
          src={`${BASE}ht-saved-empty-256.webp`}
          srcset={`${BASE}ht-saved-empty-256.webp 256w, ${BASE}ht-saved-empty-512.webp 512w`}
          sizes="160px"
          width={512}
          height={512}
          alt=""
          aria-hidden="true"
          data-art-role="ht-saved-empty"
          decoding="async"
          loading="lazy"
          draggable={false}
        />
      )}
      {children !== undefined && <div class="state-frame__body">{children}</div>}
    </div>
  )
}

interface HeaderProps {
  /** When given, the logo + name is a working button that goes to this screen's parent. */
  onHome?: () => void
}

/**
 * Compact header shared by the inner screens: the logo and the product name (live text). English is the
 * only interface language, so there is no language control.
 */
export function AppHeader({ onHome }: HeaderProps) {
  const brand = (
    <Fragment>
      <DecorImg
        class="app-header__mark"
        src={assetUrl('assets/logo/mark-v2-on-night.svg')}
        width={28}
        height={28}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <span class="app-header__word">Haunted Terms</span>
    </Fragment>
  )
  return (
    <header class="app-header art-grain">
      <div class="app-header__inner">
        {onHome ? (
          <button type="button" class="app-header__brand app-header__brand--link" onClick={onHome}>
            {brand}
          </button>
        ) : (
          <span class="app-header__brand">{brand}</span>
        )}
      </div>
    </header>
  )
}

/** Shared closing chrome: the horizon band on a grain strip. Decorative only. */
export function BrandFooter() {
  return (
    <div class="brand-footer art-grain" aria-hidden="true" data-brand-footer="">
      <ArtBand role="horizon" />
    </div>
  )
}
