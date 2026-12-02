/**
 * analysis-status.ts — the single persistent status-region message for the
 * reading screen (manifestation-and-ops 1d).
 *
 * Pure and deterministic: given the analysis lifecycle + result summary, it
 * returns the one message the polite `role="status"` region should carry.
 * Empty string before the user acts. It emits ONLY these message kinds:
 * started, ready (singular/plural), ready+truncated, zero, failed. Plural forms
 * come from findings.points.* so "1 punto señalado" is never "1 puntos".
 */
import type { LocaleCatalog } from './locale'
import { t, tStr } from './locale'

export type AnalysisLifecycle = 'idle' | 'running' | 'done'

export function pointsPhrase(catalog: LocaleCatalog, n: number): string {
  return n === 1 ? t(catalog, 'findings.points.one') : tStr(catalog, 'findings.points.many', String(n))
}

/**
 * @param state          analysis lifecycle
 * @param resultStatus   llm-reader status when done ('ok' = ready; any other
 *                       non-null = failed/unavailable); null before done
 * @param total          finding count (when ready)
 * @param truncated      true when coverage was incomplete
 */
export function analysisStatusMessage(
  catalog: LocaleCatalog,
  state: AnalysisLifecycle | undefined,
  resultStatus: string | null | undefined,
  total: number | undefined,
  truncated: boolean | undefined,
  stoppedForBudget?: boolean,
): string {
  if (state === 'running') return t(catalog, 'analysis.status.started')
  if (state === 'done') {
    if (resultStatus && resultStatus !== 'ok') return t(catalog, 'analysis.status.failed')
    // 1.6c: a run stopped for budget is PARTIAL, never a clean reading — it is
    // surfaced like a truncation (the result is incomplete).
    if (stoppedForBudget) {
      const phrase = pointsPhrase(catalog, total ?? 0)
      return tStr(catalog, 'analysis.status.readyTruncated', phrase)
    }
    // An incomplete (truncated) read with zero findings is NOT a genuine zero.
    if ((total ?? 0) === 0) {
      return truncated
        ? tStr(catalog, 'analysis.status.readyTruncated', pointsPhrase(catalog, 0))
        : t(catalog, 'analysis.status.zero')
    }
    const phrase = pointsPhrase(catalog, total ?? 0)
    return truncated
      ? tStr(catalog, 'analysis.status.readyTruncated', phrase)
      : tStr(catalog, 'analysis.status.ready', phrase)
  }
  return ''
}
