import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile, open, mkdir, stat, lstat, readdir, statfs, unlink, link, rename } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import path from 'node:path';

// Static roots. `reader` is the fresh build of the product client (Dockerfile stage `reader-build`, built
// with base "/reader/"), so every asset it references lives under "/reader/..." and can never collide with
// a landing file of the same name. `landing` is the English landing snapshot (site/dist), served at the
// root; optional so the service still boots with the reader at "/" if the snapshot is absent.
const files = path.resolve('reader');
const READER_PREFIX = '/reader/';
const landing = path.resolve(process.env.LANDING_DIR || 'site/dist');
const hasLanding = existsSync(path.join(landing, 'index.html'));
// Local-only (no-spend) mode is opted into ONLY by an explicit argv flag that
// start.sh passes. Direct gateway use stays in connected mode. In local-only
// mode the gateway serves the reader with remote review off, answers every
// /review-jobs request with 404, issues no session cookie and never touches
// the data directory, ledger or owners store.
const localOnly = process.argv.slice(2).includes('--local-only');
// Private dossier mode (explicit argv flag from start.sh, HT_PRIVATE_DOSSIER=true with HT_SPEND_AUTHORIZED=false).
// Same session cookie, owner files, origin check and capped requests as connected mode, but the engine behind
// it can only store and return dossiers (backend/private-dossier.mjs) and this gateway forwards only
// POST /review-jobs and GET /review-jobs/<id>[/sources/<n>/original]. No run, resume, cancel or model route.
const privateDossier = process.argv.slice(2).includes('--private-dossier');
if (localOnly && !hasLanding) {
  console.error(JSON.stringify({ gateway: 'refused', reason: 'local-only-requires-landing-snapshot' }));
  process.exit(1);
}
if (localOnly && privateDossier) {
  console.error(JSON.stringify({ gateway: 'refused', reason: 'local-only-and-private-dossier-are-exclusive' }));
  process.exit(1);
}
if (privateDossier && !(process.env.PUBLIC_ORIGIN || '').trim()) {
  console.error(JSON.stringify({ gateway: 'refused', reason: 'private-dossier-requires-public-origin' }));
  process.exit(1);
}
if (!existsSync(path.join(files, 'index.html'))) {
  console.error(JSON.stringify({ gateway: 'refused', reason: 'reader-build-missing' }));
  process.exit(1);
}
const dataRoot = process.env.DATA_DIR || '/data';
const owners = path.join(dataRoot, 'owners');
const privateOnlyDir = path.join(dataRoot, 'private-only');
if (!localOnly) { await mkdir(owners, { recursive: true, mode: 0o700 }); await mkdir(privateOnlyDir, { recursive: true, mode: 0o700 }); }

// Private mode: one request body cap (the engine's own cap plus framing) and a cap on TOTAL growth of the
// persistent data directory (owners, jobs, cache, lineage, PDFs). Both limits are fixed defaults; the two
// environment values only tighten or loosen them for an operator. The gate FAILS CLOSED: a create is refused
// when the directory is at its cap, when free disk space would drop below the floor, or when either cannot
// be measured. Nothing is ever deleted by this process.
//
// Footprint of ONE create (audited against backend/review-http.mjs, review-jobs.mjs and the engine, measured
// with a real engine on the largest accepted bodies):
//   - jobs/<id>.json: one file holding the frozen sources AND any original PDF as base64 (there is no separate
//     PDF file). It is the request body (engine cap 1,500,000 bytes, which already contains the PDFs) plus about
//     2 KB, plus about 0.3 KB per document (at most 32). It is written to a temp file and hard-linked, so it
//     is never held twice.
//   - lineage/<id>.json (about 1 KB), owners/<id> and private-only/<id> (about 100 bytes): each 4 KiB on disk.
//   - the first create under a procedure digest also writes jobs/procedure-snapshots/<digest>/ (measured at
//     most about 125 KB in 15 files, about 190 KB with block rounding).
// Worst case is therefore about 1.73 MB; one create is charged this fixed 2 MiB. The engine writes the job
// durably only after the gateway has forwarded it, so the charge lives from the forward until the request
// has settled, whatever the outcome (see reserveStorage).
const PRIVATE_BODY_MAX = 1_600_000;
const PRIVATE_CREATE_FOOTPRINT = 2 * 1024 * 1024;
const sizeSetting = (name, fallback) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
};
const PRIVATE_MAX_BYTES = sizeSetting('HT_PRIVATE_MAX_BYTES', 2 * 1024 ** 3);
const PRIVATE_MIN_FREE_BYTES = sizeSetting('HT_PRIVATE_MIN_FREE_BYTES', 1024 ** 3);
const GATE_TTL_MS = 5000;
async function usedBytes(root) {
  let total = 0;
  const pending = [root];
  while (pending.length > 0) {
    const dir = pending.pop();
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) pending.push(file);
      else if (entry.isFile()) {
        try { const info = await lstat(file); total += Math.max(info.size, info.blocks * 512); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
      }
    }
  }
  return total;
}

// Capacity accounting. The directory scan is cached for a few seconds, so what it measured is only a base;
// every create admitted since is charged on top of it, in memory, until a later scan has measured its writes:
//   scan:        { used, free } of the data root at one moment, or null when it could not be measured.
//   reservation: PRIVATE_CREATE_FOOTPRINT, taken atomically with the admission decision (no await between
//                the check and the charge, so concurrent creates cannot all see the same free room), held
//                while the engine may still be writing (it keeps writing after a client disconnects), and
//                after settling kept until a scan that STARTED after it settled replaces it. A scan that
//                started earlier may have missed the write, so it never releases it.
// Restart: nothing is carried over. The first request scans the directory, which holds every completed
// write (and any temp file a killed engine left behind, which is counted, never deleted).
let gateCache = null; // { at, scan }
let gatePending = null; // the one in-flight scan, shared by concurrent callers
let sequence = 0; // orders scan starts against reservation settlements
const reservations = new Set(); // { settled, bytes }

// Recovery of a request that was already committed (its acknowledgement was lost, or the gateway or engine
// stopped before the lineage record, the private-only sidecar or the owner record were written). It creates no
// job and, when nothing is missing, writes nothing at all: the lookup is read-only (see recoverPrivate). Only a
// record that is actually missing is written, and only after its real bounded size has been reserved against the
// SAME cap and free-space floor as a new save, together with every hold already taken. At zero headroom a
// missing record is therefore refused (507) until room exists; it never overshoots the cap.
// METADATA_FILE_CHARGE covers one small record (about 1 KB lineage, about 100 bytes owner or sidecar): its
// uniquely named temp file and its final name, each a 4 KiB block, with margin.
// At most RECOVERY_SLOTS recovery requests are in flight, from before their body is read until they have
// really settled (not when the client disconnects), so a full store cannot be made to do unbounded work.
const METADATA_FILE_CHARGE = 16 * 1024;
const RECOVERY_SLOTS = 4;
let recoveryActive = 0;

async function scanStorage() {
  const started = ++sequence;
  let scan = null;
  try {
    const disk = await statfs(dataRoot);
    const free = Number(disk.bavail) * Number(disk.bsize);
    const used = await usedBytes(dataRoot);
    if (Number.isFinite(free) && Number.isFinite(used)) scan = { used, free };
  } catch { /* unknown */ }
  gateCache = { at: Date.now(), scan };
  if (scan) for (const held of reservations) if (held.settled !== null && held.settled < started) reservations.delete(held);
  return gateCache;
}
/** The cached scan, or one fresh scan shared by every concurrent caller on an expired cache. Never throws. */
function storageScan() {
  if (gateCache && Date.now() - gateCache.at < GATE_TTL_MS) return Promise.resolve(gateCache);
  gatePending ??= scanStorage().finally(() => { gatePending = null; });
  return gatePending;
}
/** 'ok' | 'cap-reached' | 'low-free-space' | 'unknown': would ONE MORE create be admitted right now? */
function gateState({ scan }) {
  if (scan === null) return 'unknown';
  let held = PRIVATE_CREATE_FOOTPRINT;
  for (const r of reservations) held += r.bytes;
  return scan.free < PRIVATE_MIN_FREE_BYTES + held ? 'low-free-space'
    : scan.used + held > PRIVATE_MAX_BYTES ? 'cap-reached'
    : 'ok';
}
async function storageGate() { return gateState(await storageScan()); }
/**
 * Admission for one create that stores documents: { state } when refused, else { settle(wrote) }, which the
 * caller MUST call exactly once when the create has settled (success, failure or disconnect), in a finally.
 * `wrote === false` only when the engine certainly stored nothing; it then frees the charge at once.
 */
async function reserveStorage() {
  const state = gateState(await storageScan());
  if (state !== 'ok') return { state };
  return holdReservation(state, PRIVATE_CREATE_FOOTPRINT);
}
function holdReservation(state, bytes) {
  const held = { settled: null, bytes };
  reservations.add(held);
  return { state, settle(wrote = true) { if (wrote) held.settled = ++sequence; else reservations.delete(held); } };
}
/** A slot for one recovery request, or null (none free, or capacity unknown). Released by release() when it has settled. */
function takeRecoverySlot(state) {
  if (state === 'unknown' || recoveryActive >= RECOVERY_SLOTS) return null;
  recoveryActive += 1;
  let taken = true;
  return { state, release() { if (taken) { taken = false; recoveryActive -= 1; } } };
}
/**
 * Admission of `bytes` of recovery metadata: the cap and the free-space floor are applied exactly as for a new
 * save, to the measured directory plus every hold already taken (new saves and other recoveries) plus this one,
 * with no await between the check and the hold. { state } when refused, else { state, settle }.
 */
async function reserveMetadata(bytes) {
  const { scan } = await storageScan();
  if (scan === null) return { state: 'unknown' };
  let held = bytes;
  for (const r of reservations) held += r.bytes;
  if (scan.free < PRIVATE_MIN_FREE_BYTES + held) return { state: 'low-free-space' };
  if (scan.used + held > PRIVATE_MAX_BYTES) return { state: 'cap-reached' };
  return holdReservation('ok', bytes);
}

function refuseStorage(response, state) {
  response.writeHead(state === 'unknown' ? 503 : 507, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Connection: 'close' });
  return response.end(JSON.stringify({ error: state === 'unknown' ? 'private-storage-unavailable' : 'private-storage-full', reason: state }));
}
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.wav': 'audio/wav', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.webm': 'audio/webm', '.mp4': 'video/mp4',
};
const api = process.env.K15_INTERNAL_URL || 'http://127.0.0.1:8787';
const jobPattern = /^rj_[a-f0-9]{32}$/;
const deny = (response, status) => { response.writeHead(status); response.end(); };
// Owner files. Every owners/<jobId> file is exactly the 64-hex owner hash, as in every earlier release, so a
// rollback to an older gateway still reads all of them. Whether a job is private-only is recorded separately in
// a sidecar, private-only/<jobId>, under the same /data tree:
//   "ht-private-only/1 <jobId>\n"
// The sidecar is written and flushed (file and directory) BEFORE the owner mapping is published, so a job never
// becomes reachable as runnable. Legacy records have no sidecar and stay readable and, as before, selectable
// and runnable: their provenance is not guessed. A sidecar that is unreadable, not a regular file or not
// exactly the expected bytes fails closed (the job is treated as not found). Every new save in private
// mode and every explicit private save in connected mode gets a sidecar.
const OWNER_PLAIN = /^[a-f0-9]{64}$/;
// Reads only: an interim multiline owner format ("ht-owner/1 private-only") may exist on a volume.
const OWNER_LEGACY_MARKED = /^ht-owner\/1 private-only\n([a-f0-9]{64})\n$/;
// The sidecar format lives in one shared module (also used by backend/mark-private-volume.mjs). In the image it
// sits at ./backend/; in the repository it is three levels up.
const { markerBytes } = await import(new URL(existsSync(new URL('./backend/private-marker.mjs', import.meta.url)) ? './backend/private-marker.mjs' : '../../../backend/private-marker.mjs', import.meta.url).href);
/** true | false (no sidecar) | null (present but bad, or unexpected IO: fail closed). */
async function readMarker(job) {
  const file = path.join(privateOnlyDir, job);
  try {
    if (!(await lstat(file)).isFile()) return null;
    return (await readFile(file, 'utf8')) === markerBytes(job) ? true : null;
  } catch (error) { return error.code === 'ENOENT' ? false : null; }
}
/** { hash, privateOnly } or null (missing, malformed, unreadable). */
async function ownerRecord(job) {
  if (!jobPattern.test(job)) return null;
  let text;
  try { text = await readFile(path.join(owners, job), 'utf8'); } catch { return null; }
  let hash = null; let interim = false;
  if (OWNER_PLAIN.test(text)) hash = text;
  else { const m = OWNER_LEGACY_MARKED.exec(text); if (m) { hash = m[1]; interim = true; } }
  if (hash === null) return null;
  const marker = await readMarker(job);
  if (marker === null) return null;
  return { hash, privateOnly: marker || interim };
}
async function belongs(job, owner) {
  const record = await ownerRecord(job);
  return record !== null && record.hash === owner;
}
// Directories cannot be opened for fsync on Windows (development only); everywhere else a failure propagates.
async function syncDir(dir) { if (process.platform === 'win32') return; const handle = await open(dir, 'r'); try { await handle.sync(); } finally { await handle.close(); } }
// Atomic durable publication of a small record: the bytes go to a uniquely named temp file next to it (flushed),
// which is then hard-linked to the final name (exclusive: EEXIST when something is already there) or, for a
// repair, renamed over it. The final name therefore never holds a partial record. A temp file a killed process
// leaves behind is counted by the storage scan and never deleted by anyone else.
async function publishFile(dir, name, content, { replace = false } = {}) {
  const final = path.join(dir, name);
  const temp = path.join(dir, name + '.tmp-' + randomBytes(8).toString('hex'));
  const handle = await open(temp, 'wx', 0o600);
  try {
    try { await handle.writeFile(content); await handle.datasync(); } finally { await handle.close(); }
    if (replace) await rename(temp, final); else await link(temp, final);
  } finally { await unlink(temp).catch(() => {}); }
}
/** Writes a new owner file (never overwrites): exactly the hash, in the original format. */
async function writeOwner(job, owner) {
  await publishFile(owners, job, owner);
  try { await syncDir(owners); } catch { /* directory sync is best effort for the owner file */ }
}
/**
 * Torn records from an interrupted write by an earlier gateway (which created the final name first and wrote
 * after): the file is empty or a strict prefix of what this very owner's save would have written. Nothing else
 * is ever treated as torn. A private save's job id is derived from the owner's own session, so no other owner
 * can have written one.
 */
async function isTornPrefix(file, expected) {
  try {
    const info = await lstat(file);
    if (!info.isFile() || info.size >= Buffer.byteLength(expected)) return false;
    return expected.startsWith(await readFile(file, 'utf8'));
  } catch { return false; }
}
/**
 * Durably records a job as private-only (a new sidecar, or the atomic repair of a torn one). Throws on any IO
 * problem (the caller must not publish the owner mapping or report success).
 */
async function writeMarker(job, replace) {
  try {
    await publishFile(privateOnlyDir, job, markerBytes(job), { replace });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  if ((await readMarker(job)) !== true) throw new Error('private-only marker invalid');
  await syncDir(privateOnlyDir);
}
/**
 * READ-ONLY. What a private save of `job` by this owner still has to write: { conflict: true } when what exists
 * must stay untouched (another owner's record, a legacy or assisted record, anything malformed or ambiguous),
 * else { marker, owner } each 'absent', 'torn' (this owner's interrupted write) or null (already valid).
 */
async function privateNeeds(job, owner) {
  const existing = await ownerRecord(job);
  if (existing !== null) {
    // A record that is not private-only (legacy or assisted) is never re-marked; another owner's is never touched.
    if (!existing.privateOnly || existing.hash !== owner) return { conflict: true };
    return { marker: (await readMarker(job)) === true ? null : 'absent', owner: null };
  }
  const ownerFile = path.join(owners, job);
  let ownerNeed = null;
  try { await lstat(ownerFile); ownerNeed = (await isTornPrefix(ownerFile, owner)) ? 'torn' : undefined; }
  catch (error) { if (error.code === 'ENOENT') ownerNeed = 'absent'; }
  if (ownerNeed === null || ownerNeed === undefined) return { conflict: true };
  const marker = await readMarker(job);
  if (marker === true) return { marker: null, owner: ownerNeed };
  if (marker === false) return { marker: 'absent', owner: ownerNeed };
  return (await isTornPrefix(path.join(privateOnlyDir, job), markerBytes(job))) ? { marker: 'torn', owner: ownerNeed } : { conflict: true };
}
/** Writes exactly what privateNeeds reported missing, sidecar first. Throws on IO problems. */
async function applyPrivate(job, owner, needs) {
  if (needs.marker) await writeMarker(job, needs.marker === 'torn');
  if (needs.owner === 'torn') { await publishFile(owners, job, owner, { replace: true }); try { await syncDir(owners); } catch { /* best effort */ } }
  else if (needs.owner === 'absent') {
    try { await writeOwner(job, owner); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const record = await ownerRecord(job);
      if (record === null || record.hash !== owner || !record.privateOnly) return false;
    }
  }
  return true;
}
const missingCount = (needs) => (needs.marker ? 1 : 0) + (needs.owner ? 1 : 0);
// Connected route only: the browser states, with this exact header value, that the create is a private save
// (stored, never sent to a provider, never runnable). It is a fixed token, never read from user-entered text.
const PRIVATE_SAVE_INTENT = 'private-save';

// Two reader pages, ONE fresh build. Each is the built index.html plus an inert JSON page configuration
// (see src/lib/runtime-config.ts) that only this gateway writes:
//   /reader.html         connected mode: review API on this same origin; English; opens on the dossier.
//   /reader-static.html  remote review off; English; opens on the dossier. Local-only mode serves this
//                        configuration on both routes.
// Without the configuration (any other way of serving the build) the app keeps its ordinary bilingual
// behaviour and its build-time endpoint setting.
const CONNECTED_READER = '/reader.html';
const STATIC_READER = '/reader-static.html';

async function isFile(file) { try { return (await stat(file)).isFile(); } catch { return false; } }
function inside(root, file) { return file.startsWith(root + path.sep); }

const readerIndex = await readFile(path.join(files, 'index.html'), 'utf8');
function readerPage(review) {
  const config = JSON.stringify({ schema: 'ht-runtime/1', review, lang: 'en', entry: 'dossier' }).replace(/</g, '\\u003c');
  const tag = '<script type="application/json" id="ht-runtime-config">' + config + '</script>'
    + '<script defer src="/assets/reader-cues.js"></script>';
  let html = readerIndex.replace(/<html([^>]*)\blang="[^"]*"/, '<html$1lang="en"');
  html = html.includes('</head>') ? html.replace('</head>', tag + '</head>') : tag + html;
  return Buffer.from(html);
}
const connectedReaderHtml = localOnly ? null : readerPage(privateDossier ? 'private' : 'same-origin');
const staticReaderHtml = readerPage('off');

// Landing HTML served at "/". Three links leave the threshold: the primary action, the on-device card and
// About. Each one's copy matches what it does:
//   primary  â†’ connected reader (connected mode) or the local reader (local-only mode); one helper line
//              under it states when, and to whom, anything is sent;
//   card     â†’ always the local reader (remote review off), matching its "nothing sent" copy;
//   About    â†’ an in-page section of the landing; it opens no reader and sends nothing.
// The saved-readings shelf link also goes to the local reader.
// Stable markers: the three anchors are matched by class and href alone, and the helper line by its
// class="under-cta" paragraph. Nothing depends on the wording of the helper text.
const PRIMARY_FROM = '<a class="primary" href="reader.html">';
const CARD_FROM = '<a class="path-card dossier" href="reader.html">';
const SHELF_FROM = '<a class="quote-link" href="reader.html">';
const HELP_RE = /(<p class="under-cta">(?:<span[^>]*>[^<]*<\/span>)?)[^<]*(<\/p>)/;
const HELP_PREFIX = ' PDF, TXT or pasted text \u00b7 ';
const HELP_CONNECTED = HELP_PREFIX + 'Reading starts on this device. Nothing is sent unless you choose. Save private dossier keeps a copy on this server, tied to this browser session, and uses no AI provider. AI review is a separate choice: it sends your selected sources to this server, which keeps a copy, and to an external AI provider.';
const HELP_LOCAL = HELP_PREFIX + 'Read on this device. AI review is off here, so nothing is sent to a server or provider.';
const HELP_PRIVATE = HELP_PREFIX + 'Reading starts on this device. Only if you press Save private dossier does this server keep a copy of your selected documents for this browser session. No external AI provider is used.';
let landingHtml = null;
if (hasLanding) {
  const original = await readFile(path.join(landing, 'index.html'), 'utf8');
  const missing = [['primary', PRIMARY_FROM], ['card', CARD_FROM], ['shelf', SHELF_FROM]].filter(([, m]) => !original.includes(m)).map(([n]) => n);
  if (!HELP_RE.test(original)) missing.push('help');
  // Custom or partial templates are served as supplied; each rewrite below is independent and a
  // missing marker only skips that one rewrite.
  if (missing.length) console.warn(JSON.stringify({ gateway: 'warn', reason: 'landing-markers-missing', missing }));
  const primaryTo = '<a class="primary" href="' + (localOnly ? STATIC_READER : CONNECTED_READER) + '">';
  const help = localOnly ? HELP_LOCAL : privateDossier ? HELP_PRIVATE : HELP_CONNECTED;
  landingHtml = Buffer.from(original
    .replace(PRIMARY_FROM, () => primaryTo)
    .replace(CARD_FROM, () => '<a class="path-card dossier" href="' + STATIC_READER + '">')
    .replace(SHELF_FROM, () => '<a class="quote-link" href="' + STATIC_READER + '">')
    .replace(HELP_RE, (_m, open, close) => open + help + close));
}

// Resolve a request path to a static file. "/reader/..." comes only from the fresh reader build (its raw
// index.html is never served: the configured pages above are the only HTML of the reader); every other path
// comes only from the landing tree. The two trees never shadow each other.
async function resolveStatic(route) {
  if (route.startsWith(READER_PREFIX)) {
    const rel = '.' + route.slice(READER_PREFIX.length - 1);
    const file = path.resolve(files, rel);
    if (!inside(files, file) || file === path.join(files, 'index.html')) return null;
    return await isFile(file) ? file : null;
  }
  if (!hasLanding) return null;
  // Historical public asset URLs refer to the same files as the source-built reader.
  const alias = /^\/(fonts|examples|assets\/(?:hero|k15|logo|residents))\//.exec(route);
  const root = alias ? path.join(files, alias[1]) : landing;
  const file = alias ? path.resolve(root, route.slice(alias[0].length)) : path.resolve(landing, '.' + route);
  if (!inside(root, file)) return null;
  return await isFile(file) ? file : null;
}
console.log(JSON.stringify({ gateway: 'static', mode: localOnly ? 'local-only' : privateDossier ? 'private-dossier' : 'connected', landing: hasLanding ? 'site/dist' : 'absent-reader-at-root' }));

function headersFor(file, size) {
  const ext = path.extname(file);
  const headers = {
    'Content-Type': types[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': size,
  };
  if (ext === '.html') headers['Cache-Control'] = 'private, no-store';
  else if (ext === '.woff2') headers['Cache-Control'] = 'public, max-age=2592000';
  else headers['Cache-Control'] = /-[A-Za-z0-9_-]{8}\.(js|css)$/.test(file) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600';
  return headers;
}

// Static file response. Single byte-range support exists only for audio
// seeking (Safari requires it). Zero-byte files are answered without a stream.
async function serve(req, res, file, cookie) {
  const { size } = await stat(file);
  const headers = headersFor(file, size);
  if (cookie) headers['Set-Cookie'] = cookie;
  let start = 0, end = size - 1, status = 200;
  const range = size > 0 && /^audio\//.test(headers['Content-Type']) ? /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '') : null;
  if (range) {
    start = Number(range[1]); if (range[2]) end = Math.min(end, Number(range[2]));
    if (start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); return res.end(); }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    headers['Content-Length'] = end - start + 1;
  }
  if (/^audio\//.test(headers['Content-Type'])) headers['Accept-Ranges'] = 'bytes';
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || size === 0) return res.end();
  await new Promise((resolve) => {
    const stream = createReadStream(file, { start, end });
    stream.on('error', () => { res.destroy(); resolve(); });
    res.on('close', () => { stream.destroy(); resolve(); });
    stream.pipe(res);
  });
}

/**
 * A private save that finds the store full: it is served only when it is the retry of a request that is already
 * committed, and then it writes only what is actually missing. Sequence:
 *   1. Read-only probe of the engine (x-ht-recover: 1). It stores nothing, stages nothing and creates no
 *      directory; no job for these exact inputs and this owner means a NEW save, refused as the full store
 *      always did (nothing charged, nothing written).
 *   2. Read-only inspection of the owner record and the sidecar (privateNeeds). Anything malformed or
 *      ambiguous is left exactly as found (409).
 *   3. Nothing missing: the probe's answer is returned and nothing is written.
 *   4. Otherwise only the missing records are written, after their bounded size is reserved against the cap and
 *      floor (reserveMetadata). A missing lineage record is written by the engine (x-ht-recover: 2).
 * Returns { done: true } when the response was written, else { upstream, bytes } to be relayed.
 */
async function recoverPrivate({ res, route, upstreamHeaders, body, owner, state }) {
  const call = async (mode) => {
    const upstream = await fetch(api + route, { method: 'POST', headers: { ...upstreamHeaders, 'x-ht-recover': mode }, body });
    return { upstream, bytes: Buffer.from(await upstream.arrayBuffer()) };
  };
  const probe = await call('1');
  if (probe.upstream.status === 404) { refuseStorage(res, state); return { done: true }; }
  if (!probe.upstream.ok) return probe;
  const id = JSON.parse(probe.bytes).job.id;
  if (!jobPattern.test(id)) { deny(res, 502); return { done: true }; }
  const needs = await privateNeeds(id, owner);
  if (needs.conflict) { deny(res, 409); return { done: true }; }
  const lineage = probe.upstream.headers.get('x-ht-recover-needs') === 'lineage';
  const count = missingCount(needs) + (lineage ? 1 : 0);
  if (count === 0) return probe;
  const admission = await reserveMetadata(count * METADATA_FILE_CHARGE);
  if (!admission.settle) { refuseStorage(res, admission.state); return { done: true }; }
  try {
    const final = lineage ? await call('2') : probe;
    if (!final.upstream.ok) return final;
    if (!(await applyPrivate(id, owner, needs))) { deny(res, 409); return { done: true }; }
    return final;
  } finally { admission.settle(true); }
}

http.createServer(async (req, res) => {
  let recovery = null; // a recovery slot, released only when this request has really settled
  try {
    const url = new URL(req.url, 'http://localhost');
    const route = url.pathname;
    if (route === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (route === '/readyz') {
      // Public readiness: fixed states only. Local-only mode never contacts the engine; connected and private
      // modes make one bounded read of the private /ready and forward no other field or detail.
      if (privateDossier) {
        // Private mode is reported on its own field. paidReview stays 'unavailable': nothing here can run a model.
        let state = 'unknown';
        try {
          const probe = await fetch(api + '/ready', { signal: AbortSignal.timeout(2000) });
          const text = await probe.text();
          if (probe.ok && text.length <= 4096) {
            state = JSON.parse(text)?.privateDossier === 'available' ? 'available' : 'unavailable';
          }
        } catch { /* unknown */ }
        if (state === 'available' && (await storageGate()) !== 'ok') state = 'unavailable';
        res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        return res.end(JSON.stringify({ mode: 'private', localReading: 'available', paidReview: 'unavailable', privateDossier: state }));
      }
      let paidReview = 'unavailable';
      if (!localOnly) {
        paidReview = 'unknown';
        try {
          const probe = await fetch(api + '/ready', { signal: AbortSignal.timeout(2000) });
          const text = await probe.text();
          if (probe.ok && text.length <= 4096) {
            const state = JSON.parse(text)?.paidReview;
            if (typeof state === 'string') paidReview = state === 'available' ? 'available' : 'unavailable';
          }
        } catch { /* unknown */ }
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ mode: localOnly ? 'local' : 'connected', localReading: 'available', paidReview }));
    }
    if (route === '/readyz/private-save') {
      // Connected mode only: can a private save be accepted right now? Depends on the storage engine answering and
      // on the data directory's capacity gate. Never on paid readiness, the ledger or the provider. /readyz itself
      // is unchanged. Fixed states only.
      if (localOnly || privateDossier) return deny(res, 404);
      let state = 'unknown';
      try {
        const probe = await fetch(api + '/ready', { signal: AbortSignal.timeout(2000) });
        await probe.text();
        state = probe.ok ? 'available' : 'unavailable';
      } catch { /* unknown */ }
      if (state === 'available') {
        const gate = await storageGate();
        state = gate === 'ok' ? 'available' : gate === 'unknown' ? 'unknown' : 'unavailable';
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      return res.end(JSON.stringify({ privateSave: state }));
    }
    if (localOnly && route.startsWith('/review-jobs')) {
      // No document API exists in this mode. Nothing is read from the body.
      res.writeHead(404, { 'Cache-Control': 'no-store', Connection: 'close' });
      return res.end();
    }
    const session = /(?:^|; )__Host-k15=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    if (route.startsWith('/review-jobs')) {
      res.setHeader('Cache-Control', 'no-store');
      if (!session) return deny(res, 403);
      const owner = createHash('sha256').update(session).digest('hex');
      if (req.method === 'POST' && req.headers.origin !== process.env.PUBLIC_ORIGIN) return deny(res, 403);
      const create = route === '/review-jobs' && req.method === 'POST';
      // Connected route only (never in private-only or local-only mode, where every dossier is already private
      // or nothing is stored). The intent is one fixed header value, not anything from the body.
      // In private mode every create is a private save.
      const privateSave = create && (privateDossier || req.headers['x-ht-intent'] === PRIVATE_SAVE_INTENT);
      if (privateDossier) {
        // Only create, state/source (GET job) and the protected original are served. Anything else, including
        // run, resume and cancel, does not exist in this mode.
        const readable = req.method === 'GET' && /^\/review-jobs\/rj_[0-9a-f]{32}(?:\/sources\/\d{1,2}\/original)?$/.test(route);
        if (!create && !readable) return deny(res, route === '/review-jobs' ? 405 : 404);
      }
      // A private save that finds the store full is not refused yet: it may be the retry of a request that is
      // already committed (a lost acknowledgement, an interrupted create). `recovery` marks that case; it may
      // only attach to an existing job (see below) and a new save is refused exactly as before.
      if (privateSave) {
        // Early, cheap decision before the body is read, independently of paid readiness, the ledger and the
        // provider. The admission that binds is the reservation taken just before the engine is called.
        const state = await storageGate();
        if (state === 'unknown') return refuseStorage(res, state);
        if (state !== 'ok') {
          recovery = takeRecoverySlot(state);
          if (recovery === null) return refuseStorage(res, state);
        }
      }
      if (!create) {
        const m = /^\/review-jobs\/(rj_[0-9a-f]{32})(?:\/(run|resume|cancel|sources\/\d+\/original))?$/.exec(route);
        const record = m ? await ownerRecord(m[1]) : null;
        if (!m || record === null || record.hash !== owner) return deny(res, 404);
        // A dossier saved as private-only can never be started, resumed or cancelled through this gateway, even
        // when the service accepts assisted jobs. Reading and the original PDF stay available to the owner.
        if (record.privateOnly && (m[2] === 'run' || m[2] === 'resume' || m[2] === 'cancel')) {
          res.writeHead(409, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          return res.end(JSON.stringify({ error: 'private-only-dossier' }));
        }
      }
      let body;
      if (req.method === 'POST') {
        const parts = []; let size = 0;
        const bodyCap = privateSave ? PRIVATE_BODY_MAX : 16 * 1024 * 1024;
        for await (const part of req) { size += part.length; if (size > bodyCap) return deny(res, 413); parts.push(part); }
        body = Buffer.concat(parts);
        if (create) {
          let data; try { data = JSON.parse(body); } catch { return deny(res, 400); }
          // A private dossier is never linked to an earlier review.
          if (privateSave && data?.previousJobId !== undefined) return deny(res, 400);
          if (data?.previousJobId) {
            const previous = await ownerRecord(data.previousJobId);
            if (previous === null || previous.hash !== owner) return deny(res, 404);
            // An assisted review is never linked to a private-only dossier.
            if (previous.privateOnly) return deny(res, 409);
          }
        }
      } else if (req.method !== 'GET') return deny(res, 405);
      const upstreamHeaders = { 'content-type': 'application/json' };
      // A private save has its own job identity scope, so it can never attach to (or be attached by) an
      // assisted review of the same text: that review is a separate job the user starts separately.
      if (create) upstreamHeaders['x-ht-owner-scope'] = createHash('sha256').update((privateSave ? 'ht-job-scope-private/1\0' : 'ht-job-scope/1\0') + session).digest('hex');
      // A private save is charged its full footprint from here (the engine may still be writing after the
      // client has gone) until this request has settled, whatever the outcome.
      let admission = null;
      if (privateSave && recovery === null) {
        admission = await reserveStorage();
        if (!admission.settle) {
          // Room vanished between the early check and the charge: same treatment as a full store.
          recovery = takeRecoverySlot(admission.state);
          if (recovery === null) return refuseStorage(res, admission.state);
          admission = null;
        }
      }
      let wrote = true;
      let upstream, bytes;
      try {
        if (recovery !== null) {
          const recovered = await recoverPrivate({ res, route, upstreamHeaders, body, owner, state: recovery.state });
          if (recovered.done) return;
          ({ upstream, bytes } = recovered);
          wrote = false; // anything written was charged and settled inside recoverPrivate
        } else {
          upstream = await fetch(api + route, { method: req.method, headers: upstreamHeaders, body });
          bytes = Buffer.from(await upstream.arrayBuffer());
          // Request validation (400, 413) precedes any write in the engine; every other outcome may have written.
          wrote = upstream.status !== 400 && upstream.status !== 413;
          if (create && upstream.ok) {
            const id = JSON.parse(bytes).job.id;
            if (!jobPattern.test(id)) return deny(res, 502);
            // Success is returned only after the private-only sidecar (for a private save) and then the owner record
            // are durably on disk. Any failure here is an error response, never a runnable or half-marked job.
            if (privateSave) {
              const needs = await privateNeeds(id, owner);
              if (needs.conflict || !(await applyPrivate(id, owner, needs))) return deny(res, 409);
            } else {
              try { await writeOwner(id, owner); }
              catch (error) {
                if (error.code !== 'EEXIST') throw error;
                const record = await ownerRecord(id);
                if (record === null || record.hash !== owner) return deny(res, 409);
              }
            }
          }
        }
      } finally { admission?.settle(wrote); }
      const outHeaders = { 'Content-Type': upstream.headers.get('content-type') || 'application/json' };
      for (const name of ['Content-Disposition', 'Content-Security-Policy', 'X-Content-Type-Options']) {
        const value = upstream.headers.get(name);
        if (value) outHeaders[name] = value;
      }
      res.writeHead(upstream.status, outHeaders); res.end(bytes); return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return deny(res, 405);
    let path_;
    try { path_ = decodeURIComponent(route); } catch { return deny(res, 400); }
    // Every HTML document (landing, reader, static fallback) issues the private
    // session cookie, so a visitor arriving from the landing already has one.
    const newCookie = (file) => (!localOnly && !session && path.extname(file) === '.html')
      ? '__Host-k15=' + randomBytes(32).toString('hex') + '; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800' : null;
    // Generated HTML: the landing, and the two configured reader pages. Without a landing snapshot the
    // threshold "/" is the reader page of the current mode.
    const page = (path_ === '/' || path_ === '/index.html')
      ? (landingHtml ?? (localOnly ? staticReaderHtml : connectedReaderHtml))
      : path_ === CONNECTED_READER ? (localOnly ? staticReaderHtml : connectedReaderHtml)
      : path_ === STATIC_READER ? staticReaderHtml
      : null;
    if (page) {
      const headers = { 'Content-Type': types['.html'], 'X-Content-Type-Options': 'nosniff', 'Content-Length': page.length, 'Cache-Control': 'private, no-store' };
      const cookie = newCookie('page.html'); if (cookie) headers['Set-Cookie'] = cookie;
      res.writeHead(200, headers);
      return res.end(req.method === 'HEAD' ? undefined : page);
    }
    const file = await resolveStatic(path_);
    if (!file) return deny(res, 404);
    await serve(req, res, file, newCookie(file));
  } catch (e) { if (!res.headersSent) deny(res, e.code === 'ENOENT' ? 404 : 502); else res.destroy(); }
  finally { recovery?.release(); }
}).listen(Number(process.env.PORT || 8080), process.env.GATEWAY_HOST || undefined);
