const base58 = require('base-58');
const { createHash } = require('crypto');
const { get_script_hash } = require('saito-wasm/pkg/node');

const MAX_MESSAGE = 4 * 1024 * 1024;
const MAX_SOURCE = 64 * 1024;

// PostgreSQL text and JSONB cannot represent NUL or isolated UTF-16 surrogates.
// Keep the manifest digest even when an embedded text field is unrepresentable.
const canStoreText = (value) => !/[\u0000\uD800-\uDFFF]/u.test(value);

function containsTuple(slips) {
  return slips.some((quantity, i) => {
    const custody = slips[i + 1],
      id = slips[i + 2];
    return (
      quantity.slip_type === 9 &&
      quantity.amount !== '0' &&
      (custody?.slip_type === 0 || custody?.slip_type === 1) &&
      id?.slip_type === 9 &&
      id.amount === '0'
    );
  });
}

function scriptRecord(value, expected, role) {
  try {
    const raw = typeof value === 'string' ? value : JSON.stringify(value);
    if (!raw || Buffer.byteLength(raw) > MAX_SOURCE) return null;
    const tree = JSON.parse(raw, (key, child) => (key === 'witness' ? undefined : child));
    if (!tree || typeof tree.op !== 'string') return null;
    const source = JSON.stringify(tree);
    // Compare the original commitment with the published JSON tree as well.
    // JS may round a numeric literal beyond its IEEE-754 precision.
    const digest = get_script_hash(raw);
    if (!/^[0-9a-f]{64}$/.test(digest) || get_script_hash(source) !== digest) return null;
    const address = base58.encode(Buffer.from('00' + digest, 'hex'));
    if (expected && !expected.includes(address)) return null;
    const opcodes = new Set();
    const nodes = [tree];
    while (nodes.length) {
      const node = nodes.pop();
      if (node?.op && typeof node.op === 'string' && canStoreText(node.op))
        opcodes.add(node.op.toUpperCase());
      if (Array.isArray(node?.args)) for (const arg of node.args) nodes.push(arg);
    }
    return {
      address,
      hash: digest,
      role,
      source: JSON.stringify(tree, null, 2),
      opcodes: [...opcodes]
    };
  } catch {
    return null;
  }
}

function inspectTransaction(tx, readMessage) {
  if (!tx.payload_bytes || tx.payload_bytes > MAX_MESSAGE || tx.type === 3) return null;
  const nft = tx.type === 8 && (containsTuple(tx.inputs) || containsTuple(tx.outputs));
  const lockAddresses = (slips) =>
    slips
      .filter((s) => s.slip_type !== 9 && s.public_key_hex.startsWith('00'))
      .map((s) => s.address);
  const spent = lockAddresses(tx.inputs),
    created = lockAddresses(tx.outputs);
  if (!nft && !spent.length && !created.length) return null;
  let message;
  try {
    message = JSON.parse(Buffer.from(readMessage()).toString('utf8'));
  } catch {
    return null;
  }
  if (!message || typeof message !== 'object' || Array.isArray(message)) return null;

  const inspection = { scripts: [] };
  const attach = (value, expected, role) => {
    if (!value) return;
    const script = scriptRecord(value, expected, role);
    if (script) inspection.scripts.push(script);
  };
  if (Array.isArray(message.access_scripts) && message.access_scripts.length === spent.length) {
    spent.forEach((address, i) => attach(message.access_scripts[i], [address], 'spend'));
  }
  if (created.length) attach(message.access_script, created, 'locking');
  if (nft) {
    const metadata = { content: [] };
    for (const key of ['title', 'description', 'ticker', 'collection']) {
      if (typeof message[key] === 'string') {
        const text = message[key].slice(0, 4096);
        if (canStoreText(text)) metadata[key] = text;
      }
    }
    for (const field of ['js', 'css', 'html', 'text', 'image', 'saito']) {
      const value = message.data?.[field];
      if (typeof value !== 'string') continue;
      const bytes = Buffer.byteLength(value);
      const entry = { field, bytes, digest: createHash('sha256').update(value).digest('hex') };
      if (['js', 'css', 'html', 'text'].includes(field)) {
        if (bytes <= MAX_SOURCE && canStoreText(value)) entry.source = value;
        else entry.source_unavailable = bytes > MAX_SOURCE ? 'size limit' : 'unrepresentable text';
      }
      metadata.content.push(entry);
    }
    attach(message.data?.file_access_script || message.data?.access_script, null, 'application');
    if (Object.keys(metadata).length > 1 || metadata.content.length) inspection.nft = metadata;
  }
  return inspection.nft || inspection.scripts.length ? inspection : null;
}

module.exports = { inspectTransaction };
