const { url, addressUrl, occurrenceContext } = require('./links');

const { decimalSaito } = require('../units');

// Positions are logical columns and rows. WebGL projects them only after layout.
function treeGraph(blocks, context) {
  const nodes = [],
    edges = [];
  const lanes = new Map();
  const sorted = [...blocks].sort((a, b) => {
    const diff = BigInt(a.height) - BigInt(b.height);
    if (diff !== 0n) return diff < 0n ? -1 : 1;
    return String(a.hash).localeCompare(String(b.hash));
  });
  const heights = [...new Set(sorted.map((b) => b.height))];
  const known = new Set(sorted.map((b) => b.hash));
  const occupied = new Map();
  for (const b of sorted) {
    const column = heights.indexOf(b.height);
    const used = occupied.get(column) || new Set();
    const longestChain = ['longest chain', 'longest', 'longest_chain'].includes(b.branch);
    let lane = longestChain ? 0 : Math.max(1, lanes.get(b.parent_hash) || 1);
    while (used.has(lane)) lane++;
    used.add(lane);
    occupied.set(column, used);
    lanes.set(b.hash, lane);
    nodes.push({
      id: b.hash,
      label: '#' + b.height,
      detail: [b.branch, b.off_chain === true ? 'off chain' : null, b.hash]
        .filter(Boolean)
        .join(' · '),
      kind: longestChain ? 'longest chain' : b.branch === 'unknown' ? 'unknown' : 'fork',
      column,
      lane,
      href: url(['block', b.hash], occurrenceContext(context, b.height))
    });
    if (known.has(b.parent_hash)) edges.push({ from: b.parent_hash, to: b.hash });
  }
  return { nodes, edges };
}

// Collapse the quantity, custody deposit, and identifier for a valid NFT tuple.
function slipGroups(slips) {
  const groups = [];
  for (let i = 0; i < slips.length; i++) {
    const first = slips[i],
      custody = slips[i + 1],
      id = slips[i + 2];
    if (
      Number(first.slip_type) === 9 &&
      first.amount !== '0' &&
      custody?.asset_id &&
      [0, 1].includes(Number(custody.slip_type)) &&
      Number(id?.slip_type) === 9 &&
      id.amount === '0'
    ) {
      groups.push({ slip: custody, nft: true });
      i += 2;
    } else groups.push({ slip: first, nft: Boolean(first.asset_id) });
  }
  return groups;
}

async function flowGraph(root, context, depth, loadTransaction) {
  const nodes = new Map(),
    edges = new Map(),
    perColumn = new Map(),
    visited = new Set(),
    scheduled = new Set();
  const nodeLimit = depth ? 500 : 100,
    txLimit = 8;
  const queue = [{ tx: root, column: 0, level: 0 }];
  let truncated = false;
  let omittedSlips = 0;
  const txId = (hash, ordinal) => 't:' + hash + ':' + ordinal;
  const outputId = (hash, ordinal, index) => 'o:' + hash + ':' + ordinal + ':' + index;
  function add(node) {
    if (nodes.has(node.id)) return true;
    if (nodes.size >= nodeLimit) {
      truncated = true;
      return false;
    }
    const lane = perColumn.get(node.column) || 0;
    perColumn.set(node.column, lane + 1);
    nodes.set(node.id, { ...node, lane });
    return true;
  }
  for (let head = 0; head < queue.length; head++) {
    const item = queue[head];
    const tx = item.tx || (await loadTransaction(item.block, item.ordinal));
    if (!tx) continue;
    const id = txId(tx.block_hash, tx.ordinal);
    if (visited.has(id)) continue;
    visited.add(id);
    omittedSlips +=
      Math.max(0, Number(tx.input_count || 0) - (tx.inputs || []).length) +
      Math.max(0, Number(tx.output_count || 0) - (tx.outputs || []).length);
    const href = url(['transaction', tx.block_hash, tx.ordinal], context);
    const sender = tx.inputs?.[0]?.address;
    if (
      !add({
        id,
        label: 'Block ' + (tx.height ?? tx.block_hash),
        sender,
        detail: 'Tx ' + tx.ordinal + ' · ' + (tx.signature || tx.block_hash),
        href,
        kind: 'transaction',
        column: item.column
      })
    )
      break;
    const noOutputs = Number(tx.output_count ?? tx.outputs?.length ?? 0) === 0;
    const nonfinancial =
      noOutputs &&
      !tx.atr_groups?.length &&
      Number(tx.fee || 0) === 0 &&
      !(tx.inputs || []).some((s) => Number(s.slip_type) !== 9 && BigInt(s.amount) > 0n);
    if (nonfinancial && !tx.inputs?.length) {
      const marker = id + ':no-output';
      if (
        add({
          id: marker,
          label: 'No outputs',
          detail: '0 SAITO',
          kind: 'empty',
          column: item.column + 1,
          href
        })
      ) {
        edges.set(marker, { from: id, to: marker, amount: '0', sender, nonfinancial: true });
      }
    }
    const atr = Number(tx.type) === 3;
    // The ATR transaction is the junction even when several custody outputs
    // are aggregated. A direct source -> successor edge would invent attribution.
    for (const group of tx.atr_groups || []) {
      if (
        !atr ||
        (group.transaction &&
          (group.transaction.block_hash !== tx.block_hash ||
            String(group.transaction.ordinal) !== String(tx.ordinal)))
      )
        continue;
      for (const [members, step] of [
        [group.sources, -1],
        [group.successors, 1]
      ]) {
        for (const member of members || []) {
          const key = outputId(member.block_hash, member.ordinal, member.index);
          if (
            !add({
              id: key,
              label: step < 0 ? 'ATR source' : 'ATR successor',
              detail: [
                group.status,
                member.quantity ? member.quantity + ' units' : null,
                decimalSaito(member.amount) + ' SAITO',
                member.address
              ]
                .filter(Boolean)
                .join(' · '),
              kind: member.asset_id ? 'nft' : step < 0 ? 'input' : 'output',
              column: item.column + step,
              href: url(['output', member.block_hash, member.ordinal, member.index], context),
              expand: step < 0 ? url(['flow', member.block_hash, member.ordinal], context) : null,
              address: member.address,
              participant: addressUrl(member.address, context)
            })
          )
            continue;
          const from = step < 0 ? key : id,
            to = step < 0 ? id : key;
          edges.set(from + '|' + to, {
            from,
            to,
            dashed: true,
            amount: member.amount,
            sender: step < 0 ? member.address : sender
          });
        }
      }
    }
    for (const [field, step] of [
      ['inputs', -1],
      ['outputs', 1]
    ]) {
      const input = step === -1;
      for (const { slip, nft } of slipGroups(tx[field] || [])) {
        const index = slip.index ?? slip.slip_index;
        const relatedBlock = input ? slip.source_block_hash : slip.spent_block_hash;
        const relatedOrdinal = input ? slip.source_ordinal : slip.spent_ordinal;
        const related = relatedBlock && relatedOrdinal != null;
        const origin = input ? slip.source_block_hash : tx.block_hash;
        const ordinal = input ? slip.source_ordinal : tx.ordinal;
        const outputIndex = input ? slip.source_index : index;
        const known = origin && ordinal != null && outputIndex != null;
        const key = known ? outputId(origin, ordinal, outputIndex) : id + ':input:' + index;
        const target = known
          ? url(['output', origin, ordinal, outputIndex], context)
          : addressUrl(slip.address, context);
        const label = nft ? 'NFT holding' : input ? 'Input ' + index : 'Output ' + index;
        const amount = nft
          ? slip.quantity + ' units · ' + decimalSaito(slip.amount) + ' SAITO deposit'
          : Number(slip.slip_type) === 9
            ? slip.amount + ' bound units'
            : decimalSaito(slip.amount) + ' SAITO';
        const adjacent = related ? url(['flow', relatedBlock, relatedOrdinal], context) : null;
        if (
          !add({
            id: key,
            label,
            detail: amount + ' · ' + slip.address,
            kind: nft ? 'nft' : input ? 'input' : 'output',
            column: item.column + step,
            href: target,
            expand: adjacent,
            address: slip.address,
            participant: addressUrl(slip.address, context)
          })
        )
          continue;
        const from = input ? key : id,
          to = input ? id : key;
        edges.set(from + '|' + to, {
          from,
          to,
          dashed: atr,
          nonfinancial,
          amount: Number(slip.slip_type) === 9 ? '0' : slip.amount,
          sender: input ? slip.address : sender
        });
        if (item.level >= depth || !related) continue;
        const next = txId(relatedBlock, relatedOrdinal);
        if (visited.has(next) || scheduled.has(next)) continue;
        if (queue.length >= txLimit) {
          truncated = true;
          continue;
        }
        scheduled.add(next);
        queue.push({
          block: relatedBlock,
          ordinal: relatedOrdinal,
          column: item.column + step * 2,
          level: item.level + 1
        });
      }
    }
  }
  for (const node of nodes.values()) node.lane -= (perColumn.get(node.column) - 1) / 2;
  return {
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    truncated: truncated || omittedSlips > 0,
    omitted_slips: omittedSlips,
    depth
  };
}

module.exports = { treeGraph, flowGraph };
