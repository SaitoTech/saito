const AdminHomeTemplate = require('./home.template');

async function loadAdminHome(app, mod) {
  const response = await mod.requestMerchant({
    public_key: mod.publicKey || '',
    include: ['dashboard'],
    signed: true
  });
  if (!response || response.err) {
    throw new Error(response?.err || 'Unable to load store home');
  }
  return {
    active_listings: Number(response.active_listings) || 0,
    published_listings: Number(response.published_listings) || 0,
    sales_count: Number(response.sales_count) || 0,
    pending_purchases: Number(response.pending_purchases) || 0,
    saito_nolan: String(response.saito_nolan || '0'),
    web3_revenue: Array.isArray(response.web3_revenue) ? response.web3_revenue : [],
    customized: response.customized === true,
    activity: Array.isArray(response.activity) ? response.activity : []
  };
}

function readProgress(app, publicKey = '') {
  const key = String(publicKey || '').trim();
  const row = app?.options?.store?.onboarding?.[key];
  return {
    previewed: row?.previewed === 1,
    shared: row?.shared === 1
  };
}

function markProgress(app, publicKey = '', field = '') {
  const key = String(publicKey || '').trim();
  if (!key || (field !== 'previewed' && field !== 'shared')) {
    return readProgress(app, key);
  }
  if (!app.options || typeof app.options !== 'object') {
    app.options = {};
  }
  if (!app.options.store || typeof app.options.store !== 'object') {
    app.options.store = {};
  }
  if (!app.options.store.onboarding || typeof app.options.store.onboarding !== 'object') {
    app.options.store.onboarding = {};
  }
  const current = app.options.store.onboarding[key];
  const row = current && typeof current === 'object' ? { ...current } : {};
  row[field] = 1;
  app.options.store.onboarding[key] = row;
  app.storage?.saveOptions?.();
  return readProgress(app, key);
}

class AdminHome {
  constructor(app, mod, container = '', callbacks = {}) {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.onSell = callbacks.onSell;
    this.publicKey = '';
    this.denied = false;
    this.home = null;
    this.homeFor = '';
    this.loading = false;
    this.failed = false;
    this.token = 0;
    this.successArmed = false;
    this.successVisible = false;
    this.successDismissed = false;

    this.app.connection.on('store-listing-lifecycle', (entry) => {
      if (!this.publicKey || entry?.phase !== 'complete') {
        return;
      }
      if (this.successArmed && !this.successDismissed) {
        this.successVisible = true;
      }
      void this.load({ force: true });
    });
  }

  armSuccessBanner() {
    this.successArmed = true;
    this.successDismissed = false;
    this.successVisible = false;
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }
    if (!this.container) {
      return;
    }

    const shareUrl = this.mod.returnStorefrontUrl?.(this.publicKey) || '';
    this.app.browser.replaceElementContentBySelector(
      AdminHomeTemplate({
        denied: this.denied,
        showSuccess: this.successVisible,
        app: this.app,
        shareUrl,
        home: this.home,
        loading: this.loading || (!this.home && !this.failed),
        failed: this.failed && !this.home,
        progress: readProgress(this.app, this.publicKey)
      }),
      this.container
    );
    this.attachEvents(shareUrl);
  }

  async show(publicKey = '', { denied = false } = {}) {
    const nextKey = String(publicKey || '').trim();
    this.denied = !!denied;
    this.publicKey = nextKey;
    if (this.denied) {
      this.render();
      return;
    }
    if (!nextKey) {
      return;
    }
    if (this.homeFor && this.homeFor !== nextKey) {
      this.home = null;
      this.homeFor = '';
      this.failed = false;
    }
    await this.load();
  }

  async load({ force = false } = {}) {
    if (!this.publicKey || this.denied) {
      return;
    }
    if (this.loading && !force) {
      this.render();
      return;
    }
    const key = this.publicKey;
    const token = ++this.token;
    this.loading = true;
    this.failed = false;
    if (this.homeFor !== key) {
      this.home = null;
    }
    this.render();
    try {
      const home = await loadAdminHome(this.app, this.mod);
      if (token !== this.token || this.publicKey !== key) {
        return;
      }
      this.home = home;
      this.homeFor = key;
      this.failed = false;
    } catch (err) {
      console.warn('Store: admin home failed', err?.message || err);
      if (token !== this.token || this.publicKey !== key) {
        return;
      }
      this.home = null;
      this.homeFor = '';
      this.failed = true;
    }
    this.loading = false;
    this.render();
  }

  attachEvents(shareUrl = '') {
    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }

    root.querySelector('[data-action="dismiss-success"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      this.successVisible = false;
      this.successDismissed = true;
      this.successArmed = false;
      root.querySelector('[data-listing-success]')?.remove();
    });

    root.querySelectorAll('[data-action]').forEach((button) => {
      if (button.getAttribute('data-action') === 'dismiss-success') {
        return;
      }
      button.addEventListener('click', (event) => {
        const action = button.getAttribute('data-action') || '';
        if (action === 'preview-store') {
          event.preventDefault();
          markProgress(this.app, this.publicKey, 'previewed');
          this.mod.main?.onNavigate?.('view-store');
          return;
        }
        if (action === 'share-store') {
          event.preventDefault();
          markProgress(this.app, this.publicKey, 'shared');
          this.mod.main?.onNavigate?.('view-store');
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
        if (action === 'copy-store-link') {
          event.preventDefault();
          void this.copyStoreLink(shareUrl, button);
        }
      });
    });
  }

  async copyStoreLink(shareUrl = '', button = null) {
    const url = String(shareUrl || '').trim();
    if (!url) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        const input = document.createElement('textarea');
        const focused = document.activeElement;
        input.value = url;
        input.style.position = 'fixed';
        input.style.opacity = '0';
        document.body.appendChild(input);
        try {
          input.select();
          if (!document.execCommand('copy')) {
            throw new Error('Copy failed');
          }
        } finally {
          input.remove();
          focused?.focus();
        }
      }
      const icon = button?.querySelector('i');
      if (icon) {
        icon.classList.remove('fa-copy');
        icon.classList.add('fa-check');
        setTimeout(() => {
          icon.classList.remove('fa-check');
          icon.classList.add('fa-copy');
        }, 800);
      }
      if (typeof siteMessage === 'function') {
        siteMessage('Store link copied', 2000);
      }
    } catch (err) {
      console.warn('Store: copy store link failed', err?.message || err);
      if (typeof siteMessage === 'function') {
        siteMessage('Unable to copy the store link. Select the text and copy it manually.', 4000);
      }
    }
  }
}

module.exports = AdminHome;
