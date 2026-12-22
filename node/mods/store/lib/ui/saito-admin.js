const SaitoAdminTemplate = require('./saito-admin.template');
const AdminSettings = require('./admin/settings');

class SaitoAdmin {
  constructor(app, mod, container = '.admin-store') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.loading = false;
    this.error = '';
    this.enabled = false;
    this.expanded = false;
    this.treasury_publickey = '';
    this.discovered_publickey = '';
    this.draft_publickey = '';
    this.draft_dirty = false;
    this.outstanding = [];
    this.history = [];
    this.review = null;
    this.payment_reference = '';
    this.resolving = false;
  }

  admin() {
    return this.app.modules.returnModule('Admin');
  }

  render() {
    this.ensureStyles();
    this.loading = true;
    this.error = '';
    this.expanded = false;
    this.draft_dirty = false;
    this.review = null;
    this.payment_reference = '';
    this.resolving = false;
    this.paint();
    void this.load();
  }

  paint() {
    this.app.browser.replaceElementContentBySelector(
      SaitoAdminTemplate({
        loading: this.loading,
        error: this.error,
        enabled: this.enabled,
        expanded: this.expanded,
        treasury_publickey: this.treasury_publickey,
        draft_publickey: this.draft_publickey,
        outstanding: this.outstanding,
        history: this.history,
        review: this.review,
        payment_reference: this.payment_reference,
        resolving: this.resolving
      }),
      this.container
    );
    this.attachEvents();
    this.mountSettings();
  }

  ensureStyles() {
    if (typeof document === 'undefined') {
      return;
    }
    if (!document.querySelector('link[data-store-admin-settings]')) {
      const settings = document.createElement('link');
      settings.rel = 'stylesheet';
      settings.href = '/store/css/store-settings.css';
      settings.setAttribute('data-store-admin-settings', '');
      document.head.appendChild(settings);
    }
    if (!document.querySelector('link[data-store-admin-withdrawals]')) {
      const withdrawals = document.createElement('link');
      withdrawals.rel = 'stylesheet';
      withdrawals.href = '/admin/css/admin-store.css';
      withdrawals.setAttribute('data-store-admin-withdrawals', '');
      document.head.appendChild(withdrawals);
    }
  }

  mountSettings() {
    const container = `${this.container} [data-store-settings]`;
    if (!this.settings) {
      this.settings = new AdminSettings(this.app, this.mod, {
        scope: 'main',
        context: 'admin',
        container
      });
    } else {
      this.settings.container = container;
    }
    if (this.settings.loaded) {
      this.settings.render();
      return;
    }
    this.settings.render();
    void this.settings.load().catch((err) => {
      console.warn('Store: main store settings failed', err?.message || err);
    });
  }

  statusText() {
    const draft = String(this.draft_publickey || '').trim();
    const authorized = String(this.treasury_publickey || '').trim();
    if (this.enabled && draft === authorized) {
      return '';
    }
    if (this.enabled) {
      return 'The replacement key is not authorized until you update it.';
    }
    return 'Web3 payments will not be enabled until you confirm the server authorized to make purchases.';
  }

  attachEvents() {
    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }
    root.querySelector('[data-action="toggle-web3"]')?.addEventListener('change', (event) => {
      if (event.target.checked !== true) {
        this.expanded = false;
        if (this.enabled) {
          void this.disable();
          return;
        }
        this.paint();
        return;
      }
      this.expanded = true;
      this.error = '';
      if (!this.draft_dirty && !this.draft_publickey) {
        this.draft_publickey = this.treasury_publickey || this.discovered_publickey;
      }
      this.paint();
    });
    root.querySelector('[data-action="web3-key"]')?.addEventListener('input', (event) => {
      this.draft_publickey = event.target.value;
      this.draft_dirty = true;
      const status = root.querySelector('[data-web3-status]');
      if (status) {
        status.textContent = this.statusText();
      }
    });
    root.querySelector('[data-action="confirm-web3"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      void this.confirm();
    });
    root.querySelector('[data-action="refresh-withdrawals"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      void this.load();
    });
    root.querySelectorAll('[data-action="review-withdrawal"]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        void this.openReview(button.getAttribute('data-id'));
      });
    });
    root.querySelector('[data-action="close-review"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      this.review = null;
      this.payment_reference = '';
      this.error = '';
      this.paint();
    });
    root.querySelector('[data-action="payment-reference"]')?.addEventListener('input', (event) => {
      this.payment_reference = event.target.value;
    });
    root.querySelector('[data-action="complete-withdrawal"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      void this.completeWithdrawal();
    });
    root.querySelector('[data-action="reject-withdrawal"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      void this.rejectWithdrawal();
    });
  }

  apply(result = {}) {
    this.enabled = result.enabled === true;
    this.treasury_publickey = String(result.treasury_publickey || '');
    this.discovered_publickey = String(result.discovered_publickey || '');
    if (this.enabled) {
      this.expanded = true;
    }
    if (!this.draft_dirty) {
      this.draft_publickey = this.treasury_publickey || this.discovered_publickey;
    }
    if (Array.isArray(result.outstanding)) {
      this.outstanding = result.outstanding;
    }
    if (Array.isArray(result.history)) {
      this.history = result.history;
    }
  }

  async sendAdminRequest(request, data) {
    const admin = this.admin();
    if (!admin?.server_publickey) {
      return { err: 'The admin server is not connected.' };
    }
    const tx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(admin.server_publickey);
    tx.msg = {
      module: 'Admin',
      request,
      ...data
    };
    await tx.sign();
    return new Promise((resolve) => {
      this.app.network.sendTransactionWithCallback(
        tx,
        (res) => resolve(res?.returnMessage?.() || {}),
        admin.server_publickey
      );
    });
  }

  async load() {
    this.loading = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('get-admin-config', { module_id: 'store' });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
    } else {
      this.apply(res.result);
      this.error = '';
    }
    this.paint();
  }

  async openReview(id) {
    this.loading = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('get-admin-config', {
      module_id: 'store',
      action: 'review-withdrawal',
      id
    });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
      this.review = null;
    } else {
      this.apply(res.result);
      this.review = res.result?.review || null;
      this.payment_reference = this.review?.withdrawal?.payment_reference || '';
      this.error = '';
    }
    this.paint();
  }

  async completeWithdrawal() {
    const id = this.review?.withdrawal?.id;
    if (!id || this.resolving) {
      return;
    }
    this.resolving = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('update-admin-config', {
      module_id: 'store',
      data: {
        action: 'complete-withdrawal',
        id,
        payment_reference: this.payment_reference
      }
    });
    this.resolving = false;
    if (res?.err) {
      this.error = res.err;
      this.paint();
      return;
    }
    this.apply(res.result);
    this.review = null;
    this.payment_reference = '';
    this.error = '';
    this.paint();
  }

  async rejectWithdrawal() {
    const id = this.review?.withdrawal?.id;
    if (!id || this.resolving) {
      return;
    }
    const confirmed = confirm(
      'Reject this withdrawal request? The reserved sales will remain unavailable, and the merchant must contact support to resolve the request.'
    );
    if (!confirmed) {
      return;
    }
    this.resolving = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('update-admin-config', {
      module_id: 'store',
      data: {
        action: 'reject-withdrawal',
        id
      }
    });
    this.resolving = false;
    if (res?.err) {
      this.error = res.err;
      this.paint();
      return;
    }
    this.apply(res.result);
    this.review = null;
    this.payment_reference = '';
    this.error = '';
    this.paint();
  }

  async confirm() {
    const input = document.querySelector(`${this.container} [data-action="web3-key"]`);
    const submitted = String(input?.value ?? this.draft_publickey).trim();
    this.draft_publickey = submitted;
    this.draft_dirty = true;
    this.loading = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('update-admin-config', {
      module_id: 'store',
      data: {
        action: 'authorize',
        treasury_publickey: submitted
      }
    });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
      this.expanded = true;
    } else {
      this.draft_dirty = false;
      this.apply(res.result);
      this.error = '';
      if (!this.enabled) {
        this.expanded = false;
      }
    }
    this.paint();
  }

  async disable() {
    this.loading = true;
    this.expanded = false;
    this.paint();
    const res = await this.sendAdminRequest('update-admin-config', {
      module_id: 'store',
      data: { action: 'disable' }
    });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
      this.expanded = true;
    } else {
      this.draft_dirty = false;
      this.apply(res.result);
      this.error = '';
      this.expanded = false;
    }
    this.paint();
  }
}

module.exports = SaitoAdmin;
