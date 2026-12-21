const assert = require('node:assert/strict');
const test = require('node:test');
const { knownSigners, matchSigner, rememberSigner, rememberedName } = require('../../../mods/saitosign/lib/known-signers');
const { adoptTypedName, resolveSigner } = require('../../../mods/saitosign/lib/document');

function app(keys = []) {
  const application = {
    options: { keys },
    keychain: { keys },
    storage: { saveOptions() {} }
  };
  return application;
}

test('a typed name beats the name made from an email that sits on a Saito key', () => {
  // The key only knows the email, as after confirming it in SaitoSign.
  const wallet = app([{ publicKey: 'key-arnold', identifier: 'ashuchat@gmail.com', email: 'ashuchat@gmail.com' }]);
  assert.equal(knownSigners(wallet)[0].name, 'ashuchat');
  rememberSigner(wallet, 'Arnold Shuchat', 'ashuchat@gmail.com');
  assert.equal(rememberedName(wallet, 'ashuchat@gmail.com'), 'Arnold Shuchat');
  assert.equal(knownSigners(wallet)[0].name, 'Arnold Shuchat');
  assert.equal(matchSigner(wallet, 'Arnold Shuchat').email, 'ashuchat@gmail.com');
  // A later email-made name never overwrites it.
  rememberSigner(wallet, 'ashuchat', 'ashuchat@gmail.com');
  assert.equal(knownSigners(wallet)[0].name, 'Arnold Shuchat');
});

test('the same email with a new name corrects the person before they sign', () => {
  const doc = { creator: 'me', users: [{ name: 'ashuchat', email: 'ashuchat@gmail.com', signatures: [] }], actions: [] };
  const decision = resolveSigner(doc, 'ashuchat@gmail.com', 'Arnold Shuchat');
  assert.equal(decision.action, 'existing');
  assert.equal(decision.conflict, true);
  assert.equal(adoptTypedName(doc, decision.index, 'Arnold Shuchat', 'me'), true);
  assert.equal(doc.users[0].name, 'Arnold Shuchat');
  // Never back to a name made from the email, and never after signing.
  assert.equal(adoptTypedName(doc, 0, 'ashuchat', 'me'), false);
  doc.users[0].signatures = [{ id: 1, signature: 'x' }];
  assert.equal(adoptTypedName(doc, 0, 'Someone Else', 'me'), false);
  assert.equal(doc.users[0].name, 'Arnold Shuchat');
});
