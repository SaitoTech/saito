const ArchiveAdminTemplate = require('./archive-admin.template');

class ArchiveAdmin {
  constructor(app, mod, container = '.admin-archive') {
    this.app = app;
    // Browser Archive instance that constructed this sidebar panel. Server-owned
    // retention is loaded and saved through Admin get/update-admin-config.
    this.mod = mod;
    this.container = container;
    this.config = null;
    this.error = '';
    this.notice = '';
    this.loading = false;
    this.saving = false;
  }

  admin() {
    return this.app.modules.returnModule('Admin');
  }

  render() {
    this.error = '';
    this.notice = '';
    this.loading = true;
    this.saving = false;
    this.config = null;

    if (!this.admin()?.server_info) {
      this.app.browser.replaceElementContentBySelector(
        `<p>Waiting for the server to finish authenticating this administrator.</p>`,
        this.container
      );
      return;
    }

    this.refresh();
    this.load();
  }

  refresh() {
    this.app.browser.replaceElementContentBySelector(
      ArchiveAdminTemplate({
        config: this.config,
        error: this.error,
        notice: this.loading ? 'Loading archive administration…' : this.notice,
        saving: this.saving
      }),
      this.container
    );
    this.attachEvents();
  }

  attachEvents() {
    const save = document.getElementById('archive-retention-save');
    if (!save) {
      return;
    }
    save.onclick = (e) => {
      e.preventDefault();
      this.saveRetention();
    };
  }

  async sendAdminRequest(request, data, callback) {
    const admin = this.admin();
    if (!admin?.server_publickey) {
      return;
    }

    const tx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(admin.server_publickey);
    tx.msg = {
      module: 'Admin',
      request,
      ...data
    };
    await tx.sign();

    this.app.network.sendTransactionWithCallback(
      tx,
      (res_tx) => callback(res_tx.returnMessage()),
      admin.server_publickey
    );
  }

  async load() {
    this.loading = true;
    this.error = '';
    this.refresh();

    await this.sendAdminRequest('get-admin-config', { module_id: 'archive' }, (res) => {
      this.loading = false;
      if (res?.err) {
        this.error = res.err;
      } else {
        this.config = res?.result || null;
      }
      this.refresh();
    });
  }

  async saveRetention() {
    const publicDays = Number(document.getElementById('archive-public-days')?.value);
    const privateDays = Number(document.getElementById('archive-private-days')?.value);
    this.saving = true;
    this.error = '';
    this.notice = '';
    this.refresh();

    await this.sendAdminRequest(
      'update-admin-config',
      {
        module_id: 'archive',
        data: { action: 'save-retention', public_days: publicDays, private_days: privateDays }
      },
      (res) => {
        this.saving = false;
        if (res?.err) {
          this.error = res.err;
        } else {
          this.config = res?.result || this.config;
          this.notice = 'Retention policy saved. It applies on the next scheduled pruning run.';
        }
        this.refresh();
      }
    );
  }
}

module.exports = ArchiveAdmin;
