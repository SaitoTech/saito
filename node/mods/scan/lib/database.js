const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { readExplorer } = require('./database-read');

const ZERO = '0'.repeat(64);
const HASH = /^[a-f0-9]{64}$/;
const UINT = /^(0|[1-9][0-9]*)$/;
const MAX = 18446744073709551615n;

function uint(value) {
  const s = String(value);
  if (
    (typeof value === 'number' && !Number.isSafeInteger(value)) ||
    !UINT.test(s) ||
    BigInt(s) > MAX
  )
    throw new Error('Expected an exact unsigned 64-bit integer');
  return s;
}

function nftCustodies(slips, type) {
  const result = new Map();
  if (![3, 8].includes(type)) return result;
  for (let i = 0; i + 2 < slips.length; i++) {
    const [qty, custody, identity] = slips.slice(i, i + 3);
    if (qty.slip_type !== 9 || identity.slip_type !== 9 || ![0, 1].includes(custody.slip_type))
      continue;
    if (BigInt(qty.amount) > 0n && BigInt(identity.amount) === 0n) {
      const hex = identity.public_key_hex;
      result.set(i + 1, {
        asset_id: hex,
        quantity: uint(qty.amount),
        creator: qty.address,
        type_name: Buffer.from(hex, 'hex').subarray(17).toString('utf8').replace(/\0/g, '')
      });
    }
    i += 2;
  }
  return result;
}

const TX_FIELDS =
  'ordinal numeric, position integer, signature text, type integer, timestamp numeric, size_bytes bigint, fee numeric, hops jsonb, inspection jsonb';
const SLIP_FIELDS =
  'ordinal numeric, direction text, position integer, address text, public_key_hex text, amount numeric, block_id numeric, tx_ordinal numeric, slip_index integer, slip_type integer, utxo_key text, asset_id text, quantity numeric, creator text, type_name text';

async function insertRows(client, table, fields, network, hash, rows) {
  for (let i = 0; i < rows.length; i += 1000) {
    await client.query(
      `INSERT INTO saitoscan.${table}
      SELECT $1,$2,r.* FROM jsonb_to_recordset($3::jsonb) AS r(${fields})`,
      [network, hash, JSON.stringify(rows.slice(i, i + 1000))]
    );
  }
}

class ScanDatabase {
  constructor(pool, network) {
    if (!network || typeof network !== 'string')
      throw new Error('Scan requires a network incarnation');
    this.pool = pool;
    this.network = network;
  }

  async transaction(fn, readOnly = false) {
    const c = await this.pool.connect();
    try {
      await c.query(readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
      await c.query("SET LOCAL lock_timeout='2s'");
      await c.query(
        readOnly ? "SET LOCAL statement_timeout='15s'" : "SET LOCAL statement_timeout='60s'"
      );
      const result = await fn(c);
      await c.query('COMMIT');
      return result;
    } catch (err) {
      await c.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      c.release();
    }
  }

  async initialize() {
    await this.transaction(async (c) => {
      await c.query("SELECT pg_advisory_xact_lock(hashtext('saitoscan:migrate'))");
      const { rows } = await c.query("SELECT to_regclass('saitoscan.migration') AS found");
      const version = rows[0].found
        ? (await c.query('SELECT max(version) AS version FROM saitoscan.migration')).rows[0].version
        : 0;
      const migrations = [
        '001-index.sql',
        '002-evidence.sql',
        '003-balances.sql',
        '004-import-failures.sql',
        '005-atr.sql',
        '006-published-anchors.sql'
      ];
      for (const file of migrations.slice(version)) {
        await c.query(fs.readFileSync(path.join(__dirname, '../sql', file), 'utf8'));
      }
      await this.checkVersion(c);
      await c.query('INSERT INTO saitoscan.network(network) VALUES($1) ON CONFLICT DO NOTHING', [
        this.network
      ]);
    });
  }

  async checkVersion(c) {
    const { rows } = await c.query('SELECT max(version) AS version FROM saitoscan.migration');
    if (rows[0].version !== 6) throw new Error('Incompatible Scan database schema');
  }

  async checkSchema() {
    await this.checkVersion(this.pool);
    const { rowCount } = await this.pool.query('SELECT 1 FROM saitoscan.network WHERE network=$1', [
      this.network
    ]);
    if (!rowCount)
      throw new Error('Unknown Scan network incarnation; initialize the Scan module first');
  }

  async fileSeen({ path, digest, version }) {
    const result = await this.pool.query(
      'SELECT 1 FROM saitoscan.file WHERE network=$1 AND path=$2 AND digest=$3 AND version=$4',
      [this.network, path, digest, String(version)]
    );
    return result.rowCount > 0;
  }

  async putBlock(b, file = {}) {
    if (![b.hash, b.parent_hash, b.merkle_root].every((h) => HASH.test(h)))
      throw new Error('Invalid block hash');
    if (b.body_available && b.transactions.length !== Number(b.tx_count))
      throw new Error('Inconsistent transaction count');
    const digest = b.body_digest || file.digest || null;
    const vals = [
      this.network,
      b.hash,
      uint(b.height),
      b.parent_hash,
      b.creator,
      uint(b.timestamp),
      b.merkle_root,
      b.size_bytes,
      b.body_available,
      b.tx_count,
      b.body_available ? digest : null
    ];
    return this.transaction(async (c) => {
      const inserted = !!(
        await c.query(
          `INSERT INTO saitoscan.block VALUES
        ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT DO NOTHING`,
          vals
        )
      ).rowCount;
      let upgraded = false;
      if (!inserted) {
        const {
          rows: [old]
        } = await c.query(
          'SELECT * FROM saitoscan.block WHERE network=$1 AND hash=$2 FOR UPDATE',
          vals.slice(0, 2)
        );
        if (
          old.height !== String(b.height) ||
          old.parent_hash !== b.parent_hash ||
          old.creator !== b.creator ||
          old.timestamp !== String(b.timestamp) ||
          old.merkle_root !== b.merkle_root ||
          (b.body_available &&
            old.body_available &&
            (String(old.tx_count) !== String(b.tx_count) ||
              (digest && old.body_digest && old.body_digest !== digest)))
        ) {
          const error = new Error('Conflicting block facts for hash ' + b.hash);
          error.code = 'SCAN_CONFLICT';
          throw error;
        }
        upgraded = b.body_available && !old.body_available;
        if (upgraded)
          await c.query(
            'UPDATE saitoscan.block SET body_available=true, tx_count=$3,size_bytes=$4,body_digest=$5 WHERE network=$1 AND hash=$2',
            [this.network, b.hash, b.tx_count, b.size_bytes, digest]
          );
      }
      if ((inserted || upgraded) && b.body_available) {
        const headers = [],
          slips = [];
        for (const tx of b.transactions) {
          const ordinal = uint(tx.ordinal);
          headers.push({
            ordinal,
            position: tx.position,
            signature: tx.signature,
            type: tx.type,
            timestamp: uint(tx.timestamp),
            size_bytes: tx.size_bytes,
            fee: tx.fee == null ? null : uint(tx.fee),
            hops: tx.hops || [],
            inspection: tx.inspection || null
          });
          for (const [direction, list] of [
            ['in', tx.inputs],
            ['out', tx.outputs]
          ]) {
            const assets = nftCustodies(list, tx.type);
            for (const [position, slip] of list.entries()) {
              slips.push({
                ...slip,
                ordinal,
                direction,
                position,
                amount: uint(slip.amount),
                block_id: uint(slip.block_id),
                tx_ordinal: uint(slip.tx_ordinal),
                ...assets.get(position)
              });
            }
          }
        }
        await insertRows(c, 'tx', TX_FIELDS, this.network, b.hash, headers);
        await insertRows(c, 'slip', SLIP_FIELDS, this.network, b.hash, slips);
      }
      if (inserted || upgraded) {
        // A reader may already be paging through an observed fork or header.
        // Change its public revision in the same transaction as the new facts.
        await c.query(
          'UPDATE saitoscan.network SET fact_revision=fact_revision+1 WHERE network=$1',
          [this.network]
        );
        if (upgraded)
          await c.query(
            `UPDATE saitoscan.network SET body_gaps=body_gaps-1 WHERE network=$1
          AND EXISTS(SELECT 1 FROM saitoscan.canonical WHERE network=$1 AND hash=$2)`,
            [this.network, b.hash]
          );
      }
      if (file.path)
        await c.query(
          `INSERT INTO saitoscan.file VALUES($1,$2,$3,$4,$5) ON CONFLICT(network,path)
        DO UPDATE SET digest=EXCLUDED.digest,version=EXCLUDED.version,hash=EXCLUDED.hash`,
          [this.network, file.path, file.digest, String(file.version), b.hash]
        );
      return { inserted, upgraded };
    });
  }

  async startRun(source) {
    const id = randomUUID();
    await this.pool.query(
      "INSERT INTO saitoscan.run(network,id,source,phase,counters) VALUES($1,$2,$3,'starting','{}')",
      [this.network, id, source]
    );
    return id;
  }
  async saveRun(id, phase, counters) {
    await this.pool.query(
      'UPDATE saitoscan.run SET phase=$3,counters=$4,updated_at=now() WHERE network=$1 AND id=$2',
      [this.network, id, phase, JSON.stringify(counters)]
    );
  }
  async recordFileFailure(id, file, reason) {
    await this.pool.query(
      `INSERT INTO saitoscan.file_failure(network,run_id,path,digest,version,reason)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(network,run_id,path) DO UPDATE SET digest=EXCLUDED.digest,
      reason=EXCLUDED.reason,version=EXCLUDED.version,detected_at=now()`,
      [
        this.network,
        id,
        file.path,
        file.digest || null,
        String(file.version),
        String(reason).slice(0, 500)
      ]
    );
  }

  async status(id) {
    return this.transaction(async (c) => {
      const {
        rows: [state]
      } = await c.query('SELECT * FROM saitoscan.network WHERE network=$1', [this.network]);
      const {
        rows: [run]
      } = await c.query(
        `SELECT id,phase,counters,started_at,updated_at FROM saitoscan.run
        WHERE network=$1 ${id ? 'AND id=$2' : ''} ORDER BY started_at DESC LIMIT 1`,
        id ? [this.network, id] : [this.network]
      );
      const failures =
        id && run
          ? (
              await c.query(
                `SELECT path,digest,version,reason,detected_at
        FROM saitoscan.file_failure WHERE network=$1 AND run_id=$2 ORDER BY path LIMIT 100`,
                [this.network, id]
              )
            ).rows
          : [];
      return { ...state, run: run || null, ...(id ? { failures } : {}) };
    }, true);
  }

  async observeTip({ hash, height, genesis_period }) {
    if (!HASH.test(hash) || hash === ZERO) throw new Error('Invalid Core tip');
    await this.pool.query(
      `UPDATE saitoscan.network SET observed_hash=$2,observed_height=$3,observed_period=$4,
      changed_at=now() WHERE network=$1 AND (observed_hash,observed_height,observed_period)
      IS DISTINCT FROM ($2,$3,$4)`,
      [this.network, hash, uint(height), genesis_period == null ? null : uint(genesis_period)]
    );
  }

  async verify({ onProgress, signal, summarize = false } = {}) {
    let progress;
    do {
      if (signal?.aborted) return { ...progress, complete: false, interrupted: true };
      progress = await this.transaction((c) => this.verifyBatch(c));
      if (onProgress) await onProgress(progress);
    } while (progress.more);
    if (summarize && progress.published) {
      const counts = await this.pool.query(
        `WITH RECURSIVE forks(height,hash) AS (
        SELECT b.height,b.hash FROM saitoscan.canonical k JOIN saitoscan.block b
          ON b.network=k.network AND b.parent_hash=k.hash AND b.height=k.height+1
          WHERE k.network=$1 AND b.height<=$3 AND NOT EXISTS
          (SELECT 1 FROM saitoscan.canonical cb WHERE cb.network=$1 AND cb.hash=b.hash)
        UNION ALL SELECT b.height,b.hash FROM forks f JOIN saitoscan.block b
          ON b.network=$1 AND b.parent_hash=f.hash AND b.height=f.height+1 WHERE b.height<=$3
      ), tally AS (SELECT (SELECT count(*) FROM forks) AS competing,
        (SELECT count(*) FROM saitoscan.block WHERE network=$1) AS files)
      SELECT (published_height-oldest_height+1)::text AS longest_chain,competing::text,
        (files-competing-(published_height-oldest_height+1))::text AS unknown
      FROM saitoscan.network,tally WHERE network=$1 AND published_hash=$2 AND revision=$4`,
        [this.network, progress.anchor, progress.tip_height, progress.revision]
      );
      Object.assign(progress, counts.rows[0]);
    }
    return progress;
  }

  async verifyBatch(c) {
    const n = this.network;
    // One verifier per network per batch. Live fact writers never take this lock.
    await c.query("SELECT pg_advisory_xact_lock(hashtext('scan_walk'),hashtext($1))", [n]);
    const {
      rows: [s]
    } = await c.query('SELECT * FROM saitoscan.network WHERE network=$1', [n]);
    if (!s.observed_hash) return { complete: false, reason: 'waiting for Core tip' };
    let {
      rows: [w]
    } = await c.query('SELECT * FROM saitoscan.walk WHERE network=$1', [n]);
    if (w && w.base_revision === s.revision && w.anchor !== s.observed_hash) {
      // Keep a long interrupted walk when Core has simply extended its tip.
      // Bound the probe so a genuine reorg cannot monopolize this transaction.
      const extension = await c.query(
        `WITH RECURSIVE tail AS (
        SELECT hash,parent_hash,height,1 AS depth FROM saitoscan.block
          WHERE network=$1 AND hash=$2 AND height=$3
        UNION ALL SELECT b.hash,b.parent_hash,b.height,t.depth+1 FROM tail t JOIN saitoscan.block b
          ON b.network=$1 AND b.hash=t.parent_hash AND b.height=t.height-1
          WHERE t.hash<>$4 AND t.depth<256)
        SELECT * FROM tail ORDER BY depth`,
        [n, s.observed_hash, s.observed_height, w.anchor]
      );
      if (extension.rows.at(-1)?.hash === w.anchor) {
        await c.query(
          `INSERT INTO saitoscan.walk_member SELECT $1, r.height,r.hash
          FROM jsonb_to_recordset($2) AS r(height numeric,hash text) ON CONFLICT DO NOTHING`,
          [n, JSON.stringify(extension.rows.slice(0, -1))]
        );
        await c.query('UPDATE saitoscan.walk SET anchor=$2 WHERE network=$1', [n, s.observed_hash]);
        w.anchor = s.observed_hash;
      }
    }
    if (!w || w.anchor !== s.observed_hash || w.base_revision !== s.revision) {
      if (w) await c.query('DELETE FROM saitoscan.walk WHERE network=$1', [n]);
      const result = await c.query(
        `INSERT INTO saitoscan.walk(network,anchor,base_revision,next_hash,next_height)
        VALUES ($1,$2,$3,$2,$4) RETURNING *`,
        [n, s.observed_hash, s.revision, s.observed_height]
      );
      w = result.rows[0];
    }
    const { rows: pathRows } = await c.query(
      `WITH RECURSIVE ancestors AS (
       SELECT b.hash,b.parent_hash,b.height, k.hash IS NOT NULL AS shared,1 AS depth
       FROM saitoscan.block b LEFT JOIN saitoscan.canonical k ON k.network=b.network AND k.hash=b.hash
       WHERE b.network=$1 AND b.hash=$2 AND b.height=$3
       UNION ALL
       SELECT b.hash,b.parent_hash,b.height,k.hash IS NOT NULL,a.depth+1 FROM ancestors a
       JOIN saitoscan.block b ON b.network=$1 AND b.hash=a.parent_hash AND b.height=a.height-1
       LEFT JOIN saitoscan.canonical k ON k.network=b.network AND k.hash=b.hash
       WHERE a.depth < 256 AND NOT a.shared AND a.height>1
     ) SELECT * FROM ancestors ORDER BY depth`,
      [n, w.next_hash, w.next_height]
    );
    const last = pathRows.at(-1);
    const added = pathRows.filter((r) => !r.shared);
    if (added.length)
      await c.query(
        `INSERT INTO saitoscan.walk_member
      SELECT $1,r.height,r.hash FROM jsonb_to_recordset($2) AS r(height numeric,hash text)
      ON CONFLICT DO NOTHING`,
        [n, JSON.stringify(added)]
      );
    let next = last ? last.parent_hash : w.next_hash;
    let height = last ? BigInt(last.height) - 1n : BigInt(w.next_height);
    let shared = w.shared_height;
    let more = added.length === 256;
    if (last?.shared) {
      shared = last.height;
      next = s.missing_parent;
      height = BigInt(s.oldest_height) - 1n;
      more = !!next && height > 0n;
    }
    // Genesis requires a zero parent. Keep malformed terminal evidence unpublished.
    if (height === 0n && next && next !== ZERO)
      return { complete: false, reason: 'unexpected genesis parent', anchor: w.anchor };
    const progress = {
      anchor: w.anchor,
      tip_height: s.observed_height,
      current_height: height.toString(),
      next_parent_hash: height > 0n ? next : null
    };
    if (more && height > 0n) {
      await c.query(
        'UPDATE saitoscan.walk SET next_hash=$2,next_height=$3,shared_height=$4 WHERE network=$1',
        [n, next, height.toString(), shared]
      );
      return { ...progress, more: true };
    }
    // Check the anchor again while locking only for the final publication.
    const {
      rows: [current]
    } = await c.query('SELECT * FROM saitoscan.network WHERE network=$1 FOR UPDATE', [n]);
    if (current.observed_hash !== w.anchor || current.revision !== w.base_revision)
      return { ...progress, more: true };
    const {
      rows: [stats]
    } = await c.query(
      'SELECT count(*)::integer AS added,min(height) AS low FROM saitoscan.walk_member WHERE network=$1',
      [n]
    );
    if (!stats.added && !shared)
      return { ...progress, complete: false, reason: 'tip header unavailable' };
    const missing = height > 0n ? next : null;
    const low =
      shared && (stats.low == null || BigInt(s.oldest_height) < BigInt(stats.low))
        ? s.oldest_height
        : stats.low;
    const changed =
      stats.added ||
      s.published_hash !== w.anchor ||
      s.published_period !== current.observed_period;
    if (changed) {
      const {
        rows: [genesis]
      } = await c.query('SELECT hash FROM saitoscan.walk_member WHERE network=$1 AND height=1', [
        n
      ]);
      if (genesis && current.genesis_hash && genesis.hash !== current.genesis_hash) {
        return {
          ...progress,
          complete: false,
          reason: 'Genesis mismatch; select a separate network incarnation'
        };
      }
      const {
        rows: [adjust]
      } = await c.query(
        `SELECT (
        SELECT count(*) FROM saitoscan.walk_member w JOIN saitoscan.block b USING(network,hash)
        WHERE w.network=$1 AND NOT b.body_available) - (
        SELECT count(*) FROM saitoscan.canonical k JOIN saitoscan.block b USING(network,hash)
        WHERE k.network=$1 AND ($2::numeric IS NULL OR k.height>$2) AND NOT b.body_available) AS delta`,
        [n, shared]
      );
      await c.query(
        'DELETE FROM saitoscan.canonical WHERE network=$1 AND ($2::numeric IS NULL OR height>$2)',
        [n, shared]
      );
      await c.query(
        'INSERT INTO saitoscan.canonical SELECT * FROM saitoscan.walk_member WHERE network=$1 ON CONFLICT DO NOTHING',
        [n]
      );
      await c.query(
        `UPDATE saitoscan.network SET published_hash=observed_hash,published_height=observed_height,
        published_period=observed_period,revision=revision+1,oldest_height=$2,missing_parent=$3,body_gaps=body_gaps+$4,
        genesis_hash=coalesce(genesis_hash,$5) WHERE network=$1`,
        [n, low, missing, adjust.delta, genesis?.hash || null]
      );
      await c.query(
        `INSERT INTO saitoscan.published_anchor(network,revision,hash,height,genesis_period,oldest_height,missing_parent)
        SELECT network,revision,published_hash,published_height,published_period,oldest_height,missing_parent
        FROM saitoscan.network WHERE network=$1`,
        [n]
      );
    }
    await c.query('DELETE FROM saitoscan.walk WHERE network=$1', [n]);
    const {
      rows: [quality]
    } = await c.query(
      `SELECT (published_height-oldest_height+1)::text AS headers,
      body_gaps::text AS body_gaps FROM saitoscan.network WHERE network=$1`,
      [n]
    );
    return {
      ...progress,
      ...quality,
      oldest_height: low,
      published: true,
      more: false,
      complete: !missing && quality.body_gaps === '0',
      revision: (BigInt(s.revision) + (changed ? 1n : 0n)).toString()
    };
  }

  read(resource, params = {}) {
    return readExplorer(this, resource, params);
  }
}

module.exports = { ScanDatabase };
