'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sqlite3 = require('sqlite3');
const { open } = require('sqlite');
const { createRequire } = require('node:module');
const { attestationMessage, updateRegistryDatabase } = require('../update_registry_database');

const requireFromSaitoJs = createRequire(require.resolve('saito-js/package.json'));
const wasm = requireFromSaitoJs('saito-wasm/pkg/node');
const script = path.join(__dirname, '../update_registry_database.js');
const schema = fs.readFileSync(
  path.join(__dirname, '../../mods/registry/sql/records.sql'),
  'utf8'
);

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-registry-resign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

async function database(dir) {
  const filename = path.join(dir, 'registry.sq3');
  const db = await open({ filename, driver: sqlite3.Database });
  await db.exec(schema);
  return { filename, db };
}

test('re-signs each registry row with the supplied private key', async (t) => {
  const dir = temporary(t);
  const { filename, db } = await database(dir);
  const privateKey = wasm.generate_private_key();
  const signer = wasm.generate_public_key(privateKey);
  await db.run(
    `INSERT INTO records (identifier, publickey, unixtime, bid, bsh, lock_block, sig, signer, lc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'alice@saito',
    'UserPublicKey111',
    10,
    42,
    'block-hash',
    0,
    'old-signature',
    'OldRegistryKey',
    1
  );
  await db.run(
    `INSERT INTO records (identifier, publickey, unixtime, bid, bsh, sig, signer, lc)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    'bob@saito',
    'UserPublicKey222',
    11,
    43,
    'other-hash',
    'older-signature',
    'OldRegistryKey',
    1
  );
  await db.close();

  const result = await updateRegistryDatabase({ database: filename, privateKey });
  assert.equal(result.signer, signer);
  assert.equal(result.updated, 2);
  assert.deepEqual(result.skipped, []);
  assert.equal(fs.existsSync(result.backupFile), true);

  const check = await open({ filename, driver: sqlite3.Database });
  const rows = await check.all(
    'SELECT identifier, publickey, unixtime, bid, bsh, sig, signer, lc FROM records ORDER BY bid'
  );
  await check.close();

  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.equal(row.signer, signer);
    const message = Buffer.from(attestationMessage(row), 'utf8');
    const digest = Buffer.from(wasm.hash(message), 'hex');
    assert.equal(wasm.verify_signature(digest, row.sig, signer), true);
  }
  assert.equal(rows[0].identifier, 'alice@saito');
  assert.equal(rows[0].unixtime, 10);
  assert.equal(rows[0].lc, 1);
  assert.equal(rows[1].identifier, 'bob@saito');
});

test('leaves a row unchanged when it cannot be signed', async (t) => {
  const dir = temporary(t);
  const { filename, db } = await database(dir);
  await db.run(
    `INSERT INTO records (identifier, publickey, bid, bsh, sig, signer)
     VALUES (?, ?, ?, ?, ?, ?)`,
    'carol@saito',
    'UserPublicKey333',
    7,
    '',
    'keep-this',
    'OldRegistryKey'
  );
  await db.close();

  const privateKey = wasm.generate_private_key();
  const result = await updateRegistryDatabase({ database: filename, privateKey });
  assert.equal(result.updated, 0);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].problem, 'missing block hash');

  const check = await open({ filename, driver: sqlite3.Database });
  const row = await check.get('SELECT sig, signer FROM records');
  await check.close();
  assert.deepEqual(row, { sig: 'keep-this', signer: 'OldRegistryKey' });
});

test('command line reads the private key and does not print it', async (t) => {
  const dir = temporary(t);
  const { filename, db } = await database(dir);
  await db.run(
    `INSERT INTO records (identifier, publickey, bid, bsh, sig, signer)
     VALUES (?, ?, ?, ?, ?, ?)`,
    'dave@saito',
    'UserPublicKey444',
    9,
    'cli-hash',
    'old-signature',
    'OldRegistryKey'
  );
  await db.close();

  const privateKey = wasm.generate_private_key();
  const updated = spawnSync(
    process.execPath,
    [script, '--database', filename, '--privatekey', privateKey],
    { encoding: 'utf8' }
  );
  assert.equal(updated.status, 0);
  assert.equal(updated.stdout.includes(privateKey), false);
  assert.equal(updated.stderr.includes(privateKey), false);
  assert.match(updated.stdout, /Updated 1 of 1 records/);
  assert.match(updated.stdout, new RegExp(wasm.generate_public_key(privateKey)));

  const rejected = spawnSync(process.execPath, [script, privateKey], { encoding: 'utf8' });
  assert.equal(rejected.status, 1);
  assert.equal(rejected.stdout.includes(privateKey), false);
  assert.equal(rejected.stderr.includes(privateKey), false);
  assert.match(rejected.stderr, /Unknown argument/);
});
