// QA C1 regression: the verify-email reply must not contain the emailed code.
test('C1: the server reply to "verify email" never contains the emailed code', async () => {
  const SaitoSign = require('../../../mods/saitosign/saitosign');
  const sent = [];
  const fake = {
    app: {
      BROWSER: 0,
      modules: {
        returnModule: () => ({ services: [{}], sendMail: async (mail) => { sent.push(mail); } })
      },
      crypto: { signMessage: (message, key) => `sig:${key}:${message}` },
      wallet: { getPrivateKey: async () => 'server-key', getPublicKey: async () => 'server' }
    },
    publicKey: 'server',
    dev: false
  };
  const reply = await SaitoSign.prototype.receiveVerifyEmail.call(fake, { email: 'bob@example.com', publickey: 'bob-key' });
  expect(reply.success).toBe(true);
  expect(reply.signature).toBeUndefined();
  expect(reply.message).toBeUndefined();
  expect(JSON.stringify(reply)).not.toContain('sig:');
  expect(sent).toHaveLength(1);
  expect(sent[0].text).toContain('sig:server-key:');
});
