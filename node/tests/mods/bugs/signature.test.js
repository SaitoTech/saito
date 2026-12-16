const assert = require('node:assert/strict');
const test = require('node:test');
const wasm = require('../../../../rust/saito-wasm/pkg/node');
const { verifyTransactionSignatureHash } = require('../../../mods/bugs/lib/signature');

test('Bugs verifies transaction digests through the WASM core verifier', () => {
  const privateKey = '07'.repeat(32);
  const signer = wasm.generate_public_key(privateKey);
  const hash = Buffer.alloc(32, 9);
  const tx = {
    signature: wasm.sign_hash(hash, privateKey),
    getHashForSignature: () => hash
  };
  const app = { core: { crypto: { verifySignature: wasm.verify_signature } } };

  assert.equal(verifyTransactionSignatureHash(app, tx, signer), true);
  tx.signature = '01'.repeat(64);
  assert.equal(verifyTransactionSignatureHash(app, tx, signer), false);
});
