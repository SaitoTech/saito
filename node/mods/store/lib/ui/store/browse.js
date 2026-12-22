const BrowseTemplate = require('./browse.template');
const CatalogFooterTemplate = require('../shared/catalog-footer.template');
const Teasers = require('./teasers');
const { loadListingsPage } = require('../shared/listing-pages');
const { DEFAULT_PAGE_SIZE } = require('../../categories');

class Browse {
  constructor(app, mod, container = '') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.teasers = new Teasers(app, mod, '.teasers');

    this.category = '';
    this.featured = true;
    this.page = 1;
    this.page_size = DEFAULT_PAGE_SIZE;
    this.listings = [];
    this.pagination = null;
    this.loading = false;
    this.request_token = 0;
    this.has_loaded = false;
    this.loadFailed = false;
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }

    if (!this.container) {
      return;
    }

    this.app.browser.replaceElementContentBySelector(BrowseTemplate(), this.container);
    this.teasers.container = `${this.container} .teasers`;
    this.renderCatalog();
  }

  scrollToListings() {
    const listings =
      document.querySelector(`${this.container} .catalog`) ||
      document.querySelector(`${this.container} .teasers`) ||
      document.querySelector('.store .catalog');
    if (listings) {
      listings.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  /**
   * Fetch a category page from the Store peer and replace the catalog.
   */
  async loadPage({
    category = this.category,
    page = this.page,
    scroll = false,
    featured = this.featured
  } = {}) {
    const next_category = String(category || '');
    const next_featured = !!featured && !next_category;
    const next_page = Math.max(1, Number(page) || 1);
    const offset = (next_page - 1) * this.page_size;

    if (
      this.loading &&
      this.category === next_category &&
      this.page === next_page &&
      this.featured === next_featured
    ) {
      return;
    }

    this.category = next_category;
    this.featured = next_featured;
    this.page = next_page;
    const token = ++this.request_token;
    this.loading = true;
    this.loadFailed = false;
    this.showLoading();

    try {
      const result = await loadListingsPage(this.app, this.mod, {
        public_key: '',
        category: this.featured ? '' : this.category,
        featured: this.featured,
        offset,
        page_size: this.page_size
      });

      if (token !== this.request_token) {
        return;
      }

      const featuredVisible =
        result.featured_visible !== 0 && result.featured_visible !== false;
      const visibleCategories = (result.categories || []).filter(
        (category) => category?.category_id && category.visible !== 0 && category.visible !== false
      );
      if (this.featured && !featuredVisible) {
        const next = visibleCategories[0];
        if (next?.category_id) {
          this.loading = false;
          this.mod.main?.setBrowseUrl?.({ category: next.category_id, featured: false });
          return this.loadPage({
            category: next.category_id,
            featured: false,
            page: 1,
            scroll
          });
        }
      }
      if (
        !this.featured &&
        this.category &&
        !visibleCategories.some((category) => category.category_id === this.category)
      ) {
        this.loading = false;
        this.mod.main?.setBrowseUrl?.({
          category: featuredVisible ? '' : visibleCategories[0]?.category_id || '',
          featured: featuredVisible
        });
        return this.loadPage({
          category: featuredVisible ? '' : visibleCategories[0]?.category_id || '',
          featured: featuredVisible,
          page: 1,
          scroll
        });
      }

      this.listings = result.listings || [];
      this.pagination = result.pagination || null;
      this.mod.header?.setIdentity?.(result.identity || {});
      this.mod.main?.menu?.setCategories?.(
        result.categories || [],
        this.featured && featuredVisible ? 'featured' : this.category || '',
        {
          featuredVisible
        }
      );
      this.page = this.pagination?.page || this.page;
      this.has_loaded = true;
      this.loading = false;
      this.renderCatalog();
      this.recordPublicView();

      if (scroll) {
        this.scrollToListings();
      }
    } catch (err) {
      if (token !== this.request_token) {
        return;
      }
      console.warn('Store: browse load failed', err?.message || err);
      this.loading = false;
      this.has_loaded = true;
      this.loadFailed = true;
      this.listings = [];
      this.pagination = {
        offset: 0,
        page: 1,
        page_size: this.page_size,
        total: 0,
        total_pages: 0,
        has_next: false,
        has_previous: false
      };
      this.renderCatalog();
    }
  }

  showLoading() {
    const status = document.querySelector(`${this.container} [data-catalog-status]`);
    const teasers = document.querySelector(`${this.container} .teasers`);
    const footer = document.querySelector(`${this.container} [data-catalog-footer]`);

    if (status) {
      status.hidden = false;
      status.innerHTML = `
        <div class="saito-spinner" aria-hidden="true"></div>
        <p>Loading listings…</p>
      `;
    }
    if (teasers) {
      teasers.innerHTML = '';
      teasers.hidden = true;
    }
    if (footer) {
      footer.hidden = true;
      footer.innerHTML = '';
    }
  }

  recordPublicView() {
    if (this.loadFailed) {
      return;
    }
    if (this.featured && !this.category) {
      this.mod.analytics?.recordPublicView?.({
        store_key: '',
        kind: 'store',
        target_id: ''
      });
      return;
    }
    if (this.category) {
      this.mod.analytics?.recordPublicView?.({
        store_key: '',
        kind: 'category',
        target_id: this.category
      });
    }
  }

  renderCatalog() {
    const status = document.querySelector(`${this.container} [data-catalog-status]`);
    const teasers = document.querySelector(`${this.container} .teasers`);
    const footer = document.querySelector(`${this.container} [data-catalog-footer]`);

    if (!teasers) {
      return;
    }

    if (this.loading) {
      this.showLoading();
      return;
    }

    if (!this.has_loaded) {
      if (status) {
        status.hidden = false;
        status.innerHTML = `
          <div class="saito-spinner" aria-hidden="true"></div>
          <p>Connecting to Store…</p>
        `;
      }
      if (teasers) {
        teasers.innerHTML = '';
        teasers.hidden = true;
      }
      if (footer) {
        footer.hidden = true;
        footer.innerHTML = '';
      }
      return;
    }

    if (status) {
      status.hidden = true;
      status.innerHTML = '';
    }

    if (this.loadFailed) {
      teasers.hidden = true;
      teasers.innerHTML = '';
      if (status) {
        status.hidden = false;
        status.innerHTML = '<p>Unable to load listings.</p>';
      }
      if (footer) {
        footer.hidden = true;
        footer.innerHTML = '';
      }
      return;
    }

    const total = Number(this.pagination?.total ?? this.listings.length);
    const empty = total === 0;

    if (empty) {
      teasers.hidden = true;
      teasers.innerHTML = '';
      if (footer) {
        footer.hidden = false;
        footer.innerHTML = CatalogFooterTemplate({
          empty: true,
          categoryLabel: this.category
        });
      }
      return;
    }

    teasers.hidden = false;
    this.teasers.render(`${this.container} .teasers`, this.returnVisibleListings());

    if (footer) {
      footer.hidden = false;
      footer.innerHTML = CatalogFooterTemplate({
        pagination: this.pagination,
        empty: false,
        categoryLabel: this.category
      });
      CatalogFooterTemplate.attachCatalogFooterEvents(footer, {
        page: this.page,
        pagination: this.pagination,
        onPage: (page) => this.loadPage({ page, scroll: true })
      });
    }
  }

  returnVisibleListings() {
    const lifecycle = this.mod.purchase_lifecycle;
    if (!lifecycle?.isListingHidden) {
      return this.listings;
    }
    return this.listings.filter((summary) => !lifecycle.isListingHidden(summary));
  }
}

module.exports = Browse;
