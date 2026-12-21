const assert = require('node:assert/strict');
const test = require('node:test');
const { rememberEmailProof, reuseEmailProof, EMAIL_PROOF_DAYS } = require('../../../mods/saitosign/lib/verification-records');
const { verifiedMethods } = require('../../../mods/saitosign/lib/auth');

function app() {
  return {
    options: {},
    storage: { saveOptions() {} },
    // A stand-in signature check: "sig:<message>" by "server".
    crypto: { verifyMessage: (message, signature, key) => key === 'server' && signature === `sig:${message}` }
  };
}

function proof(email, key) {
  const message = `Request received for verification of email ${email} with publickey ${key}`;
  return { method: 'email', publickey: 'server', message, signature: `sig:${message}` };
}

test('an email confirmed on this device is reused for the next document', () => {
  const wallet = app();
  rememberEmailProof(wallet, proof('ashuchat@gmail.com', 'device-key'));
  const user = { name: 'Arnold Shuchat', email: 'ashuchat@gmail.com', publickey: '' };
  assert.equal(reuseEmailProof(wallet, user, 'device-key'), true);
  assert.equal(user.publickey, 'device-key');
  assert.deepEqual(verifiedMethods(wallet, user), ['email']);
});

test('no reuse for another device key, another email, or after 30 days', () => {
  const wallet = app();
  const now = Date.now();
  rememberEmailProof(wallet, proof('ashuchat@gmail.com', 'device-key'), now);
  assert.equal(reuseEmailProof(wallet, { email: 'ashuchat@gmail.com' }, 'other-key', now), false);
  assert.equal(reuseEmailProof(wallet, { email: 'someone@gmail.com' }, 'device-key', now), false);
  const later = now + (EMAIL_PROOF_DAYS + 1) * 24 * 60 * 60 * 1000;
  assert.equal(reuseEmailProof(wallet, { email: 'ashuchat@gmail.com' }, 'device-key', later), false);
});

test('a stored proof with a bad signature is ignored', () => {
  const wallet = app();
  const bad = proof('ashuchat@gmail.com', 'device-key');
  bad.signature = 'forged';
  rememberEmailProof(wallet, bad);
  assert.equal(reuseEmailProof(wallet, { email: 'ashuchat@gmail.com' }, 'device-key'), false);
});
