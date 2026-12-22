const { createHash } = require('crypto');
const { finalizeDocument, emailVerificationMessage } = require('../../../mods/saitosign/lib/auth');
const Workspace = require('../../../mods/saitosign/lib/ui/workspace');
const ShareFlow = require('../../../mods/saitosign/lib/ui/overlays/distribute');
const shareFlowSlide = require('../../../mods/saitosign/lib/ui/overlays/distribute.template');
const SaitoSign = require('../../../mods/saitosign/saitosign');

const ME = 'my-key';
const SERVER = 'server-key';

function app(keys = []) {
  return {
    crypto: {
      hash: (value) => createHash('sha256').update(String(value)).digest('hex'),
      signMessage: (message, key) => `sig:${key}:${message}`,
      verifyMessage: (message, signature, key) => signature === `sig:${key}:${message}`
    },
    options: { keys },
    keychain: { keys, returnKey: () => null },
    wallet: { publicKey: ME, getPrivateKey: async () => ME }
  };
}

async function sentDocument(cryptoApp) {
  const record = {
    document: {
      name: 'Agreement.pdf',
      pdf: [{ name: 'Agreement.pdf', pdf: Buffer.from('%PDF-1.4\n').toString('base64'), page_count: 1 }],
      page_count: 1
    },
    users: [
      { name: 'Arnold Shuchat', email: 'arnold@example.com', publickey: '', verifications: [], signatures: [] },
      { name: 'Hockeyrsvps', email: 'hockey@example.com', publickey: '', verifications: [], signatures: [] }
    ],
    actions: [0, 1].map((user) => ({ id: user + 1, type: 'signature', user, page: 1, x: 0.1, y: 0.1 + user * 0.2, width: 0.3, height: 0.08 })),
    creator: ME,
    metadata: { tier: 'free', tier_owner: '', verification: { email: true, phone: false, photo: false, passport: false, legal_review: false } }
  };
  expect(await finalizeDocument(cryptoApp, record, ME)).toBe(true);
  return record;
}

function workspaceFor(cryptoApp, document) {
  const workspace = new Workspace(cryptoApp, { document, share: { id: 'share' } });
  workspace.continueSigning = jest.fn();
  workspace.openIdentityVerification = jest.fn();
  workspace.publish = { whoOverlay: { show: jest.fn(), close: jest.fn() } };
  return workspace;
}

test('a sender whose email is already confirmed goes to their own signature', async () => {
  const cryptoApp = app();
  const record = await sentDocument(cryptoApp);
  const message = emailVerificationMessage('arnold@example.com', ME);
  record.users[0].publickey = ME;
  record.users[0].verifications = [{ method: 'email', publickey: SERVER, message, signature: `sig:${SERVER}:${message}`, returned: true }];
  const workspace = workspaceFor(cryptoApp, record);
  workspace.signAsSender(0);
  expect(workspace.continueSigning).toHaveBeenCalledWith(1);
  expect(workspace.openIdentityVerification).not.toHaveBeenCalled();
});

test('a sender not confirmed yet is asked to confirm their own email, not asked who they are', async () => {
  const cryptoApp = app();
  const workspace = workspaceFor(cryptoApp, await sentDocument(cryptoApp));
  workspace.signAsSender(0);
  expect(workspace.openIdentityVerification).toHaveBeenCalledWith(0);
  expect(workspace.publish.whoOverlay.show).not.toHaveBeenCalled();
});

async function afterSending(senderEmail) {
  const cryptoApp = app();
  const view = { senderEmail };
  const flow = {
    app: cryptoApp, mod: { document: await sentDocument(cryptoApp) },
    view: () => view, stopClock() {}, show() {}
  };
  await ShareFlow.prototype.finishInvite.call(flow, { success: true }, 'https://example.com/x');
  return { view, body: shareFlowSlide({ step: 'share-sent', shareView: view }).body };
}

test('after sending, "Sign it now" is tied to the sender when their email is known', async () => {
  const { view, body } = await afterSending('Arnold@example.com');
  expect(view.signNow).toBe('me');
  expect(body).toMatch(/data-signer-index="0">Sign it now/);
  expect(body).not.toMatch(/Hockeyrsvps/);
});

test('after sending, an unknown sender picks their name in one click', async () => {
  const { view, body } = await afterSending('');
  expect(view.signNow).toBe('maybe');
  expect(body).toMatch(/data-signer-index="0">Sign as Arnold Shuchat/);
  expect(body).toMatch(/data-signer-index="1">Sign as Hockeyrsvps/);
});

test('a new upload in a tab that already sent a document can be edited', () => {
  const mod = {
    app: app(), document: null, receivedBy: 'link', share: { id: 'old' }, shareGate: { id: 'old' },
    main: { showWorkspace() {} }
  };
  const next = { document: { pdf: [] }, users: [] };
  SaitoSign.prototype.useDocument.call(mod, next, { receivedBy: 'new' });
  expect([mod.receivedBy, mod.share, mod.shareGate]).toEqual(['', null, null]);
});
