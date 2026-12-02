/**
 * estimate.ts — Outcome 5.2b (W2-2) calibrated pre-click estimate (USD 0).
 *
 * A PURE estimate helper the pre-click UI uses to phrase size + expected wait as
 * a RANGE, calibrated from real records (eval/calibrate-estimates.mjs writes
 * src/lib/estimates.json). It NEVER changes the backend reservation formula and
 * NEVER calls a token-count API — it reads the characters it already has.
 *
 * With fewer than MIN_RECORDS calibration records it is explicitly a low-data
 * estimate; the caller surfaces the «estimación con pocos datos» wording.
 */

export interface CalibrationData {
  readonly schemaVersion: number
  readonly records: number
  /** Characters per INPUT token, by source language (es/en); a fallback default. */
  readonly charsPerInputToken: { readonly es: number; readonly en: number; readonly default: number }
  /** Output tokens produced per 1,000 input characters (mean across records). */
  readonly outputTokensPer1kChars: number
  /** Seconds per continuation round (wall clock, mean across records). */
  readonly secondsPerRound: number
  readonly generatedAt: string
}

/** Minimum records for a non-low-data estimate. */
export const MIN_RECORDS = 3

export interface WaitEstimate {
  readonly charsAnalyzed: number
  readonly estInputTokens: number
  readonly estOutputTokens: number
  /** Expected wait RANGE in minutes (lo..hi), derived from secondsPerRound. */
  readonly minutesLow: number
  readonly minutesHigh: number
  readonly records: number
  readonly lowData: boolean
}

/**
 * Compute a calibrated wait estimate for `chars` of source in `lang`. The range
 * widens by ±25% around the central estimate; a low-data calibration widens it
 * further and sets lowData so the UI shows the few-records wording. The
 * reservation formula is NOT derived from this — it is display only.
 */
export function estimateWait(chars: number, lang: 'es' | 'en', cal: CalibrationData): WaitEstimate {
  const cpt = (lang === 'es' ? cal.charsPerInputToken.es : cal.charsPerInputToken.en) || cal.charsPerInputToken.default
  const estInputTokens = Math.ceil(chars / Math.max(1, cpt))
  const estOutputTokens = Math.ceil((chars / 1000) * cal.outputTokensPer1kChars)
  // Central seconds ≈ one round's wall clock scaled by how much output the
  // content implies vs a nominal round. Kept deliberately coarse (display only).
  const nominalOutputPerRound = 8000
  const rounds = Math.max(1, estOutputTokens / nominalOutputPerRound)
  const centralSeconds = rounds * cal.secondsPerRound
  const lowData = cal.records < MIN_RECORDS
  const spread = lowData ? 0.5 : 0.25
  const minutesLow = Math.max(1, Math.round((centralSeconds * (1 - spread)) / 60))
  const minutesHigh = Math.max(minutesLow + 1, Math.round((centralSeconds * (1 + spread)) / 60))
  return { charsAnalyzed: chars, estInputTokens, estOutputTokens, minutesLow, minutesHigh, records: cal.records, lowData }
}
