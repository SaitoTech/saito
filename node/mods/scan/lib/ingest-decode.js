const path = require('path');
const { createHash } = require('crypto');
const base58 = require('base-58');
const { hash } = require('blake3');
const { WasmBlock } = require('saito-wasm/pkg/node');
const { inspectTransaction } = require('./ingest-inspect');

const BLOCK_NAME = /^(\d+)-([a-f\d]{64})\.(?:sai|blk)$/i;
const HEADER_BYTES = 389;
const TX_HEADER_BYTES = 93;
const ZERO_HASH = '0'.repeat(64);

// Block::deserialize_from_net accepts a prefix. Verify framing before passing
// bytes to WASM and keep the byte lengths which the explorer exposes.
function frames(bytes) {
  const count = bytes.readUInt32BE(0);
  const result = [];
  let cursor = HEADER_BYTES;
  for (let i = 0; i < count; i++) {
    if (cursor + TX_HEADER_BYTES > bytes.length) throw new Error('Truncated transaction header');
    const inputs = bytes.readUInt32BE(cursor);
    const outputs = bytes.readUInt32BE(cursor + 4);
    if (inputs > 255 || outputs > 255) throw new Error('Invalid slip count');
    const payload = bytes.readUInt32BE(cursor + 8);
    const hops = bytes.readUInt32BE(cursor + 12);
    const size = TX_HEADER_BYTES + (inputs + outputs) * 59 + payload + hops * 130;
    if (cursor + size > bytes.length) throw new Error('Truncated transaction body');
    result.push({ size, payload, type: bytes[cursor + 92] });
    cursor += size;
  }
  if (cursor !== bytes.length) throw new Error('Trailing bytes after block');
  return result;
}

const combine = (left, right) => hash(Buffer.concat([left, right]));

// Core duplicates the leaf for txs_replacements > 1 and promotes odd nodes.
// Fold aligned subtrees of identical leaves without allocating a replacement-
// sized array (the wire count is u32).
class MerkleAccumulator {
  constructor() {
    this.levels = [];
    this.count = 0n;
  }

  add(leaf, repetitions) {
    let remaining = BigInt(Math.max(1, repetitions));
    const repeated = [leaf];
    while (remaining) {
      let level = 0;
      let width = 1n;
      while (width * 2n <= remaining && this.count % (width * 2n) === 0n) {
        if (!repeated[level + 1]) repeated.push(combine(repeated[level], repeated[level]));
        level++;
        width *= 2n;
      }
      let node = repeated[level];
      while (this.levels[level]) {
        node = combine(this.levels[level], node);
        this.levels[level++] = null;
      }
      this.levels[level] = node;
      this.count += width;
      remaining -= width;
    }
  }

  root() {
    let root;
    for (const node of this.levels) {
      if (node) root = root ? combine(node, root) : node;
    }
    return root || Buffer.alloc(32);
  }
}

function mapOwned(items, project) {
  try {
    return items.map(project);
  } finally {
    for (const item of items) item.free();
  }
}

function slipRecord(slip) {
  const address = slip.public_key;
  return {
    address,
    public_key_hex: Buffer.from(base58.decode(address)).toString('hex'),
    amount: String(slip.amount),
    block_id: String(slip.block_id),
    tx_ordinal: String(slip.tx_ordinal),
    slip_index: slip.slip_index,
    slip_type: slip.slip_type,
    utxo_key: slip.utxo_key
  };
}

function decodeBlock(buffer, expectedFilename, digest) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes.length < HEADER_BYTES) throw new Error('Truncated block header');
  const layout = frames(bytes);
  const height = bytes.readBigUInt64BE(4).toString();
  if (height === '0') throw new Error('Invalid block height');
  const timestamp = bytes.readBigUInt64BE(12).toString();
  const parent = bytes.subarray(20, 52);
  const preHash = hash(
    Buffer.concat([bytes.subarray(4, 117), bytes.subarray(181, 213), bytes.subarray(221, 285)])
  );
  const blockHash = combine(parent, preHash).toString('hex');
  if (expectedFilename) {
    const match = BLOCK_NAME.exec(path.basename(expectedFilename));
    if (!match || match[2].toLowerCase() !== blockHash || BigInt(match[1]).toString() !== timestamp)
      throw new Error('Block hash or timestamp differs from filename');
  }
  const merkle = bytes.subarray(85, 117).toString('hex');
  const parentHash = parent.toString('hex');
  const isFull =
    layout.length > 0 || (height === '1' && parentHash === ZERO_HASH && merkle === ZERO_HASH);
  const block = {
    hash: blockHash,
    parent_hash: parentHash,
    height,
    timestamp,
    creator: base58.encode(bytes.subarray(52, 85)),
    merkle_root: merkle,
    body_available: isFull,
    tx_count: isFull ? layout.length : null,
    size_bytes: isFull ? bytes.length : null,
    transactions: []
  };
  if (!layout.length) {
    if (isFull) block.body_digest = digest || createHash('sha256').update(bytes).digest('hex');
    return block;
  }
  if (merkle === ZERO_HASH) throw new Error('Missing transaction commitment');

  // A lite block contains compressed SPV placeholder transactions. It proves
  // no complete transaction inventory. Keep the independently checked header.
  if (layout.some((frame) => frame.type === 5)) {
    return { ...block, body_available: false, size_bytes: null, tx_count: null };
  }
  const core = new WasmBlock();
  try {
    core.deserialize(bytes);
    if (core.hash !== blockHash) throw new Error('Core header hash mismatch');
    const tree = new MerkleAccumulator();
    block.transactions = mapOwned(core.transactions, (tx, position) => {
      tree.add(Buffer.from(tx.get_hash_for_signature()), tx.txs_replacements);
      const inputs = mapOwned(tx.from, slipRecord);
      const outputs = mapOwned(tx.to, slipRecord);
      // Core advances the ordinal by more than one only for SPV placeholders.
      // Such files are classified as partial above.
      const record = {
        position,
        ordinal: String(position),
        signature: tx.signature,
        type: tx.type,
        timestamp: String(tx.timestamp),
        size_bytes: layout[position].size,
        payload_bytes: layout[position].payload,
        fee: String(tx.total_fees),
        inputs,
        outputs,
        hops: mapOwned(tx.routing_path, (hop) => ({
          from: hop.from,
          to: hop.to,
          signature: hop.sig
        }))
      };
      record.inspection = inspectTransaction(record, () => tx.data);
      return record;
    });
    if (tree.root().toString('hex') !== merkle) throw new Error('Transaction commitment mismatch');
    block.body_digest = digest || createHash('sha256').update(bytes).digest('hex');
  } finally {
    core.free();
  }
  return block;
}

module.exports = { BLOCK_NAME, decodeBlock };
