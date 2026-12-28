const Accounts = require('../../../mods/mixin/lib/accounts');

const credentials = {
  user_id: 'user-1',
  full_name: 'Saito User',
  session_id: 'session',
  tip_key_base64: 'tip',
  spend_private_key: 'ab'.repeat(32),
  spend_public_key: 'cd'.repeat(32),
  session_seed: 'ef'.repeat(32),
  backed_up: false
};

function browserCrypto() {
  return {
    generateKeys: () => '11'.repeat(32),
    generatePublicKey: (privateKey) => `pub-${privateKey.slice(0, 4)}`,
    generateSharedSecret: () => 'ab'.repeat(32),
    encrypt(key, plaintext) {
      return Buffer.from(`gcm:${key.toString('hex')}:${plaintext.toString('utf8')}`);
    },
    decrypt(key, ciphertext) {
      const text = Buffer.from(ciphertext).toString('utf8');
      const prefix = `gcm:${key.toString('hex')}:`;
      if (!text.startsWith(prefix)) {
        throw new Error('authentication failed');
      }
      return Buffer.from(text.slice(prefix.length));
    },
    encryptWithPublicKey() {
      throw new Error('browser encryption must not use encryptWithPublicKey');
    },
    decryptWithPrivateKey() {
      throw new Error('browser decryption must not use decryptWithPrivateKey');
    }
  };
}

function browserAccounts() {
  const saved = [];
  const app = {
    BROWSER: 1,
    crypto: browserCrypto(),
    options: {}
  };
  const mod = {
    credentials: {},
    account_created: 0,
    save() {
      saved.push(JSON.parse(JSON.stringify(this.credentials)));
    }
  };
  const accounts = new Accounts(app, mod);
  return { accounts, app, mod, saved };
}

function installNavigationCapture() {
  const navigation = { url: null };
  const store = new Map();
  const sessionStorage = {
    setItem(key, value) {
      store.set(key, String(value));
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    removeItem(key) {
      store.delete(key);
    }
  };
  global.sessionStorage = sessionStorage;
  global.window = {
    sessionStorage,
    location: {
      assign(url) {
        navigation.url = url;
      }
    }
  };
  global.location = global.window.location;
  return navigation;
}

describe('browser Mixin credential encryption', () => {
  afterEach(() => {
    delete global.sconfirm;
    delete global.sessionStorage;
    delete global.window;
    delete global.location;
  });

  test('browser encryption produces the EC1 envelope', () => {
    const { accounts } = browserAccounts();
    const encrypted = accounts.encryptCredentials(credentials, 'recipient-public');
    expect(encrypted.startsWith('EC1:pub-1111:')).toBe(true);
    const payload = Buffer.from(encrypted.slice('EC1:pub-1111:'.length), 'base64').toString('utf8');
    expect(payload.startsWith('gcm:')).toBe(true);
    expect(payload).toContain(credentials.user_id);
    expect(payload).toContain(credentials.spend_private_key);
  });

  test('the browser decrypts an EC1 backup', async () => {
    const { accounts } = browserAccounts();
    const encrypted = accounts.encryptCredentials(credentials, 'recipient-public');
    const restored = await accounts.restoreBrowserCredentials(encrypted, '22'.repeat(32));
    expect(restored).toEqual(credentials);
  });

  test('a legacy backup is not passed to CryptoJS decryption', async () => {
    const { accounts } = browserAccounts();
    const legacy = Buffer.from('{"ct":"ciphertext","iv":"iv","s":"salt"}').toString('base64');
    global.sconfirm = jest.fn(async () => false);
    await expect(accounts.restoreBrowserCredentials(legacy, '22'.repeat(32))).rejects.toThrow(
      /older encryption format/
    );
    expect(global.sconfirm).toHaveBeenCalledTimes(1);
  });

  test('confirming a legacy backup opens the legacy recovery page', async () => {
    const { accounts } = browserAccounts();
    const legacy = Buffer.from('{"ct":"ciphertext","iv":"iv","s":"salt"}').toString('base64');
    const original = legacy;
    global.sconfirm = jest.fn(async (message) => {
      expect(message).toContain('older encryption format');
      expect(message).toContain('Legacy Recovery');
      expect(message).toContain('Choose OK');
      expect(message).not.toMatch(/https?:\/\//);
      return true;
    });
    const navigation = installNavigationCapture();
    await expect(accounts.restoreBrowserCredentials(legacy, '22'.repeat(32))).rejects.toThrow(
      /older encryption format/
    );
    expect(legacy).toBe(original);
    expect(sessionStorage.getItem('saito.legacyCiphertext')).toBe(original);
    expect(navigation.url).toBe('/recovery/recover.html');
  });

  test('declining a legacy backup leaves it untouched', async () => {
    const { accounts, mod, saved } = browserAccounts();
    const legacy = Buffer.from('{"ct":"ciphertext","iv":"iv","s":"salt"}').toString('base64');
    global.sconfirm = jest.fn(async () => false);
    const navigation = installNavigationCapture();
    await expect(accounts.restoreBrowserCredentials(legacy, '22'.repeat(32))).rejects.toThrow(
      /older encryption format/
    );
    expect(navigation.url).toBeNull();
    expect(sessionStorage.getItem('saito.legacyCiphertext')).toBeNull();
    expect(saved).toEqual([]);
    expect(mod.credentials).toEqual({});
    expect(legacy).toBe(Buffer.from('{"ct":"ciphertext","iv":"iv","s":"salt"}').toString('base64'));
  });

  test('a damaged EC1 backup is not restored as credentials', async () => {
    const { accounts } = browserAccounts();
    global.sconfirm = jest.fn(async () => true);
    await expect(accounts.restoreBrowserCredentials('EC1:only', '22'.repeat(32))).rejects.toThrow(
      /damaged/
    );
    await expect(
      accounts.restoreBrowserCredentials('EC1:pub-1111:' + Buffer.from('nope').toString('base64'), '22'.repeat(32))
    ).rejects.toThrow(/damaged/);
    expect(global.sconfirm).not.toHaveBeenCalled();
  });

  test('the server encrypts new credentials as EC1', () => {
    const app = {
      BROWSER: 0,
      crypto: {
        ...browserCrypto(),
        encryptWithPublicKey() {
          throw new Error('server encryption must use the EC1 envelope');
        }
      }
    };
    const accounts = new Accounts(app, {});
    const encrypted = accounts.encryptCredentials(credentials, 'server-user');
    expect(encrypted.startsWith('EC1:pub-1111:')).toBe(true);
    expect(accounts.decryptCredentials(encrypted, '22'.repeat(32))).toEqual(credentials);
  });

  test('the server still decrypts a legacy credential envelope', () => {
    const legacy = Buffer.from('legacy:{"user_id":"user-1","session_seed":"seed"}').toString('base64');
    const app = {
      BROWSER: 0,
      crypto: {
        ...browserCrypto(),
        decryptWithPrivateKey(buf) {
          const text = buf.toString('utf8');
          return Buffer.from(text.slice(text.indexOf('{')));
        }
      }
    };
    const accounts = new Accounts(app, {});
    expect(accounts.decryptCredentials(legacy, '22'.repeat(32))).toEqual({
      user_id: 'user-1',
      session_seed: 'seed'
    });
  });

  test('the browser restores a server-issued EC1 backup', async () => {
    const { accounts } = browserAccounts();
    const serverAccounts = new Accounts(
      {
        BROWSER: 0,
        crypto: browserCrypto()
      },
      {}
    );
    const encrypted = serverAccounts.encryptCredentials(credentials, 'recipient-public');
    const restored = await accounts.restoreBrowserCredentials(encrypted, '22'.repeat(32));
    expect(restored).toEqual(credentials);
  });
});
