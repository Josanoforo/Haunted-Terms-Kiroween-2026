/**
 * init-ledger.mjs - deliberate, operator-run creation of a NEW spend ledger.
 *
 * WHY THIS EXISTS. The server never creates, repairs, moves or replaces a spend ledger, at startup or on a
 * request. A missing, malformed or unreadable ledger makes every paid request answer 503 `ledger-unreadable`
 * (local reading and everything that does not spend keeps working) until a valid ledger is in place. So a
 * restart, a crash, a wrong working folder or a wrong HT_LEDGER_PATH can never silently reset the budget.
 *
 * WHEN TO USE IT (only these two cases):
 *   1. First installation: there has never been a ledger for this budget.
 *   2. A new, independent budget scope that you have explicitly authorized: the new ledger starts at zero
 *      spend and is NOT linked to any earlier one.
 *
 *   node backend/init-ledger.mjs --confirm-new-ledger [--path <file>]
 *
 * WHAT IT DOES NOT DO. It does NOT recover historical spend. A new ledger records ZERO spend, so the ceiling
 * (HT_SPEND_CEILING_USD) applies to money spent from now on only. If a ledger existed and was lost or
 * damaged, restore it from a backup (or reconstruct the balance from the provider's billing records and
 * decide the ceiling accordingly) instead of creating a zero one. Do not run this against a budget whose
 * earlier spend still counts.
 *
 * SAFETY RULES.
 *   - It refuses to touch ANY existing file at the target path (valid, malformed or empty). Look at it,
 *     keep a copy, move it aside by hand, then run this. Creation is exclusive and atomic: a racing writer
 *     can never be overwritten.
 *   - If it finds evidence of earlier use (ledger files already set aside as spend-ledger.corrupt-*.json
 *     next to the target, or request records in the raw-results folder) it refuses unless you also pass
 *     --accept-unrecovered-history, which states that you understand the earlier spend is not carried over.
 *   - The ledger is created owner-only (0600; a missing folder 0700) on POSIX, and records no ceiling.
 *   - Stop the backend first, or start it afterwards: a running server only reads the ledger when a request
 *     arrives, so a ledger created while it runs becomes usable without a restart, but the intent is that
 *     you create it BEFORE the first start.
 *
 * Default path is the server's own (HT_LEDGER_PATH, else backend/spend-ledger.json). Exit codes:
 * 0 created; 1 not created (exists / write failed / history evidence without acknowledgement); 2 missing
 * confirmation flag.
 */
import { resolve } from 'node:path'
import { createNewLedger, ledgerHistoryEvidence, LEDGER_PATH } from './server.mjs'

const argv = process.argv.slice(2)
const i = argv.indexOf('--path')
const path = i >= 0 && argv[i + 1] ? resolve(argv[i + 1]) : undefined
const target = path ?? LEDGER_PATH

if (!argv.includes('--confirm-new-ledger')) {
  process.stderr.write(
    'Refusing: pass --confirm-new-ledger to create a NEW ledger with ZERO spend recorded.\n' +
    'This does not recover any earlier spend. Use it only for a first installation or an explicitly authorized new independent budget scope.\n',
  )
  process.exit(2)
}

const evidence = ledgerHistoryEvidence(target)
if (evidence.length > 0 && !argv.includes('--accept-unrecovered-history')) {
  process.stderr.write(
    'Refusing: there is evidence of earlier use of this installation:\n' +
    evidence.map((e) => '  - ' + e + '\n').join('') +
    'A new ledger starts at ZERO and does NOT carry that spend. If that is really what you want (a new independent budget scope), repeat the command with --accept-unrecovered-history. Otherwise restore the previous ledger from a backup.\n',
  )
  process.exit(1)
}

const r = createNewLedger(target)
if (!r.ok) {
  process.stderr.write('Not created: ' + r.reason + (r.reason === 'exists' ? ' (an existing file is never overwritten; keep a copy, move it aside by hand if you really intend a new budget)' : '') + '\n')
  process.exit(1)
}
process.stdout.write('New ledger created: ' + target + '\nIt records ZERO spend and does not recover earlier spend. Set HT_SPEND_CEILING_USD for this budget.\n')
