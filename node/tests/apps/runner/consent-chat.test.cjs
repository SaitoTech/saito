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
  const Transaction = require('../../../lib/saito/transaction').default;
  const runtime = await createRuntime(config, { offline: true, send() {} });
  const { app, chat, arcade } = runtime;
  const policy = new DaemonPolicy(runtime, config);
  process.send(chat.publicKey);
  process.on('message', async ({ open, invite, relay, join, accept }) => {
    if (open) {
      const tx = await arcade.createOpenTransaction({ ts: Date.now() - 5000,
        name: config.game, players_needed: 2, invitation_type: 'open',
        options: { turn_limit: 0, conquest_setup: 'quick' } });
      await runtime.receive(tx.toJson());
      return process.send(tx.toJson());
    }
    if (invite) {
      await runtime.receive(invite);
      app.connection.once('relay-send-message', question => process.send(question));
      const now = Date.now();
      await policy.tick(now - 5000);
      await policy.tick(now);
      return;
    }
    if (join) {
      app.connection.once('relay-send-message', response => process.send(response.data));
      await runtime.receive(join);
      return;
    }
    if (accept) {
      const tx = new Transaction(undefined, accept);
      const msg = tx.returnMessage();
      assert.equal(msg.request, 'accept');
      assert.equal(msg.players_sigs.length, 2);
      for (let i = 0; i < msg.players.length; i++) {
        const signed = 'invite_game_' + msg.timestamp;
        assert.ok(app.crypto.verifyMessage(signed, msg.players_sigs[i], msg.players[i]));
        assert.equal(app.crypto.verifyMessage(signed, msg.players_sigs[i], msg.players[1 - i]), false);
      }
      await runtime.receive(accept);
      const game = runtime.mod.game;
      return process.send({ id: game.id, players: game.players, initialized: game.players_set });
    }
    await chat.handlePeerTransaction(app, { returnMessage: () => relay });
    const message = chat.messages.at(-1);
    assert.ok(message, 'relay must contain a readable, signed DM');
    if (message.automated) {
      assert.match(message.text, /Should I take your Conquest invite/);
      app.connection.once('relay-send-message', reply => process.send(reply));
      await chat.send(message.sender, 'direct', '<p>yes</p>', { automated: false });
    } else {
      const selected = await policy.tick();
      const tx = await arcade.createJoinTransaction(arcade.returnGame(selected.id).tx);
      await runtime.receive(tx.toJson());
      process.send(tx.toJson());
    }
  });
}

if (process.send && process.argv[2]) {
  wallet().catch(error => { console.error(error); process.exit(1); });
} else {
  test('Conquest accepts both player signatures after encrypted Chat consent', { timeout: 60000 }, async t => {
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
    host.send({ open: true });
    const [invite] = await once(host, 'message');
    bot.send({ invite });
    const [question] = await once(bot, 'message');
    assert.equal(question.request, 'chat relay');
    assert.ok(question.recipient.includes(hostKey));
    const wire = JSON.parse(Buffer.from(question.data.buffer, 'base64').toString());
    assert.match(wire, /^EM1:[A-Za-z0-9+/]+=*$/);
    host.send({ relay: question });
    const [reply] = await once(host, 'message');
    assert.ok(reply.recipient.includes(botKey));
    bot.send({ relay: reply });
    const [join] = await once(bot, 'message');
    host.send({ join });
    const [accept] = await once(host, 'message');
    bot.send({ accept });
    const [game] = await once(bot, 'message');
    assert.equal(game.id, invite.signature);
    assert.equal(game.initialized, 1);
    assert.deepEqual(game.players.sort(), [botKey, hostKey].sort());
  });
}
