const SaitoOverlay = require('../../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const PrepareStoreTemplate = require('./prepare-store.template');

const PREPARE_MS = 1300;
const STATUS_MS = 250;
const STATUS_MESSAGES = [
  'Checking store URL',
  'Verifying public key',
  'Preparing your store',
  'Checking availability',
  'Finalizing store configuration'
];

class PrepareStoreOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.defaults = {};
    this.status_timer = null;
    this.prepare_token = 0;
  }

  render(defaults = {}) {
    this.defaults = defaults || {};
    this.stopPreparation();

    this.overlay.show(PrepareStoreTemplate.overlay(), () => {
      this.stopPreparation();
      if (typeof this.onDismiss === 'function') {
        this.onDismiss();
      }
    });

    this.startPreparation();
  }

  stopPreparation() {
    this.prepare_token += 1;
    if (this.status_timer) {
      clearInterval(this.status_timer);
      this.status_timer = null;
    }
  }

  startPreparation() {
    const token = ++this.prepare_token;
    let index = 0;
    this.setStatus(STATUS_MESSAGES[0]);

    this.status_timer = setInterval(() => {
      if (token !== this.prepare_token) {
        return;
      }
      index += 1;
      if (index < STATUS_MESSAGES.length) {
        this.setStatus(STATUS_MESSAGES[index]);
      }
    }, STATUS_MS);

    Promise.all([this.publishStorefrontLink(), this.wait(PREPARE_MS)])
      .then(() => {
        if (token !== this.prepare_token) {
          return;
        }
        this.showReady();
      })
      .catch((err) => {
        console.warn('Store: prepare overlay failed', err?.message || err);
        if (token !== this.prepare_token) {
          return;
        }
        this.showReady();
      });
  }

  wait(ms = 0) {
    return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
  }

  setStatus(text = '') {
    const el = document.querySelector('.prepare-store [data-prepare-status]');
    if (!el) {
      return;
    }
    el.classList.add('is-exit');
    setTimeout(() => {
      el.textContent = text;
      el.classList.remove('is-exit');
    }, 120);
  }

  /**
   * Existing store-creation side effect: publish the storefront URL to Profile.
   */
  async publishStorefrontLink() {
    if (!this.mod.publicKey || typeof this.mod.updateProfile !== 'function') {
      return;
    }
    const url = this.mod.returnStorefrontUrl?.(this.mod.publicKey);
    if (!url) {
      return;
    }
    if (this.mod.returnProfileStoreUrl?.() === url) {
      return;
    }
    await this.mod.updateProfile(url);
    this.app.connection.emit('store-profile-link-updated');
  }

  showReady() {
    this.stopPreparation();

    const root = document.querySelector('.prepare-store');
    const title = document.querySelector('.prepare-store [data-prepare-title]');
    const preparing = document.querySelector('.prepare-store .preparing-panel');
    const ready = document.querySelector('.prepare-store .ready-panel');
    if (!root || !ready) {
      return;
    }

    if (title) {
      title.textContent = 'Your Store is Ready!';
    }

    ready.innerHTML = PrepareStoreTemplate.ready();
    this.attachReadyEvents();

    preparing?.classList.add('is-exit');
    window.setTimeout(() => {
      if (!document.querySelector('.prepare-store')) {
        return;
      }
      if (preparing) {
        preparing.hidden = true;
        preparing.classList.remove('is-exit');
      }
      ready.hidden = false;
      root.classList.remove('preparing');
      root.classList.add('ready');
    }, 180);
  }

  attachReadyEvents() {
    const button = document.querySelector('.prepare-store [data-action="get-started"]');
    if (!button) {
      return;
    }
    button.onclick = (e) => {
      e.preventDefault();
      this.overlay.close();
    };
  }
}

module.exports = PrepareStoreOverlay;
