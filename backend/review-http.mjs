// Durable review HTTP vertical (K15 S9).
//
// Local HTTP surface over the durable review engine (review-engine.mjs). server.mjs delegates here
// lazily (only for raw paths under /review-jobs), so the server <-> semantic-provider primitive
// exports never form an eager import cycle. This module owns no job semantics and no accounting:
//   - jobs, scheduling, frozen procedures and the exact task cache belong to the engine;
//   - the spend ledger belongs to the semantic provider (shared server.mjs primitives);
//   - this layer validates the request, schedules background runs, and keeps revision lineage.
//
// Routes (raw path whitelist, matched BEFORE any normalisation; anything else is not ours and falls
// through to the legacy handler, which answers it exactly as before):
//   POST /review-jobs                          create or attach (never runs a model)
//   GET  /review-jobs/rj_<32 hex>              read-only envelope (never schedules)
//   POST /review-jobs/rj_<32 hex>/run          start in the background (202)
//   POST /review-jobs/rj_<32 hex>/resume       same scheduler as run (202)
//   POST /review-jobs/rj_<32 hex>/cancel       record cancel intent (200)
//
// Trust model: this is a LOCAL API. A request without an Origin header (curl, same-origin) is
// served: that is local trust, not authentication. A request that carries an Origin which is not
// allow-listed is refused, for GET as well as POST, before any engine work.

import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { secureTree } from './private-fs.mjs';
import { REVIEW_DATA_LAYOUT } from './runtime-data-layout.mjs';
import { MAX_CONTRACT_CHARS, REVIEW_HTTP, parseSpendCeilingUsd, withProviderLimits } from './config.mjs';
import { STRATEGIES } from './review-engine.mjs';
import { createDossier } from './source-dossier.mjs';
import { MEDIA_LIMITS, MediaError, estimateMediaWireBytes, publicMedia } from './source-media.mjs';
import { buildClaimGraph, invalidateClaims, invalidateInterpretations, trackInterpretations } from './claim-graph.mjs';
import { validateInterpretations } from './interpretation.mjs';
import { PAGE_EVIDENCE_KIND, VISUAL_EVIDENCE_POLICY } from './visual-evidence.mjs';
import { REVISION_TASK_ID, RevisionError, buildExecutionPlan, buildRevisionRecord, publicRevision, unavailableRevisionRecord, verifyExecutionRelation, verifyRevisionRecord } from './revision-candidates.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ID_PATTERN = 'rj_[0-9a-f]{32}';
const ID_RE = new RegExp(`^${ID_PATTERN}$`);
const JOB_RE = new RegExp(`^/review-jobs/(${ID_PATTERN})$`);
const ACTION_RE = new RegExp(`^/review-jobs/(${ID_PATTERN})/(run|resume|cancel)$`);
// SM5c: read-only retrieval of the retained original bytes of ONE source of a job, addressed by its position
// in the job's frozen document list (never by a path, a URL or a client-supplied name).
const ORIGINAL_RE = new RegExp(`^/review-jobs/(${ID_PATTERN})/sources/(0|[1-9][0-9]?)/original$`);
const SHA256_RE = /^[0-9a-f]{64}$/;
// /2 adds the `revision` section (K16.3: revision candidates and reuse decision, sealed by the same
// record checksum and committed in the same atomic, exclusive write). /1 records stay readable: they have
// no revision section and report reuse as unavailable, never as "no candidates were needed".
const LINEAGE_SCHEMA = 'ht-review-lineage/2';
const LINEAGE_SCHEMA_V1 = 'ht-review-lineage/1';
const MAX_DIAGNOSTICS = 200;

const CREATE_FIELDS = new Set(['documents', 'context', 'strategy', 'previousJobId']);
const DOCUMENT_FIELDS = new Set(['id', 'title', 'text', 'version', 'provenance', 'hash', 'media']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPlain = (v) => {
  if (v === null || typeof v !== 'object') return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const msg = (es, en) => ({ es, en });
const plainCopy = (v) => JSON.parse(JSON.stringify(v));

/** Canonical JSON (sorted keys), for the lineage checksum only. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map((x) => canonical(x)).join(',')}]`;
  if (isObject(v)) {
    return `{${Object.keys(v)
      .filter((k) => v[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

// ------------------------------------------------------------------ routing

/** Exact raw-path whitelist. Returns null for anything that is not a review route. */
export function matchReviewRoute(rawPath) {
  if (typeof rawPath !== 'string') return null;
  if (rawPath === '/review-jobs') return { kind: 'create', methods: ['POST'] };
  let m = JOB_RE.exec(rawPath);
  if (m) return { kind: 'get', id: m[1], methods: ['GET'] };
  m = ACTION_RE.exec(rawPath);
  if (m) return { kind: m[2], id: m[1], methods: ['POST'] };
  m = ORIGINAL_RE.exec(rawPath);
  if (m) return { kind: 'original', id: m[1], index: Number(m[2]), methods: ['GET'] };
  return null;
}

// ------------------------------------------------------------------ responses

function send(res, status, obj, headers = {}) {
  if (res.headersSent || res.writableEnded) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

/** Raw bytes answer (SM5c). Inert: attachment, sandboxed, never sniffed, never cached. */
function sendBytes(res, buffer) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(200, {
    'content-type': 'application/pdf',
    'content-length': buffer.length,
    'content-disposition': 'attachment; filename="original.pdf"',
    'content-security-policy': "default-src 'none'; sandbox",
  });
  res.end(buffer);
}

/** Error name -> [HTTP status, public error name]. Messages of caught errors are never sent. */
const ERROR_MAP = Object.freeze({
  'job-not-found': [404, 'job-not-found'],
  'invalid-input': [400, 'invalid-input'],
  'record-corrupt': [500, 'job-record-corrupt'],
  'record-unreadable': [503, 'job-record-unreadable'],
  'storage-unavailable': [503, 'storage-unavailable'],
  'persist-failed': [503, 'persist-failed'],
  'job-locked': [409, 'job-locked'],
  'lock-failed': [503, 'job-lock-failed'],
  'lock-recovery-needed': [409, 'job-lock-recovery-needed'],
  'incompatible-engine': [409, 'incompatible-engine'],
  'revision-plan-invalid': [409, 'revision-plan-invalid'],
  'procedure-unavailable': [503, 'procedure-unavailable'],
  'procedure-missing': [503, 'procedure-unavailable'],
  'procedure-malformed': [503, 'procedure-unavailable'],
  'procedure-snapshot-missing': [409, 'procedure-snapshot-unavailable'],
  'procedure-snapshot-corrupt': [409, 'procedure-snapshot-unavailable'],
  'lineage-corrupt': [500, 'lineage-corrupt'],
  'lineage-unreadable': [503, 'lineage-unreadable'],
  'lineage-write-failed': [503, 'lineage-write-failed'],
  'engine-unavailable': [503, 'review-engine-unavailable'],
});

class HttpFailure extends Error {
  constructor(status, error, extra = {}) {
    super(error);
    this.status = status;
    this.error = error;
    this.extra = extra;
  }
}

class LineageError extends Error {
  constructor(code) {
    super(code);
    this.name = 'LineageError';
    this.code = code;
  }
}

const KNOWN_ERROR_NAMES = new Set(['ReviewJobError', 'ReviewEngineError', 'LineageError']);
const safeCode = (e) => (e && typeof e.code === 'string' && /^[a-z0-9-]{1,80}$/.test(e.code) ? e.code : 'unknown');

/** Maps any thrown value to a [status, body]. Never includes the error message. */
function failureBody(e) {
  if (e instanceof HttpFailure) return [e.status, { error: e.error, ...e.extra }];
  if (e && KNOWN_ERROR_NAMES.has(e.name) && Object.hasOwn(ERROR_MAP, safeCode(e))) {
    const [status, error] = ERROR_MAP[safeCode(e)];
    return [status, { error }];
  }
  return [500, { error: 'internal-error' }];
}

// ------------------------------------------------------------------ body

/** Reads the raw request body with a BYTE cap, draining (bounded) an over-limit upload. */
function readBody(req, maxBytes) {
  return new Promise((resolveBody) => {
    const chunks = [];
    let size = 0;
    let over = false;
    let discarded = 0;
    let settled = false;
    let timer = null;
    const done = (v) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolveBody(v);
    };
    req.on('data', (c) => {
      if (settled) return;
      const len = typeof c === 'string' ? Buffer.byteLength(c) : c.length;
      if (over) {
        // Same bounded drain as the legacy route: the client can finish writing and read the answer.
        discarded += len;
        if (discarded > 16_000_000) done({ tooBig: true });
        return;
      }
      size += len;
      if (size > maxBytes) {
        over = true;
        chunks.length = 0;
        timer = setTimeout(() => done({ tooBig: true }), 10_000);
        if (typeof timer.unref === 'function') timer.unref();
        return;
      }
      chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
    });
    req.on('end', () => done(over ? { tooBig: true } : { ok: true, buffer: Buffer.concat(chunks) }));
    req.on('error', () => done({ aborted: true }));
    req.on('close', () => done({ aborted: true }));
  });
}

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/** Buffer -> plain JSON object, or an HttpFailure. */
function parseJsonObject(buffer) {
  let value;
  try {
    value = JSON.parse(STRICT_UTF8.decode(buffer));
  } catch {
    throw new HttpFailure(400, 'bad-json');
  }
  if (!isObject(value)) throw new HttpFailure(400, 'bad-json');
  return value;
}

// ------------------------------------------------------------------ validation

/** Iterative walk: depth/node bounds and no `__proto__` key. Returns a reason string or null. */
function jsonDataProblem(root) {
  const stack = [[root, 1]];
  let nodes = 0;
  while (stack.length > 0) {
    const [v, depth] = stack.pop();
    nodes += 1;
    if (nodes > REVIEW_HTTP.maxJsonNodes) return 'too-many-nodes';
    if (depth > REVIEW_HTTP.maxJsonDepth) return 'too-deep';
    if (Array.isArray(v)) {
      for (const x of v) if (x !== null && typeof x === 'object') stack.push([x, depth + 1]);
    } else if (v !== null && typeof v === 'object') {
      for (const k of Object.keys(v)) {
        if (k === '__proto__') return 'forbidden-key';
        const x = v[k];
        if (x !== null && typeof x === 'object') stack.push([x, depth + 1]);
      }
    }
  }
  return null;
}

// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const labelOk = (v, max) => typeof v === 'string' && v.length >= 1 && v.length <= max && v.trim().length > 0 && !CONTROL_RE.test(v);
const publicField = (k) => (typeof k === 'string' && /^[A-Za-z0-9_.-]{1,40}$/.test(k) ? { field: k } : {});

/** Validated create request, or an HttpFailure. Never echoes a supplied value. */
// Internal owner scope, sent only by the trusted same-host gateway (a server-side fetch, which carries no
// Origin). A browser request (any Origin) or a malformed value is refused; the value is never logged,
// echoed or returned. Absent => ordinary unscoped job identity, exactly as before.
function trustedOwnerScope(req) {
  const raw = req.headers && req.headers['x-ht-owner-scope'];
  if (raw === undefined) return undefined;
  if (req.headers.origin !== undefined || typeof raw !== 'string' || !/^[0-9a-f]{64}$/.test(raw)) {
    throw new HttpFailure(400, 'invalid-owner-scope');
  }
  return raw;
}

/**
 * Trusted gateway only (same rule as the owner scope): the create is a recovery of an already committed request.
 * It never creates a job and requires an owner scope. A browser request or any other value is refused.
 *   '1' (probe)  strictly read-only: answers the committed job, or 404 when none is stored. When the job's
 *                lineage record is missing it still writes nothing and says so (x-ht-recover-needs: lineage).
 *   '2' (repair) the same lookup, then writes the one missing lineage record (a small file) and nothing else.
 * Returns false (not a recovery), 'probe' or 'repair'.
 */
function trustedRecovery(req, ownerScope) {
  const raw = req.headers && req.headers['x-ht-recover'];
  if (raw === undefined) return false;
  if (req.headers.origin !== undefined || (raw !== '1' && raw !== '2') || ownerScope === undefined) throw new HttpFailure(400, 'invalid-recovery');
  return raw === '1' ? 'probe' : 'repair';
}

function validateCreate(body) {
  for (const k of Object.keys(body)) {
    if (!CREATE_FIELDS.has(k)) throw new HttpFailure(400, 'unknown-field', publicField(k));
  }
  if (!Array.isArray(body.documents) || body.documents.length < 1) throw new HttpFailure(400, 'invalid-documents', { reason: 'documents-required' });
  if (body.documents.length > REVIEW_HTTP.maxDocuments) throw new HttpFailure(400, 'invalid-documents', { reason: 'too-many-documents', max: REVIEW_HTTP.maxDocuments });

  const seen = new Set();
  let totalChars = 0;
  const documents = body.documents.map((raw, i) => {
    const at = `documents[${i}]`;
    const bad = (error, reason, field) => new HttpFailure(400, error, { at, ...(field ? { field } : {}), reason });
    if (!isPlain(raw)) throw bad('invalid-document', 'not-an-object');
    for (const k of Object.keys(raw)) {
      if (!DOCUMENT_FIELDS.has(k)) throw bad('unknown-document-field', 'unknown-field', publicField(k).field);
    }
    if (!labelOk(raw.id, REVIEW_HTTP.maxIdChars)) throw bad('invalid-document', 'invalid-id', 'id');
    if (seen.has(raw.id)) throw bad('invalid-document', 'duplicate-id', 'id');
    seen.add(raw.id);
    if (!labelOk(raw.title, REVIEW_HTTP.maxTitleChars)) throw bad('invalid-document', 'invalid-title', 'title');
    if (typeof raw.text !== 'string' || raw.text.trim().length === 0) throw bad('invalid-document', 'blank-text', 'text');
    if (raw.version !== undefined && !labelOk(raw.version, REVIEW_HTTP.maxVersionChars)) throw bad('invalid-document', 'invalid-version', 'version');
    if (raw.provenance !== undefined) {
      if (!isPlain(raw.provenance)) throw bad('invalid-document', 'invalid-provenance', 'provenance');
      if (jsonDataProblem(raw.provenance) !== null) throw bad('invalid-document', 'invalid-provenance', 'provenance');
    }
    if (raw.hash !== undefined) {
      if (typeof raw.hash !== 'string' || !SHA256_RE.test(raw.hash)) throw bad('invalid-document', 'invalid-hash', 'hash');
      // A supplied identity must be the real one; it is never trusted and never ignored.
      if (sha256(Buffer.from(raw.text, 'utf8')) !== raw.hash) throw bad('hash-mismatch', 'hash-does-not-match-text', 'hash');
    }
    if (raw.media !== undefined) {
      // Original visual bytes (SM5a). Only the shape is checked here; the bytes, hashes, page evidence,
      // limits and the binding to THIS text are verified by createDossier (nothing is trusted from labels).
      if (!isPlain(raw.media)) throw bad('invalid-document', 'invalid-media', 'media');
      if (jsonDataProblem(raw.media) !== null) throw bad('invalid-document', 'invalid-media', 'media');
    }
    totalChars += raw.text.length;
    const doc = { id: raw.id, title: raw.title, text: raw.text };
    if (raw.version !== undefined) doc.version = raw.version;
    if (raw.provenance !== undefined) doc.provenance = raw.provenance;
    if (raw.media !== undefined) doc.media = raw.media;
    return doc;
  });
  if (totalChars > MAX_CONTRACT_CHARS) throw new HttpFailure(413, 'contract-too-large', { maxChars: MAX_CONTRACT_CHARS });

  let strategy = REVIEW_HTTP.defaultStrategy;
  if (body.strategy !== undefined) {
    if (typeof body.strategy !== 'string' || !STRATEGIES.includes(body.strategy)) {
      throw new HttpFailure(400, 'invalid-strategy', { allowed: [...STRATEGIES] });
    }
    strategy = body.strategy;
  }

  const hasContext = Object.hasOwn(body, 'context');
  if (hasContext && body.context !== null && typeof body.context === 'object' && jsonDataProblem(body.context) !== null) {
    throw new HttpFailure(400, 'invalid-context');
  }

  let previousJobId;
  if (body.previousJobId !== undefined) {
    if (typeof body.previousJobId !== 'string' || !ID_RE.test(body.previousJobId)) throw new HttpFailure(400, 'invalid-previous-job-id');
    previousJobId = body.previousJobId;
  }

  let dossier;
  try {
    dossier = createDossier({ documents });
  } catch (e) {
    if (e instanceof MediaError) {
      // A known, bounded reason code only (never the bytes or any supplied value).
      const sizeRelated = ['too-large', 'too-many-pages', 'too-many-media-documents', 'total-too-large', 'total-too-many-pages'].includes(e.code);
      throw new HttpFailure(sizeRelated ? 413 : 400, 'invalid-media', {
        reason: /^[a-z0-9-]{1,40}$/.test(e.code) ? e.code : 'invalid-media',
        ...(typeof e.at === 'string' && /^documents\[\d{1,3}\]$/.test(e.at) ? { at: e.at } : {}),
      });
    }
    throw new HttpFailure(400, 'invalid-documents', { reason: 'dossier-rejected' });
  }
  if (dossier.documents.some((d) => d.media !== undefined) && estimateMediaWireBytes(dossier.documents) > MEDIA_LIMITS.defaultMaxWireBytes) {
    // Early admission only: the provider adapter measures the real serialized request before any dispatch.
    throw new HttpFailure(413, 'visual-too-large-for-request', { maxBytes: MEDIA_LIMITS.defaultMaxWireBytes });
  }
  return { dossier, strategy, hasContext, context: hasContext ? body.context : undefined, previousJobId };
}

// ------------------------------------------------------------------ lineage store

function sealLineage(rec) {
  const { checksum: _drop, ...rest } = rec;
  return { ...rest, checksum: sha256(canonical(rest)) };
}

function verifyLineage(text, id) {
  let rec;
  try {
    rec = JSON.parse(text);
  } catch {
    throw new LineageError('lineage-corrupt');
  }
  if (!isPlain(rec) || (rec.schema !== LINEAGE_SCHEMA && rec.schema !== LINEAGE_SCHEMA_V1) || rec.jobId !== id) throw new LineageError('lineage-corrupt');
  const { checksum, ...rest } = rec;
  if (checksum !== sha256(canonical(rest))) throw new LineageError('lineage-corrupt');
  if (rec.previousJobId !== null && !(typeof rec.previousJobId === 'string' && ID_RE.test(rec.previousJobId))) throw new LineageError('lineage-corrupt');
  if (rec.changeImpact !== null && !isPlain(rec.changeImpact)) throw new LineageError('lineage-corrupt');
  if ((rec.previousJobId === null) !== (rec.changeImpact === null)) throw new LineageError('lineage-corrupt');
  if (rec.schema === LINEAGE_SCHEMA_V1) {
    if (rec.revision !== undefined) throw new LineageError('lineage-corrupt');
  } else {
    // A revision link must carry its sealed revision record; a fresh job carries none.
    if (!Object.hasOwn(rec, 'revision')) throw new LineageError('lineage-corrupt');
    if ((rec.previousJobId === null) !== (rec.revision === null)) throw new LineageError('lineage-corrupt');
    if (rec.revision !== null) {
      try {
        verifyRevisionRecord(rec.revision);
      } catch (e) {
        if (e instanceof RevisionError) throw new LineageError('lineage-corrupt');
        throw e;
      }
      if (rec.revision.previousJobId !== rec.previousJobId) throw new LineageError('lineage-corrupt');
    }
  }
  return rec;
}

/** Private, atomic, never-overwriting store of revision linkage and impact (one file per new job). */
function createFileLineage(directory) {
  const fileOf = (id) => join(directory, `${id}.json`);
  async function read(id) {
    let text;
    try {
      text = await readFile(fileOf(id), 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') return null;
      throw new LineageError('lineage-unreadable');
    }
    return verifyLineage(text, id);
  }
  async function create(id, record) {
    const sealed = sealLineage(record);
    const tmp = join(directory, `${id}.${randomUUID()}.tmp`);
    let linked = false;
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const fh = await open(tmp, 'wx', 0o600);
      try {
        await fh.writeFile(JSON.stringify(sealed), 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      try {
        await link(tmp, fileOf(id)); // atomic and exclusive: never overwrites a historical link
        linked = true;
      } catch (e) {
        if (!e || e.code !== 'EEXIST') throw e;
      }
    } catch {
      throw new LineageError('lineage-write-failed');
    } finally {
      await unlink(tmp).catch(() => {});
    }
    if (linked) return { created: true, record: sealed };
    const existing = await read(id);
    if (existing === null) throw new LineageError('lineage-write-failed');
    return { created: false, record: existing };
  }
  return { read, create };
}

/** In-memory lineage, one per engine instance (used only when no lineage directory is configured). */
const MEMORY_LINEAGE = new WeakMap();
function createMemoryLineage(engine) {
  let map = MEMORY_LINEAGE.get(engine);
  if (!map) {
    map = new Map();
    MEMORY_LINEAGE.set(engine, map);
  }
  return {
    async read(id) {
      const rec = map.get(id);
      return rec === undefined ? null : structuredClone(rec);
    },
    async create(id, record) {
      const existing = map.get(id);
      if (existing !== undefined) return { created: false, record: structuredClone(existing) };
      const sealed = sealLineage(record);
      map.set(id, sealed);
      return { created: true, record: structuredClone(sealed) };
    },
  };
}

// ------------------------------------------------------------------ revision impact

const unavailable = (reason) => ({ status: 'unavailable', reason });

/** The previous job's final stage task: the reconciliation, or the global reading of a baseline job. */
function selectPreviousFinal(oldJob) {
  const taskOf = (id) => oldJob.tasks.find((t) => t.id === id);
  const reconcile = taskOf('reconcile');
  if (reconcile !== undefined) return { task: reconcile, role: 'reconcile' };
  if (oldJob.strategy === 'baseline') {
    const global = taskOf('global');
    if (global === undefined) return { reason: 'previous-final-stage-not-complete' };
    return { task: global, role: 'global' };
  }
  return { reason: 'previous-final-stage-missing' };
}

/** Claim-graph dimension. { result } on success, otherwise { reason }. Independent of the task state. */
function previousClaimImpact(oldInput, record, role, dossier, hasContext, context) {
  if (!isObject(record) || record.role !== role || record.claimGraphValid !== true || !Array.isArray(record.claims)) {
    return { reason: 'previous-claim-graph-not-validated' };
  }
  if (record.claims.length === 0) return { reason: 'previous-claims-empty' };
  let graph;
  try {
    graph = buildClaimGraph(oldInput.dossier, record.claims, oldInput.context === undefined ? undefined : { context: oldInput.context });
  } catch {
    return { reason: 'previous-claim-graph-rebuild-failed' };
  }
  try {
    return { result: invalidateClaims(graph, dossier, hasContext ? { context } : undefined), graph };
  } catch {
    return { reason: 'change-impact-computation-failed' };
  }
}

/**
 * SM4a interpretation dimension, evaluated independently of the claim dimension (a previous final
 * stage with interpretations but no claims is still inspectable). Tracking is REBUILT from the
 * previous job's frozen input and the retained interpretations that pass structural validation again;
 * the stored tracking record is never trusted to bless anything. Structurally invalid entries and
 * entries whose upstream claims could not be evaluated are listed as unverifiable, never as unchanged.
 * Mechanical only: an unchanged id is not a statement that the interpretation is still right.
 */
function previousInterpretationImpact(oldInput, final, dossier, hasContext, context, staleClaimIds, sink) {
  const { task, role } = final;
  const state = task.state;
  const record = task.result;
  if (state !== 'completed' && state !== 'partial') return unavailable('previous-final-stage-not-complete');
  if (!isObject(record) || record.role !== role) return unavailable('previous-final-result-unreadable');
  if (record.interpretations === undefined) return unavailable('previous-interpretations-not-recorded');
  if (!Array.isArray(record.interpretations)) return unavailable('previous-interpretations-malformed');
  if (record.interpretationTracking === null) return unavailable('previous-interpretation-tracking-invalid');
  const stage = { taskId: task.id, role, state };
  const trackingSource = record.interpretationTracking === undefined ? 'rebuilt-legacy-record' : 'rebuilt-from-frozen-input';

  const knownClaimIds = new Set(
    (Array.isArray(record.claims) ? record.claims : []).filter((c) => isObject(c) && typeof c.id === 'string' && c.id !== '').map((c) => c.id),
  );
  let tracking;
  let checked;
  try {
    checked = validateInterpretations(oldInput.dossier, record.interpretations, { knownClaimIds, context: oldInput.context });
    const valid = checked.interpretations.filter((_, i) => checked.validation.items[i]?.structure === 'valid');
    tracking = trackInterpretations(oldInput.dossier, valid, oldInput.context === undefined ? undefined : { context: oldInput.context });
  } catch {
    return unavailable('previous-interpretation-tracking-rebuild-failed');
  }
  // K16.3: the same rebuilt tracking feeds the revision candidates (never stored here, never trusted from the record).
  if (sink !== undefined) {
    sink.tracking = tracking;
    sink.checked = checked;
  }
  let result;
  try {
    result = invalidateInterpretations(tracking, dossier, {
      ...(hasContext ? { context } : {}),
      staleClaimIds: staleClaimIds ?? [],
    });
  } catch {
    return unavailable('change-impact-computation-failed');
  }

  const claimIdsOf = new Map(tracking.items.map((it) => [it.interpretationId, it.claimIds]));
  const unverifiable = checked.validation.items
    .filter((it) => it.structure !== 'valid')
    .map((it) => ({ interpretationId: it.id, reason: 'previous-interpretation-structure-invalid' }));
  const unchanged = [];
  for (const id of result.unchangedInterpretationIds) {
    if (staleClaimIds === null && (claimIdsOf.get(id) ?? []).length > 0) {
      unverifiable.push({ interpretationId: id, reason: 'upstream-claim-impact-unavailable' });
    } else {
      unchanged.push(id);
    }
  }
  return {
    status: state === 'completed' ? 'available' : 'partial',
    previousStage: stage,
    trackingSource,
    upstreamClaimImpact: staleClaimIds === null ? 'unavailable' : 'evaluated',
    interpretationIds: checked.validation.items.map((it) => it.id),
    staleInterpretationIds: plainCopy(result.staleInterpretationIds),
    unchangedInterpretationIds: unchanged,
    unverifiableInterpretations: unverifiable,
    reasons: plainCopy(result.reasons),
    mechanicalOnly: true,
  };
}

/**
 * Change impact of a revised job against a previous job, with the ACTUAL S2 claim graph and (SM4a)
 * the interpretation tracking. The previous job's frozen input (validated dossier/context) and its
 * retained FINAL stage record are used: the reconciliation result when the strategy has one, otherwise
 * the global reading of a baseline job. Claims of different stages are never mixed (their ids may
 * collide). The two dimensions are evaluated independently: top-level status/staleClaimIds/... keep
 * the claim answer; `interpretations` carries the interpretation answer. Upstream claim staleness
 * propagates into interpretations when the claim graph is usable.
 * Mechanical only: an empty stale list is not a statement that anything is still true, and an
 * `unavailable` / `partial` dimension is never a verified empty unchanged list.
 */
async function computeChangeImpactDetailed(engine, previousJobId, dossier, hasContext, context) {
  const [oldInput, oldJob] = await Promise.all([engine.getInput(previousJobId), engine.get(previousJobId)]);
  const final = selectPreviousFinal(oldJob);
  const detail = { oldInput, oldJob, final };
  if (final.task === undefined) {
    return { impact: { ...unavailable(final.reason), previousJobId, interpretations: unavailable(final.reason) }, detail };
  }
  const graph = previousClaimImpact(oldInput, final.task.result, final.role, dossier, hasContext, context);
  const previousFinal = { taskId: final.task.id, role: final.role, state: final.task.state };
  if (graph.graph !== undefined) detail.graph = graph.graph;

  let claims;
  if (final.task.state !== 'completed') claims = unavailable('previous-final-stage-not-complete');
  else if (graph.result === undefined) claims = unavailable(graph.reason);
  else {
    claims = {
      status: 'available',
      previousJobId,
      staleClaimIds: plainCopy(graph.result.staleClaimIds),
      unchangedClaimIds: plainCopy(graph.result.unchangedClaimIds),
      reasons: plainCopy(graph.result.reasons),
    };
  }
  const interpretations = previousInterpretationImpact(
    oldInput,
    final,
    dossier,
    hasContext,
    context,
    graph.result === undefined ? null : [...graph.result.staleClaimIds],
    detail,
  );
  return { impact: { ...claims, previousJobId, previousFinal, interpretations }, detail };
}

// ------------------------------------------------------------------ production wiring

/**
 * Production engine: the real engine over the booked S8 provider. All of it is trusted server
 * configuration (config model, the shipped procedure files, private data folders). Built lazily on
 * the first review request; it makes no model call and touches no ledger.
 */
export async function buildProductionReviewEngine(cfg, { dataRoot, ledgerPath, rawDir, providerDeps, env = process.env } = {}) {
  const [{ createReviewEngine }, { createSemanticProvider }] = await Promise.all([import('./review-engine.mjs'), import('./semantic-provider.mjs')]);
  // Owner-only runtime data (POSIX): tighten what an earlier version left readable by other local users.
  // Only entries that are demonstrably ours are changed (runtime-data-layout.mjs); a custom data folder may be
  // shared, so nothing else in it is read, listed or chmod-ed. The folder itself is only chmod-ed when it is
  // our default location; nothing is deleted or moved.
  try { secureTree(dataRoot, { tightenRoot: resolve(dataRoot) === join(HERE, REVIEW_HTTP.dataDirName), layout: REVIEW_DATA_LAYOUT }); } catch { /* reported by /ready */ }
  const provider = await createSemanticProvider(withProviderLimits(cfg, env), {
    ...(providerDeps ?? {}),
    ...(ledgerPath !== undefined ? { ledgerPath } : {}),
    ...(rawDir !== undefined ? { rawDir } : {}),
  });
  return createReviewEngine({
    directory: join(dataRoot, 'jobs'),
    provider,
    procedureDirectory: join(HERE, 'procedures'),
    model: cfg.model,
    cacheDirectory: join(dataRoot, 'cache'),
  });
}

/**
 * Pre-dispatch readiness of the production provider. Pure reads: it never creates, repairs or moves
 * a ledger. Returns null when ready, or an HttpFailure-shaped refusal.
 */
function productionReadiness(cfg, { ledgerPath, readLedger }) {
  if (cfg.hasAnthropicKey !== true) {
    return { status: 503, error: 'provider-not-configured', message: msg('No hay una clave de proveedor configurada; no se inició nada.', 'No provider key is configured; nothing was started.') };
  }
  if (cfg.spendAuthorized !== true) {
    return { status: 503, error: 'spend-not-authorized', message: msg('El gasto de pago no está autorizado; no se inició nada.', 'Paid invocation is not authorized; nothing was started.') };
  }
  if (parseSpendCeilingUsd(cfg.spendCeilingUsd) === null) {
    return { status: 503, error: 'spend-ceiling-not-configured', message: msg('El servidor no tiene un tope de gasto válido; no se inició nada.', 'The server has no valid spend ceiling; nothing was started.') };
  }
  if (typeof readLedger !== 'function' || readLedger(ledgerPath) === null) {
    return { status: 503, error: 'ledger-unreadable', message: msg('El registro de gasto no existe o no se puede leer; no se inició nada.', 'The spend ledger is missing or unreadable; nothing was started.') };
  }
  return null;
}

// ------------------------------------------------------------------ the handler

/**
 * @param {object} cfg trusted server configuration (never a request value)
 * @param {object} [options]
 *   reviewEngineFactory  async ({cfg}) => engine. When given it is authoritative (tests inject the real
 *                        engine over a fake provider); when absent the production engine is built lazily.
 *   reviewReadiness      optional async () => null | {status,error,message} checked before a run/resume
 *                        dispatches. Production default: key, spend authorization, ceiling, readable ledger.
 *   reviewDataDir        private runtime root for production (jobs/, cache/, lineage/).
 *   reviewLineageDir     explicit lineage folder (otherwise: production => <dataRoot>/lineage, injected
 *                        engine => in memory per engine instance).
 *   ledgerPath, rawDir, providerDeps, readLedger, log   shared accounting seams passed through unchanged.
 */
export function createReviewHttp(cfg, options = {}) {
  const log = typeof options.log === 'function' ? options.log : () => {};
  const injected = typeof options.reviewEngineFactory === 'function';
  const dataRoot = options.reviewDataDir ?? cfg.reviewDataDir ?? join(HERE, REVIEW_HTTP.dataDirName);

  let enginePromise = null;
  const getEngine = () => {
    if (enginePromise === null) {
      enginePromise = (async () => {
        const engine = injected
          ? await options.reviewEngineFactory({ cfg })
          : await buildProductionReviewEngine(cfg, { dataRoot, ledgerPath: options.ledgerPath, rawDir: options.rawDir, providerDeps: options.providerDeps });
        if (!engine || typeof engine.create !== 'function' || typeof engine.get !== 'function') throw new Error('invalid-engine');
        return engine;
      })().catch((e) => {
        enginePromise = null;
        // Construction failures are reported as a controlled 503 without detail.
        log({ event: 'review-engine-unavailable', name: (e && e.name) || 'Error', code: safeCode(e) });
        throw new LineageError('engine-unavailable');
      });
    }
    return enginePromise;
  };

  const lineageFor = (engine) => {
    const directory = options.reviewLineageDir ?? (injected ? null : join(dataRoot, 'lineage'));
    return directory === null ? createMemoryLineage(engine) : createFileLineage(directory);
  };

  const readiness = typeof options.reviewReadiness === 'function'
    ? options.reviewReadiness
    : injected
      ? null
      : () => productionReadiness(cfg, { ledgerPath: options.ledgerPath, readLedger: options.readLedger });

  /** jobId -> { action, startedAt, promise } for runs started by THIS process through this layer. */
  const runs = new Map();
  /** jobId -> { action, code, at } of the last background failure (codes only). */
  const diagnostics = new Map();

  function noteFailure(id, action, e) {
    const code = safeCode(e);
    diagnostics.set(id, { action, code, at: new Date().toISOString() });
    if (diagnostics.size > MAX_DIAGNOSTICS) diagnostics.delete(diagnostics.keys().next().value);
    log({ event: 'review-run-failed', jobId: id, action, code });
  }

  function activeOf(id, job) {
    const entry = runs.get(id);
    const diag = diagnostics.get(id);
    return {
      scheduler: entry !== undefined,
      schedulerScope: 'this-process',
      action: entry ? entry.action : null,
      since: entry ? entry.startedAt : null,
      runningTaskIds: job.tasks.filter((t) => t.state === 'running').map((t) => t.id),
      cancelRequested: job.cancelRequested === true,
      ...(diag ? { lastFailure: { ...diag } } : {}),
    };
  }

  function publicInput(input) {
    const out = {
      id: input.id,
      identity: input.identity,
      strategy: input.strategy,
      dossier: {
        identity: input.dossier.identity,
        documents: input.dossier.documents.map((d) => ({
          id: d.id,
          title: d.title,
          text: d.text,
          version: d.version,
          hash: d.hash,
          length: d.length,
          ...(d.provenance !== undefined ? { provenance: d.provenance } : {}),
          // The record without its bytes. The bytes stay in the durable job input on the server.
          ...(d.media !== undefined
            ? {
                media: publicMedia(d.media),
                // SM5b: how a stage result may cite this original (identities only, never bytes). What the host
                // checks is stated in each retained `visualEvidence` record, not assumed from this descriptor.
                pageEvidence: {
                  policy: VISUAL_EVIDENCE_POLICY,
                  referenceKind: PAGE_EVIDENCE_KIND,
                  documentId: d.id,
                  version: d.version,
                  hash: d.hash,
                  mediaIdentity: d.media.identity,
                  bytesSha256: d.media.bytesSha256,
                  pageCount: d.media.pageCount,
                  pageMetadata: 'client-extracted; page count lower-bounded by a server raw-object scan; not a full independent PDF parse',
                },
              }
            : {}),
        })),
      },
    };
    if (input.context !== undefined) out.context = input.context;
    return out;
  }

  async function envelope(engine, id, lineage) {
    const [job, input] = await Promise.all([engine.get(id), engine.getInput(id)]);
    const stored = await lineage.read(id);
    const body = { job, input: publicInput(input), active: activeOf(id, job), revision: publicRevision(stored) };
    if (stored && stored.changeImpact) body.changeImpact = stored.changeImpact;
    // K16.4a: read-only check that the committed record, its plan identity, this job and the plan frozen in the
    // job agree. Only for a record that declares an execution plan; never schedules or infers anything.
    if (stored && isObject(stored.revision) && stored.revision.status === 'recorded' && isObject(stored.revision.executionPlan)) {
      body.revisionRelation = verifyExecutionRelation(stored.revision, job);
    }
    return body;
  }

  // ---- route actions

  async function createJob(res, body, ownerScope, recover = false) {
    // recover: false | 'probe' | 'repair' (see trustedRecovery)
    const req = validateCreate(body);
    if (recover && req.previousJobId !== undefined) throw new HttpFailure(400, 'invalid-recovery');
    const engine = await getEngine();
    const lineage = lineageFor(engine);

    // Read-only, before anything is created: a missing/corrupt previous job fails the request.
    let impact = null;
    let detail = null;
    if (req.previousJobId !== undefined) {
      try {
        ({ impact, detail } = await computeChangeImpactDetailed(engine, req.previousJobId, req.dossier, req.hasContext, req.context));
      } catch (e) {
        if (e && e.name === 'ReviewJobError' && e.code === 'job-not-found') throw new HttpFailure(404, 'previous-job-not-found');
        // A corrupt/unreadable previous job is an explicit failure of this request; nothing is created.
        const [status, failed] = failureBody(e);
        throw new HttpFailure(status, 'previous-job-unavailable', { cause: failed.error });
      }
    }

    // K16.4a: the acyclic execution plan is computed BEFORE the job exists (it contains no current job id and
    // no sealed-record digest) and frozen into the job identity, so a conflicting lineage can never attach to
    // the same reusable execution. No plan (nothing evaluable, or an engine without producerIdentity) means an
    // ordinary fresh job, exactly as before; the lineage record then states why reuse is unavailable.
    let plan = null;
    if (req.previousJobId !== undefined && impact !== null && typeof engine.producerIdentity === 'function') {
      try {
        const producer = await engine.producerIdentity(req.strategy);
        const built = buildExecutionPlan({
          previousJobId: req.previousJobId,
          previousJob: detail.oldJob,
          previousInput: detail.oldInput,
          impact,
          detail,
          producer,
          current: { dossier: req.dossier, hasContext: req.hasContext, context: req.context },
        });
        if (built && built.status === 'recorded') plan = built;
      } catch {
        plan = null;
      }
    }

    const input = { dossier: req.dossier, strategy: req.strategy };
    if (req.hasContext) input.context = req.context;
    if (plan !== null) input.revision = plan;
    if (ownerScope !== undefined) input.ownerScope = ownerScope;
    // A plan-bound job has its own identity (the plan is part of it); an ordinary job may already exist (same
    // input, other or no lineage). The private lineage commit below is the single atomic decision about origin.
    // Recovery attaches only to a job that is already stored; otherwise nothing is created and the caller learns
    // that no committed request exists (its normal admission rules then apply).
    const created = recover ? await engine.attach(input) : await engine.create(input);
    if (created === null) throw new HttpFailure(404, 'no-committed-request');
    const id = created.id;

    if (req.previousJobId === id) throw new HttpFailure(409, 'lineage-conflict', { jobId: id, reason: 'self-link' });

    // K16.3: the revision candidates / reuse decision for THIS explicit link. Pure; built from the snapshot
    // of the previous job read above and the current job's identities. A build failure is committed as an
    // explicit unavailable record, never as candidates and never silently as "nothing to reuse".
    let revision = null;
    if (req.previousJobId !== undefined) {
      try {
        revision = buildRevisionRecord({
          previousJobId: req.previousJobId,
          previousJob: detail.oldJob,
          previousInput: detail.oldInput,
          impact,
          detail,
          currentJob: created,
          current: { dossier: req.dossier, hasContext: req.hasContext, context: req.context },
        });
      } catch {
        revision = unavailableRevisionRecord({ previousJobId: req.previousJobId, reason: 'revision-build-failed' });
      }
      // Final relation (distinct from record integrity): the sealed record, the plan identity recomputed from
      // its own contents, THIS job and the plan frozen in the job must all agree. A plan-bound job never gets
      // a committed record that names another plan.
      if (plan !== null && revision.status === 'recorded') {
        const relation = verifyExecutionRelation(revision, created);
        if (relation.status !== 'verified') {
          throw new HttpFailure(409, 'lineage-conflict', { jobId: id, reason: 'execution-plan-relation-failed', relation: relation.status });
        }
      }
    }

    const existing = await lineage.read(id);
    if (recover === 'probe' && !existing) {
      // Read-only answer: the committed job exists but its lineage record does not. Nothing is written here.
      return send(res, 200, await envelope(engine, id, lineage), { 'x-ht-recover-needs': 'lineage' });
    }
    let status;
    let record;
    if (existing) {
      record = existing;
      status = 200;
    } else {
      // A job that is still pristine (never run, nothing retained) and has no linkage yet is new to this API.
      const pristine = created.revision === 1 && created.tasks.every((t) => t.state === 'queued') && !created.cancelRequested;
      // One exclusive write commits origin, impact and revision candidates together. If it fails the request
      // fails explicitly (lineage-write-failed); the job already exists but has NO committed candidates, and
      // its envelope says so (`revision.status: 'not-committed'`).
      const written = await lineage.create(id, {
        schema: LINEAGE_SCHEMA,
        jobId: id,
        createdAt: new Date().toISOString(),
        previousJobId: req.previousJobId ?? null,
        changeImpact: req.previousJobId === undefined ? null : impact,
        revision,
      });
      record = written.record;
      status = written.created && pristine ? 201 : 200;
    }
    // Conflicting linkage never overwrites history. A request without a previousJobId simply attaches and
    // never erases or replaces an existing linked record.
    if (req.previousJobId !== undefined) {
      if (record.previousJobId !== req.previousJobId) {
        throw new HttpFailure(409, 'lineage-conflict', { jobId: id, existingPreviousJobId: record.previousJobId, reason: 'different-previous-job' });
      }
      // Same previous job but a different reuse plan (another retained final result, producer or candidate
      // set) than the one already committed: the committed plan is never replaced or mixed. Two records that
      // both name an execution plan compare by PLAN identity (the previous job's later state changes do not
      // matter and a plan-bound job cannot even reach this branch with another plan); otherwise by digest.
      if (isObject(record.revision) && isObject(revision)) {
        const a = record.revision;
        const planned = isObject(a.executionPlan) && isObject(revision.executionPlan);
        const same = planned ? a.executionPlan.identity === revision.executionPlan.identity : a.digest === revision.digest;
        if (!same) {
          throw new HttpFailure(409, 'lineage-conflict', {
            jobId: id,
            existingPreviousJobId: record.previousJobId,
            reason: 'different-reuse-plan',
            existingRevisionDigest: a.digest,
          });
        }
      }
    }
    send(res, status, await envelope(engine, id, lineage));
  }

  async function readJob(res, id) {
    const engine = await getEngine();
    send(res, 200, await envelope(engine, id, lineageFor(engine)));
  }

  /**
   * SM5c. Read-only: returns the retained original PDF bytes of source `index` of the job. It reads the
   * durable frozen input only; it never schedules, runs, resumes or calls a provider. The bytes are
   * re-hashed against the recorded SHA-256 and length before they leave; a damaged record is an explicit
   * error, never "some other file".
   */
  async function readOriginal(res, id, index) {
    const engine = await getEngine();
    const input = await engine.getInput(id); // missing / corrupt: explicit error
    const doc = input.dossier.documents[index];
    if (doc === undefined) throw new HttpFailure(404, 'source-not-found');
    const media = doc.media;
    if (media === undefined || media === null || typeof media.dataBase64 !== 'string') throw new HttpFailure(404, 'original-not-available');
    const bytes = Buffer.from(media.dataBase64, 'base64');
    if (bytes.length !== media.byteLength || sha256(bytes) !== media.bytesSha256) throw new HttpFailure(500, 'original-corrupt');
    sendBytes(res, bytes);
  }

  /**
   * K16.4b host gate for run/resume. Applies only to a job whose frozen tasks carry a revision execution plan.
   * Requires: a readable, checksum-verified lineage record; a recorded revision that names a plan and the same
   * previous job as the frozen plan; and verifyExecutionRelation === 'verified' (record digest, plan identity
   * recomputed from the record, this job's id/identity, and the plan frozen in the job). Anything else refuses
   * explicitly before scheduling, with no provider call and no fallback to a fresh review. Reads only.
   */
  async function requireCommittedLineage(lineage, id, job) {
    const bound = Array.isArray(job.tasks) ? job.tasks.find((t) => t.id === REVISION_TASK_ID && t.kind === 'revision') : undefined;
    if (bound === undefined) return;
    const refuse = (error, reason, extra = {}) => {
      log({ event: 'review-run-refused', jobId: id, error, reason });
      return new HttpFailure(409, error, { jobId: id, reason, ...extra });
    };
    let stored;
    try {
      stored = await lineage.read(id); // LineageError lineage-corrupt / lineage-unreadable propagate as explicit refusals
    } catch (e) {
      if (e instanceof LineageError) throw e;
      throw new LineageError('lineage-unreadable');
    }
    if (stored === null || stored === undefined) throw refuse('revision-lineage-not-committed', 'no-lineage-record');
    const rev = stored.revision;
    if (!isObject(rev) || rev.status !== 'recorded' || !isObject(rev.executionPlan)) throw refuse('revision-lineage-mismatch', 'record-has-no-execution-plan');
    const frozen = isObject(bound.payload) && isObject(bound.payload.plan) ? bound.payload.plan : null;
    if (frozen === null || stored.previousJobId !== frozen.previousJobId || rev.previousJobId !== frozen.previousJobId) {
      throw refuse('revision-lineage-mismatch', 'previous-job-differs');
    }
    const relation = verifyExecutionRelation(rev, job);
    if (relation.status !== 'verified') throw refuse('revision-lineage-mismatch', 'execution-relation-not-verified', { relation: relation.status });
  }

  async function startJob(res, id, action) {
    const engine = await getEngine();
    const lineage = lineageFor(engine);
    const job = await engine.get(id); // missing / corrupt: explicit error, never a new job
    if (job.procedures && job.procedures.status !== 'verified') {
      throw new HttpFailure(409, 'procedure-snapshot-unavailable', { code: job.procedures.code });
    }
    // K16.4b: a plan-bound job (frozen `revision` task) never schedules any work, and never reaches the provider
    // readiness or a dispatch, before the host has read its committed private lineage record and verified the
    // execution relation. Joining a scheduler already running in this process is not a new start. Cancel is a
    // different route and is never gated. Nothing here is a public flag or a request value.
    if (!runs.has(id)) await requireCommittedLineage(lineage, id, job);
    const dispatchable = job.tasks.some((t) => t.state === 'queued');
    if (!runs.has(id) && readiness !== null && dispatchable) {
      const refusal = await readiness();
      if (refusal) throw new HttpFailure(refusal.status, refusal.error, refusal.message ? { message: refusal.message } : {});
    }
    // Check and register in one synchronous step: overlapping starts join, never a second dispatch.
    let started = null;
    if (!runs.has(id)) {
      const entry = { action, startedAt: new Date().toISOString(), promise: null };
      runs.set(id, entry);
      diagnostics.delete(id);
      entry.promise = (async () => {
        try {
          await engine[action](id);
        } catch (e) {
          noteFailure(id, action, e);
        } finally {
          runs.delete(id);
        }
      })();
      started = entry;
    }
    // Nothing is queued (e.g. resume of an outcome-unknown job): the scheduler only reconciles
    // locally and dispatches nothing, so its settled state is returned instead of a transient one.
    if (started !== null && !dispatchable) await started.promise;
    // The background work is independent of this HTTP exchange: a client disconnect never cancels it.
    send(res, 202, await envelope(engine, id, lineage));
  }

  async function cancelJob(res, id) {
    const engine = await getEngine();
    const lineage = lineageFor(engine);
    await engine.get(id); // missing / corrupt: explicit error
    const cancelled = await engine.cancel(id); // only this action propagates the signal and records intent
    // From here the cancellation IS applied. Building the review view is a separate, read-only step that can fail
    // on its own (for example a damaged private lineage record). That failure must not be reported as a failed
    // cancellation: the answer says the cancellation was applied and, separately, which part could not be read.
    // Nothing is fabricated for the missing part and the cancellation is never blocked by it.
    let body;
    try {
      body = await envelope(engine, id, lineage);
    } catch (e) {
      const [, failed] = failureBody(e);
      const part = e && e.name === 'LineageError' ? 'lineage' : e && (e.name === 'ReviewJobError' || e.name === 'ReviewEngineError') ? 'job-record' : 'unknown';
      log({ event: 'review-cancel-view-unavailable', jobId: id, part, code: safeCode(e) });
      send(res, 200, {
        cancel: {
          schema: 'ht-cancel-ack/1',
          applied: true,
          jobId: id,
          cancelRequested: !(cancelled && cancelled.cancelRequested === false),
          ...(cancelled && typeof cancelled.state === 'string' ? { jobState: cancelled.state } : {}),
        },
        envelope: {
          available: false,
          part,
          error: failed.error,
          message: msg(
            'La cancelación quedó registrada, pero el servidor no pudo armar la vista de la revisión después. No se inventó ningún resultado.',
            'The cancellation was recorded, but the server could not build the review view afterwards. No result was invented.',
          ),
        },
      });
      return;
    }
    send(res, 200, body);
  }

  // ---- entry point

  /**
   * Handles a request whose raw (query-stripped) path is `pathname`. Returns false when the path is
   * not a review route (the caller then answers it exactly as before), true when it responded.
   */
  async function handle(req, res, { pathname, origin = null, originAllowed = false } = {}) {
    const route = matchReviewRoute(pathname);
    if (route === null) return false;
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const method = req.method;

      if (method === 'OPTIONS') {
        // Only known routes get here. A preflight for a method the route does not offer is refused
        // and carries no CORS allowance.
        const asked = typeof req.headers?.['access-control-request-method'] === 'string' ? req.headers['access-control-request-method'].toUpperCase() : null;
        if (asked !== null && !route.methods.includes(asked)) {
          for (const h of ['Access-Control-Allow-Origin', 'Access-Control-Allow-Methods', 'Access-Control-Allow-Headers']) res.removeHeader(h);
          send(res, 405, { error: 'method-not-allowed' }, { allow: [...route.methods, 'OPTIONS'].join(', ') });
          return true;
        }
        if (originAllowed) res.setHeader('Access-Control-Allow-Methods', [...route.methods, 'OPTIONS'].join(', '));
        res.writeHead(204);
        res.end();
        return true;
      }
      if (!route.methods.includes(method)) {
        send(res, 405, { error: 'method-not-allowed' }, { allow: [...route.methods, 'OPTIONS'].join(', ') });
        return true;
      }
      if (originAllowed) res.setHeader('Access-Control-Allow-Methods', [...route.methods, 'OPTIONS'].join(', '));
      // Same rule as the legacy route, for GET as well: an Origin that is not listed never reads or starts anything.
      if (origin !== null && !originAllowed) {
        log({ event: 'reject', reason: 'origin-not-allowed', route: route.kind });
        send(res, 403, { error: 'origin-not-allowed', message: msg('Origen no permitido.', 'Origin not allowed.') });
        return true;
      }

      if (method === 'GET') {
        if (typeof req.resume === 'function') req.resume();
        if (route.kind === 'original') await readOriginal(res, route.id, route.index);
        else await readJob(res, route.id);
        return true;
      }

      const contentType = String((req.headers && req.headers['content-type']) || '').split(';')[0].trim().toLowerCase();
      if (contentType !== 'application/json') {
        send(res, 415, { error: 'unsupported-media-type', message: msg('El cuerpo debe ser application/json.', 'The body must be application/json.') });
        return true;
      }
      const got = await readBody(req, REVIEW_HTTP.maxBodyBytes);
      if (got.aborted) return true;
      if (got.tooBig) {
        log({ event: 'reject', reason: 'payload-too-large', route: route.kind });
        send(res, 413, { error: 'payload-too-large', maxBytes: REVIEW_HTTP.maxBodyBytes }, { connection: 'close' });
        return true;
      }
      const body = parseJsonObject(got.buffer);

      if (route.kind === 'create') {
        const scope = trustedOwnerScope(req);
        await createJob(res, body, scope, trustedRecovery(req, scope));
      } else {
        if (Object.keys(body).length !== 0) throw new HttpFailure(400, 'unexpected-body-fields');
        if (route.kind === 'cancel') await cancelJob(res, route.id);
        else await startJob(res, route.id, route.kind);
      }
      return true;
    } catch (e) {
      const [status, body] = failureBody(e);
      if (status >= 500) log({ event: 'review-http-error', route: route.kind, name: (e && e.name) || 'Error', code: safeCode(e) });
      send(res, status, body);
      return true;
    }
  }

  return { handle, matchReviewRoute };
}
