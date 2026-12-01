const path = require('path');
const page = require('./ui/page.template');
const { treeGraph, flowGraph } = require('./ui/graph');
const { url, addressUrl, occurrenceContext } = require('./ui/links');

const { decimalSaito, nolanFromSaito, nativeAsset, presentResult, presentRow } = require('./units');

const U64 = 18446744073709551615n;
const endpoints = [
  ['', 'home', 'Chain overview'],
  ['blocks', 'blocks', 'Blocks'],
  ['block/:hashOrHeight', 'block', 'Block'],
  ['transactions', 'transactions', 'Transactions'],
  ['tx/:signature', 'tx', 'Transaction occurrences'],
  ['transaction/:blockHash/:ordinal', 'transaction', 'Transaction'],
  ['flow/:blockHash/:ordinal', 'flow', 'Transaction flow'],
  ['graph/:blockHash/:ordinal', 'flow', 'Transaction flow'],
  ['graph', 'flow', 'Transaction flow'],
  ['tree', 'tree', 'Chain & forks'],
  ['tree/:hashOrHeight', 'tree', 'Chain & forks'],
  ['output/:blockHash/:ordinal/:index', 'output', 'Output'],
  ['utxo/:key', 'utxo', 'UTXO matches'],
  ['utxos', 'utxos', 'Active UTXOs'],
  ['address/:key', 'address', 'Address'],
  ['tokens', 'tokens', 'Tokens'],
  ['token/:id', 'token', 'Token'],
  ['nfts', 'nfts', 'NFT catalogue'],
  ['nft/:id', 'nft', 'NFT inspector'],
  ['nft/:id/versions', 'nft-versions', 'Published NFT versions'],
  ['nfts/mints', 'mints', 'Latest mints'],
  ['nfts/transfers', 'nft-transfers', 'NFT transfers'],
  ['nfts/top', 'top', 'Top NFTs'],
  ['script/:address', 'script', 'Script inspector'],
  ['assets/transfers', 'asset-activity', 'NFT and token activity'],
  ['asset/:assetId/holders', 'holders', 'Asset rich list'],
  ['asset/:assetId/transfers', 'transfers', 'Asset transfers'],
  ['rich-list', 'holders', 'Holders'],
  ['search', 'search', 'Search'],
  ['status', 'status', 'Index status'],
  ['mempool', 'pending', 'Mempool']
];

function bad(message, code = 400) {
  return Object.assign(new Error(message), { status: code, publicMessage: message });
}
const allowed = new Set([
  'q',
  'format',
  'limit',
  'cursor',
  'at',
  'as_of_block_hash',
  'asset',
  'address',
  'blockHash',
  'ordinal',
  'type',
  'height',
  'branch',
  'assetId',
  'compare',
  'amount',
  'amount_saito',
  'scope',
  'from_height',
  'to_height',
  'availability',
  'window',
  'slip_type',
  'slip_page',
  'creator',
  'metric',
  'depth'
]);
function queryParams(raw) {
  const p = Object.create(null);
  for (const [k, v] of Object.entries(raw)) {
    if (!allowed.has(k) || typeof v !== 'string' || v.length > (k === 'cursor' ? 8192 : 256))
      throw bad('Unsupported query field or value.');
    if (v !== '') p[k] = v;
  }
  return p;
}
function validate(p) {
  if (p.scope && !['all', 'native'].includes(p.scope)) throw bad('Invalid transaction scope.');
  if (p.amount_saito !== undefined) {
    if (p.amount !== undefined) throw bad('Supply only one amount filter.');
    p.amount = nolanFromSaito(p.amount_saito);
    if (p.amount === null) throw bad('Enter a SAITO amount with up to eight decimal places.');
    delete p.amount_saito;
  }
  for (const key of ['ordinal', 'index', 'height', 'from_height', 'to_height', 'amount']) {
    if (p[key] !== undefined && (!/^\d{1,20}$/.test(p[key]) || BigInt(p[key]) > U64))
      throw bad('Invalid ' + key + '.');
  }
  for (const key of ['blockHash', 'as_of_block_hash']) {
    if (p[key] && !/^[a-f\d]{64}$/i.test(p[key])) throw bad('Invalid block hash.');
  }
  if (p.hashOrHeight && !/^(?:\d{1,20}|[a-f0-9]{64})$/i.test(p.hashOrHeight))
    throw bad('Enter a block hash or height.');
  if (p.at && !/^(?:\d{1,20}|[a-f0-9]{64})$/i.test(p.at))
    throw bad('Enter a snapshot height or hash.');
  if (p.type !== undefined && !/^[0-8]$/.test(p.type)) throw bad('Invalid transaction type.');
  if (p.slip_type !== undefined && !/^(?:[0-9]|10)$/.test(p.slip_type))
    throw bad('Invalid slip type.');
  if (p.slip_page !== undefined && !/^\d{1,8}$/.test(p.slip_page)) throw bad('Invalid slip page.');
  if (
    p.limit !== undefined &&
    (!/^\d{1,3}$/.test(p.limit) || Number(p.limit) < 1 || Number(p.limit) > 100)
  )
    throw bad('Limit must be between 1 and 100.');
  if (p.window && !['inside', 'outside', 'all'].includes(p.window))
    throw bad('Invalid genesis window.');
  if (p.depth !== undefined && !/^[0-2]$/.test(p.depth))
    throw bad('Graph depth must be 0, 1 or 2.');
  if (p.format && !['csv', 'json', 'html'].includes(p.format)) throw bad('Unknown export format.');
  for (const v of Object.values(p))
    if (/[\u0000-\u001f]/.test(v)) throw bad('Invalid control character.');
}
function pendingPage(snapshot, p) {
  const { observed_at, node, error, generation } = snapshot || {};
  const gen = String(generation ?? observed_at ?? '');
  let start = 0;
  if (p.cursor) {
    let info;
    try {
      info = JSON.parse(Buffer.from(p.cursor, 'base64url').toString('utf8'));
    } catch {
      throw bad('Invalid mempool cursor.');
    }
    if (!Array.isArray(info) || !Number.isSafeInteger(info[1]) || info[1] < 0)
      throw bad('Invalid mempool cursor.');
    if (info[0] !== gen) throw bad('Mempool observation changed. Reload the first page.', 409);
    start = info[1];
  }
  const all = snapshot?.rows || [],
    limit = Number(p.limit || 30),
    end = start + limit;
  return {
    rows: all.slice(start, end),
    observation: {
      observed_at,
      node,
      generation: gen,
      availability: error ? 'stale' : observed_at ? 'observed' : 'awaiting observation'
    },
    next_cursor:
      end < all.length ? Buffer.from(JSON.stringify([gen, end])).toString('base64url') : null
  };
}
function safeRuntime(s = {}) {
  // Filesystem paths and audit diagnostics stay local to the operator CLI.
  const pick = (obj, keys) =>
    Object.fromEntries(
      keys.flatMap((k) => {
        const v = obj?.[k];
        return v !== undefined && ['string', 'number', 'boolean'].includes(typeof v)
          ? [[k, v]]
          : [];
      })
    );
  return {
    ...pick(s, ['phase', 'lag', 'tip_height', 'tip_hash', 'run_id', 'updated_at']),
    ...(s.run
      ? {
          run: pick(s.run, [
            'id',
            'run_id',
            'phase',
            'status',
            'files_seen',
            'full_added',
            'headers_added',
            'unchanged',
            'failed',
            'bytes_read',
            'tx_committed',
            'retries',
            'files_per_second'
          ])
        }
      : {}),
    ...(s.tip ? { tip: pick(s.tip, ['height', 'hash', 'observed_at']) } : {}),
    ...(s.error || s.disk_error ? { availability: 'degraded' } : {})
  };
}
async function load(mod, kind, p, html) {
  if (kind === 'pending') return pendingPage(mod.pendingSnapshot, p);
  if (kind === 'status') {
    const runtime = safeRuntime(mod.runtimeStatus);
    try {
      if (mod.database) return { ...(await mod.database.read('status', p)), runtime };
    } catch {
      /* The in-process worker can still report its last checkpoint. */
    }
    return { rows: [], runtime, availability: 'PostgreSQL index unavailable' };
  }
  if (!mod.database)
    throw bad('The PostgreSQL index is starting or unavailable. Check status again shortly.', 503);
  let revision;
  const read = async (name, options) => {
    const { format: _format, ...filters } = options;
    const result = await mod.database.read(name, filters);
    if (revision !== undefined && result.index_revision !== revision)
      throw bad('The index changed while assembling this view. Retry at the same snapshot.', 409);
    revision = result.index_revision;
    return result;
  };
  if (kind === 'home') {
    const blocks = await read('blocks', { ...p, limit: 8 });
    const transactions = await read('transactions', {
      ...p,
      limit: 8,
      as_of_block_hash: blocks.as_of_block_hash
    });
    return { ...blocks, next_cursor: null, transactions: transactions.rows };
  }
  if (kind === 'tree') {
    let height = p.height;
    if (p.hashOrHeight) {
      const block = await read('block', { ...p, cursor: undefined });
      if (!block.rows.length) throw bad('Block unavailable at this snapshot.', 404);
      height = block.rows[0].height;
      p = { ...p, as_of_block_hash: occurrenceContext(block, height).as_of_block_hash };
    }
    const blocks = await read('blocks', {
      ...p,
      limit: p.limit || 50,
      centerHeight: height,
      heightRadius: 16
    });
    return {
      ...blocks,
      graph: treeGraph(blocks.rows, {
        as_of_block_hash: blocks.as_of_block_hash,
        as_of_height: blocks.as_of_height
      })
    };
  }
  if (kind === 'flow' && (!p.blockHash || p.ordinal === undefined))
    throw bad('A graph requires a blockHash and ordinal.');
  const result = await read(kind, p);
  const observed = occurrenceContext(result, result.rows[0]?.height);
  const pinned = { ...p, as_of_block_hash: observed.as_of_block_hash };
  if (result.rows[0] && (kind === 'flow' || (html && ['transaction', 'output'].includes(kind)))) {
    const needsRoot = kind === 'output' || (kind === 'transaction' && Number(p.slip_page) > 0);
    const root = needsRoot ? (await read('flow', pinned)).rows[0] : result.rows[0];
    if (!root) return result;
    result.root_height = result.rows[0].height;
    result.graph = await flowGraph(
      root,
      { as_of_block_hash: pinned.as_of_block_hash, asset: p.asset },
      kind === 'flow' ? Number(p.depth || 0) : 0,
      async (blockHash, ordinal) =>
        (
          await read('flow', {
            blockHash,
            ordinal,
            as_of_block_hash: pinned.as_of_block_hash
          })
        ).rows[0]
    );
    if (html && kind !== 'transaction')
      result.flow_transaction = presentRow(root, 'transaction', p.asset, false);
    if (kind === 'flow') result.rows = result.graph.nodes;
  }
  if (kind === 'block' && result.rows[0] && !result.rows[0].transactions) {
    result.transactions = (
      await read('transactions', {
        as_of_block_hash: pinned.as_of_block_hash,
        scope: 'all',
        blockHash: result.rows[0].hash
      })
    ).rows;
  }
  if (kind === 'address')
    result.transactions = (
      await read('transactions', { as_of_block_hash: pinned.as_of_block_hash, address: p.key })
    ).rows;
  if (kind === 'nft')
    result.versions = (
      await read('nft-versions', { id: p.id, limit: 5, as_of_block_hash: result.as_of_block_hash })
    ).rows;
  if (kind === 'script' && result.rows[0]) {
    const addr = result.rows[0].address;
    result.holdings = (
      await read('address', { key: addr, as_of_block_hash: result.as_of_block_hash })
    ).rows;
    result.transactions = (
      await read('transactions', {
        address: addr,
        as_of_block_hash: result.as_of_block_hash,
        limit: 15
      })
    ).rows;
    if (p.compare)
      result.comparison =
        (await read('script', { address: p.compare, as_of_block_hash: result.as_of_block_hash }))
          .rows[0] || null;
  }
  if (kind === 'search') {
    if (p.q?.includes('@') && mod.registrySearch)
      result.rows.push(...(await mod.registrySearch(p.q)).map((r) => ({ ...r, kind: 'address' })));
    if (mod.pendingSnapshot?.rows?.some((r) => r.signature === p.q))
      result.rows.push({ kind: 'pending', signature: p.q });
    else if (mod.pendingSnapshot?.departed?.some((r) => r.signature === p.q))
      result.rows.push({ kind: 'previous observation', signature: p.q });
  }
  if (kind === 'tx') {
    result.pending = (mod.pendingSnapshot?.rows || []).filter((r) => r.signature === p.signature);
    const sample = mod.pendingSnapshot;
    const prior = sample?.departed?.find((r) => r.signature === p.signature);
    if (result.pending.length || prior) {
      result.observation = {
        node: sample.node,
        status: result.pending.length ? 'observed in mempool' : 'no longer observed',
        observed_at: result.pending.length ? sample.observed_at : prior.last_observed_at,
        sample_time: sample.observed_at,
        freshness: sample.error ? 'stale' : 'last successful sample',
        indexed_occurrences: result.rows.map((row) =>
          url(
            ['transaction', row.block_hash, row.ordinal],
            occurrenceContext(
              { as_of_block_hash: result.as_of_block_hash, as_of_height: result.as_of_height },
              row.height
            )
          )
        )
      };
    }
  }
  return result;
}
function csv(result) {
  const rows = result.rows || [];
  const meta = ['as_of_height', 'as_of_block_hash', 'index_revision', 'coverage'].filter(
    (k) => result[k] != null
  );
  const control = new Set(meta);
  const fields = [
    ...meta,
    ...new Set(
      rows
        .flatMap(Object.keys)
        .filter(
          (k) =>
            !control.has(k) && !['inspection', 'source', 'runtime', 'versions', 'links'].includes(k)
        )
    )
  ];
  const quote = (v) => {
    let s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  return [
    fields.map(quote).join(','),
    ...rows.map((r) => fields.map((k) => quote(control.has(k) ? result[k] : r[k])).join(','))
  ].join('\r\n');
}

function registerRoutes(expressApp, mod, homeAtRoot = false) {
  const web = path.join(__dirname, '..', 'web');
  const three = path.dirname(require.resolve('three'));
  for (const [route, file] of [
    ['scan.css', path.join(web, 'scan.css')],
    ['logo.svg', path.resolve(__dirname, '../../..', 'web/saito/img/SaitoIcon.svg')],
    ['graph.mjs', path.join(web, 'graph.mjs')],
    ['three.module.min.js', path.join(three, 'three.module.min.js')],
    ['three.core.min.js', path.join(three, 'three.core.min.js')]
  ]) {
    expressApp.get('/scan/' + route, (_req, res) => res.sendFile(file));
  }
  let active = 0;
  for (const [pattern, kind, title] of endpoints) {
    const suffix = pattern ? '/' + pattern : '';
    const paths = ['/scan' + suffix, '/scan/api/v1' + suffix];
    if (pattern === 'mempool') paths.push('/scan/pending', '/scan/api/v1/pending');
    if (homeAtRoot && !pattern) paths.push('/');
    expressApp.get(paths, async (req, res) => {
      const json = req.path.startsWith('/scan/api/v1') || req.query.format === 'json';
      let counted = false;
      try {
        if (active >= 24) throw bad('The index is busy. Retry shortly.', 503);
        active++;
        counted = true;
        const q = queryParams(req.query);
        const p = { ...q, ...req.params };
        if (Object.values(req.params).some((v) => v.length > 256))
          throw bad('Identifier too long.');
        if (kind === 'token' && nativeAsset(p.id))
          return res.redirect(302, url([...(json ? ['api', 'v1'] : []), 'rich-list'], q));
        if (pattern === 'rich-list') p.assetId = 'SAITO';
        if (kind === 'search' && !p.q?.trim()) throw bad('Enter a search term.');
        validate(p);
        if (p.at) {
          if (p.at.length === 64) p.as_of_block_hash = p.at.toLowerCase();
          else {
            if (!mod.database) throw bad('Index unavailable.', 503);
            const found = await mod.database.read('block', { hashOrHeight: p.at });
            const block = found.rows.find((r) => r.branch === 'longest chain');
            if (!block)
              throw bad(
                'The longest-chain block at this height is outside verified coverage.',
                409
              );
            p.as_of_block_hash = block.hash;
          }
          delete q.at;
          q.as_of_block_hash = p.as_of_block_hash;
          delete p.at;
        }
        if (p.amount !== undefined) {
          delete q.amount;
          q.amount_saito = decimalSaito(p.amount);
        }
        const result = await load(mod, kind, p, !json && !q.format);
        if (!json && !q.format && mod.database && ['pending', 'status'].includes(kind)) {
          // These pages also work while the index is unavailable.
          try {
            const index = await mod.database.read('asset-tracking', {});
            result.tracked_assets = index.tracked_assets;
          } catch {}
        }
        const single = [
          'transaction',
          'flow',
          'block',
          'output',
          'token',
          'nft',
          'script'
        ].includes(kind);
        if (single && !result.rows?.length)
          throw bad('No indexed occurrence at this snapshot.', 404);
        const context = occurrenceContext(
          {
            as_of_block_hash: result.as_of_block_hash ?? p.as_of_block_hash,
            as_of_height: result.as_of_height,
            asset: ['holders', 'transfers'].includes(kind) ? p.assetId : p.asset
          },
          single ? (result.root_height ?? result.rows[0]?.height) : null
        );
        const keys = new Set();
        for (const row of [...(result.rows || []), ...(result.transactions || [])]) {
          for (const part of [
            row,
            ...(row.inputs || []),
            ...(row.outputs || []),
            ...(row.participants || [])
          ]) {
            if (keys.size < 100 && (part.address || part.creator || part.owner))
              keys.add(part.address || part.creator || part.owner);
          }
        }
        for (const edge of result.graph?.edges || []) {
          if (edge.sender && keys.size < 200) keys.add(edge.sender);
        }
        const names = mod.registryNames && keys.size ? await mod.registryNames([...keys]) : {};
        if (Object.keys(names || {}).length) {
          result.registry_names = names;
          result.registry = {
            provider: mod.registry?.selected?.(),
            lookup_time: new Date().toISOString()
          };
        }
        if (
          [
            'transfers',
            'asset-activity',
            'holders',
            'transaction',
            'address',
            'nft-transfers',
            'mints'
          ].includes(kind)
        ) {
          for (const row of result.rows) {
            row.links = {};
            if (row.address)
              row.links.history = addressUrl(row.address, {
                ...context,
                asset: context.asset || row.asset_id
              });
            if (row.block_hash && row.ordinal != null)
              row.links.transaction = url(['transaction', row.block_hash, row.ordinal], {
                ...context,
                asset: row.asset_id || context.asset
              });
            for (const part of [
              ...(row.inputs || []),
              ...(row.outputs || []),
              ...(row.participants || [])
            ])
              if (part.address)
                part.history_url = addressUrl(part.address, {
                  ...context,
                  asset: row.asset_id || context.asset
                });
          }
        }
        res.set('Cache-Control', 'no-cache');
        if (kind === 'status' && result.availability) res.status(503);
        res.set('X-Content-Type-Options', 'nosniff');
        const view = presentResult(result, kind, p.assetId || p.asset, json);
        if (json) return res.json(view);
        if (q.format === 'csv')
          return res
            .type('text/csv')
            .attachment('saitoscan-' + kind + '.csv')
            .send(csv(view));
        res.set(
          'Content-Security-Policy',
          "default-src 'self'; script-src 'self'; img-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'"
        );
        const segments = pattern
          .split('/')
          .filter(Boolean)
          .map((s) => (s.startsWith(':') ? p[s.slice(1)] : s));
        let heading = title;
        if (kind === 'transactions' && p.scope === 'all') heading = 'All transactions';
        if (p.assetId && nativeAsset(p.assetId)) {
          if (kind === 'transfers') heading = 'SAITO transfers';
          if (kind === 'holders') heading = 'Holders';
        }
        res.type('html').send(
          page({
            kind,
            title: heading,
            result: view,
            context,
            query: q,
            params: p,
            names,
            path: segments,
            subtitle: p.key || p.signature || p.id || p.address || p.q || ''
          })
        );
      } catch (err) {
        const code = Number(err.status || err.statusCode);
        const status = [400, 404, 409, 413, 422, 429, 503].includes(code) ? code : 503;
        const message =
          err.publicMessage ||
          {
            400: 'Invalid query or cursor.',
            404: 'Resource unavailable.',
            409: 'Snapshot changed or coverage is incomplete.',
            503: 'Index temporarily unavailable.'
          }[status] ||
          'Unable to serve this query.';
        res.status(status);
        if (json) res.json({ error: message, code: status });
        else res.type('html').send(page({ kind, title, error: message }));
      } finally {
        if (counted) active--;
      }
    });
  }
}
module.exports = { registerRoutes };
