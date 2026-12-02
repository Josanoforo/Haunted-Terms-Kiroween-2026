// Exact task identity and atomic local result cache (K15 S8a).
//
// Dependencies: node:crypto, node:fs/promises, node:path only. No network, no
// environment access, no provider calls, no home-directory default. Nothing in
// this module infers meaning or similarity: a cached result is reused only for
// the byte-exact canonical task identity computed by buildTaskKey.
//
// Eligibility flags (validated, identity.verified, rawSaved, ...) are
// assertions made by the host's validators. They are never model claims and
// never legal conclusions.

import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizeMedia } from './source-media.mjs';

const KEY_SCHEMA = 'ht-task-key/1';
const DOSSIER_SCHEMA = 'ht-dossier-ref/1';
const DOSSIER_IDENTITY_SCHEMA = 'ht-dossier/1';
const RESULT_SCHEMA = 'ht.task-cache-result/1';
const FILE_FORMAT = 'ht.task-cache-file/1';
const KEY_PATTERN = /^[0-9a-f]{64}$/;

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isPlainObject(v) {
  if (v === null || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.length > 0;
}

/**
 * Strict canonical JSON text. Object members are sorted by UTF-16 code unit
 * order; array order and all string content are preserved exactly. Anything
 * that is not plain JSON (undefined, functions, symbols, bigint, Date, class
 * instances, sparse arrays, non-finite numbers, cycles) throws TypeError
 * instead of being omitted.
 */
function canonical(value, where = '$', ancestors = new Set()) {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`${where}: non-finite number is not supported`);
      return Object.is(value, -0) ? '-0' : JSON.stringify(value);
    case 'object':
      break;
    default:
      throw new TypeError(`${where}: ${typeof value} is not supported`);
  }
  if (ancestors.has(value)) throw new TypeError(`${where}: cyclic structure is not supported`);
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      if (Object.keys(value).length !== value.length) {
        throw new TypeError(`${where}: sparse arrays or extra array properties are not supported`);
      }
      const parts = [];
      for (let i = 0; i < value.length; i += 1) {
        parts.push(canonical(value[i], `${where}[${i}]`, ancestors));
      }
      return `[${parts.join(',')}]`;
    }
    if (!isPlainObject(value)) throw new TypeError(`${where}: only plain objects are supported`);
    if (Object.getOwnPropertySymbols(value).length > 0) {
      throw new TypeError(`${where}: symbol keys are not supported`);
    }
    const parts = [];
    for (const key of Object.keys(value).sort()) {
      if (key === '__proto__') throw new TypeError(`${where}: forbidden key __proto__`);
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (!descriptor || 'get' in descriptor || 'set' in descriptor) {
        throw new TypeError(`${where}.${key}: accessor properties are not supported`);
      }
      parts.push(`${JSON.stringify(key)}:${canonical(descriptor.value, `${where}.${key}`, ancestors)}`);
    }
    return `{${parts.join(',')}}`;
  } finally {
    ancestors.delete(value);
  }
}

/**
 * Re-derive and check every dossier field from the exact source text. A dossier
 * whose text was changed but which still carries an old hash/identity is
 * rejected; it is never an alternate legitimate key.
 */
function dossierIdentityPart(dossier) {
  if (!isPlainObject(dossier) && !(dossier !== null && typeof dossier === 'object')) {
    throw new TypeError('dossier must be an object produced by createDossier');
  }
  const { identity, documents } = dossier;
  if (!isNonEmptyString(identity) || !Array.isArray(documents) || documents.length === 0) {
    throw new TypeError('dossier must have an identity and a non-empty documents array');
  }
  const seen = new Set();
  const parts = documents.map((d, i) => {
    const where = `dossier.documents[${i}]`;
    if (d === null || typeof d !== 'object') throw new TypeError(`${where}: must be an object`);
    for (const f of ['id', 'title', 'version', 'hash']) {
      if (!isNonEmptyString(d[f])) throw new TypeError(`${where}.${f} must be a non-empty string`);
    }
    if (typeof d.text !== 'string') throw new TypeError(`${where}.text must be a string`);
    if (seen.has(d.id)) throw new TypeError(`${where}: duplicate document id`);
    seen.add(d.id);
    if (sha256Hex(d.text) !== d.hash) {
      throw new TypeError(`${where}: hash does not match the source text (forged or modified dossier)`);
    }
    if (d.length !== d.text.length) throw new TypeError(`${where}: length does not match the source text`);
    const provenance =
      d.provenance === undefined
        ? { present: false }
        : { present: true, value: JSON.parse(canonical(d.provenance, `${where}.provenance`)) };
    let mediaPart;
    if (d.media !== undefined) {
      // Original visual bytes (SM5a) are part of the task identity: the same text with different
      // original bytes is a different task. The record is re-verified (bytes, hash, identity, binding to
      // this document's text), never trusted from its labels.
      try {
        const verified = normalizeMedia(d.media, { documentHash: d.hash, provenance: d.provenance });
        if (verified.identity !== d.media.identity) throw new TypeError('identity');
        mediaPart = { present: true, identity: verified.identity };
      } catch {
        throw new TypeError(`${where}: original visual evidence does not verify (forged or modified dossier)`);
      }
    }
    return {
      id: d.id,
      title: d.title,
      version: d.version,
      hash: d.hash,
      length: d.length,
      provenance,
      // Only present when the document carries original visual bytes: text-only keys are unchanged.
      ...(mediaPart ? { media: mediaPart } : {}),
    };
  });
  const expected = sha256Hex(
    JSON.stringify([
      DOSSIER_IDENTITY_SCHEMA,
      documents.map((d) => (d.media ? [d.id, d.title, d.version, d.hash, d.media.identity] : [d.id, d.title, d.version, d.hash])),
    ]),
  );
  if (expected !== identity) {
    throw new TypeError('dossier identity does not match its documents (forged or modified dossier)');
  }
  return { schema: DOSSIER_SCHEMA, identity, documents: parts };
}

/**
 * Exact task identity: SHA-256 hex (64 lowercase chars) over the canonical
 * form of every input. Throws TypeError on missing, unsupported or forged
 * input. context and priorResults distinguish absent, null/[] and empty.
 */
export function buildTaskKey(input) {
  if (!isPlainObject(input)) throw new TypeError('buildTaskKey requires an input object');
  const { dossier, context, strategy, model, procedure, stage, task, priorResults, ...extra } = input;

  const dossierPart = dossierIdentityPart(dossier);

  if (!isPlainObject(procedure)) throw new TypeError('procedure must be an object { id, version, hash }');
  for (const f of ['id', 'version', 'hash']) {
    if (!isNonEmptyString(procedure[f])) throw new TypeError(`procedure.${f} must be a non-empty string`);
  }
  if (!isNonEmptyString(stage)) throw new TypeError('stage must be a non-empty string');
  if (strategy === undefined) throw new TypeError('strategy is required');
  if (model === undefined) throw new TypeError('model is required');
  if (task === undefined) throw new TypeError('task is required');

  let priorPart = { present: false };
  if (priorResults !== undefined) {
    if (!Array.isArray(priorResults)) throw new TypeError('priorResults, when given, must be an array');
    priorResults.forEach((p, i) => {
      if (!isPlainObject(p)) throw new TypeError(`priorResults[${i}] must be an object`);
      if (!isNonEmptyString(p.status)) throw new TypeError(`priorResults[${i}].status must be a non-empty string`);
      if (!isNonEmptyString(p.hash)) throw new TypeError(`priorResults[${i}].hash must be a non-empty string`);
    });
    priorPart = { present: true, value: priorResults };
  }

  const payload = {
    schema: KEY_SCHEMA,
    dossier: dossierPart,
    context: context === undefined ? { present: false } : { present: true, value: context },
    strategy,
    model,
    procedure,
    stage,
    task,
    priorResults: priorPart,
    // Unknown top-level fields are bound into identity rather than ignored.
    extra,
  };
  return sha256Hex(canonical(payload, 'taskKey'));
}

function assertKey(key) {
  if (typeof key !== 'string' || !KEY_PATTERN.test(key)) {
    throw new TypeError('task key must be 64 lowercase hex characters');
  }
}

/**
 * Reusability of a result envelope for a key. Returns null when reusable,
 * otherwise a short reason code. Never defaults a missing flag to success.
 */
function ineligibility(key, result) {
  if (!isPlainObject(result)) return 'result-not-object';
  if (result.schema !== RESULT_SCHEMA) return 'schema-mismatch';
  if (result.taskKey !== key) return 'task-key-mismatch';
  if (result.status !== 'complete') return 'status-not-complete';
  if (result.validated !== true) return 'not-validated';
  if (!isPlainObject(result.identity)) return 'identity-missing';
  if (result.identity.verified !== true) return 'identity-not-verified';
  if (result.identity.taskKey !== key) return 'identity-task-key-mismatch';
  if (result.truncated !== false) return 'truncated-or-unknown';
  if (result.rawSaved !== true) return 'raw-not-saved-or-unknown';
  if (!('value' in result) || result.value === undefined) return 'value-missing';
  return null;
}

function ioFailure(error) {
  const code = error && typeof error.code === 'string' ? error.code : 'error';
  return { status: 'unavailable', reason: `io-${code}` };
}

function fileFor(directory, key) {
  return path.join(directory, `task-v1-${key}.json`);
}

/** Read and fully revalidate one stored record. */
async function readRecord(file, key) {
  let text;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return { status: 'miss' };
    return ioFailure(error);
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    return { status: 'corrupt', reason: 'malformed-json' };
  }
  if (!isPlainObject(record)) return { status: 'corrupt', reason: 'record-not-object' };
  if (record.format !== FILE_FORMAT) return { status: 'stale', reason: 'unsupported-format' };
  if (record.key !== key) return { status: 'corrupt', reason: 'key-mismatch' };
  if (typeof record.checksum !== 'string' || !('result' in record)) {
    return { status: 'corrupt', reason: 'record-incomplete' };
  }
  let checksum;
  try {
    checksum = sha256Hex(canonical(record.result));
  } catch {
    return { status: 'corrupt', reason: 'result-not-json-safe' };
  }
  if (checksum !== record.checksum) return { status: 'corrupt', reason: 'checksum-mismatch' };
  const reason = ineligibility(key, record.result);
  if (reason !== null) return { status: 'stale', reason: `not-reusable:${reason}` };
  return { status: 'hit', result: record.result, checksum };
}

/**
 * Create a cache bound to an explicit, trusted directory. Synchronous; performs
 * no I/O and creates nothing. put() creates the directory (private mode) when
 * needed.
 */
export function createTaskCache({ directory } = {}) {
  if (!isNonEmptyString(directory)) {
    throw new TypeError('createTaskCache requires an explicit directory string');
  }
  const dir = path.resolve(directory);

  async function get(key) {
    assertKey(key);
    const outcome = await readRecord(fileFor(dir, key), key);
    if (outcome.status === 'hit') return { status: 'hit', result: outcome.result };
    return outcome;
  }

  async function put(key, result) {
    assertKey(key);
    const reason = ineligibility(key, result);
    if (reason !== null) return { status: 'not-reusable', reason };
    let body;
    let checksum;
    try {
      const text = canonical(result);
      checksum = sha256Hex(text);
      body = JSON.stringify({ format: FILE_FORMAT, key, checksum, result: JSON.parse(text) });
    } catch {
      return { status: 'not-reusable', reason: 'result-not-json-safe' };
    }

    const finalFile = fileFor(dir, key);
    const tempFile = path.join(dir, `.tmp-${randomBytes(8).toString('hex')}.tmp`);
    let tempCreated = false;
    try {
      await fs.mkdir(dir, { recursive: true, mode: 0o700 });
      const handle = await fs.open(tempFile, 'wx', 0o600);
      tempCreated = true;
      try {
        await handle.writeFile(body, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        // link() fails with EEXIST instead of replacing an existing record, and
        // the final name appears only once the content is complete.
        await fs.link(tempFile, finalFile);
      } catch (error) {
        if (error && error.code === 'EEXIST') {
          const existing = await readRecord(finalFile, key);
          if (existing.status === 'hit') {
            return existing.checksum === checksum
              ? { status: 'unchanged' }
              : { status: 'conflict', reason: 'different-content-for-key' };
          }
          if (existing.status === 'miss') return { status: 'unavailable', reason: 'record-vanished' };
          if (existing.status === 'unavailable') return existing;
          return { status: 'conflict', reason: `existing-record-${existing.status}:${existing.reason}` };
        }
        if (error && ['EPERM', 'ENOSYS', 'EOPNOTSUPP', 'EXDEV'].includes(error.code)) {
          return { status: 'unavailable', reason: 'atomic-no-overwrite-unsupported' };
        }
        throw error;
      }
      try {
        const dirHandle = await fs.open(dir, 'r');
        try {
          await dirHandle.sync();
        } finally {
          await dirHandle.close();
        }
      } catch {
        // Directory fsync is best-effort and unsupported on some platforms.
      }
      return { status: 'stored' };
    } catch (error) {
      return ioFailure(error);
    } finally {
      if (tempCreated) await fs.unlink(tempFile).catch(() => {});
    }
  }

  return { get, put };
}
