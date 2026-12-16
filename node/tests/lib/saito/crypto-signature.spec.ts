import Crypto from '../../../lib/saito/crypto';

describe('app.crypto signature compatibility', () => {
  test('app.crypto.verifySignature hashes arbitrary bytes before core verification', () => {
    const hash = jest.fn(() => '12'.repeat(32));
    const verifySignature = jest.fn(() => true);
    const api = new Crypto({ core: { crypto: { hash, verifySignature } } });
    const bytes = Buffer.from('arbitrary payload');

    expect(api.verifySignature(bytes, 'signature', 'public-key')).toBe(true);
    expect(hash).toHaveBeenCalledWith(bytes);
    expect(verifySignature).toHaveBeenCalledWith(Buffer.from('12'.repeat(32), 'hex'), 'signature', 'public-key');
  });

  test('app.crypto.verifyMessage preserves UTF-8 message hashing behavior', () => {
    const hash = jest.fn(() => '34'.repeat(32));
    const verifySignature = jest.fn(() => true);
    const api = new Crypto({ core: { crypto: { hash, verifySignature } } });
    const message = 'Saito signature ✓';

    expect(api.verifyMessage(message, 'signature', 'public-key')).toBe(true);
    expect(hash).toHaveBeenCalledWith(Buffer.from(message, 'utf-8'));
    expect(verifySignature).toHaveBeenCalledWith(Buffer.from('34'.repeat(32), 'hex'), 'signature', 'public-key');
  });
});
