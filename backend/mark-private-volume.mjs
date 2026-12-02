/**
 * mark-private-volume.mjs - OFFLINE operator helper for one compatibility gap.
 *
 * Dossiers saved by release 551bc9c (private mode) predate the private-only sidecar (private-only/<jobId>).
 * Without it, a gateway that later runs in connected (assisted review) mode treats those jobs as legacy
 * records that may be run. This tool writes the missing sidecars, and only that.
 *
 *   node backend/mark-private-volume.mjs --root <dir>                          dry run (writes nothing)
 *   node backend/mark-private-volume.mjs --root <dir> --apply-private-origin   write the missing sidecars
 *
 * USE ONLY on a STOPPED, RESTORED COPY of a volume you KNOW was used exclusively in private mode
 * (HT_PRIVATE_DOSSIER=true, HT_SPEND_AUTHORIZED=false, never connected). The flag is your statement of that
 * fact; the tool cannot prove it, it can only refuse layouts that contradict it. Never run it on a live volume.
 * Not run by startup, the gateway or the image CMD. No network, no provider, no environment access.
 *
 * It first validates the WHOLE volume, and writes nothing unless every check passes:
 *   - the root is a real directory holding only review-data/, owners/ and private-only/ (any spend ledger,
 *     ledger lock/corrupt copy, raw/ folder or other entry means "not a private-only volume": refused);
 *   - every owners/<jobId> is a regular file whose bytes are exactly a 64-hex hash (the interim
 *     "ht-owner/1 private-only" owner form is already private-only in the gateway and is left alone);
 *   - every owner has a matching review-data/jobs/<jobId>.json: a job record whose id equals the file name and
 *     whose tasks are all still queued (a job that ever started a task is not a pure private save);
 *   - review-data/jobs holds only job records and procedure-snapshots/, and review-data/cache is empty
 *     (no locks, cancel markers, temp files, task results);
 *   - every existing private-only/<jobId> is exactly the production bytes and has an owner; anything else
 *     (malformed, partial, unexpected name, symlink, marker without owner) is a conflict: refused.
 * Sidecars are written with the production recipe (shared format in private-marker.mjs): exclusive create
 * ('wx', 0600), contents written, datasync, then a directory sync. Originals, owner files, job data, caches,
 * and everything else are never opened for writing. A re-run skips sidecars that already exist and are valid,
 * so an interrupted run can simply be repeated. If the machine lost power mid-write, a partial sidecar is
 * refused on the next run: discard the copy and restore it again from the untouched archive.
 *
 * Output: counts only (never ids, hashes, paths inside the volume or content). Exit codes:
 *   0 ok (dry run or applied)   1 refused by validation   2 usage   3 write failure after validation
 */
import { lstat, open, readdir, readFile, mkdir, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { JOB_ID_PATTERN, OWNER_HASH_PATTERN, markerBytes } from './private-marker.mjs'

const OWNER_INTERIM = /^ht-owner\/1 private-only\n[a-f0-9]{64}\n$/
const JOB_FILE = /^(rj_[a-f0-9]{32})\.json$/
const JOB_SCHEMA = 'ht-review-job/1'
const MAX_RECORD_BYTES = 512 * 1024 * 1024

class Refusal extends Error {
  constructor(reason) {
    super(reason)
    this.reason = reason
  }
}

/** lstat that never follows links: 'file' | 'dir' | 'other' | null (absent). */
async function kind(path) {
  try {
    const s = await lstat(path)
    return s.isSymbolicLink() ? 'other' : s.isFile() ? 'file' : s.isDirectory() ? 'dir' : 'other'
  } catch (e) {
    if (e && e.code === 'ENOENT') return null
    throw new Refusal('unreadable-entry')
  }
}
async function names(dir) {
  try {
    return (await readdir(dir)).sort()
  } catch {
    throw new Refusal('unreadable-directory')
  }
}
async function text(path) {
  try {
    return await readFile(path, 'utf8')
  } catch {
    throw new Refusal('unreadable-entry')
  }
}

/** Validates the whole volume. Returns { plan: string[] (job ids lacking a sidecar), counts }. */
export async function inspectVolume(root) {
  const counts = { owners: 0, ownersInterim: 0, jobs: 0, jobsWithoutOwner: 0, markersValid: 0, markersToWrite: 0 }
  if ((await kind(root)) !== 'dir') throw new Refusal('root-not-a-directory')

  // 1. Top level: exactly our three folders, nothing that implies connected mode.
  const top = await names(root)
  for (const n of top) {
    if (n === 'spend-ledger.json' || n.startsWith('spend-ledger.') || n === 'raw') throw new Refusal('ledger-or-raw-present')
    if (n !== 'review-data' && n !== 'owners' && n !== 'private-only') throw new Refusal('unexpected-top-level-entry')
    if ((await kind(join(root, n))) !== 'dir') throw new Refusal('top-level-entry-not-a-directory')
  }
  if (!top.includes('owners') || !top.includes('review-data')) throw new Refusal('not-a-dossier-volume')

  // 2. review-data: jobs/ (records), cache/ must be empty, lineage/ untouched.
  const rd = join(root, 'review-data')
  for (const n of await names(rd)) {
    if (n !== 'jobs' && n !== 'cache' && n !== 'lineage') throw new Refusal('unexpected-review-data-entry')
    if ((await kind(join(rd, n))) !== 'dir') throw new Refusal('review-data-entry-not-a-directory')
  }
  if ((await kind(join(rd, 'jobs'))) !== 'dir') throw new Refusal('not-a-dossier-volume')
  if ((await kind(join(rd, 'cache'))) === 'dir' && (await names(join(rd, 'cache'))).length > 0) throw new Refusal('task-cache-not-empty')

  const jobs = new Set()
  for (const n of await names(join(rd, 'jobs'))) {
    if (n === 'procedure-snapshots') {
      if ((await kind(join(rd, 'jobs', n))) !== 'dir') throw new Refusal('malformed-job-entry')
      continue
    }
    const m = JOB_FILE.exec(n)
    if (m === null) throw new Refusal('unexpected-job-entry')
    const file = join(rd, 'jobs', n)
    if ((await kind(file)) !== 'file') throw new Refusal('malformed-job-entry')
    if ((await lstat(file)).size > MAX_RECORD_BYTES) throw new Refusal('malformed-job-record')
    let record
    try {
      record = JSON.parse(await text(file))
    } catch (e) {
      if (e instanceof Refusal) throw e
      throw new Refusal('malformed-job-record')
    }
    if (!record || typeof record !== 'object' || record.schema !== JOB_SCHEMA || record.id !== m[1]) throw new Refusal('malformed-job-record')
    if (!Array.isArray(record.tasks) || record.tasks.some((t) => !t || t.state !== 'queued')) throw new Refusal('job-has-run-evidence')
    jobs.add(m[1])
  }
  counts.jobs = jobs.size

  // 3. owners: real names, real hashes, a job for each.
  const owned = new Set()
  const interim = new Set()
  for (const n of await names(join(root, 'owners'))) {
    if (!JOB_ID_PATTERN.test(n)) throw new Refusal('unexpected-owner-entry')
    const file = join(root, 'owners', n)
    if ((await kind(file)) !== 'file') throw new Refusal('malformed-owner-file')
    if ((await lstat(file)).size > 1024) throw new Refusal('malformed-owner-file')
    const body = await text(file)
    if (OWNER_HASH_PATTERN.test(body)) owned.add(n)
    else if (OWNER_INTERIM.test(body)) interim.add(n)
    else throw new Refusal('malformed-owner-file')
    if (!jobs.has(n)) throw new Refusal('owner-without-job-record')
  }
  counts.owners = owned.size + interim.size
  counts.ownersInterim = interim.size
  counts.jobsWithoutOwner = [...jobs].filter((j) => !owned.has(j) && !interim.has(j)).length

  // 4. Existing sidecars: exact production bytes and an owner, or a conflict.
  const marked = new Set()
  if (top.includes('private-only')) {
    for (const n of await names(join(root, 'private-only'))) {
      if (!JOB_ID_PATTERN.test(n)) throw new Refusal('unexpected-marker-entry')
      const file = join(root, 'private-only', n)
      if ((await kind(file)) !== 'file') throw new Refusal('malformed-marker')
      if ((await text(file)) !== markerBytes(n)) throw new Refusal('malformed-marker')
      if (!owned.has(n) && !interim.has(n)) throw new Refusal('marker-without-owner')
      marked.add(n)
    }
  }
  counts.markersValid = marked.size

  const plan = [...owned].filter((j) => !marked.has(j))
  counts.markersToWrite = plan.length
  return { plan, counts }
}

async function syncDir(dir) {
  if (process.platform === 'win32') return
  const handle = await open(dir, 'r')
  try {
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/** Production recipe: exclusive create, write, datasync; a partial file we created is removed on failure. */
async function writeMarker(dir, job) {
  const file = join(dir, job)
  const handle = await open(file, 'wx', 0o600)
  try {
    try {
      await handle.writeFile(markerBytes(job))
      await handle.datasync()
    } finally {
      await handle.close()
    }
  } catch (e) {
    try {
      await unlink(file)
    } catch {
      /* the next run refuses a partial sidecar */
    }
    throw e
  }
  if ((await readFile(file, 'utf8')) !== markerBytes(job)) throw new Error('verify')
}

export async function run(argv) {
  let root = null
  let apply = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && i + 1 < argv.length && root === null && !argv[i + 1].startsWith('--')) root = argv[++i]
    else if (argv[i] === '--apply-private-origin' && !apply) apply = true
    else root = undefined
    if (root === undefined) break
  }
  if (!root) {
    console.error('usage: node backend/mark-private-volume.mjs --root <restored-stopped-volume> [--apply-private-origin]')
    return 2
  }
  root = resolve(root)
  let result
  try {
    result = await inspectVolume(root)
  } catch (e) {
    if (!(e instanceof Refusal)) throw e
    console.log('result=refused reason=' + e.reason + ' written=0')
    return 1
  }
  const { plan, counts } = result
  const summary = Object.entries(counts).map(([k, v]) => k + '=' + v).join(' ')
  if (!apply) {
    console.log('result=dry-run ' + summary + ' written=0')
    return 0
  }
  let written = 0
  try {
    if (plan.length > 0) {
      const dir = join(root, 'private-only')
      if ((await kind(dir)) === null) {
        await mkdir(dir, { mode: 0o700 })
        await syncDir(root)
      }
      for (const job of plan) {
        await writeMarker(dir, job)
        written++
      }
      await syncDir(dir)
    }
  } catch {
    console.log('result=write-failed ' + summary + ' written=' + written)
    return 3
  }
  // Re-validate the final state: every owner must now be marked.
  try {
    const after = await inspectVolume(root)
    if (after.plan.length !== 0) throw new Refusal('incomplete')
  } catch {
    console.log('result=verify-failed ' + summary + ' written=' + written)
    return 3
  }
  console.log('result=applied ' + summary + ' written=' + written)
  return 0
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) process.exitCode = await run(process.argv.slice(2))
