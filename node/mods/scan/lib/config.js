const path = require('node:path');
const { Pool } = require('pg');
const { ScanDatabase } = require('./database');
const { savedSettings, connectionParams, networkName } = require('./postgres-settings');

const nodeRoot = path.resolve(__dirname, '../../..');

async function openStore({ options = {}, network, initialize = false, dataDirectory } = {}) {
  // A reset testnet needs its own incarnation name even if it reuses the same VM.
  const saved = await savedSettings(dataDirectory);
  const selected = saved?.network || process.env.SAITOSCAN_NETWORK || options.scan?.network;
  if (network && selected && network !== selected) {
    throw new Error('Requested network differs from the configured SaitoScan network');
  }
  network = network || selected;
  if (typeof network !== 'string' || !networkName.test(network)) {
    throw new Error('Set SAITOSCAN_NETWORK to the network and chain incarnation being indexed');
  }
  const connectionString = process.env.SAITOSCAN_DATABASE_URL;
  if (!saved && !connectionString && !process.env.PGDATABASE) {
    throw new Error('Set SAITOSCAN_DATABASE_URL or the PostgreSQL PGDATABASE connection settings');
  }
  const pool = new Pool({
    ...(saved ? connectionParams(saved) : { connectionString }),
    max: 4,
    application_name: 'saitoscan',
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
    options: '-c lock_timeout=3000 -c statement_timeout=60000'
  });
  // A suspended VM can return with expired idle sockets. pg replaces them on checkout.
  pool.on('error', (err) =>
    console.warn('SaitoScan idle connection closed', err.code || 'connection error')
  );
  try {
    const store = new ScanDatabase(pool, network);
    if (initialize) await store.initialize();
    else await store.checkSchema();
    const source = dataDirectory
      ? path.resolve(dataDirectory, 'blocks')
      : path.resolve(process.env.SAITOSCAN_BLOCKS || path.join(nodeRoot, 'data', 'blocks'));
    return { pool, store, network, source };
  } catch (err) {
    await pool.end();
    throw err;
  }
}

module.exports = { openStore };
