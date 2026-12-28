// Regression tests for the fixes from the 17 Dec 2026 lay-user QA run.
const assert = require('node:assert/strict');
const { createHash } = require('crypto');
const test = require('node:test');
const { emailVerificationMessage } = require('../../../mods/saitosign/lib/auth');
const { signerKeyForRecord } = require('../../../mods/saitosign/lib/verification-records');

function app(walletKey = 'device-new') {
  return {
    crypto: {
      hash(value) {
        return createHash('sha256').update(String(value)).digest('hex');
      },
      signMessage(message, privateKey) {
        return `sig:${privateKey}:${message}`;
      },
      verifyMessage(message, signature, publicKey) {
        return signature === `sig:${publicKey}:${message}`;
      }
    },
    wallet: {
      publicKey: walletKey,
      getPrivateKey: async () => 'server-key'
    }
  };
}

test('C4/C6: a proof earned on another device does not count on this device', () => {
  const email = 'bob@example.com';
  const proofFor = (key) => ({
    method: 'email',
    publickey: 'server',
    message: emailVerificationMessage(email, key),
    signature: `sig:server:${emailVerificationMessage(email, key)}`
  });
  const user = { email, publickey: 'device-old', verifications: [proofFor('device-old')] };
  // New device: use this device's key so the signer must re-verify here.
  assert.equal(signerKeyForRecord(app('device-new'), user, email), 'device-new');
  // Same device as before: keep the key that earned the proof.
  assert.equal(signerKeyForRecord(app('device-old'), user, email), 'device-old');
});
