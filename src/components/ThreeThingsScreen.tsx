/**
 * ThreeThingsScreen.tsx — D7 / O3.1 "My three things".
 *
 * After Findings the person chooses up to three findings. Each chosen item shows
 * the person's own optional one-line restatement, the finding label, and a link
 * back to the literal clause on the Reading screen. The screen says, in both
 * locales, that the choice is the person's and is NOT a severity ranking. Nothing
 * is ordered, scored or proposed by the model. The card inherits and shows the
 * reading's provenance label (passed from App).
 */
import type { AggregatedFinding, FindingsSummary } from '../lib/findings'
import type { LocaleCatalog, Lang } from '../lib/locale'
import { t, tNum } from '../lib/locale'
import { AppHeader, ArtBand } from './BrandKit'
import type { ThreeThing } from '../lib/three-things'
import { isChosen, canAddMore, MAX_THREE_THINGS } from '../lib/three-things'
import type { Ref } from 'preact'

interface Props {
  summary: FindingsSummary
  chosen: readonly ThreeThing[]
  /** The reading's provenance label text (LIVE/REPLAY/RECONSTRUCTED/SYNTHETIC),
   *  already localized; shown so the card inherits the reading's provenance. */
  provenanceLabel?: string | null
  catalog: LocaleCatalog
  onToggle: (findingId: string) => void
  onSetRestatement: (findingId: string, value: string) => void
  /** Link to the literal clause on the Reading screen (reverse two-way link). */
  onSeeClause: (findingId: string) => void
  onBack: () => void
  /** Optional: when given, the shared compact header (logo and name) is shown. */
  lang?: Lang
  mainRef?: Ref<HTMLElement>
}

function findingLabel(f: AggregatedFinding): string {
  return f.inline?.stateLabel ?? f.inline?.category ?? ''
}

export function ThreeThingsScreen({ summary, chosen, provenanceLabel, catalog, onToggle, onSetRestatement, onSeeClause, onBack, lang, mainRef }: Props) {
  const all = summary.all
  const full = !canAddMore(chosen)
  return (
    <main class="three-screen" aria-label={t(catalog, 'three.aria.screen')} ref={mainRef} tabIndex={-1}>
      {lang !== undefined && (
        <AppHeader />
      )}
      <div class="three-topbar">
        <button class="btn btn--ghost btn--sm" onClick={onBack}>{t(catalog, 'three.btn.back')}</button>
        <h2 class="three-title">{t(catalog, 'three.title')}</h2>
      </div>
      {/* Decorative band for the real "my three things" screen. The choice stays the person's. */}
      <ArtBand role="three-lamps" />
      <p class="three-intro on-paper paper-card">{t(catalog, 'three.intro')}</p>
      {/* Not a ranking — stated plainly, both locales. */}
      <p class="three-not-ranking" role="note">{t(catalog, 'three.notRanking')}</p>
      {provenanceLabel && (
        <p class="three-prov" role="note" data-prov-inherited="true">{provenanceLabel}</p>
      )}
      <p class="three-count" role="status">{tNum(catalog, 'three.count', chosen.length)}</p>
      {chosen.length === 0 && (
        <p class="three-empty" role="note">{t(catalog, 'three.empty')}</p>
      )}
      {full && (
        <p class="three-full" role="note">{t(catalog, 'three.full')}</p>
      )}
      <ul class="three-list">
        {all.map((f) => {
          const picked = isChosen(chosen, f.id)
          const mine = chosen.find((c) => c.findingId === f.id)
          const disableAdd = full && !picked
          return (
            <li class={`three-item on-paper paper-card${picked ? ' three-item--chosen' : ''}`} key={f.id}>
              <div class="three-item__head">
                <span class="three-item__label">{findingLabel(f)}</span>
                <button
                  class={`btn btn--sm ${picked ? 'btn--secondary' : 'btn--primary'}`}
                  aria-pressed={picked}
                  disabled={disableAdd}
                  onClick={() => onToggle(f.id)}
                >
                  {picked ? t(catalog, 'three.chosen') : t(catalog, 'three.choose')}
                </button>
              </div>
              {/* The finding's own consequence line, so the person recognises it. */}
              {f.inline?.consequence && (
                <p class="three-item__consequence">{f.inline.consequence}</p>
              )}
              {picked && (
                <div class="three-item__mine">
                  <label class="three-item__restatement-label" for={`three-restate-${f.id}`}>
                    {t(catalog, 'three.restatementLabel')}
                  </label>
                  <input
                    id={`three-restate-${f.id}`}
                    class="three-item__restatement"
                    type="text"
                    value={mine?.restatement ?? ''}
                    placeholder={t(catalog, 'three.restatementPlaceholder')}
                    onInput={(e) => onSetRestatement(f.id, (e.target as HTMLInputElement).value)}
                  />
                  {/* Link to the literal clause on the Reading screen (only when
                      the finding anchors to a clause). */}
                  {f.anchor && (
                    <button class="btn btn--ghost btn--sm three-item__see-clause" onClick={() => onSeeClause(f.id)}>
                      {t(catalog, 'three.seeClause')}
                    </button>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <p class="three-max" aria-hidden="true">{MAX_THREE_THINGS}</p>
    </main>
  )
}
