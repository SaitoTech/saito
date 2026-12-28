// QA: 6-digit email codes (lib/email-code.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const { issueCode, redeemCode, isShortCode, MAX_ATTEMPTS, CODE_TTL_MS } = require('../../../mods/saitosign/lib/email-code');

test('a code is six digits and swaps once for the stored proof', () => {
  const store = new Map();
  const code = issueCode(store, { email: 'A@x.com', publickey: 'k', signature: 'proof', now: 0, randomInt: () => 42 });
  assert.equal(code, '000042');
  assert.equal(isShortCode(code), true);
  assert.equal(isShortCode('12 34 56'), true);
  assert.equal(isShortCode('a'.repeat(128)), false);
  assert.deepEqual(redeemCode(store, { email: 'a@x.com', publickey: 'k', code: '000 042', now: 1 }), { success: true, signature: 'proof' });
  assert.equal(redeemCode(store, { email: 'a@x.com', publickey: 'k', code: '000042', now: 2 }).success, false);
});

test('codes are tied to the email address and key', () => {
  const store = new Map();
  const code = issueCode(store, { email: 'a@x.com', publickey: 'k', signature: 'proof', now: 0 });
  assert.equal(redeemCode(store, { email: 'b@x.com', publickey: 'k', code, now: 1 }).success, false);
  assert.equal(redeemCode(store, { email: 'a@x.com', publickey: 'other', code, now: 1 }).success, false);
  assert.equal(redeemCode(store, { email: 'a@x.com', publickey: 'k', code, now: 1 }).success, true);
});

test('codes expire', () => {
  const store = new Map();
  const code = issueCode(store, { email: 'a@x.com', publickey: 'k', signature: 'proof', now: 0 });
  const late = redeemCode(store, { email: 'a@x.com', publickey: 'k', code, now: CODE_TTL_MS + 1 });
  assert.equal(late.success, false);
  assert.match(late.error, /expired/);
});

test('too many wrong guesses cancel the code', () => {
  const store = new Map();
  const code = issueCode(store, { email: 'a@x.com', publickey: 'k', signature: 'proof', now: 0, randomInt: () => 5 });
  for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
    assert.equal(redeemCode(store, { email: 'a@x.com', publickey: 'k', code: '999999', now: 1 }).success, false);
  }
  assert.equal(redeemCode(store, { email: 'a@x.com', publickey: 'k', code, now: 2 }).success, false);
});

test('a new email replaces the previous code', () => {
  const store = new Map();
  let n = 0;
  const first = issueCode(store, { email: 'a@x.com', publickey: 'k', signature: 'p1', now: 0, randomInt: () => ++n });
  const second = issueCode(store, { email: 'a@x.com', publickey: 'k', signature: 'p2', now: 1, randomInt: () => ++n });
  assert.notEqual(first, second);
  assert.equal(redeemCode(store, { email: 'a@x.com', publickey: 'k', code: first, now: 2 }).success, false);
  const fresh = issueCode(store, { email: 'a@x.com', publickey: 'k', signature: 'p3', now: 3, randomInt: () => 77 });
  assert.deepEqual(redeemCode(store, { email: 'a@x.com', publickey: 'k', code: fresh, now: 4 }), { success: true, signature: 'p3' });
});
