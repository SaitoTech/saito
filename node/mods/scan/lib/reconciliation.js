const KEY = /^[1-9A-HJ-NP-Za-km-z]{32,50}$/;
const UINT = /^\d{1,20}$/;

// This is Core's unfiltered positive, non-Bound balance snapshot. Zero-deposit
// NFTs and the conditions on a script lock require separate evidence.
async function captureBalances(store, tip, getSnapshot) {
  const ids = [store.network, tip.hash];
  if (
    (
      await store.pool.query(
        'SELECT 1 FROM saitoscan.balance_checkpoint WHERE network=$1 AND hash=$2',
        ids
      )
    ).rowCount
  )
    return true;
  const snapshot = await getSnapshot();
  if (!snapshot) return false;
  const filename = snapshot.file_name;
  const name = /^(\d+)-(\d+)-([a-f0-9]{64})\.snap$/i.exec(filename);
  if (!name || name[2] !== String(tip.height) || name[3].toLowerCase() !== tip.hash) return false;
  const rows = snapshot.rows;
  if (!Array.isArray(rows)) throw new Error('Invalid Core balance snapshot');
  await store.transaction(async (client) => {
    const claim = await client.query(
      `INSERT INTO saitoscan.balance_checkpoint(network,hash,height)
      SELECT network,hash,height FROM saitoscan.block WHERE network=$1 AND hash=$2 AND height=$3::numeric
      ON CONFLICT DO NOTHING`,
      [...ids, tip.height]
    );
    if (!claim.rowCount) return;
    for (let i = 0; i < rows.length; i += 2000) {
      const batch = rows.slice(i, i + 2000).map((row) => {
        const parts = row.trim().split(/\s+/);
        const [address, block_id, tx_ordinal, slip_index, amount, slip_type] = parts;
        if (
          parts.length !== 6 ||
          !KEY.test(address) ||
          !parts.slice(1).every((v) => UINT.test(v)) ||
          Number(slip_index) > 255 ||
          Number(slip_type) > 255 ||
          Number(slip_type) === 9
        ) {
          throw new Error('Malformed entry in Core balance snapshot');
        }
        return { address, block_id, tx_ordinal, slip_index, amount, slip_type };
      });
      await client.query(
        `INSERT INTO saitoscan.balance_slip SELECT $1,$2,r.*
        FROM jsonb_to_recordset($3::jsonb) AS r(address text,block_id numeric,tx_ordinal numeric,
        slip_index smallint,amount numeric,slip_type smallint)`,
        [...ids, JSON.stringify(batch)]
      );
    }
    await client.query(
      'UPDATE saitoscan.network SET fact_revision=fact_revision+1 WHERE network=$1',
      [store.network]
    );
  });
  return true;
}

module.exports = { captureBalances };
