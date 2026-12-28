const test = require('node:test');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Each native wallet needs its own process. Pass the actual Chat relay payload
// between them, without connecting either wallet to a peer.
async function wallet() {
  process.env.TS_NODE_PROJECT = 'config/build/tsconfig.json';
  require('ts-node/register/transpile-only');
  const { createRuntime } = require('../../../apps/runner/lib/runtime');
  const { DaemonPolicy } = require('../../../apps/runner/lib/daemon/daemon-policy');
  const config = { peer: 'wss://localhost/wsopen', game: 'Conquest', dataDir: process.argv[2],
    daemon: { mode: 'ask', games: ['Conquest'], consentTimeoutMs: 60000 } };
  const runtime = await createRuntime(config, { offline: true, monitor: true, send() {} });
  const { app, chat, arcade } = runtime;
  const policy = new DaemonPolicy(runtime, config);
  const invite = 'invite_game_' + Date.now();
  const signature = app.crypto.signMessage(invite, await app.wallet.getPrivateKey());
  assert.ok(app.crypto.verifyMessage(invite, signature, chat.publicKey));
  assert.equal(app.crypto.verifyMessage(invite + 'changed', signature, chat.publicKey), false);
  app.connection.once('relay-send-message', relay => process.send(relay));
  process.send(chat.publicKey);
  process.on('message', async ({ host, relay }) => {
    if (host) {
      const now = Date.now();
      const msg = { module: 'Arcade', request: 'open', game: 'Conquest', players: [host],
        players_needed: 2, timestamp: now - 5000 };
      arcade.invites.demo = { status: 'open', tx: { signature: 'demo', from: [{ publicKey: host }],
        returnMessage: () => msg } };
      await policy.tick(now - 5000);
      await policy.tick(now);
      return;
    }
    await chat.handlePeerTransaction(app, { returnMessage: () => relay });
    const message = chat.messages.at(-1);
    assert.ok(message, 'relay must contain a readable, signed DM');
    if (message.automated) {
      assert.match(message.text, /Should I take your Conquest invite/);
      await chat.send(message.sender, 'direct', '<p>yes</p>', { automated: false });
    } else {
      const selected = await policy.tick();
      process.send({ selected });
    }
  });
}

if (process.send && process.argv[2]) {
  wallet().catch(error => { console.error(error); process.exit(1); });
} else {
  test('a host can read an EM1 consent DM and approve through Chat relay', { timeout: 60000 }, async t => {
    function player() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'runner-consent-'));
      const child = fork(__filename, [dir], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      t.after(async () => {
        if (child.exitCode === null && child.signalCode === null) {
          const exit = once(child, 'exit');
          child.kill();
          await exit;
        }
        fs.rmSync(dir, { recursive: true, force: true });
      });
      return child;
    }
    const bot = player(), host = player();
    const [[botKey], [hostKey]] = await Promise.all([once(bot, 'message'), once(host, 'message')]);
    bot.send({ host: hostKey });
    const [question] = await once(bot, 'message');
    assert.equal(question.request, 'chat relay');
    assert.ok(question.recipient.includes(hostKey));
    const wire = JSON.parse(Buffer.from(question.data.buffer, 'base64').toString());
    assert.match(wire, /^EM1:[A-Za-z0-9+/]+=*$/);
    host.send({ relay: question });
    const [reply] = await once(host, 'message');
    assert.ok(reply.recipient.includes(botKey));
    bot.send({ relay: reply });
    const [{ selected }] = await once(bot, 'message');
    assert.equal(selected.id, 'demo');
  });
}
