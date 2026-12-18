// QA C1 regression: the verify-email reply must not contain the emailed code.
test('C1: the server reply to "verify email" never contains the emailed code', async () => {
  const SaitoSign = require('../../../mods/saitosign/saitosign');
  const sent = [];
  const fake = {
    app: {
      BROWSER: 0,
      modules: {
        returnModule: () => ({ services: [{}], sendMail: async (mail) => { sent.push(mail); } })
      },
      crypto: { signMessage: (message, key) => `sig:${key}:${message}` },
      wallet: { getPrivateKey: async () => 'server-key', getPublicKey: async () => 'server' }
    },
    publicKey: 'server',
    dev: false
  };
  const reply = await SaitoSign.prototype.receiveVerifyEmail.call(fake, { email: 'bob@example.com', publickey: 'bob-key' });
  expect(reply.success).toBe(true);
  expect(reply.signature).toBeUndefined();
  expect(reply.message).toBeUndefined();
  expect(JSON.stringify(reply)).not.toContain('sig:');
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain('sig:server-key:');
});

// QA: opening a SaitoSign link while an older SaitoSign tab is open should
// hand over quietly, not show Saito's "wallet connected in another tab" prompt.
describe('SaitoSign tab hand-off', () => {
  const SaitoSign = require('../../../mods/saitosign/saitosign');
  let listeners;
  let saved;

  beforeEach(() => {
    listeners = [];
    saved = { window: global.window, localStorage: global.localStorage };
    global.localStorage = {};
    global.window = {
      location: { href: 'https://staging.saito.io/saitosign?share=a&token=b', pathname: '/saitosign' },
      addEventListener: (type, fn) => { if (type === 'storage') listeners.push(fn); }
    };
  });

  afterEach(() => {
    global.window = saved.window;
    global.localStorage = saved.localStorage;
  });

  test('a SaitoSign tab takes over without prompting', () => {
    const posted = [];
    const original = jest.fn();
    const browser = { checkForMultipleWindows: original, channel: { postMessage: (m) => posted.push(m) } };
    SaitoSign.prototype.skipWalletTabPrompt.call({}, { browser });
    browser.checkForMultipleWindows();
    expect(original).not.toHaveBeenCalled();
    listeners.forEach((fn) => fn({ key: 'page_available' }));
    expect(browser.multiple_windows_active).toBe(0);
    expect(posted).toEqual([{ msg: 'new_tab', location: global.window.location.href }]);
  });

  test('other Saito apps keep the normal one-tab check', () => {
    global.window.location = { href: 'https://staging.saito.io/redsquare', pathname: '/redsquare' };
    const original = jest.fn();
    const browser = { checkForMultipleWindows: original, channel: { postMessage: jest.fn() } };
    SaitoSign.prototype.skipWalletTabPrompt.call({}, { browser });
    browser.checkForMultipleWindows();
    expect(original).toHaveBeenCalled();
  });

  test('an older SaitoSign tab shows its own message instead of the generic page', () => {
    const generic = jest.fn();
    const channel = { onmessage: generic };
    const mod = { retireSession: jest.fn() };
    SaitoSign.prototype.takeOverFromOtherTabs.call(mod, { browser: { channel } });
    channel.onmessage({ data: { msg: 'new_tab' } });
    expect(mod.retireSession).toHaveBeenCalledWith('tab');
    expect(generic).not.toHaveBeenCalled();
  });
});
