const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const Archive = require('../../mods/archive/archive');
const Admin = require('../../mods/admin/admin');
const MainTemplate = require('../../mods/admin/lib/ui/main.template');
const ArchiveAdmin = require('../../mods/archive/lib/admin/archive-admin');
const ArchiveAdminTemplate = require('../../mods/archive/lib/admin/archive-admin.template');
const StorageCore = require('../../lib/saito/core/storage-core').default;

const DAY_MS = 24 * 60 * 60 * 1000;

function archiveApp(options = {}) {
  const saved = [];
  const app = {
    BROWSER: 0,
    options: {
      wallet: { version: 1 },
      archive: {},
      ...options
    },
    storage: {
      saveOptions() {
        saved.push(1);
      },
      returnFileSystem: () => fs
    },
    connection: { on() {} },
    wallet: { getPublicKey: () => 'server' }
  };
  app.savedOptions = saved;
  return app;
}

function loadedArchive(options) {
  const app = archiveApp(options);
  const archive = new Archive(app);
  archive.prune_private_ts = 450000000;
  archive.load();
  return archive;
}

test('public and private retention both default to 21 days', () => {
  const archive = loadedArchive();
  assert.equal(archive.prune_public_ts, 21 * DAY_MS);
  assert.equal(archive.prune_private_ts, 21 * DAY_MS);
  assert.equal(archive.app.options.archive.prune_private_ts, undefined);
});

test('a saved public retention is kept and a missing private retention becomes 21 days', () => {
  const archive = loadedArchive({
    archive: { prune_public_ts: 10 * DAY_MS, last_prune: 5 }
  });
  assert.equal(archive.prune_public_ts, 10 * DAY_MS);
  assert.equal(archive.prune_private_ts, 21 * DAY_MS);
  assert.equal(archive.archive.last_prune, 5);
});

test('a saved private retention is kept when it is a whole number of days', () => {
  const archive = loadedArchive({
    archive: { prune_public_ts: 21 * DAY_MS, prune_private_ts: 7 * DAY_MS }
  });
  assert.equal(archive.prune_private_ts, 7 * DAY_MS);
});

test('an old non-day private value does not stay at about 5.2 days', () => {
  const archive = loadedArchive({
    archive: { prune_private_ts: 450000000, prune_public_ts: 21 * DAY_MS }
  });
  assert.equal(archive.prune_private_ts, 21 * DAY_MS);
  assert.equal(archive.prune_public_ts, 21 * DAY_MS);
});

test('saving retention persists both values and does not prune', async () => {
  const archive = loadedArchive();
  let pruned = 0;
  archive.database.pruneArchive = async () => {
    pruned += 1;
  };
  const result = await archive.adminUpdateConfig({
    action: 'save-retention',
    public_days: 30,
    private_days: 14
  });
  assert.equal(pruned, 0);
  assert.equal(archive.prune_public_ts, 30 * DAY_MS);
  assert.equal(archive.prune_private_ts, 14 * DAY_MS);
  assert.equal(archive.app.options.archive.prune_public_ts, 30 * DAY_MS);
  assert.equal(archive.app.options.archive.prune_private_ts, 14 * DAY_MS);
  assert.equal(archive.app.savedOptions.length, 1);
  assert.equal(result.public_days, 30);
  assert.equal(result.private_days, 14);
  assert.equal(result.prune_frequency, 'Once per day');
});

test('invalid retention values are rejected and leave the saved policy unchanged', async () => {
  const archive = loadedArchive({
    archive: { prune_public_ts: 10 * DAY_MS, prune_private_ts: 12 * DAY_MS }
  });
  for (const input of [
    { public_days: 0, private_days: 10 },
    { public_days: 3651, private_days: 10 },
    { public_days: 1.5, private_days: 10 },
    { public_days: 'no', private_days: 10 },
    { public_days: 10, private_days: -1 },
    { action: 'something-else', public_days: 10, private_days: 10 }
  ]) {
    await assert.rejects(() => archive.adminUpdateConfig({ action: 'save-retention', ...input }));
  }
  assert.equal(archive.prune_public_ts, 10 * DAY_MS);
  assert.equal(archive.prune_private_ts, 12 * DAY_MS);
  assert.equal(archive.app.savedOptions.length, 0);
});

test('pruning applies both retention periods and keeps preserved rows', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-archive-prune-'));
  const databaseDir = path.join(root, 'databases');
  fs.mkdirSync(databaseDir);
  const app = archiveApp({ archive: { last_prune: Date.now() } });
  const storage = new StorageCore(app, root);
  storage.database_dir = databaseDir;
  storage.saveOptions = () => {};
  app.storage = storage;
  const archive = new Archive(app);
  archive.load();
  archive.save = () => {};
  const db = await storage.returnDatabaseByName('archive');
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, '../../mods/archive/sql/archives1.sql'), 'utf8'));
    const now = Date.now();
    archive.prune_public_ts = 10 * DAY_MS;
    archive.prune_private_ts = 30 * DAY_MS;
    const rows = [
      ['pub-old', '', now - 15 * DAY_MS, 0],
      ['pub-new', '', now - 1 * DAY_MS, 0],
      ['pub-kept', '', now - 40 * DAY_MS, 1],
      ['priv-mid', 'alice', now - 15 * DAY_MS, 0],
      ['priv-old', 'alice', now - 40 * DAY_MS, 0],
      ['priv-kept', 'alice', now - 40 * DAY_MS, 1]
    ];
    for (const [sig, owner, updated, preserve] of rows) {
      await db.run(
        `INSERT INTO archives (sig, owner, updated_at, tx, tx_size, flagged, preserve, field1)
         VALUES (?, ?, ?, 'body', 8, 0, ?, '')`,
        sig,
        owner,
        updated,
        preserve
      );
    }
    await archive.database.pruneArchive();
    const remaining = await storage.queryDatabase('SELECT sig FROM archives ORDER BY sig', {}, 'archive');
    const sigs = remaining.map((row) => row.sig);
    assert.equal(JSON.stringify(sigs), JSON.stringify(['priv-kept', 'priv-mid', 'pub-kept', 'pub-new']));
  } finally {
    await Promise.all(storage.db.map((openDb) => openDb.close()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('storage overview reports database size, row counts, and archive files', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-archive-stats-'));
  const databaseDir = path.join(root, 'databases');
  const archiveDir = path.join(root, 'archive');
  fs.mkdirSync(databaseDir);
  fs.mkdirSync(archiveDir);
  const app = archiveApp();
  const storage = new StorageCore(app, root);
  storage.database_dir = databaseDir;
  storage.saveOptions = () => {};
  app.storage = storage;
  const archive = new Archive(app);
  archive.load();
  archive.directory = archiveDir;
  const db = await storage.returnDatabaseByName('archive');
  try {
    await db.exec(fs.readFileSync(path.join(__dirname, '../../mods/archive/sql/archives1.sql'), 'utf8'));
    await db.exec(`
      INSERT INTO archives (sig, owner, tx, tx_size, preserve, flagged) VALUES ('s1', '', 'aa', 2, 1, 0);
      INSERT INTO archives (sig, owner, tx, tx_size, preserve, flagged) VALUES ('s2', 'owner', 'bbbbb', 5, 0, 0);
      INSERT INTO archives (sig, owner, tx, tx_size, preserve, flagged) VALUES ('s3', '', 'ccccccc', 7, 0, 1);
    `);
    const summary = await archive.archiveSummary();
    await Promise.all(storage.db.map((openDb) => openDb.close()));
    storage.db = [];
    storage.dbname = [];
    const main = storage.resolveDatabaseFilename('archive');
    fs.writeFileSync(`${main}-wal`, Buffer.alloc(20));
    fs.writeFileSync(`${main}-shm`, Buffer.alloc(4));
    const database = archive.databaseFileUsage();
    fs.writeFileSync(path.join(archiveDir, 'one'), Buffer.alloc(3));
    fs.writeFileSync(path.join(archiveDir, 'two'), Buffer.alloc(8));
    fs.mkdirSync(path.join(archiveDir, 'nested'));
    fs.writeFileSync(path.join(archiveDir, 'nested', 'inside'), Buffer.alloc(100));
    try {
      fs.symlinkSync(path.join(archiveDir, 'one'), path.join(archiveDir, 'link'));
    } catch (err) {
      if (!['EPERM', 'EACCES', 'ENOTSUP'].includes(err.code)) {
        throw err;
      }
    }

    const files = archive.archiveDirectoryUsage();
    const mainSize = fs.statSync(main).size;
    assert.equal(summary.available, true);
    assert.equal(summary.tx_count, 3);
    assert.equal(summary.database_rows, 3);
    assert.equal(summary.preserved_count, 1);
    assert.equal(summary.private_count, 1);
    assert.equal(summary.flagged_count, 1);
    assert.equal(summary.payload_bytes, 14);
    assert.equal(database.available, true);
    assert.equal(database.bytes, mainSize + 24);
    assert.deepEqual(database.files, ['archive.sq3', 'archive.sq3-wal', 'archive.sq3-shm']);
    assert.equal(files.available, true);
    assert.equal(files.bytes, 11);
    assert.equal(files.files, 2);
    assert.equal(archive.directory, archiveDir);
  } finally {
    await Promise.all(storage.db.map((openDb) => openDb.close()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('missing archive directories and filesystem errors are reported', () => {
  const app = archiveApp();
  const archive = new Archive(app);
  archive.directory = path.join(os.tmpdir(), `saito-archive-missing-${Date.now()}`);
  const missing = archive.archiveDirectoryUsage();
  assert.equal(missing.available, false);
  assert.match(missing.reason, /does not exist/);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-archive-notdir-'));
  try {
    const file = path.join(root, 'not-a-directory');
    fs.writeFileSync(file, 'x');
    archive.directory = file;
    const blocked = archive.archiveDirectoryUsage();
    assert.equal(blocked.available, false);
    assert.match(blocked.reason, /not a regular directory/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  archive.directory = path.join(os.tmpdir(), 'saito-archive-unreadable');
  archive.app.storage.returnFileSystem = () => ({
    lstatSync() {
      const err = new Error('permission denied');
      err.code = 'EACCES';
      throw err;
    }
  });
  const denied = archive.archiveDirectoryUsage();
  assert.equal(denied.available, false);
  assert.match(denied.reason, /permission denied/);

  archive.app.storage.resolveDatabaseFilename = () => {
    throw new Error('Invalid SQLite data directory');
  };
  const database = archive.databaseFileUsage();
  assert.equal(database.available, false);
  assert.match(database.reason, /Invalid SQLite data directory/);
});

test('archive administration is an admin sidebar and only an administrator can update it', async () => {
  const app = archiveApp({ admin: ['admin-key'] });
  const archive = new Archive(app);
  app.BROWSER = 1;
  const panel = archive.respondTo('admin-sidebar');
  assert.equal(panel.id, 'archive');
  assert.equal(panel.name, 'Archive');
  app.modules = {
    getRespondTos(type) {
      return type === 'admin-sidebar' ? [panel] : [];
    },
    returnModulesRespondingTo() {
      return [archive];
    },
    returnModule() {
      return null;
    }
  };
  const html = MainTemplate(app, {});
  assert.match(html, /data-admin-view="archive">Archive/);
  assert.match(html, /admin-page admin-archive/);

  app.BROWSER = 0;
  const admin = new Admin(app);
  admin.publicKey = 'server';
  admin.app = app;
  const tx = {
    signature: 'short',
    isTo: (key) => key === 'server',
    returnMessage: () => ({
      request: 'update-admin-config',
      module_id: 'archive',
      data: { action: 'save-retention', public_days: 3, private_days: 9 }
    })
  };
  const denied = [];
  await admin.handlePeerTransaction(app, tx, {}, (res) => denied.push(res));
  assert.deepEqual(denied, [{ err: 'Unauthorized access' }]);
  assert.equal(archive.prune_public_ts, 21 * DAY_MS);

  admin.adminRequestSigner = () => 'admin-key';
  const allowed = [];
  await admin.handlePeerTransaction(app, tx, {}, (res) => allowed.push(res));
  assert.equal(allowed[0].err, undefined);
  assert.equal(allowed[0].result.public_days, 3);
  assert.equal(allowed[0].result.private_days, 9);
  assert.equal(app.options.archive.prune_public_ts, 3 * DAY_MS);
  assert.equal(app.options.archive.prune_private_ts, 9 * DAY_MS);
});

test('the archive panel asks the server to save retention', async () => {
  const dom = new JSDOM('<div class="admin-archive"></div>');
  const previous = global.document;
  global.document = dom.window.document;
  const sent = [];
  try {
    const page = new ArchiveAdmin(
      {
        browser: {
          replaceElementContentBySelector(html, selector) {
            document.querySelector(selector).innerHTML = html;
          }
        },
        modules: { returnModule: () => ({ server_publickey: 'server', server_info: {} }) },
        wallet: {
          createUnsignedTransactionWithDefaultFee: async () => ({
            msg: {},
            sign: async () => {}
          })
        },
        network: {
          sendTransactionWithCallback(tx, callback) {
            sent.push(tx.msg);
            callback({
              returnMessage: () => ({
                result: { public_days: 4, private_days: 6, summary: { available: false, reason: 'offline' } }
              })
            });
          }
        }
      },
      {}
    );
    page.render();
    await new Promise((resolve) => setImmediate(resolve));
    document.getElementById('archive-public-days').value = '4';
    document.getElementById('archive-private-days').value = '6';
    document.getElementById('archive-retention-save').click();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(sent[0].request, 'get-admin-config');
    assert.equal(sent[0].module_id, 'archive');
    assert.equal(sent[1].request, 'update-admin-config');
    assert.deepEqual(sent[1].data, { action: 'save-retention', public_days: 4, private_days: 6 });
    assert.match(document.querySelector('.admin-archive').textContent, /Retention policy saved/);
    assert.match(document.querySelector('.admin-archive').textContent, /Recorded payload size/);
    assert.match(document.querySelector('.admin-archive').textContent, /Database size/);
  } finally {
    global.document = previous;
    dom.window.close();
  }
});

test('the administration template labels payload size separately from disk usage', () => {
  const html = ArchiveAdminTemplate({
    config: {
      public_days: 21,
      private_days: 21,
      directory: 'data/archive',
      last_prune: 0,
      prune_frequency: 'Once per day',
      summary: {
        available: true,
        tx_count: 2,
        database_rows: 2,
        preserved_count: 1,
        private_count: 1,
        flagged_count: 0,
        payload_bytes: 50
      },
      database: { available: true, bytes: 100, files: ['archive.sq3', 'archive.sq3-wal'] },
      files: { available: true, bytes: 80, files: 2 }
    }
  });
  assert.match(html, /Public transaction retention \(days\)/);
  assert.match(html, /Private transaction retention \(days\)/);
  assert.match(html, /Saved public retention: 21 days/);
  assert.match(html, /Recorded payload size/);
  assert.match(html, /50 bytes/);
  assert.match(html, /Database size/);
  assert.match(html, /100 bytes/);
  assert.match(html, /archive\.sq3-wal/);
  assert.match(html, /Archive directory size/);
  assert.match(html, /Archive directory files/);
  assert.match(html, /data\/archive/);
  assert.match(html, /Not yet recorded/);
  assert.match(html, /Once per day/);
  assert.match(html, /not disk usage/);
});
