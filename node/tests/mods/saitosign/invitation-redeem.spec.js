const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('crypto');
const test = require('node:test');
const {
  assignRecipientSecrets,
  recipientForSecret,
  redeemEmail
} = require('../../../mods/saitosign/lib/share-server');
const { UNSIGNED_UPLOAD } = require('../../../mods/saitosign/lib/signature-merge');

function app() {
  return {
    crypto: {
      generateSecureRandomBytes(length = 32) {
        return randomBytes(length);
      },
      hash(value) {
        return createHash('sha256').update(String(value)).digest('hex');
      },
      signMessage(message, privateKey) {
        return `sig:${privateKey}:${message}`;
      },
      verifyMessage(message, signature, publicKey) {
        return signature === `sig:${publicKey}:${message}`;
      },
      verifySignature(buffer, signature, publicKey) {
        return signature === `tx:${publicKey}:${Buffer.from(buffer).toString('hex')}`;
      }
    },
    wallet: {
      getPrivateKey: async () => 'server-key',
      getPublicKey: async () => 'server-key'
    }
  };
}

function txFor(key) {
  const hash = new Uint8Array([4, 5, 6]);
  return {
    signature: `tx:${key}:${Buffer.from(hash).toString('hex')}`,
    from: [{ publicKey: key }],
    generateHashForSignature() {},
    getHashForSignature() {
      return hash;
    }
  };
}

function shareMod(recipients, options = {}) {
  return {
    app: app(),
    publicKey: 'server-key',
    database: {
      async readShare() {
        return {
          document_id: 'doc-1',
          token: 'share-token',
          recipients
        };
      },
      async getDocument() {
        if (options.expired) {
          return { expired: true };
        }
        return { expired: false };
      }
    }
  };
}

test('two recipients receive different secrets for the same document', () => {
  const saito = app();
  const recipients = assignRecipientSecrets(saito, [
    { email: 'ada@example.com', signerIndex: 0 },
    { email: 'bea@example.com', signerIndex: 1 }
  ]);
  assert.match(recipients[0].verify_secret, /^[0-9a-f]{64}$/);
  assert.match(recipients[1].verify_secret, /^[0-9a-f]{64}$/);
  assert.notEqual(recipients[0].verify_secret, recipients[1].verify_secret);
  assert.equal(recipientForSecret(saito, recipients, recipients[0].verify_secret).email, 'ada@example.com');
  assert.equal(recipientForSecret(saito, recipients, recipients[1].verify_secret).email, 'bea@example.com');
  assert.equal(recipientForSecret(saito, recipients, 'someone-elses-secret'), null);
  assert.equal(recipientForSecret(saito, [{ email: 'ada@example.com', signerIndex: 0 }], 'legacy-link'), null);
  const again = assignRecipientSecrets(saito, recipients);
  assert.equal(again[0].verify_secret, recipients[0].verify_secret);
  assert.equal(again[1].verify_secret, recipients[1].verify_secret);
});

test('the invitation link says who was invited but never confirms the email', async () => {
  const recipients = assignRecipientSecrets(app(), [
    { email: 'ada@example.com', signerIndex: 0 },
    { email: 'bea@example.com', signerIndex: 1 }
  ]);
  const result = await redeemEmail(shareMod(recipients), {
    document_id: 'doc-1',
    token: 'share-token',
    verify_secret: recipients[0].verify_secret,
    email: 'bea@example.com',
    publickey: 'attacker-key'
  }, txFor('forwarded-to-someone-else'));
  // No signature from the server: whoever holds the link still needs the code
  // that goes to Ada's email.
  assert.deepEqual(result, { success: true, email: 'ada@example.com', signer_index: 0 });
});

test('a secret from another document, an expired share, and an unsigned request do not redeem', async () => {
  const recipients = assignRecipientSecrets(app(), [{ email: 'ada@example.com', signerIndex: 0 }]);
  const other = assignRecipientSecrets(app(), [{ email: 'ada@example.com', signerIndex: 0 }]);
  const mod = shareMod(recipients);
  const wrongSecret = await redeemEmail(mod, {
    document_id: 'doc-1',
    token: 'share-token',
    verify_secret: other[0].verify_secret
  }, txFor('ada-key'));
  assert.equal(wrongSecret.success, false);

  const wrongToken = await redeemEmail(mod, {
    document_id: 'doc-1',
    token: 'other-token',
    verify_secret: recipients[0].verify_secret
  }, txFor('ada-key'));
  assert.equal(wrongToken.success, false);

  const expired = await redeemEmail(shareMod(recipients, { expired: true }), {
    document_id: 'doc-1',
    token: 'share-token',
    verify_secret: recipients[0].verify_secret
  }, txFor('ada-key'));
  assert.equal(expired.success, false);
  assert.match(expired.error, /expired/);

  const unsigned = await redeemEmail(mod, {
    document_id: 'doc-1',
    token: 'share-token',
    verify_secret: recipients[0].verify_secret
  }, { signature: '', from: [{ publicKey: 'ada-key' }] });
  assert.equal(unsigned.success, false);
  assert.equal(unsigned.error, UNSIGNED_UPLOAD);
});
