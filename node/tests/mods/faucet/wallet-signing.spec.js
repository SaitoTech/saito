jest.mock('../../../lib/saito/transaction', () => ({
  default: class Transaction {
    constructor() {
      this.to = [];
    }
    addFromSlip() {}
    addToSlip(slip) { this.to.push(slip); }
    packData() {}
    generateHashForSignature() {}
    getHashForSignature() { return Buffer.alloc(32, 6); }
  }
}));
jest.mock('../../../lib/saito/slip', () => ({ default: class Slip {} }));

const FaucetWallet = require('../../../mods/faucet/lib/wallet');

describe('Faucet raw-digest signing', () => {
  test('signs the exact transaction digest through core crypto', () => {
    const privateKey = '01'.repeat(32);
    const publicKey = 'faucet-public-key';
    let signedDigest;
    const app = {
      BROWSER: false,
      options: { faucet: { privatekey: privateKey, publickey: publicKey } },
      wallet: { default_fee: 1n },
      core: {
        crypto: {
          signHash(digest, key) {
            signedDigest = Buffer.from(digest);
            expect(key).toBe(privateKey);
            return 'ab'.repeat(64);
          }
        }
      }
    };
    const wallet = new FaucetWallet(app, { amount: 10n });
    wallet.publickey = publicKey;

    const tx = wallet.createTransaction([
      { publicKey, amount: 20n, blockId: 1n, txOrdinal: 0n, index: 0, type: 0 }
    ]);

    expect(tx).toBeTruthy();
    expect(signedDigest).toHaveLength(32);
    expect(signedDigest).toEqual(Buffer.from(tx.getHashForSignature()));
    expect(tx.signature).toBe('ab'.repeat(64));
  });
});
