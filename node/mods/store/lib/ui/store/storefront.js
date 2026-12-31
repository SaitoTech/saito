const StorefrontTemplate = require('./storefront.template');
const Teasers = require('./teasers');
const { loadListingsPage } = require('../shared/listing-pages');
const { MAX_PAGE_SIZE } = require('../../categories');

class Storefront {
  constructor(app, mod, container = '') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.publicKey = '';
    /** @type {import('../summary')[]} */
    this.activeSummaries = [];
    this.inventoryLoaded = false;
    this.loading = false;
    this.loadFailed = false;
    this.loadToken = 0;
    this.category = '';
    this.featured = true;
    this.categories = [];
    this.teasers = new Teasers(app, mod, '');
    this.ownerCheckToken = 0;
    this.openingManage = false;

    this.app.connection.on('store-listing-lifecycle', (entry) => {
      if (!this.publicKey || entry?.phase !== 'complete') {
        return;
      }
      void this.reloadInventory();
    });
    this.app.connection.on('wallet-updated', () => {
      this.refreshEmptyOwnerState();
    });
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }
    if (!this.container) {
      return;
    }

    this.app.browser.replaceElementContentBySelector(
      StorefrontTemplate({
        loading: !!this.publicKey && this.loading
      }),
      this.container
    );
    this.teasers.container = `${this.container} .teasers`;

    if (!this.publicKey) {
      return;
    }
    if (this.loading) {
      return;
    }
    this.renderResults();
  }

  async show(publicKey = '', { category = '', featured = false } = {}) {
    const nextKey = String(publicKey || '').trim();
    if (!nextKey) {
      return;
    }

    this.publicKey = nextKey;
    this.category = String(category || '');
    this.featured = !!featured || !this.category;
    this.inventoryLoaded = false;
    await this.reloadInventory();
  }

  async reloadInventory() {
    if (!this.publicKey) {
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
      const featuredVisible = result.featured_visible !== 0 && result.featured_visible !== false;
      const visibleCategories = (result.categories || []).filter(
        (category) => category?.category_id && category.visible !== 0 && category.visible !== false
      );
      if (this.featured && !featuredVisible) {
        const next = visibleCategories[0];
        if (next?.category_id) {
          this.loading = false;
          this.mod.main?.openStorefront?.(this.publicKey, {
            category: next.category_id,
            featured: false,
            admin: false
          });
          return;
        }
      }
      if (
        !this.featured &&
        this.category &&
        !visibleCategories.some((category) => category.category_id === this.category)
      ) {
        this.loading = false;
        this.mod.main?.openStorefront?.(this.publicKey, {
          category: featuredVisible ? '' : visibleCategories[0]?.category_id || '',
          featured: featuredVisible,
          admin: false
        });
        return;
      }
      this.activeSummaries = result.listings || [];
      this.categories = result.categories || [];
      this.inventoryLoaded = true;
      this.mod.header?.setIdentity?.(result.identity || {});
      this.mod.header?.setCatalog?.({
        categories: this.categories,
        active: this.featured && featuredVisible ? 'featured' : this.category || '',
        featuredVisible
      });
    } catch (err) {
      console.warn('Store: store-load-listings (storefront) failed', err?.message || err);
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
    this.recordPublicView();
  }

  recordPublicView() {
    if (this.loadFailed || !this.inventoryLoaded || !this.publicKey) {
      return;
    }
    if (this.featured || !this.category) {
      this.mod.analytics?.recordPublicView?.({
        store_key: this.publicKey,
        kind: 'store',
        target_id: ''
      });
      return;
    }
    this.mod.analytics?.recordPublicView?.({
      store_key: this.publicKey,
      kind: 'category',
      target_id: this.category
    });
  }

  renderResults() {
    const status = document.querySelector(`${this.container} [data-storefront-status]`);
    if (status) {
      status.hidden = true;
      status.innerHTML = '';
    }

    const teasersEl = document.querySelector(`${this.container} .teasers`);
    if (!teasersEl) {
      return;
    }

    const visible = this.returnVisibleSummaries();
    if (!visible.length) {
      if (this.loadFailed) {
        teasersEl.innerHTML = '';
        const failed = document.querySelector(`${this.container} [data-storefront-status]`);
        if (failed) {
          failed.hidden = false;
          failed.innerHTML = '<p>Unable to load listings.</p>';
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
    host.innerHTML = this.visitorEmptyMarkup(false);
    teasersEl.appendChild(host);
    void this.refreshOwnerEmptyState(host);
  }

  visitorEmptyMarkup(isOwner = false) {
    const adminPath = this.mod.returnAdminPath?.(this.publicKey) || '#';
    const support = isOwner
      ? `<p>Care to <a class="storefront-empty-link" data-action="manage-store" href="${adminPath}">list something for sale</a> while you wait?</p>`
      : `<p>Please check back soon.</p>`;
    return `
      <div class="empty store-empty-state">
        <h2>This store is under construction…</h2>
        ${support}
      </div>
    `;
  }

  refreshEmptyOwnerState() {
    if (!this.publicKey || this.loading || !this.inventoryLoaded || this.loadFailed) {
      return;
    }
    if (this.returnVisibleSummaries().length) {
      return;
    }
    const teasersEl = document.querySelector(`${this.container} .teasers`);
    if (!teasersEl?.querySelector('.storefront-visitor-empty')) {
      return;
    }
    this.renderVisitorEmpty(teasersEl);
  }

  async refreshOwnerEmptyState(host) {
    const token = ++this.ownerCheckToken;
    const storeKey = String(this.publicKey || '').trim();
    const owner = await this.confirmStorefrontOwner();
    if (token !== this.ownerCheckToken || storeKey !== String(this.publicKey || '').trim()) {
      return;
    }
    if (!owner || !host?.isConnected) {
      return;
    }
    host.innerHTML = this.visitorEmptyMarkup(true);
    this.attachOwnerEmptyLink(host);
  }

  /**
   * Ownership is the connected wallet key plus a signed merchant dashboard
   * load. The server accepts that request only when the signer is the store key.
   */
  async confirmStorefrontOwner() {
    const storeKey = String(this.publicKey || '').trim();
    const walletKey = String(this.app.wallet?.publicKey || '').trim();
    const moduleKey = String(this.mod.publicKey || '').trim();
    if (!storeKey || !walletKey || walletKey !== moduleKey || walletKey !== storeKey) {
      return false;
    }
    try {
      const response = await this.mod.requestMerchant({
        public_key: storeKey,
        include: ['dashboard'],
        signed: true
      });
      if (!response || response.err) {
        return false;
      }
      const confirmedWallet = String(this.app.wallet?.publicKey || '').trim();
      const confirmedModule = String(this.mod.publicKey || '').trim();
      return confirmedWallet === storeKey && confirmedModule === storeKey;
    } catch (err) {
      console.warn('Store: storefront owner check failed', err?.message || err);
      return false;
    }
  }

  attachOwnerEmptyLink(host) {
    const link = host.querySelector('[data-action="manage-store"]');
    if (!link) {
      return;
    }
    link.addEventListener('click', (event) => {
      event.preventDefault();
      void this.openOwnerManageStore();
    });
  }

  async openOwnerManageStore() {
    if (this.openingManage) {
      return;
    }
    this.openingManage = true;
    try {
      const owner = await this.confirmStorefrontOwner();
      if (!owner) {
        this.refreshEmptyOwnerState();
        return;
      }
      await this.mod.main?.openOwnStoreFromEmptyState?.();
    } finally {
      this.openingManage = false;
    }
  }

  returnVisibleSummaries() {
    const lifecycle = this.mod.purchase_lifecycle;
    if (!lifecycle?.isListingHidden) {
      return this.activeSummaries;
    }
    return this.activeSummaries.filter((summary) => !lifecycle.isListingHidden(summary));
  }
}

module.exports = Storefront;
