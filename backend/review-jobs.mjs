// Durable review jobs kernel (K15 S3).
//
// File-backed, dependency-free (node built-ins + ./source-dossier.mjs). No HTTP,
// no provider, no environment access. The worker is injected; this module never
// calls a model. Task graphs are sequential (one task at a time per job).
//
// Layout in `directory` (callers must not depend on it):
//   <id>.json    sealed job record (checksum + identity verified on every read)
//   <id>.cancel  cancel marker (cross-process; the only thing cancel writes)
//   <id>.lock    run lock {pid, token}; held only by the scheduler
//
// Only the lock holder rewrites a record after creation, so there is no
// read-modify-write race between cancel and the scheduler.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, link, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createDossier } from './source-dossier.mjs';

const SCHEMA = 'ht-review-job/1';
const ID_RE = /^rj_[0-9a-f]{32}$/;
const SIDE_EFFECTS = new Set(['local', 'provider']);
const STORED_STATES = new Set(['queued', 'running', 'completed', 'partial', 'failed', 'outcome-unknown']);

/** Runs in this process, shared by every service instance of this module. */
const activeRuns = new Map();

export class ReviewJobError extends Error {
  constructor(code, message, options) {
    super(message, options && options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'ReviewJobError';
    this.code = code;
  }
}

// ---------------------------------------------------------------- helpers

const sha256Hex = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  const p = Object.getPrototypeOf(v);
  return p === Object.prototype || p === null;
}
const isNonEmptyString = (v) => typeof v === 'string' && v.length > 0;

/** Canonical JSON (sorted keys). Throws TypeError when the value is not JSON-safe. */
function canon(v, path = 'value') {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new TypeError(`${path}: non-finite number is not JSON-safe`);
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x, i) => canon(x, `${path}[${i}]`)).join(',')}]`;
  if (isPlainObject(v)) {
    const keys = Object.keys(v).sort();
    return `{${keys
      .map((k) => {
        if (k === '__proto__') throw new TypeError(`${path}: forbidden key __proto__`);
        return `${JSON.stringify(k)}:${canon(v[k], `${path}.${k}`)}`;
      })
      .join(',')}}`;
  }
  throw new TypeError(`${path}: value is not JSON-safe`);
}

function deepFreeze(v) {
  if (v !== null && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}
const jsonCopy = (v) => JSON.parse(canon(v));
const frozenCopy = (v) => deepFreeze(jsonCopy(v));

function errorInfo(err, outcomeKnown) {
  const message = String(err && err.message !== undefined ? err.message : err).slice(0, 2000);
  const code = err && typeof err.code === 'string' ? err.code : 'worker-error';
  return { code, message, outcomeKnown };
}

/** JSON-safe partial output attached to a thrown error (`partialOutput`), or undefined. */
function partialOutputOf(err) {
  if (!err || typeof err !== 'object' || err.partialOutput === undefined) return undefined;
  try {
    return jsonCopy(err.partialOutput);
  } catch {
    return undefined;
  }
}

// ------------------------------------------------------------ task graphs

function normalizeTasks(list, where) {
  if (!Array.isArray(list)) throw new ReviewJobError('invalid-task-graph', `${where} must be an array`);
  return list.map((raw, i) => {
    const at = `${where}[${i}]`;
    if (!isPlainObject(raw)) throw new ReviewJobError('invalid-task-graph', `${at}: task must be an object`);
    if (!isNonEmptyString(raw.id)) throw new ReviewJobError('invalid-task-graph', `${at}: id must be a non-empty string`);
    if (!isNonEmptyString(raw.kind)) throw new ReviewJobError('invalid-task-graph', `${at}: kind must be a non-empty string`);
    if (!SIDE_EFFECTS.has(raw.sideEffect)) {
      throw new ReviewJobError('invalid-task-graph', `${at}: sideEffect must be 'local' or 'provider'`);
    }
    const dependsOn = raw.dependsOn === undefined ? [] : raw.dependsOn;
    if (!Array.isArray(dependsOn) || !dependsOn.every(isNonEmptyString)) {
      throw new ReviewJobError('invalid-task-graph', `${at}: dependsOn must be an array of non-empty task ids`);
    }
    const def = { id: raw.id, kind: raw.kind, dependsOn: [...dependsOn], sideEffect: raw.sideEffect };
    if (raw.payload !== undefined) {
      try {
        def.payload = jsonCopy(raw.payload);
      } catch (e) {
        throw new ReviewJobError('invalid-task-graph', `${at}: payload ${e.message}`, { cause: e });
      }
    }
    return def;
  });
}

/** Rejects duplicate ids, duplicate/self/missing dependencies and cycles. */
function validateGraph(defs) {
  const ids = new Set();
  for (const t of defs) {
    if (ids.has(t.id)) throw new ReviewJobError('invalid-task-graph', `duplicate task id ${JSON.stringify(t.id)}`);
    ids.add(t.id);
  }
  for (const t of defs) {
    const seen = new Set();
    for (const d of t.dependsOn) {
      if (seen.has(d)) {
        throw new ReviewJobError('invalid-task-graph', `task ${JSON.stringify(t.id)} lists dependency ${JSON.stringify(d)} twice`);
      }
      seen.add(d);
      if (d === t.id) throw new ReviewJobError('invalid-task-graph', `task ${JSON.stringify(t.id)} depends on itself (cycle)`);
      if (!ids.has(d)) {
        throw new ReviewJobError('invalid-task-graph', `task ${JSON.stringify(t.id)} depends on unknown task ${JSON.stringify(d)}`);
      }
    }
  }
  const byId = new Map(defs.map((t) => [t.id, t]));
  const color = new Map();
  const visit = (id) => {
    color.set(id, 1);
    for (const d of byId.get(id).dependsOn) {
      const c = color.get(d);
      if (c === 1) throw new ReviewJobError('invalid-task-graph', `dependency cycle through ${JSON.stringify(d)}`);
      if (c === undefined) visit(d);
    }
    color.set(id, 2);
  };
  for (const t of defs) if (color.get(t.id) === undefined) visit(t.id);
}

// ---------------------------------------------------------------- identity

function documentRecord(doc) {
  const d = { id: doc.id, title: doc.title, text: doc.text, version: doc.version, hash: doc.hash, length: doc.length };
  if (doc.provenance !== undefined) d.provenance = jsonCopy(doc.provenance);
  // Original visual bytes (SM5a): retained with the frozen input so a resumed job supplies the same bytes.
  if (doc.media !== undefined) d.media = jsonCopy(doc.media);
  return d;
}

/** Rebuild a dossier from plain documents and require every retained hash to match. */
function rehydrateDossier(documents) {
  const dossier = createDossier({
    documents: documents.map((d) => {
      const x = { id: d.id, title: d.title, text: d.text, version: d.version };
      if (d.provenance !== undefined) x.provenance = d.provenance;
      if (d.media !== undefined) x.media = d.media;
      return x;
    }),
  });
  documents.forEach((d, i) => {
    const r = dossier.documents[i];
    if (r.hash !== d.hash || r.length !== d.length || r.version !== d.version) {
      throw new ReviewJobError('record-corrupt', `retained source ${JSON.stringify(d.id)} does not match its recorded hash`);
    }
    if ((r.media === undefined ? null : r.media.identity) !== (d.media === undefined ? null : d.media.identity)) {
      throw new ReviewJobError('record-corrupt', `retained original visual evidence of ${JSON.stringify(d.id)} does not match its recorded identity`);
    }
  });
  return dossier;
}

// Optional opaque owner scope (64 hex, derived by a trusted gateway). It only separates job identities; it is
// never part of a view, an exposed input, a prompt, provenance or an event. Absent => identity unchanged.
const OWNER_SCOPE_RE = /^[0-9a-f]{64}$/;

function identityOf(input) {
  const parts = {
    ...(input.ownerScope === undefined ? {} : { ownerScope: input.ownerScope }),
    // A document without original visual bytes keeps its previous tuple exactly (older jobs keep their ids).
    dossier: input.documents.map((d) => [
      d.id, d.title, d.version, d.hash, d.length, d.provenance === undefined ? null : d.provenance,
      ...(d.media === undefined ? [] : [d.media.identity]),
    ]),
    context: input.context === undefined ? ['absent'] : ['present', input.context],
    model: input.model === undefined ? ['absent'] : ['present', input.model],
    strategy: input.strategy,
    procedureVersion: input.procedureVersion,
    tasks: [...input.tasks]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((t) => ({ ...t, dependsOn: [...t.dependsOn].sort() })),
  };
  return sha256Hex(canon([SCHEMA, parts]));
}
const idOf = (identity) => `rj_${identity.slice(0, 32)}`;

function normalizeCreateInput(raw) {
  if (!isPlainObject(raw)) throw new ReviewJobError('invalid-input', 'create requires an input object');
  if (raw.dossier === null || typeof raw.dossier !== 'object' || !Array.isArray(raw.dossier.documents)) {
    throw new ReviewJobError('invalid-input', 'input.dossier must be a dossier created by createDossier');
  }
  let dossier;
  try {
    dossier = rehydrateDossier(raw.dossier.documents.map(documentRecord));
  } catch (e) {
    throw new ReviewJobError('invalid-input', `input.dossier is not a valid dossier: ${e.message}`, { cause: e });
  }
  if (dossier.identity !== raw.dossier.identity) {
    throw new ReviewJobError('invalid-input', 'input.dossier identity does not match its documents');
  }
  if (!isNonEmptyString(raw.strategy)) throw new ReviewJobError('invalid-input', 'input.strategy must be a non-empty string');
  if (!isNonEmptyString(raw.procedureVersion)) {
    throw new ReviewJobError('invalid-input', 'input.procedureVersion must be a non-empty string');
  }
  const input = {
    documents: dossier.documents.map(documentRecord),
    strategy: raw.strategy,
    procedureVersion: raw.procedureVersion,
    tasks: normalizeTasks(raw.tasks, 'input.tasks'),
  };
  if (input.tasks.length === 0) throw new ReviewJobError('invalid-input', 'input.tasks must not be empty');
  validateGraph(input.tasks);
  if (raw.ownerScope !== undefined) {
    if (typeof raw.ownerScope !== 'string' || !OWNER_SCOPE_RE.test(raw.ownerScope)) {
      throw new ReviewJobError('invalid-input', 'input.ownerScope must be an opaque 64-character hex scope');
    }
    input.ownerScope = raw.ownerScope;
  }
  try {
    if (raw.context !== undefined) input.context = jsonCopy(raw.context);
    if (raw.model !== undefined) input.model = jsonCopy(raw.model);
  } catch (e) {
    throw new ReviewJobError('invalid-input', `input.context/model ${e.message}`, { cause: e });
  }
  return input;
}

// ---------------------------------------------------------------- records

function seal(body) {
  const { checksum: _drop, ...rest } = body;
  return { ...rest, checksum: sha256Hex(canon(rest)) };
}

function newRecord(input) {
  const identity = identityOf(input);
  return seal({
    schema: SCHEMA,
    id: idOf(identity),
    identity,
    revision: 1,
    input,
    tasks: input.tasks.map((t) => ({ ...t, state: 'queued' })),
  });
}

/** Verify a parsed record against its file id; returns { record, dossier }. */
function verifyRecord(record, id) {
  const bad = (why) => new ReviewJobError('record-corrupt', `job record ${id} is corrupt: ${why}`);
  if (!isPlainObject(record) || record.schema !== SCHEMA) throw bad('unknown schema');
  let expected;
  try {
    const { checksum, ...rest } = record;
    expected = sha256Hex(canon(rest));
    if (checksum !== expected) throw bad('checksum mismatch');
  } catch (e) {
    throw e instanceof ReviewJobError ? e : bad(e.message);
  }
  if (record.id !== id) throw bad('id does not match file');
  const input = record.input;
  if (!isPlainObject(input) || !Array.isArray(input.documents) || !Array.isArray(input.tasks)) throw bad('input malformed');
  let dossier;
  try {
    dossier = rehydrateDossier(input.documents);
  } catch (e) {
    throw e instanceof ReviewJobError ? e : bad(e.message);
  }
  if (input.ownerScope !== undefined && (typeof input.ownerScope !== 'string' || !OWNER_SCOPE_RE.test(input.ownerScope))) {
    throw bad('owner scope malformed');
  }
  if (identityOf(input) !== record.identity || idOf(record.identity) !== id) throw bad('identity does not match retained inputs');
  if (!Array.isArray(record.tasks)) throw bad('tasks malformed');
  try {
    validateGraph(record.tasks);
  } catch (e) {
    throw bad(e.message);
  }
  const have = new Set(record.tasks.map((t) => t.id));
  for (const t of input.tasks) if (!have.has(t.id)) throw bad(`initial task ${JSON.stringify(t.id)} missing`);
  for (const t of record.tasks) {
    if (!STORED_STATES.has(t.state)) throw bad(`task ${JSON.stringify(t.id)} has unknown state`);
    if ((t.state === 'completed' || t.state === 'partial') && !('result' in t)) throw bad(`task ${JSON.stringify(t.id)} lost its result`);
  }
  return { record, dossier };
}

// ----------------------------------------------------------------- views

const satisfied = (t) => t.state === 'completed' || t.state === 'partial';

function buildView(record, { live, cancelRequested }) {
  const byId = new Map(record.tasks.map((t) => [t.id, t]));
  const tasks = record.tasks.map((t) => {
    let state = t.state;
    let interrupted = false;
    if (state === 'running' && !live) {
      if (t.sideEffect === 'provider') state = 'outcome-unknown';
      else {
        state = 'queued';
        interrupted = true;
      }
    }
    const blockedBy = t.dependsOn.filter((d) => !satisfied(byId.get(d)));
    if (state === 'queued' && cancelRequested) state = 'cancelled';
    const v = { id: t.id, kind: t.kind, dependsOn: t.dependsOn, sideEffect: t.sideEffect, state };
    if (t.payload !== undefined) v.payload = t.payload;
    if ('result' in t) v.result = t.result;
    if ('partialResult' in t) v.partialResult = t.partialResult;
    if (t.error !== undefined) v.error = t.error;
    else if (state === 'outcome-unknown' && t.state === 'running') {
      v.error = { code: 'interrupted-before-retention', message: 'The run stopped before this provider task result was retained; the provider may have completed it.', outcomeKnown: false };
    }
    if (interrupted) v.interrupted = true;
    if ((state === 'queued' || state === 'cancelled') && blockedBy.length > 0) v.blockedBy = blockedBy;
    return v;
  });
  const has = (s) => tasks.some((t) => t.state === s);
  let state;
  if (live || has('running')) state = 'running';
  else if (has('outcome-unknown')) state = 'outcome-unknown';
  else if (has('failed')) state = 'failed';
  else if (has('cancelled')) state = 'cancelled';
  else if (has('queued')) state = 'queued';
  else state = has('partial') ? 'partial' : 'completed';
  const conditions = [];
  if (has('partial')) conditions.push('partial-results');
  if (has('outcome-unknown')) conditions.push('outcome-unknown-requires-reconciliation');
  if (has('failed')) conditions.push('failed-tasks');
  if (has('cancelled')) conditions.push('cancelled-tasks-not-run');
  if (tasks.some((t) => t.interrupted)) conditions.push('interrupted-local-task-will-rerun');
  const view = {
    id: record.id,
    identity: record.identity,
    state,
    tasks,
    conditions,
    cancelRequested,
    strategy: record.input.strategy,
    procedureVersion: record.input.procedureVersion,
    revision: record.revision,
    // A mechanically finished graph says nothing about semantic correctness.
    semanticAssurance: 'none',
  };
  if (record.input.context !== undefined) view.context = record.input.context;
  if (record.input.model !== undefined) view.model = record.input.model;
  return frozenCopy(view);
}

// ---------------------------------------------------------------- service

export async function createReviewJobs(options = {}) {
  if (!isPlainObject(options) || !isNonEmptyString(options.directory)) {
    throw new ReviewJobError('invalid-input', 'createReviewJobs requires { directory }');
  }
  const { worker, onEvent, beforePersist } = options;
  for (const [name, fn] of [['worker', worker], ['onEvent', onEvent], ['beforePersist', beforePersist]]) {
    if (fn !== undefined && typeof fn !== 'function') throw new ReviewJobError('invalid-input', `${name} must be a function`);
  }
  const directory = resolve(options.directory);
  try {
    // Owner-only (0700) for every folder created here (jobs hold the source texts and PDF bytes); an
    // existing folder is left as it is and tightened at server startup (secureRuntimeData).
    await mkdir(directory, { recursive: true, mode: 0o700 });
  } catch (e) {
    throw new ReviewJobError('storage-unavailable', `cannot use directory: ${e.message}`, { cause: e });
  }

  const path = (id, ext) => join(directory, `${id}.${ext}`);
  const keyOf = (id) => `${directory}\0${id}`;
  const assertId = (id) => {
    if (typeof id !== 'string' || !ID_RE.test(id)) throw new ReviewJobError('invalid-input', 'job id is malformed');
  };

  async function readOrNull(file, code) {
    try {
      return await readFile(file, 'utf8');
    } catch (e) {
      if (e && e.code === 'ENOENT') return null;
      throw new ReviewJobError(code, `cannot read ${code === 'record-unreadable' ? 'job record' : 'file'}: ${e.message}`, { cause: e });
    }
  }

  async function loadVerified(id) {
    const text = await readOrNull(path(id, 'json'), 'record-unreadable');
    if (text === null) throw new ReviewJobError('job-not-found', `no job ${id}`);
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      throw new ReviewJobError('record-corrupt', `job record ${id} is not valid JSON`, { cause: e });
    }
    return verifyRecord(parsed, id);
  }

  async function fsyncDir() {
    try {
      const fh = await open(directory, 'r');
      try {
        await fh.sync();
      } finally {
        await fh.close();
      }
    } catch {
      /* best effort (not supported on every platform) */
    }
  }

  async function writeTmp(id, record) {
    const tmp = join(directory, `${id}.${randomUUID()}.tmp`);
    const fh = await open(tmp, 'wx', 0o600);
    try {
      await fh.writeFile(JSON.stringify(record), 'utf8');
      await fh.sync();
    } catch (e) {
      await fh.close().catch(() => {});
      await unlink(tmp).catch(() => {});
      throw e;
    }
    await fh.close();
    return tmp;
  }

  /**
   * Windows only: a concurrent reader of the target can make the same native
   * rename fail transiently with EPERM/EACCES. Retry that identical rename of
   * the same fully written, fsynced tmp after 5, 15, 35 ms. The target is never
   * unlinked. On exhaustion the last original error propagates. POSIX: single
   * attempt, unchanged.
   */
  async function renameWithWindowsRetry(from, to) {
    const delays = process.platform === 'win32' ? [5, 15, 35] : [];
    for (let attempt = 0; ; attempt++) {
      try {
        return await rename(from, to);
      } catch (e) {
        if (attempt >= delays.length || !e || (e.code !== 'EPERM' && e.code !== 'EACCES')) throw e;
        await new Promise((r) => setTimeout(r, delays[attempt]));
      }
    }
  }

  /** beforePersist hook, then durable write. `exclusive` = create only if absent. */
  async function persist(record, phase, taskId, exclusive = false) {
    try {
      if (beforePersist) await beforePersist(taskId === undefined ? { jobId: record.id, phase } : { jobId: record.id, phase, taskId });
    } catch (e) {
      throw new ReviewJobError('persist-failed', `persistence refused before write (${phase}): ${e && e.message}`, { cause: e });
    }
    let tmp;
    try {
      tmp = await writeTmp(record.id, record);
      if (exclusive) {
        try {
          await link(tmp, path(record.id, 'json'));
        } catch (e) {
          if (e && e.code === 'EEXIST') return false;
          throw e;
        } finally {
          await unlink(tmp).catch(() => {});
        }
      } else {
        await renameWithWindowsRetry(tmp, path(record.id, 'json'));
      }
      await fsyncDir();
      return true;
    } catch (e) {
      if (tmp) await unlink(tmp).catch(() => {});
      throw new ReviewJobError('persist-failed', `cannot write job record (${phase}): ${e && e.message}`, { cause: e });
    }
  }

  const commitNext = (record, tasks) => seal({ ...record, revision: record.revision + 1, tasks });

  // ------------------------------------------------------------- locking

  const pidAlive = (pid) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch (e) {
      return !(e && e.code === 'ESRCH');
    }
  };

  /** true when a scheduler may be running; unreadable lock content fails closed (live). */
  async function lockIsLive(id) {
    if (activeRuns.has(keyOf(id))) return true;
    const text = await readOrNull(path(id, 'lock'), 'record-unreadable');
    if (text === null) return false;
    let pid;
    try {
      pid = JSON.parse(text).pid;
    } catch {
      return true;
    }
    if (!Number.isInteger(pid) || pid <= 0) return true;
    return pidAlive(pid);
  }

  /** Exclusive create of a {pid, token} file. Returns true if created, false on EEXIST. */
  async function createOwnerFile(file, token) {
    let fh;
    try {
      fh = await open(file, 'wx', 0o600);
    } catch (e) {
      if (e && e.code === 'EEXIST') return false;
      throw e;
    }
    try {
      await fh.writeFile(JSON.stringify({ pid: process.pid, token }), 'utf8');
      await fh.sync();
    } finally {
      await fh.close();
    }
    return true;
  }

  /** Releases `file` only if it still carries `token`. */
  const releaserFor = (file, token) => async () => {
    const now = await readOrNull(file, 'record-unreadable').catch(() => null);
    if (now !== null && now.includes(token)) await unlink(file).catch(() => {});
  };

  /**
   * Abandoned-lock takeover is serialized by a separate exclusive guard
   * (<id>.lock.recover, created with 'wx'). The guard is held while the main lock is
   * re-read, proven dead, removed and replaced. Only a guard holder ever removes a main
   * lock that it did not create, so a lock that was dead when read cannot be replaced by
   * a live one before the removal. An ordinary 'wx' acquisition may still win once the
   * dead lock is gone; the holder then fails closed and never removes the new lock.
   * A guard that already exists (live recovery or a crashed one) fails closed and is
   * never auto-removed.
   */
  async function recoverAbandonedLock(file, token) {
    const guard = `${file}.recover`;
    let guardCreated;
    try {
      guardCreated = await createOwnerFile(guard, token);
    } catch (e) {
      throw new ReviewJobError('lock-failed', `cannot take job lock recovery guard: ${e && e.message}`, { cause: e });
    }
    if (!guardCreated) {
      throw new ReviewJobError(
        'lock-recovery-needed',
        'a lock recovery guard already exists (concurrent recovery, or a crashed one); refusing to take over the job lock. Inspect and remove it manually only after confirming no recovery is running.',
      );
    }
    const releaseGuard = releaserFor(guard, token);
    try {
      const text = await readOrNull(file, 'record-unreadable');
      if (text !== null) {
        let pid;
        try {
          pid = JSON.parse(text).pid;
        } catch {
          throw new ReviewJobError('job-locked', 'job lock is unreadable; refusing to run (fail closed)');
        }
        if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || pidAlive(pid)) {
          throw new ReviewJobError('job-locked', `job is being run by process ${pid}`);
        }
        // Proven dead, and nobody but this guard holder removes a lock it did not create.
        const aside = `${file}.stale-${token}`;
        try {
          await rename(file, aside);
        } catch (e) {
          if (!e || e.code !== 'ENOENT') throw new ReviewJobError('lock-failed', `cannot move abandoned job lock aside: ${e && e.message}`, { cause: e });
        }
        await unlink(aside).catch(() => {});
      }
      let created;
      try {
        created = await createOwnerFile(file, token);
      } catch (e) {
        throw new ReviewJobError('lock-failed', `cannot take job lock: ${e && e.message}`, { cause: e });
      }
      if (!created) throw new ReviewJobError('job-locked', 'another process took the job lock during recovery');
      return releaserFor(file, token);
    } finally {
      await releaseGuard();
    }
  }

  async function acquireLock(id) {
    const file = path(id, 'lock');
    const token = randomUUID();
    let created;
    try {
      created = await createOwnerFile(file, token);
    } catch (e) {
      throw new ReviewJobError('lock-failed', `cannot take job lock: ${e && e.message}`, { cause: e });
    }
    if (created) return releaserFor(file, token);

    const text = await readOrNull(file, 'record-unreadable');
    if (text !== null) {
      let pid;
      try {
        pid = JSON.parse(text).pid;
      } catch {
        throw new ReviewJobError('job-locked', 'job lock is unreadable; refusing to run (fail closed)');
      }
      if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid || pidAlive(pid)) {
        throw new ReviewJobError('job-locked', `job is being run by process ${pid}`);
      }
    }
    // Lock is absent (released meanwhile) or looks abandoned: decide only under the guard.
    return recoverAbandonedLock(file, token);
  }

  const cancelMarked = async (id) => {
    try {
      await stat(path(id, 'cancel'));
      return true;
    } catch (e) {
      if (e && e.code === 'ENOENT') return false;
      throw new ReviewJobError('record-unreadable', `cannot read cancel marker: ${e.message}`, { cause: e });
    }
  };

  async function viewOf(id) {
    const { record } = await loadVerified(id);
    return buildView(record, { live: await lockIsLive(id), cancelRequested: await cancelMarked(id) });
  }

  // ----------------------------------------------------------- scheduler

  /** Under the lock: resolve tasks left 'running' by a dead predecessor. */
  async function reconcile(record) {
    if (!record.tasks.some((t) => t.state === 'running')) return record;
    const tasks = record.tasks.map((t) => {
      if (t.state !== 'running') return t;
      const { owner: _o, ...rest } = t;
      if (t.sideEffect === 'provider') {
        return {
          ...rest,
          state: 'outcome-unknown',
          error: { code: 'interrupted-before-retention', message: 'The run stopped before this provider task result was retained; the provider may have completed it.', outcomeKnown: false },
        };
      }
      return { ...rest, state: 'queued' };
    });
    const next = commitNext(record, tasks);
    await persist(next, 'reconcile');
    return next;
  }

  async function emit(event) {
    if (!onEvent) return;
    try {
      await onEvent(event);
    } catch (e) {
      throw new ReviewJobError('event-hook-failed', `onEvent failed after a durable commit: ${e && e.message}`, { cause: e });
    }
  }

  function validateWorkerResult(result, record, producerId) {
    if (!isPlainObject(result) || !('output' in result) || result.output === undefined) {
      throw new ReviewJobError('invalid-worker-result', 'worker must return { output, partial?, nextTasks? }');
    }
    if (result.partial !== undefined && typeof result.partial !== 'boolean') {
      throw new ReviewJobError('invalid-worker-result', 'worker result.partial must be a boolean');
    }
    let output;
    try {
      output = jsonCopy(result.output);
    } catch (e) {
      throw new ReviewJobError('invalid-worker-result', `worker output ${e.message}`, { cause: e });
    }
    let nextTasks = [];
    if (result.nextTasks !== undefined) {
      // Invalid dynamic tasks must not discard the valid output: it is retained as
      // partialResult on the failed task.
      const keepOutput = (err) => {
        err.partialOutput = output;
        return err;
      };
      try {
        nextTasks = normalizeTasks(result.nextTasks, 'nextTasks');
      } catch (e) {
        throw keepOutput(new ReviewJobError('invalid-dynamic-tasks', e.message, { cause: e }));
      }
      try {
        validateGraph([...record.tasks.map(({ id, kind, dependsOn, sideEffect }) => ({ id, kind, dependsOn, sideEffect })), ...nextTasks]);
      } catch (e) {
        throw keepOutput(new ReviewJobError('invalid-dynamic-tasks', `task ${JSON.stringify(producerId)} proposed an invalid task graph: ${e.message}`, { cause: e }));
      }
    }
    return { output, partial: result.partial === true, nextTasks };
  }

  async function schedule(id, controller) {
    const release = await acquireLock(id);
    try {
      let { record, dossier } = await loadVerified(id);
      record = await reconcile(record);
      for (;;) {
        if (await cancelMarked(id)) break;
        const byId = new Map(record.tasks.map((t) => [t.id, t]));
        const next = record.tasks.find((t) => t.state === 'queued' && t.dependsOn.every((d) => satisfied(byId.get(d))));
        if (!next) break;
        if (!worker) throw new ReviewJobError('worker-not-configured', 'no worker was provided to createReviewJobs');

        // 1. Durably mark the task running BEFORE dispatch.
        record = commitNext(record, record.tasks.map((t) => (t.id === next.id ? { ...t, state: 'running', owner: { pid: process.pid } } : t)));
        await persist(record, 'task-start', next.id);

        // 2. Run the injected worker.
        const results = {};
        for (const t of record.tasks) if (satisfied(t)) results[t.id] = t.result;
        const taskArg = deepFreeze({ id: next.id, kind: next.kind, dependsOn: [...next.dependsOn], sideEffect: next.sideEffect, ...(next.payload !== undefined ? { payload: next.payload } : {}) });
        const ctx = Object.freeze({
          jobId: id,
          dossier,
          context: record.input.context === undefined ? undefined : frozenCopy(record.input.context),
          strategy: record.input.strategy,
          procedureVersion: record.input.procedureVersion,
          results: frozenCopy(results),
          signal: controller.signal,
        });
        let outcome;
        try {
          const raw = await worker(taskArg, ctx);
          outcome = { ok: true, value: validateWorkerResult(raw, record, next.id) };
        } catch (e) {
          const partial = partialOutputOf(e);
          if (e instanceof ReviewJobError && (e.code === 'invalid-worker-result' || e.code === 'invalid-dynamic-tasks')) {
            outcome = { ok: false, state: 'failed', error: errorInfo(e, true), partial };
          } else {
            const known = !!(e && e.outcomeKnown === true);
            outcome = known || next.sideEffect === 'local'
              ? { ok: false, state: 'failed', error: errorInfo(e, true), partial }
              : { ok: false, state: 'outcome-unknown', error: errorInfo(e, false), partial };
          }
        }

        // 3. Atomically commit output + dynamic tasks (or the failure record).
        const finished = outcome.ok
          ? {
              state: outcome.value.partial ? 'partial' : 'completed',
              result: outcome.value.output,
            }
          : {
              state: outcome.state,
              error: outcome.error,
              // Useful partial artifacts survive a failed / outcome-unknown task. The task
              // stays failed/unknown: this never makes it look completed or satisfied.
              ...(outcome.partial !== undefined ? { partialResult: outcome.partial } : {}),
            };
        const tasks = record.tasks.map((t) => {
          if (t.id !== next.id) return t;
          const { owner: _o, ...rest } = t;
          return { ...rest, ...finished };
        });
        if (outcome.ok) for (const nt of outcome.value.nextTasks) tasks.push({ ...nt, state: 'queued' });
        const committed = commitNext(record, tasks);
        await persist(committed, outcome.ok ? 'task-result' : 'task-failure', next.id);
        record = committed;

        // 4. Only after durability: notify.
        await emit({
          type: outcome.ok ? 'task-committed' : outcome.state === 'failed' ? 'task-failed' : 'task-outcome-unknown',
          jobId: id,
          taskId: next.id,
          state: finished.state,
        });
      }
    } finally {
      await release();
    }
  }

  function run(id) {
    assertId(id);
    const key = keyOf(id);
    const existing = activeRuns.get(key);
    if (existing) return existing.promise; // joins: never a second scheduler in this process
    const controller = new AbortController();
    const promise = (async () => {
      try {
        await schedule(id, controller);
      } finally {
        activeRuns.delete(key);
      }
      return viewOf(id);
    })();
    activeRuns.set(key, { promise, controller });
    return promise;
  }

  return {
    async create(raw) {
      const input = normalizeCreateInput(raw);
      const record = newRecord(input);
      const exists = await readOrNull(path(record.id, 'json'), 'record-unreadable');
      if (exists === null) await persist(record, 'create', undefined, true);
      // Either way, attach to what is durably stored (verified, never overwritten).
      return viewOf(record.id);
    },

    /**
     * Recovery probe: the view of the durable job this input identifies, or null when none was committed.
     * Writes nothing. A record that exists but cannot be verified throws, exactly as get() would.
     */
    async find(raw) {
      const input = normalizeCreateInput(raw);
      const record = newRecord(input);
      const exists = await readOrNull(path(record.id, 'json'), 'record-unreadable');
      return exists === null ? null : viewOf(record.id);
    },

    async get(id) {
      assertId(id);
      return viewOf(id);
    },

    /** Runs ready tasks sequentially until done, cancelled or blocked. Joins an active run. */
    run,

    /** Same scheduler as run: reconciles a dead predecessor, never retries unknown/failed tasks. */
    resume: run,

    /**
     * Read-only, validated original input of a job: the dossier is rebuilt through
     * createDossier and every retained hash is re-checked (never a cast of parsed JSON).
     */
    async getInput(id) {
      assertId(id);
      const { record, dossier } = await loadVerified(id);
      const i = record.input;
      const out = {
        id: record.id,
        identity: record.identity,
        dossier,
        strategy: i.strategy,
        procedureVersion: i.procedureVersion,
        tasks: frozenCopy(i.tasks),
      };
      if (i.context !== undefined) out.context = frozenCopy(i.context);
      if (i.model !== undefined) out.model = frozenCopy(i.model);
      return Object.freeze(out);
    },

    async cancel(id) {
      assertId(id);
      const { record } = await loadVerified(id);
      const open = record.tasks.some((t) => t.state === 'queued' || t.state === 'running');
      if (open) {
        try {
          await writeFile(path(id, 'cancel'), JSON.stringify({ at: new Date().toISOString() }), { flag: 'w', mode: 0o600 });
        } catch (e) {
          throw new ReviewJobError('persist-failed', `cannot record cancellation: ${e.message}`, { cause: e });
        }
        const entry = activeRuns.get(keyOf(id));
        if (entry) entry.controller.abort();
      }
      return viewOf(id);
    },
  };
}
