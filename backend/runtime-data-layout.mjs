/**
 * runtime-data-layout.mjs - what this product itself writes into its persisted data folders, so that the
 * startup / review-factory migration (private-fs.mjs secureTree / tightenFile) can limit itself to entries
 * that are demonstrably ours and never touch unrelated operator files in a shared custom folder.
 *
 * Each rule is an exact, anchored file-name pattern plus, where the product writes a recognizable first
 * bytes header, a check of that header. The headers below are what the writers in review-jobs.mjs,
 * review-http.mjs, review-cache.mjs, review-engine.mjs and server.mjs produce (the schema/format member is
 * always the first member of the JSON text). A file whose name matches but whose header does not is left
 * alone. If a writer's record layout changes, update the matching rule here.
 *
 * Pure data and string checks. No file access, no environment, no network.
 */

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const JOB_ID = 'rj_[0-9a-f]{32}'
const startsWith = (prefix) => (head) => head.startsWith(prefix)

// ---- review data root: <root>/jobs, <root>/cache, <root>/lineage

const PROCEDURE_FILE = { name: /^[a-z][a-z0-9-]*\.v[0-9]+\.json$/ }

/** <jobs>/procedure-snapshots/<64 hex digest>/ : only a folder with a verified manifest counts as ours. */
const SNAPSHOT_DIGEST_NODE = {
  anchor: 'manifest.json',
  files: [
    { name: /^manifest\.json$/, verify: startsWith('{"schema":"ht-procedure-snapshot/1"') },
    PROCEDURE_FILE,
  ],
  dirs: [{ name: 'skills', layout: { files: [PROCEDURE_FILE] } }],
}

const JOBS_NODE = {
  files: [
    { name: new RegExp(`^${JOB_ID}\\.json$`), verify: startsWith('{"schema":"ht-review-job/1"') },
    { name: new RegExp(`^${JOB_ID}\\.cancel$`), verify: startsWith('{"at":"') },
    { name: new RegExp(`^${JOB_ID}\\.lock(?:\\.recover|\\.stale-${UUID})?$`), verify: startsWith('{"pid":') },
    { name: new RegExp(`^${JOB_ID}\\.${UUID}\\.tmp$`) },
  ],
  dirs: [{ name: 'procedure-snapshots', layout: { dirs: [{ name: /^[0-9a-f]{64}$/, layout: SNAPSHOT_DIGEST_NODE }] } }],
}

const CACHE_NODE = {
  files: [
    { name: /^task-v1-[0-9a-f]{64}\.json$/, verify: startsWith('{"format":"ht.task-cache-file/1"') },
    { name: /^\.tmp-[0-9a-f]{16}\.tmp$/ },
  ],
}

const LINEAGE_NODE = {
  files: [
    { name: new RegExp(`^${JOB_ID}\\.json$`), verify: startsWith('{"schema":"ht-review-lineage/') },
    { name: new RegExp(`^${JOB_ID}\\.${UUID}\\.tmp$`) },
  ],
}

export const REVIEW_DATA_LAYOUT = Object.freeze({
  dirs: [
    { name: 'jobs', layout: JOBS_NODE },
    { name: 'cache', layout: CACHE_NODE },
    { name: 'lineage', layout: LINEAGE_NODE },
  ],
})

// ---- raw results folder: <requestId>.json, <requestId>.pending.json, <requestId>.orphan.json

const RAW_HEAD = /^\{\n {2}"requestId": "([A-Za-z0-9_-]{1,100})"/
export const RAW_LAYOUT = Object.freeze({
  files: [
    {
      name: /^[A-Za-z0-9_-]{1,100}\.(?:pending\.|orphan\.)?json$/,
      verify: (head, name) => {
        const m = RAW_HEAD.exec(head)
        return m !== null && (name === `${m[1]}.json` || name === `${m[1]}.pending.json` || name === `${m[1]}.orphan.json`)
      },
    },
  ],
})

// ---- spend ledger and the files the server writes next to it

/** True when `text` is a spend ledger record (same shape rule as the server's parseLedgerText). */
export function looksLikeLedger(text) {
  try {
    const l = JSON.parse(text)
    if (!l || typeof l !== 'object' || Array.isArray(l)) return false
    const okNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0
    return okNum(l.spentUsd) && (l.reservedUsd === undefined || okNum(l.reservedUsd)) && (l.calls === undefined || okNum(l.calls))
  } catch {
    return false
  }
}

/** True when `text` is the single-instance lock the server writes next to the ledger: {pid, startedAt}. */
export function looksLikeLedgerLock(text) {
  try {
    const l = JSON.parse(text)
    return !!l && typeof l === 'object' && Number.isInteger(l.pid) && typeof l.startedAt === 'string'
  } catch {
    return false
  }
}

/** Names the server itself gives to a ledger set aside as damaged (safeStamp of an ISO time, optional counter). */
export const LEDGER_CORRUPT_NAME = /^spend-ledger\.corrupt-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z(?:-\d{1,3})?\.json$/
