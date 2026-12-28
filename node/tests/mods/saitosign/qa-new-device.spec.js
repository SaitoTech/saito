const mockSendShare = jest.fn();
jest.mock('../../../mods/saitosign/lib/share-client', () => ({
  ...jest.requireActual('../../../mods/saitosign/lib/share-client'),
  sendShare: (...args) => mockSendShare(...args)
}));
const { emailVerificationMessage } = require('../../../mods/saitosign/lib/auth');
const { rememberEmailProof } = require('../../../mods/saitosign/lib/verification-records');
const Workspace = require('../../../mods/saitosign/lib/ui/workspace');
const SaitoSign = require('../../../mods/saitosign/saitosign');

const DEVICE = 'this-device';

function app() {
  return {
    crypto: {
      hash: (value) => String(value),
      signMessage: (message, key) => `sig:${key}:${message}`,
      verifyMessage: (message, signature, key) => signature === `sig:${key}:${message}`
    },
    options: {},
    keychain: { keys: [], returnKey: () => null, addKey() {} },
    storage: { saveOptions() {} },
    wallet: { publicKey: DEVICE }
  };
}

const proofFor = (email, key) => {
  const message = emailVerificationMessage(email, key);
  return { method: 'email', publickey: 'server', message, signature: `sig:server:${message}` };
};

function opened(cryptoApp, users = {}) {
  const document = {
    document: { name: 'a.pdf', pdf: [{ name: 'a.pdf', pdf: 'JVBERg==', page_count: 1 }], page_count: 1 },
    finalized: true, creator: 'sender',
    metadata: { tier: 'free', verification: { email: true } },
    users: [
      { name: 'Ada', email: 'ada@example.com', publickey: '', verifications: [], signatures: [], ...users[0] },
      { name: 'Bea', email: 'bea@example.com', publickey: '', verifications: [], signatures: [], ...users[1] }
    ],
    actions: [0, 1].map((user) => ({ id: user + 1, type: 'signature', user, page: 1, x: 0.1, y: 0.1, width: 0.3, height: 0.08 }))
  };
  const mod = Object.create(SaitoSign.prototype);
  Object.assign(mod, {
    app: cryptoApp, document, receivedBy: 'link', share: { id: 'doc', token: 't' }, invitationSecret: 'secret',
    persistDraft: jest.fn(async () => true), refreshWorkspace() {}, clearInvitationLocation() {}
  });
  const workspace = new Workspace(cryptoApp, mod);
  workspace.offerWalletRestart = jest.fn();
  workspace.openIdentityVerification = jest.fn();
  mod.main = { workspace };
  return { mod, workspace };
}

beforeEach(() => mockSendShare.mockResolvedValue({ success: true, email: 'bea@example.com', signer_index: 1 }));

test('a new device must confirm by code, and the page already names the invited person', async () => {
  const { mod, workspace } = opened(app());
  await mod.redeemInvitation();
  expect(mod.document.users[1].verifications).toEqual([]);
  const view = workspace.view();
  expect([view.awaiting_identity, view.invitee_name]).toEqual([true, 'Bea']);
  workspace.requestIdentityVerification();
  expect(workspace.openIdentityVerification).toHaveBeenCalledWith(1);
});

test('no code on a device where this email was confirmed in the last 30 days', async () => {
  const cryptoApp = app();
  rememberEmailProof(cryptoApp, proofFor('bea@example.com', DEVICE));
  const { mod, workspace } = opened(cryptoApp);
  await mod.redeemInvitation();
  expect(mod.document.users[1].publickey).toBe(DEVICE);
  expect(workspace.view().awaiting_identity).toBe(false);
});

test('one signer confirmed on this device does not let them sign as another invited person', async () => {
  const cryptoApp = app();
  rememberEmailProof(cryptoApp, proofFor('ada@example.com', DEVICE));
  const { mod, workspace } = opened(cryptoApp, { 0: { publickey: DEVICE, verifications: [proofFor('ada@example.com', DEVICE)] } });
  await mod.redeemInvitation();
  const view = workspace.view();
  expect([view.awaiting_identity, view.invitee_name]).toEqual([true, 'Bea']);
});

test('moving to another device asks first, then needs a code', async () => {
  const { mod, workspace } = opened(app(), { 1: { publickey: 'old-phone', verifications: [proofFor('bea@example.com', 'old-phone')] } });
  await mod.redeemInvitation();
  expect(workspace.offerWalletRestart).toHaveBeenCalledWith({ name: 'Bea', email: 'bea@example.com', signed: false });
  expect(mod.document.users[1].publickey).toBe('old-phone');
  await mod.acceptWalletRestart();
  expect(mod.share.restartSigner).toBe(true);
  expect(mod.document.users[1].verifications).toEqual([]);
  expect(workspace.openIdentityVerification).toHaveBeenCalledWith(1);
});

test('a finished document does not offer to move the signer', async () => {
  const { mod, workspace } = opened(app(), { 1: { publickey: 'old-phone' } });
  mod.document.serverFinalization = { version: 1 };
  await mod.redeemInvitation();
  expect(workspace.offerWalletRestart).not.toHaveBeenCalled();
});
