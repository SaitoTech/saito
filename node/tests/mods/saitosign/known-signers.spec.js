const assert = require('node:assert/strict');
const test = require('node:test');
const {
  SIGNER_CACHE_LIMIT,
  knownSigners,
  matchSigner,
  rememberSigner,
  dropCachedSigner
} = require('../../../mods/saitosign/lib/known-signers');

function app(keys = []) {
  const saved = [];
  const application = {
    options: { keys },
    keychain: { keys },
    storage: {
      saveOptions() {
        saved.push(application.options.saitosign);
      }
    },
    saved
  };
  return application;
}

test('a signer who is not in the keylist is cached with name and email', () => {
  const wallet = app();
  rememberSigner(wallet, 'Ada Lovelace', 'Ada@Example.com');
  assert.deepEqual(wallet.options.saitosign.signers, [
    { name: 'Ada Lovelace', email: 'ada@example.com' }
  ]);
  assert.equal(wallet.saved.length, 1);
  assert.equal(matchSigner(wallet, 'ada@example.com').name, 'Ada Lovelace');
  assert.equal(matchSigner(wallet, 'Ada Lovelace').email, 'ada@example.com');
});

test('the keylist is used instead of the cache, and a new wallet key removes the cached signer', () => {
  const wallet = app([{ publicKey: 'key-grace', identifier: 'Grace Hopper', email: 'grace@example.com' }]);
  rememberSigner(wallet, 'Grace Hopper', 'grace@example.com');
  assert.equal(wallet.options.saitosign, undefined);

  rememberSigner(wallet, 'Ada Lovelace', 'ada@example.com');
  wallet.keychain.keys.push({ publicKey: 'key-ada', email: 'ada@example.com', identifier: 'Ada Lovelace' });
  const people = knownSigners(wallet);
  assert.deepEqual(people.map((person) => person.email), ['grace@example.com', 'ada@example.com']);
  assert.equal(people[1].publickey, 'key-ada');
  assert.deepEqual(wallet.options.saitosign.signers, []);
  assert.equal(matchSigner(wallet, 'Ada Lovelace').publickey, 'key-ada');
});

test('repeating a cached signer refreshes it and the list stays within the limit', () => {
  const wallet = app();
  for (let index = 0; index < SIGNER_CACHE_LIMIT; index += 1) {
    rememberSigner(wallet, `Person ${index}`, `person${index}@example.com`);
  }
  rememberSigner(wallet, 'Person 0', 'person0@example.com');
  rememberSigner(wallet, 'Newest', 'newest@example.com');
  const emails = wallet.options.saitosign.signers.map((person) => person.email);
  assert.equal(emails.length, SIGNER_CACHE_LIMIT);
  assert.equal(emails[0], 'newest@example.com');
  assert.equal(emails[1], 'person0@example.com');
  assert.equal(emails.includes('person1@example.com'), false);
});

test('dropping a cached email leaves the other signers in place', () => {
  const wallet = app();
  rememberSigner(wallet, 'Ada Lovelace', 'ada@example.com');
  rememberSigner(wallet, 'Grace Hopper', 'grace@example.com');
  dropCachedSigner(wallet, 'ADA@example.com');
  assert.deepEqual(wallet.options.saitosign.signers, [
    { name: 'Grace Hopper', email: 'grace@example.com' }
  ]);
});
