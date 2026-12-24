const assert = require('node:assert/strict');
const test = require('node:test');
const { issueCode, redeemCode } = require('../../../mods/saitosign/lib/email-code');
const { verifyEmail } = require('../../../mods/saitosign/lib/auth');

const appWith = (sendMail) => ({
  crypto: { signMessage: (message, key) => `${key}:${message}`, verifyMessage: () => true },
  wallet: { getPrivateKey: async () => 'server' },
  options: { server: { endpoint: { protocol: 'https', host: 'saito.example', port: 443 } } },
  modules: { returnModule: () => ({ sendMail }) }
});

test('sending again keeps the first code working, and wrong guesses still count', () => {
  const store = new Map();
  const who = { email: 'ada@example.com', publickey: 'ada-key' };
  const first = issueCode(store, { ...who, signature: 'proof', now: 0, randomInt: () => 123456 });
  redeemCode(store, { ...who, code: '000000', now: 1 });
  const again = issueCode(store, { ...who, signature: 'proof', now: 20 * 60 * 1000, randomInt: () => 654321 });
  assert.equal(again, first);
  assert.equal([...store.values()][0].attempts, 1);
  assert.equal(redeemCode(store, { ...who, code: first, now: 45 * 60 * 1000 }).success, true);
  // Once used or expired, the next one is new.
  assert.equal(issueCode(store, { ...who, signature: 'proof', now: 46 * 60 * 1000, randomInt: () => 654321 }), '654321');
});

test('a code email that is refused is reported, not shown as sent', async () => {
  await assert.rejects(verifyEmail(appWith(async () => { throw new Error('refused'); }), 'ada@example.com', 'ada-key', '123456'), /refused/);
  const sent = [];
  await verifyEmail(appWith(async (mail) => { sent.push(mail); }), 'ada@example.com', 'ada-key', '123456');
  assert.equal(sent[0].subject, 'Your SaitoSign code: 123456');
  assert.match(`${sent[0].html || ''}${sent[0].text}`, /123456/);
});
