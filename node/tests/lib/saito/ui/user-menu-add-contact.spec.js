const { JSDOM } = require('jsdom');
const UserMenu = require('../../../../lib/saito/ui/modals/user-menu/user-menu');

const ME = 'ME11111111111111111111111111111111111111111111';
const THEM = 'THEM1111111111111111111111111111111111111111';

function installDom() {
  const dom = new JSDOM('<!DOCTYPE html><body></body>');
  global.document = dom.window.document;
  global.window = dom.window;
  global.salert = () => {};
  global.siteMessage = () => {};
  return dom;
}

function appFor(publicKey) {
  const events = [];
  const keys = [];
  return {
    events,
    keys,
    crypto: {
      isPublicKey: (key) => typeof key === 'string' && key.length > 10
    },
    wallet: {
      getPublicKey: async () => ME
    },
    keychain: {
      addKey: (address, data) => keys.push({ address, data }),
      returnIdenticon: () => 'data:image/gif;base64,xx',
      returnIdentifierByPublicKey: (key) => key,
      hasSharedSecret: () => {
        throw new Error('Add Contact must not consult the encryption exchange');
      },
      addWatchedPublicKey: () => {
        throw new Error('Add Contact must not watch the key');
      }
    },
    modules: {
      mods: [],
      returnModule: (name) => {
        if (name === 'Encrypt') {
          throw new Error('Add Contact must not load Encrypt');
        }
        return null;
      }
    },
    connection: {
      emit: (name, data) => events.push({ name, data })
    },
    browser: {
      addElementToDom: (html) => {
        document.body.insertAdjacentHTML('beforeend', html);
      }
    },
    menuPublicKey: publicKey
  };
}

describe('user menu add contact', () => {
  beforeEach(() => {
    installDom();
  });

  test('registers the identity key and opens a chat', () => {
    const app = appFor(THEM);
    UserMenu.addContact(app, THEM);

    expect(app.keys).toEqual([{ address: THEM, data: { added: true } }]);
    expect(app.events).toEqual([{ name: 'open-chat-with', data: { key: THEM } }]);
  });

  test('rejects an invalid public key without writing the keychain', () => {
    const app = appFor('nope');
    UserMenu.addContact(app, 'nope');

    expect(app.keys).toEqual([]);
    expect(app.events).toEqual([]);
  });

  test('shows Add Contact for another user without the Encrypt module', async () => {
    const app = appFor(THEM);
    const menu = new UserMenu(app, THEM);
    await menu.render();

    const labels = [...document.querySelectorAll('.saito-modal-menu-option-label')].map(
      (el) => el.textContent
    );
    expect(labels).toContain('Add Contact');

    const row = [...document.querySelectorAll('.saito-modal-menu-option')].find((el) =>
      el.textContent.includes('Add Contact')
    );
    row.click();

    expect(app.keys).toEqual([{ address: THEM, data: { added: true } }]);
    expect(app.events.map((event) => event.name)).toEqual(['open-chat-with']);
    expect(JSON.stringify(app.events)).not.toMatch(/encrypt-|saito-whitelist|aes_/);
  });

  test('does not offer Add Contact on your own key', async () => {
    const app = appFor(ME);
    const menu = new UserMenu(app, ME);
    await menu.render();

    const labels = [...document.querySelectorAll('.saito-modal-menu-option-label')].map(
      (el) => el.textContent
    );
    expect(labels).not.toContain('Add Contact');
  });

  test('keeps Delete Contact when the menu is opened to remove a contact', async () => {
    const app = appFor(THEM);
    const menu = new UserMenu(app, THEM, { contactAction: 'delete' });
    await menu.render();

    const labels = [...document.querySelectorAll('.saito-modal-menu-option-label')].map(
      (el) => el.textContent
    );
    expect(labels).toContain('Delete Contact');
    expect(labels).not.toContain('Add Contact');
  });
});
