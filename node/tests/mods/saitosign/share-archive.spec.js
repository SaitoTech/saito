const assert = require('node:assert/strict');
const test = require('node:test');
const { hydrate } = require('../../../mods/saitosign/lib/document');
const { serializeDocument, DocumentStoreError } = require('../../../mods/saitosign/lib/database');
const { zipDocumentTransaction, textFromZip } = require('../../../mods/saitosign/lib/archive');
const { readZip } = require('../../../mods/saitosign/lib/zip');

test('an empty SaitoSign zip is rejected instead of being stored as a blank document', () => {
  assert.throws(
    () => serializeDocument({ format: 'saitosign-zip', archive: '' }),
    (err) => err instanceof DocumentStoreError && err.message === 'The SaitoSign document archive is empty.'
  );
  const stored = JSON.parse(serializeDocument({ format: 'saitosign-zip', archive: 'abc' }));
  assert.deepEqual(stored, { format: 'saitosign-zip', archive: 'abc' });
});

test('opening a stored document with no PDF says the document did not contain one', async () => {
  await assert.rejects(
    () => hydrate({ document: { pdf: [] }, users: [], actions: [] }),
    { message: 'The stored document did not contain a PDF.' }
  );
  await assert.rejects(
    () => hydrate({ document: { pdf: [{ name: 'blank.pdf', pdf: '   ' }] }, users: [], actions: [] }),
    { message: 'The stored document did not contain a PDF.' }
  );
});

test('opening PDF bytes that are not a PDF still reports that', async () => {
  const pdf = Buffer.from('hello').toString('base64');
  await assert.rejects(
    () => hydrate({ document: { pdf: [{ name: 'note.pdf', pdf }] }, users: [], actions: [] }),
    { message: 'not a pdf' }
  );
});

test('the ZIP keeps existing documents and exports signer evidence into collision-safe folders', async () => {
  const photo = `data:image/jpeg;base64,${Buffer.from('photo-bytes').toString('base64')}`;
  const passport = `data:image/png;base64,${Buffer.from('passport-bytes').toString('base64')}`;
  const record = {
    document: { name: 'Agreement.pdf', pdf: [{ name: 'Agreement.pdf', pdf: Buffer.from('%PDF').toString('base64') }] },
    users: [
      { name: 'Alex Smith', email: 'alex@example.test', publickey: 'key-a', signatures: [{ id: 1, signature: 'raw-sig-a', document_hash: 'hash-a' }, { id: 4, signature: 'raw-sig-a2', document_hash: 'hash-a' }], verifications: [{ method: 'photo', publickey: 'key-a', message: 'photo proof', signature: 'photo-sig', photo }] },
      { name: 'Alex Smith', email: 'alex2@example.test', publickey: 'key-b', signatures: [{ id: 2, signature: 'raw-sig-b', document_hash: 'hash-b' }], verifications: [{ method: 'passport', publickey: 'key-b', message: 'passport proof', signature: 'passport-sig', image: passport }] },
      { name: 'Jamie Lee', email: 'jamie@example.test', publickey: 'key-c', signatures: [{ id: 3, signature: 'raw-sig-c' }], verifications: [] }
    ],
    actions: [
      { id: 1, user: 0, type: 'signature', page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.1, group: 'g1' },
      { id: 2, user: 1, type: 'initial', page: 2, x: 0.2, y: 0.3, width: 0.2, height: 0.1 },
      { id: 3, user: 2, type: 'signature', page: 3, x: 0.3, y: 0.4, width: 0.3, height: 0.1 },
      { id: 4, user: 0, type: 'signature', page: 4, x: 0.4, y: 0.5, width: 0.3, height: 0.1 }
    ]
  };
  const timestamp = Date.UTC(2026, 10, 30);
  const tx = { timestamp, serialize_to_web: () => '{"t":"transaction","m":{}}' };
  const app = { wallet: { publicKey: 'server-key' } };
  const archive = await zipDocumentTransaction(app, record, tx);
  const entries = await readZip(archive.bytes);
  const byName = new Map(entries.map((entry) => [entry.name, entry.data]));
  const text = (name) => new TextDecoder().decode(byName.get(name));

  assert.equal(archive.filename, 'Agreement.zip');
  assert.deepEqual(Array.from(byName.get('PDFs/Agreement.pdf')), Array.from(Buffer.from('%PDF')));
  assert.equal(text('Agreement.saitosign'), '{"t":"transaction","m":{}}');
  assert.match(text('readme.txt'), /created on 2026-11-30 by the SaitoSign server identified by publickey server-key/);
  assert.match(text('readme.txt'), /Agreement\.saitosign/);
  assert.ok(byName.has('signers/Alex_Smith/signatures.json'));
  assert.ok(byName.has('signers/Alex_Smith_2/signatures.json'));
  assert.ok(byName.has('signers/Jamie_Lee/signatures.json'));
  const first = JSON.parse(text('signers/Alex_Smith/signatures.json'));
  const second = JSON.parse(text('signers/Alex_Smith_2/signatures.json'));
  const third = JSON.parse(text('signers/Jamie_Lee/signatures.json'));
  assert.equal(first.signer.email, 'alex@example.test');
  assert.equal(first.signatures[0].signature, 'raw-sig-a');
  assert.equal(first.signatures.length, 2);
  assert.equal(first.signatures[1].signature, 'raw-sig-a2');
  assert.deepEqual(first.signatures[0].action, {
    id: 1, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.2, width: 0.3, height: 0.1, group: 'g1'
  });
  assert.equal(second.signatures[0].signature, 'raw-sig-b');
  assert.equal(third.signatures[0].signature, 'raw-sig-c');
  assert.deepEqual(Array.from(byName.get('signers/Alex_Smith/photo.jpg')), Array.from(Buffer.from('photo-bytes')));
  assert.deepEqual(Array.from(byName.get('signers/Alex_Smith_2/passport.png')), Array.from(Buffer.from('passport-bytes')));
  assert.ok(!byName.has('signers/Jamie_Lee/photo.jpg'));
  assert.deepEqual(JSON.parse(text('signers/Alex_Smith/verification.json'))[0], {
    method: 'photo', publickey: 'key-a', message: 'photo proof', signature: 'photo-sig'
  });
  assert.equal(textFromZip(entries), '{"t":"transaction","m":{}}');
});
