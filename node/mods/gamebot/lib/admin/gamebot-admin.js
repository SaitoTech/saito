const GameBotAdminTemplate = require('./gamebot-admin.template');

class GameBotAdmin {
  constructor(app, mod, container = '.admin-gamebot') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.config = null;
    this.error = '';
    this.loading = false;
    this.saving = false;
    this.queued = false;
  }

  admin() {
    return this.app.modules.returnModule('Admin');
  }

  render() {
    this.error = '';
    this.loading = true;
    this.saving = false;
    this.queued = false;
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
        error: this.error
      }),
      this.container
    );
    this.attachEvents();
  }

  attachEvents() {
    const fields = document.querySelectorAll(
      '#gamebot-provider, #gamebot-enabled, #gamebot-executable, #gamebot-model, #gamebot-timeout, #gamebot-review, #gamebot-expose'
    );
    fields.forEach((field) => {
      field.addEventListener('change', () => {
        if (this.applying) {
          return;
        }
        this.requestSave();
      });
    });
  }

  showError(message) {
    this.error = message || '';
    const note = document.getElementById('gamebot-admin-error');
    if (note) {
      note.textContent = this.error;
      return;
    }
    if (this.error) {
      this.refresh();
    }
  }

  readForm() {
    const provider = document.getElementById('gamebot-provider');
    if (!provider) {
      return null;
    }
    return {
      provider: provider.value || 'codex',
      enabled: document.getElementById('gamebot-enabled')?.checked === true,
      executable: document.getElementById('gamebot-executable')?.value || 'codex',
      model: document.getElementById('gamebot-model')?.value || '',
      timeout: Number(document.getElementById('gamebot-timeout')?.value),
      review: document.getElementById('gamebot-review')?.checked !== false,
      expose: document.getElementById('gamebot-expose')?.checked === true
    };
  }

  savedForm() {
    const config = this.config || {};
    const codex = config.codex || {};
    return {
      provider: config.provider || 'codex',
      enabled: config.enabled !== false,
      executable: codex.executable || 'codex',
      model: codex.model || '',
      timeout: Number(codex.timeout ?? 120000),
      review: config.review !== false,
      expose: config.expose !== false
    };
  }

  sameForm(form) {
    const saved = this.savedForm();
    return (
      form.provider === saved.provider &&
      form.enabled === saved.enabled &&
      form.executable === saved.executable &&
      form.model === saved.model &&
      form.timeout === saved.timeout &&
      form.review === saved.review &&
      form.expose === saved.expose
    );
  }

  applyForm(form) {
    const provider = document.getElementById('gamebot-provider');
    if (!provider) {
      return;
    }
    this.applying = true;
    provider.value = form.provider;
    const enabled = document.getElementById('gamebot-enabled');
    const executable = document.getElementById('gamebot-executable');
    const model = document.getElementById('gamebot-model');
    const timeout = document.getElementById('gamebot-timeout');
    const review = document.getElementById('gamebot-review');
    const expose = document.getElementById('gamebot-expose');
    if (enabled) {
      enabled.checked = form.enabled;
    }
    if (executable) {
      executable.value = form.executable;
    }
    if (model) {
      model.value = form.model;
    }
    if (timeout) {
      timeout.value = String(form.timeout);
    }
    if (review) {
      review.checked = form.review;
    }
    if (expose) {
      expose.checked = form.expose;
    }
    this.applying = false;
  }

  async sendAdminRequest(request, data, callback) {
    const admin = this.admin();
    if (!admin?.server_publickey) {
      callback({ err: 'The administration server is not connected.' });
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
    await this.sendAdminRequest('get-admin-config', { module_id: 'gamebot' }, (res) => {
      this.loading = false;
      if (res?.err) {
        this.error = res.err;
      } else {
        this.config = res?.result || null;
        this.error = '';
      }
      this.refresh();
    });
  }

  requestSave() {
    if (this.loading) {
      return;
    }
    if (this.saving) {
      this.queued = true;
      return;
    }
    const form = this.readForm();
    if (!form || this.sameForm(form)) {
      return;
    }
    this.saving = true;
    this.showError('');
    this.sendAdminRequest(
      'update-admin-config',
      {
        module_id: 'gamebot',
        data: {
          action: 'save-provider',
          provider: form.provider,
          enabled: form.enabled,
          executable: form.executable,
          model: form.model,
          timeout: form.timeout,
          review: form.review,
          expose: form.expose
        }
      },
      (res) => {
        this.saving = false;
        const current = this.readForm();
        if (res?.err) {
          this.showError(res.err);
          if (current && this.formsEqual(current, form)) {
            this.applyForm(this.savedForm());
          }
        } else if (res?.result) {
          this.config = res.result;
          this.showError('');
        }
        this.finishSave();
      }
    ).catch((err) => {
      this.saving = false;
      this.showError(err?.message || 'The configuration could not be saved.');
      if (this.formsEqual(this.readForm() || form, form)) {
        this.applyForm(this.savedForm());
      }
      this.finishSave();
    });
  }

  finishSave() {
    if (this.queued) {
      this.queued = false;
      this.requestSave();
      return;
    }
    const latest = this.readForm();
    if (latest && !this.sameForm(latest)) {
      this.requestSave();
    }
  }

  formsEqual(left, right) {
    return (
      left.provider === right.provider &&
      left.enabled === right.enabled &&
      left.executable === right.executable &&
      left.model === right.model &&
      left.timeout === right.timeout &&
      left.review === right.review &&
      left.expose === right.expose
    );
  }
}

module.exports = GameBotAdmin;
