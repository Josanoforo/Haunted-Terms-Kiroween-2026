// Read-only configuration check for connected (paid) mode. Writes nothing and
// never repairs the ledger. Exit 1 with a reason on any problem.
import { statSync, accessSync, constants } from 'node:fs';
import { dirname } from 'node:path';

const MAX_CEILING_USD = 25;
const refuse = (reason) => { console.error('REFUSING TO START: ' + reason); process.exit(1); };

if (!(process.env.ANTHROPIC_API_KEY || '').trim()) refuse('ANTHROPIC_API_KEY is not set.');
if (!(process.env.PUBLIC_ORIGIN || '').trim()) refuse('PUBLIC_ORIGIN is not set.');

const rawCeiling = (process.env.HT_SPEND_CEILING_USD || '').trim();
const ceiling = /^\d+(\.\d+)?$/.test(rawCeiling) ? Number(rawCeiling) : NaN;
if (!Number.isFinite(ceiling) || ceiling <= 0 || ceiling > MAX_CEILING_USD) {
  refuse('HT_SPEND_CEILING_USD must be a finite number greater than 0 and at most ' + MAX_CEILING_USD + '.');
}

const ledgerPath = process.env.HT_LEDGER_PATH || '/data/spend-ledger.json';
const dataDir = dirname(ledgerPath);
try {
  if (!statSync(dataDir).isDirectory()) throw new Error('not a directory');
  accessSync(dataDir, constants.R_OK | constants.W_OK | constants.X_OK);
} catch {
  refuse('the data directory ' + dataDir + ' is missing or not readable and writable.');
}

// Reuse the backend's own validator. server.mjs only listens when it is the
// entry script, so importing it here starts nothing.
const { inspectLedger } = await import('./backend/server.mjs');
const inspected = inspectLedger(ledgerPath);
if (inspected.state !== 'ok') {
  refuse('the spend ledger at ' + ledgerPath + ' is ' + inspected.state + '. It was not created, repaired or changed.');
}
// No aggregate balance check here: unknownOutcomeUsd is already part of spentUsd, and the engine admits or
// refuses each paid call itself. A depleted budget must still start the service so owners can read their
// existing reviews; new paid work is refused per call by the engine.
console.log(JSON.stringify({ preflight: 'ok', ceilingUsd: ceiling }));
