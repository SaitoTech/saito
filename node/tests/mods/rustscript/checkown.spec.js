const checkown = require('../../../mods/rustscript/lib/opcodes/checkown');

describe('RustScript CHECKOWN core crypto verification', () => {
  test('passes the precomputed transaction digest to the core verifier', () => {
    const hash = Buffer.alloc(32, 4);
    const verifySignature = jest.fn().mockReturnValue(true);
    const tx = {
      signature: 'ab'.repeat(64),
      from: [{ publicKey: 'public-key' }],
      generateHashForSignature: jest.fn(),
      getHashForSignature: () => hash
    };
    const context = {
      tx,
      app: { core: { crypto: { verifySignature } } }
    };

    expect(checkown.execute({ utxokey: 'utxo' }, context)).toBe(true);
    expect(verifySignature).toHaveBeenCalledWith(hash, tx.signature, 'public-key');
  });
});
