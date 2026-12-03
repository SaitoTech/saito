import fs from 'fs-extra';
import os from 'os';
import path from 'path';
import StorageCore from '../../../../lib/saito/core/storage-core';

function makeStorage(dataDir: string) {
  return new StorageCore({}, dataDir);
}

async function closeDatabases(storage: any) {
  await Promise.all((storage.db || []).map((db) => db.close()));
}

describe('StorageCore SQLite database paths', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'saito-db-path-'));
  });

  afterEach(() => {
    fs.removeSync(tempDir);
  });

  test.each(['archive', 'explorer', 'saito_sign', 'module-123'])(
    'opens valid database name %s inside the data directory and reuses its connection',
    async (dbname) => {
      const storage = makeStorage(tempDir);
      try {
        const filename = storage.resolveDatabaseFilename(dbname);
        expect(path.dirname(filename)).toBe(fs.realpathSync(tempDir));

        const first = await storage.returnDatabaseByName(dbname);
        expect(first).toBeTruthy();
        expect(fs.statSync(filename).isFile()).toBe(true);
        expect(await storage.returnDatabaseByName(dbname)).toBe(first);
      } finally {
        await closeDatabases(storage);
      }
    }
  );

  test.each(['absolute', 'relative'])('loads a %s database_dir from config/options', async (kind) => {
    const dataDir = path.join(tempDir, 'data');
    const databaseDir = path.join(tempDir, 'databases');
    const configDir = path.join(tempDir, 'config');
    for (const dir of [dataDir, databaseDir, configDir]) fs.mkdirSync(dir);
    fs.writeJsonSync(path.join(configDir, 'options'), {
      database_dir: kind === 'absolute' ? databaseDir : 'databases'
    });
    const filename = path.join(databaseDir, 'arcade.sq3');
    fs.symlinkSync(filename, path.join(dataDir, 'arcade.sq3'));

    const storage = new StorageCore({ options: {}, crypto: { isAesEncrypted: () => false } }, dataDir);
    storage.config_dir = configDir;
    await storage.loadOptions();
    try {
      const db = await storage.returnDatabaseByName('arcade');
      const main = await db.get('PRAGMA database_list');
      expect(main.file).toBe(fs.realpathSync(filename));
      expect(storage.data_dir).toBe(dataDir);
      expect(fs.lstatSync(path.join(dataDir, 'arcade.sq3')).isSymbolicLink()).toBe(true);
    } finally {
      await closeDatabases(storage);
    }
  });

  test.each([
    '../authorized_keys2',
    '../../root/.ssh/authorized_keys2',
    '/root/.ssh/authorized_keys2',
    'foo/bar',
    'foo\\bar',
    'foo.sq3',
    'foo..bar',
    '',
    'foo\0bar',
    'foo bar',
    'C:\\root\\db'
  ])('rejects invalid database name %p without creating files', async (dbname) => {
    const storage = makeStorage(tempDir);
    await expect(storage.returnDatabaseByName(dbname)).rejects.toThrow(/Invalid database name/);
    expect(fs.readdirSync(tempDir)).toEqual([]);
  });

  test('database helper methods propagate central path validation failures', async () => {
    const storage = makeStorage(tempDir);
    await expect(storage.runDatabase('SELECT 1', {}, '../escape')).rejects.toThrow(/Invalid database name/);
    await expect(storage.executeDatabase('SELECT 1', 'foo.sq3')).rejects.toThrow(/Invalid database name/);
    await expect(storage.queryDatabase('SELECT 1', {}, '/tmp/escape')).rejects.toThrow(/Invalid database name/);
    expect(fs.readdirSync(tempDir)).toEqual([]);
  });

  test('rejects a database symlink pointing outside the data directory', async () => {
    const storage = makeStorage(tempDir);
    const outside = path.join(path.dirname(tempDir), `saito-outside-${path.basename(tempDir)}.sq3`);
    const original = Buffer.from('external file must remain untouched');
    fs.writeFileSync(outside, original);
    fs.symlinkSync(outside, path.join(tempDir, 'linked.sq3'));

    try {
      await expect(storage.returnDatabaseByName('linked')).rejects.toThrow(/symlink/);
      expect(fs.readFileSync(outside)).toEqual(original);
      expect(storage.dbname).toEqual([]);
    } finally {
      fs.removeSync(outside);
    }
  });

  test('SQLite no-follow mode blocks a symlink swapped in between validation and open', async () => {
    const storage = makeStorage(tempDir);
    const outside = path.join(path.dirname(tempDir), `saito-race-${path.basename(tempDir)}.sq3`);
    const originalAssert = storage.assertDatabasePathIsRegular.bind(storage);
    let swapped = false;
    storage.assertDatabasePathIsRegular = (filename, allowMissing) => {
      originalAssert(filename, allowMissing);
      if (allowMissing && !swapped) {
        fs.symlinkSync(outside, filename);
        swapped = true;
      }
    };

    try {
      await expect(storage.returnDatabaseByName('raced')).rejects.toThrow(/symlink/);
      expect(swapped).toBe(true);
      expect(fs.existsSync(outside)).toBe(false);
      expect(storage.dbname).toEqual([]);
    } finally {
      fs.removeSync(outside);
    }
  });

  test('rejects a data directory that is itself a symlink', async () => {
    const realDataDir = path.join(tempDir, 'real-data');
    const linkedDataDir = path.join(tempDir, 'linked-data');
    fs.mkdirSync(realDataDir);
    fs.symlinkSync(realDataDir, linkedDataDir, 'dir');
    const storage = makeStorage(linkedDataDir);

    await expect(storage.returnDatabaseByName('archive')).rejects.toThrow(/data directory/);
    expect(fs.readdirSync(realDataDir)).toEqual([]);
  });

  test('preserves normal create, existing open, and cached query/run/exec behavior', async () => {
    const storage = makeStorage(tempDir);
    try {
      await storage.executeDatabase('CREATE TABLE records (value TEXT)', 'archive');
      await storage.runDatabase('INSERT INTO records (value) VALUES ($value)', { $value: 'ok' }, 'archive');
      expect(await storage.queryDatabase('SELECT value FROM records', {}, 'archive')).toEqual([
        { value: 'ok' }
      ]);

      const secondStorage = makeStorage(tempDir);
      try {
        const existing = await secondStorage.returnDatabaseByName('archive');
        expect(await existing.get('SELECT COUNT(*) AS count FROM records')).toEqual({ count: 1 });
      } finally {
        await closeDatabases(secondStorage);
      }
    } finally {
      await closeDatabases(storage);
    }
  });
});
