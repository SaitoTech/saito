/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const RedSquareHeader = require('../../../mods/redsquare/lib/ui/redsquare-header');
const Manager = require('../../../mods/redsquare/lib/manager');

const OWN = 'a'.repeat(66);

function cryptoMod(ticker = 'SAITO') {
  return {
    ticker,
    balance: '12.50',
    categories: '',
    isActivated: () => true,
    returnAddress: () => 'wallet-address',
    returnDisplayBalance: () => '12.50',
    returnLogos: () => ({ img: '/saito/img/logo.svg', sub_logo: '' }),
    getAvailableBalance: async () => '12.50',
    getPendingBalance: async () => '12.50',
    startPolling: () => {}
  };
}

function insertHtml(html, parent) {
  const host = document.createElement('div');
  host.innerHTML = String(html).trim();
  const node = host.firstElementChild;
  if (node) {
    parent.appendChild(node);
  }
  return node;
}

function buildApp() {
  const preferred = cryptoMod();
  return {
    options: { wallet: {} },
    connection: { on() {}, emit() {} },
    keychain: {
      returnKey: () => ({ identifier: 'Ada' }),
      returnIdentifierByPublicKey: () => 'Ada',
      returnUsername: () => 'Ada',
      returnIdenticon: () => '/saito/img/dreamscape.png'
    },
    wallet: {
      getPublicKey: async () => OWN,
      returnInstalledCryptos: () => [preferred],
      returnPreferredCrypto: () => preferred,
      setPreferredCrypto: async () => {},
      updateNFTList: async () => {},
      extractNFTType: () => ''
    },
    modules: {
      uimods: [],
      respondTo: () => [],
      renderInto: async () => {},
      returnActiveModule: () => null
    },
    browser: {
      escapeHTML: (value) =>
        String(value)
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;'),
      logoSVG: () =>
        '<svg class="saito-header-logo" viewBox="0 0 381 134"><path class="cls-1" d="M0 0"></path></svg>',
      isMobileBrowser: () => false,
      generateQRCode() {},
      returnBalanceHTML: (balance) => `<span class="balance-amount-whole">${balance}</span>`,
      formatDecimals: (balance) => String(balance),
      addElementToDom: (html) => insertHtml(html, document.body),
      addElementToSelector() {},
      addNotificationToId() {},
      replaceElementBySelector() {}
    }
  };
}

describe('RedSquareHeader', () => {
  beforeAll(() => {
    global.sanitize = (value) => String(value ?? '');
  });

  test('RedSquare constructs RedSquareHeader in place of SaitoHeader', () => {
    const source = fs.readFileSync(
      path.join(__dirname, '../../../mods/redsquare/redsquare.js'),
      'utf8'
    );

    expect(source).toContain('new RedSquareHeader');
    expect(source).not.toContain('new SaitoHeader');
  });

  test('renders one three-cell header and keeps feed tabs in the center cell', async () => {
    const app = buildApp();
    const mod = {
      app,
      name: 'RedSquare',
      slug: 'redsquare',
      publicKey: OWN,
      returnSlug: () => 'redsquare',
      use_floating_plus: 0,
      profile: { avatar: '/saito/img/dreamscape.png', name: 'Ada' },
      tweets_timeline: []
    };
    const manager = new Manager(app, mod, '.manager');
    mod.manager = manager;

    document.body.innerHTML = '<div class="manager"><div class="body"></div></div>';

    const header = new RedSquareHeader(app, mod);
    await header.render();
    manager.ensureFeedChrome();
    manager.syncFeedChrome();

    const headers = document.querySelectorAll('#saito-header');
    expect(headers).toHaveLength(1);
    expect(headers[0].dataset.header).toBe('redsquare');
    expect(headers[0].classList.contains('redsquare')).toBe(true);
    expect(header).toBeInstanceOf(RedSquareHeader);

    const cells = headers[0].children;
    expect(cells[0].classList.contains('redsquare-header-leading')).toBe(true);
    expect(cells[1].classList.contains('redsquare-header-center')).toBe(true);
    expect(cells[2].classList.contains('redsquare-header-account')).toBe(true);
    expect(cells[0].querySelector('.saito-header-logo-wrapper')).not.toBeNull();
    expect(cells[2].querySelector('#saito-header-menu-toggle')).not.toBeNull();
    expect(cells[2].querySelector('#header-msg')).not.toBeNull();
    expect(cells[2].querySelector('.saito-header-hamburger-contents')).not.toBeNull();

    const nav = cells[1].querySelector(':scope > .feed-nav');
    expect(nav).not.toBeNull();
    expect(nav.querySelectorAll('[data-feed]').length).toBe(3);
    expect(document.querySelector('.manager > .feed-nav')).toBeNull();

    await header.render();
    manager.ensureFeedChrome();

    expect(document.querySelectorAll('#saito-header')).toHaveLength(1);
    expect(document.querySelectorAll('.feed-nav')).toHaveLength(1);
    expect(document.querySelector('#saito-header .redsquare-header-center > .feed-nav')).not.toBeNull();
  });

  test('hides the center tabs off the timeline without leaving a second row', async () => {
    const app = buildApp();
    const mod = {
      app,
      name: 'RedSquare',
      slug: 'redsquare',
      publicKey: OWN,
      returnSlug: () => 'redsquare',
      use_floating_plus: 0,
      profile: {},
      tweets_timeline: []
    };
    const manager = new Manager(app, mod, '.manager');
    mod.manager = manager;
    document.body.innerHTML = '<div class="manager"><div class="body"></div></div>';

    const header = new RedSquareHeader(app, mod);
    await header.render();
    manager.mode = 'thread';
    manager.syncFeedChrome();

    const nav = document.querySelector('#saito-header .feed-nav');
    expect(nav.hidden).toBe(true);
    expect(document.querySelector('.manager > .feed-nav')).toBeNull();
  });
});
