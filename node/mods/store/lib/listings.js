const SaitoNFT = require('../../../lib/saito/ui/saito-nft/saito-nft');
const Transaction = require('../../../lib/saito/transaction').default;
const { TransactionType } = require('saito-js/lib/transaction');
const { SlipType } = require('saito-js/lib/slip');
const {
  executeListingScript,
  returnCreatedNftTuples,
  returnSpentNftTuples
} = require('./scripting');
const { normalizeCategoryId, normalizeOffset, normalizePageSize } = require('./categories');
const {
  transactionIndexInBlock,
  slipPublicKey,
  serializeSlip,
  listingInputSlipJsonFromRecord,
  findInventoryTriple,
  normalizeSlipJson,
  returnListingSlipId
} = require('./helpers');
const { checkSecurityLevel } = require('../../../lib/helpers/security');
const Slip = require('../../../lib/saito/slip').default;

class Listings {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this._summary_write_depth = 0;
  }

  async catalogContext(store_key = '') {
    const categories = await this.mod.database.returnStoreCategories(store_key);
    const featuredConfig = await this.mod.database.returnFeaturedConfig(store_key);
    const featured_ids = await this.mod.database.returnFeaturedNftIds(store_key);
    const identity = await this.mod.database.returnStoreIdentity(store_key);
    return {
      categories,
      featured_name: featuredConfig.name,
      featured_visible: featuredConfig.visible,
      featured: featured_ids,
      identity: {
        name: identity.name,
        description: identity.description,
        has_logo: String(identity.logo || '').startsWith('data:image/'),
        logo_updated_at: identity.updated_at,
        style: identity.style && typeof identity.style === 'object' ? identity.style : {}
      }
    };
  }

  async load(data = {}, { sender = '', internal = false } = {}) {
    const listingsFromRows = async (rows, { sold = false, requireNft = true } = {}) => {
      const listings = [];
      for (const row of rows || []) {
        if (!row || (requireNft && !row.nft_id)) {
          continue;
        }

        const price = Number(row.price ?? 0);
        const qty = Math.max(0, Number(row.quantity ?? 0) || 0);
        const meta = row.nft_id
          ? (await this.mod.database.returnSummaryByBucket(row.nft_id, price)) || {}
          : {};
        const image = meta.image || (row.nft_id && this.mod.image_cache?.[row.nft_id]) || null;

        listings.push(
          new Listing(this.mod.app, this.mod, {
            nft_id: row.nft_id,
            seller: row.seller || '',
            category: String(row.category || ''),
            market_category: String(row.market_category || ''),
            title: String(meta.title || '').trim(),
            description: String(meta.description ?? '').trim(),
            image,
            price,
            web3_ticker: row.web3_ticker || meta.web3_ticker || '',
            web3_amount: row.web3_amount || meta.web3_amount || '',
            quantity: sold ? 0 : qty,
            quantity_available: sold ? 0 : qty,
            quantity_total: qty,
            listing_signature: row.signature || '',
            signature: row.signature || '',
            approved: Number(row.approved ?? 0),
            risk:
              row.risk === 'Low' ||
              row.risk === 'Medium' ||
              row.risk === 'High' ||
              row.risk === 'Dangerous'
                ? row.risk
                : '',
            created_at: Number(row.created_at || 0),
            updated_at: Number(row.updated_at || row.created_at || meta.updated_at || 0),
            status: sold ? 0 : 1,
            note: sold ? String(row.note || '') : '',
            buyer: sold ? String(row.buyer || '') : '',
            quantity_sold: sold
              ? Math.max(0, Number(row.quantity_sold ?? 0) || Number(row.quantity ?? 0) || 0)
              : 0,
            sold_at: sold ? Number(row.sold_at || 0) || Number(row.updated_at || 0) || 0 : 0,
            block_hash_listed: row.block_hash_listed || '',
            longest_chain_listed: Number(row.longest_chain_listed ?? 0),
            longest_chain_sold: Number(row.longest_chain_sold ?? 0),
            settlement_pending: Number(row.settlement_pending ?? 0),
            access_script: row.access_script || '',
            access_hash: row.access_hash || '',
            p2sh_address: row.p2sh_address || '',
            utxo_slip1: row.utxo_slip1 || '',
            utxo_slip2: row.utxo_slip2 || '',
            utxo_slip3: row.utxo_slip3 || ''
          })
        );
      }
      return listings;
    };

    if (internal) {
      if (data.spent_by) {
        const tx = data.spent_by;
        const includeSold = data.includeSold === true;
        const requireSpentNft = data.requireSpentNft !== false;
        if (requireSpentNft) {
          const spent_tuples = returnSpentNftTuples(tx);
          if (!spent_tuples.length) {
            return [];
          }
        }

        const rows = await this.mod.database.returnListingRowsForSpendMatch();
        const matched = [];
        for (const row of rows || []) {
          if (
            !includeSold &&
            Number(row.longest_chain_listed) === 1 &&
            Number(row.longest_chain_sold) === 1
          ) {
            continue;
          }
          const slip_json = listingInputSlipJsonFromRecord(row);
          if (!slip_json) {
            continue;
          }
          const anchored = slip_json.map((slip) => new Slip(undefined, normalizeSlipJson(slip)));
          const spent_here = anchored.every((expected) =>
            (tx.from || []).some(
              (input) =>
                Number(input?.blockId ?? input?.block_id ?? 0) === Number(expected.blockId ?? 0) &&
                Number(input?.txOrdinal ?? input?.tx_ordinal ?? 0) ===
                  Number(expected.txOrdinal ?? 0) &&
                Number(input?.index ?? 0) === Number(expected.index ?? 0)
            )
          );
          if (spent_here) {
            matched.push(row);
          }
        }
        return listingsFromRows(matched, { requireNft: false });
      }

      if (data.spend_match) {
        return listingsFromRows(await this.mod.database.returnListingRowsForSpendMatch(), {
          requireNft: false
        });
      }

      if (data.pending_moderation) {
        const size = normalizePageSize(data.page_size);
        let start = normalizeOffset(data.offset);
        const sort = String(data.sort || 'created_at');
        const direction = String(data.direction || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
        const empty = {
          listings: [],
          sort,
          direction,
          pagination: {
            offset: 0,
            page: 1,
            page_size: size,
            total: 0,
            total_pages: 0,
            has_next: false,
            has_previous: false
          }
        };
        if (this.app.BROWSER) {
          return empty;
        }

        let total = await this.mod.database.countPendingModerationListings();
        if (total > 0 && start >= total) {
          start = Math.floor((total - 1) / size) * size;
        }
        const rows =
          total > 0
            ? (await this.mod.database.returnPendingModerationPage({
                offset: start,
                page_size: size,
                sort,
                direction
              })) || []
            : [];
        const page = size > 0 ? Math.floor(start / size) + 1 : 1;
        return {
          listings: await listingsFromRows(rows, { sold: false }),
          sort,
          direction,
          pagination: {
            offset: start,
            page,
            page_size: size,
            total,
            total_pages: total === 0 ? 0 : Math.ceil(total / size),
            has_next: start + size < total,
            has_previous: start > 0 && total > 0
          }
        };
      }

      if (data.canonical) {
        const signature = String(data.signature || '').trim();
        if (!signature) {
          return [];
        }
        const row = await this.mod.database.returnCanonicalListingBySignature(signature);
        return row ? listingsFromRows([row]) : [];
      }

      if (data.active_for_seller) {
        const rows = await this.mod.database.returnActiveListingsForSeller(
          data.public_key || data.seller || '',
          data.nft_id || ''
        );
        return listingsFromRows(rows);
      }

      if (data.bucket) {
        const row = await this.mod.database.returnActiveListingForBucket(data.nft_id, data.price);
        return row ? listingsFromRows([row]) : [];
      }

      if (data.settlement_pending) {
        return listingsFromRows(await this.mod.database.returnListingsWithSettlementPending(), {
          requireNft: false
        });
      }

      if (data.spendable_bucket) {
        return listingsFromRows(
          await this.mod.database.returnSpendableListingsForBucket(
            data.nft_id,
            data.price,
            data.limit
          ),
          { requireNft: false }
        );
      }
    }

    const public_key = String(data.public_key || data.seller || '').trim();
    const signature = String(data.signature || '').trim();
    const nft_id = String(data.nft_id || '').trim();
    const search_term = String(data.search_term || '').trim();
    const status = String(data.status || 'active').toLowerCase();
    const featured = data.featured === true || data.featured === 1 || data.featured === '1';
    const include_spend =
      data.include_spend === true || data.include_spend === 1 || data.include_spend === '1';
    const catalog = await this.catalogContext(public_key);
    const emptySize = normalizePageSize(data.page_size);
    const base = {
      listings: [],
      public_key,
      category: String(data.category || ''),
      ...catalog,
      pagination: {
        offset: 0,
        page: 1,
        page_size: emptySize,
        total: 0,
        total_pages: 0,
        has_next: false,
        has_previous: false
      }
    };

    const publicListings = async (rows, { sold = false, includePrivate = false } = {}) => {
      const listings = await listingsFromRows(rows, { sold });
      if (!includePrivate) {
        for (const listing of listings) {
          listing.note = '';
          listing.buyer = '';
        }
      }
      return listings;
    };

    if (include_spend) {
      if (!sender || !signature) {
        return { err: 'Unauthorized', listings: [] };
      }
      const row = await this.mod.database.returnCanonicalListingBySignature(signature);
      const available =
        Number(row?.longest_chain_listed) === 1 &&
        Number(row?.longest_chain_sold) !== 1 &&
        Number(row?.settlement_pending) !== 1;
      if (!row || !available || String(row.seller || '') !== sender) {
        return { err: 'Listing spend data unavailable', listings: [] };
      }
      return {
        ...base,
        public_key: String(row.seller || ''),
        listings: await publicListings([row], {
          sold: false,
          includePrivate: true
        })
      };
    }

    if (signature || (public_key && nft_id)) {
      const row = signature
        ? await this.mod.database.returnCanonicalListingBySignature(signature)
        : (await this.mod.database.returnActiveListingsForSeller(public_key, nft_id))[0];
      const available =
        Number(row?.longest_chain_listed) === 1 &&
        Number(row?.longest_chain_sold) !== 1 &&
        Number(row?.settlement_pending) !== 1;
      if (!row || !available || Number(row.quantity) <= 0) {
        return { ...base, listings: [], err: signature || nft_id ? 'Listing unavailable' : undefined };
      }
      const includePrivate = Boolean(sender && sender === String(row.seller || ''));
      return {
        ...base,
        public_key: public_key || String(row.seller || ''),
        listings: await publicListings([row], { sold: false, includePrivate }),
        pagination: {
          offset: 0,
          page: 1,
          page_size: 1,
          total: 1,
          total_pages: 1,
          has_next: false,
          has_previous: false
        }
      };
    }

    if (search_term) {
      const result = await this.mod.database.search({
        search_term,
        public_key,
        offset: data.offset,
        whitelist_sellers: public_key ? [] : this.mod.returnMarketplaceWhitelist()
      });
      const listings = await publicListings(result.listings || [], { sold: false });
      const total = Number(result.total || 0);
      const offset = Number(result.offset || 0);
      const page_size = 24;
      return {
        ...base,
        listings,
        pagination: {
          offset,
          page: page_size > 0 ? Math.floor(offset / page_size) + 1 : 1,
          page_size,
          total,
          total_pages: total === 0 ? 0 : Math.ceil(total / page_size),
          has_next: offset + listings.length < total,
          has_previous: offset > 0 && total > 0
        }
      };
    }

    const size = normalizePageSize(data.page_size);
    let start = normalizeOffset(data.offset);
    const filter = String(data.category || '').trim();
    let rows = [];
    let total = 0;
    let sold = false;

    if (public_key) {
      const listing_status = status === 'sold' ? 'sold' : 'active';
      sold = listing_status === 'sold';
      let order = '';
      if (featured) {
        order = 'featured';
      } else if (filter) {
        const category_row = await this.mod.database.returnStoreCategory(public_key, filter);
        order = category_row?.listing_order === 'alphabetical' ? 'alphabetical' : 'newest';
      }
      total = await this.mod.database.countListingsForSeller({
        seller: public_key,
        status: listing_status,
        category: filter,
        featured,
        order
      });
      if (total > 0 && start >= total) {
        start = Math.floor((total - 1) / size) * size;
      }
      rows =
        total > 0
          ? (await this.mod.database.returnListingsPageForSeller({
              seller: public_key,
              status: listing_status,
              category: filter,
              featured,
              order,
              offset: start,
              page_size: size
            })) || []
          : [];
    } else {
      const whitelist_sellers = (this.mod.returnMarketplaceWhitelist() || [])
        .map((key) => String(key || '').trim())
        .filter(Boolean);
      let order = '';
      if (featured) {
        order = 'featured';
      } else if (filter) {
        const category_row = await this.mod.database.returnStoreCategory('', filter);
        order = category_row?.listing_order === 'alphabetical' ? 'alphabetical' : 'newest';
      }
      total = await this.mod.database.countMarketplaceListings({
        whitelist_sellers,
        category: filter,
        featured,
        order
      });
      if (total > 0 && start >= total) {
        start = Math.floor((total - 1) / size) * size;
      }
      rows =
        total > 0
          ? (await this.mod.database.returnMarketplaceListingsPage({
              whitelist_sellers,
              category: filter,
              featured,
              order,
              offset: start,
              page_size: size
            })) || []
          : [];
    }

    const page = size > 0 ? Math.floor(start / size) + 1 : 1;
    const includePrivate = Boolean(sold && sender && sender === public_key);
    return {
      ...base,
      category: filter,
      listings: await publicListings(rows, { sold, includePrivate }),
      pagination: {
        offset: start,
        page,
        page_size: size,
        total,
        total_pages: total === 0 ? 0 : Math.ceil(total / size),
        has_next: start + size < total,
        has_previous: start > 0 && total > 0
      }
    };
  }

  serializeSummaryTableWrites(fn) {
    if (this._summary_write_depth > 0) {
      return Promise.resolve().then(fn);
    }
    const run = this.mod._summary_mutation_tail.then(async () => {
      this._summary_write_depth += 1;
      try {
        return await fn();
      } finally {
        this._summary_write_depth -= 1;
      }
    });
    this.mod._summary_mutation_tail = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  async rebuildSummaryTable() {
    return this.serializeSummaryTableWrites(async () => {
      const entries = await this.mod.database.scanListingsForSummaryRebuild();
      for (const entry of entries || []) {
        await this.refreshSummaryTable(entry.nft_id, entry.price);
      }
    });
  }

  async listAsset(blk, tx) {
    if (Number(tx?.type) === TransactionType.ATR) {
      try {
        const source_tx = new Transaction();
        source_tx.deserialize(tx.data);
        if (!source_tx.signature || source_tx.signature !== tx.signature) {
          return;
        }

        const txmsg = source_tx.returnMessage();
        if (txmsg?.module !== 'Store' || txmsg?.request !== 'list-asset') {
          return;
        }

        const listing_key =
          slipPublicKey(this.app, txmsg.p2sh_address || '') || txmsg.p2sh_address || '';
        const owns_listing_tuple = returnCreatedNftTuples(tx).some(
          (tuple) => tuple.custody_public_key === listing_key
        );
        if (!listing_key || !owns_listing_tuple) {
          return;
        }

        const spent_rows = await this.load(
          { spent_by: tx, includeSold: true },
          { internal: true }
        );
        await this.removeListing(spent_rows, tx, blk, { event_type: 'atr' });
        await this.mod.orders.resetOrdersForFulfillment(spent_rows);
        await this.addListing(blk, tx, {
          sourceTx: source_tx,
          archive: false,
          txmsg
        });
      } catch (err) {
        console.error('Store: ATR listing processing failed', {
          signature: tx?.signature,
          error: err?.message || String(err)
        });
      }
      return;
    }

    console.log('Store: receiveListAssetTransaction start', tx.signature);

    const nft = new SaitoNFT(this.app, this.mod, tx, null);
    const txmsg = tx.returnMessage();

    if (txmsg.fulfill_sale) {
      await this.mod.orders.confirmOrder(blk, tx);
    } else {
      try {
        const spent_tuples = returnSpentNftTuples(tx);
        const created_tuples = returnCreatedNftTuples(tx);
        const slip_key =
          slipPublicKey(this.app, txmsg.p2sh_address || '') || txmsg.p2sh_address || '';

        if (
          spent_tuples.some((tuple) => tuple.custody_public_key === slip_key) &&
          created_tuples.some((tuple) => tuple.custody_public_key === slip_key) &&
          (await executeListingScript(this.app, txmsg.access_script || '', this.mod.store_public_key))
        ) {
          await this.removeListing(null, tx, blk);
        }

        await this.addListing(blk, tx, { txmsg });
      } catch (err) {
        console.error('Store: receiveListAssetTransaction failed', err);
        if (err?.stack) {
          console.error(err.stack);
        }
      }
    }

    try {
      const my_key = String(this.mod.publicKey || '').trim();
      const nft_type =
        (typeof nft.returnType === 'function' ? nft.returnType() : '') || nft.nft_type || '';
      const is_store_rental =
        nft_type === 'store-nft-rental' ||
        String(txmsg?.listing?.listing_mode || '').toLowerCase() === 'rent';

      if (!is_store_rental || !my_key) {
        return;
      }

      const created_tuples = returnCreatedNftTuples(tx);
      const to_me =
        String(txmsg?.fulfill_sale?.buyer || '') === my_key ||
        created_tuples.some((tuple) => tuple.custody_public_key === my_key);

      if (!to_me) {
        return;
      }

      const archive_mod = this.app.modules.returnModule('Archive');
      const vault_mod = archive_mod?.vault;
      if (!vault_mod || typeof vault_mod.createCheckOutRentalTransaction !== 'function') {
        return;
      }

      const newTx = await vault_mod.createCheckOutRentalTransaction(tx);
      if (!newTx) {
        return;
      }

      if (!vault_mod.peer?.publicKey) {
        return;
      }

      this.app.network.sendRequestAsTransaction(
        'vault checkout rental',
        newTx.serialize_to_web(this.app),
        (res) => {
          const file_id = res?.file_id || '';
          if (res && res.status === 'ok') {
            alert(`Vault checkout: Archive update succeeded${file_id ? ` (${file_id})` : ''}`);
          } else {
            const err = res?.err || 'unknown';
            alert(
              `Vault checkout: Archive update failed${file_id ? ` (${file_id})` : ''}: ${err}`
            );
          }
        },
        vault_mod.peer.publicKey
      );
    } catch (err) {}
  }

  async delistAsset(blk, tx) {
    console.log('Store: receiveDelistAssetTransaction start', tx?.signature);

    const txmsg = tx?.returnMessage?.() || {};
    if (txmsg.module !== 'Store' || txmsg.request !== 'delist-asset') {
      return;
    }

    if (this.app.BROWSER) {
      this.app.connection.emit('store-delist-asset', { blk, tx, conf: 0 });
      return;
    }

    try {
      const spent_rows = await this.load({ spent_by: tx }, { internal: true });
      if (!spent_rows.length) {
        console.warn('Store: delist matched no active listing', tx.signature);
        return;
      }

      const created_tuples = returnCreatedNftTuples(tx);
      for (const row of spent_rows) {
        const seller = String(row.seller || '').trim();
        if (!seller) {
          console.warn('Store: delist listing missing seller', row.signature);
          continue;
        }

        const returned_to_seller = created_tuples.some(
          (tuple) => tuple.custody_public_key === seller
        );
        if (!returned_to_seller) {
          console.warn(
            'Store: delist custody not returned to seller; skipping',
            row.signature,
            seller
          );
          continue;
        }

        if (txmsg.listing_signature && String(txmsg.listing_signature) !== String(row.signature)) {
          console.warn(
            'Store: delist listing_signature mismatch; consuming slip-matched row',
            txmsg.listing_signature,
            row.signature
          );
        }

        if (
          !row?.signature ||
          (Number(row.longest_chain_listed) === 1 && Number(row.longest_chain_sold) === 1)
        ) {
          continue;
        }

        const now = Date.now();
        await this.mod.database.markListingSold(
          row.signature,
          {
            block_hash_listed: row.block_hash_listed,
            sold_block_id: Number(blk?.id ?? 0),
            sold_block_hash: String(blk?.hash ?? ''),
            sold_transaction_id: transactionIndexInBlock(blk, tx),
            buyer: seller,
            note: '',
            quantity_sold: Math.max(0, Number(row.quantity ?? 0) || 0),
            sold_at: now
          },
          now
        );
        await this.refreshSummaryTable(row.nft_id, row.price);
      }
    } catch (err) {
      console.error('Store: receiveDelistAssetTransaction failed', err);
      if (err?.stack) {
        console.error(err.stack);
      }
    }
  }

  async onChainReorganization(block_id, block_hash, longest_chain) {
    let reveal_listings = true;
    if (longest_chain) {
      const existing_sales = await this.mod.database.countListingSalesForBlock(block_id, block_hash);
      const existing_listings = await this.mod.database.countListingsInBlock(block_id, block_hash);
      // A block returning to the longest chain can restore listings whose
      // fulfillment sales were never recorded locally. Keep those listings
      // hidden until recoverListingsAfterReorganization replays the spends.
      if (existing_sales === 0 && existing_listings > 0) {
        this.mod.pendingSpendRecovery.push({
          block_id: Number(block_id) || 0,
          block_hash: String(block_hash || '')
        });
        reveal_listings = false;
      }
    }
    await this.mod.database.applyListingChainReorganization(
      block_id,
      block_hash,
      longest_chain,
      reveal_listings
    );

    const entries = await this.mod.database.returnBucketsAffectedByBlock(block_id, block_hash);
    for (const entry of entries || []) {
      await this.refreshSummaryTable(entry.nft_id, entry.price);
    }
  }

  async addListing(blk, tx, options = {}) {
    if (this.app.BROWSER) {
      return null;
    }

    const sourceTx = options.sourceTx || tx;
    const txmsg = options.txmsg || sourceTx?.returnMessage?.() || {};
    const signature = tx?.signature || '';

    if (!tx?.signature) {
      console.warn('Store: addListing: malformed transaction (missing signature)');
      return null;
    }

    const block_hash = String(blk?.hash || '');
    if (!block_hash) {
      console.warn('Store: addListing: confirmation without a block hash', signature);
      return null;
    }

    const existing = await this.mod.database.returnListingBySignatureAndBlockHash(
      tx.signature,
      block_hash
    );
    if (existing) {
      if (options.sourceTx) {
        const fulfill_seller = String(txmsg?.fulfill_sale?.seller || '').trim();
        const from0 = options.sourceTx?.from?.[0];
        const from1 = options.sourceTx?.from?.[1];
        const source_seller =
          fulfill_seller ||
          (from0?.type === SlipType.Bound && from1?.publicKey
            ? from1.publicKey
            : from0?.publicKey || '');
        if (source_seller && existing.seller !== source_seller) {
          await this.mod.database.updateListingSeller(tx.signature, block_hash, source_seller);
        }
      }
      await this.mod.database.revealListingsInBlock(Number(blk?.id ?? 0), block_hash);
      return null;
    }

    const access_script = txmsg.access_script || '';
    if (!(await executeListingScript(this.app, access_script, this.mod.store_public_key))) {
      console.warn('Store: addListing: executeListingScript failed', signature);
      return null;
    }

    const nft = new SaitoNFT(this.app, this.mod, sourceTx, null);
    const created_tuples = returnCreatedNftTuples(tx);
    if (!created_tuples.length) {
      console.warn('Store: addListing: no NFT tuple created', signature);
      return null;
    }

    const script_address = txmsg.p2sh_address || '';
    if (!script_address) {
      console.warn('Store: addListing: malformed transaction (missing p2sh_address)', signature);
      return null;
    }

    const slip_key = slipPublicKey(this.app, script_address);
    const inventory_triple = findInventoryTriple(tx.to, slip_key);
    if (!inventory_triple) {
      console.warn('Store: addListing: inventory triple missing', signature, { slip_key });
      return null;
    }

    const meta = txmsg.listing || {};
    const web3_ticker = String(meta.web3_ticker || '').trim().toUpperCase();
    const web3_amount = String(meta.web3_amount || '').trim();
    const web3_sale = web3_ticker !== '' && web3_ticker !== 'SAITO';
    const price_nolan = web3_sale
      ? 0
      : Number(this.app.wallet.convertSaitoToNolan(meta.price ?? 0) ?? 0);
    const change_qty = inventory_triple[0]?.amount;
    const fulfill_seller = String(txmsg?.fulfill_sale?.seller || '').trim();
    const from0 = sourceTx?.from?.[0];
    const from1 = sourceTx?.from?.[1];
    const seller =
      fulfill_seller ||
      (from0?.type === SlipType.Bound && from1?.publicKey ? from1.publicKey : from0?.publicKey || '');

    const listing = {
      signature: tx.signature,
      nft_id: String(nft.id || nft.uuid || meta.nft_id || ''),
      seller,
      category: normalizeCategoryId(meta.category),
      market_category: '',
      quantity: Number(change_qty ?? nft.amount ?? inventory_triple[0]?.amount ?? 1) || 1,
      price: price_nolan,
      web3_ticker: web3_sale ? web3_ticker : '',
      web3_amount: web3_sale ? web3_amount || String(meta.price || '').trim() : '',
      access_hash: txmsg.access_hash || '',
      access_script: txmsg.access_script || '',
      p2sh_address: script_address,
      block_id_listed: Number(blk?.id ?? 0),
      block_hash_listed: String(blk?.hash ?? ''),
      transaction_id_listed: transactionIndexInBlock(blk, tx),
      longest_chain_listed: 1,
      block_id_sold: 0,
      block_hash_sold: '',
      transaction_id_sold: 0,
      longest_chain_sold: 0,
      settlement_pending: 0,
      slip_id: returnListingSlipId(tx, slip_key),
      on_chain: 1,
      utxo_slip1: serializeSlip(inventory_triple[0]),
      utxo_slip2: serializeSlip(inventory_triple[1]),
      utxo_slip3: serializeSlip(inventory_triple[2]),
      created_at: Date.now(),
      updated_at: Date.now()
    };

    let risk = '';
    try {
      risk = checkSecurityLevel(sourceTx);
    } catch (err) {
      console.warn('Store: checkSecurityLevel failed', signature, err?.message || err);
      risk = '';
    }
    if (risk !== 'Low' && risk !== 'Medium' && risk !== 'High' && risk !== 'Dangerous') {
      risk = '';
    }
    listing.risk = risk;

    const prior_inclusion = await this.mod.database.returnLatestListingInclusion(tx.signature);
    if (prior_inclusion) {
      listing.approved = Number(prior_inclusion.approved ?? 0) || 0;
      listing.market_category = String(prior_inclusion.market_category || '');
      if (!listing.category) {
        listing.category = normalizeCategoryId(prior_inclusion.category);
      }
    } else if (listing.nft_id && listing.seller && Number(listing.quantity) > 0) {
      const prior_decision = await this.mod.database.returnLatestNftModeration(
        listing.nft_id,
        listing.seller
      );
      if (prior_decision) {
        listing.approved = prior_decision;
      }
    }

    const spent_signature = String(txmsg?.fulfill_sale?.prior_inventory?.signature || '').trim();
    if (spent_signature) {
      const spent = (
        await this.load({ signature: spent_signature, canonical: true }, { internal: true })
      )[0];
      if (spent) {
        listing.market_category = String(spent.market_category || '');
      }
    }

    try {
      await this.mod.database.insertListing(listing);
    } catch (err) {
      if (String(err?.message || err).includes('UNIQUE')) {
        return null;
      }
      throw err;
    }

    if (options.archive !== false) {
      this.app.storage
        .saveTransaction(tx, { field1: 'Store', preserve: 1 }, 'localhost', blk)
        .catch((err) => {
          console.warn(
            'Store: failed to save listing transaction to Archive',
            tx.signature,
            err?.message || err
          );
        });
    }

    await this.updateSummaryTable(listing, txmsg);

    const image = nft.returnImage?.() || '';
    if (image && listing.nft_id) {
      this.mod.image_cache[listing.nft_id] = image;
    }

    return listing;
  }

  async removeListing(spentRows, tx = null, blk = null, options = {}) {
    if (this.app.BROWSER) {
      return [];
    }

    let spent_rows = [];
    if (Array.isArray(spentRows)) {
      spent_rows = spentRows;
    } else if (tx) {
      spent_rows = await this.load(
        { spent_by: tx, includeSold: options.event_type === 'atr' },
        { internal: true }
      );
    }

    if (!spent_rows.length) {
      return [];
    }

    const now = Date.now();
    const removed = [];

    for (const row of spent_rows) {
      if (
        options.event_type !== 'atr' &&
        Number(row.longest_chain_listed) === 1 &&
        Number(row.longest_chain_sold) === 1
      ) {
        continue;
      }

      await this.mod.database.markListingSold(
        row.signature,
        {
          block_hash_listed: row.block_hash_listed,
          sold_block_id: Number(blk?.id ?? 0),
          sold_block_hash: String(blk?.hash ?? ''),
          sold_transaction_id: transactionIndexInBlock(blk, tx),
          quantity_sold: Math.max(0, Number(row.quantity ?? 0) || 0),
          event_type: options.event_type || 'sale',
          buyer: options.event_type === 'atr' ? String(row.seller || '') : '',
          sold_at: now
        },
        now
      );

      await this.refreshSummaryTable(row.nft_id, row.price);
      removed.push(row);
    }

    return removed;
  }

  /**
   * A fulfillment spends listing UTXOs. Match those outpoints to listing rows,
   * write the sale snapshot, and refresh summary-table quantity for each bucket.
   */
  async markListingsAsSold(blk, tx, sale = {}) {
    const matched = await this.load(
      { spent_by: tx, includeSold: true, requireSpentNft: false },
      { internal: true }
    );
    if (!matched.length) {
      console.warn('Store: fulfillment inputs did not match a stored listing inclusion', tx.signature);
      return [];
    }

    const sold_block_id = Number(blk?.id ?? 0);
    const sold_block_hash = String(blk?.hash ?? '');
    const sold_transaction_id = transactionIndexInBlock(blk, tx);
    const now = Date.now();
    let remaining = sale.quantity == null ? null : Math.max(0, Number(sale.quantity) || 0);
    const touched = [];

    for (const row of matched) {
      const row_qty = Math.max(1, Number(row.quantity ?? 1) || 1);
      const quantity_sold = remaining == null ? row_qty : Math.min(row_qty, Math.max(0, remaining));
      if (remaining != null) {
        remaining = Math.max(0, remaining - quantity_sold);
      }
      // Persist the sale against this listing inclusion: buyer, note, quantity
      // sold, and the fulfillment block/tx that spent the listing UTXOs.
      await this.mod.database.markListingSold(
        row.signature,
        {
          block_hash_listed: row.block_hash_listed,
          sold_block_id,
          sold_block_hash,
          sold_transaction_id,
          note: sale.note || '',
          buyer: sale.buyer || '',
          quantity_sold,
          sold_at: now,
          inbound_payment_uuid: sale.inbound_payment_uuid || '',
          transfer_uuid: sale.transfer_uuid || ''
        },
        now
      );
      touched.push(row);
    }

    const entries = new Set(touched.map((row) => `${row.nft_id}\0${row.price}`));
    for (const key of entries) {
      const [nft_id, price] = key.split('\0');
      await this.refreshSummaryTable(nft_id, price);
    }
    return touched;
  }

  /**
   * After a reorganization, replay fulfillment spends for blocks whose listings
   * were withheld, then reveal those listings and refresh summary-table quantity.
   */
  async recoverListingsAfterReorganization() {
    if (this.app.BROWSER || !this.mod.pendingSpendRecovery.length) {
      return;
    }
    const pending = this.mod.pendingSpendRecovery.splice(0);
    const retry = [];
    for (const item of pending) {
      const block_id = item.block_id;
      const block_hash = item.block_hash;
      if (!block_hash) {
        retry.push(item);
        continue;
      }

      const existing = await this.mod.database.countListingSalesForBlock(block_id, block_hash);
      if (existing === 0) {
        let block = null;
        try {
          block = await this.app.core?.blockchain?.getBlock(String(block_hash), true);
        } catch (err) {
          console.warn('Store: could not load block to recover fulfillment spends', block_hash, err);
          retry.push(item);
          continue;
        }
        if (!block) {
          console.warn('Store: block missing while recovering fulfillment spends', block_hash);
          retry.push(item);
          continue;
        }
        const transactions = block?.transactions || [];
        for (const tx of transactions) {
          let txmsg = {};
          try {
            if (typeof tx?.returnMessage === 'function') {
              txmsg = tx.returnMessage() || {};
            } else if (tx?.msg && typeof tx.msg === 'object') {
              txmsg = tx.msg;
            } else if (tx?.data && tx.data.byteLength > 0) {
              txmsg = JSON.parse(Buffer.from(tx.data).toString('utf-8'));
            }
          } catch (err) {
            txmsg = {};
          }
          if (txmsg.module !== 'Store' || !txmsg.fulfill_sale) {
            continue;
          }
          await this.markListingsAsSold(block, tx, {
            buyer: txmsg.fulfill_sale.buyer || '',
            note: '',
            quantity: Number(txmsg.fulfill_sale.quantity) || null
          });
        }
      }

      // Sales for this block are now recorded. Reveal the listings that were
      // held back during reorganization, then refresh summary-table quantity.
      await this.mod.database.revealListingsInBlock(block_id, block_hash);
      const entries = await this.mod.database.returnBucketsAffectedByBlock(block_id, block_hash);
      for (const entry of entries || []) {
        await this.refreshSummaryTable(entry.nft_id, entry.price);
      }
    }
    if (retry.length) {
      this.mod.pendingSpendRecovery.unshift(...retry);
    }
  }

  async updateSummaryTable(listing, txmsg = {}) {
    return this.serializeSummaryTableWrites(async () => {
      if (!listing?.nft_id) {
        throw new Error('Store: updateSummaryTable requires listing.nft_id');
      }

      const nft_id = listing.nft_id;
      const price = Number(listing.price ?? 0);
      const listing_meta = txmsg.listing || {};
      const title = String(listing_meta.title || txmsg.title || '').trim();
      const description = String(listing_meta.description ?? txmsg.description ?? '').trim();
      const metadataOnly =
        listing.quantity == null &&
        listing.category == null &&
        listing.web3_ticker == null &&
        listing.web3_amount == null;

      if (metadataOnly) {
        if (!title && !description) {
          return;
        }
        await this.mod.database.updateSummaryMetadata(nft_id, price, { title, description });
        return;
      }

      const available = await this.mod.database.sumListingQuantityForBucket(nft_id, price);
      const category = String(listing.category || '');
      const now = Date.now();

      const existing = await this.mod.database.returnSummaryByBucket(nft_id, price);
      if (!existing) {
        await this.mod.database.insertSummary({
          nft_id,
          price,
          category,
          title,
          description,
          image: null,
          quantity_available: available,
          updated_at: now
        });
      } else {
        await this.mod.database.updateSummaryAvailableByBucket(nft_id, price, available, now);
        if (title || description) {
          await this.mod.database.updateSummaryMetadata(nft_id, price, { title, description });
        }
        if (category) {
          await this.mod.database.updateSummaryCategory(nft_id, price, category);
        }
      }

      await this.mod.database.updateSummaryWeb3(nft_id, price, {
        web3_ticker: listing.web3_ticker || '',
        web3_amount: listing.web3_amount || ''
      });
    });
  }

  async refreshSummaryTable(nft_id, price) {
    return this.serializeSummaryTableWrites(async () => {
      const available = await this.mod.database.sumListingQuantityForBucket(nft_id, price);
      let row = await this.mod.database.returnSummaryByBucket(nft_id, price);

      if (!row && available <= 0) {
        return null;
      }

      const now = Date.now();

      if (!row) {
        await this.mod.database.insertSummary({
          nft_id,
          price: Number(price ?? 0),
          category: '',
          title: '',
          description: '',
          image: null,
          quantity_available: available,
          updated_at: now
        });
        return this.mod.database.returnSummaryByBucket(nft_id, price);
      }

      await this.mod.database.updateSummaryAvailableByBucket(nft_id, price, available, now);
      if (available <= 0) {
        const refreshed = await this.mod.database.returnSummaryByBucket(nft_id, price);
        const has_metadata = !!(refreshed?.title || refreshed?.description);
        if (!has_metadata) {
          await this.mod.database.deleteSummaryByBucket(nft_id, price);
          return null;
        }
      }

      return this.mod.database.returnSummaryByBucket(nft_id, price);
    });
  }
}

const DREAMSCAPE_PLACEHOLDER = '/saito/img/dreamscape.png';

function loadImageUrl(url = '') {
  return new Promise((resolve) => {
    if (!url || typeof Image === 'undefined') {
      resolve(false);
      return;
    }

    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = url;
  });
}

class Listing {
  constructor(app, mod, data = {}) {
    this.app = app;
    this.mod = mod;

    this.id = data.id ?? 0;
    this.nft_id = data.nft_id || '';
    this.seller = data.seller || '';
    this.category = data.category == null ? '' : String(data.category);
    this.market_category = String(data.market_category || '');
    this.title = data.title || '';
    this.description = data.description || '';
    this.image = data.image ?? null;
    this.price = data.price ?? 0;
    this.web3_ticker = String(data.web3_ticker || '').trim().toUpperCase();
    this.web3_amount = String(data.web3_amount || '').trim();
    this.quantity = Number(data.quantity ?? data.quantity_available ?? 0) || 0;
    this.quantity_available = data.quantity_available ?? this.quantity;
    this.quantity_total = data.quantity_total ?? Number(this.quantity);
    this.status = data.status ?? 1;
    this.created_at = Number(data.created_at || 0);
    this.updated_at = data.updated_at || 0;
    this.subtitle = data.subtitle || '';
    this.badge = data.badge;
    this.nft = data.nft || null;
    this.listing_signature = data.listing_signature || data.signature || '';
    this.signature = data.signature || this.listing_signature;
    this.listing_tx = data.listing_tx || null;
    this._image_source = data._image_source || null;
    this._media_enriched = data._media_enriched || false;
    this.note = data.note || '';
    this.buyer = data.buyer || '';
    this.seller_note = data.seller_note || '';
    this.quantity_sold = Number(data.quantity_sold ?? 0) || 0;
    this.sold_at = Number(data.sold_at || 0) || 0;
    this.approved = Number(data.approved ?? 0);
    if (!Number.isFinite(this.approved)) {
      this.approved = 0;
    }
    this.risk =
      data.risk === 'Low' ||
      data.risk === 'Medium' ||
      data.risk === 'High' ||
      data.risk === 'Dangerous'
        ? data.risk
        : '';
    this.block_hash_listed = data.block_hash_listed || '';
    this.longest_chain_listed = Number(data.longest_chain_listed ?? 0);
    this.longest_chain_sold = Number(data.longest_chain_sold ?? 0);
    this.settlement_pending = Number(data.settlement_pending ?? 0);
    this.access_script = data.access_script || '';
    this.access_hash = data.access_hash || '';
    this.p2sh_address = data.p2sh_address || '';
    this.utxo_slip1 = data.utxo_slip1 || '';
    this.utxo_slip2 = data.utxo_slip2 || '';
    this.utxo_slip3 = data.utxo_slip3 || '';
  }

  getPlaceholderImage() {
    const type =
      (typeof this.nft?.returnType === 'function' ? this.nft.returnType() : '') ||
      this.nft?.nft_type ||
      '';
    if (type === 'saito-app' || this.nft?.saito) {
      return '/saito/img/application.png';
    }
    return DREAMSCAPE_PLACEHOLDER;
  }

  getMediaDisplayState() {
    if (this.nft?.returnMediaDisplay) {
      const display = this.nft.returnMediaDisplay();
      if (!display.loading || !this._media_enriched) {
        return display;
      }
    }

    if (this.image) {
      return {
        backgroundImage: this.image,
        innerHtml: '',
        loading: false,
        failed: false
      };
    }

    if (this._media_enriched) {
      return {
        backgroundImage: this.getPlaceholderImage(),
        innerHtml: '',
        loading: false,
        failed: false
      };
    }

    return {
      backgroundImage: '',
      innerHtml: '',
      loading: true,
      failed: false
    };
  }

  getImage() {
    if (this.image) {
      return this.image;
    }
    const nft_image = this.nft?.returnImage?.() || '';
    if (nft_image) {
      return nft_image;
    }
    return this.getPlaceholderImage();
  }

  getCacheImageUrl() {
    const nft_id = String(this.nft_id ?? '');
    if (!nft_id) {
      return '';
    }
    const slug = this.mod?.returnSlug?.() || 'store';
    return `/${encodeURI(slug)}/cache/${encodeURIComponent(nft_id)}.img`;
  }

  /**
   * Fetch the listing transaction from Archive when it is not already attached,
   * then copy title, description, seller, price and image onto this Listing.
   */
  loadListingTransaction(onComplete = null) {
    const finish = (listing) => {
      if (onComplete) {
        onComplete(listing);
      }
      return listing;
    };

    const applyTransaction = (tx) => {
      if (!tx) {
        return this;
      }

      this.listing_tx = tx;
      if (tx.signature) {
        this.listing_signature = tx.signature;
        this.signature = tx.signature;
      }

      const txmsg = typeof tx.returnMessage === 'function' ? tx.returnMessage() : {};
      const listing_meta = txmsg?.listing || {};

      const title = String(listing_meta.title || txmsg.title || '').trim();
      if (title && !String(this.title || '').trim()) {
        this.title = title;
      }

      const description = listing_meta.description ?? txmsg.description;
      if (description != null && description !== '' && !this.description) {
        this.description = String(description);
      }

      if (!this.seller) {
        const from0 = tx.from?.[0];
        const from1 = tx.from?.[1];
        let seller = from0?.publicKey || '';
        if (from0?.type === SlipType.Bound && from1?.publicKey) {
          seller = from1.publicKey;
        }
        if (seller) {
          this.seller = seller;
        }
      }

      const web3Ticker = String(listing_meta.web3_ticker || '').trim().toUpperCase();
      if (web3Ticker) {
        this.web3_ticker = web3Ticker;
      }
      if (listing_meta.web3_amount != null && String(listing_meta.web3_amount) !== '') {
        this.web3_amount = String(listing_meta.web3_amount).trim();
      }

      if (web3Ticker && web3Ticker !== 'SAITO') {
        // Crypto amount stays on web3_amount. Do not store it as SAITO nolan.
      } else if (!Number(this.price)) {
        const raw_price = listing_meta.price ?? txmsg.price;
        if (raw_price != null && raw_price !== '') {
          const converted = Number(
            this.app?.wallet?.convertSaitoToNolan?.(raw_price) ?? raw_price ?? 0
          );
          if (Number.isFinite(converted) && converted > 0) {
            this.price = converted;
          }
        }
      }

      try {
        const nft = new SaitoNFT(this.app, this.mod, tx, null);
        this.nft = nft;

        if (!String(this.title || '').trim() && nft.title) {
          this.title = nft.title;
        }

        const image = nft.returnImage?.() || '';
        if (image) {
          this.image = image;
        }
      } catch (err) {
        console.warn('Store: listing transaction NFT parse failed', err?.message || err);
      }

      return this;
    };

    if (this.listing_tx) {
      applyTransaction(this.listing_tx);
      return Promise.resolve(finish(this));
    }

    if (this._listing_tx_promise) {
      return this._listing_tx_promise.then(finish);
    }

    const signature = this.listing_signature || '';
    if (!signature) {
      return Promise.resolve(finish(this));
    }

    this._listing_tx_promise = this.mod.loadTransactionFromArchive(signature).then((tx) => {
      if (tx) {
        applyTransaction(tx);
      }
      return this;
    });

    return this._listing_tx_promise.then(finish);
  }

  enrichMedia(onComplete = null) {
    const finish = (listing) => {
      if (onComplete) {
        onComplete(listing);
      }
      return listing;
    };

    if (this.image) {
      return Promise.resolve(finish(this));
    }

    if (this._media_enrich_promise) {
      return this._media_enrich_promise.then(finish);
    }

    this._media_enrich_promise = (async () => {
      const cache_url = this.getCacheImageUrl() || '';
      if (cache_url) {
        const ok = await loadImageUrl(cache_url);
        if (ok) {
          this.image = cache_url;
          this._image_source = 'store-cache';
          if (this.app?.connection) {
            this.app.connection.emit('store-listing-updated', this);
          }
          return this;
        }
      }

      await this.loadListingTransaction();
      if (this.image) {
        this._image_source = 'archive';
      }

      this._media_enriched = true;
      if (this.app?.connection) {
        this.app.connection.emit('store-listing-updated', this);
      }

      return this;
    })();

    return this._media_enrich_promise.then(finish);
  }
}

module.exports = Listings;
module.exports.Listing = Listing;
module.exports.DREAMSCAPE_PLACEHOLDER = DREAMSCAPE_PLACEHOLDER;
