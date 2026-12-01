// Every response (including participant lists) uses a single PostgreSQL MVCC snapshot.
const { createHash } = require('crypto');
const { attachAtr, attachAtrOutputs } = require('./atr');
const { nativeAsset } = require('./units');

function fail(status, message) {
  const error = new Error(message);
  error.status = error.statusCode = status;
  throw error;
}

function cursorToken(resource, p, scope, tip) {
  const filter = Object.entries(p)
    .filter(([k]) => !['cursor', 'as_of_block_hash'].includes(k))
    .sort();
  return createHash('sha256')
    .update(JSON.stringify([resource, filter, scope, tip]))
    .digest('hex')
    .slice(0, 24);
}

function decodeCursor(value) {
  try {
    return JSON.parse(Buffer.from(value, 'base64url').toString());
  } catch {
    fail(400, 'Invalid page cursor');
  }
}

function cursorInfo(resource, p, revision, tip) {
  const token = cursorToken(resource, p, revision, tip);
  let offset = 0;
  if (p.cursor) {
    const decoded = decodeCursor(p.cursor);
    if (!Array.isArray(decoded) || !Number.isSafeInteger(decoded[0]) || decoded[0] < 0)
      fail(400, 'Invalid page cursor');
    if (decoded[1] !== token) fail(409, 'Snapshot or filters changed. Restart pagination.');
    offset = decoded[0];
  }
  return { offset, encode: (n) => Buffer.from(JSON.stringify([n, token])).toString('base64url') };
}

function blockBoundary(p, network) {
  if (!p.cursor) return null;
  const key = decodeCursor(p.cursor);
  const hash = /^[a-f0-9]{64}$/;
  if (!key || !['older', 'newer'].includes(key.direction) ||
      typeof key.height !== 'string' || !/^\d{1,20}$/.test(key.height) ||
      typeof key.hash !== 'string' || !hash.test(key.hash) ||
      (key.tip !== null && (typeof key.tip !== 'string' || !hash.test(key.tip)))) {
    fail(400, 'Invalid block cursor');
  }
  if ((p.as_of_block_hash && p.as_of_block_hash !== key.tip) ||
      key.token !== cursorToken('blocks', p, network, key.tip)) {
    fail(409, 'Block snapshot or filters changed.');
  }
  return key;
}

async function readExplorer(db, resource, p) {
  if (resource === 'status') {
    const state = await db.status();
    if (state.run)
      state.run.counters = Object.fromEntries(
        Object.entries(state.run.counters || {}).filter(
          ([, v]) => typeof v === 'number' && Number.isFinite(v)
        )
      );
    return {
      rows: [state],
      network: db.network,
      as_of_block_hash: state.published_hash,
      as_of_height: state.published_height,
      index_revision: (BigInt(state.revision) + BigInt(state.fact_revision)).toString()
    };
  }
  return db.transaction(async (c) => {
    const network = db.network;
    const {
      rows: [s]
    } = await c.query('SELECT * FROM saitoscan.network WHERE network=$1', [network]);
    const boundary = resource === 'blocks' ? blockBoundary(p, network) : null;
    const tip = boundary ? boundary.tip : p.as_of_block_hash || s.published_hash;
    let asOf = tip ? s.published_height : null,
      onPublished = true;
    let wasObserved = false,
      period = tip ? s.published_period : null;
    if (tip && tip !== s.published_hash) {
      const {
        rows: [b]
      } = await c.query(
        `SELECT b.height,k.hash AS longest_chain_hash,old.hash AS previous_anchor,old.genesis_period
        FROM saitoscan.block b LEFT JOIN LATERAL (SELECT hash,genesis_period FROM saitoscan.published_anchor pa
        WHERE pa.network=b.network AND pa.hash=b.hash ORDER BY pa.revision DESC LIMIT 1) old ON true
        LEFT JOIN saitoscan.canonical k ON k.network=b.network AND k.hash=b.hash WHERE b.network=$1 AND b.hash=$2`,
        [network, tip]
      );
      if (!b) fail(404, 'Requested snapshot is outside indexed coverage');
      asOf = b.height;
      onPublished = !!b.longest_chain_hash;
      wasObserved = !!b.previous_anchor;
      if (wasObserved) period = b.genesis_period;
    }
    const args = [];
    function bind(value) {
      args.push(value);
      return '$' + args.length;
    }
    const net = bind(network);
    let chain;
    if (onPublished) {
      chain = `SELECT height,hash FROM saitoscan.canonical WHERE network=${net} AND height<=${bind(asOf)}`;
    } else {
      chain = `SELECT height,hash FROM saitoscan.block WHERE network=${net} AND hash=${bind(tip)}
        UNION ALL SELECT parent.height,parent.hash FROM chain k
        JOIN saitoscan.block child ON child.network=${net} AND child.hash=k.hash
        JOIN saitoscan.block parent ON parent.network=${net} AND parent.hash=child.parent_hash AND parent.height=k.height-1`;
    }
    const common = `WITH RECURSIVE chain(height,hash) AS ${onPublished ? 'NOT MATERIALIZED' : ''} (${chain})`;
    const atr = {
      common,
      chainParams: [network, onPublished ? asOf : tip],
      period
    };
    const limit = Math.min(200, Math.max(1, Number.parseInt(p.limit, 10) || 50));
    const revision = (BigInt(s.revision) + BigInt(s.fact_revision)).toString();
    const cursor = resource === 'blocks' ? null : cursorInfo(resource, p, revision, tip);
    const trackedOutputs = `FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
      WHERE a.network=$1 AND a.direction='out' AND a.asset_id IS NOT NULL`;
    const checkAsset = ['holders', 'transfers'].includes(resource) && !nativeAsset(p.assetId);
    const {
      rows: [checkpoint]
    } = await c.query(
      `${common} SELECT EXISTS(SELECT 1 FROM saitoscan.balance_checkpoint WHERE network=$1 AND hash=$3) AS present,
        EXISTS(SELECT 1 ${trackedOutputs}) AS assets,
        EXISTS(SELECT 1 ${trackedOutputs} AND lower(a.type_name)='token') AS tokens
        ${checkAsset ? `, EXISTS(SELECT 1 ${trackedOutputs} AND a.asset_id=$4) AS known` : ''}`,
      checkAsset ? [...atr.chainParams, tip, p.assetId] : [...atr.chainParams, tip]
    );
    if (checkAsset && !checkpoint.known) fail(404, 'No indexed asset at this snapshot.');
    const envelope = {
      network,
      as_of_block_hash: tip,
      as_of_height: asOf,
      index_revision: revision,
      genesis_period: period,
      tracked_assets: { nfts: checkpoint.assets, tokens: checkpoint.tokens },
      coverage: {
        snapshot_branch: onPublished
          ? 'current longest chain'
          : wasObserved
            ? 'previous Core-selected tip'
            : 'selected block ancestry',
        genesis_period_evidence:
          tip === s.published_hash || wasObserved
            ? 'Core tip observation'
            : 'configured network period',
        core_balance_snapshot: checkpoint.present,
        body_gaps_at_published_tip: s.body_gaps,
        oldest_proven_height: onPublished ? s.oldest_height : null,
        missing_parent: onPublished ? s.missing_parent : null,
        ...(checkpoint.present && {
          state: 'Positive SAITO balances come from the Core snapshot at this block. Lock conditions use indexed evidence.'
        })
      }
    };
    const txCols =
      't.block_hash,t.ordinal,t.position,t.signature,t.type,t.timestamp,t.size_bytes,t.fee,b.height';
    if (resource === 'asset-tracking') return envelope;
    const txJoin =
      'saitoscan.tx t JOIN saitoscan.block b ON b.network=t.network AND b.hash=t.block_hash';
    const chronological = 'ORDER BY b.height DESC,t.block_hash,t.ordinal DESC';
    // A file at the same height alone cannot identify the network of a
    // disconnected fragment. Require a path joining a proven ancestor.
    const branch = `CASE WHEN k.hash=b.hash THEN '${onPublished || wasObserved ? 'longest chain' : 'selected ancestry'}' WHEN k.hash IS NULL THEN 'unknown'
      WHEN EXISTS(WITH RECURSIVE lineage(hash,height) AS (
        SELECT b.parent_hash,b.height-1 UNION ALL
        SELECT f.parent_hash,f.height-1 FROM lineage l JOIN saitoscan.block f
          ON f.network=b.network AND f.hash=l.hash AND f.height=l.height
        WHERE l.height>1 AND NOT EXISTS(SELECT 1 FROM chain known WHERE known.hash=l.hash)
      ) SELECT 1 FROM lineage l JOIN chain known ON known.hash=l.hash AND known.height=l.height)
      THEN 'competing' ELSE 'unknown' END`;
    function windowCol() {
      return `CASE WHEN b.height<=${bind(asOf)}::numeric THEN ${bind(asOf)}::numeric-b.height>${bind(period)}::numeric END AS off_chain`;
    }
    async function list(query, extra = '') {
      const result = await c.query(
        `${common}${extra} ${query} LIMIT ${bind(limit + 1)} OFFSET ${bind(cursor.offset)}`,
        args
      );
      envelope.rows = result.rows.slice(0, limit);
      if (['utxo', 'output', 'utxos'].includes(resource))
        await attachAtrOutputs(c, atr, envelope.rows);
      envelope.next_cursor =
        result.rows.length > limit ? cursor.encode(cursor.offset + limit) : null;
      return envelope;
    }
    const exactHash = p.blockHash || p.block_hash;
    const asset = p.assetId || p.asset_id || p.asset || p.id;
    const isSaito = (id) => Boolean(id) && nativeAsset(id);
    const native = (id) => (id && isSaito(id) ? 'saito' : id);
    function txWhere() {
      const conditions = ['t.network=' + net];
      if (p.type !== undefined && p.type !== '') conditions.push('t.type=' + bind(p.type));
      if (p.height) conditions.push('b.height=' + bind(p.height));
      if (p.from_height) conditions.push('b.height>=' + bind(p.from_height));
      if (p.to_height) conditions.push('b.height<=' + bind(p.to_height));
      if (p.branch) conditions.push(branch + '=' + bind(p.branch));
      if (p.address)
        conditions.push(`EXISTS (SELECT 1 FROM saitoscan.slip a WHERE a.network=t.network AND a.block_hash=t.block_hash
        AND a.ordinal=t.ordinal AND a.address=${bind(p.address)})`);
      return conditions.join(' AND ');
    }
    if (['blocks', 'block', 'tree'].includes(resource)) {
      const where = [`b.network=${net}`];
      const id = p.hashOrHeight || p.hash || p.height;
      if (resource === 'block')
        where.push(
          /^\d{1,20}$/.test(id)
            ? 'b.height=' + bind(id)
            : 'b.hash=' + bind(String(id).toLowerCase())
        );
      if (p.centerHeight != null) {
        const rad = Math.min(100, Math.max(1, Number(p.heightRadius) || 8));
        where.push(
          `b.height BETWEEN ${bind(p.centerHeight)}::numeric-${rad} AND ${bind(p.centerHeight)}::numeric+${rad}`
        );
      }
      if (
        asOf &&
        (p.as_of_block_hash ||
          (resource !== 'block' &&
            resource !== 'transaction' &&
            resource !== 'tx' &&
            resource !== 'flow'))
      )
        where.push('b.height<=' + bind(asOf));
      const newer = boundary?.direction === 'newer';
      if (boundary) {
        const height = bind(boundary.height);
        const hash = bind(boundary.hash);
        where.push(`b.height ${newer ? '>=' : '<='} ${height} AND
          (b.height <> ${height} OR b.hash ${newer ? '<' : '>'} ${hash})`);
      }
      const query = `SELECT b.hash,b.parent_hash,b.height,b.timestamp,b.creator,b.tx_count,b.size_bytes,b.body_available,
        ${branch} AS branch,${windowCol()} FROM saitoscan.block b LEFT JOIN chain k ON k.height=b.height
        WHERE ${where.join(' AND ')}`;
      let page;
      if (resource === 'blocks') {
        // Height and hash are immutable even when a block body or its ancestry arrives later.
        const order = newer ? 'b.height ASC,b.hash DESC' : 'b.height DESC,b.hash ASC';
        const { rows } = await c.query(`${common} ${query} ORDER BY ${order} LIMIT ${bind(limit + 1)}`, args);
        const more = rows.length > limit;
        const visible = rows.slice(0, limit);
        if (newer) visible.reverse();
        const token = cursorToken('blocks', p, network, tip);
        const encode = (direction, { height, hash }) =>
          Buffer.from(JSON.stringify({ direction, height, hash, tip, token })).toString('base64url');
        page = { ...envelope, rows: visible, previous_cursor: null, next_cursor: null };
        if (visible.length) {
          if (newer ? more : boundary) page.previous_cursor = encode('newer', visible[0]);
          if (newer || more) page.next_cursor = encode('older', visible[visible.length - 1]);
        }
      } else {
        page = await list(query + ' ORDER BY b.height DESC,(b.hash=k.hash) DESC NULLS LAST,b.hash');
      }
      // Limit the slip scan to bodies on this page, including same-height forks by hash.
      if (resource !== 'tree') {
        const hashes = page.rows.filter((b) => b.body_available).map((b) => b.hash);
        const byHash = new Map();
        if (hashes.length) {
          const { rows } = await c.query(
            `SELECT block_hash, sum(amount) FILTER (WHERE direction='in') AS inputs,
               sum(amount) FILTER (WHERE direction='out') AS outputs
             FROM saitoscan.slip WHERE network=$1 AND block_hash=ANY($2::text[]) AND slip_type<>9
             GROUP BY block_hash`,
            [network, hashes]
          );
          for (const totals of rows) byHash.set(totals.block_hash, totals);
        }
        for (const b of page.rows) {
          const totals = byHash.get(b.hash);
          b.total_inputs = b.body_available ? (totals?.inputs ?? '0') : null;
          b.total_outputs = b.body_available ? (totals?.outputs ?? '0') : null;
          b.lc = null;
          if (onPublished || wasObserved) {
            if (b.branch === 'longest chain') b.lc = true;
            if (b.branch === 'competing') b.lc = false;
          }
        }
      }
      return page;
    }
    if (['transactions', 'tx', 'transaction', 'flow'].includes(resource)) {
      const where = [txWhere()];
      if (resource === 'transactions' && p.scope !== 'all') {
        // Keep payments and protocol records. A tracked asset occurrence also belongs
        // in this feed when it has a separate positive native input or output.
        const slips =
          'FROM saitoscan.slip x WHERE x.network=t.network AND x.block_hash=t.block_hash AND x.ordinal=t.ordinal';
        const owner = p.address ? ' AND x.address=' + bind(p.address) : '';
        where.push(`(t.type NOT IN (3,8) OR (t.type=3 AND NOT EXISTS(SELECT 1 ${slips} AND x.asset_id IS NOT NULL))
          OR EXISTS(SELECT 1 ${slips} AND x.asset_id IS NULL AND x.slip_type<>9 AND x.amount>0${owner}))`);
      }
      if (resource === 'tx') where.push('t.signature=' + bind(p.signature));
      if (resource === 'transaction' || resource === 'flow') {
        where.push('t.block_hash=' + bind(exactHash), 't.ordinal=' + bind(p.ordinal));
      }
      if (p.blockHash && resource === 'transactions') where.push('t.block_hash=' + bind(exactHash));
      if (
        asOf &&
        (p.as_of_block_hash ||
          (resource !== 'block' &&
            resource !== 'transaction' &&
            resource !== 'tx' &&
            resource !== 'flow'))
      )
        where.push('b.height<=' + bind(asOf));
      const result = await list(`SELECT ${txCols},(SELECT coalesce(sum(out.amount),0)::text
        FROM saitoscan.slip out WHERE out.network=t.network AND out.block_hash=t.block_hash
        AND out.ordinal=t.ordinal AND out.direction='out' AND out.slip_type<>9 AND out.asset_id IS NULL)
        AS native_outputs,${branch} AS branch,${windowCol()} FROM ${txJoin}
        LEFT JOIN chain k ON k.height=b.height WHERE ${where.join(' AND ')} ${chronological}`);
      if ((resource === 'transaction' || resource === 'flow') && result.rows[0]) {
        // Copy just the CTE bindings. The outer page query has its own placeholders.
        const row = result.rows[0];
        const slipLimit = resource === 'flow' ? 48 : 100;
        const page = resource === 'flow' ? 0 : Number(p.slip_page || 0);
        if (!Number.isSafeInteger(page) || page < 0 || page > 100000000)
          fail(400, 'Invalid slip page');
        const inner = [
          ...atr.chainParams,
          exactHash,
          p.ordinal,
          page * slipLimit,
          (page + 1) * slipLimit
        ];
        const counts = await c.query(
          `SELECT count(*) FILTER(WHERE direction='in')::text AS input_count,
          count(*) FILTER(WHERE direction='out')::text AS output_count FROM saitoscan.slip
          WHERE network=$1 AND block_hash=$2 AND ordinal=$3`,
          [network, exactHash, p.ordinal]
        );
        Object.assign(row, counts.rows[0]);
        row.next_slip_page =
          Math.max(Number(row.input_count), Number(row.output_count)) > (page + 1) * slipLimit
            ? page + 1
            : null;
        const { rows } = await c.query(
          `${common}
          SELECT a.direction,a.position AS index,a.address,a.amount,a.slip_type,a.block_id,a.tx_ordinal,
            a.slip_index,a.utxo_key,a.asset_id,a.quantity,a.creator,a.type_name,x.block_hash AS related_block_hash,
            x.ordinal AS related_ordinal,x.position AS related_index
          FROM saitoscan.slip a LEFT JOIN LATERAL (
            SELECT x.block_hash,x.ordinal,x.position FROM saitoscan.slip x JOIN chain cx ON cx.hash=x.block_hash
            JOIN chain ca ON ca.hash=a.block_hash
            JOIN saitoscan.tx xt ON xt.network=x.network AND xt.block_hash=x.block_hash AND xt.ordinal=x.ordinal
            WHERE (a.direction<>'out' OR xt.type<>3) AND (a.direction<>'in' OR ${row.type !== 3}) AND x.network=a.network AND x.utxo_key=a.utxo_key AND x.direction<>a.direction
            AND CASE WHEN a.direction='in' THEN (cx.height,x.ordinal)<(ca.height,a.ordinal)
                     ELSE (cx.height,x.ordinal)>(ca.height,a.ordinal) END
            ORDER BY abs(cx.height-ca.height),abs(x.ordinal-a.ordinal),x.position LIMIT 1
          ) x ON true WHERE a.network=$1 AND a.block_hash=$3 AND a.ordinal=$4 AND a.position >= $5 AND a.position < $6 ORDER BY a.direction,a.position`,
          inner
        );
        for (const a of rows) {
          const field = a.direction === 'in' ? 'source' : 'spent';
          a[field + '_block_hash'] = a.related_block_hash;
          a[field + '_ordinal'] = a.related_ordinal;
          a[field + '_index'] = a.related_index;
          delete a.related_block_hash;
          delete a.related_ordinal;
          delete a.related_index;
        }
        row.inputs = rows.filter((a) => a.direction === 'in');
        row.outputs = rows.filter((a) => a.direction === 'out');
        await attachAtr(c, atr, row);
      }
      return result;
    }

    // All asset and ownership queries share the same snapshot-scoped spend relation.
    // Restrict spent matches to subsequent occurrences on this branch (ATR may reuse keys).
    const outputs = `FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
      WHERE a.network=${net} AND a.direction='out' AND a.slip_type<>9
      AND (a.amount>0 OR a.asset_id IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM saitoscan.slip i JOIN chain src ON src.hash=i.block_hash
        WHERE i.network=a.network AND i.utxo_key=a.utxo_key AND i.direction='in'
        AND (src.height,i.ordinal)>(k.height,a.ordinal))`;
    function inWindow() {
      return ` AND k.height >= ${bind(asOf)}::numeric-${bind(period)}::numeric`;
    }
    const rankedEvents = resource === 'top' && p.metric && p.metric !== 'holders';
    if (
      rankedEvents ||
      ['transfers', 'asset-activity', 'nft-transfers', 'mints'].includes(resource)
    ) {
      const predicates = ['a.network=' + net];
      if (asset) predicates.push('v.asset_id=' + bind(native(asset)));
      if (resource !== 'transfers' || rankedEvents) predicates.push("v.asset_id<>'saito'");
      if (p.from_height) predicates.push('k.height>=' + bind(p.from_height));
      if (p.to_height) predicates.push('k.height<=' + bind(p.to_height));
      // Sum by holder first. This catches ownership changes even when both the
      // input and output holder sets are the same and only quantities change.
      const events = `, moves AS (
        SELECT a.block_hash,a.ordinal,k.height,v.asset_id,a.address,t.type,t.signature,t.timestamp,
          count(*) FILTER(WHERE direction='in') AS n_in,count(*) FILTER(WHERE direction='out') AS n_out,
          coalesce(sum(v.units) FILTER(WHERE direction='in'),0) AS debit,
          coalesce(sum(v.units) FILTER(WHERE direction='out'),0) AS credit
        FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
        JOIN saitoscan.tx t USING(network,block_hash,ordinal)
        CROSS JOIN LATERAL (VALUES ('saito',CASE WHEN a.slip_type<>9 AND a.asset_id IS NULL THEN a.amount END),(a.asset_id,a.quantity)) v(asset_id,units)
        WHERE v.units>0 AND ${predicates.join(' AND ')}
        GROUP BY a.block_hash,a.ordinal,k.height,v.asset_id,a.address,t.type,t.signature,t.timestamp
      ), totals AS (
        SELECT block_hash,ordinal,height,asset_id,type,signature,timestamp,
          sum(n_in) AS inputs,sum(n_out) AS outputs,sum(credit) AS output_units,
          bool_or(credit>debit) AND bool_or(debit>credit) AS owner_changed,
          array_agg(address) AS addresses,
          coalesce(jsonb_agg(jsonb_build_object('address',address,'direction','in','amount',debit::text)
            ORDER BY address) FILTER(WHERE n_in>0),'[]'::jsonb) ||
          coalesce(jsonb_agg(jsonb_build_object('address',address,'direction','out','amount',credit::text)
            ORDER BY address) FILTER(WHERE n_out>0),'[]'::jsonb) AS participants
        FROM moves GROUP BY block_hash,ordinal,height,asset_id,type,signature,timestamp
      ), events AS (
        SELECT totals.*,CASE WHEN type=3 THEN 'ATR' WHEN type=1 THEN 'protocol payout'
          WHEN asset_id='saito' AND type IN(4,6) THEN 'issuance'
          WHEN asset_id<>'saito' AND type=8 AND inputs=0 THEN 'mint'
          WHEN outputs=0 THEN 'consumption' WHEN owner_changed THEN 'transfer'
          WHEN inputs>0 AND outputs>inputs THEN 'split' WHEN inputs>outputs THEN 'merge'
          ELSE 'self' END AS event_type FROM totals
      )`;
      if (rankedEvents) {
        if (!['transfers', 'minted', 'collections'].includes(p.metric))
          fail(400, 'Unknown NFT ranking metric');
        if (p.metric === 'collections')
          return list(
            `SELECT d.creator,d.collection,count(DISTINCT (e.block_hash,e.ordinal))::text AS transfer_count,
          count(DISTINCT e.asset_id)::text AS asset_count FROM events e JOIN (
            SELECT DISTINCT ON (a.asset_id) a.asset_id,a.creator,t.inspection->'nft'->>'collection' AS collection
            FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash JOIN saitoscan.tx t USING(network,block_hash,ordinal)
            WHERE a.network=${net} AND a.direction='out' AND a.asset_id IS NOT NULL AND t.inspection->'nft'->>'collection'<>''
            AND NOT EXISTS(SELECT 1 FROM saitoscan.slip i WHERE i.network=a.network AND i.block_hash=a.block_hash
              AND i.ordinal=a.ordinal AND i.direction='in' AND i.asset_id=a.asset_id)
            ORDER BY a.asset_id,k.height,a.ordinal) d USING(asset_id)
          WHERE e.event_type='transfer' GROUP BY d.creator,d.collection
          ORDER BY count(DISTINCT (e.block_hash,e.ordinal)) DESC,d.creator,d.collection`,
            events
          );
        const minted = p.metric === 'minted';
        const metric = minted ? 'sum(output_units)' : 'count(*)';
        return list(
          `SELECT asset_id,${metric}::text AS ${minted ? 'minted_units' : 'transfer_count'}
          FROM events WHERE event_type='${minted ? 'mint' : 'transfer'}' GROUP BY asset_id
          ORDER BY ${metric} DESC,asset_id`,
          events
        );
      }
      const filters = [];
      if (p.address) filters.push(bind(p.address) + '=ANY(addresses)');
      if (resource === 'mints') filters.push("event_type='mint'");
      if (resource === 'nft-transfers') filters.push("event_type='transfer'");
      return list(
        `SELECT block_hash,ordinal,height,signature,timestamp,type,asset_id,event_type,
        array_remove(ARRAY[event_type,CASE WHEN inputs>0 AND outputs>inputs AND event_type<>'split' THEN 'split'
          WHEN outputs>0 AND inputs>outputs AND event_type<>'merge' THEN 'merge' END],NULL) AS effects,participants
        FROM events ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}
        ORDER BY height DESC,block_hash,ordinal DESC,asset_id`,
        events
      );
    }
    if (['utxos', 'holders', 'address', 'rich-list', 'top'].includes(resource)) {
      if (resource === 'utxos' && checkpoint.present && !['all', 'outside'].includes(p.window)) {
        const filters = [];
        if (p.address) filters.push('h.address=' + bind(p.address));
        if (p.amount) filters.push('h.amount=' + bind(p.amount));
        if (p.from_height) filters.push('h.height>=' + bind(p.from_height));
        if (p.to_height) filters.push('h.height<=' + bind(p.to_height));
        if (p.slip_type != null) filters.push('h.slip_type=' + bind(p.slip_type));
        if (p.creator) filters.push('h.creator=' + bind(p.creator));
        if (asset && !isSaito(asset)) filters.push('h.asset_id=' + bind(asset));
        if (p.availability) filters.push('h.availability=' + bind(p.availability));
        // Core supplies positive native holdings even when an old block body is
        // missing. A zero-deposit custody tuple has only structural evidence.
        return list(`SELECT * FROM (
          SELECT z.block_id AS height,a.block_hash,a.ordinal,a.position AS index,z.slip_index,z.address,
            z.amount,z.slip_type,a.utxo_key,a.asset_id,a.quantity,a.creator,
            CASE WHEN left(z.address,1)='1' THEN 'script controlled' WHEN z.slip_type=8 THEN 'stake' ELSE 'public key' END AS control,
            CASE WHEN left(z.address,1)='1' OR z.slip_type=8 THEN 'conditionally locked' ELSE 'in Core UTXO snapshot' END AS availability
          FROM saitoscan.balance_slip z LEFT JOIN LATERAL (SELECT a.* FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
            WHERE a.network=z.network AND a.direction='out' AND a.address=z.address AND a.amount=z.amount
            AND a.block_id=z.block_id AND a.tx_ordinal=z.tx_ordinal AND a.slip_index=z.slip_index AND a.slip_type=z.slip_type
            ORDER BY k.height DESC,a.ordinal DESC LIMIT 1) a ON true WHERE z.network=${net} AND z.hash=${bind(tip)}
          UNION ALL SELECT k.height,a.block_hash,a.ordinal,a.position,a.slip_index,a.address,a.amount,a.slip_type,a.utxo_key,a.asset_id,
            a.quantity,a.creator,CASE WHEN a.public_key_hex LIKE '00%' THEN 'script controlled' ELSE 'public key' END,'unreconciled'
            ${outputs}${inWindow()} AND a.amount=0 AND a.asset_id IS NOT NULL
        ) h ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}
          ORDER BY h.height DESC,h.block_hash,h.ordinal DESC,h.slip_index,h.address,h.amount,h.slip_type`);
      }
      if (
        checkpoint.present &&
        (resource === 'rich-list' || (resource === 'holders' && isSaito(asset)))
      ) {
        return list(`SELECT z.address,sum(z.amount)::text AS amount,
          count(*) OVER()::text AS holder_count,sum(sum(z.amount)) OVER()::text AS total_units,
          round(100*sum(z.amount)/nullif(sum(sum(z.amount)) OVER(),0),8)::text AS percentage,
          coalesce(sum(z.amount) FILTER(WHERE z.slip_type=8),0)::text AS stake_amount,
          coalesce(sum(z.amount) FILTER(WHERE tuple.custody),0)::text AS indexed_custody_amount
          FROM saitoscan.balance_slip z LEFT JOIN LATERAL (SELECT true AS custody
            FROM saitoscan.slip a JOIN chain k ON a.block_hash=k.hash WHERE a.network=z.network
            AND a.direction='out' AND a.block_id=z.block_id AND a.tx_ordinal=z.tx_ordinal
            AND a.slip_index=z.slip_index AND a.address=z.address AND a.amount=z.amount AND a.asset_id IS NOT NULL LIMIT 1) tuple ON true
          WHERE z.network=${net} AND z.hash=${bind(tip)}
          GROUP BY z.address HAVING sum(z.amount)>0 ORDER BY sum(z.amount) DESC,
          length(ltrim(z.address,'1')),ltrim(z.address,'1') COLLATE "C"`);
      }
      const owner = resource === 'address' ? p.key : p.address;
      const where = [];
      if (owner) where.push('a.address=' + bind(owner));
      if (resource === 'top') where.push('a.asset_id IS NOT NULL');
      if (resource === 'holders' && !isSaito(asset)) where.push('a.asset_id=' + bind(asset));
      if (resource === 'utxos' && asset && !isSaito(asset)) where.push('a.asset_id=' + bind(asset));
      if (p.amount !== undefined) where.push('a.amount=' + bind(p.amount));
      if (p.from_height) where.push('k.height>=' + bind(p.from_height));
      if (p.to_height) where.push('k.height<=' + bind(p.to_height));
      if (p.creator) where.push('a.creator=' + bind(p.creator));
      if (p.slip_type !== undefined) where.push('a.slip_type=' + bind(p.slip_type));
      const selected =
        outputs +
        (resource === 'utxos' && ['all', 'outside'].includes(p.window) ? '' : inWindow()) +
        where.map((t) => ' AND ' + t).join('');
      if (resource === 'utxos') {
        if (p.window && !['inside', 'outside', 'all'].includes(p.window))
          fail(400, 'Unknown genesis window');
        if (!p.window || p.window === 'inside') {
          return list(`SELECT a.block_hash,a.ordinal,a.position AS index,a.address,a.amount,a.utxo_key,
            a.slip_type,a.asset_id,a.quantity,k.height,
            CASE WHEN a.public_key_hex LIKE '00%' THEN 'script controlled' WHEN a.slip_type=8 THEN 'stake'
              ELSE 'public key' END AS control,'unreconciled' AS availability ${selected}
            ${p.availability ? "AND 'unreconciled'=" + bind(p.availability) : ''}
            ORDER BY k.height DESC,a.block_hash,a.ordinal DESC,a.position`);
        }
        // Historical output inventory includes spent occurrences. Exact lifecycle and
        // spend links are available on the individual output view.
        return list(`SELECT a.block_hash,a.ordinal,a.position AS index,a.address,a.amount,a.utxo_key,
          a.slip_type,a.asset_id,a.quantity,k.height,(k.height<${bind(asOf)}::numeric-${bind(period)}::numeric) AS off_chain
          FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash WHERE a.network=${net} AND a.direction='out'
          AND (a.amount>0 OR a.asset_id IS NOT NULL) AND a.slip_type<>9 ${where.map((w) => ' AND ' + w).join('')}
          ${p.window === 'outside' ? 'AND k.height<' + bind(asOf) + '::numeric-' + bind(period) + '::numeric' : ''}
          ORDER BY k.height DESC,a.block_hash,a.ordinal DESC,a.position`);
      }
      if (resource === 'top')
        return list(`SELECT a.asset_id,min(a.type_name) AS type_name,count(DISTINCT a.address)::text AS holders,
        sum(a.quantity)::text AS quantity ${selected} GROUP BY a.asset_id ORDER BY count(DISTINCT a.address) DESC,a.asset_id`);
      if (resource === 'address' && checkpoint.present)
        return list(`SELECT * FROM (SELECT a.address,a.asset_id,sum(a.quantity)::text AS amount
          ${selected} AND a.asset_id IS NOT NULL GROUP BY a.address,a.asset_id UNION ALL
          SELECT address,'saito',sum(amount)::text FROM saitoscan.balance_slip WHERE network=${net}
          AND hash=${bind(tip)} AND address=${bind(p.key)} GROUP BY address) balances
          ORDER BY (asset_id='saito') DESC,asset_id`);
      if (resource === 'address')
        return list(`SELECT address,asset_id,sum(units)::text AS amount FROM (
        SELECT a.address,v.asset_id,v.units ${selected.replace(
          'WHERE a.network',
          `CROSS JOIN LATERAL (VALUES
          ('saito',a.amount),(a.asset_id,a.quantity)) v(asset_id,units) WHERE v.units>0 AND a.network`
        )}
        ) totals GROUP BY address,asset_id ORDER BY (asset_id='saito') DESC,asset_id`);
      const quantity = resource === 'rich-list' || isSaito(asset) ? 'a.amount' : 'a.quantity';
      return list(`SELECT a.address,sum(${quantity})::text AS amount,count(*) OVER()::text AS holder_count,
        sum(sum(${quantity})) OVER()::text AS indexed_units,
        round(100*sum(${quantity})/nullif(sum(sum(${quantity})) OVER(),0),8)::text AS indexed_share_percent,
        NULL::numeric AS percentage ${selected} GROUP BY a.address
        HAVING sum(${quantity})>0 ORDER BY sum(${quantity}) DESC,min(a.public_key_hex)`);
    }

    if (resource === 'nft-versions') {
      return list(`SELECT DISTINCT k.height,a.block_hash,a.ordinal,t.inspection FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
        JOIN saitoscan.tx t USING(network,block_hash,ordinal) WHERE a.network=${net} AND a.asset_id=${bind(asset)}
        AND t.inspection IS NOT NULL ORDER BY k.height DESC,a.block_hash,a.ordinal DESC`);
    }
    if (['tokens', 'nfts', 'nft', 'token'].includes(resource)) {
      const where = asset ? ' AND a.asset_id=' + bind(asset) : '';
      const typeFilter = resource === 'tokens' ? " AND lower(a.type_name)='token'" : '';
      return list(`SELECT DISTINCT ON(a.asset_id) a.asset_id,a.type_name,a.creator,t.inspection->'nft' AS inspection,
        a.block_hash,a.ordinal FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
        JOIN saitoscan.tx t USING(network,block_hash,ordinal)
        WHERE a.network=${net} AND a.direction='out' AND a.asset_id IS NOT NULL${where}${typeFilter}
        ORDER BY a.asset_id,(t.inspection->'nft' IS NOT NULL) DESC,k.height DESC,a.ordinal DESC`);
    }

    if (resource === 'output' || resource === 'utxo') {
      const where =
        resource === 'utxo'
          ? 'a.utxo_key=' + bind(p.key)
          : 'a.block_hash=' +
            bind(exactHash) +
            ' AND a.ordinal=' +
            bind(p.ordinal) +
            ' AND a.position=' +
            bind(p.index);
      const snapshot = bind(tip);
      return list(`SELECT a.block_hash,a.ordinal,a.position AS index,a.address,a.amount,a.utxo_key,a.asset_id,a.quantity,
        a.slip_type,b.height,${branch} AS branch,${windowCol()},
        i.block_hash AS spent_block_hash,i.ordinal AS spent_ordinal,i.position AS spent_index,
        CASE WHEN i.type=3 THEN 'superseded by ATR' WHEN i.ordinal IS NOT NULL THEN 'consumed'
          WHEN bal.present THEN 'unconsumed' ELSE 'unresolved' END AS lifecycle,
        CASE WHEN a.public_key_hex LIKE '00%' THEN 'script controlled' WHEN a.slip_type=8 THEN 'stake'
          ELSE 'public key' END AS control,
        CASE WHEN i.ordinal IS NOT NULL THEN 'unavailable' WHEN bal.present AND (a.public_key_hex LIKE '00%' OR a.slip_type=8)
          THEN 'conditionally locked' WHEN bal.present THEN 'in Core UTXO snapshot' ELSE 'unknown' END AS availability
        FROM saitoscan.slip a JOIN saitoscan.block b ON b.network=a.network AND b.hash=a.block_hash
        LEFT JOIN chain k ON k.height=b.height
        LEFT JOIN LATERAL (SELECT i.block_hash,i.ordinal,i.position,t.type FROM saitoscan.slip i
          JOIN saitoscan.tx t USING(network,block_hash,ordinal) JOIN chain ci ON ci.hash=i.block_hash
          WHERE k.hash=a.block_hash AND i.network=a.network AND i.utxo_key=a.utxo_key AND i.direction='in' AND t.type<>3
          AND (ci.height,i.ordinal)>(k.height,a.ordinal) ORDER BY ci.height,i.ordinal,i.position LIMIT 1) i ON true
        LEFT JOIN LATERAL (SELECT true AS present FROM saitoscan.balance_slip z WHERE k.hash=a.block_hash
          AND z.network=a.network AND z.hash=${snapshot} AND z.address=a.address AND z.amount=a.amount
          AND z.slip_type=a.slip_type AND z.block_id=a.block_id AND z.tx_ordinal=a.tx_ordinal AND z.slip_index=a.slip_index LIMIT 1) bal ON true
        WHERE a.network=${net} AND a.direction='out' AND ${where} ORDER BY b.height DESC,a.block_hash,a.ordinal,a.position`);
    }
    if (resource === 'script') {
      const selector = bind(p.address);
      return list(`SELECT DISTINCT ON (address) address,hash,inspection,block_hash,ordinal FROM (
        SELECT a.address,substring(a.public_key_hex FROM 3) AS hash,NULL::jsonb AS inspection,
          a.block_hash,a.ordinal,k.height FROM saitoscan.slip a JOIN chain k ON k.hash=a.block_hash
          WHERE a.network=${net} AND a.public_key_hex LIKE '00%' AND a.slip_type<>9 AND
          (a.address=${selector} OR substring(a.public_key_hex FROM 3)=lower(${selector}))
        UNION ALL SELECT j->>'address',j->>'hash',j,t.block_hash,t.ordinal,k.height
          FROM saitoscan.tx t JOIN chain k ON k.hash=t.block_hash CROSS JOIN LATERAL jsonb_array_elements(t.inspection->'scripts') j
          WHERE t.network=${net} AND t.inspection IS NOT NULL AND
          (j->>'address'=${selector} OR j->>'hash'=lower(${selector}))) records
        ORDER BY address,(inspection IS NOT NULL) DESC,height DESC,block_hash,ordinal DESC`);
    }
    if (resource === 'search') {
      const q = String(p.q || '').trim();
      if (!q || q.length > 256) return { ...envelope, rows: [] };
      const term = bind(q);
      return list(`SELECT 'block' AS kind,b.hash,NULL::text AS block_hash,NULL::numeric AS ordinal,NULL::text AS address,
          NULL::text AS asset_id,NULL::integer AS index FROM saitoscan.block b WHERE b.network=${net} AND
          (b.hash=lower(${term}) OR b.height=CASE WHEN ${term} ~ '^[0-9]{1,20}$' THEN ${term}::numeric END)
        UNION ALL SELECT 'transaction',NULL,t.block_hash,t.ordinal,NULL,NULL,NULL FROM saitoscan.tx t
          WHERE t.network=${net} AND t.signature=lower(${term})
        UNION SELECT CASE WHEN s.public_key_hex LIKE '00%' THEN 'script' ELSE 'address' END,NULL,NULL,NULL,s.address,NULL,NULL
          FROM saitoscan.slip s WHERE s.network=${net} AND s.address=${term}
        UNION SELECT 'asset',NULL,NULL,NULL,NULL,a.asset_id,NULL FROM saitoscan.slip a
          JOIN saitoscan.tx t USING(network,block_hash,ordinal)
          WHERE a.network=${net} AND a.asset_id IS NOT NULL AND (a.asset_id=lower(${term}) OR a.type_name=${term}
          OR lower(t.inspection->'nft'->>'ticker')=lower(${term}) OR lower(t.inspection->'nft'->>'title')=lower(${term}))
        UNION SELECT 'script',NULL,NULL,NULL,j->>'address',NULL,NULL FROM saitoscan.tx t
          CROSS JOIN LATERAL jsonb_array_elements(t.inspection->'scripts') j
          WHERE t.network=${net} AND t.inspection IS NOT NULL AND (j->>'hash'=lower(${term}) OR j->'opcodes' ? upper(${term}))
        UNION SELECT 'asset',NULL,NULL,NULL,NULL,a.asset_id,NULL FROM saitoscan.tx t
          JOIN saitoscan.slip a USING(network,block_hash,ordinal) CROSS JOIN LATERAL jsonb_array_elements(t.inspection->'nft'->'content') f
          WHERE a.asset_id IS NOT NULL AND t.network=${net} AND t.inspection IS NOT NULL AND f->>'digest'=lower(${term})
        UNION ALL SELECT 'output',NULL,s.block_hash,s.ordinal,NULL,NULL,s.position FROM saitoscan.slip s
          WHERE s.network=${net} AND s.utxo_key=lower(${term}) AND s.direction='out'
        ORDER BY kind,hash,block_hash,ordinal,address,asset_id,index`);
    }
    fail(404, 'Unknown Scan resource');
  }, true);
}
module.exports = { readExplorer };
