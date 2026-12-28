#!/usr/bin/env node

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');

const projectRoot = path.resolve(__dirname, '..');
const defaultDatabase = path.join(projectRoot, 'data', 'registry.sq3');

function usage() {
  console.log(`Usage: node scripts/update_registry_database.js --privatekey <hex> [options]

Re-signs every registry record with the public key derived from the given
private key. The signed message is identifier + publickey + bid + bsh.
The private key is read from the command line and is not stored in this script.

Stop the registry process before running this. Rows that cannot form that
message are left unchanged.

Options:
  --privatekey HEX   64-character hexadecimal private key
  --database PATH    registry SQLite file (default: data/registry.sq3)
  --help             show this help`);
}

function parseArguments(argv) {
  const args = {
    database: defaultDatabase,
    privateKey: ''
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help') {
      usage();
      process.exit(0);
    }
    if (arg === '--privatekey') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('--privatekey requires a key');
      }
      args.privateKey = value;
      continue;
    }
    if (arg === '--database') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error('--database requires a path');
      }
      args.database = path.resolve(process.cwd(), value);
      continue;
    }
    throw new Error(arg.startsWith('--') ? `Unknown argument: ${arg}` : 'Unknown argument');
  }

  if (!/^[0-9a-fA-F]{64}$/.test(args.privateKey)) {
    throw new Error('--privatekey must be 64 hexadecimal characters');
  }
  return args;
}

function loadWasm() {
  const { createRequire } = require('node:module');
  const requireFromSaitoJs = createRequire(require.resolve('saito-js/package.json'));
  const wasm = requireFromSaitoJs('saito-wasm/pkg/node');
  return wasm.default || wasm;
}

function attestationMessage(row) {
  return `${row.identifier}${row.publickey}${row.bid}${row.bsh}`;
}

function rowProblem(row) {
  if (!Number.isSafeInteger(row.id) || row.id < 1) {
    return 'missing id';
  }
  if (typeof row.identifier !== 'string' || row.identifier.length < 1) {
    return 'missing identifier';
  }
  if (typeof row.publickey !== 'string' || row.publickey.length < 1) {
    return 'missing public key';
  }
  if (!Number.isSafeInteger(row.bid) || row.bid < 0) {
    return 'missing block id';
  }
  if (typeof row.bsh !== 'string' || row.bsh.length < 1) {
    return 'missing block hash';
  }
  return '';
}

function signAttestation(wasm, row, privateKey) {
  const message = Buffer.from(attestationMessage(row), 'utf8');
  let signature;
  try {
    signature = String(wasm.sign_buffer(message, privateKey));
  } catch (err) {
    throw new Error(`Could not sign registry row ${row.id}`);
  }
  return signature;
}

async function updateRegistryDatabase({ database, privateKey, backup = true } = {}) {
  if (!/^[0-9a-fA-F]{64}$/.test(privateKey || '')) {
    throw new Error('Private key must be 64 hexadecimal characters');
  }
  if (!database || !fs.existsSync(database)) {
    throw new Error('Registry database was not found');
  }

  const wasm = loadWasm();
  let signer;
  try {
    signer = String(wasm.generate_public_key(privateKey));
  } catch (err) {
    throw new Error('Private key could not be read');
  }

  const db = await open({
    filename: database,
    driver: sqlite3.Database,
    mode: sqlite3.OPEN_READWRITE
  });

  try {
    const rows = await db.all(
      `SELECT id, identifier, publickey, bid, bsh, sig, signer
         FROM records
        ORDER BY id`
    );

    let backupFile = '';
    if (backup && rows.length > 0) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      backupFile = `${database}.resign-backup-${stamp}`;
      await db.exec(`VACUUM INTO ${sqlString(backupFile)}`);
    }

    const skipped = [];
    let updated = 0;

    await db.exec('BEGIN IMMEDIATE');
    try {
      for (const row of rows) {
        const problem = rowProblem(row);
        if (problem) {
          skipped.push({ id: row.id, identifier: row.identifier, problem });
          continue;
        }

        const signature = signAttestation(wasm, row, privateKey);
        const digest = Buffer.from(wasm.hash(Buffer.from(attestationMessage(row), 'utf8')), 'hex');
        if (wasm.verify_signature(digest, signature, signer) !== true) {
          throw new Error(`Signature check failed for registry row ${row.id}`);
        }

        const result = await db.run(
          `UPDATE records
              SET sig = $sig, signer = $signer
            WHERE id = $id`,
          { $sig: signature, $signer: signer, $id: row.id }
        );
        if (result.changes !== 1) {
          throw new Error(`Registry row ${row.id} was not updated`);
        }
        updated += 1;
      }
      await db.exec('COMMIT');
    } catch (err) {
      await db.exec('ROLLBACK');
      throw err;
    }

    return { signer, updated, skipped, backupFile, total: rows.length };
  } finally {
    await db.close();
  }
}

function sqlString(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

async function main() {
  const args = parseArguments(process.argv.slice(2));
  const result = await updateRegistryDatabase(args);
  console.log(`Registry signer: ${result.signer}`);
  console.log(`Updated ${result.updated} of ${result.total} records`);
  if (result.backupFile) {
    console.log(`Backup: ${result.backupFile}`);
  }
  for (const row of result.skipped) {
    console.log(`Skipped row ${row.id}: ${row.problem}`);
  }
  if (result.skipped.length > 0) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message || 'Registry database update failed');
    process.exit(1);
  });
}

module.exports = {
  parseArguments,
  attestationMessage,
  updateRegistryDatabase
};
