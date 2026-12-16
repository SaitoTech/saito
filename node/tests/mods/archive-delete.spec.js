const assert = require('node:assert/strict');

jest.mock('../../lib/saito/transaction', () => {
  return {
    __esModule: true,
    default: class FakeTransaction {
      deserialize_from_web(_app, web) {
        const parsed = JSON.parse(web);
        this.signature = parsed.signature;
        this.optional = parsed.optional || {};
      }
    }
  };
});

const Archive = require('../../mods/archive/archive');
const Database = require('../../mods/archive/lib/database');
const Storage = require('../../lib/saito/storage').default;

const validSignature = 'a'.repeat(128);

function archiveWithDatabase(app) {
  const archive = Object.create(Archive.prototype);
  archive.app = app;
  archive.vault = null;
  archive.files = app.files;
  archive.database = new Database(app, archive);
  return archive;
}

function appForRows(rows, scripting) {
  const calls = { deletes: [], files: [] };
  const app = {
    BROWSER: 0,
    files: {
      assertSignature() {},
      delete(_fs, sig) {
        calls.files.push(sig);
        return true;
      }
    },
    storage: {
      queryDatabase: async () => rows,
      runDatabase: async (sql, params) => {
        calls.deletes.push({ sql, params });
        return { changes: 1 };
      },
      returnFileSystem: () => ({})
    },
    core: {
      scripting: scripting || {
        hash(script) {
          return script === 'allowed-script' ? 'owner-hash' : 'other-hash';
        },
        async evaluateWithTransaction(script, requestTx) {
          app.lastRequestTx = requestTx;
          return script === 'allowed-script';
        }
      }
    }
  };
  app.calls = calls;
  return app;
}

test('local deletion removes a public record and its spilled file', async () => {
  const app = appForRows([{ sig: validSignature, owner: '', publickey: 'stored-key' }]);
  const archive = archiveWithDatabase(app);
  const tx = { signature: validSignature };
  assert.equal(await archive.deleteTransaction(tx), true);
  assert.equal(app.calls.deletes.length, 1);
  assert.match(app.calls.deletes[0].sql, /DELETE FROM archives/);
  assert.deepEqual(app.calls.files, [validSignature]);
});

test('localhost storage deletion does not use the remote request or the callback', async () => {
  const storage = Object.create(Storage.prototype);
  let remote = 0;
  let local = 0;
  let callbacks = 0;
  storage.app = {
    modules: {
      returnModule: () => ({
        deleteTransaction: async () => {
          local += 1;
          return true;
        }
      })
    },
    network: {
      sendRequestAsTransaction: async () => {
        remote += 1;
      }
    }
  };
  await storage.deleteTransaction({ signature: validSignature }, () => {
    callbacks += 1;
  }, 'localhost');
  assert.equal(local, 1);
  assert.equal(remote, 0);
  assert.equal(callbacks, 0);
});

test('remote deletion of a public record succeeds for the recorded key and deletes the spilled file', async () => {
  const app = appForRows([{ sig: validSignature, owner: '', publickey: 'stored-key' }]);
  const archive = archiveWithDatabase(app);
  const peerRequest = {
    from: [{ publicKey: 'stored-key' }],
    returnMessage() {
      return {
        request: 'archive',
        data: {
          request: 'delete',
          serial_transaction: JSON.stringify({ signature: validSignature })
        }
      };
    }
  };
  let response;
  const handled = await archive.handlePeerTransaction(
    app,
    peerRequest,
    { publicKey: 'stored-key' },
    (res) => {
      response = res;
    }
  );
  assert.equal(handled, 1);
  assert.deepEqual(response, { deleted: true });
  assert.equal(app.calls.deletes.length, 1);
  assert.deepEqual(app.calls.files, [validSignature]);
});

test('remote deletion of a public record is rejected for a different key', async () => {
  const app = appForRows([{ sig: validSignature, owner: '', publickey: 'stored-key' }]);
  const archive = archiveWithDatabase(app);
  const deleted = await archive.deleteTransaction(
    { signature: validSignature },
    { request_tx: { from: [{ publicKey: 'someone-else' }] } },
    { publicKey: 'someone-else' }
  );
  assert.equal(deleted, false);
  assert.equal(app.calls.deletes.length, 0);
  assert.deepEqual(app.calls.files, []);
});

test('an authorized caller can delete an owner-restricted record', async () => {
  const app = appForRows([{ sig: validSignature, owner: 'owner-hash', publickey: 'stored-key' }]);
  const archive = archiveWithDatabase(app);
  const peerRequest = {
    from: [{ publicKey: 'renter' }],
    returnMessage() {
      return {
        request: 'archive',
        data: {
          request: 'delete',
          serial_transaction: JSON.stringify({
            signature: validSignature,
            optional: { access_script: 'allowed-script' }
          }),
          access_script: 'allowed-script'
        }
      };
    }
  };
  let response;
  await archive.handlePeerTransaction(app, peerRequest, { publicKey: 'renter' }, (res) => {
    response = res;
  });
  assert.deepEqual(response, { deleted: true });
  assert.equal(app.lastRequestTx, peerRequest);
  assert.equal(app.calls.deletes.length, 1);
  assert.deepEqual(app.calls.files, [validSignature]);
});

test('an unauthorized caller cannot delete an owner-restricted record', async () => {
  const app = appForRows([{ sig: validSignature, owner: 'owner-hash', publickey: 'stored-key' }], {
    hash(script) {
      return script === 'wrong-script' ? 'not-the-owner' : 'owner-hash';
    },
    async evaluateWithTransaction() {
      return false;
    }
  });
  const archive = archiveWithDatabase(app);
  const request = { from: [{ publicKey: 'intruder' }] };
  const wrongScript = await archive.deleteTransaction(
    { signature: validSignature },
    { access_script: 'wrong-script', request_tx: request },
    { publicKey: 'intruder' }
  );
  const failedEvaluation = await archive.deleteTransaction(
    { signature: validSignature, optional: { access_script: 'matching-but-rejected' } },
    { request_tx: request },
    { publicKey: 'intruder' }
  );
  assert.equal(wrongScript, false);
  assert.equal(failedEvaluation, false);
  assert.equal(app.calls.deletes.length, 0);
  assert.deepEqual(app.calls.files, []);
});

test('remote storage delete serializes the transaction and reports success and failure', async () => {
  const storage = Object.create(Storage.prototype);
  const sent = [];
  storage.app = {
    network: {
      sendRequestAsTransaction(message, data, callback, publicKey) {
        sent.push({ message, data, publicKey });
        callback(sent.length === 1 ? { deleted: true } : { deleted: false });
      }
    }
  };
  const tx = {
    optional: { access_script: 'allowed-script' },
    serialize_to_web() {
      return 'SERIALIZED';
    }
  };
  let success;
  let failure;
  await storage.deleteTransaction(tx, (res) => {
    success = res;
  }, { publicKey: 'peer-key' });
  await storage.deleteTransaction(tx, (res) => {
    failure = res;
  }, { publicKey: 'peer-key' });

  assert.equal(sent.length, 2);
  for (const request of sent) {
    assert.equal(request.message, 'archive');
    assert.equal(request.publicKey, 'peer-key');
    assert.equal(request.data.request, 'delete');
    assert.equal(request.data.serial_transaction, 'SERIALIZED');
    assert.equal(request.data.access_script, 'allowed-script');
  }
  assert.deepEqual(success, { deleted: true });
  assert.deepEqual(failure, { deleted: false });
});
