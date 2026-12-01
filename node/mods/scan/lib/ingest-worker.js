const { parentPort } = require('worker_threads');
const { decodeBlock } = require('./ingest-decode');

parentPort.on('message', ({ bytes, filename, digest }) => {
  try {
    const block = decodeBlock(
      Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength),
      filename,
      digest
    );
    parentPort.postMessage({ block });
  } catch (err) {
    // Never send a transaction message or an arbitrary WASM diagnostic to a log.
    const reason = err instanceof Error ? err.message : '';
    const structural =
      /^(Truncated transaction header|Invalid slip count|Truncated transaction body|Trailing bytes after block|Truncated block header|Invalid block height|Block hash or timestamp differs from filename|Missing transaction commitment|Core header hash mismatch|Transaction commitment mismatch)$/;
    parentPort.postMessage({ error: structural.test(reason) ? reason : 'Core rejected block' });
  }
});
