const Modtools = require('../../../mods/modtools/modtools');

function tools({ browser, mode, key, whitelisted = [] }) {
  const created = Object.create(Modtools.prototype);
  created.app = {
    BROWSER: browser ? 1 : 0,
    keychain: {
      returnKey: (publicKey, local) => {
        if (!local || publicKey !== 'MOD') {
          return null;
        }
        return key;
      },
      hasSharedSecret() {
        throw new Error('Friends must not use the encryption shared secret');
      }
    }
  };
  created.permissions = { mode };
  created.whitelisted_publickeys = whitelisted;
  created.blacklisted_publickeys = [];
  return created;
}

describe('modtools friends moderation', () => {
  test('browser friends mode allows an explicitly added contact', () => {
    const mod = tools({ browser: true, mode: 'friends', key: { added: true } });
    expect(mod.canPeerModerate('MOD')).toBe(1);
  });

  test('browser friends mode rejects a contact that was not added', () => {
    const mod = tools({ browser: true, mode: 'friends', key: { aes_secret: 'legacy' } });
    expect(mod.canPeerModerate('MOD')).toBe(0);
  });

  test('server friends mode stays on the whitelist path', () => {
    const mod = tools({ browser: false, mode: 'friends', key: { added: true } });
    expect(mod.canPeerModerate('MOD')).toBe(0);
    expect(mod.canPeerModerate('LISTED')).toBe(0);
  });

  test('a whitelisted moderator is allowed before the friends check', () => {
    const mod = tools({
      browser: false,
      mode: 'friends',
      key: null,
      whitelisted: ['LISTED']
    });
    expect(mod.canPeerModerate('LISTED')).toBe(1);
  });
});
