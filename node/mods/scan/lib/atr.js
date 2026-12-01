// Core's ATR construction copies an ordinary source slip and replaces its
// amount. For NFT batches it copies the first surviving tuple and replaces
// both its quantity and its deposit with aggregates. Never reconstruct edges
// by gross amount or signature alone.
const U64_MAX = (1n << 64n) - 1n;
const occurrence = (s) => s.block_hash + '/' + s.ordinal;

function reference(slip, indices = [slip.index]) {
  return {
    block_hash: slip.block_hash,
    ordinal: slip.ordinal,
    index: slip.index,
    component_indices: indices,
    address: slip.address,
    amount: slip.amount,
    asset_id: slip.asset_id,
    quantity: slip.quantity
  };
}

function triples(outputs) {
  const tuples = [];
  for (let i = 0; i + 2 < outputs.length; i++) {
    const [q, custody, id] = outputs.slice(i, i + 3);
    if (q.slip_type !== 9 || ![0, 1].includes(custody.slip_type) || id.slip_type !== 9) continue;
    tuples.push({ q, custody, id, ref: reference(custody, [q.index, custody.index, id.index]) });
    i += 2;
  }
  return tuples;
}

// Remaining members have positive integer quantities. Preserve ambiguity if
// multiple subsets produce the same total, or if an adversarial split would
// exhaust the bounded subset-sum search. The base tuple is independently known.
function uniqueMembers(candidates, target) {
  const total = candidates.reduce((sum, t) => sum + BigInt(t.q.amount), 0n);
  if (target < 0n || target > total) return { impossible: true };
  if (target === 0n) return { members: [] };
  if (target === total) return { members: candidates };
  const sums = new Map([[0n, 0n]]);
  for (const [index, tuple] of candidates.entries()) {
    const quantity = BigInt(tuple.q.amount);
    if (quantity > target) continue;
    for (const [sum, bits] of [...sums]) {
      const combined = sum + quantity;
      if (combined > target) continue;
      const ambiguous = sums.has(combined) || bits === null;
      sums.set(combined, ambiguous ? null : bits | (1n << BigInt(index)));
    }
    if (sums.size > 2048) return {};
  }
  if (!sums.has(target)) return { impossible: true };
  const mask = sums.get(target);
  if (mask === null) return {};
  return { members: candidates.filter((_, i) => (mask & (1n << BigInt(i))) !== 0n) };
}

function resolveGroup(renewal, source) {
  const inputs = renewal.inputs,
    outputs = renewal.outputs;
  const group = {
    type: 'ATR',
    status: 'unresolved',
    evidence: 'Lookback transaction unavailable on the selected branch',
    sources: [],
    successors: [],
    transaction: { block_hash: renewal.block_hash, ordinal: renewal.ordinal }
  };
  if (!source || !inputs.length || source.signature !== renewal.signature) return group;
  // SQL selects the branch-qualified occurrence at the declared lookback.
  // Check every synthetic input points to that same occurrence.
  const located = inputs.every(
    (i) => i.block_id === source.height && i.tx_ordinal === source.ordinal
  );
  if (!located) return group;
  const matches = (original, input) =>
    original &&
    original.index === input.slip_index &&
    original.address === input.address &&
    original.slip_type === input.slip_type;

  if (inputs.length === 1 && outputs.length === 1) {
    const input = inputs[0],
      next = outputs[0];
    const original = source.outputs[input.slip_index];
    if (
      !matches(original, input) ||
      original.spent_before_renewal ||
      next.address !== input.address ||
      next.slip_type !== 1
    )
      return group;
    group.sources.push(reference(original));
    group.successors.push(reference(next));
    group.status = 'resolved';
    group.evidence = 'Lookback block, transaction ordinal, output position, type and controller';
    return group;
  }
  if (inputs.length !== 3 || outputs.length !== 3) return group;
  const [qi, ci, ii] = inputs,
    [qo, co, io] = outputs;
  if (
    qi.slip_type !== 9 ||
    ![0, 1].includes(ci.slip_type) ||
    ii.slip_type !== 9 ||
    qo.slip_type !== 9 ||
    co.slip_type !== 1 ||
    io.slip_type !== 9 ||
    qi.address !== qo.address ||
    ci.address !== co.address ||
    ii.address !== io.address ||
    qi.amount !== qo.amount ||
    ii.amount !== '0' ||
    io.amount !== '0'
  )
    return group;
  const all = triples(source.outputs);
  const baseIndex = all.findIndex(
    (t) => matches(t.q, qi) && matches(t.custody, ci) && matches(t.id, ii)
  );
  if (baseIndex === -1) return group;
  const [base, ...later] = all.slice(baseIndex);
  if (base.q.spent_before_renewal || base.custody.spent_before_renewal) {
    group.evidence = 'Claimed base tuple was already consumed on this branch';
    return group;
  }
  const rest = later.filter((t) => !t.q.spent_before_renewal && !t.custody.spent_before_renewal);
  group.successors.push(reference(co, [qo.index, co.index, io.index]));
  // A zero-quantity candidate or a possible u64 sum overflow makes quantity
  // unsuitable as a membership proof. Core copies the first tuple regardless.
  const safe =
    [base, ...rest].every((t) => BigInt(t.q.amount) > 0n) &&
    [base, ...rest].reduce((a, t) => a + BigInt(t.q.amount), 0n) <= U64_MAX;
  const remaining = safe ? uniqueMembers(rest, BigInt(qi.amount) - BigInt(base.q.amount)) : {};
  if (remaining.impossible) {
    group.evidence = 'ATR quantity disagrees with indexed source tuples';
    return group;
  }
  group.sources.push(base.ref);
  if (!remaining.members) {
    group.candidates = rest
      .filter((t) => !safe || BigInt(t.q.amount) <= BigInt(qi.amount) - BigInt(base.q.amount))
      .map((t) => t.ref);
    group.status = 'partial';
    group.evidence =
      'Base tuple identified; additional members require historical Core UTXO eligibility';
    return group;
  }
  group.sources.push(...remaining.members.map((t) => t.ref));
  group.status = 'resolved';
  group.evidence = 'Branch and source coordinates plus unique aggregate NFT quantity';
  return group;
}

// Resolve both directions in one snapshot. Load each transaction's slips once
// even when several of its original outputs renew in separate ATR transactions.
async function readGroups(client, ctx, requests) {
  if (!requests.length || ctx.period == null) return { groups: [] };
  const { rows } = await client.query(
    `${ctx.common}, requests AS (
    SELECT * FROM jsonb_to_recordset($3::jsonb) AS r(block_hash text,ordinal numeric,idx integer,incoming boolean)
  ), matches AS (
    SELECT r.block_hash,r.ordinal FROM requests r JOIN chain k ON k.hash=r.block_hash
      JOIN saitoscan.tx t ON t.network=$1 AND t.block_hash=r.block_hash AND t.ordinal=r.ordinal
      WHERE r.incoming AND t.type=3
    UNION
    SELECT i.block_hash,i.ordinal FROM requests r JOIN chain src ON src.hash=r.block_hash
      JOIN chain dest ON dest.height=src.height+$4::numeric+1
      JOIN saitoscan.slip i ON i.network=$1 AND i.block_hash=dest.hash AND i.direction='in' AND i.position=0
        AND i.block_id=src.height AND i.tx_ordinal=r.ordinal
      JOIN saitoscan.tx t ON t.network=i.network AND t.block_hash=i.block_hash AND t.ordinal=i.ordinal
      WHERE t.type=3 AND (r.idx IS NULL OR i.slip_type=9 OR i.slip_index=r.idx)
  ), renewals AS (SELECT * FROM matches LIMIT 257), pairs AS (
    SELECT r.*,src.hash AS source_hash,i.tx_ordinal AS source_ordinal FROM renewals r
      JOIN chain dest ON dest.hash=r.block_hash
      LEFT JOIN saitoscan.slip i ON i.network=$1 AND i.block_hash=r.block_hash AND i.ordinal=r.ordinal
        AND i.direction='in' AND i.position=0
      LEFT JOIN chain src ON src.height=i.block_id AND src.height=dest.height-$4::numeric-1
  ), needed AS (
    SELECT block_hash,ordinal FROM pairs UNION SELECT source_hash,source_ordinal FROM pairs WHERE source_hash IS NOT NULL
  ), bounded_slips AS (
    SELECT a.* FROM needed n JOIN saitoscan.slip a ON a.network=$1 AND a.block_hash=n.block_hash AND a.ordinal=n.ordinal
      WHERE a.direction='out' OR EXISTS(SELECT 1 FROM renewals r WHERE r.block_hash=n.block_hash AND r.ordinal=n.ordinal)
      LIMIT 4097
  ), budget AS (
    SELECT (SELECT count(*) FROM renewals)<=256 AND (SELECT count(*) FROM bounded_slips)<=4096 AS ok
  ), annotated AS (
    SELECT a.*, CASE WHEN a.direction='out' AND a.amount>0 AND EXISTS (
      SELECT 1 FROM pairs p WHERE p.source_hash=a.block_hash AND p.source_ordinal=a.ordinal
    ) THEN EXISTS (
      SELECT 1 FROM saitoscan.slip i JOIN chain cs ON cs.hash=i.block_hash
      JOIN saitoscan.tx t ON t.network=i.network AND t.block_hash=i.block_hash AND t.ordinal=i.ordinal
      WHERE i.network=a.network AND i.utxo_key=a.utxo_key AND i.direction='in' AND t.type<>3
        AND (cs.height,i.ordinal)>(a.block_id,a.tx_ordinal) AND cs.height<a.block_id+$4::numeric+1
    ) ELSE false END AS spent_before_renewal FROM bounded_slips a WHERE (SELECT ok FROM budget)
  ), slips AS (
    SELECT a.block_hash,a.ordinal,jsonb_agg(jsonb_build_object('direction',a.direction,'index',a.position,
      'slip_type',a.slip_type,'address',a.address,'amount',a.amount::text,'block_id',a.block_id::text,
      'tx_ordinal',a.tx_ordinal::text,'slip_index',a.slip_index,'asset_id',a.asset_id,'quantity',a.quantity::text,'spent_before_renewal',a.spent_before_renewal)
      ORDER BY a.position) AS rows FROM annotated a
      GROUP BY a.block_hash,a.ordinal
  )
  SELECT 'pair' AS kind,block_hash,ordinal::text,source_hash,source_ordinal::text,NULL::text AS signature,
    NULL::text AS height,NULL::jsonb AS slips FROM pairs WHERE (SELECT ok FROM budget)
  UNION ALL SELECT 'facts',n.block_hash,n.ordinal::text,NULL,NULL,t.signature,k.height::text,slips.rows
    FROM needed n JOIN chain k ON k.hash=n.block_hash JOIN saitoscan.tx t ON t.network=$1
      AND t.block_hash=n.block_hash AND t.ordinal=n.ordinal LEFT JOIN slips ON slips.block_hash=n.block_hash
      AND slips.ordinal=n.ordinal WHERE (SELECT ok FROM budget)
  UNION ALL SELECT 'limit',NULL,NULL,NULL,NULL,NULL,NULL,NULL FROM budget WHERE NOT ok`,
    [...ctx.chainParams, JSON.stringify(requests), ctx.period]
  );
  if (rows.some((r) => r.kind === 'limit')) return { groups: [], limited: true };
  const facts = new Map();
  for (const row of rows) {
    if (row.kind !== 'facts') continue;
    const slips = (row.slips || []).map((s) => ({
      ...s,
      block_hash: row.block_hash,
      ordinal: row.ordinal
    }));
    facts.set(occurrence(row), {
      ...row,
      inputs: slips.filter((s) => s.direction === 'in'),
      outputs: slips.filter((s) => s.direction === 'out')
    });
  }
  return {
    groups: rows
      .filter((r) => r.kind === 'pair')
      .map((r) =>
        resolveGroup(facts.get(occurrence(r)), facts.get(r.source_hash + '/' + r.source_ordinal))
      )
  };
}

function linkOutputs(outputs, groups) {
  for (const output of outputs) {
    const contains = (s) =>
      occurrence(s) === occurrence(output) && s.component_indices.includes(output.index);
    const linked = groups.filter((g) => g.sources.some(contains));
    const possible = groups.filter((g) => g.candidates?.some(contains));
    if (!linked.length && !possible.length) continue;
    output.atr_groups = [...linked, ...possible];
    if (linked.length === 1 && !output.spent_block_hash) {
      output.spent_block_hash = linked[0].transaction.block_hash;
      output.spent_ordinal = linked[0].transaction.ordinal;
      output.lifecycle = 'superseded by ATR';
      output.availability = 'unavailable';
    }
  }
}

async function attachAtrOutputs(client, ctx, outputs) {
  const requests = outputs
    .filter((r) => r.block_hash && r.ordinal != null)
    .map((r) => ({ block_hash: r.block_hash, ordinal: r.ordinal, idx: r.index, incoming: false }));
  const { groups, limited } = await readGroups(client, ctx, requests);
  if (limited)
    for (const out of outputs) out.atr_evidence = 'Query limit reached; inspect a single output';
  linkOutputs(outputs, groups);
}

async function attachAtr(client, ctx, row) {
  const { groups, limited } = await readGroups(client, ctx, [
    { block_hash: row.block_hash, ordinal: row.ordinal, incoming: true }
  ]);
  if (limited) row.atr_evidence = 'Query limit reached; inspect a single output';
  if (row.type === 3 && !groups.some((g) => occurrence(g.transaction) === occurrence(row))) {
    groups.unshift({
      type: 'ATR',
      status: 'unresolved',
      evidence: row.atr_evidence || 'Selected ancestry or lookback rules unavailable',
      sources: [],
      successors: [],
      transaction: { block_hash: row.block_hash, ordinal: row.ordinal }
    });
  }
  row.atr_groups = groups;
  const own = groups.find((g) => occurrence(g.transaction) === occurrence(row));
  if (own?.status === 'resolved' && own.sources.length === 1) {
    const s = own.sources[0];
    for (const [i, idx] of s.component_indices.entries()) {
      const input = row.inputs.find((s) => s.index === i);
      if (input) {
        input.source_block_hash = s.block_hash;
        input.source_ordinal = s.ordinal;
        input.source_index = idx;
      }
    }
  }
  const outputs = row.outputs.map((o) => ({
    ...o,
    block_hash: row.block_hash,
    ordinal: row.ordinal
  }));
  linkOutputs(outputs, groups);
  row.outputs = outputs;
}

module.exports = { resolveGroup, attachAtr, attachAtrOutputs };
