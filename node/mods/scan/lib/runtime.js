const path = require('node:path');
const { openStore } = require('./config');
const { scanDirectory, createBlockDecoder, readBlockFile } = require('./ingest');
const { captureBalances } = require('./reconciliation');

const pollInterval = 15000;

class ScanRuntime {
  constructor(mod) {
    this.mod = mod;
    this.app = mod.app;
    this.status = mod.runtimeStatus;
    this.stop = new AbortController();
    this.scanRequired = true;
    this.verifyRequired = true;
    this.lastPoll = Date.now();
    this.blocks = new Map();
  }

  start() {
    if (this.timer) return;
    this.schedule();
    this.timer = setInterval(() => {
      const now = Date.now();
      if (now - this.lastPoll > 3 * pollInterval) this.scanRequired = true;
      this.lastPoll = now;
      this.schedule();
    }, pollInterval);
    this.timer.unref();
  }

  observe(block) {
    if (this.stop.signal.aborted) return;
    // Core also writes the block to its local store. Bounded overflow is recovered
    // by the same discovery pass that recovers files written during downtime.
    if (block?.hash && this.blocks.size < 64) this.blocks.set(block.hash, block);
    else if (block?.hash) this.scanRequired = true;
    this.verifyRequired = true;
    this.schedule();
  }

  schedule() {
    if (this.active || this.stop.signal.aborted) return;
    this.active = new Promise((resolve) => setImmediate(resolve))
      .then(() => this.tick())
      .catch((err) => {
        this.verifyRequired = true;
        this.scanRequired = true;
        this.status.error = err.message;
        this.status.phase = 'retrying';
        console.warn('SaitoScan will retry:', err.message);
      })
      .finally(() => {
        this.active = null;
      });
  }

  async tick() {
    if (this.stop.signal.aborted) return;
    if (!this.mod.database) {
      const conn = await openStore({
        options: this.app.options,
        initialize: true,
        dataDirectory: this.app.storage.data_dir
      });
      this.pool = conn.pool;
      this.mod.database = conn.store;
      this.source = conn.source;
    }
    const store = this.mod.database;
    if (this.scanRequired && !this.disk && Date.now() >= (this.retryDiskAt || 0)) {
      this.scanRequired = false;
      this.disk = this.scanDisk().finally(() => {
        this.disk = null;
        this.verifyRequired = true;
        this.schedule();
      });
    }
    for (const [hash, block] of this.blocks) {
      if (this.stop.signal.aborted) break;
      this.blocks.delete(hash);
      await this.indexLiveBlock(block, hash, store);
      this.verifyRequired = true;
    }
    const tip = await this.readTip();
    if (tip && (this.verifyRequired || tip.hash !== this.status.tip?.hash)) {
      this.verifyRequired = false;
      await store.observeTip(tip);
      this.status.tip = tip;
      this.status.verification = await store.verify({ signal: this.stop.signal });
    }
    if (!this.disk && !this.status.disk_error)
      this.status.phase = tip ? 'monitoring' : 'waiting for Core tip';
    this.status.error = null;
    if (
      tip &&
      this.status.verification?.published &&
      !this.checkpoint &&
      Date.now() >= (this.nextCheckpoint || 0)
    ) {
      this.nextCheckpoint = Date.now() + 15 * 60 * 1000;
      this.checkpoint = captureBalances(store, tip, () =>
        require('saito-js/saito').default.getInstance().getBalanceSnapshot([])
      )
        .then((matched) => {
          if (!matched) this.nextCheckpoint = Date.now() + pollInterval;
        })
        .catch((err) => {
          this.nextCheckpoint = Date.now() + 60000;
          console.warn(
            'SaitoScan will retry the Core balance checkpoint:',
            err.code || err.message
          );
        })
        .finally(() => {
          this.checkpoint = null;
        });
    }
    if (Date.now() >= (this.nextSample || 0)) {
      this.nextSample = Date.now() + pollInterval;
      await this.sampleMempool();
    }
  }

  async indexLiveBlock(block, hash, store) {
    this.decoder ||= createBlockDecoder();
    let fact, checkpoint;
    if (block.block_type === 3) {
      fact = await this.decoder.decode(block.serialize());
    } else {
      // Core may send a header wrapper for a full file. Check just that file
      // on the live path; a discovery pass also picks up late or renamed files.
      if (!/^[a-f\d]{64}$/i.test(hash) || !/^\d{1,20}$/.test(String(block.timestamp)))
        throw new Error('Invalid live block identity');
      const filename = path.join(this.source, block.timestamp + '-' + hash + '.sai');
      let file;
      try {
        file = await readBlockFile(filename);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        this.scanRequired = true;
        return;
      }
      checkpoint = file.checkpoint;
      if (await store.fileSeen(checkpoint)) return;
      fact = await this.decoder.decode(file.bytes, filename);
    }
    if (fact.hash !== hash) throw new Error('Live block hash mismatch');
    await store.putBlock(fact, checkpoint);
  }

  async scanDisk() {
    this.status.phase = 'scanning';
    this.status.disk_error = null;
    let lastLog = 0;
    try {
      const result = await scanDirectory({
        store: this.mod.database,
        source: this.source,
        signal: this.stop.signal,
        onProgress: (progress) => {
          this.status.run = { ...progress };
          if (Date.now() - lastLog >= 30000) {
            console.info('SaitoScan disk progress', progress);
            lastLog = Date.now();
          }
        }
      });
      this.status.run = result;
      console.info('SaitoScan disk pass', result);
      if (result.failed || result.phase === 'partial') this.scanRequired = true;
      this.retryDiskAt = Date.now() + 60000;
    } catch (err) {
      this.status.disk_error = err.message;
      this.status.phase = 'disk scan retry pending';
      this.scanRequired = true;
      this.retryDiskAt = Date.now() + 30000;
      console.warn('SaitoScan disk scan will resume:', err.message);
    }
  }

  async readTip() {
    const chain = this.app.blockchain;
    if (!chain) return null;
    // The native snapshot contains the committed tip and rules in one read.
    // Calling the decorated get() method would recurse through the JS wrapper.
    const core = this.app.core?.blockchain;
    const snapshot = core && (await Object.getPrototypeOf(core)?.get?.call(core));
    if (snapshot?.is_loading) return null;
    const height = snapshot?.last_block_id || (await chain.getLatestBlockId());
    if (!height || BigInt(height) === 0n) return null;
    const hash = await chain.getLongestChainHashAtId(BigInt(height));
    if (!/^[a-f\d]{64}$/i.test(hash) || /^0+$/.test(hash)) return null;
    if (snapshot?.last_block_hash && snapshot.last_block_hash !== hash) return null;
    const period = snapshot?.genesis_period ?? this.app.options?.consensus?.genesis_period;
    if (period == null || BigInt(period) < 1n) throw new Error('Core genesis period unavailable');
    return { hash, height: String(height), genesis_period: String(period) };
  }

  async sampleMempool() {
    try {
      const txs = await require('saito-js/saito').default.getInstance().getMempoolTxs();
      const slips = (rows, input) =>
        (rows || []).map((s) => ({
          address: String(s.publicKey),
          amount: String(s.amount),
          slip_type: Number(s.type),
          ...(input && {
            block_id: s.blockId?.toString(),
            tx_ordinal: s.txOrdinal?.toString(),
            slip_index: s.index,
            utxo_key: s.utxoKey && !/^0+$/.test(s.utxoKey) ? s.utxoKey : null
          })
        }));
      this.recordMempool(
        txs.map((tx) => ({
          signature: String(tx.signature),
          type: Number(tx.type),
          timestamp: String(tx.timestamp),
          fee: tx.total_fees == null ? null : String(tx.total_fees),
          inputs: slips(tx.from, true),
          outputs: slips(tx.to, false)
        }))
      );
    } catch {
      this.mod.pendingSnapshot = {
        ...this.mod.pendingSnapshot,
        error: 'Local mempool sample unavailable'
      };
    }
  }

  recordMempool(rows, now = Date.now()) {
    const previous = this.mod.pendingSnapshot || {};
    const present = new Set(rows.map((row) => row.signature));
    const departed = new Map();
    for (const row of previous.departed || []) {
      if (!present.has(row.signature) && now - Date.parse(row.last_observed_at) < 3600000)
        departed.set(row.signature, row);
    }
    if (previous.observed_at && now - Date.parse(previous.observed_at) < 3600000) {
      for (const { signature } of previous.rows || []) {
        if (!present.has(signature))
          departed.set(signature, {
            signature,
            last_observed_at: previous.observed_at,
            status: 'no longer observed'
          });
      }
    }
    this.mod.pendingSnapshot = {
      observed_at: new Date(now).toISOString(),
      generation: (previous.generation || 0) + 1,
      node: this.mod.publicKey,
      rows,
      departed: Array.from(departed.values()).slice(-2000)
    };
  }

  async close() {
    this.stop.abort();
    clearInterval(this.timer);
    await this.active;
    await Promise.allSettled([this.disk, this.checkpoint]);
    await this.decoder?.close();
    await this.pool?.end();
  }
}

module.exports = ScanRuntime;
