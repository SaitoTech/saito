const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const test = require('node:test');
const lib = '../../../mods/saitosign/lib/';
const { VERSIONS, createAcceptance, saveAcceptance } = require(lib + 'legal');
const { legalPage } = require(lib + 'legal-page');
const SaitoSignDatabase = require(lib + 'database');

function server() {
  const real = new DatabaseSync(':memory:');
  const db = { exec: async (sql) => real.exec(sql), all: async (sql, params) => (params ? real.prepare(sql).all(params) : real.prepare(sql).all()), run: async (sql, params) => real.prepare(sql).run(params) };
  const app = {
    crypto: { signMessage: (message, key) => `sig:${key}:${message}`, verifyMessage: (message, signature, key) => signature === `sig:${key}:${message}` },
    wallet: { getPrivateKey: async () => 'ada' },
    storage: { returnFileSystem: () => fs, returnDatabaseByName: async () => db }
  };
  const mod = { app, dbname: 'saitosign' };
  mod.database = new SaitoSignDatabase(app, mod);
  return { mod, rows: () => real.prepare('SELECT * FROM satosign_acceptances').all() };
}

const PERSON = { role: 'signer', publickey: 'ada', email: 'Ada@example.com', document_hash: 'h1' };

test('the version, person, document and time are kept, once', async () => {
  const { mod, rows } = server();
  const entry = await createAcceptance(mod.app, { role: 'signer', name: 'Ada', email: 'ada@example.com', document_hash: 'h1' });
  assert.equal(await saveAcceptance(mod, entry, PERSON), true);
  assert.equal(await saveAcceptance(mod, entry, PERSON), true);
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].terms, VERSIONS.terms);
  assert.equal(rows()[0].email, 'ada@example.com');
});

test('an acceptance that was changed, or belongs to someone else, is not kept', async () => {
  const { mod, rows } = server();
  const entry = await createAcceptance(mod.app, { role: 'signer', name: 'Ada', email: 'ada@example.com', document_hash: 'h1' });
  assert.equal(await saveAcceptance(mod, { ...entry, terms: '9.0' }, PERSON), false);
  assert.equal(await saveAcceptance(mod, entry, { ...PERSON, publickey: 'ben' }), false);
  assert.equal(await saveAcceptance(mod, entry, { ...PERSON, email: 'ben@example.com' }), false);
  assert.equal(await saveAcceptance(mod, entry, { ...PERSON, document_hash: 'h2' }), false);
  assert.equal(await saveAcceptance(mod, undefined, PERSON), false);
  await mod.database.ensureSchema();
  assert.equal(rows().length, 0);
});

test('acceptances are deleted after six years, as the Privacy Policy says', async () => {
  const { mod, rows } = server();
  const { sweepDocuments } = require(lib + 'share-expiry');
  const now = Date.now();
  const entry = await createAcceptance(mod.app, { role: 'signer', name: 'Ada', email: 'ada@example.com', document_hash: 'h1' });
  await saveAcceptance(mod, entry, PERSON, now);
  await sweepDocuments(mod, now + 5.9 * 365.25 * 86400000);
  assert.equal(rows().length, 1);
  await sweepDocuments(mod, now + 6.1 * 365.25 * 86400000);
  assert.equal(rows().length, 0);
});

test('the pages show the version people accept, and nothing else can be read', () => {
  for (const name of ['terms', 'privacy']) {
    assert.match(legalPage(name), new RegExp(`Version ${VERSIONS[name].replace('.', '\\.')}`));
    assert.doesNotMatch(legalPage(name), /\*\*|^\| /m);
  }
  assert.equal(legalPage('terms', '9.9'), null);
  assert.equal(legalPage('terms', '../../package'), null);
  assert.equal(legalPage('secrets'), null);
});
