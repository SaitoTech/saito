const ModTemplate = require('../../../lib/templates/modtemplate');
const Chat = require('../../../mods/chat/chat');
const Transaction = require('../../../lib/saito/transaction').default;
const AUTO_MARKER = '<!--saito-runner-auto-->';
const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const secp256k1 = require('secp256k1');

// A Chat client in a native SPV process. Reuse Chat's groups and transport
// without initializing the browser UI or advertising a chat server.
class RunnerChat extends ModTemplate {
  constructor(app) {
    super(app);
    this.name = 'Chat';
    this.groups = [];
    this.communityGroupName = 'Saito Community Chat';
    this.communityGroup = null;
    this.messages = [];
    this.seen = new Set();
    this.history = [];
  }

  async onPeerServiceUp(app, peer, service) {
    if (service.service !== 'chat') return;
    this.peer = peer.publicKey;
    this.communityGroup = this.returnOrCreateChatGroupFromMembers([this.peer], this.communityGroupName);
    this.communityGroup.members = [this.peer];
    this.refreshHistory();
  }

  refreshHistory() {
    if (!this.peer) return;
    this.app.network.sendRequestAsTransaction('chat history', {
      request: 'chat history', group_id: this.communityGroup.id, timestamp: 0
    }, rows => {
      if (Array.isArray(rows)) this.history = rows.slice(-1000).filter(r =>
        Array.isArray(r.from) && Number.isFinite(r.timestamp));
      // History rows are server summaries, not signed transactions. They can
      // establish presence in Community Chat, never permission to join a game.
    }, this.peer);
  }

  async handlePeerTransaction(app, tx) {
    if (tx?.returnMessage().request === 'chat relay') {
      await this.receive(new Transaction(undefined, tx.returnMessage().data));
    } else if (tx) await this.receive(tx);
    return 0;
  }

  async onConfirmation(blk, tx, conf) {
    if (Number(conf) === 0) await this.receive(tx);
  }

  // This branch predates the EM1 keychain. Use the same
  // wallet-derived secret and wire format as current Chat until we upgrade.
  async directKey(peer) {
    const privateKey = await this.app.wallet.getPrivateKey();
    return Buffer.from(this.app.crypto.generateSharedSecret(privateKey, peer), 'hex');
  }

  async signDirectMessage(tx, recipient) {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await this.directKey(recipient), nonce);
    const ciphertext = cipher.update(JSON.stringify(tx.msg), 'utf8');
    const payload = Buffer.concat([nonce, ciphertext, cipher.final(), cipher.getAuthTag()]);
    tx.msg = 'EM1:' + payload.toString('base64');
    await tx.sign();
    return tx;
  }

  async readMessage(tx, sender) {
    const msg = tx.returnMessage();
    if (typeof msg !== 'string' || !msg.startsWith('EM1:')) {
      await tx.decryptMessage(this.app);
      return tx.returnMessage();
    }
    if (!tx.isTo(this.publicKey)) return null;
    const payload = Buffer.from(msg.slice(4), 'base64');
    if (payload.length < 12 + 16) return null;
    const decipher = createDecipheriv('aes-256-gcm', await this.directKey(sender), payload.subarray(0, 12));
    decipher.setAuthTag(payload.subarray(-16));
    const plaintext = Buffer.concat([decipher.update(payload.subarray(12, -16)), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
  }

  async receive(tx) {
    try {
      const sender = tx.from[0]?.publicKey;
      if (!sender || sender === this.publicKey || this.seen.has(tx.signature)) return;
      tx.generateHashForSignature();
      if (!secp256k1.verify(Buffer.from(tx.getHashForSignature()), Buffer.from(tx.signature, 'hex'),
        Buffer.from(this.app.crypto.fromBase58(sender), 'hex'))) return;
      // Read signed bytes, not an unsigned JSON object's cached msg/dmsg fields.
      tx.msg = {}; tx.dmsg = ''; tx.unpackData();
      const m = await this.readMessage(tx, sender);
      if (m?.module !== 'Chat' || m.request !== 'chat message' || typeof m.message !== 'string') return;
      const community = m.group_id === this.communityGroup?.id;
      const direct = tx.isTo(this.publicKey) && m.group_id === this.createGroupIdFromMembers([sender, this.publicKey]);
      if (!community && !direct) return;
      this.seen.add(tx.signature);
      if (this.seen.size > 2000) this.seen.delete(this.seen.values().next().value);
      this.messages.push({ sender, channel: community ? 'community' : 'direct',
        automated: m.message.startsWith(AUTO_MARKER),
        text: m.message.startsWith(AUTO_MARKER) ? m.message.slice(AUTO_MARKER.length) : m.message, timestamp: tx.timestamp, receivedAt: Date.now(), signature: tx.signature });
      if (this.messages.length > 1000) this.messages.shift();
    } catch (_) { /* Malformed or undecryptable remote messages are not consent. */ }
  }

  presentSince(host, timestamp) {
    return this.history.some(r => r.from.includes(host) && r.timestamp >= timestamp) ||
      this.messages.some(m => m.channel === 'community' && m.sender === host && m.timestamp >= timestamp);
  }

  async send(host, channel, text, { automated = true } = {}) {
    const group = channel === 'community' ? this.communityGroup :
      this.returnOrCreateChatGroupFromMembers([this.publicKey, host]);
    if (!group) return false;
    const tx = await this.createChatTransaction(group.id, (automated ? AUTO_MARKER : '') + text, channel === 'community' ? [host] : []);
    if (!tx) throw Error('Chat could not create message');
    return true;
  }
}

for (const method of ['createGroupIdFromMembers', 'returnOrCreateChatGroupFromMembers',
  'returnGroup', 'returnMembers', 'createChatTransaction']) {
  RunnerChat.prototype[method] = Chat.prototype[method];
}
module.exports = RunnerChat;
