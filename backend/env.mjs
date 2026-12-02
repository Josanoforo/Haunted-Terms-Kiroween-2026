/**
 * env.mjs — minimal, dependency-free loader for the SERVER-ONLY backend config
 * contract (LLM-READER-01 credential coordination, 2026-11-06).
 *
 * Jonás stores the Anthropic key privately in `producto/.env` as
 * `ANTHROPIC_API_KEY`. This loader reads that file on the BACKEND only. It is
 * NOT a Vite/client module: the key has NO `VITE_` prefix, so it never enters
 * the client bundle. `.env` is gitignored.
 *
 * SAFETY: this module never prints, logs, or returns the key value through any
 * path that would surface it. `loadEnv()` returns a config object with a
 * `hasAnthropicKey` boolean and a `getAnthropicKey()` accessor the request
 * handler uses locally; callers must never log the returned secret.
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
// backend/ lives inside producto/, so producto/.env is one directory up; the
// repo root is two up. The authorization names producto/.env; we also accept a
// repo-root .env (where the operator may have saved it) and finally process.env
// injected by a host secret manager. Candidate order is deterministic.
const PRODUCTO_ENV = resolve(HERE, '..', '.env')
const REPO_ROOT_ENV = resolve(HERE, '..', '..', '.env')
const DEFAULT_ENV_CANDIDATES = [PRODUCTO_ENV, REPO_ROOT_ENV]

/** Parse a .env file body into a key→value map (no interpolation, no export). */
function parseEnv(body) {
  const out = {}
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    let val = line.slice(eq + 1).trim()
    // Strip a single pair of surrounding quotes.
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    out[key] = val
  }
  return out
}

/**
 * Load the server-only config. Reads `.env` if present, else falls back to
 * process.env (so a host secret manager can inject `ANTHROPIC_API_KEY` without
 * a file). NEVER returns or logs the key directly; exposes presence + a scoped
 * accessor and the non-secret settings.
 *
 * Non-secret settings (safe to surface):
 *   - model              HT_ANALYSIS_MODEL     (default 'claude-opus-5-5')
 *   - spendAuthorized    HT_SPEND_AUTHORIZED    ('true' enables paid calls)
 *   - spendCeilingUsd    HT_SPEND_CEILING_USD   (REQUIRED for any paid call: a number > 0;
 *                                            unset or invalid = the server refuses analysis; no default)
 */
export function loadEnv(envPath) {
  // Resolve which .env to read: an explicit path, else the first existing
  // candidate (producto/.env preferred, then repo-root .env). The file content
  // is parsed in-process for the backend only; it is never returned or logged.
  // K11/PB-25: HT_ENV_FILE selects the .env handling. "none" (any case) loads NO file at all;
  // any other value is a path and ONLY that file is loaded; unset/blank keeps the default lookup
  // (producto/.env, then the repo-root .env). An explicit envPath argument wins over the variable.
  const envFileSetting = typeof process.env.HT_ENV_FILE === 'string' ? process.env.HT_ENV_FILE.trim() : ''
  const noEnvFile = !envPath && envFileSetting.toLowerCase() === 'none'
  let resolvedPath = null
  if (envPath) {
    resolvedPath = envPath
  } else if (noEnvFile) {
    resolvedPath = null
  } else if (envFileSetting) {
    resolvedPath = resolve(envFileSetting)
  } else {
    resolvedPath = DEFAULT_ENV_CANDIDATES.find((p) => existsSync(p)) || PRODUCTO_ENV
  }
  let fileVars = {}
  const fileExists = resolvedPath !== null && existsSync(resolvedPath)
  if (fileExists) {
    try { fileVars = parseEnv(readFileSync(resolvedPath, 'utf8')) } catch { fileVars = {} }
  }
  const pick = (k) => fileVars[k] ?? process.env[k]
  const key = pick('ANTHROPIC_API_KEY')
  return {
    envFileFound: fileExists,
    // A relative label for logs (never the path's contents); helps confirm which
    // candidate was used without exposing anything secret.
    envFileLabel: fileExists ? (resolvedPath === PRODUCTO_ENV ? 'producto/.env' : resolvedPath === REPO_ROOT_ENV ? 'repo-root/.env' : 'custom') : null,
    // K11/PB-25: how the file was chosen (no secret): 'none' | 'explicit' | 'default'.
    envFileMode: envPath ? 'explicit' : noEnvFile ? 'none' : envFileSetting ? 'explicit' : 'default',
    hasAnthropicKey: typeof key === 'string' && key.length > 0,
    model: pick('HT_ANALYSIS_MODEL') || 'claude-opus-5-5',
    spendAuthorized: String(pick('HT_SPEND_AUTHORIZED') || '').toLowerCase() === 'true',
    spendCeilingUsd: pick('HT_SPEND_CEILING_USD') || null,
    // K5: comma-separated CORS origins; unset => Vite dev/preview defaults (config.mjs).
    allowedOrigins: pick('HT_ALLOWED_ORIGINS') || null,
    // 2.12: reviewer-mode POST is operator-only, off unless explicitly enabled.
    reviewModeEnabled: String(pick('HT_REVIEW_MODE_ENABLED') || '').toLowerCase() === 'true',
    getAnthropicKey: () => key,
  }
}
