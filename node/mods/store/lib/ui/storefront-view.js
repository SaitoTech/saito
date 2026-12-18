const StorefrontViewTemplate = require('./storefront-view.template');
const Teasers = require('./teasers');
const EmptyPanel = require('./empty-panel');
const ListingsTableTemplate = require('./listings-table.template');
const CatalogFooterTemplate = require('./catalog-footer.template');
const { loadListingsPage } = require('./browse-listings');
const { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } = require('../categories');
const { submitListingForApproval, markStoreWeb3Active } = require('./listing-approval');
const {
  loadMerchantHome,
  readProgress,
  markProgress,
  merchantHomeTemplate
} = require('./merchant-home');

class StorefrontView {
  constructor(app, mod, container = '', callbacks = {}) {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.onSell = callbacks.onSell;
    this.onViewChange = callbacks.onViewChange;
    this.publicKey = '';
    /** @type {import('../summary')[]} */
    this.activeSummaries = [];
    this.inventoryLoaded = false;
    this.loading = false;
    this.loadFailed = false;
    this.loadToken = 0;
    this.page = 1;
    this.page_size = DEFAULT_PAGE_SIZE;
    this.pagination = null;
    this.successArmed = false;
    this.successVisible = false;
    this.successDismissed = false;
    this.merchant = null;
    this.merchantFor = '';
    this.merchantLoading = false;
    this.merchantFailed = false;
    this.merchantToken = 0;
    this.setupOpen = false;

    this.teasers = new Teasers(app, mod, '');
    this.empty = new EmptyPanel(app, mod, {
      title: 'No listings yet',
      body: 'Items you put up for sale will appear here.',
      actionLabel: 'Add New Listing',
      onAction: () => this.onSell?.()
    });
    /** @type {'public' | 'admin' | 'admin-denied'} */
    this.viewMode = 'public';
    /** @type {'home' | 'active'} Admin content section when viewMode is admin */
    this.adminSection = 'home';
    this.category = '';
    this.featured = true;
    this.categories = [];
    this.featuredIds = [];

    // Progress overlay complete → refresh inventory from warehouse (no local injection).
    this.app.connection.on('store-listing-lifecycle', (entry) => {
      if (!this.publicKey || entry?.phase !== 'complete') {
        return;
      }
      if (this.successArmed && !this.successDismissed && this.isAdminHome()) {
        this.successVisible = true;
        this.renderSuccessBanner();
      }
      if (this.isOwnStorefront() || this.viewMode === 'public') {
        this.reloadInventory().then(() => {
          const manager = this.mod.main?.manager;
          if (manager?.activePanel === 'sales') {
            manager.sales.show();
          }
          if (this.isAdminHome()) {
            void this.loadMerchantHome({ force: true });
          }
        });
      }
    });

  }

  armSuccessBanner() {
    this.successArmed = true;
    this.successDismissed = false;
    this.successVisible = false;
  }

  clearSuccessBanner() {
    this.successVisible = false;
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }

    if (!this.container) {
      return;
    }

    if (this.viewMode === 'admin-denied') {
      this.app.browser.replaceElementContentBySelector(
        StorefrontViewTemplate({
          adminDenied: true
        }),
        this.container
      );
      return;
    }

    const isDashboard = this.isAdminMode();
    const shareUrl = this.publicKey ? this.mod.returnStorefrontUrl?.(this.publicKey) || '' : '';

    this.app.browser.replaceElementContentBySelector(
      StorefrontViewTemplate({
        title: '',
        description: '',
        shareUrl,
        loading:
          !!this.publicKey && this.loading && (this.viewMode === 'public' || this.isAdminActive()),
        isDashboard,
        adminSection: this.adminSection,
        showSuccess: this.isAdminHome() && this.successVisible
      }),
      this.container
    );

    this.teasers.container = `${this.container} .teasers`;
    this.attachHeaderEvents();

    if (!this.publicKey) {
      return;
    }

    if (this.isAdminHome()) {
      if (this.merchantFor && this.merchantFor !== this.publicKey) {
        this.merchant = null;
        this.merchantFor = '';
        this.merchantFailed = false;
      }
      void this.loadMerchantHome();
      return;
    }

    if (this.loading) {
      return;
    }

    this.renderResults();
  }

  renderSuccessBanner() {
    const root = document.querySelector(this.container);
    if (!root || !this.isAdminHome()) {
      return;
    }

    let banner = root.querySelector('[data-listing-success]');
    if (this.successVisible && !banner) {
      this.render();
      return;
    }
    if (!this.successVisible && banner) {
      banner.remove();
    }
  }

  attachHeaderEvents() {
    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }

    root.querySelector('[data-action="dismiss-success"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.successVisible = false;
      this.successDismissed = true;
      this.successArmed = false;
      root.querySelector('[data-listing-success]')?.remove();
    });
  }

  paintMerchant(shareUrl = '') {
    const host = document.querySelector(`${this.container} [data-merchant-home]`);
    if (!host || !this.isAdminHome()) {
      return;
    }
    const url = shareUrl || (this.publicKey ? this.mod.returnStorefrontUrl?.(this.publicKey) || '' : '');
    host.innerHTML = merchantHomeTemplate({
      app: this.app,
      shareUrl: url,
      home: this.merchant,
      loading: this.merchantLoading && !this.merchant,
      failed: this.merchantFailed && !this.merchant,
      progress: readProgress(this.app, this.publicKey),
      setupOpen: this.setupOpen
    });
    this.attachMerchantEvents(url);
  }

  async loadMerchantHome({ force = false } = {}) {
    if (!this.publicKey || !this.isAdminHome()) {
      return;
    }
    if (this.merchantLoading && !force) {
      this.paintMerchant();
      return;
    }
    const key = this.publicKey;
    const token = ++this.merchantToken;
    this.merchantLoading = true;
    this.merchantFailed = false;
    if (this.merchantFor !== key) {
      this.merchant = null;
    }
    this.paintMerchant();
    try {
      const home = await loadMerchantHome(this.app, this.mod);
      if (token !== this.merchantToken || this.publicKey !== key) {
        return;
      }
      this.merchant = home;
      this.merchantFor = key;
      this.merchantFailed = false;
    } catch (err) {
      console.warn('Store: merchant home failed', err?.message || err);
      if (token !== this.merchantToken || this.publicKey !== key) {
        return;
      }
      this.merchant = null;
      this.merchantFor = '';
      this.merchantFailed = true;
    }
    this.merchantLoading = false;
    if (this.isAdminHome()) {
      this.paintMerchant();
    }
  }

  async copyStoreUrl(shareUrl = '') {
    const raw = String(shareUrl || '').trim();
    if (!raw) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(raw);
      } else {
        const input = document.createElement('input');
        input.value = raw;
        document.body.appendChild(input);
        input.select();
        document.execCommand('copy');
        input.remove();
      }
      markProgress(this.app, this.publicKey, 'shared');
      if (typeof siteMessage === 'function') {
        siteMessage('Store link copied', 1500);
      }
      this.paintMerchant(raw);
    } catch (err) {
      console.warn('Store: copy storefront URL failed', err?.message || err);
    }
  }

  attachMerchantEvents(shareUrl = '') {
    const root = document.querySelector(`${this.container} [data-merchant-home]`);
    if (!root) {
      return;
    }
    root.querySelectorAll('[data-action]').forEach((button) => {
      button.addEventListener('click', (event) => {
        const action = button.getAttribute('data-action') || '';
        if (action === 'preview-store') {
          event.preventDefault();
          markProgress(this.app, this.publicKey, 'previewed');
          this.mod.main?.onNavigate?.('view-store');
          return;
        }
        if (action === 'copy-url') {
          event.preventDefault();
          void this.copyStoreUrl(shareUrl);
          return;
        }
        if (action === 'list-item') {
          event.preventDefault();
          this.onSell?.();
          return;
        }
        if (action === 'open-settings') {
          event.preventDefault();
          this.mod.main?.openSettings?.();
          return;
        }
        if (action === 'open-listings') {
          event.preventDefault();
          this.mod.main?.onNavigate?.('active');
          return;
        }
        if (action === 'open-sales') {
          event.preventDefault();
          this.mod.main?.onNavigate?.('sold');
          return;
        }
        if (action === 'toggle-setup') {
          event.preventDefault();
          this.setupOpen = !this.setupOpen;
          this.paintMerchant(shareUrl);
        }
      });
    });
  }

  /**
   * Show a creator storefront or admin view for the given public key.
   * Active listings via load-listings (same API as marketplace browse).
   * @param {string} publicKey
   * @param {{ viewMode?: 'public' | 'admin' | 'admin-denied', adminSection?: 'home' | 'active' }} [opts]
   */
  async show(
    publicKey = '',
    { viewMode = 'public', adminSection = 'home', category = '', featured = false } = {}
  ) {
    const nextKey = String(publicKey || '').trim();
    if (!nextKey) {
      return;
    }

    const nextViewMode = viewMode === 'admin' || viewMode === 'admin-denied' ? viewMode : 'public';
    const nextSection = adminSection === 'active' ? 'active' : 'home';
    const nextCategory = String(category || '');
    const reuseAdminData =
      this.publicKey === nextKey &&
      this.viewMode === 'admin' &&
      nextViewMode === 'admin' &&
      this.inventoryLoaded &&
      !this.loading &&
      this.category === nextCategory;

    this.publicKey = nextKey;
    this.viewMode = nextViewMode;
    this.adminSection = nextSection;
    this.category = nextCategory;
    this.featured = nextViewMode === 'public' && (!!featured || !nextCategory);

    if (this.viewMode === 'admin-denied') {
      this.loading = false;
      this.render();
      return;
    }

    // Switch Store Admin ↔ Active Listings without refetching when data is warm.
    if (reuseAdminData && nextSection === 'home') {
      this.render();
      return;
    }

    if (nextSection === 'active') {
      this.page = 1;
      this.pagination = null;
      this.inventoryLoaded = false;
      await this.reloadInventory();
      return;
    }

    this.inventoryLoaded = false;
    await this.reloadInventory();
  }

  async reloadInventory() {
    if (!this.publicKey) {
      return;
    }

    if (this.isAdminActive()) {
      await this.loadAdminPage({ page: this.page || 1 });
      return;
    }

    this.loading = true;
    this.loadFailed = false;
    const token = ++this.loadToken;
    this.render();

    try {
      const result = await loadListingsPage(this.app, this.mod, {
        public_key: this.publicKey,
        category: this.featured ? '' : this.category || '',
        featured: this.featured,
        offset: 0,
        page_size: MAX_PAGE_SIZE
      });
      if (token !== this.loadToken) {
        return;
      }
      const featuredVisible =
        result.featured_visible !== 0 && result.featured_visible !== false;
      if (this.featured && !featuredVisible) {
        const next = (result.categories || []).find((category) => category?.category_id);
        if (next?.category_id) {
          this.loading = false;
          this.mod.main?.openStorefront?.(this.publicKey, {
            category: next.category_id,
            featured: false,
            admin: false,
            asPublic: this.viewMode === 'public' && this.isOwnStorefront()
          });
          return;
        }
      }
      this.activeSummaries = result.listings || [];
      this.categories = result.categories || [];
      this.featuredIds = result.featured || [];
      this.inventoryLoaded = true;
      this.mod.header?.setCatalog?.({
        categories: this.categories,
        active: this.featured && featuredVisible ? 'featured' : this.category || '',
        featuredVisible
      });
    } catch (err) {
      console.warn('Store: load-listings (storefront) failed', err?.message || err);
      if (token !== this.loadToken) {
        return;
      }
      this.activeSummaries = [];
      this.inventoryLoaded = true;
      this.loadFailed = true;
    }

    if (token !== this.loadToken) {
      return;
    }

    this.loading = false;
    this.render();
  }

  async loadAdminPage({ page = this.page } = {}) {
    if (!this.publicKey) {
      return;
    }

    const next_page = Math.max(1, Number(page) || 1);
    const offset = (next_page - 1) * this.page_size;

    this.page = next_page;
    this.loading = true;
    this.loadFailed = false;
    const token = ++this.loadToken;
    this.render();

    try {
      const result = await loadListingsPage(this.app, this.mod, {
        public_key: this.publicKey,
        category: '',
        featured: false,
        offset,
        page_size: this.page_size,
        status: 'active'
      });
      if (token !== this.loadToken) {
        return;
      }
      this.activeSummaries = result.listings || [];
      this.categories = result.categories || [];
      this.featuredIds = result.featured || [];
      this.noteWeb3Listings(this.activeSummaries);
      this.pagination = result.pagination || null;
      this.page = this.pagination?.page || this.page;
      this.inventoryLoaded = true;
    } catch (err) {
      console.warn('Store: load-listings (admin active) failed', err?.message || err);
      if (token !== this.loadToken) {
        return;
      }
      this.activeSummaries = [];
      this.loadFailed = true;
      this.pagination = {
        offset: 0,
        page: 1,
        page_size: this.page_size,
        total: 0,
        total_pages: 0,
        has_next: false,
        has_previous: false
      };
      this.inventoryLoaded = true;
    }

    if (token !== this.loadToken) {
      return;
    }

    this.loading = false;
    this.render();
  }

  isOwnStorefront() {
    const walletKey = this.mod.publicKey || '';
    return !!this.publicKey && !!walletKey && this.publicKey === walletKey;
  }

  isAdminMode() {
    return this.viewMode === 'admin' && this.isOwnStorefront();
  }

  isAdminHome() {
    return this.isAdminMode() && this.adminSection !== 'active';
  }

  isAdminActive() {
    return this.isAdminMode() && this.adminSection === 'active';
  }

  noteWeb3Listings(listings = []) {
    if (!this.isOwnStorefront()) {
      return;
    }
    const hasWeb3 = listings.some((summary) => {
      const ticker = String(summary?.web3_ticker || '').trim().toUpperCase();
      return ticker !== '' && ticker !== 'SAITO';
    });
    if (!hasWeb3 || !markStoreWeb3Active(this.app)) {
      return;
    }
    if (this.mod.main?.menu?.mode === 'dashboard') {
      this.mod.main.menu.render();
    }
  }

  renderResults() {
    const status = document.querySelector(`${this.container} [data-storefront-status]`);
    if (status) {
      status.hidden = true;
      status.innerHTML = '';
    }

    if (this.isAdminActive()) {
      this.renderAdminTable();
      return;
    }

    const teasersEl = document.querySelector(`${this.container} .teasers`);
    if (!teasersEl) {
      return;
    }

    const visible = this.returnVisibleSummaries();
    if (!visible.length) {
      if (this.loadFailed) {
        teasersEl.innerHTML = '';
        const status = document.querySelector(`${this.container} [data-storefront-status]`);
        if (status) {
          status.hidden = false;
          status.innerHTML = '<p>Unable to load listings.</p>';
        }
        return;
      }
      this.renderVisitorEmpty(teasersEl);
      return;
    }

    this.teasers.render(`${this.container} .teasers`, visible);
  }

  renderVisitorEmpty(teasersEl) {
    teasersEl.innerHTML = '';
    const host = document.createElement('div');
    host.className = 'storefront-empty storefront-visitor-empty';
    host.innerHTML = `
      <div class="empty store-empty-state">
        <h2>Your store is waiting for its first listing</h2>
        <p>Create a listing to make your first item available in the Saito Store.</p>
      </div>
    `;
    teasersEl.appendChild(host);
  }

  renderAdminTable() {
    const host = document.querySelector(`${this.container} [data-listings-table]`);
    const footer = document.querySelector(`${this.container} [data-catalog-footer]`);
    if (!host) {
      return;
    }

    const listings = this.activeSummaries || [];
    const total = Number(this.pagination?.total ?? listings.length);

    if (!total) {
      if (this.loadFailed) {
        host.innerHTML = '';
        const failed = document.querySelector(`${this.container} [data-storefront-status]`);
        if (failed) {
          failed.hidden = false;
          failed.innerHTML = '<p>Unable to load listings.</p>';
        }
        if (footer) {
          footer.hidden = true;
          footer.innerHTML = '';
        }
        return;
      }
      host.innerHTML = '<div class="storefront-empty"></div>';
      if (footer) {
        footer.hidden = true;
        footer.innerHTML = '';
      }
      this.empty.title = '';
      this.empty.body = "You haven't added any listings yet.";
      this.empty.actionLabel = '+ Add New Listing';
      this.empty.onAction = () => this.onSell?.();
      this.empty.render(`${this.container} .storefront-empty`);
      return;
    }

    const names = {};
    (this.categories || []).forEach((category) => {
      names[category.category_id] = category.name;
    });
    host.innerHTML = ListingsTableTemplate({
      listings,
      caption: 'Listings',
      categoryNames: names,
      featuredIds: this.featuredIds || [],
      showFeatured: true
    });

    host.querySelectorAll('.listings-table tbody tr[data-signature]').forEach((row) => {
      row.classList.add('is-clickable');
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-feature-nft], [data-feature-move], [data-feature-save]')) {
          return;
        }
        e.preventDefault();
        const signature = row.getAttribute('data-signature') || '';
        if (!signature) {
          return;
        }
        const summary = (this.activeSummaries || []).find(
          (item) => String(item.listing_signature || '') === signature
        );
        if (!summary) {
          return;
        }
        if (!this.mod.delist_overlay) {
          const DelistOverlay = require('./overlays/delist-overlay');
          this.mod.delist_overlay = new DelistOverlay(this.app, this.mod);
        }
        this.mod.delist_overlay.open(summary);
      });

      row.querySelector('[data-feature-nft]')?.addEventListener('change', (e) => {
        e.stopPropagation();
        const nft_id = String(e.target.getAttribute('data-feature-nft') || '').toLowerCase();
        if (!nft_id) {
          return;
        }
        const next = (this.featuredIds || []).filter((id) => id !== nft_id);
        if (e.target.checked) {
          next.push(nft_id);
        }
        this.featuredIds = next;
        void this.saveFeatured();
      });

      const submitBtn = row.querySelector('[data-action="submit-main-store"]');
      submitBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const signature = row.getAttribute('data-signature') || '';
        if (!signature || submitBtn.disabled) {
          return;
        }
        submitBtn.disabled = true;
        submitListingForApproval(this.app, this.mod, signature).catch((err) => {
          console.warn('Store: submit-listing failed', err?.message || err);
          submitBtn.disabled = false;
          if (typeof siteMessage === 'function') {
            siteMessage(err?.message || 'Unable to submit listing for Store approval.', 4000);
          }
        });
      });
    });

    if (footer) {
      const footerHtml = CatalogFooterTemplate({
        pagination: this.pagination,
        empty: false,
        showAllListings: false
      });
      footer.hidden = !footerHtml;
      footer.innerHTML = footerHtml;
      CatalogFooterTemplate.attachCatalogFooterEvents(footer, {
        page: this.page,
        pagination: this.pagination,
        onPage: (page) => this.loadAdminPage({ page })
      });
    }
  }

  saveFeatured() {
    const status = document.querySelector(`${this.container} [data-featured-status]`);
    return new Promise((resolve) => {
      this.mod.createModifyStoreFeaturedListingsTransaction(this.featuredIds || [], '', (response) => {
        if (status) {
          status.textContent = response?.err ? response.err : 'Featured order saved';
        }
        resolve(response);
      });
    });
  }

  returnVisibleSummaries() {
    return this.filterHiddenListings(this.activeSummaries);
  }

  filterHiddenListings(summaries = []) {
    const lifecycle = this.mod.purchase_lifecycle;
    if (!lifecycle?.isListingHidden) {
      return summaries;
    }
    return summaries.filter((summary) => !lifecycle.isListingHidden(summary));
  }

  escapeHtml(value = '') {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
}

module.exports = StorefrontView;
