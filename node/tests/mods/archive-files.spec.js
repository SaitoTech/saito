const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Files = require('../../mods/archive/lib/files');
const Database = require('../../mods/archive/lib/database');
const Archive = require('../../mods/archive/archive');
const StorageCore = require('../../lib/saito/core/storage-core').default;

const validSignature = 'a'.repeat(128);
const archiveNonce = '0123456789abcdef01234567';

function bindArchive(archive) {
  archive.database = new Database(archive.app, archive);
  if (!archive.files) {
    archive.files = new Files(archive.directory || os.tmpdir());
  }
  return archive;
}

function withArchiveDirectory(callback) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-archive-test-'));
  const archiveDir = path.join(root, 'archive');
  fs.mkdirSync(archiveDir);
  try {
    callback({ root, archiveDir });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('archive file paths accept canonical signatures and reject path-like identifiers', () => {
  withArchiveDirectory(({ archiveDir }) => {
    const files = new Files(archiveDir);
    files.write(fs, validSignature, 'x', archiveNonce);
    assert.equal(fs.existsSync(path.join(archiveDir, validSignature)), true);
    for (const invalid of [
      '', '../outside', '/tmp/outside', 'C:\\outside', 'a/b', 'a\\b', '%2e%2e%2f',
      'a'.repeat(127), `${'a'.repeat(127)}\0`, 'g'.repeat(128)
    ]) {
      assert.throws(() => files.assertSignature(invalid));
    }
  });
});

test('archive writes, reads, and deletes preserve large transaction files', () => {
  withArchiveDirectory(({ root, archiveDir }) => {
    const files = new Files(archiveDir);
    const body = 'serialized transaction'.repeat(3000);
    files.write(fs, validSignature, body, archiveNonce);
    assert.equal(files.read(fs, validSignature), body);
    assert.equal(files.delete(fs, validSignature), true);
    assert.equal(fs.existsSync(path.join(root, validSignature)), false);
  });
});

function archiveServer(root) {
  const app = {
    BROWSER: 0,
    connection: { on() {} },
    wallet: { getPublicKey: () => 'server' },
    options: { archive: { last_prune: Date.now() } },
    crypto: { generateRandomBytes: async (length) => Buffer.alloc(length, 7) }
  };
  app.storage = new StorageCore(app, root);
  return app;
}

test.each(['default', 'custom'])('Archive uses the %s SQLite directory', async (location) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-archive-location-'));
  const databaseDir = location === 'custom' ? path.join(root, 'databases') : root;
  const app = archiveServer(root);
  const { storage } = app;
  const archive = new Archive(app);
  const timer = jest.spyOn(global, 'setInterval').mockImplementation(() => 0);
  try {
    if (location === 'custom') {
      fs.mkdirSync(databaseDir);
      storage.config_dir = path.join(root, 'config');
      fs.mkdirSync(storage.config_dir);
      const options = { database_dir: databaseDir + path.sep };
      fs.writeFileSync(path.join(storage.config_dir, 'options'), JSON.stringify(options));
      await storage.loadOptions();
      // A legacy symlink in the default location must not affect the configured directory.
      fs.symlinkSync(path.join(databaseDir, 'archive'), path.join(root, 'archive'), 'dir');
    }
    await archive.initialize(app);
    const archiveDir = path.join(fs.realpathSync(databaseDir), 'archive');
    assert.equal(archive.directory, archiveDir);
    const db = await storage.returnDatabaseByName('archive');
    await db.exec(fs.readFileSync(path.join(__dirname, '../../mods/archive/sql/archives1.sql'), 'utf8'));
    let body = 'a'.repeat(50001);
    const tx = { signature: validSignature, from: [{ publicKey: 'sender' }], timestamp: 1, serialize_to_web: () => body };
    const filename = path.join(archiveDir, validSignature);
    const expectedNonce = Buffer.alloc(12, 7).toString('hex');
    const opened = [];
    const storageFs = storage.returnFileSystem();
    const openSync = storageFs.openSync;
    storageFs.openSync = (file, ...rest) => {
      opened.push(String(file));
      return openSync.call(storageFs, file, ...rest);
    };
    try {
      await archive.saveTransaction(tx);
      assert.equal(fs.readFileSync(filename, 'utf8'), body);
      assert.equal((await db.get('SELECT tx FROM archives')).tx, '');
      body = 'b'.repeat(50001);
      await archive.updateTransaction(tx);
      assert.equal((await archive.loadTransactions({ sig: validSignature }))[0].tx, body);
      assert.equal(await archive.deleteTransaction(tx), true);
      assert.equal(fs.existsSync(filename), false);
      if (location === 'custom') {
        assert.equal(fs.lstatSync(path.join(root, 'archive')).isSymbolicLink(), true);
      }
      const temporaryNames = opened.filter((file) => file.endsWith('.tmp'));
      assert.equal(temporaryNames.length, 2);
      for (const file of temporaryNames) {
        assert.match(path.basename(file), new RegExp(`^\\.${validSignature}\\.\\d+\\.${expectedNonce}\\.tmp$`));
      }
    } finally {
      storageFs.openSync = openSync;
    }
  } finally {
    timer.mockRestore();
    await Promise.all(storage.db.map((db) => db.close()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Archive rejects a symlink beside the configured database', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-archive-symlink-'));
  const app = archiveServer(root);
  app.storage.database_dir = path.join(root, 'databases');
  try {
    fs.mkdirSync(app.storage.database_dir);
    fs.symlinkSync(root, path.join(app.storage.database_dir, 'archive'), 'dir');
    await expect(new Archive(app).initialize(app)).rejects.toThrow(
      'Archive directory must not be a symlink'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('archive writes and reads refuse symlinks', () => {
  withArchiveDirectory(({ root, archiveDir }) => {
    const outside = path.join(root, 'outside');
    fs.writeFileSync(outside, 'keep');
    try {
      fs.symlinkSync(outside, path.join(archiveDir, validSignature));
    } catch (err) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(err.code)) {
        return;
      }
      throw err;
    }
    const files = new Files(archiveDir);
    assert.throws(() => files.write(fs, validSignature, 'overwrite', archiveNonce));
    assert.throws(() => files.read(fs, validSignature));
    assert.throws(() => files.delete(fs, validSignature));
    assert.equal(fs.readFileSync(outside, 'utf8'), 'keep');
  });
});

test('saveTransaction ignores peer signature overrides and uses the transaction signature', async () => {
  const archive = Object.create(Archive.prototype);
  let savedParams;
  archive.app = {
    BROWSER: 0,
    storage: {
      queryDatabase: async () => [],
      returnFileSystem: () => fs,
      runDatabase: async (_sql, params) => { savedParams = params; return { changes: 1 }; }
    }
  };
  const tx = {
    signature: validSignature,
    from: [{ publicKey: 'sender' }],
    timestamp: 1,
    optional: {},
    serialize_to_web: () => 'small transaction'
  };
  bindArchive(archive);
  await archive.saveTransaction(tx, { signature: '../outside', sig: '../other' });
  assert.equal(savedParams.$sig, validSignature);
});

test('updateTransaction does not write when the database row is missing', async () => {
  const archive = Object.create(Archive.prototype);
  let databaseWrites = 0;
  archive.app = {
    BROWSER: 0,
    storage: {
      queryDatabase: async () => [],
      returnFileSystem: () => fs,
      runDatabase: async () => { databaseWrites++; }
    }
  };
  const tx = {
    signature: validSignature,
    optional: {},
    serialize_to_web: () => 'x'.repeat(50001)
  };
  bindArchive(archive);
  assert.equal(await archive.updateTransaction(tx, { signature: validSignature }), 0);
  assert.equal(databaseWrites, 0);
});

test('an authorized local metadata update still updates an existing row', async () => {
  const archive = Object.create(Archive.prototype);
  archive.schema = ['owner', 'field1', 'updated_at', 'tx', 'tx_size'];
  let databaseWrites = 0;
  archive.app = {
    BROWSER: 0,
    storage: {
      queryDatabase: async () => [{ sig: validSignature, owner: '' }],
      runDatabase: async (sql) => {
        assert.match(sql, /^UPDATE archives SET field1 = \$field1/);
        databaseWrites++;
      }
    }
  };
  bindArchive(archive);
  assert.equal(await archive.updateTransaction(null, { sig: validSignature, field1: 'updated' }), 1);
  assert.equal(databaseWrites, 1);
});

test('duplicate saves do not overwrite an existing archive file', async () => {
  const archive = Object.create(Archive.prototype);
  let databaseWrites = 0;
  archive.app = {
    BROWSER: 0,
    storage: {
      returnFileSystem: () => { throw new Error('filesystem must not be accessed'); },
      runDatabase: async () => { databaseWrites++; return { changes: 0 }; }
    }
  };
  const tx = {
    signature: validSignature,
    from: [{ publicKey: 'sender' }],
    timestamp: 1,
    optional: {},
    serialize_to_web: () => 'x'.repeat(50001)
  };
  bindArchive(archive);
  await archive.saveTransaction(tx, {});
  assert.equal(databaseWrites, 1);
});

test('peer updates to unowned rows fail before filesystem or database writes', async () => {
  const archive = Object.create(Archive.prototype);
  archive.schema = ['owner', 'tx', 'updated_at'];
  let databaseWrites = 0;
  let selectedSignature;
  archive.app = {
    BROWSER: 0,
    storage: {
      queryDatabase: async (_sql, params) => {
        selectedSignature = params.$sig;
        return [{ sig: validSignature, owner: '' }];
      },
      returnFileSystem: () => { throw new Error('filesystem must not be accessed'); },
      runDatabase: async () => { databaseWrites++; }
    }
  };
  const tx = {
    signature: validSignature,
    optional: {},
    serialize_to_web: () => 'x'.repeat(50001)
  };
  bindArchive(archive);
  assert.equal(await archive.updateTransaction(
    tx,
    { signature: '../outside', sig: '../also-outside' },
    { publicKey: 'peer' }
  ), 0);
  assert.equal(selectedSignature, validSignature);
  assert.equal(databaseWrites, 0);
});

test('peer multidelete is rejected before database access', async () => {
  const archive = Object.create(Archive.prototype);
  let databaseWrites = 0;
  archive.app = { storage: { runDatabase: async () => { databaseWrites++; } } };
  bindArchive(archive);
  assert.equal(await archive.deleteTransactions({}, { publicKey: 'peer' }), 0);
  assert.equal(databaseWrites, 0);
});

test('database rows with invalid signatures cannot trigger archive file reads', async () => {
  const archive = Object.create(Archive.prototype);
  archive.schema = ['id', 'sig', 'field1', 'owner', 'tx', 'tx_size'];
  archive.enforce_access_hash = 0;
  const filesystemPaths = [];
  const fsProbe = Object.create(fs);
  fsProbe.existsSync = (filename) => { filesystemPaths.push(filename); return true; };
  archive.app = {
    BROWSER: 0,
    storage: {
      queryDatabase: async () => [{ sig: '../outside', field1: 'moves', owner: '', tx: '' }],
      resolveDatabaseFilename: () => path.join(os.tmpdir(), 'archive.sq3'),
      returnFileSystem: () => fsProbe
    }
  };
  bindArchive(archive);
  const rows = await archive.loadTransactions({ field1: 'moves' });
  assert.equal(rows[0].tx, '');
  assert.deepEqual(filesystemPaths, []);
});

test('archive temporary names keep the signature, pid, and nonce', () => {
  withArchiveDirectory(({ archiveDir }) => {
    const opened = [];
    const wrapped = {
      ...fs,
      openSync(file, ...args) {
        opened.push(file);
        return fs.openSync(file, ...args);
      }
    };
    new Files(archiveDir).write(wrapped, validSignature, 'body', archiveNonce);
    assert.match(
      path.basename(opened[0]),
      new RegExp(`^\\.${validSignature}\\.\\d+\\.${archiveNonce}\\.tmp$`)
    );
    assert.equal(fs.statSync(path.join(archiveDir, validSignature)).mode & 0o777, 0o600);
    assert.equal(fs.readdirSync(archiveDir).some((name) => name.endsWith('.tmp')), false);
  });
});

test('a pre-created archive temporary path does not replace the destination', () => {
  withArchiveDirectory(({ archiveDir }) => {
    const destination = path.join(archiveDir, validSignature);
    const temporary = path.join(
      archiveDir,
      `.${validSignature}.${process.pid}.${archiveNonce}.tmp`
    );
    fs.writeFileSync(destination, 'original');
    fs.writeFileSync(temporary, 'occupied');
    assert.throws(() => new Files(archiveDir).write(fs, validSignature, 'replacement', archiveNonce));
    assert.equal(fs.readFileSync(destination, 'utf8'), 'original');
  });
});
