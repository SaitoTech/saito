#!/usr/bin/env node
const { parseArgs } = require('node:util');

const usage = `Usage (from node/):
  node mods/scan/scripts/ingest-blocks.js migrate [--network NAME]
  node mods/scan/scripts/ingest-blocks.js run [--source DIR] [--recursive]
  node mods/scan/scripts/ingest-blocks.js import --source DIR [--recursive]
  node mods/scan/scripts/ingest-blocks.js verify
  node mods/scan/scripts/ingest-blocks.js status [--run-id UUID]

Use the connection saved in Admin, SAITOSCAN_DATABASE_URL, or PG* with PGDATABASE.
SAITOSCAN_NETWORK or --network identifies the chain incarnation.
run defaults to SAITOSCAN_BLOCKS or data/blocks; it verifies from the Core tip
recorded by the live module. --progress jsonl writes machine-readable progress
to stderr. The final result is JSON on stdout. Re-run after a shutdown to resume
from committed file fingerprints. Exit 2 = partial, 1 = error, 130 = interrupted.`;

function progressLine(row, json) {
  if (json) return JSON.stringify(row);
  return Object.entries(row)
    .filter(([key, v]) => key !== 'recent_errors' && v != null && typeof v !== 'object')
    .map(([key, v]) => key + '=' + v)
    .join(' ');
}

async function main(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      recursive: { type: 'boolean' },
      source: { type: 'string' },
      network: { type: 'string' },
      progress: { type: 'string' },
      'run-id': { type: 'string' }
    }
  });
  if (values.help) {
    console.log(usage);
    return 0;
  }
  const [mode] = positionals;
  if (positionals.length !== 1 || !['migrate', 'run', 'import', 'verify', 'status'].includes(mode))
    throw new Error(usage);
  if (mode === 'import' && !values.source) throw new Error('import requires --source DIR');
  if ((values.source || values.recursive) && !['run', 'import'].includes(mode))
    throw new Error('--source and --recursive require run or import');
  if (values.progress && !['human', 'jsonl'].includes(values.progress))
    throw new Error('--progress must be human or jsonl');
  if (values['run-id'] && mode !== 'status') throw new Error('--run-id requires status');
  const { openStore } = require('../lib/config');
  const { scanDirectory, withContentionRetry } = require('../lib/ingest');
  const { store, pool, network, source } = await openStore({
    network: values.network,
    initialize: mode === 'migrate'
  });
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  const report = (row) => console.error(progressLine(row, values.progress === 'jsonl'));
  let imported, verifyTimer;
  try {
    if (mode === 'migrate') {
      console.log(JSON.stringify({ network, schema: 'ready' }));
      return 0;
    }
    if (mode === 'status') {
      const status = await store.status(values['run-id']);
      console.log(JSON.stringify(status));
      return values['run-id'] && !status.run ? 2 : 0;
    }
    if (mode !== 'verify') {
      imported = await scanDirectory({
        store,
        source: values.source || source,
        recursive: values.recursive,
        signal: controller.signal,
        onProgress: report
      });
    }
    let verification;
    if (mode !== 'import' && !controller.signal.aborted) {
      let latest = { network, run_id: imported?.run_id, phase: 'verify' };
      report(latest);
      verifyTimer = setInterval(() => report(latest), 3000);
      verifyTimer.unref();
      verification = await withContentionRetry(
        () =>
          store.verify({
            summarize: true,
            signal: controller.signal,
            onProgress: (row) => {
              latest = { ...latest, ...row };
            }
          }),
        controller.signal,
        () => report({ ...latest, phase: 'retry-lock' })
      );
      report({ ...latest, ...verification });
    }
    const partial = imported?.failed || (verification && !verification.complete);
    const phase = controller.signal.aborted ? 'interrupted' : partial ? 'partial' : 'complete';
    const result = { ...imported, network, phase, verification };
    if (imported) await store.saveRun(imported.run_id, phase, result);
    console.log(JSON.stringify(result));
    return controller.signal.aborted ? 130 : partial ? 2 : 0;
  } catch (err) {
    if (controller.signal.aborted) return 130;
    throw err;
  } finally {
    clearInterval(verifyTimer);
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    await pool.end();
  }
}

if (require.main === module)
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      console.error(err.message);
      process.exitCode = 1;
    });

module.exports = { main };
