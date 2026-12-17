const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3');
const Base58 = require('base-58');
const secp256k1 = require('secp256k1');
const { open } = require('sqlite');

jest.mock(
  '../../../lib/templates/modtemplate',
  () =>
    class {
      async initialize() {}
    }
);
jest.mock('../../../mods/registry/lib/register-username', () => class {});
jest.mock('saito-js/lib/peer_service', () => ({ default: class {} }));

const Registry = require('../../../mods/registry/registry');
const schema = fs.readFileSync(path.join(__dirname, '../../../mods/registry/sql/records.sql'), 'utf8');

function registry(db) {
  const app = {
    BROWSER: 0,
    options: {},
    connection: { on: jest.fn() },
    crypto: {
      signMessage: jest.fn(),
      verifyMessage: jest.fn(),
      isPublicKey: (key) => typeof key === 'string' && /^[A-Za-z0-9]{1,128}$/.test(key)
    },
    wallet: {
      createUnsignedTransactionWithDefaultFee: jest.fn().mockResolvedValue({
        msg: {},
        sign: jest.fn()
      })
    },
    network: { propagateTransaction: jest.fn(), sendRequestAsTransaction: jest.fn() },
    keychain: { returnIdentifierByPublicKey: jest.fn(() => '') },
    storage: {
      returnFileSystem: () => fs,
      returnDatabaseByName: async (dbname) => {
        expect(dbname).toBe('registry');
        return db;
      },
      executeDatabase: (sql) => db.exec(sql),
      queryDatabase: (sql, params) => db.all(sql, params),
      runDatabase: jest.fn((sql, params) => db.run(sql, params))
    }
  };
  const mod = new Registry(app);
  mod.publicKey = mod.registry_publickey;
  return mod;
}

describe('registry identifier limits', () => {
  let db;
  beforeEach(async () => {
    db = await open({ filename: ':memory:', driver: sqlite3.Database });
  });
  afterEach(async () => db.close());

  test('accepts 51 total characters and rejects 52 before creating a transaction', async () => {
    const mod = registry(db);
    await expect(mod.tryRegisterIdentifier('a'.repeat(46))).rejects.toThrow('51');
    expect(mod.app.wallet.createUnsignedTransactionWithDefaultFee).not.toHaveBeenCalled();
    await expect(mod.tryRegisterIdentifier('a'.repeat(45))).resolves.toBe(true);
    const tx = mod.app.network.propagateTransaction.mock.calls[0][0];
    expect(tx.msg.identifier).toBe('a'.repeat(45) + '@saito');
    expect(tx.sign).toHaveBeenCalledTimes(1);
  });

  test.each(['', 'a b', 'a_b', '<script>', null, 123])('rejects invalid registration input %p', async (name) => {
    const mod = registry(db);
    await expect(mod.tryRegisterIdentifier(name)).rejects.toThrow();
    expect(mod.app.wallet.createUnsignedTransactionWithDefaultFee).not.toHaveBeenCalled();
  });

  test.each(['a'.repeat(46) + '@saito', 'a'.repeat(1000000), '', 'a', '@saito', 'a@', 'a@@saito', 'a_b@saito', null, {}])(
    'rejects invalid registration before signing or storing',
    async (identifier) => {
      const mod = registry(db);
      await mod.onConfirmation(
        {},
        {
          returnMessage: () => ({ module: 'Registry', identifier })
        },
        0
      );
      expect(mod.app.crypto.signMessage).not.toHaveBeenCalled();
      expect(mod.app.storage.runDatabase).not.toHaveBeenCalled();
    }
  );

  test.each(['a'.repeat(45) + '@saito', 'a'.repeat(49) + '@x', 'a@' + 'b'.repeat(49)])(
    'registers an incoming 51-character identifier %s', async (identifier) => {
      const mod = registry(db);
      const reply = { msg: {}, sign: jest.fn() };
      mod.app.wallet.getPrivateKey = jest.fn().mockResolvedValue('RegistryPrivateKey');
      mod.app.wallet.createUnsignedTransaction = jest.fn().mockResolvedValue(reply);
      mod.addRecord = jest.fn().mockResolvedValue(1);

      await mod.onConfirmation(
        { id: 1, hash: 'BlockHash' },
        {
          returnMessage: () => ({ module: 'Registry', identifier }),
          from: [{ publicKey: 'UserKey' }],
          isTo: (publicKey) => publicKey === mod.publicKey
        },
        0
      );

      expect(mod.app.crypto.signMessage).toHaveBeenCalledTimes(1);
      expect(mod.addRecord.mock.calls[0][0]).toBe(identifier);
      expect(reply.msg.identifier).toBe(identifier);
      expect(reply.msg.bsh).toBe('BlockHash');
      expect(reply.msg.title).toBe('Address Registration Success!');
      expect(mod.app.network.propagateTransaction).toHaveBeenCalledWith(reply);
    }
  );

  test.each([['a'.repeat(49), '@x'], ['a', '@' + 'b'.repeat(49)]])(
    'counts the complete identifier for a custom domain', async (name, domain) => {
      const mod = registry(db);
      await expect(mod.tryRegisterIdentifier(name + 'a', domain)).rejects.toThrow('51');
      expect(mod.app.wallet.createUnsignedTransactionWithDefaultFee).not.toHaveBeenCalled();
      await expect(mod.tryRegisterIdentifier(name, domain)).resolves.toBe(true);
      expect(mod.app.network.propagateTransaction.mock.calls[0][0].msg.identifier).toBe(name + domain);
    }
  );

  test('databases preserve identifiers longer than 255 characters on inserts and updates', async () => {
    await db.exec(schema);
    const identifier = 'a'.repeat(256) + '@saito';
    await db.run('INSERT OR IGNORE INTO records (identifier) VALUES (?)', identifier);
    expect(await db.get('SELECT identifier FROM records')).toEqual({ identifier });

    const updatedIdentifier = 'b'.repeat(10000) + '@saito';
    await db.run('UPDATE records SET identifier = ?', updatedIdentifier);
    expect(await db.get('SELECT identifier FROM records')).toEqual({
      identifier: updatedIdentifier
    });
  });

  test('startup preserves long signed records and allows subsequent long record writes', async () => {
    await db.exec(schema);
    const longName = 'a'.repeat(10000) + '@saito';
    await db.run(
      'INSERT INTO records (identifier, publickey, sig) VALUES (?, ?, ?)',
      longName,
      'LegacyKey',
      'original-signature'
    );
    const mod = registry(db);
    await mod.initialize(mod.app);
    await mod.initialize(mod.app);
    expect(await db.get('SELECT identifier, sig FROM records')).toEqual({
      identifier: longName,
      sig: 'original-signature'
    });
    await db.run('INSERT INTO records (identifier) VALUES (?)', 'b'.repeat(256));
    await db.run('UPDATE records SET identifier = ? WHERE identifier = ?', [
      'c'.repeat(256),
      'b'.repeat(256)
    ]);
    expect(await db.get('SELECT identifier FROM records WHERE identifier = ?', 'c'.repeat(256)))
      .toEqual({ identifier: 'c'.repeat(256) });
    expect(await db.get('SELECT identifier, sig FROM records WHERE publickey = ?', 'LegacyKey'))
      .toEqual({ identifier: longName, sig: 'original-signature' });
  });

  test.each([50, 51, 52, 10000])('caps database lookup results of length %i at 51 characters', async (length) => {
    await db.exec(schema);
    const prefix = 'abcdefghijklmnopqrstuvwxyz0123456789ABC';
    const storedIdentifier = prefix + 'x'.repeat(length - prefix.length - 6) + '@saito';
    const expectedIdentifier = length <= 51 ? storedIdentifier : storedIdentifier.substring(0, 51);
    await db.run(
      'INSERT INTO records (identifier, publickey, sig) VALUES (?, ?, ?)',
      storedIdentifier,
      'LegacyKey',
      'original-signature'
    );
    await db.run('UPDATE records SET lc = 0');
    await db.run(
      'INSERT INTO records (identifier, publickey) VALUES (?, ?)',
      'normal@saito',
      'NormalKey'
    );
    const mod = registry(db);
    const callback = jest.fn();
    await mod.fetchIdentifiersFromDatabase(['LegacyKey', 'NormalKey'], callback);
    expect(callback).toHaveBeenCalledWith({
      NormalKey: 'normal@saito',
      LegacyKey: expectedIdentifier
    });
    expect(mod.cached_keys.LegacyKey).toBe(expectedIdentifier);
    expect(mod.cached_keys.NormalKey).toBe('normal@saito');
    expect(await db.get('SELECT identifier, sig FROM records WHERE publickey = ?', 'LegacyKey'))
      .toEqual({ identifier: storedIdentifier, sig: 'original-signature' });
  });

  test('caps identifiers returned through the database lookup peer fallback at 51 characters', async () => {
    await db.exec(schema);
    const mod = registry(db);
    mod.publicKey = 'LocalKey';
    mod.peers = [{ publicKey: mod.registry_publickey }];
    mod.queryKeys = jest.fn((peer, keys, callback) => {
      callback({ LegacyKey: 'a'.repeat(46) + '@saito', NormalKey: 'normal@saito' });
    });
    const callback = jest.fn();

    await mod.fetchIdentifiersFromDatabase(['LegacyKey', 'NormalKey'], callback);

    const expected = { NormalKey: 'normal@saito' };
    expect(callback).toHaveBeenCalledWith(expected);
    expect(mod.cached_keys).toEqual(expected);
  });

  test('direct record writes preserve identifiers longer than 255 characters', async () => {
    await db.exec(schema);
    const mod = registry(db);
    const identifier = 'a'.repeat(256) + '@saito';
    expect(await mod.addRecord(
      identifier,
      'LegacyKey',
      1,
      1,
      'BlockHash',
      0,
      'signature',
      mod.registry_publickey,
      1
    )).toBe(1);
    expect(await db.get('SELECT identifier FROM records')).toEqual({ identifier });
  });

  test.each([50, 51, 52, 256])('caps peer identifiers of length %i at 51 characters', (length) => {
    const mod = registry(db);
    const identifier = 'a'.repeat(length - 6) + '@saito';
    const missingKey = 'M'.repeat(60);
    const response = { NormalKey: 'normal@saito', LegacyKey: identifier, [missingKey]: missingKey };
    mod.app.network.sendRequestAsTransaction.mockImplementation((request, data, callback) => {
      callback(response);
    });
    const callback = jest.fn();
    mod.queryKeys({ publicKey: 'PeerKey' }, ['NormalKey', 'LegacyKey', missingKey], callback);
    const expected = { NormalKey: 'normal@saito', [missingKey]: missingKey };
    if (length <= 51) expected.LegacyKey = identifier;
    expect(callback).toHaveBeenCalledWith(expected);
    expect(response.LegacyKey).toBe(identifier);
  });

  test('overlay displays the registry length error and restores the form', async () => {
    const RegisterUsername = jest.requireActual('../../../mods/registry/lib/register-username');
    const mod = registry(db);
    const input = { value: 'a'.repeat(46) + '@saito', select: jest.fn(), remove: jest.fn() };
    const submit = {};
    const overlay = Object.create(RegisterUsername.prototype);
    overlay.app = mod.app;
    overlay.mod = mod;
    overlay.loader = { render: jest.fn() };
    overlay.render = jest.fn();
    const element = { classList: { add: jest.fn() }, remove: jest.fn() };
    mod.app.browser = { addElementToId: jest.fn() };
    global.document = {
      querySelector: (selector) => {
        if (selector === '#saito-overlay-form-input') return input;
        if (selector === '.saito-overlay-form-submit') return submit;
        return element;
      },
      getElementById: () => ({})
    };
    global.salert = jest.fn();
    try {
      overlay.attachEvents();
      submit.onclick({ preventDefault() {} });
      expect(global.salert).toHaveBeenCalledWith('Identifier must be 51 characters or fewer and contain only alphanumeric characters');
      expect(mod.app.wallet.createUnsignedTransactionWithDefaultFee).not.toHaveBeenCalled();
      expect(mod.app.network.propagateTransaction).not.toHaveBeenCalled();
      expect(mod.app.network.sendRequestAsTransaction).not.toHaveBeenCalled();
      expect(overlay.render).toHaveBeenCalledTimes(1);
    } finally {
      delete global.document;
      delete global.salert;
    }
  });
});

describe('registry pure transaction protocol', () => {
  let db;
  beforeEach(async () => {
    db = await open({ filename: ':memory:', driver: sqlite3.Database });
    await db.exec(schema);
  });
  afterEach(async () => db.close());

  test('supports batch lookup, namecheck, and cached-key sync through named transactions', async () => {
    const mod = registry(db);
    await mod.addRecord(
      'alice@saito', 'PublicKeyOne', 1, 1, 'BlockHash', 0, 'signature', mod.registry_publickey, 1
    );
    mod.cached_keys = { PublicKeyOne: 'alice@saito' };

    const peer = { publicKey: 'RemotePeer' };
    const send = async (request, data, sender = peer.publicKey, signature = '') => {
      let response;
      const handled = await mod.handlePeerTransaction(
        mod.app,
        {
          from: [{ publicKey: sender }],
          signature,
          getHashForSignature: () => 'hash',
          returnMessage: () => ({ request, data })
        },
        peer,
        (value) => { response = value; }
      );
      return { handled, response };
    };

    expect(await send('registry query', {
      request: 'registry query', keys: ['PublicKeyOne']
    })).toEqual({ handled: true, response: { PublicKeyOne: 'alice@saito' } });
    expect(await send('registry query', {
      request: 'registry namecheck', identifier: 'alice@saito'
    })).toEqual({
      handled: 1,
      response: [{ publickey: 'PublicKeyOne', identifier: 'alice@saito' }]
    });
    expect(await send('registry', { request: 'cached keys' })).toEqual({
      handled: 1,
      response: { PublicKeyOne: 'alice@saito' }
    });
    expect(await db.get('SELECT COUNT(*) AS count FROM records')).toEqual({ count: 1 });
  });

  test('bounds multi-key lookup transactions and queries only the first Registry peer', async () => {
    const mod = registry(db);
    mod.publicKey = 'LocalNode';
    mod.peers = [{ publicKey: 'RegistryPeer' }, { publicKey: 'SecondPeer' }];
    mod.app.network.sendRequestAsTransaction.mockImplementation((request, data, callback) => {
      callback({});
    });
    const callback = jest.fn();
    const keys = Array.from({ length: 205 }, (_, index) => `PublicKey${index}`);

    mod.fetchManyIdentifiers(keys, callback);
    await new Promise((resolve) => setImmediate(resolve));

    expect(mod.app.network.sendRequestAsTransaction).toHaveBeenCalledTimes(3);
    expect(mod.app.network.sendRequestAsTransaction.mock.calls.map((call) => call[1].keys.length))
      .toEqual([100, 100, 5]);
    expect(mod.app.network.sendRequestAsTransaction.mock.calls.every((call) => call[3] === 'RegistryPeer'))
      .toBe(true);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  test('module installation initializes the Registry schema through its database class', async () => {
    const mod = registry(db);
    await mod.installModule(mod.app);
    expect(await db.get("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'records'"))
      .toEqual({ name: 'records' });
  });

  test('duplicate registration proofs cannot replace an existing identifier record', async () => {
    const mod = registry(db);
    const original = [
      'alice@saito', 'PublicKeyOne', 1, 7, 'BlockHash', 0, 'signature', mod.registry_publickey, 1
    ];
    expect(await mod.addRecord(...original)).toBe(1);
    expect(await mod.addRecord(
      'alice@saito', 'PublicKeyTwo', 2, 8, 'OtherHash', 0, 'other-signature', mod.registry_publickey, 1
    )).toBe(0);
    expect(await db.get('SELECT publickey, bid FROM records WHERE identifier = ?', 'alice@saito'))
      .toEqual({ publickey: 'PublicKeyOne', bid: 7 });
  });

  test('reorganization updates validate their inputs and use the database interface', async () => {
    const mod = registry(db);
    await mod.addRecord(
      'alice@saito', 'PublicKeyOne', 1, 7, 'BlockHash', 0, 'signature', mod.registry_publickey, 1
    );
    await mod.onChainReorganization(7, 'BlockHash', false);
    expect(await db.get('SELECT lc FROM records WHERE identifier = ?', 'alice@saito')).toEqual({ lc: 0 });
    await expect(mod.onChainReorganization('7; DELETE FROM records', 'BlockHash', false)).rejects.toThrow();
    await expect(mod.onChainReorganization(7, 'BlockHash', '0')).rejects.toThrow(/chain status/);
    expect(await db.get('SELECT COUNT(*) AS count FROM records')).toEqual({ count: 1 });
  });

  test('browser reorganization skips the server database', async () => {
    const mod = registry(db);
    mod.app.BROWSER = 1;
    const update = jest.spyOn(mod.database, 'updateChainStatus');
    await mod.onChainReorganization(7, 'BlockHash', false);
    expect(update).not.toHaveBeenCalled();
  });

  test('answers a taken name from the local registry before asking the registrar', async () => {
    const mod = registry(db);
    await mod.addRecord(
      'alice@saito', 'PublicKeyOne', 1, 1, 'BlockHash', 0, 'signature', mod.registry_publickey, 1
    );
    mod.publicKey = 'LocalNode';
    mod.peers = [{ publicKey: mod.registry_publickey }];
    const callback = jest.fn();

    expect(await mod.checkIdentifierInDatabase('alice@saito', callback)).toBe(1);
    expect(callback).toHaveBeenCalledWith([{ publickey: 'PublicKeyOne', identifier: 'alice@saito' }]);
    expect(mod.app.network.sendRequestAsTransaction).not.toHaveBeenCalled();

    callback.mockClear();
    expect(await mod.checkIdentifierInDatabase('bob@saito', callback)).toBe(1);
    expect(callback).not.toHaveBeenCalled();
    expect(mod.app.network.sendRequestAsTransaction).toHaveBeenCalledWith(
      'registry query',
      { request: 'registry namecheck', identifier: 'bob@saito' },
      expect.any(Function),
      mod.registry_publickey
    );
  });

  test('verifies a signed peer digest once and recognizes the unsigned WASM placeholder', async () => {
    const mod = registry(db);
    const privateKey = Buffer.alloc(32, 1);
    const peer = { publicKey: Base58.encode(secp256k1.publicKeyCreate(privateKey)) };
    const digest = Buffer.alloc(32, 7);
    const callback = jest.fn();
    const tx = {
      from: [peer],
      signature: secp256k1.sign(digest, privateKey).signature.toString('hex'),
      generateHashForSignature: jest.fn(),
      getHashForSignature: () => digest,
      returnMessage: () => ({ request: 'registry', data: { request: 'cached keys' } })
    };

    expect(await mod.handlePeerTransaction(mod.app, tx, peer, callback)).toBe(1);
    expect(callback).toHaveBeenCalledWith({});
    expect(tx.generateHashForSignature).toHaveBeenCalledTimes(1);

    callback.mockClear();
    digest[0] ^= 1;
    expect(await mod.handlePeerTransaction(mod.app, tx, peer, callback)).toBe(0);
    expect(callback).not.toHaveBeenCalled();

    tx.generateHashForSignature.mockClear();
    tx.signature = '0'.repeat(128);
    expect(await mod.handlePeerTransaction(mod.app, tx, peer, callback)).toBe(1);
    expect(callback).toHaveBeenCalledWith({});
    expect(tx.generateHashForSignature).not.toHaveBeenCalled();
  });

  test('rejects spoofed senders, invalid signatures, extra fields, oversized lookups, and SQL payloads', async () => {
    const mod = registry(db);
    const peer = { publicKey: 'RemotePeer' };
    const request = { request: 'registry query', keys: ['PublicKeyOne'] };
    const callback = jest.fn();
    const tx = (data, sender = peer.publicKey, signature = '') => ({
      from: [{ publicKey: sender }],
      signature,
      getHashForSignature: () => 'hash',
      returnMessage: () => ({ request: 'registry query', data })
    });

    expect(await mod.handlePeerTransaction(mod.app, tx(request, 'SpoofedPeer'), peer, callback)).toBe(0);
    expect(callback).not.toHaveBeenCalled();

    for (const signature of ['bad-signature', '0', '0'.repeat(127)]) {
      expect(await mod.handlePeerTransaction(mod.app, tx(request, peer.publicKey, signature), peer, callback)).toBe(0);
      expect(callback).not.toHaveBeenCalled();
    }

    for (const data of [
      { ...request, sql: 'SELECT * FROM records' },
      { request: 'registry query', keys: ['PublicKeyOne'], dbname: '../escape' },
      { request: 'registry query', keys: Array(101).fill('PublicKeyOne') },
      { request: 'registry query', keys: ['PublicKeyOne; DROP TABLE records'] },
      { request: 'registry write', sql: 'DELETE FROM records' }
    ]) {
      callback.mockClear();
      const response = await mod.handlePeerTransaction(mod.app, tx(data), peer, callback);
      expect(response).toBe(1);
      expect(callback).toHaveBeenCalledWith({ err: 'Invalid Registry request' });
    }
    expect(await db.get('SELECT COUNT(*) AS count FROM records')).toEqual({ count: 0 });
  });

  test('mirrors only proofs whose signed fields match the record fields', async () => {
    const mod = registry(db);
    mod.publicKey = 'MirrorNode';
    mod.app.crypto.verifyMessage.mockReturnValue(true);
    const proof = {
      module: 'Email',
      origin: 'Registry',
      title: 'Address Registration Success!',
      identifier: 'alice@saito',
      publickey: 'UserKey',
      unixtime: 123,
      bid: 7,
      bsh: 'BlockHash',
      lock_block: 0,
      signer: mod.registry_publickey,
      signed_message: 'alice@saitoUserKey7BlockHash',
      signature: 'signature'
    };
    const tx = {
      returnMessage: () => proof,
      from: [{ publicKey: mod.registry_publickey }],
      to: [{ publicKey: 'UserKey' }],
      isTo: () => false
    };

    await mod.onConfirmation({ id: 8, hash: 'ConfirmationBlock' }, tx, 0);
    expect(await db.get('SELECT identifier, publickey, bid, bsh FROM records')).toEqual({
      identifier: 'alice@saito',
      publickey: 'UserKey',
      bid: 7,
      bsh: 'BlockHash'
    });

    await db.exec('DELETE FROM records');
    await mod.onConfirmation({ id: 8, hash: 'ConfirmationBlock' }, {
      ...tx,
      returnMessage: () => ({ ...proof, bsh: 'TamperedHash' })
    }, 0);
    expect(await db.get('SELECT COUNT(*) AS count FROM records')).toEqual({ count: 0 });
  });
});
