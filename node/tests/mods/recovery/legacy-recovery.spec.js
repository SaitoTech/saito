const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const secp256k1 = require('secp256k1');
const Crypto = require('../../../lib/saito/core/crypto');
const SaitoRecover = require('../../../lib/saito/ui/modals/saito-recovery/saito-recovery');
const page = require('../../../mods/recovery/web/js/recover.js');

const HASH1 = 'WHENINDISGRACEWITHFORTUNEANDMENSEYESIALLALONEBEWEEPMYOUTCASTSTATE';
const email = 'ada@example.com';
const password = 'correct horse';

function installNavigationCapture() {
  const navigation = [];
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
        navigation.push(url);
      }
    }
  };
  global.location = global.window.location;
  return navigation;
}

function recoveryPassphrase() {
  const { hash } = require('blake3');
  const digest = (text) => hash(text).toString('hex');
  return digest(digest(email + password) + HASH1);
}

describe('legacy recovery page', () => {
  afterEach(() => {
    delete global.sconfirm;
    delete global.sessionStorage;
    delete global.window;
    delete global.location;
    delete global.saito;
    delete global.CryptoJS;
    delete global.JsonFormatter;
    delete global.saitoSecp256k1;
  });

  test('the normal application does not import the legacy recovery scripts', () => {
    const files = [
      'mods/recovery/recovery.js',
      'mods/mixin/mixin.js',
      'mods/mixin/lib/accounts.js',
      'lib/saito/crypto.ts',
      'lib/saito/wallet.ts',
      'apps/browser/index.ts'
    ];
    files.forEach((file) => {
      const source = fs.readFileSync(path.join(__dirname, '../../../', file), 'utf8');
      expect(source).not.toContain('web/js/recover');
      expect(source).not.toContain('legacy-aes');
      expect(source).not.toContain("require('node-cryptojs-aes')");
    });
    const browser = fs.readFileSync(path.join(__dirname, '../../../apps/browser/index.ts'), 'utf8');
    expect(browser).toContain('(window as any).saito = saito;');
  });

  test('confirming a wallet backup stores the original text and opens recovery', async () => {
    const original = '{"ct":"aa","iv":"bb","s":"cc"}\n';
    global.sconfirm = jest.fn(async (message) => {
      expect(message).toContain('Legacy Recovery');
      expect(message).toContain('Choose OK');
      return true;
    });
    const navigation = installNavigationCapture();
    const dialog = new SaitoRecover({}, {});
    await dialog.offerLegacyDownload(original, 'wallet.aes');
    expect(sessionStorage.getItem('saito.legacyCiphertext')).toBe(original);
    expect(navigation).toEqual(['/recovery/recover.html']);
  });

  test('canceling a wallet backup leaves session storage empty', async () => {
    global.sconfirm = jest.fn(async () => false);
    const navigation = installNavigationCapture();
    const dialog = new SaitoRecover({}, {});
    await dialog.offerLegacyDownload('{"ct":"aa","iv":"bb","s":"cc"}', 'wallet.aes');
    expect(sessionStorage.getItem('saito.legacyCiphertext')).toBeNull();
    expect(navigation).toEqual([]);
  });

  test('classifies legacy files and rejects current envelopes', () => {
    expect(page.identifyLegacyBackup('{"ct":"aa","iv":"bb","s":"cc"}')).toBe('wallet');
    const mixin = Buffer.concat([
      Buffer.from([0x02]),
      Buffer.alloc(32, 1),
      Buffer.from(JSON.stringify({ ct: 'cipher' }), 'utf8')
    ]);
    expect(page.identifyLegacyBackup(mixin.toString('base64'))).toBe('mixin');
    expect(page.identifyLegacyBackup('WK1:current')).toBe('current');
    expect(page.identifyLegacyBackup('RC1:current')).toBe('current');
    expect(page.identifyLegacyBackup('EC1:current')).toBe('current');
    expect(page.identifyLegacyBackup('plain wallet')).toBe('unknown');
  });

  test('decrypts a wallet backup produced by aesEncrypt', async () => {
    const wallet = JSON.stringify({
      wallet: { publicKey: 'wallet-public', privateKey: 'ab'.repeat(32) }
    });
    const stored = new Crypto({}).aesEncrypt(wallet, recoveryPassphrase());
    expect(await page.decryptWalletBackup(stored, email, password)).toBe(wallet);
    expect(await page.decryptWalletBackup(stored, email, 'wrong')).toBeNull();

    const context = {};
    vm.createContext(context);
    vm.runInContext(
      fs.readFileSync(path.join(__dirname, '../../../mods/recovery/web/js/legacy-aes.js'), 'utf8'),
      context
    );
    global.CryptoJS = context.CryptoJS;
    global.JsonFormatter = context.JsonFormatter;
    expect(await page.decryptWalletBackup(stored, email, password)).toBe(wallet);
  });

  test('decrypts a Mixin backup produced by encryptWithPublicKey', async () => {
    const credentials = {
      user_id: 'user-1',
      full_name: 'Saito User',
      session_id: 'session'
    };
    let privateKey;
    do {
      privateKey = require('crypto').randomBytes(32);
    } while (!secp256k1.privateKeyVerify(privateKey));
    const generated = [];
    const crypto = new Crypto({
      core: {
        crypto: {
          // Jest cannot parse the WASM package's ESM snippet. Node can, and this
          // is the same generate_private_key the server binds onto app.core.crypto.
          generatePrivateKey() {
            const result = spawnSync(
              process.execPath,
              ['-e', "process.stdout.write(require('saito-wasm/pkg/node').generate_private_key())"],
              { cwd: path.join(__dirname, '../../..'), encoding: 'utf8' }
            );
            if (result.status !== 0) {
              throw new Error(result.stderr || 'WASM generate_private_key failed');
            }
            generated.push(result.stdout);
            return result.stdout;
          }
        }
      }
    });
    const publicKey = crypto.toBase58(secp256k1.publicKeyCreate(privateKey, true).toString('hex'));
    const plaintext = Buffer.from(JSON.stringify(credentials), 'utf8');
    const first = crypto.encryptWithPublicKey(plaintext, publicKey);
    const second = crypto.encryptWithPublicKey(plaintext, publicKey);
    const stored = first.toString('base64');

    expect(generated.length).toBe(2);
    for (const key of generated) {
      expect(key).toMatch(/^[0-9a-f]{64}$/);
      expect(secp256k1.privateKeyVerify(Buffer.from(key, 'hex'))).toBe(true);
    }
    expect(first.equals(second)).toBe(false);
    for (const packet of [first, second]) {
      expect(secp256k1.publicKeyVerify(packet.subarray(0, 33))).toBe(true);
    }
    expect(JSON.parse(crypto.decryptWithPrivateKey(first, privateKey.toString('hex')).toString('utf8'))).toEqual(credentials);
    expect(JSON.parse(crypto.decryptWithPrivateKey(second, privateKey.toString('hex')).toString('utf8'))).toEqual(credentials);

    expect(page.identifyLegacyBackup(stored)).toBe('mixin');
    expect(page.decryptMixinBackup(stored, privateKey.toString('hex'))).toEqual(credentials);

    require('../../../mods/recovery/web/js/secp256k1.js');
    expect(page.decryptMixinBackup(stored, privateKey.toString('hex'))).toEqual(credentials);
    expect(page.decryptMixinBackup(stored, '00'.repeat(32))).toBeNull();

    // Ciphertext produced by the previous crypto-browserify ephemeral key.
    const previousPrivateKey = 'da94a2b2264ab054c766855371b3add32767b2e9f18137401c391c405043f98a';
    const previousCiphertext = 'AkuKuQJ7Mez1ni0ac9FmnLY81d7ezibn+w13keePFnMleyJjdCI6InRTc1hFMmtLZzd6VzlFcFgrT2F3QThFRytLSFZWRmx4NnJ6bXJLcHRyRXlyV3BvczcwSVRlSTQ3OUloQnhNVXhiRkhaQ01ndnRYTlh6cUxoaU1LazQyZGdza3ZWbVBNL3Vtd1hnamN6L1FyY3k5YnlKTWFRWTdCdVZ2UUhJMVJhNE9NT1V5MWgyWnh4YkloWmRUZVJBZz09IiwiaXYiOiJkN2M1Mzc5MjAxMjIzNGY1YjgxMzJkM2RiYjVmZjAzZiIsInMiOiJhOWIwODlkZDE0MGRmZDRiIn0=';
    const previousCredentials = {
      user_id: 'legacy-user',
      full_name: 'Legacy User',
      session_id: 'legacy-session'
    };
    expect(JSON.parse(crypto.decryptWithPrivateKey(Buffer.from(previousCiphertext, 'base64'), previousPrivateKey).toString('utf8'))).toEqual(previousCredentials);
    expect(page.decryptMixinBackup(previousCiphertext, previousPrivateKey)).toEqual(previousCredentials);
  });

  test('restores a wallet only after onUpgrade succeeds', async () => {
    const assign = jest.fn();
    global.location = { assign };
    global.saito = {
      wallet: { onUpgrade: jest.fn(async () => false) },
      modules: { returnModule() { return null; } }
    };
    const plaintext = '{"wallet":{"publicKey":"pub","privateKey":"key"}}';
    expect(await page.restoreLegacyBackup('wallet', plaintext)).toBe(false);
    expect(global.saito.wallet.onUpgrade).toHaveBeenCalledWith('import', '', plaintext);
    expect(assign).not.toHaveBeenCalled();

    global.saito.wallet.onUpgrade.mockResolvedValue(true);
    expect(await page.restoreLegacyBackup('wallet', plaintext)).toBe(true);
    expect(assign).toHaveBeenCalledWith('/recovery/success.html');
  });

  test('restores Mixin credentials only when Mixin is active', async () => {
    const assign = jest.fn();
    const saveCredentials = jest.fn();
    global.location = { assign };
    global.saito = {
      wallet: { onUpgrade: jest.fn() },
      options: {},
      modules: { returnModule() { return null; } }
    };
    const credentials = { user_id: 'user-1', session_id: 'session' };
    expect(await page.restoreLegacyBackup('mixin', credentials)).toEqual({ installed: false });
    expect(saveCredentials).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    expect(global.saito.wallet.onUpgrade).not.toHaveBeenCalled();

    global.saito.modules.returnModule = () => ({
      accounts: {
        saveCredentials(value) {
          saveCredentials(value);
          global.saito.options.mixin = { user_id: value.user_id };
        }
      }
    });
    expect(await page.restoreLegacyBackup('mixin', credentials)).toBe(true);
    expect(saveCredentials).toHaveBeenCalledWith(credentials);
    expect(global.saito.options.mixin.user_id).toBe('user-1');
    expect(assign).toHaveBeenCalledWith('/recovery/success.html?kind=mixin');
  });
});
