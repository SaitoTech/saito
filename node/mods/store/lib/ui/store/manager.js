const ManagerTemplate = require('./manager.template');
const Browse = require('./browse');
const Storefront = require('./storefront');
const AdminHome = require('../admin/home');
const AdminListings = require('../admin/listings');
const AdminSales = require('../admin/sales');
const AdminAnalytics = require('../admin/analytics');
const AdminWithdrawals = require('../admin/withdrawals');
const AdminShipping = require('../admin/shipping');
const AdminModerate = require('../admin/moderate');

class Manager {
  constructor(app, mod, container = '', callbacks = {}) {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.activePanel = 'browse';

    this.browse = new Browse(app, mod, '');
    this.storefront = new Storefront(app, mod, '');
    this.adminHome = new AdminHome(app, mod, '', {
      onSell: callbacks.onSell
    });
    this.adminListings = new AdminListings(app, mod, '', {
      onSell: callbacks.onSell
    });
    this.sales = new AdminSales(app, mod, '');
    this.analytics = new AdminAnalytics(app, mod, '');
    this.withdrawals = new AdminWithdrawals(app, mod, '');
    this.shipping = new AdminShipping(app, mod, '');
    this.moderate = new AdminModerate(app, mod, '');

    this.app.connection.on('store-listing-lifecycle', (entry) => {
      if (entry?.phase !== 'complete') {
        return;
      }
      if (this.activePanel === 'sales') {
        void this.sales.show();
      }
    });
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }

    if (!this.container) {
      return;
    }

    this.app.browser.replaceElementContentBySelector(ManagerTemplate(), this.container);

    this.browse.render(`${this.container} [data-panel="browse"]`);
    this.storefront.render(`${this.container} [data-panel="storefront"]`);
    this.adminHome.render(`${this.container} [data-panel="admin-home"]`);
    this.adminListings.render(`${this.container} [data-panel="admin-listings"]`);
    this.sales.render(`${this.container} [data-panel="sales"]`);
    this.analytics.render(`${this.container} [data-panel="analytics"]`);
    this.withdrawals.render(`${this.container} [data-panel="withdrawals"]`);
    this.shipping.render(`${this.container} [data-panel="shipping"]`);
    this.moderate.render(`${this.container} [data-panel="moderate"]`);

    this.show(this.activePanel);
  }

  show(panel = 'browse') {
    this.activePanel = panel || 'browse';

    if (!this.container) {
      return;
    }

    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }

    root.querySelectorAll('[data-panel]').forEach((el) => {
      const match = el.getAttribute('data-panel') === this.activePanel;
      el.classList.toggle('is-active', match);
    });
  }

  showStorefront(publicKey = '', { category = '', featured = false } = {}) {
    this.show('storefront');
    return this.storefront.show(publicKey, { category, featured });
  }

  showAdminHome(publicKey = '', { denied = false } = {}) {
    this.show('admin-home');
    return this.adminHome.show(publicKey, { denied });
  }

  showAdminListings(publicKey = '') {
    this.show('admin-listings');
    return this.adminListings.show(publicKey);
  }

  showSales() {
    this.show('sales');
    return this.sales.show();
  }

  showAnalytics() {
    this.show('analytics');
    return this.analytics.show();
  }

  showWithdrawals() {
    this.show('withdrawals');
    return this.withdrawals.show();
  }

  showShipping() {
    this.show('shipping');
    return this.shipping.show();
  }

  showModerate() {
    this.show('moderate');
    return this.moderate.show();
  }

  loadBrowsePage({ category = '', page = 1, scroll = false, featured = false } = {}) {
    this.show('browse');
    return this.browse.loadPage({ category, page, scroll, featured });
  }

  reloadBrowsePage() {
    if (this.activePanel !== 'browse') {
      return;
    }
    return this.browse.loadPage({
      category: this.browse.category,
      page: this.browse.page,
      featured: !!this.browse.featured,
      scroll: false
    });
  }

  reloadActivePanel() {
    if (this.activePanel === 'storefront') {
      return this.storefront.reloadInventory();
    }
    if (this.activePanel === 'admin-home') {
      return this.adminHome.load({ force: true });
    }
    if (this.activePanel === 'admin-listings') {
      return this.adminListings.loadPage({ page: this.adminListings.page || 1, force: true });
    }
    if (this.activePanel === 'sales') {
      return this.sales.show();
    }
    if (this.activePanel === 'analytics') {
      return this.analytics.load({ force: true });
    }
    if (this.activePanel === 'shipping') {
      return this.shipping.show();
    }
    if (this.activePanel === 'moderate') {
      return this.moderate.reload();
    }
    if (this.activePanel === 'browse') {
      return this.reloadBrowsePage();
    }
  }
}

module.exports = Manager;
