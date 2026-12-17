import Crypto from '../../../lib/saito/crypto';
import { readdirSync } from 'fs';
import { dirname, join } from 'path';

// Jest 27 cannot load the generated ESM network shim. Keep the real WASM crypto.
const snippets = join(dirname(require.resolve('saito-wasm/pkg/node')), 'snippets');
const shim = readdirSync(snippets).find((name) => name.startsWith('saito-wasm-'));
jest.doMock(join(snippets, shim, 'js/msg_handler.js'), () => ({ MsgHandler: {} }));
const wasm = require('saito-wasm/pkg/node');

describe('app.crypto signature compatibility', () => {
  test('0.3.18 receives the original bytes for internal hashing', () => {
    const verifySignature = jest.fn(() => false);
    const api = new Crypto({ core: { crypto: { verifySignature } } });
    const bytes = Buffer.alloc(32, 7);

    expect(api.verifySignature(bytes, 'signature', 'public-key')).toBe(false);
    expect(verifySignature).toHaveBeenCalledTimes(1);
    expect(verifySignature).toHaveBeenCalledWith(bytes, 'signature', 'public-key');
  });

  test('0.3.19 receives a digest for arbitrary bytes', () => {
    const hash = jest.fn(() => '12'.repeat(32));
    const verifySignature = jest.fn(() => true);
    const api = new Crypto({ core: { crypto: { hash, signHash: jest.fn(), verifySignature } } });
    const bytes = Buffer.from('arbitrary payload');

    expect(api.verifySignature(bytes, 'signature', 'public-key')).toBe(true);
    expect(hash).toHaveBeenCalledWith(bytes);
    expect(verifySignature).toHaveBeenCalledWith(Buffer.from('12'.repeat(32), 'hex'), 'signature', 'public-key');
  });

  test('app.crypto.verifyMessage preserves UTF-8 message hashing behavior', () => {
    const hash = jest.fn(() => '34'.repeat(32));
    const verifySignature = jest.fn(() => true);
    const api = new Crypto({ core: { crypto: { hash, signHash: jest.fn(), verifySignature } } });
    const message = 'Saito signature ✓';

    expect(api.verifyMessage(message, 'signature', 'public-key')).toBe(true);
    expect(hash).toHaveBeenCalledWith(Buffer.from(message, 'utf-8'));
    expect(verifySignature).toHaveBeenCalledWith(Buffer.from('34'.repeat(32), 'hex'), 'signature', 'public-key');
  });

  test('installed WASM verifies an Arcade invite only for the signed timestamp and player', () => {
    const crypto = {
      hash: wasm.hash,
      signBuffer: wasm.sign_buffer,
      signHash: wasm.sign_hash,
      verifySignature: wasm.verify_signature
    };
    const api = new Crypto({ core: { crypto } });
    const key = '07'.repeat(32);
    const player = wasm.generate_public_key(key);
    const other = wasm.generate_public_key('08'.repeat(32));
    const message = 'invite_game_1797462943122';
    const signature = api.signMessage(message, key);

    expect(api.verifyMessage(message, signature, player)).toBe(true);
    expect(api.verifyMessage('invite_game_1797462943123', signature, player)).toBe(false);
    expect(api.verifyMessage(message, signature, other)).toBe(false);
  });
});
