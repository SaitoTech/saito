const { url, addressUrl, escape: e, occurrenceContext } = require('./links');

const { decimalSaito, nativeAsset } = require('../units');

const sankeyView = require('./sankey.template');

const nav = [
  ['blocks', 'Blocks'],
  ['transactions', 'Transactions'],
  ['tree', 'Chain & forks'],
  ['utxos', 'UTXOs'],
  ['tokens', 'Tokens'],
  ['nfts', 'NFTs'],
  ['rich-list', 'Holders'],
  ['mempool', 'Mempool'],
  ['status', 'Status']
];
const txTypes = [
  'Payment',
  'Fee',
  'Golden ticket',
  'ATR',
  'VIP',
  'SPV',
  'Issuance',
  'Stake',
  'Bound'
];
// Display names in consensus SlipType order.
const slipTypes = [
  'Normal',
  'ATR',
  'VIP input',
  'VIP output',
  'Miner input',
  'Miner output',
  'Router input',
  'Router output',
  'Block stake',
  'Bound',
  'P2SH'
];
const pretty = (key) =>
  ({
    on_chain: 'On chain',
    lc: 'LC',
    total_inputs_saito: 'Total inputs',
    total_outputs_saito: 'Value',
    utxo_key: 'UTXO key',
    tx_count: 'Transactions',
    type_name: 'Asset type',
    amount_saito: 'Amount',
    deposit_saito: 'Custody deposit',
    native_outputs_saito: 'SAITO outputs (includes change)',
    indexed_saito: 'Indexed SAITO',
    total_saito: 'Total SAITO',
    indexed_custody_amount_saito: 'In NFT custody',
    stake_amount_saito: 'Staked',
    bound_units: 'Bound units',
    quantity: 'Quantity',
    fee_saito: 'Fee',
    fees_saito: 'Fees',
    slip_type: 'Slip type',
    asset_id: 'Asset ID',
    as_of_height: 'Snapshot height',
    as_of_block_hash: 'Snapshot hash',
    index_revision: 'Index revision'
  })[key] || key.replace(/_/g, ' ').replace(/^./, (ch) => ch.toUpperCase());
const a = (href, label, cls = '') =>
  '<a class="' + e(cls) + '" href="' + e(href) + '">' + e(label) + '</a>';
function linkId(href, value, shorten = true, name) {
  const text = String(value);
  const display = shorten && text.length > 24 ? text.slice(0, 11) + '…' + text.slice(-8) : text;
  return (
    '<a class="id" title="' +
    e(text) +
    '" href="' +
    e(href) +
    '">' +
    (name ? '<strong>' + e(name) + '</strong> ' : '') +
    e(display) +
    '</a>'
  );
}
function cell(key, row, ctx, names, full = false) {
  ctx = occurrenceContext(ctx, row.height);
  if (row.participants && row.asset_id) ctx = { ...ctx, asset: row.asset_id };
  const value = row[key];
  if (key === 'lc' || key === 'on_chain') {
    const state = value === true ? 'yes' : value === false ? 'no' : 'unknown';
    const meaning = key === 'lc' ? 'Longest chain' : 'Within the genesis period';
    const label = meaning + ': ' + state;
    return (
      '<span class="chain-dot" data-state="' +
      state +
      '" role="img" aria-label="' +
      label +
      '" title="' +
      label +
      '"></span>'
    );
  }
  if (key.endsWith('_saito') && value != null) return e(value) + ' SAITO';
  if (value == null) return '<span class="muted">Unknown</span>';
  if (['address', 'creator', 'owner', 'holder', 'public_key'].includes(key))
    return linkId(addressUrl(value, ctx), value, !full, names?.[value]);
  if (key === 'asset_id')
    return nativeAsset(value)
      ? a(url(['rich-list'], ctx), 'SAITO')
      : linkId(
          url([row.type_name?.toLowerCase() === 'token' ? 'token' : 'nft', value], ctx),
          value,
          !full
        );
  if (key === 'hash' && row.inspection !== undefined && row.address)
    return linkId(url(['script', row.address], ctx), value, !full);
  if (key === 'index' && row.block_hash && row.ordinal != null)
    return a(url(['output', row.block_hash, row.ordinal, value], ctx), value);
  if (key === 'history') return a(value, 'Transfers');
  if (
    [
      'parent_hash',
      'block_hash',
      'hash',
      'source_block_hash',
      'spent_block_hash',
      'as_of_block_hash'
    ].includes(key)
  )
    return linkId(url(['block', value], ctx), value, !full);
  if (key === 'height' && row.hash) return a(url(['block', row.hash], ctx), '#' + value);
  if (key === 'signature' || (key === 'ordinal' && row.block_hash)) {
    const href =
      row.block_hash && row.ordinal != null
        ? url(['transaction', row.block_hash, row.ordinal], ctx)
        : url(['tx', value], ctx);
    return linkId(href, value, !full);
  }
  if (key === 'utxo_key') return linkId(url(['utxo', value], ctx), value, !full);
  if (key === 'slip_type') return e(slipTypes[value] ?? 'Unknown (' + value + ')');
  if (key === 'spent_ordinal' && row.spent_block_hash)
    return a(url(['transaction', row.spent_block_hash, value], ctx), value);
  if (key === 'type' && txTypes[value]) return e(txTypes[value]);
  if (['timestamp', 'observed_at'].includes(key)) {
    const date = new Date(/^\d+$/.test(value) ? Number(value) : value);
    if (Number.isFinite(date.valueOf()))
      return (
        '<time>' +
        e(
          date
            .toISOString()
            .replace('T', ' ')
            .replace(/\.\d+Z$/, ' UTC')
        ) +
        '</time>'
      );
  }
  if (key === 'branch')
    return '<span class="branch" data-branch="' + e(value) + '">' + e(value) + '</span>';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (Array.isArray(value) && key === 'participants') {
    return value
      .map(
        (p) =>
          '<div>' +
          e(p.direction) +
          ' ' +
          cell('address', p, ctx, names) +
          ' · ' +
          (p.amount_saito != null
            ? cell('amount_saito', p, ctx, names)
            : e(p.quantity) + ' units') +
          '</div>'
      )
      .join('');
  }
  if (typeof value === 'object') return '<pre>' + e(JSON.stringify(value, null, 2)) + '</pre>';
  return e(value);
}
function table(rows, ctx, names, preferred, empty = 'No indexed records in this view.') {
  if (!rows?.length) return '<p class="empty">' + e(empty) + '</p>';
  const keys = [...new Set(rows.flatMap(Object.keys))].filter(
    (k) => !['inputs', 'outputs', 'links', 'history_url', 'atr_groups'].includes(k)
  );
  const cols = preferred?.filter((k) => keys.includes(k)) || keys;
  return (
    '<div class="table-scroll"><table><thead><tr>' +
    cols.map((k) => '<th scope="col">' + e(pretty(k)) + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows
      .map(
        (r) =>
          '<tr>' + cols.map((k) => '<td>' + cell(k, r, ctx, names) + '</td>').join('') + '</tr>'
      )
      .join('') +
    '</tbody></table></div>'
  );
}
function details(obj, ctx, names, skip = []) {
  return (
    '<dl class="facts">' +
    Object.entries(obj || {})
      .filter(([k]) => !skip.includes(k))
      .map(([k]) => '<dt>' + e(pretty(k)) + '</dt><dd>' + cell(k, obj, ctx, names, true) + '</dd>')
      .join('') +
    '</dl>'
  );
}
function panel(title, content, action = '') {
  return (
    '<section class="panel"><header><h2>' +
    e(title) +
    '</h2>' +
    action +
    '</header>' +
    content +
    '</section>'
  );
}
const blockCols = [
  'height',
  'hash',
  'lc',
  'on_chain',
  'tx_count',
  'total_outputs_saito',
  'timestamp'
];
const txCols = [
  'signature',
  'ordinal',
  'height',
  'branch',
  'on_chain',
  'type',
  'event_type',
  'native_outputs_saito',
  'fee_saito',
  'timestamp',
  'participants'
];
function graphTable(graph, tree = false) {
  const rows = graph.nodes
    .map(
      (n, i) =>
        '<tr><td>' +
        (tree
          ? '<button type="button" class="pick" data-pick="' + i + '">' + e(n.label) + '</button>'
          : a(n.href, n.label)) +
        '</td><td>' +
        e(n.detail) +
        '</td><td>' +
        a(n.href, 'Inspect') +
        (n.expand ? ' · ' + a(n.expand, 'Follow flow') : '') +
        (n.participant ? ' · ' + a(n.participant, 'Address history') : '') +
        '</td></tr>'
    )
    .join('');
  return (
    '<div class="table-scroll"><table><thead><tr><th>Node</th><th>Details</th><th>Resource</th></tr></thead><tbody>' +
    rows +
    '</tbody></table></div>'
  );
}
function treeView(graph) {
  if (!graph?.nodes.length) return '<p class="empty">No indexed graph nodes for this view.</p>';
  return (
    '<section class="visual"><header><h2>Longest chain · Competing · Unknown' +
    '</h2><div class="graph-tools" hidden><button data-view="out" aria-label="Zoom out">−</button><button data-view="in" aria-label="Zoom in">+</button><button data-view="fit">Fit</button></div></header>' +
    '<div class="stage" hidden tabindex="0" role="region" aria-label="Interactive graph. Arrow keys pan. Plus and minus zoom."></div>' +
    '<div class="selection" role="status">Use the table to inspect graph nodes.</div>' +
    '<script type="application/json" id="scan-graph">' +
    JSON.stringify(graph).replace(/</g, '\\u003c') +
    '</script>' +
    graphTable(graph, true) +
    '</section>'
  );
}
function inspection(record) {
  const content = (record?.content || [])
    .map(
      (item) =>
        '<details class="source"><summary>' +
        e(item.field) +
        ' · ' +
        e(item.bytes) +
        ' bytes</summary>' +
        '<code>' +
        e(item.digest) +
        '</code>' +
        (item.source != null ? '<pre>' + e(item.source) + '</pre>' : '') +
        '</details>'
    )
    .join('');
  return details(record, {}, null, ['content']) + content;
}
function scriptDiff(left, right) {
  // Sources are normalized, witness-free JSON documents from the inspector.
  const pending = [['$', JSON.parse(left), JSON.parse(right)]];
  const differences = [];
  while (pending.length && differences.length < 100) {
    const [path, before, after] = pending.pop();
    if (before === after) continue;
    if (
      before &&
      after &&
      typeof before === 'object' &&
      typeof after === 'object' &&
      Array.isArray(before) === Array.isArray(after)
    ) {
      const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort().reverse();
      for (const key of keys)
        pending.push([
          path + '[' + JSON.stringify(key) + ']',
          Object.hasOwn(before, key) ? before[key] : undefined,
          Object.hasOwn(after, key) ? after[key] : undefined
        ]);
    } else {
      differences.push({
        field: path,
        first: before === undefined ? 'Absent' : JSON.stringify(before),
        second: after === undefined ? 'Absent' : JSON.stringify(after)
      });
    }
  }
  return panel(
    'Changed conditions',
    table(differences, {}, null, null, 'The published conditions match.') +
      (pending.length
        ? '<p class="notice">Showing the first 100 changes. Both complete scripts appear above.</p>'
        : '')
  );
}
function queryForm(v) {
  if (v.error || ['home', 'search', 'status', 'pending'].includes(v.kind)) return '';
  const fields = { at: ['Snapshot height or hash', v.context.as_of_block_hash || ''] };
  if (['transactions', 'transfers', 'asset-activity', 'utxos'].includes(v.kind))
    fields.address = ['Address', v.params.address || ''];
  if (
    [
      'transactions',
      'transfers',
      'asset-activity',
      'utxos',
      'mints',
      'nft-transfers',
      'top'
    ].includes(v.kind)
  ) {
    fields.from_height = ['From height', v.params.from_height || ''];
    fields.to_height = ['To height', v.params.to_height || ''];
  }
  if (v.kind === 'utxos') {
    fields.amount_saito = [
      'Amount in SAITO',
      v.params.amount == null ? '' : decimalSaito(v.params.amount)
    ];
    fields.window = ['Genesis window', v.params.window || 'inside'];
  }
  const hidden = Object.entries(v.query).filter(
    ([k]) => !Object.hasOwn(fields, k) && !['as_of_block_hash', 'cursor', 'format'].includes(k)
  );
  return (
    '<details class="query"><summary>Snapshot and filters</summary><form class="filters" action="' +
    e(url(v.path)) +
    '">' +
    hidden
      .map(([k, val]) => '<input type="hidden" name="' + e(k) + '" value="' + e(val) + '">')
      .join('') +
    Object.entries(fields)
      .map(
        ([name, [label, val]]) =>
          '<label>' +
          e(label) +
          (name === 'window'
            ? '<select name="window">' +
              ['inside', 'outside', 'all']
                .map((w) => '<option' + (w === val ? ' selected' : '') + '>' + w + '</option>')
                .join('') +
              '</select>'
            : '<input name="' + e(name) + '" value="' + e(val) + '" maxlength="256">') +
          '</label>'
      )
      .join('') +
    '<button>Apply</button>' +
    a(url(v.path), 'Reset') +
    '</form></details>'
  );
}
function versionList(versions, ctx) {
  if (!versions?.length) return '<p class="empty">No indexed published versions.</p>';
  return versions
    .map((v, i) => {
      const current = v.inspection?.nft || {},
        older = versions[i + 1]?.inspection?.nft;
      const changed = older
        ? Object.keys({ ...older, ...current }).filter(
            (k) => JSON.stringify(older[k]) !== JSON.stringify(current[k])
          )
        : [];
      return (
        '<details class="source"><summary>Block ' +
        e(v.height) +
        ' · Transaction ' +
        e(v.ordinal) +
        '</summary>' +
        a(url(['transaction', v.block_hash, v.ordinal], ctx), 'View occurrence') +
        (older
          ? '<p>' +
            e(
              changed.length
                ? 'Changed fields · ' + changed.join(', ')
                : 'Same published fields as preceding version'
            ) +
            '</p>'
          : '') +
        inspection(current) +
        (v.inspection?.scripts || [])
          .map((s) => a(url(['script', s.address], ctx), s.role + ' script'))
          .join(' ') +
        '</details>'
      );
    })
    .join('');
}
function slipTable(slips, ctx, names) {
  if (!slips.length) return '<p class="empty">No indexed records in this view.</p>';
  const columns = ['Direction', 'Index', 'Address', 'Slip type', 'Block id', 'Amount'];
  const fields = [
    'tx_ordinal',
    'slip_index',
    'utxo_key',
    'spent_block_hash',
    'spent_ordinal',
    'spent_index',
    'block_hash',
    'ordinal'
  ];
  const rows = slips.map((s) => {
    const input = s.direction === 'in';
    const label = input ? 'Input' : 'Output';
    const origin = input
      ? [s.source_block_hash, s.source_ordinal, s.source_index]
      : [s.block_hash, s.ordinal, s.index];
    const index = origin.every((v) => v != null)
      ? a(url(['output', ...origin], ctx), s.index)
      : e(s.index);
    let amount = cell('amount_saito', s, ctx, names);
    if (s.bound_units != null) amount = e(s.bound_units) + ' units';
    if (s.deposit_saito != null)
      amount = '<span title="Custody deposit">' + cell('deposit_saito', s, ctx, names) + '</span>';
    const visible = [
      label,
      index,
      ...['address', 'slip_type', 'block_id'].map((k) => cell(k, s, ctx, names)),
      amount
    ];
    const facts = Object.fromEntries(fields.map((k) => [k, s[k]]));
    return (
      '<tr>' +
      visible.map((v) => '<td>' + v + '</td>').join('') +
      '</tr><tr class="slip-details"><td colspan="6"><details><summary aria-label="' +
      e('Details for ' + label.toLowerCase() + ' ' + s.index) +
      '">Details</summary>' +
      details(facts, ctx, names) +
      '</details></td></tr>'
    );
  });
  return (
    '<div class="table-scroll"><table><thead><tr>' +
    columns.map((label) => '<th scope="col">' + label + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.join('') +
    '</tbody></table></div>'
  );
}

function transactionSlips(tx, side, ctx, names) {
  const input = side === 'inputs';
  const slips = (tx[side] || []).map((s, position) => {
    const row = {
      ...s,
      index: s.index ?? position,
      direction: input ? 'in' : 'out',
      block_hash: tx.block_hash,
      ordinal: tx.ordinal
    };
    if (input && s.source_block_hash && tx.block_hash) {
      row.spent_block_hash = tx.block_hash;
      row.spent_ordinal = tx.ordinal;
      row.spent_index = row.index;
    }
    return row;
  });
  ctx = occurrenceContext(ctx, tx.height);
  const cash = slips.filter((s) => !s.asset_id && Number(s.slip_type) !== 9);
  const assets = slips.filter((s) => s.asset_id || Number(s.slip_type) === 9);
  return (
    (cash.length || !assets.length ? panel('SAITO ' + side, slipTable(cash, ctx, names)) : '') +
    (assets.length
      ? panel(
          (assets.some((s) => s.asset_id) ? 'NFT and token ' : 'Bound ') + side,
          slipTable(assets, ctx, names)
        )
      : '')
  );
}
function getContent(v) {
  const { kind, result, context: ctx, params, names } = v;
  const rows = result.rows || [],
    row = rows[0];
  const links = (items) =>
    '<div class="actions">' +
    items.map(([path, label, context]) => a(url(path, context || ctx), label, 'button')).join('') +
    '</div>';
  const t = (rs, cols, msg) => table(rs, ctx, names, cols, msg);
  const holdings = (records, address) => {
    const cash = records.filter((r) => nativeAsset(r.asset_id));
    const assets = records.filter((r) => !nativeAsset(r.asset_id));
    const assetLink = result.tracked_assets?.nfts
      ? a(
          url(['assets', 'transfers'], { address, as_of_block_hash: ctx.as_of_block_hash }),
          'NFT and token activity'
        )
      : '';
    return (
      (cash.length || !params.cursor
        ? panel(
            'SAITO balance',
            t(cash, ['address', 'amount_saito'], 'No indexed SAITO balance.'),
            assetLink
          )
        : '') +
      (assets.length
        ? panel(
            'NFT and token holdings',
            t(
              assets.map((r) => ({
                ...r,
                history: addressUrl(address, { ...ctx, asset: r.asset_id })
              })),
              ['asset_id', 'quantity', 'history']
            )
          )
        : '')
    );
  };
  const atrGroups = (groups = []) =>
    groups
      .map((group) =>
        panel(
          'ATR renewal · ' + group.status,
          details({ evidence: group.evidence }, ctx, names) +
            '<h3>Source outputs</h3>' +
            t(group.sources, [
              'block_hash',
              'ordinal',
              'index',
              'address',
              'amount_saito',
              'deposit_saito',
              'quantity'
            ]) +
            '<h3>Successor outputs</h3>' +
            t(group.successors, [
              'block_hash',
              'ordinal',
              'index',
              'address',
              'amount_saito',
              'deposit_saito',
              'quantity'
            ])
        )
      )
      .join('');
  if (kind === 'home') {
    return (
      '<div class="metrics">' +
      [
        ['Indexed height', result.as_of_height],
        ['Index revision', result.index_revision],
        ['Network', result.network || result.network_id]
      ]
        .map(
          ([name, value]) =>
            '<div><span>' +
            e(name) +
            '</span><strong>' +
            e(value ?? 'Awaiting index') +
            '</strong></div>'
        )
        .join('') +
      '</div>' +
      '<div class="dashboard">' +
      panel(
        'Latest blocks',
        t(rows, ['height', 'lc', 'on_chain', 'tx_count', 'total_outputs_saito']),
        a(url(['blocks'], ctx), 'View all →')
      ) +
      panel(
        'Latest transactions',
        t(result.transactions, ['signature', 'type', 'height', 'native_outputs_saito']),
        a(url(['transactions'], ctx), 'View all →')
      ) +
      '</div>'
    );
  }
  if (kind === 'tree') return treeView(result.graph);
  if (kind === 'block' && row)
    return (
      panel('Block details', details(row, ctx, names, ['transactions', 'total_inputs_saito'])) +
      links([[['tree', row.hash], 'View chain & forks']]) +
      panel(
        'Transactions',
        t(result.transactions || row.transactions, txCols),
        a(url(['transactions'], { ...ctx, blockHash: row.hash, scope: 'all' }), 'View all →')
      )
    );
  if (['transaction', 'flow', 'output'].includes(kind) && row) {
    const tx = kind === 'transaction' ? row : result.flow_transaction;
    if (tx) {
      const flowPath = ['flow', params.blockHash, params.ordinal];
      const txPath = ['transaction', params.blockHash, params.ordinal];
      const navigation =
        kind === 'flow'
          ? links(
              [0, 1, 2].map((depth) => [
                flowPath,
                ['Single transaction', 'Expand one hop', 'Expand two hops'][depth],
                { ...ctx, depth }
              ])
            )
          : links([[flowPath, 'Explore transaction flow']]);
      const flow = panel('Transaction flow', sankeyView(result.graph, names) + navigation);
      const facts = details(tx, ctx, names, ['inputs', 'outputs', 'links', 'atr_groups']);
      const inputs = transactionSlips(tx, 'inputs', ctx, names);
      const detailSection = '<details class="panel"><summary>Transaction details</summary>';
      if (kind === 'transaction') {
        const nextSlips =
          tx.next_slip_page == null
            ? ''
            : a(
                url(txPath, { ...ctx, slip_page: tx.next_slip_page }),
                'Next page of inputs and outputs →',
                'button'
              );
        const open = Number(params.slip_page) > 0 ? ' open' : '';
        return (
          flow +
          detailSection +
          facts +
          '</details>' +
          '<details class="panel"' +
          open +
          '><summary>Inputs/Outputs</summary>' +
          inputs +
          transactionSlips(tx, 'outputs', ctx, names) +
          nextSlips +
          '</details>' +
          atrGroups(tx.atr_groups)
        );
      }
      return (
        flow +
        detailSection +
        facts +
        inputs +
        (kind === 'flow' && result.graph ? graphTable(result.graph) : '') +
        '</details>' +
        (kind === 'output'
          ? panel('Output details', details(row, ctx, names, ['atr_groups']))
          : transactionSlips(tx, 'outputs', ctx, names)) +
        links([[txPath, 'All transaction details']]) +
        atrGroups(kind === 'output' ? row.atr_groups : tx.atr_groups)
      );
    }
  }
  if (kind === 'script' && row) {
    const source = row.inspection?.source;
    const compare = result.comparison;
    const form =
      '<form class="filters" action="' +
      e(url(['script', params.address])) +
      '">' +
      (ctx.as_of_block_hash
        ? '<input type="hidden" name="as_of_block_hash" value="' + e(ctx.as_of_block_hash) + '">'
        : '') +
      '<label>Compare script <input name="compare" value="' +
      e(params.compare || '') +
      '" placeholder="Script address or hash" required></label><button>Compare</button></form>';
    const sourcePanel = (rec) =>
      panel(
        rec?.address || 'Locking conditions',
        rec?.inspection?.source
          ? '<pre class="source">' + e(rec.inspection.source) + '</pre>'
          : '<p class="empty">Source unavailable at this snapshot.</p>'
      );
    return (
      panel('Script identity', details(row, ctx, names, ['inspection'])) +
      form +
      '<div class="' +
      (params.compare ? 'dashboard' : '') +
      '">' +
      sourcePanel(row) +
      (params.compare ? sourcePanel(compare) : '') +
      '</div>' +
      (source && compare?.inspection?.source ? scriptDiff(source, compare.inspection.source) : '') +
      holdings(result.holdings || [], row.address) +
      panel(
        'Recent activity',
        t(result.transactions, txCols),
        a(url(['transactions'], { ...ctx, address: row.address }), 'View all →')
      )
    );
  }
  if (kind === 'nft' && row)
    return (
      panel('NFT identity', details(row, ctx, names, ['inspection'])) +
      panel(
        'Published content',
        row.inspection
          ? inspection(row.inspection)
          : '<p class="empty">No indexed content is available.</p>'
      ) +
      links([
        [['asset', params.id, 'holders'], 'Rich list'],
        [['asset', params.id, 'transfers'], 'Transfers']
      ]) +
      panel(
        'Version history',
        versionList(result.versions, ctx),
        a(url(['nft', params.id, 'versions'], ctx), 'View all →')
      )
    );
  if (kind === 'nft-versions') return panel('Version history', versionList(rows, ctx));
  if (['token', 'output'].includes(kind) && row) {
    const id = params.id || params.assetId;
    return (
      rows
        .map(
          (r, i) =>
            panel(i ? 'Occurrence ' + (i + 1) : v.title, details(r, ctx, names, ['atr_groups'])) +
            atrGroups(r.atr_groups)
        )
        .join('') +
      (id
        ? links([
            [['asset', id, 'holders'], 'Rich list'],
            [['asset', id, 'transfers'], 'Transfers']
          ])
        : '')
    );
  }
  if (kind === 'status')
    return (
      panel(
        'Published index',
        result.availability
          ? '<p class="notice">' + e(result.availability) + '</p>'
          : details(row || {}, ctx, names)
      ) + panel('Startup and live capture', details(result.runtime || {}, ctx, names))
    );
  if (kind === 'utxos' && rows.some((r) => r.asset_id)) {
    const ordinary = rows.filter((r) => !r.asset_id);
    return (
      (ordinary.length ? panel('SAITO UTXOs', t(ordinary)) : '') +
      panel('NFT and token custody outputs', t(rows.filter((r) => r.asset_id)))
    );
  }
  if (kind === 'address')
    return (
      holdings(rows, params.key) +
      panel(
        'Transactions',
        t(result.transactions, txCols),
        a(url(['transactions'], { ...ctx, address: params.key }), 'View all →')
      )
    );
  if (kind === 'search') {
    return panel(
      'Matches',
      rows.length
        ? '<ul class="matches">' +
            rows
              .map((r) => {
                let path;
                switch (r.kind) {
                  case 'block':
                    path = ['block', r.hash || r.block_hash];
                    break;
                  case 'transaction':
                    path = ['transaction', r.block_hash, r.ordinal];
                    break;
                  case 'output':
                    path = ['output', r.block_hash, r.ordinal, r.index];
                    break;
                  case 'script':
                    path = ['script', r.address];
                    break;
                  case 'asset':
                    path = ['token', r.asset_id];
                    break;
                  case 'pending':
                  case 'previous observation':
                    path = ['tx', r.signature];
                    break;
                  default:
                    path = ['address', r.address];
                    break;
                }
                const label =
                  r.identifier || r.address || r.asset_id || r.signature || r.hash || r.block_hash;
                return (
                  '<li><span>' +
                  e(r.kind === 'pending' ? 'Mempool' : r.kind) +
                  '</span>' +
                  linkId(
                    url(path, v.query.as_of_block_hash ? ctx : { asset: ctx.asset }),
                    label,
                    false
                  ) +
                  '</li>'
                );
              })
              .join('') +
            '</ul>'
        : '<p class="empty">No matching indexed records.</p>'
    );
  }
  let actions = '';
  if (
    result.tracked_assets &&
    ((kind === 'tokens' && !result.tracked_assets.tokens) ||
      (['nfts', 'asset-activity', 'mints', 'nft-transfers', 'top'].includes(kind) &&
        !result.tracked_assets.nfts))
  ) {
    return panel(
      v.title,
      '<p class="empty">No tracked assets in this view at the selected block.</p>'
    );
  }
  if (
    kind === 'asset-activity' ||
    kind === 'tokens' ||
    kind === 'nfts' ||
    ['mints', 'top', 'nft-transfers'].includes(kind)
  )
    actions = links([
      [['nfts'], 'Catalogue'],
      [['assets', 'transfers'], 'Transfer history'],
      [['nfts', 'mints'], 'Latest mints'],
      [['nfts', 'transfers'], 'Latest transfers'],
      [['nfts', 'top'], 'Top assets']
    ]);
  if (kind === 'top')
    actions += links(
      [
        ['holders', 'By holders'],
        ['transfers', 'By transfers'],
        ['minted', 'By minted units'],
        ['collections', 'Collections']
      ].map(([metric, label]) => [['nfts', 'top'], label, { ...ctx, metric }])
    );
  if (kind === 'holders' || kind === 'transfers') {
    const asset = params.assetId;
    actions = links([
      ...(nativeAsset(asset) ? [] : [[['nft', asset], 'Asset details']]),
      nativeAsset(asset) ? [['rich-list'], 'Holders'] : [['asset', asset, 'holders'], 'Rich list'],
      [['asset', asset, 'transfers'], 'All transfers']
    ]);
    if (params.address)
      actions += links([
        [
          ['address', params.address],
          'Address overview',
          { as_of_block_hash: ctx.as_of_block_hash }
        ]
      ]);
  }
  if (kind === 'tx' && result.observation) {
    const { indexed_occurrences, ...observation } = result.observation;
    actions += panel(
      'Last local observation',
      details(observation, ctx, names) +
        (indexed_occurrences?.length
          ? '<div class="actions">' +
            indexed_occurrences
              .map((href, i) => a(href, 'Indexed occurrence ' + (i + 1)))
              .join(' ') +
            '</div>'
          : '')
    );
  }
  if (kind === 'pending')
    actions += panel('Local observation', details(result.observation || {}, ctx, names));
  const columns =
    kind === 'blocks'
      ? blockCols
      : ['transactions', 'tx', 'transfers', 'mints', 'nft-transfers', 'asset-activity'].includes(
            kind
          )
        ? ['asset-activity', 'mints', 'nft-transfers'].includes(kind)
          ? ['asset_id', ...txCols]
          : txCols
        : null;
  const section = t(rows, columns);
  return (
    actions +
    panel(v.title, section) +
    (kind === 'tx' && result.pending?.length
      ? result.pending
          .map(
            (tx) =>
              panel('Local mempool observation', details(tx, ctx, names, ['inputs', 'outputs'])) +
              transactionSlips(tx, 'inputs', ctx, names) +
              transactionSlips(tx, 'outputs', ctx, names)
          )
          .join('')
      : '')
  );
}

module.exports = function page(v) {
  const title = v.title,
    ctx = v.context || {},
    result = v.result || {},
    viewPath = v.path || [];
  const search =
    '<form class="search" action="/scan/search" role="search"><label class="sr" for="scan-query">Search the index</label><input id="scan-query" name="q" value="' +
    e(v.params?.q || '') +
    '" placeholder="Block, transaction or address' +
    (result.tracked_assets?.nfts ? ', or asset' : '') +
    '" required maxlength="256">' +
    (v.query?.as_of_block_hash && ctx.as_of_block_hash
      ? '<input type="hidden" name="as_of_block_hash" value="' + e(ctx.as_of_block_hash) + '">'
      : '') +
    '<button>Search</button></form>';
  const navHtml = nav
    .filter(([path]) => !['tokens', 'nfts'].includes(path) || result.tracked_assets?.[path])
    .map(
      ([path, label]) =>
        '<a ' +
        (viewPath[0] === path ? 'aria-current="page" ' : '') +
        'href="' +
        e(url([path])) +
        '">' +
        e(label) +
        '</a>'
    )
    .join('');
  const exportQuery = {
    ...v.query,
    ...(ctx.as_of_block_hash ? { as_of_block_hash: ctx.as_of_block_hash } : {})
  };
  const pageQuery = ['blocks', 'tree'].includes(v.kind) ? exportQuery : v.query;
  const pageLink = (cursor, label) =>
    cursor ? a(url(viewPath, { ...pageQuery, cursor }), label, 'button') : '';
  const blockPages = v.kind === 'blocks';
  const paging =
    pageLink(result.previous_cursor, blockPages ? '← Newer blocks' : '← Previous page') +
    pageLink(result.next_cursor, blockPages ? 'Older blocks →' : 'Next page →');
  const api = v.error
    ? ''
    : a(url(['api', 'v1', ...viewPath], exportQuery), 'JSON') +
      ' · ' +
      a(url(viewPath, { ...exportQuery, format: 'csv' }), 'CSV');
  const stateNotice =
    ['holders', 'address', 'utxos', 'top', 'script'].includes(v.kind) && result.coverage?.state
      ? '<p class="notice">' + e(result.coverage.state) + '</p>'
      : '';
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><link rel="icon" href="/scan/logo.svg"><title>' +
    e(title) +
    ' · SaitoScan</title><link rel="stylesheet" href="/scan/scan.css">' +
    (v.kind === 'tree' && result.graph
      ? '<script type="module" src="/scan/graph.mjs"></script>'
      : '') +
    '</head><body>' +
    '<header class="mast"><div class="wrap"><a href="/scan" class="brand"><img src="/scan/logo.svg" width="32" height="32" alt="">Saito<span>Scan</span></a>' +
    search +
    '</div></header><nav class="tabs" aria-label="Explorer"><div class="wrap">' +
    navHtml +
    '</div></nav>' +
    '<main class="wrap"><div class="title"><div><h1>' +
    e(title) +
    '</h1>' +
    (v.subtitle ? '<p>' + e(v.subtitle) + '</p>' : '') +
    '</div><div class="exports">' +
    api +
    '</div></div>' +
    (v.error
      ? '<p class="notice" role="status">' + e(v.error) + '</p>'
      : stateNotice + queryForm(v) + getContent(v)) +
    (paging ? '<nav class="actions" aria-label="Pagination">' + paging + '</nav>' : '') +
    (result.registry
      ? '<p class="notice">Current registry names · ' +
        e(result.registry.provider) +
        ' · ' +
        e(result.registry.lookup_time) +
        '</p>'
      : '') +
    (result.coverage
      ? '<details class="coverage"><summary>Index coverage' +
        (result.as_of_height ? ' at block ' + e(result.as_of_height) : '') +
        '</summary>' +
        details(
          typeof result.coverage === 'object' ? result.coverage : { coverage: result.coverage },
          ctx,
          {}
        ) +
        '</details>'
      : '') +
    '</main></body></html>'
  );
};
