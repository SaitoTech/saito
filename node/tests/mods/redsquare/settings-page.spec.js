/**
 * @jest-environment jsdom
 */
const Manager = require('../../../mods/redsquare/lib/manager');
const Menu = require('../../../mods/redsquare/lib/menu');

function insert(html, parent) {
  const host = document.createElement('div');
  host.innerHTML = String(html).trim();
  const node = host.firstElementChild;
  if (node) {
    parent.appendChild(node);
  }
  return node;
}

function build() {
  const overlay = {
    opened: false,
    closed: false,
    container: '',
    open() {
      this.opened = true;
    },
    close() {
      this.closed = true;
    },
    renderInto(selector) {
      this.container = selector;
      const host = document.querySelector(selector);
      host.innerHTML = `
        <section class="settings">
          <h2 class="title">Settings</h2>
          <p class="description">Blacklist users to remove their tweets.</p>
          <button id="add-whitelist" type="button">Add to whitelist</button>
          <button id="whitelisted-accounts" type="button">Whitelisted accounts</button>
          <button id="blacklisted-accounts" type="button">Manage blocked accounts</button>
        </section>
      `;
      return true;
    }
  };

  const mod = {
    publicKey: 'a'.repeat(66),
    profile: {},
    peers: [],
    returnSlug: () => 'redsquare',
    returnTweetSignatureFromLocation: () => '',
    returnUserPublicKeyFromLocation: () => '',
    settings_overlay: overlay
  };

  const app = {
    browser: {
      replaceElementContentBySelector(html, selector) {
        const parent = document.querySelector(selector);
        if (parent) {
          parent.innerHTML = '';
          insert(html, parent);
        }
      },
      addElementToElement(html, parent) {
        insert(html, parent);
      }
    }
  };

  mod.app = app;
  const manager = new Manager(app, mod, '.manager');
  mod.manager = manager;

  document.body.innerHTML = `
    <div class="sidebar-left">
      <ul class="menu">
        <li class="item active" data-nav="home">Home</li>
        <li class="item" data-nav="notifications">Notifications</li>
        <li class="item" data-nav="settings">Settings</li>
      </ul>
    </div>
    <div class="manager">
      <div class="body">
        <div class="list" data-panel="timeline"></div>
        <div class="list" data-panel="thread" hidden></div>
        <div class="list" data-panel="notifications" hidden></div>
        <div class="list" data-panel="profile" hidden></div>
      </div>
    </div>
  `;

  const menu = new Menu(app, mod, '.sidebar-left');
  mod.main = {
    menu,
    showMobileView: () => false,
    showProfile() {}
  };

  return { manager, menu, overlay, mod };
}

describe('Settings in the central column', () => {
  beforeAll(() => {
    global.sanitize = (value) => String(value ?? '');
  });

  test('renders settings in the feed column and leaves the modal closed', () => {
    const { manager, overlay } = build();

    manager.renderSettings();

    const page = document.querySelector('.manager .settings-page');
    const timeline = document.querySelector('.list[data-panel="timeline"]');

    expect(manager.mode).toBe('settings');
    expect(overlay.opened).toBe(false);
    expect(overlay.closed).toBe(true);
    expect(overlay.container).toBe('.manager .settings-page');
    expect(page.hidden).toBe(false);
    expect(timeline.hidden).toBe(true);
    expect(page.querySelector('.title').textContent).toBe('Settings');
    expect(page.querySelector('#add-whitelist')).not.toBeNull();
    expect(page.querySelector('#whitelisted-accounts')).not.toBeNull();
    expect(page.querySelector('#blacklisted-accounts')).not.toBeNull();
    expect(document.querySelector('[data-nav="settings"]').classList.contains('active')).toBe(true);
    expect(document.querySelector('[data-nav="home"]').classList.contains('active')).toBe(false);
  });

  test('the settings menu item uses the page instead of the overlay', () => {
    const { menu, manager, overlay } = build();
    menu.attachEvents();

    document.querySelector('[data-nav="settings"]').click();

    expect(overlay.opened).toBe(false);
    expect(manager.mode).toBe('settings');
    expect(document.querySelector('.manager .settings')).not.toBeNull();
  });

  test('home restores the feed and hides settings', () => {
    const { manager } = build();

    manager.renderSettings();
    manager.timeline_rendered = true;
    manager.renderHome();

    expect(manager.mode).toBe('timeline');
    expect(document.querySelector('.settings-page').hidden).toBe(true);
    expect(document.querySelector('.list[data-panel="timeline"]').hidden).toBe(false);
    expect(document.querySelector('[data-nav="home"]').classList.contains('active')).toBe(true);
  });
});
