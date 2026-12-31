/** Listing identity: one row per block inclusion of a list-asset transaction. */
const LISTINGS_INCLUSION_INDEX = 'listings_signature_block_hash_uidx';
const LISTINGS_MIGRATION_TABLE = 'listings_inclusion_migration';
/** Order identity: one row per block inclusion of a purchase transaction. */
const ORDERS_INCLUSION_INDEX = 'orders_order_tx_sig_block_hash_uidx';
const ORDERS_PAYMENT_INCLUSION_INDEX = 'orders_payment_utxo_block_hash_uidx';
const {
  web3SaleTicker,
  multiplyDecimalAmount,
  addDecimalAmounts
} = require('./web3-amount');

/** One-time marketplace seed used only by migrateLegacyMarketplaceCategories. */
const LEGACY_MARKET_CATEGORIES = [
  ['Apps & Games', 'apps-and-games', 'Apps & Games'],
  ['Extensions', 'extensions', 'Extensions'],
  ['Themes', 'themes', 'Themes'],
  ['Image NFTs', 'image-nfts', 'Image NFTs'],
  ['Tokens', 'tokens', 'Tokens'],
  ['Access Keys', 'access-keys', 'Access Keys'],
  ['Merchandise', 'merchandise', 'Merchandise'],
  ['Other', 'other', 'Other']
];

// Shared across Database instances using the same SQLite connection.
const transactionTails = new WeakMap();

function quoteIdentifier(identifier) {
  return `"${String(identifier).replace(/"/g, '""')}"`;
}

/** Quote only when needed, so a rebuilt table's stored DDL matches the definition. */
function columnIdentifier(name) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(String(name)) ? String(name) : quoteIdentifier(name);
}

class Database {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  get dbname() {
    return this.mod.dbname;
  }

  normalizeListingRow(row) {
    if (!row) {
      return null;
    }
    const listing = { ...row };
    listing.category = listing.category == null ? '' : String(listing.category);
    listing.market_category = String(listing.market_category || '');
    listing.web3_ticker = String(listing.web3_ticker || '')
      .trim()
      .toUpperCase();
    listing.web3_amount = String(listing.web3_amount || '').trim();
    listing.block_id_listed = Number(listing.block_id_listed ?? listing.block_id ?? 0);
    listing.block_hash_listed = listing.block_hash_listed || listing.block_hash || '';
    listing.transaction_id_listed = Number(
      listing.transaction_id_listed ?? listing.transaction_id ?? 0
    );
    listing.longest_chain_listed = listing.longest_chain_listed ?? listing.longest_chain ?? 1;
    listing.block_id_sold = Number(listing.block_id_sold ?? 0);
    listing.transaction_id_sold = Number(listing.transaction_id_sold ?? 0);
    listing.settlement_pending = Number(listing.settlement_pending ?? 0) ? 1 : 0;
    listing.approved = Number(listing.approved ?? 0) || 0;
    listing.block_id = listing.block_id_listed;
    listing.block_hash = listing.block_hash_listed;
    listing.transaction_id = listing.transaction_id_listed;
    if (!listing.p2sh_address && listing.utxo_slip2) {
      try {
        const slip2 = JSON.parse(listing.utxo_slip2);
        listing.p2sh_address = slip2.publicKey || '';
      } catch (err) {
        listing.p2sh_address = listing.p2sh_address || '';
      }
    }
    return listing;
  }

  normalizeOrderRow(row) {
    if (!row) {
      return null;
    }
    const order = { ...row };
    order.order_tx_sig = order.order_tx_sig || order.signature || '';
    order.signature = order.order_tx_sig;
    order.price = Number(order.price ?? 0);
    order.quantity = Number(order.quantity ?? 1);
    order.payment_tx_sig = order.payment_tx_sig || order.order_tx_sig || '';
    order.payment_output_index = Number(order.payment_output_index ?? 0);
    order.payment_amount = Number(order.payment_amount ?? 0);
    order.utxo_slip = order.utxo_slip || order.payment_utxo_slip || '';
    order.access_hash = order.access_hash || order.payment_access_hash || '';
    order.access_script = order.access_script || order.payment_access_script || '';
    order.p2sh_address = order.p2sh_address || order.payment_p2sh_address || '';
    order.block_id_received = Number(
      order.block_id_received ?? order.block_id_added ?? order.block_id ?? 0
    );
    order.block_hash_received =
      order.block_hash_received || order.block_hash_added || order.block_hash || '';
    order.transaction_id_received = Number(
      order.transaction_id_received ?? order.transaction_id_added ?? order.transaction_id ?? 0
    );
    order.longest_chain_received =
      order.longest_chain_received ?? order.longest_chain_added ?? 1;
    order.block_id_fulfilled = Number(order.block_id_fulfilled ?? 0);
    order.transaction_id_fulfilled = Number(order.transaction_id_fulfilled ?? 0);
    order.attempts = Number(order.attempts ?? 0);
    order.status = order.status || 'pending';
    order.settlement_tx = order.settlement_tx || '';
    order.note = order.note || '';
    order.buyer = order.buyer || '';
    order.inbound_payment_uuid = order.inbound_payment_uuid || '';
    order.transfer_uuid = order.transfer_uuid || '';
    order.longest_chain_fulfilled = order.longest_chain_fulfilled ?? 0;
    return order;
  }

  async _queryListings(sql, params = {}) {
    const rows = await this.app.storage.queryDatabase(sql, params, this.dbname);
    return (rows || []).map((row) => this.normalizeListingRow(row));
  }

  async _queryOrders(sql, params = {}) {
    const rows = await this.app.storage.queryDatabase(sql, params, this.dbname);
    return (rows || []).map((row) => this.normalizeOrderRow(row));
  }

  async ensureSchema() {
    await this.ensureBaseTables();

    const listing_columns = [
      'ALTER TABLE listings ADD COLUMN in_flight INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN reserved_order_id INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN block_id_listed INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN block_hash_listed TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN transaction_id_listed INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN longest_chain_listed INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE listings ADD COLUMN block_id_sold INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN block_hash_sold TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN transaction_id_sold INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN longest_chain_sold INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN settlement_pending INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN category TEXT DEFAULT "Other"',
      'ALTER TABLE listings ADD COLUMN note TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN buyer TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN quantity_sold INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN sold_at INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN approved INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listings ADD COLUMN risk TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN web3_ticker TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN web3_amount TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listings ADD COLUMN market_category TEXT NOT NULL DEFAULT ""'
    ];
    const summary_columns = [
      'ALTER TABLE summary ADD COLUMN category TEXT DEFAULT "Other"',
      'ALTER TABLE summary ADD COLUMN web3_ticker TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE summary ADD COLUMN web3_amount TEXT NOT NULL DEFAULT ""'
    ];
    const order_columns = [
      'ALTER TABLE orders ADD COLUMN quantity INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE orders ADD COLUMN payment_utxo_slip TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN payment_access_hash TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN payment_access_script TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN payment_p2sh_address TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE orders ADD COLUMN status TEXT NOT NULL DEFAULT "pending"',
      'ALTER TABLE orders ADD COLUMN block_id_received INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE orders ADD COLUMN block_hash_received TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN transaction_id_received INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE orders ADD COLUMN longest_chain_received INTEGER NOT NULL DEFAULT 1',
      'ALTER TABLE orders ADD COLUMN note TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN settlement_tx TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN inbound_payment_uuid TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE orders ADD COLUMN transfer_uuid TEXT NOT NULL DEFAULT ""'
    ];

    for (const sql of [...listing_columns, ...summary_columns, ...order_columns]) {
      try {
        await this.app.storage.runDatabase(sql, {}, this.dbname);
      } catch (err) {
        // column already exists
      }
    }

    await this.migrateListingChainFields();
    await this.migrateListingInclusionUniqueness();
    await this.ensureListingSales();
    await this.ensureStoreCatalog();
    await this.ensureStoreAnalytics();
    await this.migrateLegacyMarketplaceCategories();
    await this.ensureStoreWithdrawals();
    await this.ensureOrderRefunds();
    await this.migrateOrderChainFields();
    await this.migrateOrderCryptoFieldNames();
    await this.migrateOrderInclusionUniqueness();
    await this.migrateOrderStatusVocabulary();
  }

  async migrateOrderStatusVocabulary() {
    const migrations = [
      `UPDATE orders SET status = 'unconfirmed' WHERE status = 'settling'`,
      `UPDATE orders SET status = 'confirmed' WHERE status = 'fulfilled'`
    ];
    for (const sql of migrations) {
      try {
        await this.app.storage.runDatabase(sql, {}, this.dbname);
      } catch (err) {
        // orders table may be absent on a partial install
      }
    }
  }

  async ensureOrderRefunds() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }
    const statements = this.returnSchemaStatements('order_refunds.sql');
    for (const sql of statements) {
      await db.exec(sql);
    }
  }

  async ensureStoreCatalog() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }
    for (const filename of ['store_categories.sql', 'store_featured.sql', 'store_identity.sql']) {
      for (const sql of this.returnSchemaStatements(filename)) {
        await db.exec(sql);
      }
    }
    try {
      await this.app.storage.runDatabase(
        'ALTER TABLE store_categories ADD COLUMN visible INTEGER NOT NULL DEFAULT 1',
        {},
        this.dbname
      );
    } catch (err) {
      // column already exists
    }
    try {
      await this.app.storage.runDatabase(
        "ALTER TABLE store_identity ADD COLUMN style TEXT NOT NULL DEFAULT ''",
        {},
        this.dbname
      );
    } catch (err) {
      // column already exists
    }
  }

  /**
   * One-time move of the old fixed marketplace labels into the main Store's
   * market_category and navigation. Runs only while those labels are still
   * stored on listings, inside one transaction, so a later restart does not
   * put the eight categories back after an operator deletes them.
   */
  async migrateLegacyMarketplaceCategories() {
    const labels = LEGACY_MARKET_CATEGORIES.map(([label]) => label);
    let present = [];
    try {
      const placeholders = labels.map((_, index) => `$label_${index}`).join(', ');
      const params = {};
      labels.forEach((label, index) => {
        params[`$label_${index}`] = label;
      });
      present = await this.app.storage.queryDatabase(
        `SELECT DISTINCT category AS label FROM listings WHERE category IN (${placeholders})`,
        params,
        this.dbname
      );
    } catch (err) {
      return;
    }
    if (!present?.length) {
      return;
    }

    await this.withImmediateTransaction(async (db) => {
      for (const [label, category_id] of LEGACY_MARKET_CATEGORIES) {
        await db.run(
          `UPDATE listings
              SET market_category = $market_category
            WHERE category = $label`,
          { $market_category: category_id, $label: label }
        );
      }
      const existing = await db.all(
        `SELECT COUNT(*) AS total FROM store_categories WHERE store_key = ''`
      );
      if (!Number(existing?.[0]?.total || 0)) {
        for (let index = 0; index < LEGACY_MARKET_CATEGORIES.length; index += 1) {
          const [, category_id, name] = LEGACY_MARKET_CATEGORIES[index];
          await db.run(
            `INSERT INTO store_categories (store_key, category_id, name, sort_order, listing_order)
             VALUES ('', $category_id, $name, $sort_order, 'newest')`,
            { $category_id: category_id, $name: name, $sort_order: index }
          );
        }
      }
      const clear = labels.map((_, index) => `$clear_${index}`).join(', ');
      const clear_params = {};
      labels.forEach((label, index) => {
        clear_params[`$clear_${index}`] = label;
      });
      await db.run(`UPDATE listings SET category = '' WHERE category IN (${clear})`, clear_params);
      try {
        await db.run(`UPDATE summary SET category = '' WHERE category IN (${clear})`, clear_params);
      } catch (err) {
        // Summary is a projection. A database without it still keeps the listing migration.
      }
    });
  }

  async ensureStoreWithdrawals() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }
    const statements = this.returnSchemaStatements('withdrawals.sql');
    for (const sql of statements) {
      await db.exec(sql);
    }
    try {
      await db.exec(
        `ALTER TABLE store_withdrawals ADD COLUMN payment_reference TEXT NOT NULL DEFAULT ''`
      );
    } catch (err) {
      // column already exists
    }
  }

  async ensureStoreAnalytics() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }
    const statements = this.returnSchemaStatements('store_analytics.sql');
    for (const sql of statements) {
      await db.exec(sql);
    }
  }

  async incrementStoreAnalyticsView({
    store_key = '',
    day = '',
    kind = '',
    target_id = ''
  } = {}) {
    await this.app.storage.runDatabase(
      `INSERT INTO store_analytics_daily (store_key, day, kind, target_id, views)
       VALUES ($store_key, $day, $kind, $target_id, 1)
       ON CONFLICT(store_key, day, kind, target_id)
       DO UPDATE SET views = views + 1`,
      {
        $store_key: String(store_key || ''),
        $day: String(day || ''),
        $kind: String(kind || ''),
        $target_id: String(target_id || '')
      },
      this.dbname
    );
  }

  async returnStoreAnalyticsRows({
    store_key = '',
    start_day = '',
    end_day = '',
    kind = ''
  } = {}) {
    const params = {
      $store_key: String(store_key || ''),
      $start_day: String(start_day || ''),
      $end_day: String(end_day || '')
    };
    let kind_sql = '';
    if (kind) {
      kind_sql = ' AND kind = $kind';
      params.$kind = String(kind);
    }
    try {
      return (
        (await this.app.storage.queryDatabase(
          `SELECT store_key, day, kind, target_id, views
             FROM store_analytics_daily
            WHERE store_key = $store_key
              AND day >= $start_day
              AND day <= $end_day${kind_sql}
            ORDER BY day ASC, kind ASC, target_id ASC`,
          params,
          this.dbname
        )) || []
      );
    } catch (err) {
      return [];
    }
  }

  async returnStoreAnalyticsFirstDay(store_key = '') {
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT MIN(day) AS day
           FROM store_analytics_daily
          WHERE store_key = $store_key`,
        { $store_key: String(store_key || '') },
        this.dbname
      );
      return String(rows?.[0]?.day || '');
    } catch (err) {
      return '';
    }
  }

  async returnMerchantAnalyticsListings(seller = '') {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    try {
      return (
        (await this.app.storage.queryDatabase(
          `SELECT listings.nft_id AS nft_id,
                  listings.price AS price,
                  listings.category AS category,
                  listings.signature AS signature,
                  listings.quantity AS quantity,
                  listings.longest_chain_sold AS longest_chain_sold,
                  listings.web3_ticker AS web3_ticker,
                  listings.web3_amount AS web3_amount,
                  IFNULL(summary.title, '') AS title
             FROM listings
             LEFT JOIN summary
               ON summary.nft_id = listings.nft_id
              AND summary.price = listings.price
            WHERE listings.seller = $seller
              AND listings.on_chain = 1
              AND listings.longest_chain_listed = 1
            ORDER BY listings.created_at DESC, listings.id DESC`,
          { $seller: key },
          this.dbname
        )) || []
      );
    } catch (err) {
      return [];
    }
  }

  async returnMerchantSalesInRange({ seller = '', start_ms = 0, end_ms = 0 } = {}) {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    try {
      return (
        (await this.app.storage.queryDatabase(
          `SELECT listing_sales.sold_at AS sold_at,
                  listing_sales.quantity_sold AS quantity_sold,
                  listing_sales.web3_ticker AS web3_ticker,
                  listing_sales.web3_amount AS web3_amount,
                  listings.nft_id AS nft_id,
                  listings.price AS price,
                  listings.quantity AS quantity,
                  listings.signature AS signature,
                  IFNULL(summary.title, '') AS title
             FROM listing_sales
             JOIN listings
               ON listings.signature = listing_sales.signature
              AND listings.block_hash_listed = listing_sales.block_hash_listed
             LEFT JOIN summary
               ON summary.nft_id = listings.nft_id
              AND summary.price = listings.price
            WHERE listing_sales.seller = $seller
              AND listing_sales.longest_chain_sold = 1
              AND listing_sales.event_type = 'sale'
              AND listing_sales.buyer != ''
              AND listing_sales.buyer != listing_sales.seller
              AND listing_sales.sold_at >= $start_ms
              AND listing_sales.sold_at < $end_ms
            ORDER BY listing_sales.sold_at DESC, listing_sales.id DESC`,
          {
            $seller: key,
            $start_ms: Number(start_ms) || 0,
            $end_ms: Number(end_ms) || 0
          },
          this.dbname
        )) || []
      );
    } catch (err) {
      return [];
    }
  }

  async ensureBaseTables() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    const tables = await db.all("SELECT name FROM sqlite_master WHERE type = 'table'");
    const existing = new Set(tables.map((table) => table.name));
    const fs = this.app.storage.returnFileSystem();

    // Installation metadata can survive a missing or incomplete database.
    // Only create absent tables: existing tables need their column migrations
    // before the current schema's indexes can safely reference those columns.
    for (const table of ['listings', 'summary', 'orders']) {
      if (!existing.has(table)) {
        const sql = fs.readFileSync(`${__dirname}/../sql/${table}.sql`, 'utf8');
        await db.exec(sql);
      }
    }
  }

  /**
   * Sale inclusions: one row per (listing inclusion, fulfillment block).
   * Backfill from listing rows that still have a real sale hash. Rows whose
   * sale identity was wiped to empty are not guessed here. A later confirmation
   * or wind recovery rebuilds them by matching fulfillment inputs to slips.
   * block_id_sold = -1 was the local pending sentinel, not a block.
   */
  async ensureListingSales() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }

    const statements = this.returnSchemaStatements('listing_sales.sql');
    for (const sql of statements) {
      await db.exec(sql);
    }

    const sale_columns = [
      'ALTER TABLE listing_sales ADD COLUMN seller TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN web3_ticker TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN web3_amount TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN web3_payment_withdrawal_processed INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listing_sales ADD COLUMN web3_payment_withdrawal_address TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN web3_payment_withdrawal_publickey TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN web3_payment_withdrawal_request TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN web3_payment_withdrawal_created_at INTEGER NOT NULL DEFAULT 0',
      'ALTER TABLE listing_sales ADD COLUMN web3_payment_withdrawal_mixin_uuid TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN inbound_payment_uuid TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN transfer_uuid TEXT NOT NULL DEFAULT ""',
      'ALTER TABLE listing_sales ADD COLUMN event_type TEXT NOT NULL DEFAULT "sale"'
    ];
    for (const sql of sale_columns) {
      try {
        await db.exec(sql);
      } catch (err) {
        // column already exists
      }
    }

    await db.exec(
      `INSERT OR IGNORE INTO listing_sales (
				  signature, block_hash_listed,
				  block_id_sold, block_hash_sold, transaction_id_sold, longest_chain_sold,
				  buyer, note, quantity_sold, sold_at, created_at, updated_at
				)
				SELECT signature, block_hash_listed,
				       block_id_sold, block_hash_sold, transaction_id_sold, longest_chain_sold,
				       buyer, note, quantity_sold, sold_at, created_at, updated_at
				  FROM listings
				 WHERE block_id_sold > 0 AND block_hash_sold != ''`
    );

    // Sale rows created before the web3 snapshot existed still point at a listing.
    // Copy that listing's seller and, only when it has a web3 ticker, its price.
    await db.run(
      `UPDATE listing_sales
			 SET seller = CASE
			       WHEN listing_sales.seller = '' THEN IFNULL((
			         SELECT listings.seller FROM listings
			          WHERE listings.signature = listing_sales.signature
			            AND listings.block_hash_listed = listing_sales.block_hash_listed
			          LIMIT 1
			       ), '')
			       ELSE listing_sales.seller
			     END,
			     web3_ticker = CASE
			       WHEN listing_sales.web3_ticker = '' THEN IFNULL((
			         SELECT UPPER(TRIM(listings.web3_ticker)) FROM listings
			          WHERE listings.signature = listing_sales.signature
			            AND listings.block_hash_listed = listing_sales.block_hash_listed
			            AND TRIM(listings.web3_ticker) != ''
			            AND UPPER(TRIM(listings.web3_ticker)) != 'SAITO'
			          LIMIT 1
			       ), '')
			       ELSE listing_sales.web3_ticker
			     END,
			     web3_amount = CASE
			       WHEN listing_sales.web3_amount = '' THEN IFNULL((
			         SELECT TRIM(listings.web3_amount) FROM listings
			          WHERE listings.signature = listing_sales.signature
			            AND listings.block_hash_listed = listing_sales.block_hash_listed
			            AND TRIM(listings.web3_ticker) != ''
			            AND UPPER(TRIM(listings.web3_ticker)) != 'SAITO'
			          LIMIT 1
			       ), '')
			       ELSE listing_sales.web3_amount
				   END
			 WHERE event_type = 'sale'`
    );

    await db.exec(
      `CREATE INDEX IF NOT EXISTS listing_sales_seller_canonical_idx
         ON listing_sales (seller, longest_chain_sold, event_type)`
    );

    await db.run(
      `UPDATE listings
				  SET settlement_pending = 1,
				      block_id_sold = 0,
				      longest_chain_sold = 0,
				      updated_at = $updated_at
				WHERE block_id_sold = -1`,
      { $updated_at: Date.now() }
    );
  }

  returnSchemaStatements(filename) {
    const fs = this.app.storage.returnFileSystem();
    if (!fs?.readFileSync) {
      throw new Error('filesystem unavailable');
    }
    return fs
      .readFileSync(`${__dirname}/../sql/${filename}`, 'utf8')
      .split(';')
      .map((statement) => statement.replace(/^(?:\s*--[^\n]*)+/, '').trim())
      .filter(Boolean);
  }

  /**
   * Move live databases from order identity by signature alone to identity by
   * (order_tx_sig, block_hash_received). Both legacy constraints are standalone
   * indexes rather than inline column constraints, so they can be dropped in place
   * without rebuilding the table. Existing rows hold at most one inclusion per
   * signature, so the copy cannot violate either composite key.
   */
  async migrateOrderInclusionUniqueness() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }

    try {
      const legacy = await this.returnLegacyOrderIndexes(db);

      await db.exec('BEGIN IMMEDIATE');
      try {
        for (const index of legacy) {
          await db.exec(`DROP INDEX ${quoteIdentifier(index.name)}`);
        }
        await db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(ORDERS_INCLUSION_INDEX)}
					 ON orders (order_tx_sig, block_hash_received)`
        );
        await db.exec(
          `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(ORDERS_PAYMENT_INCLUSION_INDEX)}
					 ON orders (payment_tx_sig, payment_output_index, block_hash_received)`
        );
        await db.exec('COMMIT');
      } catch (err) {
        try {
          await db.exec('ROLLBACK');
        } catch (_) {
          // ignore rollback failure; original error is what matters
        }
        throw err;
      }
    } catch (err) {
      // Leaving the legacy constraints in place keeps the pre-inclusion behaviour
      // (a re-included purchase tx is ignored) rather than stopping the module.
      console.error('Store Database: orders inclusion migration failed', err?.message || err);
    }
  }

  /**
   * Unique order indexes that predate inclusion identity, matched on their columns so
   * a renamed index is still found. Anything already carrying block_hash_received is
   * left alone, which makes the migration idempotent.
   */
  async returnLegacyOrderIndexes(db) {
    const legacy_shapes = [['order_tx_sig'], ['payment_tx_sig', 'payment_output_index']];
    const indexes = await db.all(`PRAGMA index_list('orders')`);
    const found = [];

    for (const index of indexes || []) {
      if (!Number(index.unique)) {
        continue;
      }
      const columns = await db.all(`PRAGMA index_info(${quoteIdentifier(index.name)})`);
      const names = (columns || []).map((column) => column.name);
      const is_legacy = legacy_shapes.some(
        (shape) =>
          shape.length === names.length && shape.every((column, i) => column === names[i])
      );
      if (is_legacy) {
        found.push(index);
      }
    }

    return found;
  }

  /**
   * Move live databases from UNIQUE(signature) to UNIQUE(signature, block_hash_listed).
   * SQLite cannot drop an inline column constraint, so a legacy table is rebuilt in
   * place. Existing rows hold at most one inclusion per signature, so the copy cannot
   * violate the composite key.
   */
  async migrateListingInclusionUniqueness() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }

    try {
      const legacy = await this.returnLegacySignatureIndex(db);
      if (legacy && legacy.origin === 'c') {
        await db.exec(`DROP INDEX ${quoteIdentifier(legacy.name)}`);
      } else if (legacy) {
        await this.rebuildListingsWithoutSignatureUnique(db);
      }
      await db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdentifier(LISTINGS_INCLUSION_INDEX)}
				 ON listings (signature, block_hash_listed)`
      );
    } catch (err) {
      // Leaving the legacy constraint in place keeps the pre-inclusion behaviour
      // (a re-included listing tx is ignored) rather than stopping the module.
      console.error('Store Database: listings inclusion migration failed', err?.message || err);
    }
  }

  /** The unique index enforcing signature-only listing identity, if one still exists. */
  async returnLegacySignatureIndex(db) {
    const indexes = await db.all(`PRAGMA index_list('listings')`);
    for (const index of indexes || []) {
      if (!Number(index.unique)) {
        continue;
      }
      const columns = await db.all(`PRAGMA index_info(${quoteIdentifier(index.name)})`);
      if (columns.length === 1 && columns[0].name === 'signature') {
        return index;
      }
    }
    return null;
  }

  /**
   * Recreate listings from sql/listings.sql, keeping the rows and any retired column
   * the live table still carries. The definition is replayed verbatim so a migrated
   * database is indistinguishable from a fresh install.
   */
  async rebuildListingsWithoutSignatureUnique(db) {
    const statements = this.returnListingsSchemaStatements();
    if (!statements.some((sql) => /^CREATE\s+TABLE\b/i.test(sql))) {
      throw new Error('sql/listings.sql does not define the listings table');
    }

    const existing = await db.all(`PRAGMA table_info('listings')`);
    if (!existing?.length) {
      throw new Error('listings table is missing');
    }
    const snapshot = quoteIdentifier(LISTINGS_MIGRATION_TABLE);

    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.exec(`DROP TABLE IF EXISTS ${snapshot}`);
      await db.exec(`CREATE TABLE ${snapshot} AS SELECT * FROM listings`);
      await db.exec('DROP TABLE listings');
      for (const sql of statements) {
        await db.exec(sql);
      }

      const rebuilt = await db.all(`PRAGMA table_info('listings')`);
      const rebuilt_names = new Set((rebuilt || []).map((column) => column.name));
      for (const column of existing) {
        if (rebuilt_names.has(column.name)) {
          continue;
        }
        // Column this checkout no longer defines but the live table still carries:
        // re-add it exactly as it was so schema audits see no drift.
        const type = String(column.type || '').trim() || 'TEXT';
        const has_default = column.dflt_value !== null && column.dflt_value !== undefined;
        // ADD COLUMN can only assert NOT NULL when it has a default to backfill with.
        const not_null = Number(column.notnull) === 1 && has_default ? ' NOT NULL' : '';
        const fallback = has_default ? ` DEFAULT ${column.dflt_value}` : '';
        await db.exec(
          `ALTER TABLE listings
					 ADD COLUMN ${columnIdentifier(column.name)} ${type}${not_null}${fallback}`
        );
      }

      const copied = existing.map((column) => quoteIdentifier(column.name)).join(', ');
      await db.exec(`INSERT INTO listings (${copied}) SELECT ${copied} FROM ${snapshot}`);
      await db.exec(`DROP TABLE ${snapshot}`);
      await db.exec('COMMIT');
    } catch (err) {
      try {
        await db.exec('ROLLBACK');
      } catch (_) {
        // ignore rollback failure; original error is what matters
      }
      throw err;
    }
  }

  returnListingsSchemaStatements() {
    return this.returnSchemaStatements('listings.sql');
  }

  async migrateListingChainFields() {
    const migrations = [
      `UPDATE listings
			 SET block_id_listed = block_id,
			     block_hash_listed = block_hash,
			     transaction_id_listed = transaction_id,
			     longest_chain_listed = longest_chain
			 WHERE block_id_listed = 0 AND block_id != 0`,
      `UPDATE listings
			 SET longest_chain_sold = 1
			 WHERE block_id_sold = 0 AND spent = 1 AND block_id != 0`,
      `UPDATE listings
			 SET block_id_sold = block_id,
			     block_hash_sold = block_hash,
			     transaction_id_sold = transaction_id,
			     longest_chain_sold = longest_chain
			 WHERE block_id_sold = 0 AND spent = 1 AND block_id != 0`
    ];

    for (const sql of migrations) {
      try {
        await this.app.storage.runDatabase(sql, {}, this.dbname);
      } catch (err) {
        // legacy columns may be absent on fresh installs
      }
    }
  }

  async migrateOrderChainFields() {
    const migrations = [
      `UPDATE orders
			 SET block_id_received = block_id_added,
			     block_hash_received = block_hash_added,
			     transaction_id_received = transaction_id_added,
			     longest_chain_received = longest_chain_added
			 WHERE block_id_received = 0 AND block_id_added != 0`,
      `UPDATE orders
			 SET block_id_fulfilled = block_id_confirmed,
			     block_hash_fulfilled = block_hash_confirmed,
			     transaction_id_fulfilled = transaction_id_confirmed,
			     longest_chain_fulfilled = longest_chain_confirmed
			 WHERE block_id_fulfilled = 0 AND block_id_confirmed != 0`
    ];

    for (const sql of migrations) {
      try {
        await this.app.storage.runDatabase(sql, {}, this.dbname);
      } catch (err) {
        // legacy columns may be absent on fresh installs
      }
    }
  }

  /** Rename legacy payment_* crypto columns on orders. */
  async migrateOrderCryptoFieldNames() {
    const renames = [
      ['payment_utxo_slip', 'utxo_slip'],
      ['payment_access_hash', 'access_hash'],
      ['payment_access_script', 'access_script'],
      ['payment_p2sh_address', 'p2sh_address']
    ];

    for (const [from, to] of renames) {
      try {
        await this.app.storage.runDatabase(
          `ALTER TABLE orders RENAME COLUMN ${from} TO ${to}`,
          {},
          this.dbname
        );
      } catch (err) {
        // already renamed or column absent on fresh installs
      }
    }
  }

  // --- listings (authoritative: one row per listing transaction) ---

  async insertListing(row) {
    const risk =
      row.risk === 'Low' ||
      row.risk === 'Medium' ||
      row.risk === 'High' ||
      row.risk === 'Dangerous'
        ? row.risk
        : '';
    const sql = `INSERT INTO listings (
			  signature, nft_id, seller, category, market_category, quantity, price, web3_ticker, web3_amount,
			  access_hash, access_script, p2sh_address, slip_id,
			  block_id_listed, block_hash_listed, transaction_id_listed, longest_chain_listed,
			  block_id_sold, block_hash_sold, transaction_id_sold, longest_chain_sold,
			  settlement_pending, on_chain,
			  utxo_slip1, utxo_slip2, utxo_slip3,
			  created_at, updated_at, risk, approved
			) VALUES (
			  $signature, $nft_id, $seller, $category, $market_category, $quantity, $price, $web3_ticker, $web3_amount,
			  $access_hash, $access_script, $p2sh_address, $slip_id,
			  $block_id_listed, $block_hash_listed, $transaction_id_listed, $longest_chain_listed,
			  $block_id_sold, $block_hash_sold, $transaction_id_sold, $longest_chain_sold,
			  $settlement_pending, $on_chain,
			  $utxo_slip1, $utxo_slip2, $utxo_slip3,
			  $created_at, $updated_at, $risk, $approved
			)`;
    const params = {
      $signature: row.signature,
      $nft_id: row.nft_id,
      $seller: row.seller || '',
      $category: row.category == null ? '' : String(row.category),
      $market_category: String(row.market_category || ''),
      $quantity: Number(row.quantity ?? 1),
      $price: Number(row.price ?? 0),
      $web3_ticker: String(row.web3_ticker || '').trim().toUpperCase(),
      $web3_amount: String(row.web3_amount || '').trim(),
      $access_hash: row.access_hash || '',
      $access_script: row.access_script || '',
      $p2sh_address: row.p2sh_address || '',
      $slip_id: row.slip_id ?? 0,
      $block_id_listed: row.block_id_listed ?? row.block_id ?? 0,
      $block_hash_listed: row.block_hash_listed || row.block_hash || '',
      $transaction_id_listed: row.transaction_id_listed ?? row.transaction_id ?? 0,
      $longest_chain_listed: row.longest_chain_listed ?? row.longest_chain ?? 1,
      $block_id_sold: row.block_id_sold ?? 0,
      $block_hash_sold: row.block_hash_sold || '',
      $transaction_id_sold: row.transaction_id_sold ?? 0,
      $longest_chain_sold: row.longest_chain_sold ?? 0,
      $settlement_pending: Number(row.settlement_pending ?? 0) ? 1 : 0,
      $on_chain: row.on_chain ?? 1,
      $utxo_slip1: row.utxo_slip1 || '',
      $utxo_slip2: row.utxo_slip2 || '',
      $utxo_slip3: row.utxo_slip3 || '',
      $created_at: row.created_at,
      $updated_at: row.updated_at,
      $risk: risk,
      $approved: Number(row.approved ?? 0) || 0
    };

    // Bypass runDatabase so insert failures surface (runDatabase swallows errors).
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new Error('Store database unavailable');
    }
    await db.run(sql, params);
  }

  /** One exact inclusion of a listing transaction. */
  async returnListingBySignatureAndBlockHash(signature, block_hash_listed) {
    const res = await this._queryListings(
      `SELECT * FROM listings
			 WHERE signature = $signature AND block_hash_listed = $block_hash_listed
			 LIMIT 1`,
      {
        $signature: String(signature || ''),
        $block_hash_listed: String(block_hash_listed || '')
      }
    );
    return res?.[0] || null;
  }

  async updateListingSeller(signature, block_hash_listed, seller) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new Error('Store database unavailable');
    }
    return db.run(
      `UPDATE listings
			 SET seller = $seller, updated_at = $updated_at
			 WHERE signature = $signature AND block_hash_listed = $block_hash_listed`,
      {
        $signature: String(signature || ''),
        $block_hash_listed: String(block_hash_listed || ''),
        $seller: String(seller || ''),
        $updated_at: Date.now()
      }
    );
  }

  /**
   * The inclusion a listing transaction currently has on the longest chain. Inventory
   * operations must use this row: its slips are the ones the chain can still spend.
   */
  async returnCanonicalListingBySignature(signature) {
    const res = await this._queryListings(
      `SELECT * FROM listings
			 WHERE signature = $signature
			   AND on_chain = 1
			   AND longest_chain_listed = 1
			 ORDER BY block_id_listed DESC, id DESC
			 LIMIT 1`,
      { $signature: String(signature || '') }
    );
    return res?.[0] || null;
  }

  /**
   * Newest moderation decision for this seller and NFT.
   * 1 = approved, 2 = pending review, -1 = rejected. 0 = none.
   * A partial sale relists the remainder under a new signature; callers use
   * this so that decision follows the NFT instead of the spent transaction.
   */
  async returnLatestNftModeration(nft_id, seller) {
    const id = String(nft_id || '').trim();
    const key = String(seller || '').trim();
    if (!id || !key) {
      return 0;
    }

    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT approved FROM listings
				 WHERE nft_id = $nft_id
				   AND seller = $seller
				   AND approved != 0
				 ORDER BY block_id_listed DESC, id DESC
				 LIMIT 1`,
        { $nft_id: id, $seller: key },
        this.dbname
      );
      const approved = Number(res?.[0]?.approved ?? 0);
      if (approved === 1 || approved === 2 || approved === -1) {
        return approved;
      }
    } catch (err) {
      return 0;
    }
    return 0;
  }

  /** Newest stored inclusion of a listing transaction, on the longest chain or not. */
  async returnLatestListingInclusion(signature) {
    const res = await this._queryListings(
      `SELECT * FROM listings
			 WHERE signature = $signature
			 ORDER BY block_id_listed DESC, id DESC
			 LIMIT 1`,
      { $signature: String(signature || '') }
    );
    return res?.[0] || null;
  }

  /**
   * WHERE clause selecting exactly one inclusion of $signature: the given block hash
   * when the caller knows which inclusion it spent, otherwise the canonical row.
   */
  _listingInclusionWhere(block_hash_listed = null) {
    if (block_hash_listed === null || block_hash_listed === undefined) {
      return {
        sql: `id = (
					  SELECT id FROM listings
					   WHERE signature = $signature
					     AND on_chain = 1
					     AND longest_chain_listed = 1
					   ORDER BY block_id_listed DESC, id DESC
					   LIMIT 1
					)`,
        params: {}
      };
    }
    return {
      sql: 'signature = $signature AND block_hash_listed = $block_hash_listed',
      params: { $block_hash_listed: String(block_hash_listed) }
    };
  }

  /**
   * Listed on the longest chain, not reserved locally, and no sale inclusion
   * of this listing inclusion is currently canonical.
   */
  _availableListingWhere(alias = 'listings') {
    const table = String(alias || 'listings');
    return `${table}.on_chain = 1
				   AND ${table}.longest_chain_listed = 1
				   AND ${table}.settlement_pending = 0
				   AND NOT EXISTS (
				     SELECT 1 FROM listing_sales
				      WHERE listing_sales.signature = ${table}.signature
				        AND listing_sales.block_hash_listed = ${table}.block_hash_listed
				        AND listing_sales.longest_chain_sold = 1
				   )`;
  }

  /** A sale inclusion of this listing inclusion is on the longest chain. */
  _canonicalSaleWhere() {
    return `EXISTS (
				     SELECT 1 FROM listing_sales
				      WHERE listing_sales.signature = listings.signature
				        AND listing_sales.block_hash_listed = listings.block_hash_listed
				        AND listing_sales.longest_chain_sold = 1
				        AND listing_sales.event_type = 'sale'
				   )`;
  }

  async returnSpendableListingsForBucket(nft_id, price, limit = 1) {
    try {
      return await this._queryListings(
        `SELECT * FROM listings
				 WHERE nft_id = $nft_id AND price = $price
				   AND ${this._availableListingWhere()}
				 ORDER BY created_at ASC, id ASC
				 LIMIT $limit`,
        { $nft_id: nft_id, $price: Number(price), $limit: Number(limit) || 1 }
      );
    } catch (err) {
      return [];
    }
  }

  async returnLowestSatisfyingPriceForNft(nft_id, max_price, quantity) {
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT price, SUM(quantity) AS total_quantity
				 FROM listings
				 WHERE nft_id = $nft_id AND price <= $max_price
				   AND ${this._availableListingWhere()}
				 GROUP BY price
				 HAVING SUM(quantity) >= $quantity
				 ORDER BY price ASC
				 LIMIT 1`,
        {
          $nft_id: nft_id,
          $max_price: Number(max_price),
          $quantity: Number(quantity) || 1
        },
        this.dbname
      );
      if (!res?.[0]) {
        return null;
      }
      return Number(res[0].price);
    } catch (err) {
      return null;
    }
  }

  async returnActiveListingForBucket(nft_id, price) {
    const rows = await this.returnSpendableListingsForBucket(nft_id, price, 1);
    return rows?.[0] || null;
  }

  async returnAllActiveListingRows() {
    try {
      return await this._queryListings(
        `SELECT * FROM listings
				 WHERE ${this._availableListingWhere()}
				 ORDER BY created_at ASC`
      );
    } catch (err) {
      return [];
    }
  }

  /**
   * Inclusions that stored the three output slips. Not filtered by availability:
   * the fulfillment match is the outpoint, including an inclusion whose last
   * sale is currently off the longest chain.
   */
  async returnListingRowsForSpendMatch() {
    try {
      return await this._queryListings(
				        `SELECT *
				   FROM listings
				  WHERE utxo_slip1 != ''
				    AND utxo_slip2 != ''
				    AND utxo_slip3 != ''`
      );
    } catch (err) {
      return [];
    }
  }

  async countListingsInBlock(block_id, block_hash) {
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS n
				   FROM listings
				  WHERE block_id_listed = $block_id
				    AND block_hash_listed = $block_hash`,
        {
          $block_id: Number(block_id ?? 0),
          $block_hash: String(block_hash ?? '')
        },
        this.dbname
      );
      return Number(rows?.[0]?.n ?? 0);
    } catch (err) {
      return 0;
    }
  }

  async countListingSalesForBlock(block_id, block_hash) {
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS n
				   FROM listing_sales
				  WHERE block_id_sold = $block_id
				    AND block_hash_sold = $block_hash`,
        {
          $block_id: Number(block_id ?? 0),
          $block_hash: String(block_hash ?? '')
        },
        this.dbname
      );
      return Number(rows?.[0]?.n ?? 0);
    } catch (err) {
      return 0;
    }
  }

  async revealListingsInBlock(block_id, block_hash) {
    await this.app.storage.runDatabase(
      `UPDATE listings SET longest_chain_listed = 1
			  WHERE block_id_listed = $block_id AND block_hash_listed = $block_hash`,
      {
        $block_id: Number(block_id) || 0,
        $block_hash: String(block_hash || '')
      },
      this.dbname
    );
  }

  /**
   * Record one fulfillment block's sale of a single listing inclusion.
   * A different fulfillment block inserts its own listing_sales row.
   * block_hash_listed is the inclusion whose outpoints were spent. It is required.
   * The columns on listings are a snapshot of this canonical sale, not the reorg key.
   */
  async markListingSold(
    signature,
    {
      block_hash_listed = null,
      sold_block_id = 0,
      sold_block_hash = '',
      sold_transaction_id = 0,
      note = '',
      buyer = '',
      quantity_sold = 0,
      sold_at = 0,
      inbound_payment_uuid = '',
      transfer_uuid = '',
      event_type = 'sale'
    } = {},
    now = Date.now()
  ) {
    const listed_hash =
      block_hash_listed === null || block_hash_listed === undefined
        ? ''
        : String(block_hash_listed);
    if (!listed_hash) {
      console.warn('Store: refusing to record a sale without the listing inclusion hash', signature);
      return;
    }
    const inclusion = await this.returnListingBySignatureAndBlockHash(signature, listed_hash);
    if (!inclusion) {
      return;
    }

    const sale_hash = String(sold_block_hash || '');
    if (!sale_hash) {
      return;
    }

    const sale_ticker = event_type === 'sale' ? web3SaleTicker(inclusion.web3_ticker) : '';
    const params = {
      $signature: String(signature || ''),
      $block_hash_listed: String(inclusion.block_hash_listed || ''),
      $block_id_sold: Number(sold_block_id ?? 0),
      $block_hash_sold: sale_hash,
      $transaction_id_sold: Number(sold_transaction_id ?? 0),
      $note: String(note || ''),
      $buyer: String(buyer || ''),
      $quantity_sold: Math.max(0, Number(quantity_sold ?? 0) || 0),
      $sold_at: Number(sold_at || now) || now,
      $created_at: now,
      $updated_at: now,
      $seller: String(inclusion.seller || ''),
      $web3_ticker: sale_ticker,
      $web3_amount: sale_ticker ? String(inclusion.web3_amount || '').trim() : '',
      $inbound_payment_uuid: String(inbound_payment_uuid || '').trim(),
      $transfer_uuid: String(transfer_uuid || '').trim(),
      $event_type: String(event_type || 'sale')
    };

    // The confirmed sale is committed before the listing snapshot is updated.
    // A failure in that snapshot must not erase the sale record.
    await this.withImmediateTransaction(async (db) => {
      await db.run(
        `INSERT INTO listing_sales (
					  signature, block_hash_listed,
					  block_id_sold, block_hash_sold, transaction_id_sold, longest_chain_sold,
					  buyer, note, quantity_sold, sold_at, created_at, updated_at,
					  seller, web3_ticker, web3_amount, inbound_payment_uuid, transfer_uuid, event_type
					) VALUES (
					  $signature, $block_hash_listed,
					  $block_id_sold, $block_hash_sold, $transaction_id_sold, 1,
					  $buyer, $note, $quantity_sold, $sold_at, $created_at, $updated_at,
					  $seller, $web3_ticker, $web3_amount, $inbound_payment_uuid, $transfer_uuid, $event_type
					)
					ON CONFLICT(signature, block_hash_listed, block_hash_sold) DO UPDATE SET
					  block_id_sold = excluded.block_id_sold,
					  transaction_id_sold = excluded.transaction_id_sold,
					  longest_chain_sold = 1,
					  buyer = excluded.buyer,
					  note = excluded.note,
					  quantity_sold = excluded.quantity_sold,
					  sold_at = excluded.sold_at,
					  updated_at = excluded.updated_at,
					  seller = excluded.seller,
					  web3_ticker = excluded.web3_ticker,
					  web3_amount = excluded.web3_amount,
					  inbound_payment_uuid = CASE
					    WHEN listing_sales.inbound_payment_uuid = '' THEN excluded.inbound_payment_uuid
					    ELSE listing_sales.inbound_payment_uuid
					  END,
					  event_type = excluded.event_type,
					  transfer_uuid = CASE
					    WHEN listing_sales.transfer_uuid = '' THEN excluded.transfer_uuid
					    ELSE listing_sales.transfer_uuid
					  END`,
        params
      );
    });

    const listingParams = {
      $block_id_sold: params.$block_id_sold,
      $block_hash_sold: params.$block_hash_sold,
      $transaction_id_sold: params.$transaction_id_sold,
      $note: params.$note,
      $buyer: params.$buyer,
      $quantity_sold: params.$quantity_sold,
      $sold_at: params.$sold_at,
      $updated_at: params.$updated_at,
      $signature: params.$signature,
      $block_hash_listed: params.$block_hash_listed
    };
    try {
      const db = await this.app.storage.returnDatabaseByName(this.dbname);
      await db.run(
        `UPDATE listings
				 SET block_id_sold = $block_id_sold,
				     block_hash_sold = $block_hash_sold,
				     transaction_id_sold = $transaction_id_sold,
				     longest_chain_sold = 1,
				     settlement_pending = 0,
				     note = $note,
				     buyer = $buyer,
				     quantity_sold = $quantity_sold,
				     sold_at = $sold_at,
				     updated_at = $updated_at
				 WHERE signature = $signature AND block_hash_listed = $block_hash_listed`,
        listingParams
      );
    } catch (err) {
      console.error('Store: listing update failed after the sale was recorded', {
        signature: params.$signature,
        block_hash_listed: params.$block_hash_listed,
        block_hash_sold: params.$block_hash_sold,
        transaction_id_sold: params.$transaction_id_sold,
        error: err?.message || String(err)
      });
      return { sale_recorded: true, listing_updated: false, listing_error: err };
    }
    return { sale_recorded: true, listing_updated: true };
  }

  /**
   * Unprocessed web3 sales for one seller. A sale already reserved by a
   * withdrawal request is omitted. Classification into pending and eligible
   * proceeds belongs to Withdrawals.
   */
  async returnWeb3WithdrawalBalances(seller = '') {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    try {
      return (
        (await this.app.storage.queryDatabase(
          `SELECT web3_ticker, web3_amount, quantity_sold, block_id_sold, longest_chain_sold
				 FROM listing_sales
				 WHERE seller = $seller
				   AND event_type = 'sale'
				   AND web3_payment_withdrawal_processed = 0
				   AND IFNULL(web3_payment_withdrawal_request, '') = ''
				   AND TRIM(web3_ticker) != ''
				   AND UPPER(TRIM(web3_ticker)) != 'SAITO'`,
          { $seller: key },
          this.dbname
        )) || []
      );
    } catch (err) {
      return [];
    }
  }

  /**
   * Merchant-facing web3 payment rows for Withdrawals history and lifetime
   * receipts. Canonical sales are included even after withdrawal. Unprocessed
   * non-canonical sales are included so pending proceeds still have a matching
   * payment row. This does not change withdrawal eligibility.
   */
  async returnMerchantWeb3Payments(seller = '') {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    try {
      return (
        (await this.app.storage.queryDatabase(
          `SELECT listing_sales.id AS id,
                  listing_sales.sold_at AS sold_at,
                  listing_sales.quantity_sold AS quantity_sold,
                  listing_sales.web3_ticker AS web3_ticker,
                  listing_sales.web3_amount AS web3_amount,
                  listing_sales.signature AS signature,
                  listing_sales.block_hash_sold AS block_hash_sold,
                  listing_sales.block_id_sold AS block_id_sold,
                  listing_sales.longest_chain_sold AS longest_chain_sold,
                  listing_sales.inbound_payment_uuid AS inbound_payment_uuid,
                  listing_sales.web3_payment_withdrawal_processed AS withdrawal_processed,
                  listing_sales.web3_payment_withdrawal_request AS withdrawal_request,
                  IFNULL(summary.title, '') AS title
             FROM listing_sales
             LEFT JOIN listings
               ON listings.signature = listing_sales.signature
              AND listings.block_hash_listed = listing_sales.block_hash_listed
             LEFT JOIN summary
               ON summary.nft_id = listings.nft_id
              AND summary.price = listings.price
            WHERE listing_sales.seller = $seller
              AND listing_sales.event_type = 'sale'
              AND TRIM(listing_sales.web3_ticker) != ''
              AND UPPER(TRIM(listing_sales.web3_ticker)) != 'SAITO'
              AND (
                listing_sales.longest_chain_sold = 1
                OR (
                  listing_sales.web3_payment_withdrawal_processed = 0
                  AND IFNULL(listing_sales.web3_payment_withdrawal_request, '') = ''
                )
              )
            ORDER BY listing_sales.sold_at DESC, listing_sales.id DESC`,
          { $seller: key },
          this.dbname
        )) || []
      );
    } catch (err) {
      return [];
    }
  }

  /**
   * Local reservation so the queue does not build a second fulfillment before
   * the first one is in a block. Does not write sale identity or chain flags.
   * Matches an inclusion that is listed and not canonically sold, including one
   * whose last sale block is currently off-chain.
   */
  async markListingSettlementPending(signature, block_hash_listed = null, now = Date.now()) {
    const inclusion = this._listingInclusionWhere(block_hash_listed);
    await this.app.storage.runDatabase(
      `UPDATE listings
			 SET settlement_pending = 1,
			     updated_at = $updated_at
			 WHERE ${inclusion.sql}
			   AND longest_chain_listed = 1
			   AND settlement_pending = 0
			   AND NOT EXISTS (
			     SELECT 1 FROM listing_sales
			      WHERE listing_sales.signature = listings.signature
			        AND listing_sales.block_hash_listed = listings.block_hash_listed
			        AND listing_sales.longest_chain_sold = 1
			   )`,
      {
        ...inclusion.params,
        $signature: signature,
        $updated_at: now
      },
      this.dbname
    );
  }

  /**
   * Drop the local reservation. block_hash_listed narrows it when the caller
   * knows the inclusion. Sale identity is left untouched.
   */
  async clearListingSettlementPending(signature, block_hash_listed = null, now = Date.now()) {
    const params = {
      $signature: signature,
      $updated_at: now
    };
    let inclusion_sql = '';
    if (block_hash_listed !== null && block_hash_listed !== undefined) {
      inclusion_sql = ' AND block_hash_listed = $block_hash_listed';
      params.$block_hash_listed = String(block_hash_listed);
    }
    await this.app.storage.runDatabase(
      `UPDATE listings
			 SET settlement_pending = 0,
			     updated_at = $updated_at
			 WHERE signature = $signature
			   AND settlement_pending = 1${inclusion_sql}`,
      params,
      this.dbname
    );
  }

  async sumListingQuantityForBucket(nft_id, price) {
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT COALESCE(SUM(quantity), 0) AS total_quantity
				 FROM listings
				 WHERE nft_id = $nft_id AND price = $price
				   AND ${this._availableListingWhere()}`,
        { $nft_id: nft_id, $price: Number(price) },
        this.dbname
      );
      return Number(res?.[0]?.total_quantity ?? 0);
    } catch (err) {
      return 0;
    }
  }

  // Non-reentrant: transaction callbacks must use db directly, not this helper.
  async withImmediateTransaction(fn) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new Error('Store database unavailable');
    }
    const previous = transactionTails.get(db) || Promise.resolve();
    const operation = previous.then(async () => {
      // If BEGIN fails, do not roll back another caller's transaction.
      await db.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(db);
        await db.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          await db.exec('ROLLBACK');
        } catch (rollbackError) {
          console.error('Store Database: rollback failed', rollbackError);
        }
        throw err;
      }
    });

    // Recover the queue after failure while preserving rejection for the caller.
    transactionTails.set(
      db,
      operation.then(
        () => undefined,
        () => undefined
      )
    );
    return operation;
  }

  /**
   * Reorg one block. Unwind hides remainder inclusions before the consumed
   * listing can become available. Wind marks the sale canonical before the
   * remainder inclusion becomes visible. Sale identity columns are not cleared.
   */
  async applyListingChainReorganization(block_id, block_hash, longest_chain, reveal_listings = true) {
    const on_lc = !!longest_chain;
    const id = Number(block_id) || 0;
    const hash = String(block_hash || '');
    const now = Date.now();
    const chain = { $block_id: id, $block_hash: hash };
    const params = { ...chain, $updated_at: now };

    await this.withImmediateTransaction(async (db) => {
      if (!on_lc) {
        await db.run(
          `UPDATE listings SET longest_chain_listed = 0
					 WHERE block_id_listed = $block_id AND block_hash_listed = $block_hash`,
          chain
        );
        await db.run(
          `UPDATE listing_sales
					 SET longest_chain_sold = 0, updated_at = $updated_at
					 WHERE block_id_sold = $block_id AND block_hash_sold = $block_hash`,
          params
        );
      } else {
        await db.run(
          `UPDATE listing_sales
					 SET longest_chain_sold = 1, updated_at = $updated_at
					 WHERE block_id_sold = $block_id AND block_hash_sold = $block_hash`,
          params
        );
      }
      await this.refreshSaleSnapshots(db, params);
      if (on_lc && reveal_listings) {
        await db.run(
          `UPDATE listings SET longest_chain_listed = 1
					 WHERE block_id_listed = $block_id AND block_hash_listed = $block_hash`,
          chain
        );
      }
    });
  }

  /**
   * Copy the canonical sale onto the listing snapshot when one exists.
   * When none does, keep the last sale identity, clear longest_chain_sold, and
   * set longest_chain_listed = -1 so the spent inclusion is not offered again.
   */
  async refreshSaleSnapshots(db, params) {
    await db.run(
      `UPDATE listings
			 SET block_id_sold = (
			       SELECT s.block_id_sold FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     block_hash_sold = (
			       SELECT s.block_hash_sold FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     transaction_id_sold = (
			       SELECT s.transaction_id_sold FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     longest_chain_sold = 1,
			     buyer = (
			       SELECT s.buyer FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     note = (
			       SELECT s.note FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     quantity_sold = (
			       SELECT s.quantity_sold FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     sold_at = (
			       SELECT s.sold_at FROM listing_sales s
			        WHERE s.signature = listings.signature
			          AND s.block_hash_listed = listings.block_hash_listed
			          AND s.longest_chain_sold = 1
			        ORDER BY s.block_id_sold DESC, s.id DESC
			        LIMIT 1
			     ),
			     updated_at = $updated_at
			 WHERE EXISTS (
			   SELECT 1 FROM listing_sales touched
			    WHERE touched.signature = listings.signature
			      AND touched.block_hash_listed = listings.block_hash_listed
			      AND touched.block_id_sold = $block_id
			      AND touched.block_hash_sold = $block_hash
			 )
			 AND EXISTS (
			   SELECT 1 FROM listing_sales canonical
			    WHERE canonical.signature = listings.signature
			      AND canonical.block_hash_listed = listings.block_hash_listed
			      AND canonical.longest_chain_sold = 1
			 )`,
      params
    );

    await db.run(
      `UPDATE listings
			 SET longest_chain_sold = 0,
			     longest_chain_listed = CASE WHEN EXISTS (
			       SELECT 1 FROM listing_sales touched
			        WHERE touched.signature = listings.signature
			          AND touched.block_hash_listed = listings.block_hash_listed
			          AND touched.block_id_sold = $block_id
			          AND touched.block_hash_sold = $block_hash
			          AND touched.event_type = 'atr'
			     ) THEN 1 ELSE -1 END,
			     updated_at = $updated_at
			 WHERE EXISTS (
			   SELECT 1 FROM listing_sales touched
			    WHERE touched.signature = listings.signature
			      AND touched.block_hash_listed = listings.block_hash_listed
			      AND touched.block_id_sold = $block_id
			      AND touched.block_hash_sold = $block_hash
			 )
			 AND NOT EXISTS (
			   SELECT 1 FROM listing_sales canonical
			    WHERE canonical.signature = listings.signature
			      AND canonical.block_hash_listed = listings.block_hash_listed
			      AND canonical.longest_chain_sold = 1
			 )`,
      params
    );
  }

  async returnListingSalesForBlock(block_id, block_hash) {
    try {
      return await this.app.storage.queryDatabase(
        `SELECT * FROM listing_sales
				 WHERE block_id_sold = $block_id AND block_hash_sold = $block_hash`,
        {
          $block_id: Number(block_id) || 0,
          $block_hash: String(block_hash || '')
        },
        this.dbname
      );
    } catch (err) {
      return [];
    }
  }

  async returnBucketsAffectedByBlock(block_id, block_hash) {
    try {
      return await this.app.storage.queryDatabase(
        `SELECT DISTINCT nft_id, price FROM listings
				 WHERE (block_id_listed = $block_id AND block_hash_listed = $block_hash)
				    OR EXISTS (
				      SELECT 1 FROM listing_sales s
				       WHERE s.signature = listings.signature
				         AND s.block_hash_listed = listings.block_hash_listed
				         AND s.block_id_sold = $block_id
				         AND s.block_hash_sold = $block_hash
				    )`,
        {
          $block_id: Number(block_id) || 0,
          $block_hash: String(block_hash || '')
        },
        this.dbname
      );
    } catch (err) {
      return [];
    }
  }

  // An NFT filter selects the cheapest available listing, oldest first on ties.
  async returnActiveListingsForSeller(seller = '', nft_id = '') {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    try {
      return await this._queryListings(
        `SELECT * FROM listings
				 WHERE seller = $seller
				   AND ${this._availableListingWhere()}
				   ${nft_id ? 'AND nft_id = $nft_id AND quantity > 0' : ''}
				 ORDER BY ${nft_id ? 'price ASC, created_at ASC, id ASC LIMIT 1' : 'created_at DESC'}`,
        nft_id ? { $seller: key, $nft_id: nft_id } : { $seller: key }
      );
    } catch (err) {
      return [];
    }
  }

  _sellerListingWhere(status = 'active') {
    if (status === 'sold') {
      // Exclude seller-initiated delists (buyer set to seller as a self-sale).
      // Buyer is the snapshot of the canonical sale, refreshed with that sale.
      return `on_chain = 1
				   AND longest_chain_listed = 1
				   AND ${this._canonicalSaleWhere()}
				   AND buyer != ''
				   AND buyer != seller`;
    }
    return this._availableListingWhere();
  }

  async countPendingModerationListings() {
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS total FROM listings
				 WHERE ${this._sellerListingWhere('active')}
				   AND approved = 2`,
        {},
        this.dbname
      );
      return Number(res?.[0]?.total ?? 0) || 0;
    } catch (err) {
      return 0;
    }
  }

  _moderationSortClause(sort = 'created_at', direction = 'desc') {
    const columns = {
      seller: 'listings.seller',
      title: "COALESCE(summary.title, '')",
      price: 'listings.price',
      created_at: 'listings.created_at',
      listed: 'listings.created_at',
      risk: `CASE listings.risk
			  WHEN 'Dangerous' THEN 4
			  WHEN 'High' THEN 3
			  WHEN 'Medium' THEN 2
			  WHEN 'Low' THEN 1
			  ELSE 0
			END`
    };
    const column = columns[String(sort || '').trim()] || columns.created_at;
    const dir = String(direction || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    return `${column} ${dir}, listings.signature ASC`;
  }

  async returnPendingModerationPage({
    offset = 0,
    page_size = 24,
    sort = 'created_at',
    direction = 'desc'
  } = {}) {
    const params = {
      $limit: Math.max(1, Number(page_size) || 24),
      $offset: Math.max(0, Number(offset) || 0)
    };
    const order = this._moderationSortClause(sort, direction);
    try {
      return await this._queryListings(
        `SELECT listings.* FROM listings
				 LEFT JOIN summary
				   ON summary.nft_id = listings.nft_id
				  AND summary.price = listings.price
				 WHERE ${this._sellerListingWhere('active')}
				   AND listings.approved = 2
				 ORDER BY ${order}
				 LIMIT $limit OFFSET $offset`,
        params
      );
    } catch (err) {
      return [];
    }
  }

  /**
   * Moderator action: 2 → 1 (approve) or 2 → -1 (reject).
   * No-op / fail if the row is no longer pending.
   * Decided on the canonical inclusion but written to every inclusion of the same
   * transaction, so the decision survives a reorg back onto another inclusion.
   */
  async moderatePendingListing(signature, action = '') {
    const sig = String(signature || '').trim();
    const next = String(action || '').toLowerCase() === 'reject' ? -1 : 1;
    if (!sig) {
      return { ok: false, err: 'Listing signature required' };
    }

    const row = await this.returnCanonicalListingBySignature(sig);
    if (!row) {
      return { ok: false, err: 'Listing not found' };
    }
    if (Number(row.approved ?? 0) !== 2) {
      return {
        ok: false,
        err: 'No longer pending',
        approved: Number(row.approved ?? 0)
      };
    }

    await this.app.storage.runDatabase(
      `UPDATE listings SET approved = $approved
			 WHERE signature = $signature AND approved = 2`,
      { $signature: sig, $approved: next },
      this.dbname
    );

    const updated = await this.returnCanonicalListingBySignature(sig);
    const approved = Number(updated?.approved ?? 0);
    if (approved !== next) {
      return {
        ok: false,
        err: 'No longer pending',
        approved
      };
    }
    return { ok: true, approved };
  }

  /**
   * Main Store eligibility: active listing AND (seller IN whitelist OR approved = 1).
   * Empty whitelist is valid — approved listings still qualify.
   */
  _marketplaceEligibilityClause(whitelist_sellers = [], alias = '') {
    const seller = alias ? `${alias}.seller` : 'seller';
    const approved = alias ? `${alias}.approved` : 'approved';
    const keys = [
      ...new Set(
        (Array.isArray(whitelist_sellers) ? whitelist_sellers : [])
          .map((key) => String(key || '').trim())
          .filter(Boolean)
      )
    ];
    const params = {};
    if (!keys.length) {
      return { sql: `${approved} = 1`, params };
    }

    const placeholders = keys.map((key, i) => {
      const name = `$seller_${i}`;
      params[name] = key;
      return name;
    });
    return {
      sql: `(${seller} IN (${placeholders.join(', ')}) OR ${approved} = 1)`,
      params
    };
  }

  async setListingApproved(signature, approved) {
    const sig = String(signature || '').trim();
    if (!sig) {
      return false;
    }
    const flag = approved ? 1 : 0;
    await this.app.storage.runDatabase(
      `UPDATE listings SET approved = $approved WHERE signature = $signature`,
      { $signature: sig, $approved: flag },
      this.dbname
    );
    const row = await this.returnCanonicalListingBySignature(sig);
    return Number(row?.approved ?? 0) === flag;
  }

  /**
   * Seller submission: 0 → 2, -1 → 2. Already pending/approved is a no-op.
   * Never writes 1 or -1.
   */
  async submitListingForMainStore(signature) {
    const sig = String(signature || '').trim();
    if (!sig) {
      return { ok: false, err: 'Listing signature required' };
    }

    const row = await this.returnCanonicalListingBySignature(sig);
    if (!row) {
      return { ok: false, err: 'Listing not found' };
    }

    const current = Number(row.approved ?? 0);
    if (current === 1 || current === 2) {
      return { ok: true, approved: current, unchanged: true };
    }
    if (current !== 0 && current !== -1) {
      return { ok: false, err: 'Unable to submit listing' };
    }

    await this.app.storage.runDatabase(
      `UPDATE listings SET approved = 2 WHERE signature = $signature AND approved IN (0, -1)`,
      { $signature: sig },
      this.dbname
    );

    const updated = await this.returnCanonicalListingBySignature(sig);
    const next = Number(updated?.approved ?? 0);
    if (next === 2) {
      return { ok: true, approved: 2 };
    }
    if (next === 1) {
      return { ok: true, approved: 1, unchanged: true };
    }
    return { ok: false, err: 'Unable to submit listing' };
  }

  /**
   * Available listings whose summary title or description matches search_term.
   * An empty term matches nothing. A seller key limits the rows to that store.
   * An empty key uses the main-store whitelist and approval rules.
   */
  async search({
    search_term = '',
    public_key = '',
    offset = 0,
    whitelist_sellers = []
  } = {}) {
    const term = String(search_term || '').trim();
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    if (!term) {
      return { listings: [], signatures: [], total: 0, offset: 0 };
    }

    const escaped = term.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
    const like = '%' + escaped + '%';
    const seller = String(public_key || '').trim();
    const params = { $term: like };
    let scope = '';
    if (seller) {
      scope = 'AND listings.seller = $public_key';
      params.$public_key = seller;
    } else {
      const eligibility = this._marketplaceEligibilityClause(whitelist_sellers);
      scope = `AND ${eligibility.sql}`;
      Object.assign(params, eligibility.params);
    }
    const where = `WHERE (summary.title LIKE $term ESCAPE '\\'
				        OR summary.description LIKE $term ESCAPE '\\')
				   AND ${this._availableListingWhere()}
				   ${scope}`;
    const join = `FROM listings
				 INNER JOIN summary
				    ON summary.nft_id = listings.nft_id
				   AND summary.price = listings.price`;
    const counted = await this.app.storage.queryDatabase(
      `SELECT COUNT(*) AS total ${join} ${where}`,
      params,
      this.dbname
    );
    const rows = await this._queryListings(
      `SELECT listings.* ${join}
				 ${where}
				 ORDER BY listings.created_at DESC, listings.signature ASC
				 LIMIT $limit OFFSET $offset`,
      { ...params, $limit: 24, $offset: start }
    );
    return {
      listings: rows || [],
      signatures: (rows || []).map((row) => String(row.signature || '')).filter(Boolean),
      total: Number(counted?.[0]?.total || 0),
      offset: start
    };
  }

  _listingOrderSql(order = 'updated') {
    if (order === 'featured') {
      return 'store_featured.sort_order ASC, listings.signature ASC';
    }
    if (order === 'alphabetical') {
      return `COALESCE(summary.title, '') COLLATE NOCASE ASC, listings.signature ASC`;
    }
    if (order === 'newest') {
      return 'listings.created_at DESC, listings.signature ASC';
    }
    return 'CASE WHEN listings.updated_at > 0 THEN listings.updated_at ELSE listings.created_at END DESC, listings.signature ASC';
  }

  /**
   * Seller front page: listings with no category, or a category the seller has removed.
   * Featured is this destination. It is not a row in store_categories.
   */
  _sellerFrontPageSql() {
    return `AND (
				     listings.category = ''
				     OR NOT EXISTS (
				       SELECT 1 FROM store_categories
				        WHERE store_categories.store_key = listings.seller
				          AND store_categories.category_id = listings.category
				          AND store_categories.category_id != 'featured'
				     )
				   )`;
  }

  /**
   * One active listing per featured NFT: the newest row that passes
   * availableListingWhere. Seller stores also require listings.seller = store_key.
   */
  _featuredListingSql(storeKey = '', eligibilitySql = '') {
    const seller_sql = storeKey ? 'AND l2.seller = listings.seller' : '';
    const inner_eligibility = eligibilitySql ? `AND ${eligibilitySql}` : '';
    return {
      join: `INNER JOIN store_featured
              ON lower(store_featured.nft_id) = lower(listings.nft_id)
             AND store_featured.store_key = $featured_store_key`,
      where: `AND listings.id = (
              SELECT l2.id FROM listings l2
               WHERE l2.nft_id = listings.nft_id
                 ${seller_sql}
                 AND ${this._availableListingWhere('l2')}
                 ${inner_eligibility}
               ORDER BY l2.created_at DESC, l2.id DESC
               LIMIT 1
            )`,
      params: { $featured_store_key: storeKey }
    };
  }

  async countMarketplaceListings({
    whitelist_sellers = [],
    category = '',
    featured = false,
    order = ''
  } = {}) {
    const filter = String(category || '').trim();
    const eligibility = this._marketplaceEligibilityClause(whitelist_sellers);
    const use_featured = !!featured;
    const featured_sql = use_featured ? this._featuredListingSql('', '') : null;
    const inner = use_featured ? this._marketplaceEligibilityClause(whitelist_sellers, 'l2') : null;
    const params = { ...eligibility.params, ...(featured_sql?.params || {}) };
    let category_sql = '';
    if (filter && !use_featured) {
      category_sql = ' AND listings.market_category = $category';
      params.$category = filter;
    }
    const featured_where = use_featured
      ? this._featuredListingSql('', inner.sql).where
      : '';
    const join = use_featured ? featured_sql.join : '';
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS total FROM listings
         ${join}
				 WHERE ${this._sellerListingWhere('active')}
				   AND ${eligibility.sql}${category_sql}
           ${featured_where}`,
        params,
        this.dbname
      );
      return Number(res?.[0]?.total ?? 0) || 0;
    } catch (err) {
      return 0;
    }
  }

  async returnMarketplaceListingsPage({
    whitelist_sellers = [],
    category = '',
    offset = 0,
    page_size = 24,
    featured = false,
    order = ''
  } = {}) {
    const filter = String(category || '').trim();
    const use_featured = !!featured;
    const eligibility = this._marketplaceEligibilityClause(whitelist_sellers);
    const inner = use_featured ? this._marketplaceEligibilityClause(whitelist_sellers, 'l2') : null;
    const featured_sql = use_featured ? this._featuredListingSql('', inner.sql) : null;
    const sort = use_featured ? 'featured' : order || (filter ? 'newest' : 'updated');
    const params = {
      ...eligibility.params,
      ...(featured_sql?.params || {}),
      $limit: Math.max(1, Number(page_size) || 24),
      $offset: Math.max(0, Number(offset) || 0)
    };
    let category_sql = '';
    if (filter && !use_featured) {
      category_sql = ' AND listings.market_category = $category';
      params.$category = filter;
    }
    const title_join =
      sort === 'alphabetical'
        ? `LEFT JOIN summary ON summary.nft_id = listings.nft_id AND summary.price = listings.price`
        : '';
    try {
      return await this._queryListings(
        `SELECT listings.* FROM listings
         ${title_join}
         ${featured_sql?.join || ''}
				 WHERE ${this._sellerListingWhere('active')}
				   AND ${eligibility.sql}${category_sql}
           ${featured_sql?.where || ''}
				 ORDER BY ${this._listingOrderSql(sort)}
				 LIMIT $limit OFFSET $offset`,
        params
      );
    } catch (err) {
      return [];
    }
  }

  async countListingsForSeller({
    seller = '',
    status = 'active',
    category = '',
    featured = false,
    order = ''
  } = {}) {
    const key = String(seller || '').trim();
    if (!key) {
      return 0;
    }
    const filter = String(category || '').trim();
    const use_featured = !!featured && status !== 'sold';
    const params = { $seller: key };
    let category_sql = '';
    if (use_featured) {
      category_sql = this._sellerFrontPageSql();
    } else if (filter) {
      category_sql = ' AND listings.category = $category';
      params.$category = filter;
    }
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS total FROM listings
				 WHERE listings.seller = $seller
				   AND ${this._sellerListingWhere(status)}${category_sql}`,
        params,
        this.dbname
      );
      return Number(res?.[0]?.total ?? 0) || 0;
    } catch (err) {
      return 0;
    }
  }

  async returnListingsPageForSeller({
    seller = '',
    status = 'active',
    category = '',
    offset = 0,
    page_size = 24,
    featured = false,
    order = ''
  } = {}) {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    const filter = String(category || '').trim();
    const use_featured = !!featured && status !== 'sold';
    const sort = status === 'sold' ? 'sold' : use_featured ? 'newest' : order || 'newest';
    const params = {
      $seller: key,
      $limit: Math.max(1, Number(page_size) || 24),
      $offset: Math.max(0, Number(offset) || 0)
    };
    let category_sql = '';
    if (use_featured) {
      category_sql = this._sellerFrontPageSql();
    } else if (filter) {
      category_sql = ' AND listings.category = $category';
      params.$category = filter;
    }
    const title_join =
      sort === 'alphabetical'
        ? `LEFT JOIN summary ON summary.nft_id = listings.nft_id AND summary.price = listings.price`
        : '';
    const order_sql =
      sort === 'sold'
        ? 'CASE WHEN listings.sold_at > 0 THEN listings.sold_at ELSE listings.updated_at END DESC, listings.block_id_sold DESC, listings.signature ASC'
        : this._listingOrderSql(sort);
    try {
      return await this._queryListings(
        `SELECT listings.* FROM listings
         ${title_join}
				 WHERE listings.seller = $seller
				   AND ${this._sellerListingWhere(status)}${category_sql}
				 ORDER BY ${order_sql}
				 LIMIT $limit OFFSET $offset`,
        params
      );
    } catch (err) {
      return [];
    }
  }

  /**
   * Merchant home figures from canonical listings and sale inclusions.
   * Sales are longest-chain sale events with a buyer who is not the seller.
   * Revenue stays split by denomination. Pending purchases are orders that
   * have not been confirmed. Nothing here is estimated.
   */
  async returnMerchantHome(seller = '') {
    const key = String(seller || '').trim();
    const empty = {
      seller: key,
      active_listings: 0,
      published_listings: 0,
      sales_count: 0,
      pending_purchases: 0,
      saito_nolan: '0',
      web3_revenue: [],
      customized: false,
      activity: []
    };
    if (!key) {
      return empty;
    }

    const active_listings = await this.countListingsForSeller({ seller: key, status: 'active' });
    const sales_count = await this.countListingsForSeller({ seller: key, status: 'sold' });
    let published_listings = 0;
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS total FROM listings
          WHERE seller = $seller
            AND on_chain = 1
            AND longest_chain_listed = 1`,
        { $seller: key },
        this.dbname
      );
      published_listings = Number(res?.[0]?.total ?? 0) || 0;
    } catch (err) {
      published_listings = 0;
    }

    let pending_purchases = 0;
    try {
      const res = await this.app.storage.queryDatabase(
        `SELECT COUNT(*) AS total FROM orders
          WHERE status IN ('pending', 'unconfirmed')
            AND longest_chain_received = 1
            AND EXISTS (
              SELECT 1 FROM listings
               WHERE listings.seller = $seller
                 AND listings.nft_id = orders.nft_id
                 AND listings.on_chain = 1
                 AND listings.longest_chain_listed = 1
            )`,
        { $seller: key },
        this.dbname
      );
      pending_purchases = Number(res?.[0]?.total ?? 0) || 0;
    } catch (err) {
      pending_purchases = 0;
    }

    const categories = await this.returnStoreCategories(key);
    const featured = await this.returnFeaturedConfig(key);
    const pins = await this.returnFeaturedNftIds(key);
    const identity = await this.returnStoreIdentity(key);
    const customized =
      Boolean(String(identity.name || '').trim()) ||
      Boolean(String(identity.description || '').trim()) ||
      Boolean(String(identity.logo || '').trim()) ||
      (categories || []).length > 0 ||
      String(featured?.name || '') !== 'Featured Items' ||
      Number(featured?.visible) === 0 ||
      (pins || []).length > 0;

    let sale_rows = [];
    try {
      sale_rows =
        (await this.app.storage.queryDatabase(
          `SELECT listing_sales.sold_at AS at,
                  listing_sales.buyer AS buyer,
                  listing_sales.quantity_sold AS quantity_sold,
                  listing_sales.web3_ticker AS web3_ticker,
                  listing_sales.web3_amount AS web3_amount,
                  listing_sales.block_hash_sold AS reference,
                  listings.price AS price,
                  listings.quantity AS quantity,
                  listings.signature AS signature,
                  IFNULL(summary.title, '') AS title
             FROM listing_sales
             JOIN listings
               ON listings.signature = listing_sales.signature
              AND listings.block_hash_listed = listing_sales.block_hash_listed
             LEFT JOIN summary
               ON summary.nft_id = listings.nft_id
              AND summary.price = listings.price
            WHERE listing_sales.seller = $seller
              AND listing_sales.longest_chain_sold = 1
              AND listing_sales.event_type = 'sale'
              AND listing_sales.buyer != ''
              AND listing_sales.buyer != listing_sales.seller
            ORDER BY listing_sales.sold_at DESC, listing_sales.id DESC`,
          { $seller: key },
          this.dbname
        )) || [];
    } catch (err) {
      sale_rows = [];
    }

    let saito = 0n;
    const web3 = {};
    for (const row of sale_rows) {
      const qty = this.merchantSaleQuantity(row);
      const ticker = web3SaleTicker(row.web3_ticker);
      if (ticker) {
        const earned = multiplyDecimalAmount(row.web3_amount, qty);
        if (earned && earned !== '0') {
          web3[ticker] = addDecimalAmounts(web3[ticker] || '0', earned);
        }
        continue;
      }
      try {
        const price = BigInt(row.price ?? 0);
        if (price > 0n) {
          saito += price * BigInt(qty);
        }
      } catch (err) {
        // Skip a non-integral Saito price rather than invent a total.
      }
    }

    let listing_rows = [];
    try {
      listing_rows =
        (await this.app.storage.queryDatabase(
          `SELECT listings.created_at AS at,
                  listings.price AS price,
                  listings.web3_ticker AS web3_ticker,
                  listings.web3_amount AS web3_amount,
                  listings.signature AS reference,
                  IFNULL(summary.title, '') AS title
             FROM listings
             LEFT JOIN summary
               ON summary.nft_id = listings.nft_id
              AND summary.price = listings.price
            WHERE listings.seller = $seller
              AND listings.on_chain = 1
              AND listings.longest_chain_listed = 1
            ORDER BY listings.created_at DESC, listings.id DESC
            LIMIT 8`,
          { $seller: key },
          this.dbname
        )) || [];
    } catch (err) {
      listing_rows = [];
    }

    const activity = [];
    for (const row of sale_rows.slice(0, 8)) {
      activity.push(this.merchantActivityFromSale(row));
    }
    for (const row of listing_rows) {
      activity.push(this.merchantActivityFromListing(row));
    }
    activity.sort((a, b) => Number(b.at || 0) - Number(a.at || 0));

    return {
      seller: key,
      active_listings,
      published_listings,
      sales_count,
      pending_purchases,
      saito_nolan: saito.toString(),
      web3_revenue: Object.keys(web3)
        .sort()
        .map((ticker) => ({ ticker, amount: web3[ticker] })),
      customized,
      activity: activity.slice(0, 8)
    };
  }

  merchantSaleQuantity(row = {}) {
    const sold = Math.floor(Number(row.quantity_sold) || 0);
    if (sold > 0) {
      return sold;
    }
    const listed = Math.floor(Number(row.quantity) || 0);
    return listed > 0 ? listed : 1;
  }

  merchantNolanTotal(price, quantity) {
    try {
      const unit = BigInt(price ?? 0);
      const qty = BigInt(Math.max(0, Number(quantity) || 0));
      if (unit <= 0n || qty <= 0n) {
        return '0';
      }
      return (unit * qty).toString();
    } catch (err) {
      return '0';
    }
  }

  merchantActivityFromSale(row = {}) {
    const ticker = web3SaleTicker(row.web3_ticker);
    const qty = this.merchantSaleQuantity(row);
    return {
      kind: 'sale',
      at: Number(row.at || 0) || 0,
      title: String(row.title || '').trim(),
      buyer: String(row.buyer || '').trim(),
      reference: String(row.reference || row.signature || ''),
      web3_ticker: ticker,
      web3_amount: ticker ? multiplyDecimalAmount(row.web3_amount, qty) : '',
      saito_nolan: ticker ? '0' : this.merchantNolanTotal(row.price, qty)
    };
  }

  merchantActivityFromListing(row = {}) {
    const ticker = web3SaleTicker(row.web3_ticker);
    let saito_nolan = '0';
    if (!ticker) {
      try {
        saito_nolan = BigInt(row.price ?? 0).toString();
      } catch (err) {
        saito_nolan = '0';
      }
    }
    return {
      kind: 'listing',
      at: Number(row.at || 0) || 0,
      title: String(row.title || '').trim(),
      buyer: '',
      reference: String(row.reference || ''),
      web3_ticker: ticker,
      web3_amount: ticker ? String(row.web3_amount || '').trim() : '',
      saito_nolan
    };
  }

  async returnSoldListingsForSeller(seller = '') {
    const key = String(seller || '').trim();
    if (!key) {
      return [];
    }
    try {
      return await this._queryListings(
        `SELECT * FROM listings
				 WHERE seller = $seller
				   AND ${this._sellerListingWhere('sold')}
				 ORDER BY CASE WHEN sold_at > 0 THEN sold_at ELSE updated_at END DESC, block_id_sold DESC, signature ASC`,
        { $seller: key }
      );
    } catch (err) {
      return [];
    }
  }

  async scanListingsForSummaryRebuild() {
    try {
      return await this.app.storage.queryDatabase(
        `SELECT nft_id, price, SUM(quantity) AS total_quantity
				 FROM listings
				 WHERE ${this._availableListingWhere()}
				 GROUP BY nft_id, price`,
        {},
        this.dbname
      );
    } catch (err) {
      console.log('Store Database: scanListingsForSummaryRebuild failed', err?.message);
      return [];
    }
  }

  // --- summary (derived market aggregate) ---

  async insertSummary(summary) {
    const sql = `INSERT INTO summary (
			  nft_id, price, web3_ticker, web3_amount, category, title, description, image,
			  quantity_available, updated_at
			) VALUES (
			  $nft_id, $price, $web3_ticker, $web3_amount, $category, $title, $description, $image,
			  $quantity_available, $updated_at
			)`;
    const params = {
      $nft_id: summary.nft_id,
      $price: Number(summary.price ?? 0),
      $web3_ticker: String(summary.web3_ticker || '').trim().toUpperCase(),
      $web3_amount: String(summary.web3_amount || '').trim(),
      $category: summary.category == null ? '' : String(summary.category),
      $title: summary.title || '',
      $description: summary.description || '',
      $image: summary.image ?? null,
      $quantity_available: Number(summary.quantity_available ?? 0),
      $updated_at: summary.updated_at ?? Date.now()
    };

    // Bypass runDatabase so insert failures surface (runDatabase swallows errors).
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new Error('Store database unavailable');
    }
    await db.run(sql, params);
  }

  async updateSummaryWeb3(nft_id, price, { web3_ticker = '', web3_amount = '' } = {}) {
    await this.app.storage.runDatabase(
      `UPDATE summary
			    SET web3_ticker = $web3_ticker, web3_amount = $web3_amount
			  WHERE nft_id = $nft_id AND price = $price`,
      {
        $nft_id: nft_id,
        $price: Number(price ?? 0),
        $web3_ticker: String(web3_ticker || '').trim().toUpperCase(),
        $web3_amount: String(web3_amount || '').trim()
      },
      this.dbname
    );
  }

  async returnSummary(summary_id) {
    const res = await this.app.storage.queryDatabase(
      `SELECT * FROM summary WHERE id = $id LIMIT 1`,
      { $id: Number(summary_id) },
      this.dbname
    );
    return res?.[0] || null;
  }

  async returnSummaryByBucket(nft_id, price) {
    const res = await this.app.storage.queryDatabase(
      `SELECT * FROM summary WHERE nft_id = $nft_id AND price = $price LIMIT 1`,
      { $nft_id: nft_id, $price: Number(price) },
      this.dbname
    );
    return res?.[0] || null;
  }

  async loadAllSummaries() {
    try {
      return await this.app.storage.queryDatabase(`SELECT * FROM summary`, {}, this.dbname);
    } catch (err) {
      return [];
    }
  }

  async clearSummaries() {
    await this.app.storage.runDatabase(`DELETE FROM summary`, {}, this.dbname);
  }

  /**
   * Atomically replace the entire summary table (DELETE + INSERTs).
   * Uses the shared SQLite connection's BEGIN/COMMIT so readers on this
   * connection never observe a half-rebuilt table if the rebuild fails.
   */
  async replaceAllSummaries(rows = []) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new Error('Store database unavailable');
    }

    const insert_sql = `INSERT INTO summary (
			  nft_id, price, category, title, description, image,
			  quantity_available, updated_at
			) VALUES (
			  $nft_id, $price, $category, $title, $description, $image,
			  $quantity_available, $updated_at
			)`;

    await db.exec('BEGIN IMMEDIATE');
    try {
      await db.run(`DELETE FROM summary`);
      for (const summary of rows || []) {
        await db.run(insert_sql, {
          $nft_id: summary.nft_id,
          $price: Number(summary.price ?? 0),
          $category: summary.category == null ? '' : String(summary.category),
          $title: summary.title || '',
          $description: summary.description || '',
          $image: summary.image ?? null,
          $quantity_available: Number(summary.quantity_available ?? 0),
          $updated_at: summary.updated_at ?? Date.now()
        });
      }
      await db.exec('COMMIT');
    } catch (err) {
      try {
        await db.exec('ROLLBACK');
      } catch (_) {
        // ignore rollback failure; original error is what matters
      }
      throw err;
    }
  }

  async deleteSummaryByBucket(nft_id, price) {
    await this.app.storage.runDatabase(
      `DELETE FROM summary WHERE nft_id = $nft_id AND price = $price`,
      { $nft_id: nft_id, $price: Number(price) },
      this.dbname
    );
  }

  async updateSummaryAvailableByBucket(nft_id, price, quantity_available, now = Date.now()) {
    await this.app.storage.runDatabase(
      `UPDATE summary
			 SET quantity_available = $quantity_available,
			     updated_at = $updated_at
			 WHERE nft_id = $nft_id AND price = $price`,
      {
        $nft_id: nft_id,
        $price: Number(price),
        $quantity_available: Number(quantity_available ?? 0),
        $updated_at: now
      },
      this.dbname
    );
  }

  async updateSummaryMetadata(nft_id, price, { title = '', description = '' } = {}) {
    await this.app.storage.runDatabase(
      `UPDATE summary
			 SET title = CASE WHEN length($title) > 0 THEN $title ELSE title END,
			     description = CASE WHEN length($description) > 0 THEN $description ELSE description END,
			     updated_at = $updated_at
			 WHERE nft_id = $nft_id AND price = $price`,
      {
        $nft_id: nft_id,
        $price: Number(price ?? 0),
        $title: String(title || ''),
        $description: String(description || ''),
        $updated_at: Date.now()
      },
      this.dbname
    );
  }

  async updateSummaryCategory(nft_id, price, category = '') {
    await this.app.storage.runDatabase(
      `UPDATE summary
			 SET category = $category,
			     updated_at = $updated_at
			 WHERE nft_id = $nft_id AND price = $price`,
      {
        $nft_id: nft_id,
        $price: Number(price ?? 0),
        $category: category == null ? '' : String(category),
        $updated_at: Date.now()
      },
      this.dbname
    );
  }

  // --- orders ---

  async insertOrder(order = {}) {
    // OR IGNORE makes re-delivery of an inclusion already on record an intentional
    // no-op; both unique indexes are inclusion-scoped, so a conflict can only mean
    // this exact (order_tx_sig, block_hash_received) row already exists.
    const now = Date.now();
    const res = await this.app.storage.runDatabase(
      `INSERT OR IGNORE INTO orders (
			  order_tx_sig, buyer, nft_id, price, quantity, note,
			  payment_tx_sig, payment_output_index, payment_amount, utxo_slip,
			  inbound_payment_uuid, transfer_uuid,
			  access_hash, access_script, p2sh_address,
			  block_id_received, block_hash_received, transaction_id_received, longest_chain_received,
			  settlement_tx_sig,
			  block_id_fulfilled, block_hash_fulfilled, transaction_id_fulfilled, longest_chain_fulfilled,
			  attempts, status,
			  created_at, updated_at
			) VALUES (
			  $order_tx_sig, $buyer, $nft_id, $price, $quantity, $note,
			  $payment_tx_sig, $payment_output_index, $payment_amount, $utxo_slip,
			  $inbound_payment_uuid, $transfer_uuid,
			  $access_hash, $access_script, $p2sh_address,
			  $block_id_received, $block_hash_received, $transaction_id_received, $longest_chain_received,
			  $settlement_tx_sig,
			  $block_id_fulfilled, $block_hash_fulfilled, $transaction_id_fulfilled, $longest_chain_fulfilled,
			  $attempts, $status,
			  $created_at, $updated_at
			)`,
      {
        $order_tx_sig: order.order_tx_sig || order.signature || '',
        $buyer: order.buyer || '',
        $nft_id: order.nft_id || '',
        $price: Number(order.price ?? 0),
        $quantity: Number(order.quantity ?? 1),
        $note: order.note || '',
        $payment_tx_sig: order.payment_tx_sig || order.order_tx_sig || order.signature || '',
        $payment_output_index: Number(order.payment_output_index ?? 0),
        $payment_amount: Number(order.payment_amount ?? 0),
        $utxo_slip: order.utxo_slip || order.payment_utxo_slip || '',
        $inbound_payment_uuid: order.inbound_payment_uuid || '',
        $transfer_uuid: order.transfer_uuid || '',
        $access_hash: order.access_hash || order.payment_access_hash || '',
        $access_script: order.access_script || order.payment_access_script || '',
        $p2sh_address: order.p2sh_address || order.payment_p2sh_address || '',
        $block_id_received: Number(
          order.block_id_received ?? order.block_id_added ?? order.block_id ?? 0
        ),
        $block_hash_received:
          order.block_hash_received || order.block_hash_added || order.block_hash || '',
        $transaction_id_received: Number(
          order.transaction_id_received ?? order.transaction_id_added ?? order.transaction_id ?? 0
        ),
        $longest_chain_received: order.longest_chain_received ?? order.longest_chain_added ?? 1,
        $settlement_tx_sig: order.settlement_tx_sig || '',
        $block_id_fulfilled: Number(order.block_id_fulfilled ?? 0),
        $block_hash_fulfilled: order.block_hash_fulfilled || '',
        $transaction_id_fulfilled: Number(order.transaction_id_fulfilled ?? 0),
        $longest_chain_fulfilled: order.longest_chain_fulfilled ?? 0,
        $attempts: Number(order.attempts ?? 0),
        $status: order.status || 'pending',
        $created_at: order.created_at || now,
        $updated_at: order.updated_at || now
      },
      this.dbname
    );
    return Number(res?.changes ?? 0);
  }

  async updateOrder(order_id, fields = {}, now = Date.now()) {
    const allowed = [
      'settlement_tx_sig',
      'settlement_tx',
      'block_id_fulfilled',
      'block_hash_fulfilled',
      'transaction_id_fulfilled',
      'longest_chain_fulfilled',
      'longest_chain_received',
      'attempts',
      'status'
    ];
    const sets = [];
    const id = Number(order_id);
    const params = { $id: id, $updated_at: now };

    for (const key of allowed) {
      if (fields[key] === undefined) {
        continue;
      }
      sets.push(`${key} = $${key}`);
      params[`$${key}`] = fields[key];
    }

    if (!sets.length) {
      return { changes: 0 };
    }

    sets.push('updated_at = $updated_at');
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new OrderUpdateError('Store database unavailable', { orderId: id, kind: 'driver' });
    }
    let result;
    try {
      result = await db.run(`UPDATE orders SET ${sets.join(', ')} WHERE id = $id`, params);
    } catch (err) {
      throw new OrderUpdateError(`Order ${id} update failed`, {
        orderId: id,
        kind: 'driver',
        cause: err
      });
    }
    const changes = Number(result?.changes ?? 0);
    if (changes !== 1) {
      throw new OrderUpdateError(`Order ${id} update affected ${changes} rows`, {
        orderId: id,
        kind: 'row_count',
        changes
      });
    }
    return { changes };
  }

  async incrementOrderAttempts(order_id, now = Date.now()) {
    await this.app.storage.runDatabase(
      `UPDATE orders SET attempts = attempts + 1, updated_at = $updated_at WHERE id = $id`,
      { $id: Number(order_id), $updated_at: now },
      this.dbname
    );

    const res = await this.app.storage.queryDatabase(
      `SELECT attempts FROM orders WHERE id = $id LIMIT 1`,
      { $id: Number(order_id) },
      this.dbname
    );
    return Number(res?.[0]?.attempts ?? 0);
  }

  /**
   * The canonical inclusion of a purchase transaction. Prefers the longest-chain row;
   * the block_id tiebreak only matters while a reorg notification is still in flight,
   * where the newest inclusion is the one the chain is converging on.
   */
  async returnOrderByTxSig(order_tx_sig) {
    const res = await this._queryOrders(
      `SELECT * FROM orders
			 WHERE order_tx_sig = $order_tx_sig
			 ORDER BY longest_chain_received DESC, block_id_received DESC, id DESC
			 LIMIT 1`,
      { $order_tx_sig: order_tx_sig }
    );
    return res?.[0] || null;
  }

  async returnOrderBySettlementSig(settlement_tx_sig) {
    const res = await this._queryOrders(
      `SELECT * FROM orders WHERE settlement_tx_sig = $settlement_tx_sig LIMIT 1`,
      { $settlement_tx_sig: settlement_tx_sig }
    );
    return res?.[0] || null;
  }

  async returnListingsWithSettlementPending() {
    try {
      return await this._queryListings(
        `SELECT * FROM listings
				 WHERE settlement_pending = 1`
      );
    } catch (err) {
      return [];
    }
  }

  async returnSettlingOrders() {
    try {
      return await this._queryOrders(
        // An orphaned inclusion can be left in 'unconfirmed' with a settlement that can
        // never confirm. Excluding it stops it reserving its listing while
        // processOrders() rebuilds reservations.
        `SELECT * FROM orders
				 WHERE status = 'unconfirmed'
				   AND settlement_tx_sig != ''
				   AND longest_chain_received = 1`
      );
    } catch (err) {
      return [];
    }
  }

  async returnPendingOrders() {
    try {
      return await this._queryOrders(
        // id ASC keeps the queue first-come-first-served across distinct purchases.
        // The NOT EXISTS clause only bites if two inclusions of one purchase are both
        // flagged longest-chain, which a reorg notification landing before the
        // confirmation insert can cause; the newer inclusion is the correct one.
        `SELECT * FROM orders
				 WHERE status IN ('pending', 'unconfirmed')
				   AND longest_chain_received = 1
				   AND NOT EXISTS (
				     SELECT 1 FROM orders newer
				     WHERE newer.order_tx_sig = orders.order_tx_sig
				       AND newer.longest_chain_received = 1
				       AND (newer.block_id_received > orders.block_id_received
				            OR (newer.block_id_received = orders.block_id_received
				                AND newer.id > orders.id))
				   )
				 ORDER BY id ASC`
      );
    } catch (err) {
      console.log('Store Database: returnPendingOrders failed', err?.message);
      return [];
    }
  }

  async returnOrphanedSettlingOrders() {
    try {
      return await this._queryOrders(
        `SELECT * FROM orders
				 WHERE status = 'unconfirmed'
				   AND longest_chain_received = 1
				   AND block_id_fulfilled > 0
				   AND longest_chain_fulfilled = 0`
      );
    } catch (err) {
      return [];
    }
  }

  async returnOrphanedFulfilledOrders() {
    try {
      return await this._queryOrders(
        `SELECT * FROM orders
				 WHERE status = 'confirmed'
				   AND longest_chain_received = 1
				   AND block_id_fulfilled > 0
				   AND longest_chain_fulfilled = 0`
      );
    } catch (err) {
      return [];
    }
  }

  async updateOrdersReceivedChainState(block_id, block_hash, longest_chain) {
    await this.app.storage.runDatabase(
      `UPDATE orders SET longest_chain_received = $longest_chain, updated_at = $updated_at
			 WHERE block_id_received = $block_id AND block_hash_received = $block_hash`,
      {
        $block_id: Number(block_id) || 0,
        $block_hash: String(block_hash || ''),
        $longest_chain: longest_chain ? 1 : 0,
        $updated_at: Date.now()
      },
      this.dbname
    );
  }

  async updateOrdersFulfilledChainState(block_id, block_hash, longest_chain) {
    await this.app.storage.runDatabase(
      `UPDATE orders SET longest_chain_fulfilled = $longest_chain, updated_at = $updated_at
			 WHERE block_id_fulfilled = $block_id AND block_hash_fulfilled = $block_hash`,
      {
        $block_id: Number(block_id) || 0,
        $block_hash: String(block_hash || ''),
        $longest_chain: longest_chain ? 1 : 0,
        $updated_at: Date.now()
      },
      this.dbname
    );
  }

  async claimRefundIntent(intent = {}) {
    const now = Date.now();
    const paymentSig = String(intent.payment_tx_sig || '').trim();
    const blockHash = String(intent.block_hash_received || '');
    const output = Number(intent.payment_output_index ?? 0);
    if (!paymentSig) {
      throw new Error('Refund intent is missing its payment transaction');
    }
    const orderId = Number(intent.order_id) || 0;
    await this.withImmediateTransaction(async (db) => {
      if (orderId) {
        const existing = await db.all(`SELECT status FROM orders WHERE id = $id`, { $id: orderId });
        if (existing?.[0]?.status === 'confirmed') {
          throw new Error(`Order ${orderId} is confirmed and is not refunded automatically`);
        }
        await db.run(
          `UPDATE orders
           SET status = 'unfulfillable', updated_at = $updated_at
           WHERE id = $id AND status IN ('pending', 'unconfirmed', 'unfulfillable')`,
          { $id: orderId, $updated_at: now }
        );
      }
      await db.run(
        `INSERT OR IGNORE INTO order_refunds (
           payment_tx_sig, payment_output_index, block_hash_received, block_id_received,
           order_tx_sig, order_id, buyer, refund_publickey, reason,
           utxo_slip, access_script, payment_amount, created_at, updated_at
         ) VALUES (
           $payment_tx_sig, $payment_output_index, $block_hash_received, $block_id_received,
           $order_tx_sig, $order_id, $buyer, $refund_publickey, $reason,
           $utxo_slip, $access_script, $payment_amount, $created_at, $updated_at
         )`,
        {
          $payment_tx_sig: paymentSig,
          $payment_output_index: output,
          $block_hash_received: blockHash,
          $block_id_received: Number(intent.block_id_received) || 0,
          $order_tx_sig: String(intent.order_tx_sig || ''),
          $order_id: orderId || null,
          $buyer: String(intent.buyer || ''),
          $refund_publickey: String(intent.refund_publickey || ''),
          $reason: String(intent.reason || ''),
          $utxo_slip: String(intent.utxo_slip || ''),
          $access_script: String(intent.access_script || ''),
          $payment_amount: Number(intent.payment_amount) || 0,
          $created_at: now,
          $updated_at: now
        }
      );
    });
    return this.returnRefundByPayment(paymentSig, output, blockHash);
  }

  async returnRefundByPayment(paymentSig, outputIndex, blockHash) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    const rows = await db.all(
      `SELECT * FROM order_refunds
       WHERE payment_tx_sig = $payment_tx_sig
         AND payment_output_index = $payment_output_index
         AND block_hash_received = $block_hash_received
       LIMIT 1`,
      {
        $payment_tx_sig: paymentSig,
        $payment_output_index: Number(outputIndex) || 0,
        $block_hash_received: String(blockHash || '')
      }
    );
    return rows?.[0] || null;
  }

  async returnRefundBySignature(signature) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    const rows = await db.all(
      `SELECT * FROM order_refunds WHERE refund_tx_sig = $signature LIMIT 1`,
      { $signature: String(signature || '') }
    );
    return rows?.[0] || null;
  }

  async returnRefundsNeedingAttention() {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    return db.all(
      `SELECT * FROM order_refunds
       WHERE refund_status IN ('', 'prepared', 'submitted', 'uncertain')
          OR (refund_status = 'confirmed' AND longest_chain_refunded = 0)
       ORDER BY id ASC`,
      {}
    );
  }

  async saveRefundTransactionIfEmpty(id, { signature, serialized, preparedAt }) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    const result = await db.run(
      `UPDATE order_refunds
       SET refund_tx_sig = $signature,
           refund_tx = $serialized,
           refund_status = 'prepared',
           refund_prepared_at = $prepared_at,
           updated_at = $prepared_at
       WHERE id = $id AND refund_tx_sig = '' AND refund_status = ''`,
      {
        $id: Number(id),
        $signature: signature,
        $serialized: serialized,
        $prepared_at: preparedAt
      }
    );
    return Number(result?.changes || 0) === 1;
  }

  async markRefundStatus(id, status, { error = '', attempts = null } = {}) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    const sets = ['refund_status = $status', 'last_error = $error', 'updated_at = $updated_at'];
    const params = {
      $id: Number(id),
      $status: status,
      $error: String(error || ''),
      $updated_at: Date.now()
    };
    if (attempts != null) {
      sets.push('refund_broadcast_attempts = $attempts');
      params.$attempts = Number(attempts);
    }
    await db.run(`UPDATE order_refunds SET ${sets.join(', ')} WHERE id = $id`, params);
  }

  async recordRefundInclusion(signature, inclusion) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    const result = await db.run(
      `UPDATE order_refunds
       SET refund_status = 'confirmed',
           block_id_refunded = $block_id,
           block_hash_refunded = $block_hash,
           transaction_id_refunded = $transaction_id,
           longest_chain_refunded = 1,
           last_error = '',
           updated_at = $updated_at
       WHERE refund_tx_sig = $signature`,
      {
        $signature: signature,
        $block_id: Number(inclusion.block_id) || 0,
        $block_hash: String(inclusion.block_hash || ''),
        $transaction_id: Number(inclusion.transaction_id) || 0,
        $updated_at: Date.now()
      }
    );
    return Number(result?.changes || 0);
  }

  async updateRefundChainState(block_id, block_hash, longest_chain) {
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      return;
    }
    if (longest_chain) {
      await db.run(
        `UPDATE order_refunds
         SET longest_chain_refunded = 1, updated_at = $updated_at
         WHERE block_id_refunded = $block_id AND block_hash_refunded = $block_hash
           AND refund_tx_sig != ''`,
        {
          $block_id: Number(block_id) || 0,
          $block_hash: String(block_hash || ''),
          $updated_at: Date.now()
        }
      );
      return;
    }
    await db.run(
      `UPDATE order_refunds
       SET longest_chain_refunded = 0,
           refund_status = CASE WHEN refund_status = 'confirmed' THEN 'uncertain' ELSE refund_status END,
           updated_at = $updated_at
       WHERE block_id_refunded = $block_id AND block_hash_refunded = $block_hash
         AND refund_tx_sig != ''`,
      {
        $block_id: Number(block_id) || 0,
        $block_hash: String(block_hash || ''),
        $updated_at: Date.now()
      }
    );
  }

  async returnStoreCategories(storeKey = '') {
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT category_id, name, sort_order, listing_order, visible
           FROM store_categories
          WHERE store_key = $store_key
            AND category_id != 'featured'
          ORDER BY sort_order ASC, category_id ASC`,
        { $store_key: String(storeKey || '') },
        this.dbname
      );
      return rows || [];
    } catch (err) {
      return [];
    }
  }

  async returnStoreIdentity(storeKey = '') {
    const empty = { name: '', description: '', logo: '', style: {}, updated_at: 0 };
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT name, description, logo, style, updated_at
           FROM store_identity
          WHERE store_key = $store_key`,
        { $store_key: String(storeKey || '') },
        this.dbname
      );
      const row = rows?.[0];
      if (!row) {
        return empty;
      }
      let style = {};
      try {
        const parsed = JSON.parse(String(row.style || ''));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          style = parsed;
        }
      } catch (err) {
        style = {};
      }
      return {
        name: String(row.name || ''),
        description: String(row.description || ''),
        logo: String(row.logo || ''),
        style,
        updated_at: Number(row.updated_at || 0) || 0
      };
    } catch (err) {
      return empty;
    }
  }

  async saveStoreIdentity(storeKey = '', { name = '', description = '', logo = '', style = {} } = {}) {
    const updated_at = Date.now();
    const stored = {};
    for (const key of ['primary', 'foreground', 'background', 'card']) {
      const colour = String(style?.[key] == null ? '' : style[key]).trim();
      if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(colour)) {
        stored[key] = colour;
      }
    }
    const row = {
      name: String(name || ''),
      description: String(description || ''),
      logo: String(logo || ''),
      style: stored,
      updated_at
    };
    const db = await this.app.storage.returnDatabaseByName(this.dbname);
    if (!db) {
      throw new Error('Store database unavailable');
    }
    await db.run(
      `INSERT INTO store_identity (store_key, name, description, logo, style, updated_at)
       VALUES ($store_key, $name, $description, $logo, $style, $updated_at)
       ON CONFLICT(store_key) DO UPDATE SET
         name = excluded.name,
         description = excluded.description,
         logo = excluded.logo,
         style = excluded.style,
         updated_at = excluded.updated_at`,
      {
        $store_key: String(storeKey || ''),
        $name: row.name,
        $description: row.description,
        $logo: row.logo,
        $style: Object.keys(stored).length ? JSON.stringify(stored) : '',
        $updated_at: updated_at
      }
    );
    return row;
  }

  async returnFeaturedName(storeKey = '') {
    const config = await this.returnFeaturedConfig(storeKey);
    return config.name;
  }

  async returnFeaturedConfig(storeKey = '') {
    const row = await this.returnStoreCategory(storeKey, 'featured');
    const fallback = String(storeKey || '') ? 'Featured Items' : 'Featured';
    const name = String(row?.name || '').trim() || fallback;
    const visible = row && Number(row.visible) === 0 ? 0 : 1;
    return { name, visible };
  }

  async returnStoreCategory(storeKey = '', categoryId = '') {
    const category_id = String(categoryId || '').trim();
    if (!category_id) {
      return null;
    }
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT category_id, name, sort_order, listing_order, visible
           FROM store_categories
          WHERE store_key = $store_key AND category_id = $category_id`,
        { $store_key: String(storeKey || ''), $category_id: category_id },
        this.dbname
      );
      return rows?.[0] || null;
    } catch (err) {
      return null;
    }
  }

  async returnFeaturedNftIds(storeKey = '') {
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT nft_id FROM store_featured
          WHERE store_key = $store_key
          ORDER BY sort_order ASC, nft_id ASC`,
        { $store_key: String(storeKey || '') },
        this.dbname
      );
      return (rows || []).map((row) => String(row.nft_id || ''));
    } catch (err) {
      return [];
    }
  }

  async replaceStoreCategories(storeKey, categories = []) {
    const store_key = String(storeKey || '');
    await this.withImmediateTransaction(async (db) => {
      await db.run(`DELETE FROM store_categories WHERE store_key = $store_key`, {
        $store_key: store_key
      });
      for (const category of categories) {
        await db.run(
          `INSERT INTO store_categories (store_key, category_id, name, sort_order, listing_order, visible)
           VALUES ($store_key, $category_id, $name, $sort_order, $listing_order, $visible)`,
          {
            $store_key: store_key,
            $category_id: category.category_id,
            $name: category.name,
            $sort_order: Number(category.sort_order) || 0,
            $listing_order: category.listing_order === 'alphabetical' ? 'alphabetical' : 'newest',
            $visible: Number(category.visible) === 0 ? 0 : 1
          }
        );
      }
      if (store_key) {
        await db.run(
          `UPDATE listings
              SET category = ''
            WHERE seller = $store_key
              AND category != ''
              AND NOT EXISTS (
                SELECT 1 FROM store_categories
                 WHERE store_categories.store_key = $store_key
                   AND store_categories.category_id = listings.category
                   AND store_categories.category_id != 'featured'
              )`,
          { $store_key: store_key }
        );
      }
    });
  }

  async replaceStoreFeatured(storeKey, nftIds = []) {
    const store_key = String(storeKey || '');
    await this.withImmediateTransaction(async (db) => {
      await db.run(`DELETE FROM store_featured WHERE store_key = $store_key`, {
        $store_key: store_key
      });
      for (let index = 0; index < nftIds.length; index += 1) {
        await db.run(
          `INSERT INTO store_featured (store_key, nft_id, sort_order)
           VALUES ($store_key, $nft_id, $sort_order)`,
          { $store_key: store_key, $nft_id: nftIds[index], $sort_order: index }
        );
      }
    });
  }

  async nftHasActiveListing(nftId, { seller = '', marketplace = null } = {}) {
    const nft_id = String(nftId || '').trim().toLowerCase();
    if (!nft_id) {
      return false;
    }
    const params = { $nft_id: nft_id };
    let owner_sql = '';
    if (seller) {
      owner_sql = 'AND listings.seller = $seller';
      params.$seller = seller;
    }
    let eligibility_sql = '';
    if (marketplace) {
      const eligibility = this._marketplaceEligibilityClause(marketplace.whitelist_sellers || []);
      eligibility_sql = `AND ${eligibility.sql}`;
      Object.assign(params, eligibility.params);
    }
    try {
      const rows = await this.app.storage.queryDatabase(
        `SELECT listings.id FROM listings
          WHERE lower(listings.nft_id) = $nft_id
            ${owner_sql}
            AND ${this._availableListingWhere()}
            ${eligibility_sql}
          LIMIT 1`,
        params,
        this.dbname
      );
      return !!rows?.length;
    } catch (err) {
      return false;
    }
  }

  async setListingMarketCategory(signature, marketCategory = '') {
    const sig = String(signature || '').trim();
    const market_category = String(marketCategory || '').trim();
    if (!sig) {
      return { ok: false, err: 'Listing signature required' };
    }
    await this.app.storage.runDatabase(
      `UPDATE listings SET market_category = $market_category WHERE signature = $signature`,
      { $signature: sig, $market_category: market_category },
      this.dbname
    );
    return { ok: true, market_category };
  }

  // --- listing_sales / store_withdrawals ---

  async loadEligibleWithdrawalSales(seller, ticker) {
    const rows = await this.app.storage.queryDatabase(
      `SELECT transfer_uuid, inbound_payment_uuid, web3_amount, quantity_sold, block_id_sold
       FROM listing_sales
       WHERE seller = $seller
         AND UPPER(TRIM(web3_ticker)) = $ticker
         AND transfer_uuid <> ''
         AND inbound_payment_uuid <> ''
         AND web3_payment_withdrawal_processed = 0
         AND IFNULL(web3_payment_withdrawal_request, '') = ''
         AND longest_chain_sold = 1
         AND block_id_sold > 0`,
      { $seller: seller, $ticker: ticker },
      this.dbname
    );
    return rows || [];
  }

  /**
   * Reserve the quoted sales and insert the withdrawal in one transaction.
   * A sale that is no longer eligible aborts the whole reservation.
   */
  async reserveWithdrawal(withdrawal = {}, pairs = []) {
    const now = Number(withdrawal.created_at || Date.now());
    return this.withImmediateTransaction(async (db) => {
      for (const pair of pairs) {
        const result = await db.run(
          `UPDATE listing_sales
           SET web3_payment_withdrawal_request = $request,
               web3_payment_withdrawal_publickey = $sender,
               web3_payment_withdrawal_address = $address,
               web3_payment_withdrawal_created_at = $now,
               updated_at = $now
           WHERE seller = $seller
             AND transfer_uuid = $transfer
             AND inbound_payment_uuid = $payment
             AND UPPER(TRIM(web3_ticker)) = $ticker
             AND web3_payment_withdrawal_processed = 0
             AND IFNULL(web3_payment_withdrawal_request, '') = ''
             AND longest_chain_sold = 1`,
          {
            $request: withdrawal.request_id,
            $sender: withdrawal.requester_publickey,
            $address: withdrawal.withdrawal_address,
            $now: now,
            $seller: withdrawal.requester_publickey,
            $transfer: pair.transfer,
            $payment: pair.payment,
            $ticker: withdrawal.ticker
          }
        );
        if (Number(result?.changes || 0) !== 1) {
          throw new Error('The quoted proceeds are no longer eligible.');
        }
      }
      await db.run(
        `INSERT INTO store_withdrawals (
           request_id, requester_publickey, treasury_publickey, ticker,
           saito_amount, withdrawal_amount, withdrawal_address,
           transfer_uuids, payment_uuids, quote_timestamp, quote_signature, quote_data,
           saito_tx_sig, saito_tx, status, last_error, created_at, updated_at
         ) VALUES (
           $request_id, $requester, $treasury, $ticker,
           $saito_amount, $withdrawal_amount, $withdrawal_address,
           $transfer_uuids, $payment_uuids, $quote_timestamp, $quote_signature, $quote_data,
           $saito_tx_sig, $saito_tx, 'accepted', '', $now, $now
         )`,
        {
          $request_id: withdrawal.request_id,
          $requester: withdrawal.requester_publickey,
          $treasury: withdrawal.treasury_publickey,
          $ticker: withdrawal.ticker,
          $saito_amount: String(withdrawal.saito_amount ?? ''),
          $withdrawal_amount: String(withdrawal.withdrawal_amount ?? ''),
          $withdrawal_address: withdrawal.withdrawal_address,
          $transfer_uuids: withdrawal.transfer_uuids,
          $payment_uuids: withdrawal.payment_uuids,
          $quote_timestamp: withdrawal.quote_timestamp,
          $quote_signature: withdrawal.quote_signature,
          $quote_data: withdrawal.quote_data,
          $saito_tx_sig: withdrawal.saito_tx_sig,
          $saito_tx: withdrawal.saito_tx || '',
          $now: now
        }
      );
      return true;
    });
  }

  async loadWithdrawalByTransaction(signature) {
    const rows = await this.app.storage.queryDatabase(
      `SELECT * FROM store_withdrawals WHERE saito_tx_sig = $signature LIMIT 1`,
      { $signature: signature },
      this.dbname
    );
    return rows?.[0] || null;
  }

  async loadWithdrawalByRequest(requestId) {
    const rows = await this.app.storage.queryDatabase(
      `SELECT * FROM store_withdrawals WHERE request_id = $request LIMIT 1`,
      { $request: requestId },
      this.dbname
    );
    return rows?.[0] || null;
  }

  async loadWithdrawal(id) {
    const rows = await this.app.storage.queryDatabase(
      `SELECT * FROM store_withdrawals WHERE id = $id`,
      { $id: id },
      this.dbname
    );
    return rows?.[0] || null;
  }

  async updateWithdrawal(withdrawal = {}) {
    const id = withdrawal.id;
    const now = Number(withdrawal.updated_at || Date.now());
    if (withdrawal.status === 'submitted') {
      return this.app.storage.runDatabase(
        `UPDATE store_withdrawals
         SET status = 'submitted', last_error = '', mixin_transfer_id = $transfer, updated_at = $now
         WHERE id = $id AND status IN ('accepted', 'forward_failed')`,
        {
          $transfer: withdrawal.mixin_transfer_id,
          $now: now,
          $id: id
        },
        this.dbname
      );
    }
    return this.app.storage.runDatabase(
      `UPDATE store_withdrawals
       SET status = 'forward_failed', last_error = $error, updated_at = $now
       WHERE id = $id AND status IN ('accepted', 'forward_failed')`,
      {
        $error: withdrawal.last_error || '',
        $now: now,
        $id: id
      },
      this.dbname
    );
  }

  async listWithdrawals({ requester = '', statuses = [] } = {}) {
    const filters = [];
    const params = {};
    const key = String(requester || '').trim();
    if (key) {
      filters.push('requester_publickey = $requester');
      params.$requester = key;
    }
    const wanted = (Array.isArray(statuses) ? statuses : [])
      .map((status) => String(status || '').trim())
      .filter(Boolean);
    if (wanted.length) {
      filters.push(`status IN (${wanted.map((_, index) => `$status_${index}`).join(', ')})`);
      wanted.forEach((status, index) => {
        params[`$status_${index}`] = status;
      });
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = await this.app.storage.queryDatabase(
      `SELECT * FROM store_withdrawals ${where} ORDER BY created_at DESC, id DESC`,
      params,
      this.dbname
    );
    return rows || [];
  }

  async loadWithdrawalSales(requestId = '') {
    const request = String(requestId || '').trim();
    if (!request) {
      return [];
    }
    const rows = await this.app.storage.queryDatabase(
      `SELECT listing_sales.id AS sale_id,
              listing_sales.signature AS listing_signature,
              listing_sales.block_hash_listed AS block_hash_listed,
              listing_sales.sold_at AS sold_at,
              listing_sales.quantity_sold AS quantity_sold,
              listing_sales.web3_ticker AS web3_ticker,
              listing_sales.web3_amount AS web3_amount,
              listing_sales.seller AS seller,
              listing_sales.buyer AS buyer,
              listing_sales.block_id_sold AS block_id_sold,
              listing_sales.longest_chain_sold AS longest_chain_sold,
              listing_sales.transfer_uuid AS transfer_uuid,
              listing_sales.inbound_payment_uuid AS inbound_payment_uuid,
              listing_sales.web3_payment_withdrawal_request AS withdrawal_request,
              listing_sales.web3_payment_withdrawal_processed AS withdrawal_processed,
              listings.nft_id AS nft_id,
              IFNULL(summary.title, '') AS title,
              orders.order_tx_sig AS order_tx_sig,
              orders.payment_tx_sig AS payment_tx_sig,
              orders.status AS order_status,
              orders.inbound_payment_uuid AS order_payment_uuid,
              orders.transfer_uuid AS order_transfer_uuid
         FROM listing_sales
         LEFT JOIN listings
           ON listings.signature = listing_sales.signature
          AND listings.block_hash_listed = listing_sales.block_hash_listed
         LEFT JOIN summary
           ON summary.nft_id = listings.nft_id
          AND summary.price = listings.price
         LEFT JOIN orders
           ON orders.transfer_uuid = listing_sales.transfer_uuid
          AND orders.inbound_payment_uuid = listing_sales.inbound_payment_uuid
          AND orders.longest_chain_received = 1
        WHERE listing_sales.web3_payment_withdrawal_request = $request
        ORDER BY listing_sales.sold_at ASC, listing_sales.id ASC`,
      { $request: request },
      this.dbname
    );
    return rows || [];
  }

  async loadSalesByPaymentPairs(pairs = []) {
    const sales = [];
    for (const pair of pairs) {
      const transfer = String(pair?.transfer || '').trim();
      const payment = String(pair?.payment || '').trim();
      if (!transfer || !payment) {
        continue;
      }
      const rows = await this.app.storage.queryDatabase(
        `SELECT id, seller, web3_ticker, web3_amount, quantity_sold,
                transfer_uuid, inbound_payment_uuid,
                web3_payment_withdrawal_request, longest_chain_sold
           FROM listing_sales
          WHERE transfer_uuid = $transfer
            AND inbound_payment_uuid = $payment
          ORDER BY longest_chain_sold DESC, id DESC
          LIMIT 1`,
        { $transfer: transfer, $payment: payment },
        this.dbname
      );
      if (rows?.[0]) {
        sales.push(rows[0]);
      }
    }
    return sales;
  }

  /**
   * Complete or reject one outstanding withdrawal. Reservations stay in place.
   * The status predicate makes a second concurrent resolution a no-op.
   */
  async resolveWithdrawal({
    id,
    status,
    payment_reference = '',
    last_error = '',
    updated_at = Date.now()
  } = {}) {
    const next = String(status || '').trim();
    if (next !== 'completed' && next !== 'rejected') {
      throw new Error('A withdrawal can only be completed or rejected.');
    }
    return this.withImmediateTransaction(async (db) => {
      const result = await db.run(
        `UPDATE store_withdrawals
            SET status = $status,
                payment_reference = $payment_reference,
                last_error = CASE WHEN $status = 'rejected' THEN $last_error ELSE last_error END,
                updated_at = $updated_at
          WHERE id = $id
            AND status IN ('accepted', 'submitted', 'forward_failed')`,
        {
          $status: next,
          $payment_reference: next === 'completed' ? String(payment_reference || '') : '',
          $last_error: next === 'rejected' ? String(last_error || '') : '',
          $updated_at: Number(updated_at) || Date.now(),
          $id: id
        }
      );
      return result;
    });
  }
}

class OrderUpdateError extends Error {
  constructor(message, { orderId = 0, kind = 'driver', cause = null, changes = null } = {}) {
    super(message);
    this.name = 'OrderUpdateError';
    this.orderId = orderId;
    this.kind = kind;
    this.cause = cause;
    this.changes = changes;
  }
}

module.exports = Database;
module.exports.OrderUpdateError = OrderUpdateError;
