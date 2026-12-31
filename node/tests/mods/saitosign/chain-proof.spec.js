const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const test = require('node:test');
const { PDFDocument, PDFName, degrees } = require('pdf-lib');
const { addSignature, documentHash, serverFinalizationMessage } = require('../../../mods/saitosign/lib/auth');
const { copy } = require('../../../mods/saitosign/lib/document');
const chain = require('../../../mods/saitosign/lib/chain-proof');
const PDF = require('../../../mods/saitosign/lib/pdf');

const ID = 'ab'.repeat(64);

function createApp() {
  const sent = [];
  return {
    sent,
    crypto: {
      hash: (value) => createHash('sha256').update(String(value)).digest('hex'),
      signMessage: (message, key) => `sig:${key}:${message}`,
      verifyMessage: (message, signature, key) => signature === `sig:${key}:${message}`
    },
    wallet: {
      getPrivateKey: async () => 'server',
      createUnsignedTransactionWithDefaultFee: async () => ({
        msg: null,
        signature: '',
        async sign() { this.signature = ID; },
        returnMessage() { return this.msg; },
        serialize_to_web() { return 'serialized'; }
      })
    },
    network: { propagateTransaction: async (tx) => sent.push(tx) }
  };
}

async function signedRecord(app, rotate = 0) {
  const source = await PDFDocument.create();
  source.addPage([612, 792]).setRotation(degrees(rotate));
  const record = {
    document: { name: 'A.pdf', pdf: [{ name: 'A.pdf', pdf: Buffer.from(await source.save()).toString('base64'), page_count: 1 }], page_count: 1 },
    users: [{ name: 'Ada', email: 'ada@example.com', publickey: 'ada', verifications: [], signatures: [] }],
    actions: [{ id: 1, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.1, width: 0.3, height: 0.08 }],
    creator: 'server',
    finalized: true
  };
  record.hash = documentHash(app, record);
  record.users[0].signatures = [addSignature(app, record.actions[0], 'ada', record.hash)];
  const message = serverFinalizationMessage(app, record);
  record.serverFinalization = { version: 1, publickey: 'server', message, signature: `sig:server:${message}`, finalized_at: '2026-12-31T20:00:00.000Z' };
  return record;
}

test('the blockchain entry carries fingerprints only', async () => {
  const app = createApp();
  const record = await signedRecord(app);
  const tx = await chain.createChainProof(app, record, 'server', 'https://example.com');
  assert.deepEqual(Object.keys(tx.msg.data), ['version', 'document_hash', 'record_hash']);
  assert.doesNotMatch(JSON.stringify(tx.msg), /ada|A\.pdf/i);
  assert.equal(record.chainProof.url, `https://example.com/saitosign/proof/${ID}`);
  assert.equal(chain.verifyChainProof(app, record), true);
  assert.equal(app.sent.length, 0);
});

test('an ID does not verify on a changed record, or one another key vouches for', async () => {
  const app = createApp();
  const record = await signedRecord(app);
  await chain.createChainProof(app, record, 'server', 'https://example.com');
  const changed = (edit) => {
    const next = JSON.parse(JSON.stringify(record));
    edit(next);
    return chain.verifyChainProof(app, next);
  };
  assert.equal(changed(() => {}), true);
  assert.equal(changed((r) => { r.users[0].name = 'Mallory'; }), false);
  assert.equal(changed((r) => { r.users[0].signatures[0].signature = 'x'; }), false);
  assert.equal(changed((r) => { r.chainProof.id = 'cd'.repeat(64); }), false);
  assert.equal(changed((r) => { r.chainProof.url = 'https://evil.example/'; }), false);
  assert.equal(changed((r) => { r.chainProof.publickey = 'other'; }), false);
});

test('nothing is recorded before everyone has signed', async () => {
  const app = createApp();
  const record = await signedRecord(app);
  delete record.serverFinalization;
  assert.equal(await chain.createChainProof(app, record, 'server', ''), null);
  assert.equal(record.chainProof, undefined);
});

test('the ID survives saving and opening a document', async () => {
  const app = createApp();
  const record = await signedRecord(app);
  await chain.createChainProof(app, record, 'server', 'https://example.com');
  assert.deepEqual(copy(record).chainProof, record.chainProof);
});

for (const rotate of [0, 90, 180, 270]) {
  test(`every page links to the record, on a page turned ${rotate}`, async () => {
    const app = createApp();
    const record = await signedRecord(app, rotate);
    await chain.createChainProof(app, record, 'server', 'https://example.com');
    const out = await PDFDocument.load(await new PDF(app).generateCompletedPDF(record, { part: 'document' }));
    const page = out.getPage(0);
    const annots = page.node.Annots();
    assert.equal(annots.size(), 2);
    const box = page.getMediaBox();
    for (let i = 0; i < annots.size(); i += 1) {
      const annot = annots.lookup(i);
      assert.match(annot.lookup(PDFName.of('A')).lookup(PDFName.of('URI')).asString(), /\/saitosign\/proof\/(ab){64}$/);
      const [l, b, r, t] = annot.lookup(PDFName.of('Rect')).asArray().map((n) => n.asNumber());
      assert.ok(l >= 0 && b >= 0 && r <= box.width && t <= box.height && r > l && t > b);
    }
  });
}

test('the public page shows the block, and says so when an ID is unknown', async () => {
  const row = { proof_id: ID, document_hash: 'd1', record_hash: 'r1', block_id: 7, block_hash: 'bh', block_time: 1798743555000 };
  const mod = { database: { readProof: async (id) => (id === ID ? row : null) } };
  const found = await chain.proofPage(mod, ID.toUpperCase());
  assert.equal(found.status, 200);
  assert.match(found.html, /Recorded on the Saito blockchain/);
  assert.match(found.html, /d1/);
  assert.equal((await chain.proofPage(mod, 'cd'.repeat(64))).status, 404);
  assert.equal((await chain.proofPage(mod, '<script>')).status, 404);
  row.block_id = null;
  assert.match((await chain.proofPage(mod, ID)).html, /On its way/);
});

test('the same record always gives the same file, and another record a different one', async () => {
  const app = createApp();
  const record = await signedRecord(app);
  await chain.createChainProof(app, record, 'server', 'https://example.com');
  for (const part of ['document', 'certificate', 'both']) {
    const [one, two, elsewhere] = await Promise.all(['America/Vancouver', 'America/Vancouver', 'Asia/Tokyo'].map(async (timeZone) => (
      Buffer.from(await new PDF(app).generateCompletedPDF(copy(record), { part, timeZone })))));
    assert.ok(one.equals(two), part);
    if (part !== 'document') assert.ok(!one.equals(elsewhere), part);
  }
});
