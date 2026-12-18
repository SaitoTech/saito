const ModTemplate = require('../../lib/templates/modtemplate');
const StoreHeader = require('./lib/ui/header');
const PeerService = require('saito-js/lib/peer_service').default;
const Main = require('./lib/ui/main');
const Warehouse = require('./lib/warehouse');
const transactions = require('./lib/transactions');
const { serveCachedImageResponse } = require('./lib/images');
const { normalizeOffset, normalizePageSize } = require('./lib/categories');
const { parseStorePath, isCategoryId } = require('./lib/navigation');
const index = require('./index');
const StoreWithdrawals = require('./lib/withdrawal');
const StoreAdmin = require('./lib/admin/store-admin');
const Transaction = require('../../lib/saito/transaction').default;
const { TransactionType } = require('saito-js/lib/transaction');

class Store extends ModTemplate {
  constructor(app) {
    super(app);

    this.name = 'Store';
    this.slug = 'store';
    this.description = 'A marketplace for digital and phyisical goods. The Saito store showcases the best of the community. Everyone has a store, as soon as they list anitem for sale!';
    this.status = 'beta';
    this.class = 'utility';
    this.dbname = 'store';
    this.shortlinks_enabled = 1;
    this.social = this.buildSocial({
      twitter: '@SaitoOfficial',
      title: 'Saito Store',
      description: this.description,
      url: '/store',
      image: '/store/img/store.png'
    });
    this.styles = ['/store/style.css', '/saito/lib/jsonTree/jsonTree.css'];

    this.main = null;
    this.header = null;
    this.summaries = {};
    this.image_cache = {};
    this.store_public_key = '';
    // Saved treasury identity that signs Web3 purchase transactions. Empty until
    // an administrator confirms the Mixin issuance key. Checkout stays off until then.
    this.web3_treasury_publickey = '';
    this.web3_payments_enabled = false;
    this.store_peer_index = null;
    this.shared_listing_path = '';
    this.listings_to_moderate = 0;
    this.fee = 0;
    this.order_retry_limit = 10;
    // How long the same saved refund may be rebroadcast. Expiry stops retries.
    // It does not authorize another signed refund.
    this.refund_retry_ms = 6 * 60 * 60 * 1000;
    // Longest-chain blocks searched for a settlement whose order update was missed.
    this.fulfillment_reconcile_blocks = 512;
    // Saito blocks after a web3 sale's inclusion before those proceeds are eligible.
    this.web3_withdrawal_blocks = 5;
    // User-store chrome is read-only; edits stay on Profile / Red Square hosts.
    this.enable_profile_edits = false;

    this.warehouse = new Warehouse(app, this);
    this.withdrawals = new StoreWithdrawals(this);
    Object.assign(this, transactions);
  }

  async initialize(app) {
    await super.initialize(app);

    if (!this.app.BROWSER) {
      this.store_public_key = this.publicKey;
      this.loadWeb3PaymentOptions();
      await this.warehouse.initialize();
      await this.recoverRecentAtrListings();
    }

    if (this.app.BROWSER) {
      const SaitoTransactionMonitor = require('../../lib/saito/ui/saito-transaction-monitor/saito-transaction-monitor');
      const PurchaseMonitor = require('./lib/ui/overlays/purchase-monitor');
      this.transaction_monitor = new SaitoTransactionMonitor(this.app, this);
      this.purchase_monitor = new PurchaseMonitor(this.app, this);

      const DelistOverlay = require('./lib/ui/overlays/delist-overlay');
      this.delist_overlay = new DelistOverlay(this.app, this);

      // TEMP: prove store-nft-rental arrives self-contained with Vault fields.
      this._store_rental_receipt_alerts = new Set();
      this.app.connection.on('on-nft-received', (payload) => {
        void this.alertStoreRentalReceipt(payload);
      });

      this.app.connection.on('store-listing-lifecycle', (entry) => {
        if (entry?.phase === 'complete') {
          void this.maybePublishStoreProfileLink(entry);
        }
      });
    }

    if (this.browser_active) {
      this.header = new StoreHeader(this.app, this);
      this.header.header_class = 'store';
      await this.header.initialize(this.app);
      this.addComponent(this.header);

      this.main = new Main(this.app, this);
      await this.main.initialize();
      this.addComponent(this.main);

      // Chat is optional: wake ChatManager for popups only (no sidebar list).
      const cm = this.app.modules.returnFirstRespondTo?.('chat-manager');
      if (cm) {
        cm.render_popups_to_screen = 1;
        cm.render_manager_to_screen = 0;
      }
    }
  }

  /**
   * Ask Profile (if installed) to set or clear the preferred storefront URL.
   * Blank address removes the Profile `store` field. No-op when Profile is absent.
   */
  async updateProfile(address = '') {
    if (!this.app.BROWSER) {
      return;
    }

    const api = this.app.modules.returnFirstRespondTo('profile-update');
    if (!api || typeof api.update !== 'function') {
      return;
    }

    const store = address == null ? '' : String(address).trim();
    await api.update({ store });
  }

  /**
   * TEMP debug: when a store-nft-rental arrives from another party, load the
   * received NFT txmsg and alert Vault/rental fields. One alert per nft_id.
   */
  async alertStoreRentalReceipt(payload = {}) {
    if (!this.app.BROWSER) {
      return;
    }

    const nft_id = String(payload?.nft_id || payload?.id || '').trim();
    const slip3 = String(payload?.slip3_utxo || '').trim();
    if (!nft_id || !slip3) {
      return;
    }

    const slip_type = this.app.wallet.extractNFTType(slip3);
    if (slip_type !== 'store-nft-rental') {
      return;
    }

    // Newly received from someone else — not self-mint / local wallet noise.
    if (payload?.sender && payload.sender === this.publicKey) {
      return;
    }

    if (this._store_rental_receipt_alerts.has(nft_id)) {
      return;
    }
    this._store_rental_receipt_alerts.add(nft_id);

    try {
      await this.app.wallet.updateNFTList();
      const rec = (this.app.options?.wallet?.nfts || []).find(
        (row) => String(row?.id || '') === nft_id
      );
      if (!rec) {
        return;
      }

      const SaitoNFT = require('../../lib/saito/ui/saito-nft/saito-nft');
      const nft = new SaitoNFT(this.app, this, null, rec);
      if (typeof nft.fetchTransaction === 'function') {
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (!settled) {
              settled = true;
              resolve();
            }
          };
          nft.fetchTransaction(finish);
          setTimeout(finish, 8000);
        });
      }
      if (typeof nft.buildNFTData === 'function' && nft.tx) {
        nft.buildNFTData(nft.tx);
      }

      const data = nft.tx?.returnMessage?.()?.data || nft.data || {};
      alert(
        [
          'TEMP store-nft-rental receipt',
          `link: ${data.link ?? ''}`,
          `nft_type: ${data.nft_type ?? ''}`,
          `filename: ${data.filename ?? ''}`,
          `file_id: ${data.file_id ?? ''}`,
          `file_access_script: ${
            typeof data.file_access_script === 'string'
              ? data.file_access_script
              : JSON.stringify(data.file_access_script ?? '')
          }`
        ].join('\n')
      );
    } catch (err) {
      console.warn('Store: rental receipt alert failed', err?.message || err);
    }
  }

  /**
   * Current Profile `store` field via optional profile-update capability.
   */
  returnProfileStoreUrl() {
    const api = this.app.modules.returnFirstRespondTo?.('profile-update');
    if (!api || typeof api.get !== 'function') {
      return '';
    }
    try {
      const profile = api.get() || {};
      return String(profile.store || '').trim();
    } catch (err) {
      return '';
    }
  }

  /**
   * After the seller's first successful listing, publish the storefront URL to Profile.
   * Later listings no-op (Profile already has the URL, or inventory count > 1 after uncheck).
   */
  async maybePublishStoreProfileLink(entry = {}) {
    if (!this.app.BROWSER || !this.publicKey) {
      return;
    }
    if (entry.seller && entry.seller !== this.publicKey) {
      return;
    }

    const url = this.returnStorefrontUrl(this.publicKey);
    if (!url) {
      return;
    }
    if (this.returnProfileStoreUrl() === url) {
      return;
    }

    try {
      const { loadListingsPage } = require('./lib/ui/browse-listings');
      const result = await loadListingsPage(this.app, this, {
        public_key: this.publicKey,
        category: '',
        offset: 0,
        page_size: 1
      });
      const total = Number(result?.pagination?.total ?? result?.listings?.length ?? 0);
      if (total !== 1) {
        return;
      }
      await this.updateProfile(url);
      this.app.connection.emit('store-profile-link-updated');
    } catch (err) {
      console.warn('Store: profile store link publish skipped', err?.message || err);
    }
  }

  returnServices() {
    let services = [];
    if (!this.app.BROWSER) {
      services.push(new PeerService(null, 'Store', this.publicKey));
    }
    return services;
  }

  async onPeerServiceUp(app, peer, service = {}) {
    if (service.service !== 'Store') {
      return;
    }

    if (!this.app.BROWSER) {
      return;
    }

    this.store_public_key = peer.publicKey;
    this.store_peer_index = peer.peerIndex;
    console.log('Store: onPeerServiceUp store_public_key=', this.store_public_key);
    this.requestWeb3PaymentStatus();

    if (this.browser_active || Number(this.app.options?.store?.moderator) === 1) {
      this.requestStoreModerationState();
    }

    if (!this.browser_active || !this.main?.manager) {
      return;
    }

    const route = this.returnStoreRouteFromPath();
    const listingPath = window.location.pathname;
    if ((route.signature || route.nft_id) && this.shared_listing_path !== listingPath) {
      this.shared_listing_path = listingPath;
      app.network.sendRequestAsTransaction(
        'load-listing',
        { module: this.name, signature: route.signature, seller: route.publicKey, nft_id: route.nft_id },
        async (response) => {
          if (window.location.pathname !== listingPath) {
            return;
          }
          if (!response?.listing) {
            siteMessage(response?.err || 'Listing unavailable', 5000);
            return;
          }
          const Summary = require('./lib/summary');
          await this.main.openStorefront(response.listing.seller, { updateUrl: false });
          if (window.location.pathname !== listingPath) {
            return;
          }
          this.main.listing_detail.open(new Summary(app, this, response.listing));
        },
        peer.publicKey
      );
    }

    // Peer readiness only enables fetch — do not change which Store context is active.
    const manager = this.main.manager;
    if (manager.activePanel === 'my-listings') {
      void manager.storefront.reloadInventory();
      return;
    }
    if (manager.activePanel === 'sales') {
      void manager.sales.show();
      return;
    }
    if (manager.activePanel === 'moderate') {
      void manager.moderate?.reload?.();
      return;
    }
    void manager.browse.loadPage({
      category: manager.browse.category,
      page: manager.browse.page || 1,
      featured: !!manager.browse.featured,
      scroll: false
    });
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback = null) {
    if (tx == null) {
      return 0;
    }

    let txmsg = tx.returnMessage();

    if (txmsg?.request === 'store-web3-status') {
      if (!this.app.BROWSER && mycallback != null) {
        mycallback({ enabled: this.web3PaymentsEnabled() });
        return 1;
      }
    }

    if (txmsg?.request === 'store-moderation-response') {
      if (this.app.BROWSER) {
        this.applyStoreModerationResponse(txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : txmsg);
        return 1;
      }
    }

    if (txmsg?.request === 'store-moderation') {
      if (!this.app.BROWSER && mycallback != null) {
        const authorized = this.canModerateStore(tx) ? 1 : 0;
        let pending = 0;
        if (authorized) {
          pending = await this.warehouse.db.countPendingModerationListings();
        }
        mycallback({
          request: 'store-moderation-response',
          authorized,
          pending
        });
        return 1;
      }
    }

    if (txmsg?.request === 'load-pending-listings') {
      if (!this.app.BROWSER && mycallback != null) {
        if (!this.canModerateStore(tx)) {
          mycallback({
            err: 'Unauthorized access',
            authorized: 0,
            pending: 0,
            listings: []
          });
          return 1;
        }

        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const result = await this.warehouse.returnPendingModerationPage({
          offset: normalizeOffset(data.offset),
          page_size: normalizePageSize(data.page_size),
          sort: data.sort,
          direction: data.direction
        });
        const pending = await this.warehouse.db.countPendingModerationListings();
        mycallback({
          authorized: 1,
          pending,
          listings: result.listings.map((summary) => summary.serialize()),
          sort: result.sort,
          direction: result.direction,
          pagination: result.pagination
        });
        return 1;
      }
    }

    if (txmsg?.request === 'moderate-listings') {
      if (!this.app.BROWSER && mycallback != null) {
        if (!this.canModerateStore(tx)) {
          mycallback({
            err: 'Unauthorized access',
            authorized: 0,
            pending: 0,
            results: []
          });
          return 1;
        }

        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const action = String(data.action || '')
          .trim()
          .toLowerCase();
        if (action !== 'approve' && action !== 'reject') {
          mycallback({ err: 'Invalid action', results: [] });
          return 1;
        }

        const signatures = Array.isArray(data.signatures)
          ? [...new Set(data.signatures.map((sig) => String(sig || '').trim()).filter(Boolean))]
          : [];
        const market_category = String(data.market_category || '').trim();
        if (action === 'approve' && market_category) {
          if (!isCategoryId(market_category)) {
            mycallback({ err: 'Invalid category', results: [] });
            return 1;
          }
          const category = await this.warehouse.db.returnStoreCategory('', market_category);
          if (!category) {
            mycallback({ err: 'Unknown main Store category', results: [] });
            return 1;
          }
        }

        const results = [];
        for (const signature of signatures) {
          const result = await this.warehouse.db.moderatePendingListing(signature, action);
          if (result?.ok && action === 'approve' && market_category) {
            await this.warehouse.db.setListingMarketCategory(signature, market_category);
          }
          results.push({
            signature,
            ok: !!result?.ok,
            approved: result?.approved,
            err: result?.err || ''
          });
        }

        const pending = await this.warehouse.db.countPendingModerationListings();
        mycallback({
          authorized: 1,
          pending,
          results
        });
        return 1;
      }
    }

    if (txmsg?.request === 'store-modify-navigation' || txmsg?.request === 'store-modify-featured') {
      if (!this.app.BROWSER && mycallback != null) {
        try {
          const result =
            txmsg.request === 'store-modify-navigation'
              ? await this.receiveModifyStoreNavigationTransaction(app, tx)
              : await this.receiveModifyStoreFeaturedListingsTransaction(app, tx);
          mycallback(result);
        } catch (err) {
          mycallback({ err: err?.message || 'Unable to update store' });
        }
        return 1;
      }
    }

    if (txmsg?.request === 'store-search') {
      if (!this.app.BROWSER && mycallback != null) {
        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const public_key = String(data.public_key || '').trim();
        try {
          const result = await this.warehouse.db.search({
            search_term: data.search_term || '',
            public_key,
            offset: data.offset,
            whitelist_sellers: public_key ? [] : this.returnMarketplaceWhitelist()
          });
          mycallback(result);
        } catch (err) {
          mycallback({ err: err?.message || 'Unable to search' });
        }
        return 1;
      }
    }

    if (txmsg?.request === 'load-listings') {
      if (!this.app.BROWSER && mycallback != null) {
        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const public_key = String(data.public_key || '').trim();
        let result;
        const featured = Number(data.featured) === 1 || data.featured === true;
        if (public_key) {
          result = await this.warehouse.returnActiveListingsPage({
            sellers: [public_key],
            category: data.category || '',
            offset: normalizeOffset(data.offset),
            page_size: normalizePageSize(data.page_size),
            status: data.status,
            featured
          });
        } else {
          result = await this.warehouse.returnMarketplaceListingsPage({
            whitelist_sellers: this.returnMarketplaceWhitelist(),
            category: data.category || '',
            offset: normalizeOffset(data.offset),
            page_size: normalizePageSize(data.page_size),
            featured
          });
        }
        const store_key = public_key;
        const categories = await this.warehouse.db.returnStoreCategories(store_key);
        const featuredConfig = await this.warehouse.db.returnFeaturedConfig(store_key);
        const featured_ids = await this.warehouse.db.returnFeaturedNftIds(store_key);
        const listings = result.listings.map((summary) => summary.serialize());
        mycallback({
          listings,
          public_key,
          category: result.category,
          categories,
          featured_name: featuredConfig.name,
          featured_visible: featuredConfig.visible,
          featured: featured_ids,
          pagination: result.pagination
        });
        return 1;
      }
    }

    if (txmsg?.request === 'load-merchant-home') {
      if (!this.app.BROWSER && mycallback != null) {
        const seller = String(tx.from?.[0]?.publicKey || '').trim();
        if (!seller) {
          mycallback({ err: 'Unauthorized' });
          return 1;
        }
        try {
          const home = await this.warehouse.db.returnMerchantHome(seller);
          mycallback(home);
        } catch (err) {
          mycallback({ err: err?.message || 'Unable to load store home' });
        }
        return 1;
      }
    }

    if (txmsg?.request === 'load-web3-proceeds') {
      if (!this.app.BROWSER && mycallback != null) {
        const seller = String(tx.from?.[0]?.publicKey || '').trim();
        let latestBlockId = null;
        try {
          latestBlockId = Number(await this.app.blockchain?.getLatestBlockId?.());
        } catch (err) {
          latestBlockId = null;
        }
        const balances = seller
          ? await this.warehouse.db.returnWeb3WithdrawalBalances(
              seller,
              latestBlockId,
              this.web3_withdrawal_blocks
            )
          : { pending: {}, eligible: {} };
        mycallback(balances);
        return 1;
      }
    }

    if (txmsg?.request === 'store-withdrawal-quote') {
      if (!this.app.BROWSER && mycallback != null) {
        const seller = String(tx.from?.[0]?.publicKey || '').trim();
        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const quote = await this.withdrawals.createQuote({
          seller,
          ticker: data.ticker,
          withdrawalAddress: data.withdrawal_address
        });
        mycallback(quote);
        return 1;
      }
    }

    if (txmsg?.request === 'store-withdrawal') {
      if (!this.app.BROWSER && mycallback != null) {
        const result = await this.withdrawals.acceptSubmittedTransaction(tx);
        mycallback(result);
        return 1;
      }
    }

    if (txmsg?.request === 'submit-listing') {
      if (!this.app.BROWSER && mycallback != null) {
        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const signature = String(data.signature || '').trim();
        const requester = String(tx.from?.[0]?.publicKey || '').trim();

        if (!signature) {
          mycallback({ err: 'Listing signature required' });
          return 1;
        }
        if (!requester) {
          mycallback({ err: 'Unauthorized' });
          return 1;
        }

        const row = await this.warehouse.db.returnCanonicalListingBySignature(signature);
        if (!row) {
          mycallback({ err: 'Listing not found' });
          return 1;
        }
        if (String(row.seller || '') !== requester) {
          mycallback({ err: 'Unauthorized' });
          return 1;
        }

        const result = await this.warehouse.db.submitListingForMainStore(signature);
        if (!result?.ok) {
          mycallback({ err: result?.err || 'Unable to submit listing' });
          return 1;
        }

        mycallback({
          ok: true,
          signature,
          approved: result.approved,
          unchanged: !!result.unchanged
        });
        return 1;
      }
    }

    if (txmsg?.request === 'review-listing') {
      if (!this.app.BROWSER && mycallback != null) {
        if (!this.canModerateStore(tx)) {
          mycallback({ err: 'Unauthorized access' });
          return 1;
        }

        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const signature = String(data.signature || '').trim();
        const action = String(data.action || '')
          .trim()
          .toLowerCase();

        if (!signature) {
          mycallback({ err: 'Listing signature required' });
          return 1;
        }
        if (action !== 'approve' && action !== 'unapprove') {
          mycallback({ err: 'Invalid action' });
          return 1;
        }

        const row = await this.warehouse.db.returnCanonicalListingBySignature(signature);
        if (!row) {
          mycallback({ err: 'Listing not found' });
          return 1;
        }

        const approved = action === 'approve';
        const market_category = String(data.market_category || '').trim();
        if (approved && market_category) {
          if (!isCategoryId(market_category)) {
            mycallback({ err: 'Invalid category' });
            return 1;
          }
          const category = await this.warehouse.db.returnStoreCategory('', market_category);
          if (!category) {
            mycallback({ err: 'Unknown main Store category' });
            return 1;
          }
        }
        const ok = await this.warehouse.db.setListingApproved(signature, approved);
        if (!ok) {
          mycallback({ err: 'Unable to update listing' });
          return 1;
        }
        if (approved && market_category) {
          await this.warehouse.db.setListingMarketCategory(signature, market_category);
        }

        mycallback({
          signature,
          approved: approved ? 1 : 0,
          market_category: approved ? market_category : String(row.market_category || '')
        });
        return 1;
      }
    }

    if (txmsg?.request === 'load-listing' && txmsg?.data?.module === this.name) {
      if (!this.app.BROWSER && mycallback != null) {
        try {
          const row = txmsg.data.signature
            ? await this.warehouse.db.returnCanonicalListingBySignature(txmsg.data.signature)
            : txmsg.data.seller && txmsg.data.nft_id
              ? (await this.warehouse.db.returnActiveListingsForSeller(txmsg.data.seller, txmsg.data.nft_id))[0]
              : null;
          const Listing = require('./lib/listing');
          if (!row || !new Listing(row).isAvailable() || Number(row.quantity) <= 0) {
            mycallback({ err: 'Listing unavailable' });
            return 1;
          }
          const summary = await this.warehouse.summaryFromListingRow(row);
          mycallback({ listing: summary.serialize() });
        } catch (err) {
          console.error('Store: shared listing lookup failed', err);
          mycallback({ err: 'Unable to load listing' });
        }
        return 1;
      }
    }

    if (txmsg?.request === 'load-seller-inventory') {
      if (!this.app.BROWSER && mycallback != null) {
        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const seller = String(data.seller || '').trim();
        const result = await this.warehouse.returnSellerInventory(seller);
        mycallback({
          seller: result.seller,
          active: (result.active || []).map((summary) => summary.serialize()),
          sold: (result.sold || []).map((summary) => summary.serialize())
        });
        return 1;
      }
    }

    if (txmsg?.request === 'load-listing-spend') {
      if (!this.app.BROWSER && mycallback != null) {
        const data = txmsg.data && typeof txmsg.data === 'object' ? txmsg.data : {};
        const signature = String(data.signature || '').trim();
        const requester = String(tx.from?.[0]?.publicKey || '').trim();
        // Only the longest-chain inclusion holds slips the chain can still spend.
        const row = signature
          ? await this.warehouse.db.returnCanonicalListingBySignature(signature)
          : null;
        const Listing = require('./lib/listing');
        const listing = row ? new Listing(row) : null;
        if (!listing || !listing.isAvailable() || !requester || listing.seller !== requester) {
          mycallback(null);
          return 1;
        }
        mycallback({
          signature: listing.signature,
          nft_id: listing.nft_id,
          seller: listing.seller,
          quantity: listing.quantity,
          price: listing.price,
          category: listing.category,
          access_script: listing.access_script,
          access_hash: listing.access_hash,
          p2sh_address: listing.p2sh_address,
          utxo_slip1: listing.utxo_slip1,
          utxo_slip2: listing.utxo_slip2,
          utxo_slip3: listing.utxo_slip3
        });
        return 1;
      }
    }

    return super.handlePeerTransaction(app, tx, peer, mycallback);
  }

  requestStoreModerationState() {
    if (!this.app.BROWSER) {
      return;
    }
    const peerKey = this.store_public_key;
    if (!peerKey || !this.app?.network?.sendRequestAsTransaction) {
      return;
    }

    this.app.network.sendRequestAsTransaction(
      'store-moderation',
      { module: 'Store' },
      (response) => {
        this.applyStoreModerationResponse(response);
      },
      peerKey,
      true
    );
  }

  applyStoreModerationResponse(response = {}) {
    if (!this.app.BROWSER) {
      return;
    }

    const payload =
      response && typeof response === 'object'
        ? response.request === 'store-moderation-response' &&
          response.data &&
          typeof response.data === 'object'
          ? response.data
          : response
        : {};

    const authorized = Number(payload.authorized) === 1 ? 1 : 0;
    const pending = authorized ? Math.max(0, Number(payload.pending) || 0) : 0;

    this.listings_to_moderate = pending;
    this.main?.menu?.showModeration?.(this.listings_to_moderate);
    this.app.connection.emit('saito-notification', {
      id: 'store-moderation',
      text: 'There are new listings on the Store to moderate.',
      href: '/store/moderate',
      pending: this.listings_to_moderate
    });

    if (!this.app.options || typeof this.app.options !== 'object') {
      this.app.options = {};
    }
    if (!this.app.options.store || typeof this.app.options.store !== 'object') {
      this.app.options.store = {};
    }
    this.app.options.store.moderator = authorized;
    this.app.storage?.saveOptions?.();
  }

  /**
   * ModTools seller whitelist used for the main Store catalog.
   */
  returnMarketplaceWhitelist() {
    const modtools = this.app.modules.returnModuleBySlug('modtools');
    return Array.isArray(modtools?.whitelisted_publickeys)
      ? modtools.whitelisted_publickeys.slice()
      : [];
  }

  txIsFromAnyKey(tx, keys = []) {
    if (!tx || !Array.isArray(keys) || !keys.length) {
      return false;
    }
    return keys.some((key) => {
      try {
        return tx.isFrom(key);
      } catch (err) {
        return false;
      }
    });
  }

  /**
   * Node-operator keys in app.options.admin. An empty list authorizes nobody
   * (unlike Admin module's open-if-unconfigured default).
   */
  loadWeb3PaymentOptions() {
    const web3 = this.app.options?.store?.web3;
    const key = String(web3?.treasury_publickey || '').trim();
    const valid =
      !!key &&
      (typeof this.app.crypto?.isPublicKey !== 'function' || this.app.crypto.isPublicKey(key));
    this.web3_treasury_publickey = valid ? key : '';
    this.web3_payments_enabled = web3?.enabled === true && !!this.web3_treasury_publickey;
  }

  returnWeb3TreasuryPublicKey() {
    return String(this.web3_treasury_publickey || '').trim();
  }

  web3PaymentsEnabled() {
    if (this.app?.BROWSER) {
      return this.web3_payments_enabled === true;
    }
    return this.web3_payments_enabled === true && !!this.returnWeb3TreasuryPublicKey();
  }

  /**
   * Public key of the Mixin wallet that signs Web3 Saito fulfillment.
   * A remote payout uses the configured treasury. Local payout uses this node.
   */
  returnDiscoveredWeb3IssuanceKey() {
    const mixin = this.app.modules?.returnModule?.('Mixin');
    if (!mixin || typeof mixin.returnSaitoIssuancePublicKey !== 'function') {
      return '';
    }
    const key = String(mixin.returnSaitoIssuancePublicKey() || '').trim();
    if (!key) {
      return '';
    }
    if (typeof this.app.crypto?.isPublicKey === 'function' && !this.app.crypto.isPublicKey(key)) {
      return '';
    }
    return key;
  }

  returnWeb3AdminConfig() {
    return {
      enabled: this.web3PaymentsEnabled(),
      treasury_publickey: this.returnWeb3TreasuryPublicKey(),
      discovered_publickey: this.returnDiscoveredWeb3IssuanceKey()
    };
  }

  saveWeb3PaymentOptions({ enabled, treasury_publickey } = {}) {
    if (!this.app.options || typeof this.app.options !== 'object') {
      this.app.options = {};
    }
    if (!this.app.options.store || typeof this.app.options.store !== 'object') {
      this.app.options.store = {};
    }
    const current =
      this.app.options.store.web3 && typeof this.app.options.store.web3 === 'object'
        ? this.app.options.store.web3
        : {};
    const key =
      treasury_publickey === undefined
        ? String(current.treasury_publickey || '').trim()
        : String(treasury_publickey || '').trim();
    this.app.options.store.web3 = {
      enabled: enabled === true && !!key,
      treasury_publickey: key
    };
    this.loadWeb3PaymentOptions();
    this.app.storage?.saveOptions?.();
    return this.returnWeb3AdminConfig();
  }

  requestWeb3PaymentStatus() {
    if (!this.app.BROWSER) {
      return;
    }
    const peerKey = this.store_public_key;
    if (!peerKey || !this.app.network?.sendRequestAsTransaction) {
      return;
    }
    this.app.network.sendRequestAsTransaction(
      'store-web3-status',
      { module: this.name },
      (response) => {
        this.web3_payments_enabled = response?.enabled === true;
      },
      peerKey
    );
  }

  isStoreAdmin(tx) {
    const admins = Array.isArray(this.app.options?.admin) ? this.app.options.admin : [];
    return this.txIsFromAnyKey(tx, admins);
  }

  /**
   * Listing moderation: node admins, plus anyone on the Store seller whitelist.
   */
  canModerateStore(tx) {
    return this.isStoreAdmin(tx) || this.txIsFromAnyKey(tx, this.returnMarketplaceWhitelist());
  }

  respondTo(type = '', obj) {
    if (type === 'admin-config') {
      if (this.app.BROWSER) {
        return null;
      }
      return {
        id: this.returnSlug(),
        name: this.name,
        getConfig: async () => this.returnWeb3AdminConfig(),
        updateConfig: async (config = {}) => {
          if (config.action === 'disable') {
            return this.saveWeb3PaymentOptions({ enabled: false });
          }
          if (config.action === 'authorize') {
            const submitted = String(config.treasury_publickey || '').trim();
            if (!submitted) {
              return this.saveWeb3PaymentOptions({ enabled: false, treasury_publickey: '' });
            }
            if (
              typeof this.app.crypto?.isPublicKey === 'function' &&
              !this.app.crypto.isPublicKey(submitted)
            ) {
              throw new Error('That is not a valid Saito public key.');
            }
            return this.saveWeb3PaymentOptions({
              enabled: true,
              treasury_publickey: submitted
            });
          }
          throw new Error('Unsupported Store configuration action.');
        }
      };
    }

    if (type === 'admin-sidebar') {
      if (!this.app.BROWSER) {
        return null;
      }
      return {
        id: this.returnSlug(),
        name: this.name,
        render: () => {
          if (!this.admin_ui) {
            this.admin_ui = new StoreAdmin(this.app, this);
          }
          this.admin_ui.render();
        }
      };
    }

    if (type === 'redsquare-profile') {
      const publicKey = String(obj?.publicKey || '').trim();
      if (!publicKey) {
        return null;
      }

      let link = String(obj?.profile?.store || '').trim();
      if (!link) {
        const api = this.app.modules.returnFirstRespondTo?.('profile-update');
        if (api && typeof api.get === 'function') {
          try {
            const profile = api.get(publicKey) || {};
            link = String(profile.store || '').trim();
          } catch (err) {
            link = '';
          }
        }
      }
      if (!link) {
        return null;
      }

      return {
        text: 'Store',
        link
      };
    }

    if (type === 'user-menu') {
      const publicKey = String(obj?.publicKey || '').trim();
      if (!publicKey) {
        return null;
      }

      return {
        text: publicKey === this.publicKey ? 'My Store' : 'View Store',
        icon: 'fa-solid fa-store',
        callback: (app, key) => {
          navigateWindow(this.returnStorefrontPath(key));
        }
      };
    }

    if (type === 'saito-header') {
      if (this.browser_active) {
        return [];
      }

      return [
        {
          text: 'Store',
          icon: 'fa-solid fa-store',
          rank: 15,
          type: 'navigation',
          navigation: '/store',
          callback: () => {
            navigateWindow('/store');
          }
        }
      ];
    }

    if (type === 'saito-create-nft') {
      return {
        title: 'Store Rental NFT',
        class: ['store-nft-rental'],
        upload_text: 'drag-and-drop image for this rental listing',
        createData: async (modfile, metadata = {}) => {
          const image =
            metadata.image ||
            (modfile && String(modfile).startsWith('data:image') ? modfile : '') ||
            '';
          if (!image) {
            salert('Attach an image for the Rental NFT');
            return false;
          }
          if (!metadata.file_id) {
            salert('Missing Vault file_id for this rental NFT');
            return false;
          }
          if (!metadata.link) {
            salert('Missing Vault link for this rental NFT');
            return false;
          }
          if (!metadata.filename) {
            salert('Missing Vault filename for this rental NFT');
            return false;
          }
          if (!metadata.file_access_script) {
            salert('Missing Vault file_access_script for this rental NFT');
            return false;
          }
          if (!metadata.nft_type) {
            salert('Missing source nft_type for this rental NFT');
            return false;
          }

          let hours = parseInt(metadata.duration_hours, 10);
          if (!Number.isFinite(hours) || hours < 1) {
            hours = 1;
          }
          if (hours > 24) {
            hours = 24;
          }

          const duration_ms =
            Number(metadata.duration_ms) > 0 ? Number(metadata.duration_ms) : hours * 60 * 60 * 1000;

          // Vault protected-file fields stay on txmsg.data under established names.
          // Slip/NFT type remains store-nft-rental; data.nft_type is the source type.
          return {
            module: 'Store',
            link: String(metadata.link),
            nft_type: String(metadata.nft_type),
            filename: String(metadata.filename),
            file_id: String(metadata.file_id),
            file_access_script:
              typeof metadata.file_access_script === 'string'
                ? metadata.file_access_script
                : JSON.stringify(metadata.file_access_script),
            duration_hours: hours,
            duration_ms,
            rights: metadata.rights || 'all',
            image
          };
        }
      };
    }

    if (type === 'saito-sell-nft') {
      return {
        render: (defaults = {}) => {
          if (this.app.BROWSER && typeof this.attachStyleSheets === 'function') {
            this.attachStyleSheets();
          }

          if (this.main?.openSell) {
            this.main.openSell(defaults);
            return;
          }

          if (!this.listing_overlay) {
            const NftPickerOverlay = require('./lib/ui/overlays/nft-picker');
            const ListingDetailOverlay = require('./lib/ui/overlays/listing-detail');
            const RentalListingOverlay = require('./lib/ui/overlays/rental-listing');
            const { normalizeListingMode } = require('./lib/categories');
            const nft_picker = new NftPickerOverlay(this.app, this);
            const listing_detail = new ListingDetailOverlay(this.app, this);
            const rental_listing = new RentalListingOverlay(this.app, this);
            nft_picker.onSelect = (nft, defs) => {
              if (normalizeListingMode(defs?.listing_mode) === 'rent') {
                rental_listing.render({ source_nft: nft, defaults: defs });
                return;
              }
              listing_detail.render({ mode: 'edit', nft, defaults: defs });
            };
            listing_detail.onBack = (defs) => {
              nft_picker.render(defs || {});
            };
            rental_listing.onBack = (defs) => {
              nft_picker.render({ ...(defs || {}), listing_mode: 'rent' });
            };
            this.listing_overlay = {
              render: (defs = {}) => {
                const next = {
                  ...defs,
                  listing_mode: normalizeListingMode(defs.listing_mode)
                };
                if (next?.nft) {
                  if (next.listing_mode === 'rent') {
                    rental_listing.render({ source_nft: next.nft, defaults: next });
                  } else {
                    listing_detail.render({ mode: 'edit', nft: next.nft, defaults: next });
                  }
                } else {
                  nft_picker.render(next);
                }
              }
            };
          }

          this.listing_overlay.render(defaults);
        }
      };
    }

    //
    // store-nft-rental transfers: mutate the EXISTING Bound NFT transfer by
    // appending a hop on tx.msg.data.path (Stack pattern). Default delegated: 0;
    // Store listing passes { delegated: true }. Does not create/sign/propagate.
    //
    if (type === 'saito-nft-transfer') {
      let this_mod = this;
      return {
        class: ['store-nft-rental'],
        onTransfer: async (nft = null, tx = null, receiver = '', data = {}) => {
          if (!tx) {
            return tx;
          }

          if (!tx.msg) {
            tx.msg = {};
          }
          if (!tx.msg.data || typeof tx.msg.data !== 'object') {
            tx.msg.data = {};
          }
          if (!Array.isArray(tx.msg.data.path)) {
            tx.msg.data.path = [];
          }

          receiver = String(receiver || '').trim();
          if (!receiver) {
            return tx;
          }

          let expires_at = null;
          if (tx.msg.data.expires_at != null && tx.msg.data.expires_at !== '') {
            expires_at = Number(tx.msg.data.expires_at);
          } else {
            const nft_data = nft?.tx?.returnMessage?.()?.data || nft?.data || {};
            const duration_ms = Number(nft_data.duration_ms || tx.msg.data.duration_ms);
            if (Number.isFinite(duration_ms) && duration_ms > 0) {
              expires_at = Date.now() + duration_ms;
            }
          }
          if (expires_at == null || !Number.isFinite(expires_at)) {
            throw new Error('store-nft-rental transfer requires expires_at or duration_ms');
          }
          tx.msg.data.expires_at = expires_at;

          let file_id = tx.msg.data.file_id || null;
          if (!file_id) {
            const nft_data = nft?.tx?.returnMessage?.()?.data || nft?.data || null;
            if (nft_data?.file_id) {
              file_id = nft_data.file_id;
            }
          }
          if (!file_id && nft?.json) {
            try {
              const parsed = typeof nft.json === 'string' ? JSON.parse(nft.json) : nft.json;
              file_id = parsed?.file_id || parsed?.data?.file_id || null;
            } catch (err) {
              file_id = null;
            }
          }
          if (!file_id) {
            throw new Error('store-nft-rental transfer requires file_id');
          }
          file_id = String(file_id);
          tx.msg.data.file_id = file_id;

          // Transfer context only — never infer from NFT type.
          const delegated = data && data.delegated === true ? 1 : 0;
          const value_obj = {
            timestamp: Date.now(),
            file_id: file_id,
            expires_at: Number(expires_at),
            delegated: delegated
          };
          const value_b64 = Buffer.from(JSON.stringify(value_obj)).toString('base64');
          const binding_hash = '';
          const canonical_string = `${receiver}|${value_b64}|${binding_hash}`;
          const hash_digest = this_mod.app.crypto.hash(canonical_string);
          const privatekey = await this_mod.app.wallet.getPrivateKey();
          const sig = this_mod.app.crypto.signMessage(hash_digest, privatekey);

          tx.msg.data.path.push({
            to: receiver,
            value: value_b64,
            sig: sig
          });

          return tx;
        }
      };
    }

    return super.respondTo(type, obj);
  }

  /**
   * Path for a public creator storefront: /store/<publickey>
   */
  returnStorefrontPath(publicKey = '') {
    const key = String(publicKey || '').trim();
    if (!key) {
      return '/' + encodeURI(this.returnSlug());
    }
    return `/${encodeURI(this.returnSlug())}/${encodeURIComponent(key)}`;
  }

  /**
   * Path for seller administration: /store/<publickey>/admin
   */
  returnAdminPath(publicKey = '') {
    const base = this.returnStorefrontPath(publicKey);
    if (!String(publicKey || '').trim()) {
      return base;
    }
    return `${base}/admin`;
  }

  /**
   * Absolute shareable URL for a public creator storefront.
   */
  returnStorefrontUrl(publicKey = '') {
    const path = this.returnStorefrontPath(publicKey);
    if (this.app.BROWSER && typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${path}`;
    }
    return path;
  }

  /**
   * Absolute URL for seller administration.
   */
  returnAdminUrl(publicKey = '') {
    const path = this.returnAdminPath(publicKey);
    if (this.app.BROWSER && typeof window !== 'undefined' && window.location?.origin) {
      return `${window.location.origin}${path}`;
    }
    return path;
  }

  async render() {
    if (!this.browser_active || !this.main) {
      return;
    }

    const route = this.returnStoreRouteFromPath();
    if (this.header) {
      this.header.header_class = 'store';
      this.header.storeKey = !route.moderate && route.publicKey ? String(route.publicKey) : '';
    }
    document.body.classList.add('store-body');

    await super.render();
    if (route.moderate) {
      await this.main.openModerate({ updateUrl: false });
      return;
    }
    if (route.publicKey) {
      await this.main.openStorefront(route.publicKey, {
        updateUrl: false,
        admin: route.admin,
        category: route.category
      });
      return;
    }

    if (!route.publicKey && !route.moderate && !route.signature) {
      this.main.manager.browse.category = route.category || '';
      this.main.manager.browse.featured = route.featured !== false && !route.category;
      this.main.menu.setActive(route.category || (this.main.manager.browse.featured ? 'featured' : ''));
    }
  }

  /**
   * Parse storefront, admin, moderation, category, and listing URLs.
   * A 128-character hex segment is a listing signature, 66-character hex is a
   * legacy NFT id, and a lowercase slug is a category.
   */
  returnStoreRouteFromPath(location = null) {
    const currentLocation =
      location || (this.app.BROWSER && typeof window !== 'undefined' ? window.location : null);
    if (!currentLocation) {
      return parseStorePath(this.slug, '');
    }
    return parseStorePath(this.slug, currentLocation.pathname || '');
  }

  /**
   * Parse /store/<publickey> (or admin) public key from the current browser path.
   */
  returnStorefrontKeyFromPath() {
    return this.returnStoreRouteFromPath().publicKey;
  }

  shouldAffixCallbackToModule(modname, tx = null) {
    if (modname === this.name) {
      return 1;
    }
    // Allow the shared transaction monitor to receive confirmations it is watching.
    if (
      this.transaction_monitor?.tx &&
      tx?.signature &&
      tx.signature === this.transaction_monitor.tx.signature
    ) {
      return 1;
    }
    return 0;
  }

  async onConfirmation(blk, tx, conf = 0) {
    if (Number(conf) !== 0) {
      return;
    }

    if (Number(tx?.type) === TransactionType.ATR) {
      await this.receiveATRListAssetTransaction(blk, tx);
      return;
    }

    const txmsg = tx.returnMessage();
    if (txmsg.module !== 'Store') {
      return;
    }

    switch (txmsg.request) {
      case 'list-asset':
        this.app.connection.emit('store-list-asset', { blk, tx, conf });
        console.log('Store: onConfirmation list-asset conf=0', tx.signature);
        await this.receiveListAssetTransaction(blk, tx);
        break;

      case 'delist-asset':
        console.log('Store: onConfirmation delist-asset conf=0', tx.signature);
        await this.receiveDelistAssetTransaction(blk, tx);
        break;

      case 'purchase-asset':
        this.app.connection.emit('store-purchase-asset', { blk, tx, conf });
        console.log('Store: onConfirmation purchase-asset conf=0', tx.signature);
        await this.receivePurchaseAssetTransaction(blk, tx);
        break;

      case 'order-refund':
        this.app.connection.emit('store-order-refund', { blk, tx, conf });
        console.log('Store: onConfirmation order-refund conf=0', tx.signature);
        if (!this.app.BROWSER) {
          try {
            await this.warehouse.refunds.observeInclusion(blk, tx);
          } catch (err) {
            console.error('Store: refund inclusion was not recorded', {
              refund_tx_sig: tx.signature,
              error: err?.message || String(err)
            });
          }
        }
        if (this.app.BROWSER && typeof siteMessage === 'function') {
          siteMessage('Refund Issued: order could not be processed.', 5000);
        }
        break;

      default:
        break;
    }
  }

  async onNewBlock(blk, lc) {
    if (this.app.BROWSER) {
      this.app.connection.emit('store-new-block', { blk, lc });
      return;
    }

    if (lc) {
      for (const tx of blk?.transactions || []) {
        if (Number(tx?.type) === TransactionType.ATR) {
          await this.onConfirmation(blk, tx, 0);
        }
      }
    }

    await this.warehouse.onNewBlock(blk, lc);
  }

  async recoverRecentAtrListings() {
    const chain = this.app?.blockchain;
    if (
      !chain ||
      typeof chain.getLatestBlockId !== 'function' ||
      typeof chain.getLongestChainHashAtId !== 'function' ||
      typeof chain.getBlock !== 'function'
    ) {
      return;
    }

    const stored = await this.warehouse.db.returnListingRowsForSpendMatch();
    const signatures = new Set(
      (stored || []).map((row) => String(row.signature || '')).filter(Boolean)
    );
    if (!signatures.size) {
      return;
    }

    const latest = Number(await chain.getLatestBlockId()) || 0;
    const lookback = Math.max(1, Number(this.fulfillment_reconcile_blocks) || 512);
    for (let id = Math.max(1, latest - lookback + 1); id <= latest; id++) {
      try {
        const hash = await chain.getLongestChainHashAtId(id);
        if (!hash) continue;
        const blk = await chain.getBlock(hash, true);
        for (const tx of blk?.transactions || []) {
          if (
            Number(tx?.type) === TransactionType.ATR &&
            signatures.has(String(tx.signature || ''))
          ) {
            await this.onConfirmation(blk, tx, 0);
          }
        }
      } catch (err) {
        console.warn('Store: could not replay recent ATR block', id, err?.message || err);
      }
    }
  }

  async onChainReorganization(block_id, block_hash, lc) {
    if (this.app.BROWSER) {
      return;
    }

    await this.warehouse.onChainReorganization(block_id, block_hash, lc);
  }

  async returnShortLinkSocial(row, req) {
    const origin = `${req.protocol}://${req.get('host')}`;
    const target = new URL(row.link, origin);
    if (target.origin !== origin) {
      return null;
    }

    const route = this.returnStoreRouteFromPath(target);
    const listing = route.signature
      ? await this.warehouse.db.returnCanonicalListingBySignature(route.signature)
      : route.publicKey && route.nft_id
        ? (await this.warehouse.db.returnActiveListingsForSeller(route.publicKey, route.nft_id))[0]
        : null;
    if (!listing) {
      return null;
    }
    const summary = await this.warehouse.summaryFromListingRow(listing);
    let image = '/store/img/store.png';
    if (this.image_cache[summary.nft_id]?.startsWith('data:image/')) {
      image = summary.returnCacheImageUrl();
    } else if (/^(https?:\/\/|\/)/i.test(summary.image || '')) {
      image = summary.image;
    }
    return {
      ...this.social,
      title: summary.returnTitle(),
      description: [summary.returnPrice(), summary.returnDescription()].filter(Boolean).join(' — '),
      url: `${origin}${target.pathname}`,
      image: new URL(image, origin).href
    };
  }

  webServer(app, expressapp, express, alternative_slug = null) {
    const webdir = `${__dirname}/../../mods/${this.dirname}/web`;
    const uri = alternative_slug || '/' + encodeURI(this.returnSlug());
    const self = this;

    const sendStoreHtml = async (req, res) => {
      const origin = `${req.protocol}://${req.get('host')}`;
      let social = {
        ...self.social,
        url: `${origin}${uri}`,
        image: `${origin}${uri}/img/store.png`
      };
      if (req.params.signature || req.params.nft_id) {
        try {
          const listingSocial = await self.returnShortLinkSocial(
            {
              link: req.params.signature
                ? `/${self.returnSlug()}/listing/${encodeURIComponent(req.params.signature)}`
                : `/${self.returnSlug()}/${encodeURIComponent(req.params.publickey)}/${encodeURIComponent(req.params.nft_id)}`
            },
            req
          );
          if (listingSocial) {
            social = listingSocial;
          } else {
            res.status(404);
          }
        } catch (err) {
          console.error('Store: listing metadata lookup failed', err);
          res.status(500);
        }
      }
      const html = index(app, self, app.build_number, social);
      res.setHeader('Content-type', 'text/html');
      res.charset = 'UTF-8';
      return res.send(html);
    };

    expressapp.get(`${uri}/cache/:nft_id.img`, function (req, res) {
      const nft_id = decodeURIComponent(String(req.params.nft_id || ''));
      if (!nft_id) {
        return res.status(404).end();
      }
      return serveCachedImageResponse(self, res, nft_id);
    });

    expressapp.use(uri, express.static(webdir));

    // /store — main browse shell
    expressapp.get(uri, sendStoreHtml);

    expressapp.get(`${uri}/listing/:signature`, sendStoreHtml);

    // /store/moderate — marketplace moderation (must precede /:publickey)
    expressapp.get(`${uri}/moderate`, sendStoreHtml);

    expressapp.get(`${uri}/category/:category_id`, sendStoreHtml);

    // /store/<publickey>/admin — seller administration shell (client routes after load)
    expressapp.get(`${uri}/:publickey/admin`, sendStoreHtml);

    expressapp.get(`${uri}/:publickey/:nft_id`, sendStoreHtml);

    // /store/<publickey> — public creator storefront shell (client routes after load)
    expressapp.get(`${uri}/:publickey`, sendStoreHtml);
  }
}

module.exports = Store;
