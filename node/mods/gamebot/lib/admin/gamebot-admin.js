const GameBotAdminTemplate = require('./gamebot-admin.template');

class GameBotAdmin {
  constructor(app, mod, container = '.admin-gamebot') {
    this.app = app;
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
        '<p>Waiting for the server to finish authenticating this administrator.</p>',
        this.container
      );
      return;
    }
    this.refresh();
    this.load();
  }

  refresh() {
    this.app.browser.replaceElementContentBySelector(
      GameBotAdminTemplate({
        config: this.config,
        error: this.error,
        notice: this.loading ? 'Loading GameBot administration…' : this.notice,
        saving: this.saving
      }),
      this.container
    );
    this.attachEvents();
  }

  attachEvents() {
    const save = document.getElementById('gamebot-provider-save');
    if (!save) {
      return;
    }
    save.onclick = (event) => {
      event.preventDefault();
      this.save();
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
    await this.sendAdminRequest('get-admin-config', { module_id: 'gamebot' }, (res) => {
      this.loading = false;
      if (res?.err) {
        this.error = res.err;
      } else {
        this.config = res?.result || null;
      }
      this.refresh();
    });
  }

  async save() {
    const provider = document.getElementById('gamebot-provider')?.value || 'manual';
    const executable = document.getElementById('gamebot-executable')?.value || 'codex';
    const model = document.getElementById('gamebot-model')?.value || '';
    const timeout = Number(document.getElementById('gamebot-timeout')?.value);
    const review = document.getElementById('gamebot-review')?.checked !== false;
    const expose = document.getElementById('gamebot-expose')?.checked === true;
    this.saving = true;
    this.error = '';
    this.notice = '';
    this.refresh();
    await this.sendAdminRequest(
      'update-admin-config',
      {
        module_id: 'gamebot',
        data: { action: 'save-provider', provider, executable, model, timeout, review, expose }
      },
      (res) => {
        this.saving = false;
        if (res?.err) {
          this.error = res.err;
        } else {
          this.config = res?.result || this.config;
          this.notice = 'Inference provider saved.';
        }
        this.refresh();
      }
    );
  }
}

module.exports = GameBotAdmin;
