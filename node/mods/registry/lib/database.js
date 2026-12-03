const path = require('path');

const DATABASE_NAME = 'registry';
const MAX_LOOKUP_KEYS = 100;
const MAX_CACHED_KEYS = 500;
const MAX_IDENTIFIER_LENGTH = 10000;
const MAX_SIGNED_IDENTIFIER_LENGTH = 51;

class RegistryDatabase {
  constructor(app) {
    this.app = app;
  }

  async connection() {
    const storage = this.app?.storage;
    if (this.app?.BROWSER) {
      throw new Error('Registry database is available only on server nodes');
    }
    if (typeof storage?.returnDatabaseByName !== 'function') {
      throw new Error('Registry database storage is unavailable');
    }
    const db = await storage.returnDatabaseByName(DATABASE_NAME);
    if (!db) {
      throw new Error('Registry database is unavailable');
    }
    return db;
  }

  async ensureSchema() {
    if (this.app?.BROWSER) {
      return;
    }
    const storage = this.app?.storage;
    const filesystem = storage?.returnFileSystem?.();
    const schemaPath = path.join(__dirname, '../sql/records.sql');
    if (!filesystem?.existsSync(schemaPath)) {
      throw new Error('Registry database schema is unavailable');
    }
    const db = await this.connection();
    await db.exec(filesystem.readFileSync(schemaPath, 'utf8'));
  }

  async findByPublicKeys(publicKeys) {
    if (!Array.isArray(publicKeys) || publicKeys.length < 1 || publicKeys.length > MAX_LOOKUP_KEYS) {
      throw new TypeError('Invalid Registry public key lookup');
    }
    const keys = [...new Set(publicKeys)];
    for (const key of keys) {
      this.validatePublicKey(key);
    }

    const params = {};
    const placeholders = keys.map((key, index) => {
      const placeholder = `$publickey${index}`;
      params[placeholder] = key;
      return placeholder;
    });
    const db = await this.connection();
    return db.all(
      `SELECT publickey, identifier
         FROM records
        WHERE publickey IN (${placeholders.join(', ')})`,
      params
    );
  }

  async findByIdentifier(identifier) {
    this.validateLookupIdentifier(identifier);
    const db = await this.connection();
    return db.all(
      `SELECT publickey, identifier
         FROM records
        WHERE identifier = $identifier`,
      { $identifier: identifier }
    );
  }

  async insertRecord(record) {
    this.validateRecord(record);
    const db = await this.connection();
    return db.run(
      `INSERT OR IGNORE INTO records (
         identifier, publickey, unixtime, bid, bsh, lock_block, sig, signer, lc
       ) VALUES (
         $identifier, $publickey, $unixtime, $bid, $bsh, $lock_block, $sig, $signer, $lc
       )`,
      {
        $identifier: record.identifier,
        $publickey: record.publickey,
        $unixtime: record.unixtime,
        $bid: record.bid,
        $bsh: record.bsh,
        $lock_block: record.lock_block,
        $sig: record.sig,
        $signer: record.signer,
        $lc: record.lc
      }
    );
  }

  async updateChainStatus(bid, bsh, lc) {
    if (!Number.isSafeInteger(bid) || bid < 0 || typeof bsh !== 'string' || !bsh || bsh.length > 128) {
      throw new TypeError('Invalid Registry block reference');
    }
    if (lc !== 0 && lc !== 1) {
      throw new TypeError('Invalid Registry chain status');
    }
    const db = await this.connection();
    return db.run(
      `UPDATE records SET lc = $lc WHERE bid = $bid AND bsh = $bsh`,
      { $bid: bid, $bsh: bsh, $lc: lc }
    );
  }

  validatePublicKey(publicKey) {
    if (
      typeof publicKey !== 'string' ||
      publicKey.length > 128 ||
      typeof this.app?.crypto?.isPublicKey !== 'function' ||
      !this.app.crypto.isPublicKey(publicKey)
    ) {
      throw new TypeError('Invalid Registry public key');
    }
  }

  validateLookupIdentifier(identifier) {
    if (
      typeof identifier !== 'string' ||
      identifier.length > MAX_SIGNED_IDENTIFIER_LENGTH ||
      !/^[0-9A-Za-z]+@[^@\s]+$/.test(identifier)
    ) {
      throw new TypeError('Invalid Registry identifier');
    }
  }

  validateRecord(record) {
    const fields = [
      'identifier', 'publickey', 'unixtime', 'bid', 'bsh', 'lock_block', 'sig', 'signer', 'lc'
    ];
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new TypeError('Invalid Registry record');
    }
    const keys = Object.keys(record);
    if (keys.length !== fields.length || fields.some((field) => !Object.prototype.hasOwnProperty.call(record, field))) {
      throw new TypeError('Invalid Registry record fields');
    }
    if (
      typeof record.identifier !== 'string' ||
      !record.identifier ||
      record.identifier.length > MAX_IDENTIFIER_LENGTH ||
      !/^[0-9A-Za-z]+@[^@\s]+$/.test(record.identifier)
    ) {
      throw new TypeError('Invalid Registry record identifier');
    }
    this.validatePublicKey(record.publickey);
    this.validatePublicKey(record.signer);
    if (!Number.isSafeInteger(record.unixtime) || record.unixtime < 0) {
      throw new TypeError('Invalid Registry timestamp');
    }
    if (!Number.isSafeInteger(record.bid) || record.bid < 0) {
      throw new TypeError('Invalid Registry block height');
    }
    if (!Number.isSafeInteger(record.lock_block) || record.lock_block < 0) {
      throw new TypeError('Invalid Registry lock block');
    }
    if (typeof record.bsh !== 'string' || !record.bsh || record.bsh.length > 128) {
      throw new TypeError('Invalid Registry block hash');
    }
    if (typeof record.sig !== 'string' || !record.sig || record.sig.length > 512) {
      throw new TypeError('Invalid Registry signature');
    }
    if (record.lc !== 0 && record.lc !== 1) {
      throw new TypeError('Invalid Registry chain status');
    }
  }
}

RegistryDatabase.DATABASE_NAME = DATABASE_NAME;
RegistryDatabase.MAX_LOOKUP_KEYS = MAX_LOOKUP_KEYS;
RegistryDatabase.MAX_CACHED_KEYS = MAX_CACHED_KEYS;
RegistryDatabase.MAX_IDENTIFIER_LENGTH = MAX_IDENTIFIER_LENGTH;

module.exports = RegistryDatabase;
