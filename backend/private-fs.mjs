/**
 * private-fs.mjs - owner-only storage helpers for persisted runtime data (sources, PDFs, reports,
 * cache, raw results, ledger).
 *
 * Scope and limits (be honest about them):
 *  - POSIX only. On Windows every function reports 'not-applicable' and changes nothing.
 *  - New directories are created 0700 and new files 0600, whatever the process umask is (a umask can
 *    only remove bits, and every created directory is also chmod-ed explicitly).
 *  - Protection is against OTHER local OS users. The same OS account, root and administrators can still
 *    read everything. Backups, copies made elsewhere and the provider are out of scope.
 *  - Existing data is never deleted or moved. Existing entries that are readable by group/other are
 *    tightened (group/other bits removed, owner bits kept) ONLY when the current user owns them AND the
 *    entry is demonstrably product data. Anything that cannot be tightened is reported as 'exposed'; it
 *    is never reported as protected.
 *  - "Demonstrably product data" (secureTree) means: it sits at a place a caller-supplied `layout`
 *    names, its file name matches the layout's exact pattern, and (where the layout gives one) the first
 *    bytes of the file carry the product's own record header. Entries that do not pass are never changed
 *    and never descended into; they are only counted as `unrecognized` when other users can read them.
 *    Without a layout secureTree changes nothing below the root. A directory is chmod-ed only when it
 *    holds at least one product entry and nothing else. Files are changed through the descriptor that was
 *    verified (fchmod), directories likewise, so a swap after the check cannot redirect the change.
 *  - Symbolic links are neither followed nor changed.
 *
 * Pure node:fs/node:path/node:crypto. No network, no environment access, no secrets.
 */
import { chmodSync, closeSync, constants as FS, fchmodSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'

export const PRIVATE_DIR_MODE = 0o700
export const PRIVATE_FILE_MODE = 0o600
const GROUP_OTHER = 0o077
const STICKY = 0o1000

export const isPosix = () => process.platform !== 'win32'
const currentUid = () => (typeof process.getuid === 'function' ? process.getuid() : null)

/**
 * mkdir -p where every directory THIS call creates is 0700 (explicit chmod after creation).
 * Existing directories are left exactly as they are. Throws like mkdirSync on real errors.
 */
export function ensurePrivateDirSync(dir) {
  const target = resolve(dir)
  const missing = []
  for (let p = target; ; ) {
    try { statSync(p); break } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) throw e
    }
    missing.push(p)
    const up = dirname(p)
    if (up === p) break
    p = up
  }
  for (const d of missing.reverse()) {
    let created = true
    try { mkdirSync(d, { mode: PRIVATE_DIR_MODE }) } catch (e) {
      if (e && e.code === 'EEXIST') created = false
      else throw e
    }
    if (created && isPosix()) chmodSync(d, PRIVATE_DIR_MODE)
  }
  return target
}

/**
 * Write a file atomically (temp file in the same folder, created 0600 with 'wx', fsync, then rename or,
 * when `exclusive`, link so an existing file is never replaced: EEXIST is thrown). The final file keeps
 * the temp file's 0600 mode, so replacing a previously permissive file also tightens it.
 */
export function writePrivateFileSync(path, data, { exclusive = false } = {}) {
  const tmp = path + '.tmp-' + randomUUID()
  const fd = openSync(tmp, 'wx', PRIVATE_FILE_MODE)
  try {
    try {
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    if (exclusive) linkSync(tmp, path)
    else renameSync(tmp, path)
  } finally {
    // After a successful rename the temp name is gone (ENOENT ignored); after link or failure it is removed.
    try { unlinkSync(tmp) } catch { /* already renamed or gone */ }
  }
}

/** Top-level state of one path. 'private' | 'exposed' | 'absent' | 'unknown' | 'not-applicable'. */
export function inspectPath(path) {
  if (!isPosix()) return { state: 'not-applicable' }
  let st
  try { st = statSync(path) } catch (e) {
    return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? { state: 'absent' } : { state: 'unknown', code: (e && e.code) || 'UNKNOWN' }
  }
  const uid = currentUid()
  return {
    state: (st.mode & GROUP_OTHER) !== 0 ? 'exposed' : 'private',
    mode: st.mode & 0o777,
    owned: uid === null || st.uid === uid,
    directory: st.isDirectory(),
  }
}

function tightenOne(path, st) {
  if ((st.mode & GROUP_OTHER) === 0) return { state: 'private', changed: false }
  const uid = currentUid()
  if (uid !== null && st.uid !== uid) return { state: 'exposed', reason: 'not-owner' }
  if (st.isDirectory() && (st.mode & STICKY) !== 0) return { state: 'exposed', reason: 'sticky-directory' }
  const next = (st.mode & 0o700) | (st.isDirectory() ? 0o700 : 0o600)
  try {
    chmodSync(path, next)
    return { state: 'private', changed: true }
  } catch (e) {
    return { state: 'exposed', reason: 'chmod-failed', code: (e && e.code) || 'UNKNOWN' }
  }
}

// ---- descriptor-based helpers (verify what is opened, change what was verified)

function openChecked(path, lst, { directory = false } = {}) {
  let fd
  try {
    const flags = FS.O_RDONLY | (FS.O_NOFOLLOW || 0) | (FS.O_NONBLOCK || 0) | (directory ? (FS.O_DIRECTORY || 0) : 0)
    fd = openSync(path, flags)
  } catch { return null }
  try {
    const st = fstatSync(fd)
    const kindOk = directory ? st.isDirectory() : st.isFile()
    if (!kindOk || st.dev !== lst.dev || st.ino !== lst.ino) { closeSync(fd); return null }
    return { fd, st }
  } catch {
    try { closeSync(fd) } catch { /* ignore */ }
    return null
  }
}

function readHead(fd, bytes) {
  try {
    const buf = Buffer.alloc(bytes)
    const n = readSync(fd, buf, 0, bytes, 0)
    return buf.toString('utf8', 0, n)
  } catch { return null }
}

/** fd is verified and open. Removes group/other access when the current user owns the entry. */
function tightenOpen(fd, st) {
  if ((st.mode & GROUP_OTHER) === 0) return { state: 'private', changed: false }
  const uid = currentUid()
  if (uid !== null && st.uid !== uid) return { state: 'exposed', reason: 'not-owner' }
  if (st.isDirectory() && (st.mode & STICKY) !== 0) return { state: 'exposed', reason: 'sticky-directory' }
  const next = (st.mode & 0o700) | (st.isDirectory() ? 0o700 : 0o600)
  try {
    fchmodSync(fd, next)
    return { state: 'private', changed: true }
  } catch (e) {
    return { state: 'exposed', reason: 'chmod-failed', code: (e && e.code) || 'UNKNOWN' }
  }
}

/** Tighten a directory that the caller has already established is product data. */
function tightenDirectory(path, lst) {
  if ((lst.mode & GROUP_OTHER) === 0) return { state: 'private', changed: false }
  const opened = openChecked(path, lst, { directory: true })
  if (!opened) return { state: 'exposed', reason: 'not-verifiable' }
  try { return tightenOpen(opened.fd, opened.st) } finally { try { closeSync(opened.fd) } catch { /* ignore */ } }
}

/**
 * Tighten one existing FILE (never a directory). Absent file => 'absent'.
 * `verify(text)` (optional) receives the file's content (at most `maxBytes`); the file is changed only when
 * it returns true. A file that fails verification, cannot be opened, or has other hard links is NEVER
 * changed: it is 'exposed' (reason 'unverified') if group/other can access it, else 'private'.
 * Without `verify` the caller vouches for the exact path.
 */
export function tightenFile(path, { verify, maxBytes = 1_048_576 } = {}) {
  if (!isPosix()) return { state: 'not-applicable' }
  let st
  try { st = lstatSync(path) } catch (e) {
    return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? { state: 'absent' } : { state: 'unknown', code: (e && e.code) || 'UNKNOWN' }
  }
  if (st.isSymbolicLink() || !st.isFile()) return { state: 'skipped' }
  if (typeof verify !== 'function') return tightenOne(path, st)
  const unverified = () => ((st.mode & GROUP_OTHER) !== 0 ? { state: 'exposed', reason: 'unverified' } : { state: 'private', changed: false })
  if (st.nlink > 1) return unverified()
  const opened = openChecked(path, st)
  if (!opened) return unverified()
  try {
    const text = readHead(opened.fd, Math.min(Math.max(opened.st.size, 1), maxBytes))
    if (opened.st.size > maxBytes || text === null) return unverified()
    let ok = false
    try { ok = verify(text) === true } catch { ok = false }
    return ok ? tightenOpen(opened.fd, opened.st) : unverified()
  } finally { try { closeSync(opened.fd) } catch { /* ignore */ } }
}

/**
 * Layout node used by secureTree:
 *   {
 *     anchor?: 'manifest.json',            a file name that must be a verified product file for this folder
 *                                          to count as product data at all (nothing in it is touched otherwise)
 *     files?:  [{ name: RegExp, verify?: (headText, name) => boolean }],
 *     dirs?:   [{ name: string | RegExp, layout: <node> }],
 *   }
 * `name` patterns must be anchored (^...$). `verify` sees the first HEAD_BYTES of the file as text.
 */
const HEAD_BYTES = 128

function fileRuleFor(layout, name) {
  for (const r of layout.files ?? []) if (r.name.test(name)) return r
  return null
}
function dirRuleFor(layout, name) {
  for (const d of layout.dirs ?? []) {
    if (typeof d.name === 'string' ? d.name === name : d.name.test(name)) return d
  }
  return null
}

/** Is this regular file demonstrably product data per `rule`? Reads only; changes nothing. */
function recognizesFile(path, name, lst, rule) {
  if (lst.nlink > 1) return false
  if (typeof rule.verify !== 'function') return true
  const opened = openChecked(path, lst)
  if (!opened) return false
  try {
    const head = readHead(opened.fd, HEAD_BYTES)
    if (head === null) return false
    try { return rule.verify(head, name) === true } catch { return false }
  } finally { try { closeSync(opened.fd) } catch { /* ignore */ } }
}

/** Tighten a file already recognized as product data. */
function tightenRecognizedFile(path, lst) {
  if ((lst.mode & GROUP_OTHER) === 0) return { state: 'private', changed: false }
  const opened = openChecked(path, lst)
  if (!opened) return { state: 'exposed', reason: 'not-verifiable' }
  try { return tightenOpen(opened.fd, opened.st) } finally { try { closeSync(opened.fd) } catch { /* ignore */ } }
}

function walkNode(dir, layout, ctx) {
  let recognized = 0
  let clean = true
  if (layout.anchor) {
    let ast = null
    try { ast = lstatSync(join(dir, layout.anchor)) } catch { ast = null }
    const arule = ast && ast.isFile() && !ast.isSymbolicLink() ? fileRuleFor(layout, layout.anchor) : null
    if (!arule || !recognizesFile(join(dir, layout.anchor), layout.anchor, ast, arule)) return { recognized: 0, clean: false }
  }
  const files = layout.files ?? []
  const dirs = layout.dirs ?? []
  const literalOnly = files.length === 0 && dirs.every((d) => typeof d.name === 'string')
  let names
  if (literalOnly) names = dirs.map((d) => d.name) // probe the known names; the folder is never listed
  else {
    try { names = readdirSync(dir) } catch {
      ctx.unverifiable++
      return { recognized: 0, clean: false }
    }
  }
  for (const name of names) {
    if (++ctx.seen > ctx.max) { ctx.truncated = true; clean = false; break }
    const p = join(dir, name)
    let st
    try { st = lstatSync(p) } catch { continue }
    const readable = (st.mode & GROUP_OTHER) !== 0
    if (st.isSymbolicLink()) { clean = false; continue }
    if (st.isDirectory()) {
      const drule = dirRuleFor(layout, name)
      if (!drule) { clean = false; if (readable) ctx.unrecognized++; continue }
      const r = walkNode(p, drule.layout, ctx)
      if (r.recognized === 0) { clean = false; if (readable) ctx.unrecognized++; continue }
      recognized++
      if (r.clean) {
        const t = tightenDirectory(p, st)
        if (t.state === 'private') { if (t.changed) ctx.tightened++ } else ctx.exposed++
      } else {
        clean = false
        // Holds product data but also entries we cannot prove are ours: reported, not changed.
        if (readable) ctx.exposed++
      }
      continue
    }
    if (st.isFile()) {
      const frule = fileRuleFor(layout, name)
      if (!frule || !recognizesFile(p, name, st, frule)) { clean = false; if (readable) ctx.unrecognized++; continue }
      recognized++
      const t = tightenRecognizedFile(p, st)
      if (t.state === 'private') { if (t.changed) ctx.tightened++ } else ctx.exposed++
      continue
    }
    clean = false
    if (readable) ctx.unrecognized++
  }
  return { recognized, clean }
}

/**
 * Tighten existing runtime data under `root`, limited to entries that `layout` demonstrates are product
 * data (see the header). `tightenRoot` says whether the root directory itself may be chmod-ed (true only for
 * our default data folders; false for an operator-supplied path that may be shared, where an exposed root is
 * only reported). With no `layout`, nothing below the root is read or changed.
 * Returns { state, tightened, exposed, rootExposed, truncated, unrecognized, unverifiable } where state is
 *   'absent' | 'private' (nothing to change) | 'tightened' (changed, now private) | 'exposed' | 'not-applicable'.
 * `unrecognized` counts group/other-accessible entries that were left alone because they are not provably
 * ours; they do not make the state 'exposed'. `unverifiable` counts product-named folders that could not be
 * listed, which does make it 'exposed' (protection is never claimed without evidence).
 */
export function secureTree(root, { tightenRoot = false, maxEntries = 100_000, layout = null } = {}) {
  const empty = (state, extra = {}) => ({ state, tightened: 0, exposed: 0, rootExposed: false, truncated: false, unrecognized: 0, unverifiable: 0, ...extra })
  if (!isPosix()) return empty('not-applicable')
  const top = resolve(root)
  let rootSt
  try { rootSt = lstatSync(top) } catch (e) {
    if (e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')) return empty('absent')
    return empty('exposed', { exposed: 1, rootExposed: true })
  }
  const ctx = { tightened: 0, exposed: 0, unrecognized: 0, unverifiable: 0, truncated: false, seen: 0, max: maxEntries }
  let rootExposed = false
  if ((rootSt.mode & GROUP_OTHER) !== 0) {
    if (tightenRoot && rootSt.isDirectory() && !rootSt.isSymbolicLink()) {
      const r = tightenDirectory(top, rootSt)
      if (r.state === 'private') { if (r.changed) ctx.tightened++ } else { ctx.exposed++; rootExposed = true }
    } else { ctx.exposed++; rootExposed = true }
  }
  if (layout && rootSt.isDirectory() && !rootSt.isSymbolicLink()) walkNode(top, layout, ctx)
  const state = ctx.exposed > 0 || ctx.unverifiable > 0 || ctx.truncated ? 'exposed' : ctx.tightened > 0 ? 'tightened' : 'private'
  return { state, tightened: ctx.tightened, exposed: ctx.exposed, rootExposed, truncated: ctx.truncated, unrecognized: ctx.unrecognized, unverifiable: ctx.unverifiable }
}

