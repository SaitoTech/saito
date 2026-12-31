const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const { createHash, randomBytes } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const lib = '../../../mods/saitosign/lib/';
const { signingDeadline, warningTime, deadlineText } = require(lib + 'deadline');
const SaitoSignDatabase = require(lib + 'database');
// share-client pulls in the TypeScript wallet code, which this runner cannot load.
const shareClient = { documentFromStored: async () => { throw new Error('unreadable'); } };
const clientPath = require.resolve(lib + 'share-client');
require.cache[clientPath] = { id: clientPath, filename: clientPath, loaded: true, exports: shareClient };
const { handleShareRequest } = require(lib + 'share-server');
const { sweepDocuments, extendPage, extendDocument, extendKey } = require(lib + 'share-expiry');

const ZONE = 'America/Vancouver';
const HOUR = 60 * 60 * 1000;

function server() {
  const real = new DatabaseSync(':memory:');
  const db = {
    exec: async (sql) => real.exec(sql),
    all: async (sql, params) => (params ? real.prepare(sql).all(params) : real.prepare(sql).all()),
    run: async (sql, params) => real.prepare(sql).run(params)
  };
  const mail = [];
  const app = {
    crypto: {
      hash: (value) => createHash('sha256').update(String(value)).digest('hex'),
      generateSecureRandomBytes: (length) => randomBytes(length),
      verifyMessage: () => true
    },
    wallet: { getPrivateKey: async () => 'server-private' },
    options: { server: { endpoint: { protocol: 'https', host: 'saito.example', port: 443 } } },
    storage: { returnFileSystem: () => fs, returnDatabaseByName: async () => db },
    modules: { returnModule: () => ({ sendMail: async (message) => { mail.push(message); } }) }
  };
  const mod = { app, dbname: 'saitosign' };
  mod.database = new SaitoSignDatabase(app, mod);
  return { mod, mail, real };
}

async function sent(mod, extra = {}) {
  const created = await handleShareRequest(mod, {
    action: 'create', document: { format: 'saitosign-zip', archive: 'QUJD' }, is_encrypted: false, purpose: 'sign',
    recipients: [{ email: 'john@example.com', signerIndex: 0 }, { email: 'mary@example.com', signerIndex: 1 }],
    originator_name: 'Arnold', originator_email: 'arnold@example.com', document_name: 'Offer.pdf', time_zone: ZONE, ...extra
  });
  assert.equal(created.success, true, created.error);
  return created;
}

// Mary has signed, John has not.
function withJohnWaiting(run) {
  const before = shareClient.documentFromStored;
  shareClient.documentFromStored = async () => ({ users: [{ name: 'John', email: 'john@example.com' }, { name: 'Mary', email: 'mary@example.com' }], actions: [{ id: 1, user: 0, page: 1, type: 'signature' }] });
  return Promise.resolve(run()).finally(() => { shareClient.documentFromStored = before; });
}

test('five business days, to the end of the day where the sender is', () => {
  const day = (iso) => deadlineText(signingDeadline(Date.parse(iso), ZONE), ZONE);
  assert.equal(day('2027-02-01T18:00:00Z'), 'Monday, February 8, 2027');
  assert.equal(day('2027-02-06T18:00:00Z'), 'Friday, February 12, 2027'); // sent on a Saturday
  assert.equal(day('2027-02-06T03:00:00Z'), 'Friday, February 12, 2027'); // still Friday evening in Vancouver
  const monday = signingDeadline(Date.parse('2027-02-01T18:00:00Z'), 'America/New_York');
  assert.equal(new Date(monday).toISOString(), '2027-02-09T04:59:59.000Z');
  assert.equal(deadlineText(warningTime(monday, 'America/New_York'), 'America/New_York'), 'Friday, February 5, 2027');
});

test('the invitation gives the deadline, and explains the photo only when one is asked for', async () => {
  const { mod, mail } = server();
  const plain = await sent(mod);
  await handleShareRequest(mod, { action: 'invite', document_id: plain.document_id, token: plain.token });
  assert.equal(mail.length, 2);
  assert.match(mail[0].html, new RegExp(`Please sign by the end of ${deadlineText(plain.expires_at, ZONE)}`));
  assert.doesNotMatch(mail[0].html, /photo/);
  const photo = await sent(mod, { asks: { photo: true } });
  await handleShareRequest(mod, { action: 'invite', document_id: photo.document_id, token: photo.token });
  assert.match(mail[2].html, /Arnold has asked you to take a photo of yourself when you sign/);
  assert.match(mail[2].html, /Everyone with the link to this document can see it/);
});

test('the sender is warned once, and an ignored document is deleted at the deadline', async () => {
  const { mod, mail, real } = server();
  const doc = await sent(mod);
  const warnAt = warningTime(doc.expires_at, ZONE);
  await withJohnWaiting(async () => {
    await sweepDocuments(mod, warnAt - HOUR);
    assert.equal(mail.length, 0);
    await sweepDocuments(mod, warnAt);
    await sweepDocuments(mod, warnAt + HOUR);
  });
  assert.equal(mail.length, 1);
  assert.equal(mail[0].to, 'arnold@example.com');
  assert.match(mail[0].html, /Still to sign: John\./);
  assert.match(mail[0].html, /saitosign\/extend\?id=/);
  await sweepDocuments(mod, doc.expires_at + 1);
  assert.equal(mail.length, 2);
  assert.match(mail[1].subject, /Not signed in time: Offer\.pdf/);
  assert.equal(real.prepare('SELECT COUNT(*) AS n FROM satosign_documents').get().n, 0);
  assert.equal(real.prepare('SELECT COUNT(*) AS n FROM satosign_shares').get().n, 0);
  const gone = await handleShareRequest(mod, { action: 'fetch', document_id: doc.document_id, token: doc.token });
  assert.match(gone.error, /Ask the sender to send it again/);
});

test('the sender can give more time, and only those still to sign are reminded', async () => {
  const { mod, mail } = server();
  const doc = await sent(mod);
  await handleShareRequest(mod, { action: 'invite', document_id: doc.document_id, token: doc.token });
  mail.length = 0;
  const key = await extendKey(mod.app, doc.document_id);
  // Opening the link, as mail scanners do, changes nothing.
  const page = await extendPage(mod, { id: doc.document_id, key });
  assert.match(page, /<form method="post"/);
  assert.equal((await mod.database.getDocumentMetadata(doc.document_id)).expires_at, doc.expires_at);
  // A signer has the document token, not this key.
  assert.match((await extendDocument(mod, doc.document_id, doc.token)).error, /not valid/);
  const later = Date.now() + 3 * 24 * HOUR;
  await withJohnWaiting(async () => {
    const first = await extendDocument(mod, doc.document_id, key, later);
    assert.deepEqual(first.reminded, ['John']);
    assert.deepEqual((await extendDocument(mod, doc.document_id, key, later)).reminded, []);
  });
  assert.deepEqual(mail.map((message) => message.to), ['john@example.com']);
  assert.match(mail[0].html, /#verify=/);
  const expiry = (await mod.database.getDocumentMetadata(doc.document_id)).expires_at;
  assert.equal(expiry, signingDeadline(later, ZONE));
  // The new deadline gets its own warning.
  await sweepDocuments(mod, warningTime(expiry, ZONE));
  assert.equal(mail.length, 2);
});

test('a finished document keeps its 30 days, without warnings or extension', async () => {
  const { mod, mail } = server();
  const doc = await sent(mod);
  const final = Date.now() + 30 * 24 * HOUR;
  assert.equal(await mod.database.setExpiry(doc.document_id, doc.expires_at, final), true);
  await sweepDocuments(mod, final - HOUR);
  assert.match((await extendDocument(mod, doc.document_id, await extendKey(mod.app, doc.document_id))).error, /Everyone has signed/);
  await sweepDocuments(mod, final + 1);
  assert.equal(mail.length, 0);
  assert.equal(await mod.database.getDocumentMetadata(doc.document_id), null);
});

test('documents sent before deadlines existed start their five days now', async () => {
  const { mod, mail, real } = server();
  const doc = await sent(mod);
  real.exec("UPDATE satosign_documents SET expires_at = NULL; UPDATE satosign_shares SET settings = NULL");
  const now = Date.parse('2027-02-01T18:00:00Z');
  await sweepDocuments(mod, now);
  assert.equal((await mod.database.getDocumentMetadata(doc.document_id)).expires_at, signingDeadline(now, 'UTC'));
  assert.equal(mail.length, 0);
});

test('deleting a finished document leaves its blockchain proof, still readable six years later', async () => {
  const { proofPage } = require(lib + 'chain-proof');
  const { mod } = server();
  const now = Date.now();
  const id = 'ab'.repeat(64);
  const saved = await mod.database.saveDocument({ document: { name: 'A.pdf' }, users: [], actions: [] }, { expiresAt: now + HOUR });
  await mod.database.saveProof({ id, document_hash: 'd1', record_hash: 'r1', tx_data: 'tx' }, now);
  await mod.database.confirmProof(id, { document_hash: 'd1', record_hash: 'r1', block_id: 7, block_hash: 'bh', block_time: now });
  await mod.database.saveFile({ file_hash: 'cd'.repeat(32), proof_id: id, part: 'document' }, now);
  await sweepDocuments(mod, now + 6 * 366 * 24 * HOUR);
  assert.equal(await mod.database.readRow(saved.document_id), null);
  const page = await proofPage(mod, id);
  assert.equal(page.status, 200);
  assert.match(page.html, /Recorded on the Saito blockchain/);
  const { checkFile } = require(lib + 'file-check');
  assert.deepEqual(await checkFile(mod, 'cd'.repeat(32), id), { match: true, part: 'signed document', id, same: true, recorded: true });
  assert.equal((await checkFile(mod, 'cd'.repeat(32), 'ef'.repeat(64))).same, false);
  assert.deepEqual(await checkFile(mod, 'ce'.repeat(32), id), { match: false });
  assert.deepEqual(await checkFile(mod, "' OR 1=1", id), { match: false });
});
