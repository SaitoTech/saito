const assert = require('node:assert/strict');
const test = require('node:test');
const SaitoSignDatabase = require('../../../mods/saitosign/lib/database');

function bytes(length, fill) {
  return Buffer.alloc(length, fill);
}

test('saveDocument stores a 32-character hex id and retries a unique collision', async () => {
  let draw = 0;
  const ids = [];
  const app = {
    crypto: {
      hash(value) {
        return `hash:${String(value).length}`;
      },
      generateSecureRandomBytes(length) {
        draw += 1;
        return bytes(length, draw);
      }
    }
  };
  const db = new SaitoSignDatabase(app, { dbname: 'saitosign' });
  let saved = null;
  db.run = async (_sql, params) => {
    ids.push(params.$document_id);
    if (ids.length === 1) {
      throw new Error('UNIQUE constraint failed: satosign_documents.document_id');
    }
    saved = params;
  };
  db.readRow = async (documentId) => ({
    document_id: documentId,
    document_hash: saved.$document_hash,
    document_data: saved.$document_data,
    created_at: 1,
    updated_at: 1,
    accessed_at: 1,
    tier: 'free',
    is_paid: 0,
    is_encrypted: 0,
    expires_at: null
  });

  const stored = await db.saveDocument({ document: { name: 'a' } });
  assert.equal(ids.length, 2);
  assert.notEqual(ids[0], ids[1]);
  for (const id of ids) {
    assert.match(id, /^[0-9a-f]{32}$/);
  }
  assert.equal(stored.document_id, ids[1]);
});
