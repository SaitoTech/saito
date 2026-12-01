const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { Worker } = require('worker_threads');
const { setTimeout: delay } = require('timers/promises');
const { BLOCK_NAME, decodeBlock } = require('./ingest-decode');

const VERSION = '1';
const MAX_FILE_BYTES = 256 * 1024 * 1024;
const CONTENTION = new Set(['40001', '40P01', '55P03']);

async function* blockFiles(directory, recursive, signal) {
  const dir = await fs.promises.opendir(directory);
  for await (const entry of dir) {
    if (signal?.aborted) return;
    const file = path.join(directory, entry.name);
    if (entry.isFile() && /\.(sai|blk)$/i.test(entry.name)) yield file;
    else if (entry.isDirectory() && recursive) yield* blockFiles(file, true, signal);
  }
}

async function readBlockFile(filename) {
  if (!BLOCK_NAME.test(path.basename(filename))) throw new Error('Unrecognized block filename');
  const flags =
    fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0);
  const file = await fs.promises.open(filename, flags);
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size > BigInt(MAX_FILE_BYTES))
      throw new Error('Not a regular block file within the 256 MiB import budget');
    const bytes = Buffer.allocUnsafeSlow(Number(before.size));
    const hash = createHash('sha256');
    let offset = 0;
    while (offset < bytes.length) {
      const size = Math.min(bytes.length - offset, 1024 * 1024);
      const { bytesRead } = await file.read(bytes, offset, size, offset);
      if (!bytesRead) throw new Error('Block file truncated during scan');
      hash.update(bytes.subarray(offset, offset + bytesRead));
      offset += bytesRead;
    }
    const after = await file.stat({ bigint: true });
    if (
      before.size !== after.size ||
      before.ctimeNs !== after.ctimeNs ||
      before.mtimeNs !== after.mtimeNs
    )
      throw new Error('Block file changed during scan');
    return { bytes, checkpoint: { path: filename, digest: hash.digest('hex'), version: VERSION } };
  } finally {
    await file.close();
  }
}

function decodeOnWorker(worker, bytes, filename, digest) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      worker.off('message', message);
      worker.off('error', error);
      worker.off('exit', exit);
    };
    function message(result) {
      cleanup();
      if (result.error) reject(new Error(result.error));
      else resolve(result.block);
    }
    function error(err) {
      cleanup();
      reject(err);
    }
    function exit(code) {
      error(new Error('SaitoScan decoder worker exited ' + code));
    }
    worker.once('message', message);
    worker.once('error', error);
    worker.once('exit', exit);
    worker.postMessage({ bytes, filename, digest }, [bytes.buffer]);
  });
}

// A runtime owns one lazily started worker. Serialize its requests because
// each reply corresponds to the current block. Never transfer Core's memory.
function createBlockDecoder() {
  let worker,
    closed = false;
  let pending = Promise.resolve();
  return {
    decode(bytes, filename) {
      if (closed) return Promise.reject(new Error('Decoder is closed'));
      const buffer = Buffer.allocUnsafeSlow(bytes.length);
      buffer.set(bytes);
      const result = pending.then(async () => {
        if (!worker || worker.threadId === -1)
          worker = new Worker(path.join(__dirname, 'ingest-worker.js'));
        return decodeOnWorker(worker, buffer, filename);
      });
      pending = result.catch(() => {});
      return result;
    },
    async close() {
      closed = true;
      await pending;
      if (worker) await worker.terminate();
    }
  };
}

async function withContentionRetry(work, signal, onRetry) {
  for (let i = 0; ; i++) {
    try {
      return await work();
    } catch (err) {
      if (!CONTENTION.has(err.code) || i >= 5 || signal?.aborted) throw err;
      onRetry();
      await delay(100 * 2 ** i, undefined, { signal });
    }
  }
}

async function scanDirectory({ source, recursive = false, store, signal, onProgress = () => {} }) {
  source = path.resolve(source);
  const runId = await store.startRun(source);
  const started = Date.now();
  const stats = {
    run_id: runId,
    network: store.network,
    phase: 'import',
    files_seen: 0,
    full_added: 0,
    headers_added: 0,
    unchanged: 0,
    failed: 0,
    bytes_read: 0,
    tx_committed: 0,
    retries: 0,
    recent_errors: []
  };
  const snapshot = () => ({
    ...stats,
    elapsed_seconds: Math.floor((Date.now() - started) / 1000),
    files_per_second: Number(
      ((stats.files_seen * 1000) / Math.max(1, Date.now() - started)).toFixed(2)
    ),
    recent_errors: stats.recent_errors.slice()
  });
  let worker,
    lastSave = started;
  const report = () => onProgress(snapshot());
  const timer = setInterval(report, 3000);
  timer.unref();
  async function failed(filename, err, digest) {
    stats.failed++;
    if (stats.recent_errors.length === 10) stats.recent_errors.shift();
    const reason = err.code || err.message;
    await store.recordFileFailure(runId, { path: filename, digest, version: VERSION }, reason);
    stats.recent_errors.push({ file: path.basename(filename), reason });
    report();
  }
  try {
    report();
    for await (const filename of blockFiles(source, recursive, signal)) {
      if (signal?.aborted) break;
      stats.files_seen++;
      if (Date.now() - lastSave >= 3000) {
        await store.saveRun(runId, stats.phase, snapshot());
        lastSave = Date.now();
      }
      let file;
      try {
        file = await readBlockFile(filename);
      } catch (err) {
        await failed(filename, err);
        continue;
      }
      stats.bytes_read += file.bytes.length;
      const { checkpoint } = file;
      if (await store.fileSeen(checkpoint)) {
        stats.unchanged++;
        continue;
      }
      if (!worker) worker = new Worker(path.join(__dirname, 'ingest-worker.js'));
      let block;
      try {
        block = await decodeOnWorker(worker, file.bytes, filename, checkpoint.digest);
      } catch (err) {
        if (worker.threadId === -1) throw err;
        await failed(filename, err, checkpoint.digest);
        continue;
      }
      let result;
      try {
        result = await withContentionRetry(
          () => store.putBlock(block, checkpoint),
          signal,
          () => stats.retries++
        );
      } catch (err) {
        if (err.code !== 'SCAN_CONFLICT') throw err;
        await failed(filename, err, checkpoint.digest);
        continue;
      }
      if (!result.inserted && !result.upgraded) stats.unchanged++;
      else if (block.body_available) {
        stats.full_added++;
        stats.tx_committed += block.tx_count;
      } else stats.headers_added++;
    }
    stats.phase = signal?.aborted ? 'interrupted' : stats.failed ? 'partial' : 'imported';
    const result = snapshot();
    await store.saveRun(runId, stats.phase, result);
    onProgress(result);
    return result;
  } catch (err) {
    stats.phase = signal?.aborted ? 'interrupted' : 'failed';
    stats.reason = err.code || 'directory or database unavailable';
    await store.saveRun(runId, stats.phase, snapshot()).catch(() => {});
    report();
    if (signal?.aborted) return snapshot();
    throw err;
  } finally {
    clearInterval(timer);
    if (worker) await worker.terminate();
  }
}

module.exports = {
  decodeBlock,
  createBlockDecoder,
  readBlockFile,
  scanDirectory,
  withContentionRetry
};
