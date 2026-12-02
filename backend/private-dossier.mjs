/**
 * private-dossier.mjs — K15 private dossier mode: a dedicated, loopback-only startup of the durable review
 * engine that can STORE and RETURN dossiers and can never run a model.
 *
 * Started by the judge runtime only for HT_PRIVATE_DOSSIER=true (with HT_SPEND_AUTHORIZED=false). It is a
 * separate entry point on purpose: backend/server.mjs stays exactly as it is for local and paid modes.
 *
 * What it does NOT do (by construction, not by configuration):
 *   - It never reads ANTHROPIC_API_KEY or any .env file (no loadEnv, no env file lookup).
 *   - It never imports server.mjs or semantic-provider.mjs: no spend ledger is read, created, locked,
 *     reconciled or moved, and no raw-result folder exists.
 *   - The engine's provider is a function that always throws, so even a bug cannot reach a provider.
 *   - Only three route kinds are served: POST /review-jobs (create or attach), GET /review-jobs/<id>
 *     (state and frozen source text) and GET /review-jobs/<id>/sources/<n>/original. run, resume, cancel
 *     and the legacy "/" analysis route answer 404. There is no model route.
 *   - A request that carries an Origin header is refused: only the same-host gateway (a server-side fetch)
 *     may call this server, and the gateway owns session, owner and origin checks.
 *
 * Data lives under HT_PRIVATE_DATA_DIR (default: backend/review-data, which the image links to /data/review-data):
 *   jobs/ (durable job records and frozen sources, original PDF bytes), cache/, lineage/.
 */

import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_ANALYSIS_MODEL } from './config.mjs';
import { createReviewEngine } from './review-engine.mjs';
import { createReviewHttp, matchReviewRoute } from './review-http.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LOOPBACK = new Set(['127.0.0.1', '::1', 'localhost']);

const log = (fields) => console.log(JSON.stringify({ at: new Date().toISOString(), ...fields }));
const json = (res, status, body) => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'cache-control': 'no-store' });
  res.end(text);
};

/** The only readiness this server reports. No amounts, no paths, no configuration values. */
export const PRIVATE_READY = Object.freeze({
  status: 'ready',
  localReading: 'available',
  paidReview: 'unavailable',
  privateDossier: 'available',
});

/** True for the three routes this mode serves. Everything else (run/resume/cancel, "/") is not served. */
export function privateRouteAllowed(method, rawPath) {
  const route = matchReviewRoute(rawPath);
  if (route === null) return false;
  if (route.kind === 'create') return method === 'POST';
  if (route.kind === 'get' || route.kind === 'original') return method === 'GET';
  return false;
}

export async function startPrivateDossier(env = process.env) {
  const host = env.HT_BACKEND_HOST || '127.0.0.1';
  const port = Number(env.HT_BACKEND_PORT || 8787);
  if (!LOOPBACK.has(host)) throw new Error('private-dossier-requires-loopback-host');
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('invalid-port');
  const dataRoot = resolve(env.HT_PRIVATE_DATA_DIR || join(HERE, 'review-data'));
  await mkdir(dataRoot, { recursive: true, mode: 0o700 });

  // The provider can never be reached: it exists only because the engine requires a function.
  const provider = async () => {
    throw new Error('private-dossier-has-no-provider');
  };
  const engine = await createReviewEngine({
    directory: join(dataRoot, 'jobs'),
    provider,
    procedureDirectory: join(HERE, 'procedures'),
    model: DEFAULT_ANALYSIS_MODEL,
    cacheDirectory: join(dataRoot, 'cache'),
  });
  const cfg = { model: DEFAULT_ANALYSIS_MODEL, hasAnthropicKey: false, spendAuthorized: false, spendCeilingUsd: null, allowedOrigins: null };
  const reviewHttp = createReviewHttp(cfg, {
    reviewEngineFactory: async () => engine,
    // Defence in depth: even if a start route were ever reached, nothing would be scheduled.
    reviewReadiness: async () => ({ status: 503, error: 'private-dossier-no-run' }),
    reviewDataDir: dataRoot,
    reviewLineageDir: join(dataRoot, 'lineage'),
    log,
  });

  const server = createServer(async (req, res) => {
    try {
      const rawPath = typeof req.url === 'string' ? req.url.split(/[?#]/, 1)[0] : '';
      if (req.headers.origin !== undefined) return json(res, 403, { error: 'origin-not-allowed' });
      if (req.method === 'GET' && (rawPath === '/health' || rawPath === '/health/')) return json(res, 200, { status: 'ok' });
      if (req.method === 'GET' && (rawPath === '/ready' || rawPath === '/ready/')) return json(res, 200, PRIVATE_READY);
      if (!privateRouteAllowed(req.method, rawPath)) return json(res, 404, { error: 'not-found' });
      if (await reviewHttp.handle(req, res, { pathname: rawPath, origin: null, originAllowed: false })) return;
      return json(res, 404, { error: 'not-found' });
    } catch (e) {
      log({ event: 'private-dossier-error', name: (e && e.name) || 'Error' });
      if (!res.headersSent) json(res, 500, { error: 'internal-error' });
      else res.destroy();
    }
  });
  server.headersTimeout = 20_000;
  server.requestTimeout = 60_000;
  server.keepAliveTimeout = 5_000;
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, done);
  });
  log({ event: 'listening', mode: 'private-dossier', host, port: server.address().port, hasProvider: false, ledger: 'not-used' });
  return { server, engine };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const { server } = await startPrivateDossier();
    const stop = () => server.close(() => process.exit(0));
    for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, stop);
  } catch (e) {
    console.error('REFUSING TO START: ' + String((e && e.message) || e));
    process.exit(1);
  }
}
