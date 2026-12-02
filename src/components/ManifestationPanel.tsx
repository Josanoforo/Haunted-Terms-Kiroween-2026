/**
 * ManifestationPanel — isolated, bilingual clause-resident panel
 *
 * Spec: 03-manifestation (MAN-1..MAN-5, MAN-START-01) + MAN-MULTI-01
 *   (DECISIONES.md 2026-11-04) + LEGAL-STAGED-01 (W-only portraits).
 *
 * BOUNDED SCOPE — this component is deliberately NOT wired into the live
 * reader. It NEVER classifies text. Its inputs are an ALREADY-REVIEWED LC03
 * evidence outcome: a per-clause evidence state plus the supported candidate
 * categories and a stable clause identity. The live pipeline stays `pending`
 * (02-classification, CLS-6) until concrete rules are reviewed.
 *
 * Portrait eligibility — W ONLY (LEGAL-STAGED-01):
 *   A portrait is shown ONLY when the evidence state is 'W' (a supported
 *   potentially-abusive warning) AND the focused category has approved final
 *   art. Every other evidence state — H (grounded conditional harm), U
 *   (insufficient basis), N (no supported concern), the legacy/unevaluated
 *   'pending' sentinel, and ANY unknown/invalid runtime value — is TEXT-ONLY:
 *   no portrait ever appears. There is NO implicit upgrade of any state to 'W'.
 *
 * LC02 — La Llorona, art pending (BRAND-V13-02):
 *   LC02's original art is still in production; its reserve Housekeeper A files
 *   are preserved but never rendered. Focusing LC02 — even on 'W' — shows an
 *   honest text-only line (the resident name + a localized "art pending"
 *   description), NEVER a portrait.
 *
 * Behaviour:
 *   - Non-W state (H / U / N / pending / unknown) → honest text only; `N`
 *     (no supported concern) is never presented as "safe" (MAN-3). Each state
 *     resolves to its own distinct message.
 *   - 'W' with ONE supported, portrait-eligible category → that resident's
 *     fixed identity crop (MAN-2: no severity, no L2/L3, no personalization,
 *     no animation).
 *   - 'W' with ONE supported but portrait-INELIGIBLE category (LC02) → the
 *     resident name + localized description as TEXT, no image.
 *   - 'W' with MULTIPLE supported categories (MAN-MULTI-01) → show all
 *     deduplicated category labels; render NO resident until the user
 *     EXPLICITLY focuses a label; then show only that one resident (as a
 *     portrait if eligible, otherwise as text). No hidden priority.
 *   - Selection is bound to the clause identity it was made on and the
 *     displayed focus is derived SYNCHRONOUSLY during render: a resident is
 *     shown only while the state is 'W', the current clause matches the clause
 *     the selection was made on, and the focused category is still a current
 *     candidate. This prevents a previous clause's resident (or a just-removed
 *     category) from rendering for even one frame, and prevents a prior
 *     selection from reappearing after the state leaves 'W' or after its
 *     category is removed and later re-added.
 *
 * Accessibility (MAN-4): keyboard-native controls (real <button>s), no image
 * over clause text (the panel is a separate Night well), static under
 * prefers-reduced-motion (enforced in CSS). The manifest `alt` is English, so
 * the <img> is decorative (alt="") and an equivalent localized descriptive
 * line is rendered adjacent to it; resident proper names are kept as proper
 * names in both languages.
 *
 * Path safety: every rendered image src is validated against the frozen,
 * manifest-derived allow-list (isValidAssetPath), which contains ONLY
 * portrait-eligible categories. A path that is not a known, eligible copied
 * asset is never rendered — no guessed or reserve paths reach an <img>.
 */

import { useMemo, useState } from 'preact/hooks'
import type { Lc03State, ResidentIdentity } from '../types'
import {
  selectResident,
  getResidentMapping,
  isValidAssetPath,
  type SupportedCategory,
} from '../lib/residents'
import type { Lang, LocaleCatalog, LocaleKey } from '../lib/locale'
import { t, tStr } from '../lib/locale'

/**
 * The already-reviewed evidence state for a clause, as consumed by the panel.
 * Extends the LC03 evidence contract (Lc03State: W/H/U/N) with a 'pending'
 * sentinel for legacy / unevaluated records. Only 'W' is portrait-eligible.
 */
export type PanelEvidenceState = Lc03State | 'pending'

interface Props {
  /**
   * Stable identity of the active clause (e.g. its span index or hash). When
   * this changes, any category focus is reset so a resident from the previous
   * clause can never linger.
   */
  clauseId: string | number
  /**
   * Already-reviewed LC03 evidence state for this clause (never computed here).
   * Accepts W/H/U/N and the legacy 'pending' sentinel; any other/unknown value
   * is treated as a non-W text-only state (no portrait).
   */
  state: PanelEvidenceState
  /**
   * Already-reviewed supported candidate categories for this clause. May be
   * empty, one, or several. Duplicates and LC00 are ignored. Only meaningful
   * when `state === 'W'`.
   */
  candidateCategories?: readonly SupportedCategory[]
  lang: Lang
  catalog: LocaleCatalog
}

/** The single evidence state that can ever yield a portrait (LEGAL-STAGED-01). */
const PORTRAIT_STATE: PanelEvidenceState = 'W'

/** Ordered, deduplicated supported categories (stable display order LC01..LC06). */
const DISPLAY_ORDER: readonly SupportedCategory[] = [
  'LC01',
  'LC02',
  'LC03',
  'LC04',
  'LC05',
  'LC06',
]

function dedupeSupported(
  input: readonly SupportedCategory[] | undefined,
): readonly SupportedCategory[] {
  if (!input || input.length === 0) return []
  const seen = new Set<SupportedCategory>(input)
  // Preserve a stable canonical order; never hide any supported match.
  return DISPLAY_ORDER.filter((c) => seen.has(c))
}

/**
 * Localized message key for each NON-portrait evidence state. Every state
 * resolves to its own distinct string: `pending`, `H`, `U` and `N` are never
 * conflated, and `N` never asserts the clause is safe (MAN-3). Any unknown
 * runtime value falls back to the pending copy (still no portrait).
 */
const NON_PORTRAIT_KEY: Record<Exclude<PanelEvidenceState, 'W'>, LocaleKey> = {
  pending: 'man.none.pending',
  H: 'man.none.harm',
  U: 'man.none.uncertain',
  N: 'man.none.noMatch',
}

function nonPortraitKey(state: PanelEvidenceState): LocaleKey {
  // Defensive: an unexpected runtime value is treated as pending (no portrait).
  return NON_PORTRAIT_KEY[state as Exclude<PanelEvidenceState, 'W'>] ?? 'man.none.pending'
}

export function ManifestationPanel({
  clauseId,
  state,
  candidateCategories,
  lang,
  catalog,
}: Props) {
  const categories = useMemo(
    () => dedupeSupported(candidateCategories),
    [candidateCategories],
  )

  // Explicit focus for the multi-candidate case. The selection is BOUND to the
  // clause identity it was made on: we store both the clauseId and the chosen
  // category. This lets us derive the displayed focus SYNCHRONOUSLY during
  // render (below) instead of in a post-render effect, so a resident from a
  // previous clause — or a category that just disappeared — can never render
  // for even one frame.
  const [selection, setSelection] = useState<{
    clauseId: string | number
    category: SupportedCategory
  } | null>(null)

  // Does the stored selection still apply to the CURRENT render? It applies
  // only when: the state is 'W', the selection was made on THIS clause
  // identity, and its category is still among the current supported
  // candidates. Any mismatch → no focus. Pure, synchronous, no effect.
  const selectionApplies =
    selection !== null &&
    state === PORTRAIT_STATE &&
    selection.clauseId === clauseId &&
    categories.includes(selection.category)

  // If a stored selection no longer applies, drop it DURING render (not in a
  // post-render effect). Preact processes this setState synchronously and
  // re-renders before committing, so the stale resident never reaches the DOM.
  // Clearing (rather than merely masking) the selection also guarantees a
  // prior choice can never reappear after the state leaves 'W' or after its
  // category is removed and later re-added to the same clause: the user must
  // focus again explicitly. No auto-priority is ever applied.
  if (selection !== null && !selectionApplies) {
    setSelection(null)
  }

  const focused: SupportedCategory | null = selectionApplies ? selection!.category : null

  const heading = t(catalog, 'man.heading')

  // ── Non-W states: honest text, never a resident (LEGAL-STAGED-01, MAN-3) ──
  // H, U, N and the legacy 'pending' sentinel each map to their OWN localized
  // message so they are visibly distinct. `N` uses its real no-supported-
  // concern copy, which explicitly does NOT assert the clause is safe.
  if (state !== PORTRAIT_STATE) {
    return (
      <section class="man-panel" aria-label={t(catalog, 'man.aria.panel')}>
        <h3 class="man-panel__heading">{heading}</h3>
        <p class="man-panel__none">{t(catalog, nonPortraitKey(state))}</p>
      </section>
    )
  }

  // 'W' but no supported category survived (e.g. only LC00 upstream) → text
  // only; never invent a resident or imply safety.
  if (categories.length === 0) {
    return (
      <section class="man-panel" aria-label={t(catalog, 'man.aria.panel')}>
        <h3 class="man-panel__heading">{heading}</h3>
        <p class="man-panel__none">{t(catalog, 'man.none.noMatch')}</p>
      </section>
    )
  }

  // Single supported candidate → that one resident, no chooser (MAN-2).
  // Multiple → labels + explicit focus required before any resident appears
  // (MAN-MULTI-01).
  const single = categories.length === 1
  const activeCategory: SupportedCategory | null = single ? categories[0] : focused

  // W-only portrait selection. Returns null for a portrait-ineligible category
  // (LC02, art pending) even on 'W'; the text-only figure handles that case.
  const resident = activeCategory ? selectResident(activeCategory, 'W') : null

  return (
    <section class="man-panel" aria-label={t(catalog, 'man.aria.panel')}>
      <h3 class="man-panel__heading">{heading}</h3>

      {!single && (
        <div class="man-panel__select" role="group" aria-label={t(catalog, 'man.select.label')}>
          <p class="man-panel__hint">{t(catalog, 'man.select.hint')}</p>
          <ul class="man-panel__chips">
            {categories.map((cat) => {
              const label = t(catalog, `man.cat.${cat}` as LocaleKey)
              const isActive = focused === cat
              return (
                <li key={cat}>
                  <button
                    type="button"
                    class={`man-chip${isActive ? ' man-chip--active' : ''}`}
                    aria-pressed={isActive}
                    aria-label={tStr(catalog, 'man.select.aria', label)}
                    onClick={() =>
                      setSelection(isActive ? null : { clauseId, category: cat })
                    }
                  >
                    {label}
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {activeCategory ? (
        <ResidentSlot
          resident={resident}
          category={activeCategory}
          lang={lang}
          catalog={catalog}
        />
      ) : null}
    </section>
  )
}

/**
 * The resident slot for a focused category under a 'W' evidence state.
 *
 * - `resident` present (portrait-eligible) → fixed identity crop + localized
 *   adjacent descriptive text (MAN-2).
 * - `resident` null (portrait-INELIGIBLE, e.g. LC02 La Llorona art pending) →
 *   the resident NAME + localized description as TEXT only, never an image.
 */
function ResidentSlot({
  resident,
  category,
  lang,
  catalog,
}: {
  resident: ResidentIdentity | null
  category: SupportedCategory
  lang: Lang
  catalog: LocaleCatalog
}) {
  if (resident) {
    return <ResidentFigure resident={resident} category={category} lang={lang} catalog={catalog} />
  }

  // Portrait-ineligible category: honest text-only line. The resident name
  // comes from the mapping (proper name, not translated); the description is
  // the localized "art pending" copy. No image, no guessed/reserve path.
  const name = getResidentMapping()[category].name
  const label = t(catalog, `man.cat.${category}` as LocaleKey)
  const desc = t(catalog, `man.desc.${category}` as LocaleKey)
  return (
    <figure class="man-figure" aria-label={tStr(catalog, 'man.resident.aria', name)}>
      <figcaption class="man-figure__caption">
        <span class="man-figure__name">{name}</span>
        <span class="man-figure__topic">{tStr(catalog, 'man.resident.caption', label)}</span>
        <span class="man-figure__desc">{desc}</span>
        <span class="man-figure__none">{t(catalog, 'man.none.artPending')}</span>
      </figcaption>
    </figure>
  )
}

/**
 * Fixed identity crop (MAN-2). Decorative <img> (alt="") + localized adjacent
 * descriptive text, since the manifest alt is English. The 128px webp is used
 * as the primary src; a 2x srcset tops out at 256px (≈2× of a 128px display
 * box) — never beyond the copied assets. Every path is validated.
 */
function ResidentFigure({
  resident,
  category,
  lang,
  catalog,
}: {
  resident: ResidentIdentity
  category: SupportedCategory
  lang: Lang
  catalog: LocaleCatalog
}) {
  const label = t(catalog, `man.cat.${category}` as LocaleKey)
  const desc = t(catalog, `man.desc.${category}` as LocaleKey)

  const base = resident.sources.find((s) => s.size === 128) ?? resident.sources[0]
  const hi = resident.sources.find((s) => s.size === 256)

  // Path safety: reject any src not in the frozen manifest-derived allow-list.
  const webpOk = base && isValidAssetPath(base.webp)
  const pngOk = base && isValidAssetPath(base.png)
  const hiWebpOk = hi && isValidAssetPath(hi.webp)

  if (!base || (!webpOk && !pngOk)) {
    // No approved path — show the resident name + description as text, never a
    // guessed image. (Should not happen for an eligible category.)
    return (
      <figure class="man-figure" aria-label={tStr(catalog, 'man.resident.aria', resident.name)}>
        <figcaption class="man-figure__caption">
          <span class="man-figure__name">{resident.name}</span>
          <span class="man-figure__topic">{tStr(catalog, 'man.resident.caption', label)}</span>
          <span class="man-figure__desc">{desc}</span>
        </figcaption>
      </figure>
    )
  }

  // Build a validated 2x srcset: 128w (1x) + 256w (2x). Max density 2x.
  const srcSet =
    webpOk && hiWebpOk
      ? `${base.webp} 1x, ${hi!.webp} 2x`
      : undefined

  return (
    <figure class="man-figure" aria-label={tStr(catalog, 'man.resident.aria', resident.name)}>
      <div class="man-figure__frame">
        <img
          class="man-figure__img"
          src={webpOk ? base.webp : base.png}
          srcSet={srcSet}
          width={128}
          height={128}
          decoding="async"
          loading="lazy"
          /* Decorative: equivalent meaning is provided by the localized
             descriptive text below (manifest alt is English). */
          alt=""
          lang={lang}
        />
      </div>
      <figcaption class="man-figure__caption">
        <span class="man-figure__name">{resident.name}</span>
        <span class="man-figure__topic">{tStr(catalog, 'man.resident.caption', label)}</span>
        <span class="man-figure__desc">{desc}</span>
        <span class="man-figure__note">{t(catalog, 'man.resident.note')}</span>
      </figcaption>
    </figure>
  )
}
