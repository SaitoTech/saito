const { Listing } = require('../../listings');
const Teasers = require('./teasers');

class SearchView {
  constructor(app, mod, container = '', { onPage = null } = {}) {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.onPage = onPage;
    this.teasers = new Teasers(app, mod, '');
    this.listings = [];
    this.total = 0;
    this.offset = 0;
    this.error = '';
    this.token = 0;
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }
    const host = this.host();
    if (!host) {
      return;
    }
    host.innerHTML = `
      <section class="store-search-results catalog">
        <p class="store-search-count" data-search-count></p>
        <p class="store-search-error" data-search-error hidden></p>
        <div class="teasers" aria-label="Search results"></div>
        <div class="store-search-pages">
          <button type="button" data-search-prev>Previous</button>
          <button type="button" data-search-next>Next</button>
        </div>
      </section>
    `;
    this.teasers.container = `${this.container} .teasers`;
    host.querySelector('[data-search-prev]')?.addEventListener('click', () => {
      if (this.offset <= 0 || typeof this.onPage !== 'function') {
        return;
      }
      this.onPage(Math.max(0, this.offset - 24));
    });
    host.querySelector('[data-search-next]')?.addEventListener('click', () => {
      if (typeof this.onPage !== 'function') {
        return;
      }
      if (this.offset + this.listings.length >= this.total) {
        return;
      }
      this.onPage(this.offset + this.listings.length);
    });
    this.paintStatus();
  }

  host() {
    return this.container ? document.querySelector(this.container) : null;
  }

  show(result = {}) {
    if (!this.host()?.querySelector('[data-search-count]')) {
      this.render();
    }
    if (result.err) {
      this.error = String(result.err);
      this.paintStatus();
      return;
    }
    this.error = '';
    this.listings = (Array.isArray(result.listings) ? result.listings : [])
      .map((data) => (data instanceof Listing ? data : new Listing(this.app, this.mod, data)))
      .filter((summary) => summary.nft_id);
    this.total = Number(result.total) || 0;
    this.offset = Number(result.offset) || 0;
    this.paintStatus();
    this.renderListings();
  }

  paintStatus() {
    const host = this.host();
    if (!host) {
      return;
    }
    const count = host.querySelector('[data-search-count]');
    const error = host.querySelector('[data-search-error]');
    const previous = host.querySelector('[data-search-prev]');
    const next = host.querySelector('[data-search-next]');
    if (count) {
      const noun = this.total === 1 ? 'result' : 'results';
      count.textContent = `${this.total} ${noun}`;
    }
    if (error) {
      error.hidden = !this.error;
      error.textContent = this.error;
    }
    if (previous) {
      previous.disabled = this.offset <= 0;
    }
    if (next) {
      next.disabled = this.offset + this.listings.length >= this.total;
    }
  }

  renderListings() {
    const teasers = this.host()?.querySelector('.teasers');
    if (teasers) {
      this.teasers.render(`${this.container} .teasers`, this.listings);
    }
  }
}

module.exports = SearchView;
