const FileShareBox = require('./ui/fileshare-box');

const FILE_REQUESTS = [
  'query file permission',
  'grant file permission',
  'deny file permission',
  'stop file transfer',
  'file unavailable',
  'restart file transfer'
];

// Same slice size the standalone module used. Base64 expands this on the data channel.
const CHUNK_SIZE = 64256;
const MAX_BYTES = 1024 * 1024 * 1024;
const MAX_PENDING_FROM_PEER = 5;

/**
 * Direct-message file transfer. Bytes still move as signed transactions on the
 * Stun data channel. Permission messages still move through Relay.
 */
class FileShare {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.chunkSize = CHUNK_SIZE;
    this.maxBytes = MAX_BYTES;
    this.outgoing = {};
    this.incoming = {};
    this.peerManager = null;
    this.navigationLocked = false;
    this.boundVisibility = this.visibilityChange.bind(this);

    if (app.BROWSER) {
      app.connection.on('stun-connection-connected', async (peerId) => {
        for (const fileId in this.outgoing) {
          const session = this.outgoing[fileId];
          if (session.recipient === peerId && session.sending && session.lastEvent) {
            session.box?.onConnectionSuccess();
            session.connected = true;
            const pending = session.lastEvent;
            const epoch = session.pendingEpoch || session.epoch;
            delete session.lastEvent;
            await this.sendFileChunk(fileId, pending, epoch);
          }
        }
        this.markPeer(peerId, true);
      });

      app.connection.on('stun-data-channel-open', (peerId) => this.markPeer(peerId, true));
      app.connection.on('stun-data-channel-close', (peerId) => this.markPeer(peerId, false));
      app.connection.on('stun-connection-close', (peerId) => this.markPeer(peerId, false));
      app.connection.on('stun-connection-failed', (peerId) => this.markPeer(peerId, false));
    }
  }

  peer() {
    if (!this.peerManager && this.app?.modules?.returnFirstRespondTo) {
      try {
        this.peerManager = this.app.modules.returnFirstRespondTo('peer-manager');
      } catch (err) {
        this.peerManager = null;
      }
    }
    return this.peerManager;
  }

  handlesRequest(txmsg) {
    if (!txmsg?.request) {
      return false;
    }
    if (txmsg.request === 'share file' || txmsg.request === 'read receipt') {
      return txmsg.module === 'Fileshare' || txmsg.module === 'Chat';
    }
    return FILE_REQUESTS.includes(txmsg.request);
  }

  handleRequest(tx, txmsg) {
    if (!this.app.BROWSER || !tx?.isTo?.(this.mod.publicKey)) {
      return;
    }

    switch (txmsg.request) {
      case 'query file permission':
        this.receivePermissionQuery(tx, txmsg);
        break;
      case 'grant file permission':
        this.receivePermissionGrant(tx, txmsg);
        break;
      case 'deny file permission':
        this.receivePermissionDeny(txmsg);
        break;
      case 'stop file transfer':
        this.receiveStop(txmsg);
        break;
      case 'file unavailable':
        this.receiveUnavailable(txmsg);
        break;
      case 'restart file transfer':
        this.receiveRestart(txmsg);
        break;
      case 'share file':
        this.receiveChunk(tx, txmsg);
        break;
      case 'read receipt':
        this.receiveReceipt(tx, txmsg);
        break;
      default:
        break;
    }
  }

  counterparty(group) {
    if (!group || group.member_ids || group.members?.length !== 2) {
      return null;
    }
    if (group.name === this.mod.communityGroupName || group.id === this.mod.communityGroup?.id) {
      return null;
    }
    for (const member of group.members) {
      if (member !== this.mod.publicKey) {
        return member;
      }
    }
    return null;
  }

  offerFile(group, file) {
    if (!this.app.BROWSER) {
      return;
    }
    const recipient = this.counterparty(group);
    if (!recipient) {
      siteMessage('Files can be sent in a direct message', 3000);
      return;
    }
    if (!file || !file.size) {
      siteMessage('File is empty', 3000);
      return;
    }
    if (file.size > this.maxBytes) {
      siteMessage('File is too large to send', 4000);
      return;
    }
    if (!this.peer()) {
      siteMessage('Direct connection is unavailable', 3000);
      return;
    }

    const fileId = this.app.crypto.hash(Math.random().toString(32)).substring(0, 12);
    const meta = {
      id: fileId,
      name: String(file.name || 'file').slice(0, 240),
      size: file.size,
      type: String(file.type || 'application/octet-stream').slice(0, 120),
      sender: this.mod.publicKey,
      recipient,
      direction: 'out',
      state: 'pending'
    };

    const session = {
      file,
      recipient,
      group_id: group.id,
      record: null,
      box: null,
      bytesPrev: 0,
      timestampPrev: 0,
      byteRateMax: 0,
      offset: 0,
      iterator: 1,
      epoch: 1,
      sending: false,
      connected: !!this.peer().hasConnection(recipient),
      size: file.size
    };
    this.outgoing[fileId] = session;
    session.record = this.mod.insertFileMessage(group, meta, this.mod.publicKey, false);
    this.addFileUploader(file, fileId);

    if (!session.connected) {
      this.peer().createPeerConnection(recipient);
    }

    this.app.connection.emit('chat-popup-render-request', group);
    this.app.connection.emit('chat-manager-render-request');
  }

  receivePermissionQuery(tx, txmsg) {
    const data = txmsg?.data || {};
    const sender = tx.from?.[0]?.publicKey;
    if (!sender || sender === this.mod.publicKey) {
      return;
    }
    if (typeof data.id !== 'string' || !/^[a-f0-9]{8,64}$/i.test(data.id)) {
      return;
    }
    if (typeof data.name !== 'string' || !Number.isFinite(Number(data.size))) {
      return;
    }
    const size = Number(data.size);
    if (size <= 0 || size > this.maxBytes) {
      return;
    }
    if (this.incoming[data.id] || this.findRecord(null, data.id)) {
      return;
    }
    if (this.pendingFrom(sender) >= MAX_PENDING_FROM_PEER) {
      return;
    }

    const group = this.mod.returnOrCreateChatGroupFromMembers([this.mod.publicKey, sender]);
    const meta = {
      id: data.id,
      name: data.name.slice(0, 240),
      size,
      type: String(data.type || 'application/octet-stream').slice(0, 120),
      sender,
      recipient: this.mod.publicKey,
      direction: 'in',
      state: 'pending'
    };
    const session = {
      name: meta.name,
      size,
      type: meta.type,
      sender,
      group_id: group.id,
      record: null,
      box: null,
      bytesPrev: 0,
      timestampPrev: 0,
      byteRateMax: 0,
      receiveBuffer: [],
      receivedSize: 0,
      sending: false,
      connected: !!this.peer()?.hasConnection(sender),
      epoch: 1,
      dropping: false
    };
    this.incoming[data.id] = session;
    session.record = this.mod.insertFileMessage(group, meta, sender, false);

    if (!session.connected && this.peer()) {
      this.peer().createPeerConnection(sender);
    }

    this.app.connection.emit('chat-popup-render-request', group);
    this.app.connection.emit('chat-manager-render-request');
  }

  receivePermissionGrant(tx, txmsg) {
    const fileId = txmsg?.data?.id;
    const session = this.outgoing[fileId];
    if (!session) {
      const sender = tx.from?.[0]?.publicKey;
      if (sender) {
        this.relay(sender, 'file unavailable', { id: fileId });
      }
      return;
    }
    if (!session.file) {
      this.relay(session.recipient, 'file unavailable', { id: fileId });
      this.markUnavailable(session);
      return;
    }
    if (tx.from?.[0]?.publicKey && tx.from[0].publicKey !== session.recipient) {
      return;
    }

    if (txmsg.data?.restart) {
      session.sending = false;
      session.epoch = (session.epoch || 1) + 1;
      session.offset = 0;
      session.iterator = 1;
      delete session.lastEvent;
      this.relay(session.recipient, 'restart file transfer', {
        id: fileId,
        epoch: session.epoch
      });
    }

    if (session.sending) {
      return;
    }

    session.sending = true;
    this.setState(session, 'progress');
    session.box?.onPeerAccept();
    session.box?.beginTransfer();
    this.lockNavigation();
    this.readSlice(fileId, session.offset || 0);
  }

  receivePermissionDeny(txmsg) {
    const fileId = txmsg?.data?.id;
    const outgoing = this.outgoing[fileId];
    if (outgoing) {
      outgoing.sending = false;
      delete outgoing.lastEvent;
      this.setState(outgoing, 'rejected');
      outgoing.box?.onPeerReject();
    }
    const incoming = this.incoming[fileId];
    if (incoming) {
      incoming.sending = false;
      this.setState(incoming, 'rejected');
    }
    this.unlockIfIdle();
  }

  receiveStop(txmsg) {
    const fileId = txmsg?.data?.id;
    this.interrupt(fileId, '');
  }

  receiveUnavailable(txmsg) {
    const incoming = this.incoming[txmsg?.data?.id];
    if (!incoming) {
      return;
    }
    incoming.sending = false;
    this.markUnavailable(incoming);
    this.unlockIfIdle();
  }

  receiveRestart(txmsg) {
    const incoming = this.incoming[txmsg?.data?.id];
    if (!incoming) {
      return;
    }
    const epoch = Number(txmsg.data.epoch) || incoming.epoch || 1;
    if (epoch >= (incoming.epoch || 1)) {
      incoming.epoch = epoch;
      incoming.receiveBuffer = [];
      incoming.receivedSize = 0;
      incoming.bytesPrev = 0;
      incoming.dropping = false;
      incoming.sending = true;
      this.setState(incoming, 'progress');
      this.lockNavigation();
    }
  }

  receiveChunk(tx, txmsg) {
    const meta = txmsg?.data?.meta;
    const incoming = meta ? this.incoming[meta.id] : null;
    if (!incoming?.sending) {
      return;
    }
    if (tx?.from?.[0]?.publicKey !== incoming.sender) {
      return;
    }
    if (!this.peer()) {
      return;
    }

    const epoch = Number(meta.epoch) || 1;
    if (incoming.dropping && epoch <= (incoming.epoch || 1)) {
      return;
    }
    if (epoch < (incoming.epoch || 1)) {
      return;
    }
    if (epoch > (incoming.epoch || 1)) {
      incoming.epoch = epoch;
      incoming.dropping = false;
      incoming.receiveBuffer = [];
      incoming.receivedSize = 0;
    }

    const restored = this.convertBase64ToByteArray(txmsg.data.raw);
    incoming.receivedSize += restored.byteLength;
    incoming.receiveBuffer.push(restored);
    this.sendReadReceipt(meta);
    this.transferStats(incoming, incoming.receivedSize);

    if (incoming.receivedSize === incoming.size) {
      this.finishIncoming(incoming);
    }
  }

  receiveReceipt(tx, txmsg) {
    const fileId = txmsg?.data?.id;
    const outgoing = this.outgoing[fileId];
    if (!outgoing?.file) {
      return;
    }
    if (tx?.from?.[0]?.publicKey !== outgoing.recipient) {
      return;
    }
    const receivedBytes = Number(txmsg.data.chunk_id) * this.chunkSize;
    let percentage = ((100 * receivedBytes) / outgoing.file.size).toFixed(2);
    if (percentage > 100) {
      percentage = '100.00';
    }
    outgoing.ackPercent = percentage;
    outgoing.box?.updateRStats(percentage);
  }

  prepareToReceive(fileId) {
    const incoming = this.incoming[fileId];
    if (!incoming) {
      return;
    }
    const connected = !!this.peer()?.hasConnection(incoming.sender);
    incoming.connected = connected;
    if (!connected) {
      this.peer()?.createPeerConnection(incoming.sender);
      siteMessage('Waiting for a direct connection', 2500);
      return;
    }
    incoming.sending = true;
    this.setState(incoming, 'progress');
    this.lockNavigation();
    this.relay(incoming.sender, 'grant file permission', { id: fileId });
  }

  rejectTransfer(fileId) {
    const incoming = this.incoming[fileId];
    if (!incoming) {
      return;
    }
    incoming.sending = false;
    this.setState(incoming, 'rejected');
    this.relay(incoming.sender, 'deny file permission', {
      id: fileId,
      from: this.mod.publicKey
    });
    this.unlockIfIdle();
  }

  retry(fileId) {
    const incoming = this.incoming[fileId];
    if (incoming) {
      if (!this.peer()?.hasConnection(incoming.sender)) {
        this.peer()?.createPeerConnection(incoming.sender);
        siteMessage('Peer is offline. Try again when they are connected.', 3000);
        return;
      }
      incoming.dropping = true;
      incoming.sending = true;
      this.setState(incoming, 'progress');
      this.lockNavigation();
      this.relay(incoming.sender, 'grant file permission', { id: fileId, restart: 1 });
      return;
    }

    const outgoing = this.outgoing[fileId];
    if (!outgoing) {
      return;
    }
    if (!outgoing.file) {
      this.markUnavailable(outgoing);
      return;
    }
    if (!this.peer()?.hasConnection(outgoing.recipient)) {
      this.peer()?.createPeerConnection(outgoing.recipient);
      siteMessage('Peer is offline. This file stays here until you leave the page.', 3500);
      return;
    }
    outgoing.sending = false;
    outgoing.epoch = (outgoing.epoch || 1) + 1;
    outgoing.offset = 0;
    outgoing.iterator = 1;
    delete outgoing.lastEvent;
    this.relay(outgoing.recipient, 'restart file transfer', {
      id: fileId,
      epoch: outgoing.epoch
    });
    outgoing.sending = true;
    this.setState(outgoing, 'progress');
    this.lockNavigation();
    this.readSlice(fileId, 0);
  }

  interrupt(fileId, sendTo = '') {
    const session = this.outgoing[fileId] || this.incoming[fileId];
    if (!session) {
      return;
    }
    session.sending = false;
    delete session.lastEvent;
    if (session.record?.file?.state !== 'unavailable') {
      this.setState(session, 'failed');
    }
    session.box?.onCancel();
    if (sendTo) {
      this.relay(sendTo, 'stop file transfer', { id: fileId });
    }
    this.unlockIfIdle();
  }

  cancel(fileId) {
    const outgoing = this.outgoing[fileId];
    const incoming = this.incoming[fileId];
    if (outgoing) {
      this.interrupt(fileId, outgoing.recipient);
      return;
    }
    if (incoming) {
      this.interrupt(fileId, incoming.sender);
    }
  }

  addFileUploader(file, fileId) {
    const session = this.outgoing[fileId];
    if (!session || !file || file.size === 0) {
      return;
    }

    session.file = file;
    session.size = file.size;
    session.iterator = session.iterator || 1;
    session.reader = new FileReader();
    session.reader.addEventListener('error', () => {
      this.interrupt(fileId, session.recipient);
    });
    session.reader.addEventListener('abort', () => {
      if (session.ignoreAbort) {
        session.ignoreAbort = false;
        return;
      }
      if (session.sending) {
        this.interrupt(fileId, session.recipient);
      }
    });
    session.reader.addEventListener('load', async (event) => {
      const current = this.outgoing[fileId];
      if (!current?.sending) {
        return;
      }
      const epoch = current.pendingEpoch || current.epoch;
      if (this.peer()?.hasConnection(current.recipient)) {
        await this.sendFileChunk(fileId, event, epoch);
      } else {
        current.lastEvent = event;
        current.connected = false;
        current.box?.onConnectionFailure();
      }
    });

    this.sendFileTransferRequest(fileId, file);
  }

  readSlice(fileId, offset) {
    const session = this.outgoing[fileId];
    if (!session?.file || !session.reader || !session.sending) {
      return;
    }
    session.pendingEpoch = session.epoch;
    if (session.reader.readyState === 1) {
      session.ignoreAbort = true;
      session.reader.abort();
    }
    const slice = session.file.slice(offset, offset + this.chunkSize);
    session.reader.readAsArrayBuffer(slice);
  }

  async sendFileChunk(fileId, event, epoch) {
    const session = this.outgoing[fileId];
    if (!session?.sending || session.epoch !== epoch) {
      return;
    }

    const sent = await this.createFileChunkTransaction(fileId, event.target.result, epoch);
    const current = this.outgoing[fileId];
    if (!current?.sending || current.epoch !== epoch) {
      return;
    }
    if (!sent) {
      current.lastEvent = event;
      return;
    }

    current.offset += event.target.result.byteLength;
    current.iterator++;
    this.transferStats(current, current.offset);

    if (current.offset < current.file.size) {
      this.readSlice(fileId, current.offset);
    } else {
      current.sending = false;
      delete current.lastEvent;
      this.setState(current, 'complete');
      current.box?.finishTransfer();
      this.unlockIfIdle();
    }
  }

  async createFileChunkTransaction(fileId, rawData, epoch) {
    const session = this.outgoing[fileId];
    if (!session?.recipient) {
      return false;
    }

    const tx = await this.app.wallet.createUnsignedTransaction(session.recipient);
    tx.msg = {
      module: 'Fileshare',
      request: 'share file',
      data: {
        meta: {
          id: fileId,
          name: session.file.name,
          size: session.file.size,
          type: session.file.type,
          offset: session.offset,
          chunk_id: session.iterator,
          chunk: rawData.byteLength,
          epoch: epoch || session.epoch || 1
        },
        raw: this.convertByteArrayToBase64(rawData)
      }
    };
    await tx.sign();

    if (this.peer()?.hasConnection(session.recipient)) {
      this.peer().sendTransaction(session.recipient, tx);
      return true;
    }
    return false;
  }

  async sendReadReceipt(data) {
    const incoming = this.incoming[data.id];
    if (!incoming?.sender) {
      return;
    }
    const tx = await this.app.wallet.createUnsignedTransaction(incoming.sender);
    tx.msg = {
      module: 'Fileshare',
      request: 'read receipt',
      data: {
        id: data.id,
        chunk_id: data.chunk_id
      }
    };
    await tx.sign();
    if (this.peer()?.hasConnection(incoming.sender)) {
      this.peer().sendTransaction(incoming.sender, tx);
    }
  }

  sendFileTransferRequest(fileId, file) {
    const session = this.outgoing[fileId];
    if (!session?.recipient || !file) {
      return;
    }
    this.relay(session.recipient, 'query file permission', {
      publicKey: this.mod.publicKey,
      id: fileId,
      name: file.name,
      size: file.size,
      type: file.type
    });
  }

  relay(recipient, request, data) {
    if (!recipient) {
      return;
    }
    this.app.connection.emit('relay-send-message', { recipient, request, data });
  }

  transferStats(session, bytesNow) {
    const currentTimestamp = new Date().getTime();
    const byteRate = Math.round(
      (bytesNow - session.bytesPrev) / (currentTimestamp - session.timestampPrev || 1)
    );
    session.timestampPrev = currentTimestamp;
    if (!session.initialTimeStamp) {
      session.initialTimeStamp = currentTimestamp;
    }
    if (byteRate > session.byteRateMax) {
      session.byteRateMax = byteRate;
    }
    const stats = {
      percentage: ((100 * bytesNow) / session.size).toFixed(1),
      amount: this.calcSize(bytesNow),
      speed: `${this.calcSize(byteRate * 1000, 2)}/s`,
      max: session.byteRateMax
    };
    session.bytesPrev = bytesNow;
    session.stats = stats;
    session.box?.renderStats(stats);
  }

  finishIncoming(session) {
    const received = new Blob(session.receiveBuffer, {
      type: session.type || 'application/octet-stream'
    });
    if (session.downloadUrl) {
      URL.revokeObjectURL(session.downloadUrl);
    }
    session.downloadUrl = URL.createObjectURL(received);
    session.receiveBuffer = [];
    session.sending = false;
    this.setState(session, 'complete');
    session.box?.finishTransfer(session);
    this.unlockIfIdle();
  }

  markUnavailable(session) {
    session.sending = false;
    delete session.file;
    this.setState(session, 'unavailable');
  }

  setState(session, state) {
    if (!session?.record?.file) {
      return;
    }
    session.record.file.state = state;
    const group = this.mod.returnGroup(session.group_id);
    if (group && this.app.BROWSER && this.mod.loading <= 0) {
      this.mod.saveChatGroup(group);
    }
    if (session.box?.root?.isConnected) {
      session.box.render(session.box.root);
    } else if (group) {
      this.app.connection.emit('chat-popup-render-request', group);
    }
    this.app.connection.emit('chat-manager-render-request');
  }

  markPeer(peerId, connected) {
    const touch = (session) => {
      const other = session.recipient || session.sender;
      if (other !== peerId) {
        return;
      }
      session.connected = connected;
      if (connected) {
        session.box?.onConnectionSuccess();
      } else {
        session.box?.onConnectionFailure();
      }
    };
    for (const id in this.outgoing) {
      touch(this.outgoing[id]);
    }
    for (const id in this.incoming) {
      touch(this.incoming[id]);
    }
  }

  mount(groupId) {
    if (!this.app.BROWSER) {
      return;
    }
    const root = document.getElementById(`chat-popup-${groupId}`);
    if (!root) {
      return;
    }
    root.querySelectorAll('.chat-fileshare-slot').forEach((slot) => {
      const fileId = slot.dataset.fileId;
      const record = this.findRecord(groupId, fileId);
      if (!record?.file) {
        return;
      }
      const session = this.outgoing[fileId] || this.incoming[fileId] || null;
      if (session) {
        const other = session.recipient || session.sender;
        if (this.peer()?.hasConnection(other)) {
          session.connected = true;
        }
        session.record = record;
        session.group_id = groupId;
      }
      const box = new FileShareBox(this.app, this.mod, record, session);
      box.render(slot);
      if (session) {
        session.box = box;
      }
    });
  }

  findRecord(groupId, fileId) {
    const groups = groupId ? [this.mod.returnGroup(groupId)].filter(Boolean) : this.mod.groups;
    for (const group of groups) {
      for (const tx of group?.txs || []) {
        if (tx.file?.id === fileId) {
          return tx;
        }
      }
    }
    return null;
  }

  pendingFrom(sender) {
    let count = 0;
    for (const id in this.incoming) {
      const session = this.incoming[id];
      if (session.sender === sender && session.record?.file?.state === 'pending') {
        count++;
      }
    }
    return count;
  }

  expireStaleTransfers() {
    if (!this.app.BROWSER) {
      return;
    }
    for (const group of this.mod.groups) {
      let changed = false;
      for (const tx of group.txs || []) {
        if (!tx.file) {
          continue;
        }
        const live = this.outgoing[tx.file.id] || this.incoming[tx.file.id];
        if (tx.file.state === 'complete' && tx.file.direction === 'in' && !live?.downloadUrl) {
          tx.file.state = 'expired';
          changed = true;
        } else if (tx.file.state !== 'complete' && tx.file.state !== 'expired' && !live?.file && tx.file.direction === 'out') {
          tx.file.state = 'unavailable';
          changed = true;
        } else if (tx.file.state !== 'complete' && tx.file.state !== 'expired' && tx.file.direction === 'in' && !live) {
          tx.file.state = 'unavailable';
          changed = true;
        }
      }
      if (changed) {
        this.mod.saveChatGroup(group);
      }
    }
  }

  lockNavigation() {
    if (this.navigationLocked || !this.app.browser?.lockNavigation) {
      return;
    }
    this.navigationLocked = true;
    this.app.browser.lockNavigation(this.boundVisibility);
  }

  unlockIfIdle() {
    if (!this.navigationLocked) {
      return;
    }
    for (const id in this.outgoing) {
      if (this.outgoing[id].sending) {
        return;
      }
    }
    for (const id in this.incoming) {
      if (this.incoming[id].sending) {
        return;
      }
    }
    this.navigationLocked = false;
    this.app.browser.unlockNavigation(this.boundVisibility);
  }

  visibilityChange() {
    for (const id in this.outgoing) {
      if (this.outgoing[id].sending) {
        this.interrupt(id, this.outgoing[id].recipient);
      }
    }
    for (const id in this.incoming) {
      if (this.incoming[id].sending) {
        this.interrupt(id, this.incoming[id].sender);
      }
    }
  }

  saveDownload(session) {
    if (!session?.downloadUrl) {
      return;
    }
    const link = document.createElement('a');
    link.href = session.downloadUrl;
    link.download = session.name || session.record?.file?.name || 'download';
    document.body.appendChild(link);
    link.click();
    link.remove();
  }

  calcSize(bytes, digits = 0) {
    const kilobytes = bytes / 1024;
    const megabytes = kilobytes / 1024;
    const gigabytes = megabytes / 1024;
    const roundMe = (num, places) => {
      if (places) {
        return num.toFixed(places);
      }
      return Math.round(num * 100) / 100;
    };

    if (gigabytes > 1) {
      return `${roundMe(gigabytes, digits)} GB`;
    }
    if (megabytes > 1) {
      return `${roundMe(megabytes, digits)} MB`;
    }
    if (kilobytes > 1) {
      return `${roundMe(kilobytes, digits)} KB`;
    }
    return `${bytes}B`;
  }

  convertByteArrayToBase64(data) {
    return Buffer.from(data, 'binary').toString('base64');
  }

  convertBase64ToByteArray(data) {
    const b = Buffer.from(data, 'base64');
    const b2 = new Uint8Array(b.length);
    for (let i = 0; i < b.length; ++i) {
      b2[i] = b[i];
    }
    return b2;
  }
}

module.exports = FileShare;
