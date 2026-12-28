const AdminAnalyticsTemplate = require('./analytics.template');

class AdminAnalytics {
  constructor(app, mod, container = '') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.publicKey = '';
    this.loading = false;
    this.failed = false;
    this.token = 0;
    this.data = null;
    this.view = 'overview';
    this.category_id = '';
    this.product_id = '';
    const range = this.mod.analytics?.defaultRange?.() || { start_day: '', end_day: '' };
    this.start_day = range.start_day;
    this.end_day = range.end_day;
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }
    if (!this.container) {
      return;
    }

    this.app.browser.replaceElementContentBySelector(
      AdminAnalyticsTemplate({
        loading: this.loading,
        failed: this.failed,
        data: this.data,
        view: this.view
      }),
      this.container
    );
    this.attachEvents();
  }

  async show() {
    this.publicKey = String(this.mod.publicKey || '').trim();
    this.view = 'overview';
    this.category_id = '';
    this.product_id = '';
    await this.load();
  }

  async load({ force = false } = {}) {
    if (!this.publicKey) {
      this.failed = true;
      this.data = null;
      this.render();
      return;
    }
    if (this.loading && !force) {
      this.render();
      return;
    }

    const token = ++this.token;
    this.loading = true;
    this.failed = false;
    this.render();

    try {
      const response = await this.mod.requestAnalytics({
        public_key: this.publicKey,
        start_day: this.start_day,
        end_day: this.end_day,
        category_id: this.category_id,
        product_id: this.product_id
      });
      if (token !== this.token) {
        return;
      }
      if (!response || response.err) {
        throw new Error(response?.err || 'Unable to load analytics');
      }
      this.data = response;
      this.start_day = response.start_day || this.start_day;
      this.end_day = response.end_day || this.end_day;
      this.failed = false;
    } catch (err) {
      console.warn('Store: admin analytics failed', err?.message || err);
      if (token !== this.token) {
        return;
      }
      this.data = null;
      this.failed = true;
    }

    this.loading = false;
    this.render();
  }

  attachEvents() {
    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }

    root.querySelector('[data-analytics-range]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const form = event.currentTarget;
      this.start_day = String(form.start_day?.value || this.start_day);
      this.end_day = String(form.end_day?.value || this.end_day);
      void this.load({ force: true });
    });

    root.querySelectorAll('[data-action]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        const action = button.getAttribute('data-action') || '';
        if (action === 'open-overview') {
          this.view = 'overview';
          this.category_id = '';
          this.product_id = '';
          void this.load({ force: true });
          return;
        }
        if (action === 'open-category') {
          this.view = 'category';
          this.category_id = button.getAttribute('data-category-id') || '';
          this.product_id = '';
          void this.load({ force: true });
          return;
        }
        if (action === 'open-product') {
          this.view = 'product';
          this.product_id = button.getAttribute('data-product-id') || '';
          void this.load({ force: true });
        }
      });
    });
  }
}

module.exports = AdminAnalytics;
