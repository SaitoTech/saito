const AdminListingsTemplate = require('./listings.template');
const AdminListingsTableTemplate = require('./listings-table.template');
const CatalogFooterTemplate = require('../shared/catalog-footer.template');
const { loadListingsPage } = require('../shared/listing-pages');
const { DEFAULT_PAGE_SIZE } = require('../../categories');
const { markStoreWeb3Active } = require('../shared/listing-approval');

class AdminListings {
  constructor(app, mod, container = '', callbacks = {}) {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.onSell = callbacks.onSell;
    this.publicKey = '';
    this.activeSummaries = [];
    this.inventoryLoaded = false;
    this.loading = false;
    this.loadFailed = false;
    this.loadToken = 0;
    this.page = 1;
    this.page_size = DEFAULT_PAGE_SIZE;
    this.pagination = null;
    this.loadPromise = null;
    this.categories = [];
    this.featuredIds = [];

    this.app.connection.on('store-listing-lifecycle', (entry) => {
      if (!this.publicKey || entry?.phase !== 'complete') {
        return;
      }
      void this.loadPage({ page: this.page || 1, force: true });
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
      AdminListingsTemplate({
        loading: this.loading || (!this.inventoryLoaded && !this.loadFailed)
      }),
      this.container
    );

    document
      .querySelector(`${this.container} .store-admin-page-header [data-action="add-listing"]`)
      ?.addEventListener('click', (event) => {
        event.preventDefault();
        this.onSell?.();
      });

    if (this.loading || (!this.inventoryLoaded && !this.loadFailed)) {
      return;
    }
    this.renderTable();
  }

  async show(publicKey = '') {
    const nextKey = String(publicKey || '').trim();
    if (!nextKey) {
      return;
    }
    this.publicKey = nextKey;
    this.page = 1;
    this.pagination = null;
    this.inventoryLoaded = false;
    this.loadFailed = false;
    await this.loadPage({ page: 1 });
  }

  async loadPage({ page = this.page, force = false } = {}) {
    if (!this.publicKey) {
      return;
    }

    const next_page = Math.max(1, Number(page) || 1);
    if (!force && this.loading && this.loadPromise && this.page === next_page) {
      return this.loadPromise;
    }

    const run = this.fetchPage(next_page);
    this.loadPromise = run;
    try {
      await run;
    } finally {
      if (this.loadPromise === run) {
        this.loadPromise = null;
      }
    }
  }

  async fetchPage(next_page = 1) {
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
      this.loadFailed = false;
    } catch (err) {
      console.warn('Store: store-load-listings (admin listings) failed', err?.message || err);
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

  noteWeb3Listings(listings = []) {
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

  renderTable() {
    const host = document.querySelector(`${this.container} [data-listings-table]`);
    const footer = document.querySelector(`${this.container} [data-catalog-footer]`);
    if (!host) {
      return;
    }

    const listings = this.activeSummaries || [];
    const total = Number(this.pagination?.total ?? listings.length);

    if (this.loadFailed) {
      host.innerHTML = '';
      const failed = document.querySelector(`${this.container} [data-storefront-status]`);
      if (failed) {
        failed.hidden = false;
        failed.innerHTML = `
          <p>We couldn't load your listings.</p>
          <button type="button" class="saito-button-primary" data-action="retry-listings">Retry</button>
        `;
        failed.querySelector('[data-action="retry-listings"]')?.addEventListener('click', (event) => {
          event.preventDefault();
          void this.loadPage({ page: this.page || 1, force: true });
        });
      }
      if (footer) {
        footer.hidden = true;
        footer.innerHTML = '';
      }
      return;
    }

    if (!total) {
      host.innerHTML = `
        <div class="storefront-empty storefront-listings-empty">
          <div class="empty store-empty-state">
            <p>You haven't created any listings yet.</p>
            <p>Create your first listing to start selling on the Saito Store.</p>
            <button type="button" class="saito-button-primary" data-action="add-listing">Add Listing</button>
          </div>
        </div>
      `;
      if (footer) {
        footer.hidden = true;
        footer.innerHTML = '';
      }
      host.querySelector('[data-action="add-listing"]')?.addEventListener('click', (event) => {
        event.preventDefault();
        this.onSell?.();
      });
      return;
    }

    const names = {};
    (this.categories || []).forEach((category) => {
      names[category.category_id] = category.name;
    });
    host.innerHTML = AdminListingsTableTemplate({
      listings,
      categoryNames: names,
      featuredIds: this.featuredIds || [],
      showFeatured: true
    });

    host.querySelectorAll('.listings-table tbody tr[data-signature]').forEach((row) => {
      row.classList.add('is-clickable');
      row.addEventListener('click', (e) => {
        if (e.target.closest('[data-feature-nft]')) {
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
          const DelistOverlay = require('./overlays/delist');
          this.mod.delist_overlay = new DelistOverlay(this.app, this.mod);
        }
        this.mod.delist_overlay.open(summary);
      });
    });

    host.querySelectorAll('[data-feature-nft]').forEach((input) => {
      input.addEventListener('change', (e) => {
        e.stopPropagation();
        const nft_id = String(e.target.getAttribute('data-feature-nft') || '').toLowerCase();
        if (!nft_id) {
          return;
        }
        const summary = (this.activeSummaries || []).find(
          (item) => String(item.nft_id || '').toLowerCase() === nft_id
        );
        const categoryId = String(summary?.category || '').trim();
        const featuredCategory =
          !categoryId || categoryId === 'featured' || !names[categoryId];
        if (featuredCategory || e.target.disabled) {
          e.target.checked = true;
          e.target.disabled = true;
          return;
        }
        const previous = [...(this.featuredIds || [])];
        const next = previous.filter((id) => id !== nft_id);
        if (e.target.checked) {
          next.push(nft_id);
        }
        this.featuredIds = next;
        void this.saveFeatured().then((response) => {
          if (response?.err) {
            this.featuredIds = previous;
          } else if (Array.isArray(response?.featured)) {
            this.featuredIds = response.featured;
          }
          this.renderTable();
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
        onPage: (page) => this.loadPage({ page })
      });
    }
  }

  saveFeatured() {
    return new Promise((resolve) => {
      this.mod.createUpdateStoreMerchantTransaction({ featured: this.featuredIds || [] }, '', (response) => {
        resolve(response);
      });
    });
  }
}

module.exports = AdminListings;
