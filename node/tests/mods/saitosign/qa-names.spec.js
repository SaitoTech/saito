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

test('"Add a person" on a box renames an email already on the document', () => {
  global.siteMessage = () => {};
  // Shared Saito code (overlay, transaction) is not under test and is partly
  // TypeScript, so it is stubbed while the workspace loads.
  const Module = require('node:module');
  const load = Module._load;
  Module._load = function (request, ...rest) {
    return /lib\/saito\//.test(request) ? class {} : load.call(this, request, ...rest);
  };
  let Workspace;
  try {
    Workspace = require('../../../mods/saitosign/lib/ui/workspace');
  } finally {
    Module._load = load;
  }
  const make = () => {
    const doc = { creator: 'me', creatorProof: { signature: 'proof' }, users: [{ name: 'ashuchat', email: 'ashuchat@gmail.com', signatures: [] }], actions: [] };
    const wallet = app([{ publicKey: 'me', identifier: 'ashuchat@gmail.com', email: 'ashuchat@gmail.com' }]);
    wallet.wallet = { publicKey: 'me' };
    const workspace = Object.create(Workspace.prototype);
    Object.assign(workspace, { app: wallet, mod: { document: doc }, overlay: { close() {} } });
    return { doc, wallet, workspace };
  };
  const values = {
    '[data-field-signer]': { value: 'new' },
    '[data-field-type]': { value: 'signature' },
    '[data-signer-name]': { value: 'Arnold Shuchat' },
    '[data-signer-email]': { value: 'ashuchat@gmail.com' }
  };
  const form = () => ({ querySelector: (key) => (values[key] ? { ...values[key] } : null) });

  const armed = make();
  assert.equal(armed.workspace.armPlacement(form()), true);
  assert.equal(armed.doc.users[0].name, 'Arnold Shuchat');
  assert.equal(rememberedName(armed.wallet, 'ashuchat@gmail.com'), 'Arnold Shuchat');

  const saved = make();
  saved.workspace.draft = { page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0.05 };
  global.document = { querySelector: () => null };
  assert.notEqual(saved.workspace.saveField(form()), false);
  assert.equal(saved.doc.users.length, 1);
  assert.equal(saved.doc.users[0].name, 'Arnold Shuchat');
  delete global.document;
});
