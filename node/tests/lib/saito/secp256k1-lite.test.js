const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

require('ts-node').register({
  transpileOnly: true,
  compilerOptions: { module: 'commonjs', esModuleInterop: true }
});

const Crypto = require('../../../lib/saito/crypto').default;
const Base58 = require('base-58');
const secp256k1 = require('secp256k1');
const bip39 = require('bip39');
const wasm = require(path.join(__dirname, '../../../../rust/saito-wasm/pkg/node'));

const CURVE_ORDER = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141';
const BELOW_ORDER = 'fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140';

function crypto() {
  return new Crypto({
    core: {
      crypto: {
        compressPublicKey: wasm.compress_public_key.bind(wasm),
        verifyPrivateKey: wasm.verify_private_key.bind(wasm),
        convertPrivateKeyToBIP39Mnemonic: wasm.convert_private_key_to_bip39_mnemonic.bind(wasm),
        convertBIP39MnemonicToPrivateKey: wasm.convert_bip39_mnemonic_to_private_key.bind(wasm)
      }
    }
  });
}

function npmCompressedBase58(publicKeyHex) {
  const compressed = secp256k1.publicKeyConvert(Buffer.from(publicKeyHex, 'hex'), true);
  return Base58.encode(Buffer.from(compressed.toString('hex'), 'hex'));
}

test('compressed and uncompressed public keys match the npm Base58 result', () => {
  const privateKey = Buffer.from('11'.repeat(32), 'hex');
  const compressed = secp256k1.publicKeyCreate(privateKey, true).toString('hex');
  const uncompressed = secp256k1.publicKeyCreate(privateKey, false).toString('hex');
  const expected = npmCompressedBase58(uncompressed);
  const api = crypto();

  assert.equal(api.compressPublicKey(compressed), expected);
  assert.equal(api.compressPublicKey(uncompressed), expected);
  assert.equal(npmCompressedBase58(compressed), expected);
});

test('invalid public keys are rejected', () => {
  const api = crypto();
  assert.throws(() => api.compressPublicKey('00'));
  assert.throws(() => api.compressPublicKey('04'.repeat(65)));
});

test('private-key verification matches the valid scalar range', () => {
  const api = crypto();
  const samples = [
    ['01'.repeat(32), true],
    [BELOW_ORDER, true],
    ['00'.repeat(32), false],
    [CURVE_ORDER, false],
    ['ff'.repeat(32), false],
    ['01'.repeat(31), false],
    ['01'.repeat(33), false]
  ];

  for (const [scalar, valid] of samples) {
    assert.equal(api.verifyPrivateKey(scalar), valid);
    const bytes = Buffer.from(scalar, 'hex');
    const npmValid = bytes.length === 32 && secp256k1.privateKeyVerify(bytes);
    assert.equal(npmValid, valid);
  }
});

test('mnemonic conversion matches npm bip39 and recovery still treats failure as null', () => {
  const api = crypto();
  const samples = [Buffer.alloc(32), Buffer.concat([Buffer.alloc(31), Buffer.from([1])]), Buffer.alloc(32, 0x11)];
  for (const privateKey of samples) {
    const mnemonic = bip39.entropyToMnemonic(privateKey);
    const hex = privateKey.toString('hex');
    assert.equal(api.convertPrivateKeyToBIP39Mnemonic(hex), mnemonic);
    if (secp256k1.privateKeyVerify(privateKey)) {
      assert.equal(api.convertBIP39MnemonicToPrivateKey(mnemonic), hex);
      const fullwidth = mnemonic.replace('b', '\uFF42');
      assert.equal(api.convertBIP39MnemonicToPrivateKey(fullwidth), hex);
      assert.throws(() => api.convertBIP39MnemonicToPrivateKey(' ' + mnemonic));
      assert.throws(() => api.convertBIP39MnemonicToPrivateKey(mnemonic.replace(' ', '  ')));
      assert.throws(() => api.convertBIP39MnemonicToPrivateKey(mnemonic.replace('b', 'B')));
      assert.throws(() => api.convertBIP39MnemonicToPrivateKey(mnemonic + '\n'));
    } else {
      assert.throws(() => api.convertBIP39MnemonicToPrivateKey(mnemonic));
    }
  }

  assert.throws(() =>
    api.convertBIP39MnemonicToPrivateKey(
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
    )
  );
  let recovered = null;
  try {
    recovered = api.convertBIP39MnemonicToPrivateKey('not a valid mnemonic');
  } catch (error) {
    recovered = null;
  }
  assert.equal(recovered, null);
});
