// Keep all eight decimal places, including when a balance exceeds Number.MAX_SAFE_INTEGER.
function decimalSaito(nolan) {
  const number = BigInt(nolan);
  const digits = (number < 0n ? -number : number).toString().padStart(9, '0');
  return (number < 0n ? '-' : '') + digits.slice(0, -8) + '.' + digits.slice(-8);
}

function nolanFromSaito(value) {
  const match = /^(\d{1,12})(?:\.(\d{1,8}))?$/.exec(value);
  return match ? BigInt(match[1] + (match[2] || '').padEnd(8, '0')).toString() : null;
}

function nativeAsset(asset) {
  return !asset || ['saito', 'native'].includes(String(asset).toLowerCase());
}

// Storage and the v1 API retain integer Nolan. HTML and CSV use dimensioned fields.
// An asset holding/transfer quantity and the SAITO deposit on its custody slip are distinct.
function presentRow(record, kind, asset, keepRaw) {
  const row = { ...record };
  if (Object.hasOwn(row, 'off_chain')) {
    row.on_chain = row.off_chain == null ? null : !row.off_chain;
    if (!keepRaw) delete row.off_chain;
  }
  if (!keepRaw && Object.hasOwn(row, 'lc')) delete row.branch;
  const inUnits =
    ['address', 'holders', 'participant'].includes(kind) && !nativeAsset(row.asset_id || asset);
  for (const name of [
    'amount',
    'fee',
    'fees',
    'total_inputs',
    'total_outputs',
    'native_outputs',
    'stake_amount',
    'indexed_custody_amount',
    'indexed_units',
    'total_units'
  ]) {
    if (!Object.hasOwn(row, name)) continue;
    const value = row[name];
    if (inUnits && ['indexed_units', 'total_units'].includes(name)) continue;
    if (name === 'amount' && Number(row.slip_type) === 9) {
      row.bound_units = value;
    } else if (name === 'amount' && inUnits) {
      row.quantity = value;
    } else {
      const deposit =
        name === 'amount' &&
        row.asset_id &&
        ['slip', 'utxo', 'utxos', 'output', 'atr-member'].includes(kind);
      const key = deposit ? 'deposit_saito' : name.replace(/_units$/, '') + '_saito';
      row[key] = value == null ? null : decimalSaito(value);
    }
    if (!keepRaw) delete row[name];
  }
  if (!row.asset_id && ('slip_type' in row || kind === 'atr-member')) {
    for (const name of ['asset_id', 'quantity', 'creator', 'type_name'])
      if (row[name] == null) delete row[name];
  }
  for (const key of ['inputs', 'outputs', 'participants']) {
    if (Array.isArray(row[key]))
      row[key] = row[key].map((part) =>
        presentRow(
          part,
          key === 'participants' ? 'participant' : 'slip',
          row.asset_id || asset,
          keepRaw
        )
      );
  }
  if (Array.isArray(row.atr_groups))
    row.atr_groups = row.atr_groups.map((group) => ({
      ...group,
      ...Object.fromEntries(
        ['sources', 'successors', 'candidates']
          .filter((k) => Array.isArray(group[k]))
          .map((k) => [k, group[k].map((s) => presentRow(s, 'atr-member', null, keepRaw))])
      )
    }));
  return row;
}

function presentResult(result, kind, asset, keepRaw) {
  const out = { ...result };
  for (const [key, role] of [
    ['rows', kind],
    ['transactions', 'transactions'],
    ['holdings', 'address'],
    ['pending', 'pending']
  ])
    if (Array.isArray(out[key]))
      out[key] = out[key].map((r) => presentRow(r, role, asset, keepRaw));
  if (kind === 'holders' && !result.tracked_assets?.nfts) {
    for (const row of out.rows || []) {
      delete row.indexed_custody_amount;
      delete row.indexed_custody_amount_saito;
    }
  }
  return out;
}

module.exports = { decimalSaito, nolanFromSaito, nativeAsset, presentRow, presentResult };
