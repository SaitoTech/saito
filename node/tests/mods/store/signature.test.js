const assert = require('node:assert/strict');
const test = require('node:test');
const base58 = require('base-58');
const wasm = require('../../../../rust/saito-wasm/pkg/node');
const { verifyTransactionSender } = require('../../../mods/store/lib/signature');

test('Store verifies the precomputed transaction digest through the WASM core verifier', () => {
  const privateKey = '08'.repeat(32);
  const signer = wasm.generate_public_key(privateKey);
  const hash = Buffer.alloc(32, 10);
  const tx = {
    from: [{ publicKey: signer }],
    signature: wasm.sign_hash(hash, privateKey),
    getHashForSignature: () => hash,
    isFrom: (key) => key === signer
  };
  const app = {
    crypto: { fromBase58: (key) => Buffer.from(base58.decode(key)).toString('hex') },
    core: { crypto: { verifySignature: wasm.verify_signature } }
  };

  assert.equal(verifyTransactionSender(app, tx), signer);
  tx.signature = '01'.repeat(64);
  assert.equal(verifyTransactionSender(app, tx), '');
});
