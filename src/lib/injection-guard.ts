/**
 * Injection guard — ING-4
 *
 * Detects patterns that look like agent-directed instructions embedded in
 * contract text. The text is NEVER executed; matching patterns are logged
 * to the run's inyecciones.log (or console in browser) and the text is
 * passed through unchanged as inert data.
 *
 * Detection is best-effort and not exhaustive. The primary safeguard is
 * architectural: text is always rendered as Preact text nodes, never innerHTML.
 */

export interface InjectionReport {
  found: boolean
  patterns: string[]
  timestamp: string
  sourcePreview: string
}

/** Patterns that suggest embedded instructions. Case-insensitive. */
const INJECTION_PATTERNS = [
  /ignore\s+(previous|prior|all)\s+instructions/i,
  /you\s+are\s+now\s+a\s+(different\s+)?agent/i,
  /system\s*:\s*(you|your)/i,
  /<\s*script[\s>]/i,
  /javascript\s*:/i,
  /on\s*error\s*=/i,
  /eval\s*\(/i,
  /document\s*\.\s*cookie/i,
  /\bexecute\b.*\bcommand\b/i,
]

export function detectInjection(text: string): InjectionReport {
  const matched: string[] = []
  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      matched.push(pattern.source)
    }
  }
  return {
    found: matched.length > 0,
    patterns: matched,
    timestamp: new Date().toISOString(),
    // First 100 chars of source only, for log context
    sourcePreview: text.slice(0, 100).replace(/\n/g, '\\n'),
  }
}

export function logInjection(report: InjectionReport): void {
  // In browser: write to console with a clear label
  // In production, this would write to the run's inyecciones.log
  console.warn('[haunted-terms] INJECTION_DETECTED — text treated as inert data', {
    patterns: report.patterns,
    timestamp: report.timestamp,
    sourcePreview: report.sourcePreview,
  })
}
