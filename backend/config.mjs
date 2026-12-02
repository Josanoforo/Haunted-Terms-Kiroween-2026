/**
 * config.mjs — single source of truth for backend settings (Outcome 2.0c, C1).
 *
 * Every backend setting, its default and its environment-variable NAME live
 * here. Limits the client and server must AGREE on (intended-use cap, contract
 * cap, default model id) are defined once and imported by both sides' code so
 * they can never drift. `resolveConfig(env)` reads a plain env map (process.env
 * or a parsed .env merged by env.mjs) and returns the resolved, typed settings.
 * No secret is read, printed or returned here (the key stays in env.mjs's scoped
 * accessor); this module is pure and safe to import anywhere, including tests.
 */

// ── Shared limits (client + server MUST agree) ───────────────────────────────
/** Intended-use free-text cap (chars). Client INTENDED_USE_MAX_LENGTH matches. */
export const INTENDED_USE_MAX_CHARS = 500
/** Server-side contract size guard (chars). Client caps paste at 500 KiB. */
export const MAX_CONTRACT_CHARS = 600_000
/** Default analysis model id (Anthropic namespace, hyphenated). */
export const DEFAULT_ANALYSIS_MODEL = 'claude-opus-5-5'

// ── Default numeric/timeout settings (env-overridable) ───────────────────────
export const DEFAULTS = Object.freeze({
  port: 8787,
  host: '127.0.0.1',
  maxOutputTokens: 128_000,
  maxContinuationRounds: 6,
  streamIdleTimeoutMs: 120_000,
  streamAbsoluteMaxMs: 3_600_000,
  requestTimeoutMs: 120_000,
  // K3: there is deliberately NO default spend ceiling. The ceiling comes only
  // from HT_SPEND_CEILING_USD; without a valid one the server makes no paid call.
})

/**
 * K15 S9: trusted, server-side limits and defaults of the durable review HTTP routes
 * (backend/review-http.mjs). None of these is client-selectable and none needs an environment
 * variable (the ENV_NAMES list below is unchanged).
 */
export const REVIEW_HTTP = Object.freeze({
  /** Request body cap in UTF-8 BYTES for every review route. */
  maxBodyBytes: 1_500_000,
  /** Most source documents in one create request. */
  maxDocuments: 32,
  maxIdChars: 128,
  maxTitleChars: 300,
  maxVersionChars: 128,
  /** Nesting and node bounds for client-supplied JSON data (context, provenance). */
  maxJsonDepth: 64,
  maxJsonNodes: 200_000,
  /** Strategy used when a create request names none: the strong original-source review. */
  defaultStrategy: 'coordinated',
  /** Private runtime folder (jobs/, cache/, lineage/) next to the backend files. Gitignored. */
  dataDirName: 'review-data',
})

/**
 * K15 S9: the semantic provider needs numeric limits that the .env loader does not carry.
 * Returns a copy of `cfg` with `maxOutputTokens` and `streamAbsoluteMaxMs` filled in (a valid
 * positive integer already on `cfg` wins; otherwise the non-secret HT_* value from `env`, otherwise
 * the default). Pure; reads no secret and never touches the key accessor.
 */
export function withProviderLimits(cfg, env = {}) {
  const posInt = (v) => (Number.isInteger(v) && v > 0 ? v : null)
  return {
    ...cfg,
    maxOutputTokens: posInt(cfg.maxOutputTokens) ?? posInt(Number(env.HT_MAX_OUTPUT_TOKENS)) ?? DEFAULTS.maxOutputTokens,
    streamAbsoluteMaxMs: posInt(cfg.streamAbsoluteMaxMs) ?? posInt(Number(env.HT_STREAM_ABSOLUTE_MAX_MS)) ?? DEFAULTS.streamAbsoluteMaxMs,
  }
}

/** Environment-variable NAMES this module reads (for the README check, 2.0c). */
export const ENV_NAMES = Object.freeze([
  'ANTHROPIC_API_KEY',
  'HT_ANALYSIS_MODEL',
  'HT_SPEND_AUTHORIZED',
  'HT_SPEND_CEILING_USD',
  'HT_ALLOWED_ORIGINS',
  'HT_ENV_FILE',
  'HT_REVIEW_MODE_ENABLED',
  'HT_BACKEND_PORT',
  'HT_BACKEND_HOST',
  'HT_MAX_OUTPUT_TOKENS',
  'HT_MAX_CONTINUATION_ROUNDS',
  'HT_STREAM_IDLE_TIMEOUT_MS',
  'HT_STREAM_ABSOLUTE_MAX_MS',
  'HT_REQUEST_TIMEOUT_MS',
  'HT_LEDGER_PATH',
  'HT_RAW_DIR',
])

/**
 * K5: browser origins allowed to call the backend (CORS). Vite's own defaults are
 * used because vite.config.ts sets no port: `vite` (dev) listens on 5173 and
 * `vite preview` on 4173 (README: "http://localhost:5173 (Vite default)").
 */
export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'http://127.0.0.1:5173',
  'http://localhost:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
])
/**
 * K5/K11: parse HT_ALLOWED_ORIGINS (comma-separated scheme://host[:port]). Unset or blank
 * => the defaults above. Otherwise exactly the listed origins. K11/PB-24: each entry is
 * parsed with new URL(); only http(s) entries are kept, reduced to their lower-cased
 * ORIGIN (so "http://LocalHost:5173" becomes "http://localhost:5173" and a default port is
 * dropped, as browsers send it). Entries with userinfo, a path (other than a bare "/"), a
 * query, a fragment, or an invalid port are dropped; their values are never logged, only
 * the dropped COUNT. A value with no valid entry allows NO origin (no fallback).
 * Returns { origins, dropped }.
 */
export function parseAllowedOriginsDetailed(v) {
  if (typeof v !== 'string' || !v.trim()) return { origins: [...DEFAULT_ALLOWED_ORIGINS], dropped: 0 }
  const origins = []
  let dropped = 0
  for (const part of v.split(',')) {
    const s = part.trim()
    if (!s) continue
    let u
    try { u = new URL(s) } catch { dropped++; continue }
    const ok = (u.protocol === 'http:' || u.protocol === 'https:') &&
      u.username === '' && u.password === '' && u.search === '' && u.hash === '' &&
      (u.pathname === '/' || u.pathname === '') && u.hostname !== ''
    // new URL() accepts "http://host:1/" but also "http://host?x" (search) and "http://u@host"; the checks above drop them.
    if (!ok) { dropped++; continue }
    if (!origins.includes(u.origin)) origins.push(u.origin)
  }
  return { origins, dropped }
}
export function parseAllowedOrigins(v) {
  return parseAllowedOriginsDetailed(v).origins
}

const bool = (v) => String(v || '').toLowerCase() === 'true'
/**
 * K3: parse the spend ceiling. Returns a finite number > 0, or null when the value
 * is unset, empty, not a plain decimal number, or not greater than zero. There is
 * no fallback to a stored ledger value or to a built-in number.
 */
export function parseSpendCeilingUsd(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) && n > 0 ? n : null
}

const num = (v, d) => (v != null && Number.isFinite(Number(v)) ? Number(v) : d)

/**
 * Resolve the non-secret backend settings from an env map. `hasAnthropicKey`
 * is derived from the presence of ANTHROPIC_API_KEY but the value is NEVER
 * returned here (env.mjs owns the scoped accessor).
 */
export function resolveConfig(env = {}) {
  return {
    model: env.HT_ANALYSIS_MODEL || DEFAULT_ANALYSIS_MODEL,
    spendAuthorized: bool(env.HT_SPEND_AUTHORIZED),
    spendCeilingUsd: env.HT_SPEND_CEILING_USD || null,
    allowedOrigins: env.HT_ALLOWED_ORIGINS || null,
    reviewModeEnabled: bool(env.HT_REVIEW_MODE_ENABLED),
    port: num(env.HT_BACKEND_PORT, DEFAULTS.port),
    host: env.HT_BACKEND_HOST || DEFAULTS.host,
    maxOutputTokens: num(env.HT_MAX_OUTPUT_TOKENS, DEFAULTS.maxOutputTokens),
    maxContinuationRounds: num(env.HT_MAX_CONTINUATION_ROUNDS, DEFAULTS.maxContinuationRounds),
    streamIdleTimeoutMs: num(env.HT_STREAM_IDLE_TIMEOUT_MS, DEFAULTS.streamIdleTimeoutMs),
    streamAbsoluteMaxMs: num(env.HT_STREAM_ABSOLUTE_MAX_MS, DEFAULTS.streamAbsoluteMaxMs),
    requestTimeoutMs: num(env.HT_REQUEST_TIMEOUT_MS, DEFAULTS.requestTimeoutMs),
    maxContractChars: MAX_CONTRACT_CHARS,
    maxIntendedUseChars: INTENDED_USE_MAX_CHARS,
    hasAnthropicKey: typeof env.ANTHROPIC_API_KEY === 'string' && env.ANTHROPIC_API_KEY.length > 0,
  }
}
