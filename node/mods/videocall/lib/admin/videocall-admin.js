const VideocallAdminTemplate = require('./videocall-admin.template');

class VideocallAdmin {
  constructor(app, mod, container = '.admin-videocall') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.loading = false;
    this.error = '';
    this.enabled = true;
    this.twitter_enabled = true;
  }

  admin() {
    return this.app.modules.returnModule('Admin');
  }

  render() {
    this.loading = true;
    this.error = '';
    this.paint();
    void this.load();
  }

  paint() {
    this.app.browser.replaceElementContentBySelector(
      VideocallAdminTemplate({
      loading: this.loading,
      error: this.error,
      enabled: this.enabled,
      twitter_enabled: this.twitter_enabled
    }),
      this.container
    );
    this.attachEvents();
  }

  attachEvents() {
    const root = document.querySelector(this.container);
    root?.querySelector('[data-action="toggle-youtube-relay"]')?.addEventListener('change', (event) => {
      void this.save(event.target.checked === true);
    });
    root?.querySelector('[data-action="toggle-twitter-relay"]')?.addEventListener('change', (event) => {
      void this.saveTwitter(event.target.checked === true);
    });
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
    const res = await this.sendAdminRequest('get-admin-config', { module_id: 'videocall' });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
    } else {
      this.enabled = res?.result?.youtube_relay_enabled === true;
      this.twitter_enabled = res?.result?.twitter_relay_enabled === true;
      this.error = '';
    }
    this.paint();
  }

  async save(enabled) {
    this.loading = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('update-admin-config', {
      module_id: 'videocall',
      data: { action: 'set-youtube-relay', youtube_relay_enabled: enabled }
    });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
    } else {
      this.enabled = res?.result?.youtube_relay_enabled === true;
      this.error = '';
    }
    this.paint();
  }

  async saveTwitter(enabled) {
    this.loading = true;
    this.error = '';
    this.paint();
    const res = await this.sendAdminRequest('update-admin-config', {
      module_id: 'videocall',
      data: { action: 'set-twitter-relay', twitter_relay_enabled: enabled }
    });
    this.loading = false;
    if (res?.err) {
      this.error = res.err;
    } else {
      this.twitter_enabled = res?.result?.twitter_relay_enabled === true;
      this.error = '';
    }
    this.paint();
  }
}

module.exports = VideocallAdmin;
