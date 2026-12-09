const Dialer = require('../../../mods/videocall/lib/ui/dialer');

function dialer(privacy, key) {
  const created = Object.create(Dialer.prototype);
  created.app = {
    options: { stun: { settings: { privacy } } },
    keychain: {
      returnKey: (publicKey, local) => {
        if (!local || publicKey !== 'SENDER') {
          return null;
        }
        return key;
      },
      hasPublicKey: (publicKey) => publicKey === 'SENDER' && !!key,
      hasSharedSecret() {
        throw new Error('Friends must not use the encryption shared secret');
      }
    },
    connection: { emit() {} }
  };
  created.mod = {};
  created.rendered = false;
  created.render = () => {
    created.rendered = true;
  };
  return created;
}

function request() {
  return {
    from: [{ publicKey: 'SENDER' }],
    returnMessage() {
      return { request: 'stun-connection-request', data: { room: 'call-1' } };
    }
  };
}

describe('videocall friends privacy', () => {
  test('dh accepts an explicitly added contact', () => {
    const screen = dialer('dh', { added: true });
    screen.receiveStunCallMessageFromPeers(request());
    expect(screen.rendered).toBe(true);
    expect(screen.mod.room_obj).toEqual({ room: 'call-1' });
  });

  test('dh rejects a discovered contact that was not added', () => {
    const screen = dialer('dh', { added: false, aes_secret: 'legacy' });
    screen.receiveStunCallMessageFromPeers(request());
    expect(screen.rendered).toBe(false);
    expect(screen.mod.room_obj).toBeUndefined();
  });

  test('key mode still accepts any keychain contact', () => {
    const screen = dialer('key', { added: false });
    screen.receiveStunCallMessageFromPeers(request());
    expect(screen.rendered).toBe(true);
  });

  test('all mode does not require a keychain record', () => {
    const screen = dialer('all', null);
    screen.receiveStunCallMessageFromPeers(request());
    expect(screen.rendered).toBe(true);
  });
});
