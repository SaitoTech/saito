const SaitoOverlay = require('../../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const ListingChoiceTemplate = require('./listing-choice.template');
const { isSellableNftType } = require('../../../categories');

class ListingChoiceOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.defaults = {};
    this.onDigital = null;
    this.onPhysical = null;
    this.onResale = null;
    this.showResale = false;
    this.walletToken = 0;

    this.app.connection.on('wallet-updated', () => {
      if (!this.overlay.visible) {
        return;
      }
      void this.refreshResaleOption();
    });
  }

  render(defaults = {}) {
    this.defaults = defaults || {};
    this.showResale = false;
    this.paint();
    void this.refreshResaleOption();
  }

  paint() {
    this.overlay.show(ListingChoiceTemplate({ showResale: this.showResale }), () => {
      if (typeof this.defaults?.callback === 'function') {
        this.defaults.callback({ status: 'cancelled' });
      }
    });
    this.attachEvents();
  }

  close() {
    this.walletToken += 1;
    this.overlay.callback_on_close = null;
    this.overlay.close();
  }

  recordType(rec = {}) {
    try {
      return this.app.wallet.extractNFTType(rec?.slip3?.utxo_key || '') || '';
    } catch (err) {
      return '';
    }
  }

  hasEligibleNft(list = []) {
    return (list || []).some((rec) => isSellableNftType(this.recordType(rec)));
  }

  async refreshResaleOption() {
    const token = ++this.walletToken;
    try {
      if (typeof this.app.wallet?.updateNFTList === 'function') {
        await this.app.wallet.updateNFTList();
      }
    } catch (err) {
      console.warn('Store: NFT list refresh failed', err?.message || err);
    }
    if (token !== this.walletToken || !this.overlay.visible) {
      return;
    }
    const list = this.app.options?.wallet?.nfts;
    if (!Array.isArray(list)) {
      return;
    }
    const eligible = this.hasEligibleNft(list);
    if (eligible === this.showResale) {
      return;
    }
    this.showResale = eligible;
    this.paint();
  }

  attachEvents() {
    const root = document.querySelector('.listing-choice');
    if (!root) {
      return;
    }
    root.querySelector('[data-action="list-digital"]')?.addEventListener('click', () => {
      this.close();
      if (typeof this.onDigital === 'function') {
        this.onDigital(this.defaults || {});
      }
    });
    root.querySelector('[data-action="list-physical"]')?.addEventListener('click', () => {
      this.close();
      if (typeof this.onPhysical === 'function') {
        this.onPhysical(this.defaults || {});
      }
    });
    root.querySelector('[data-action="list-resale"]')?.addEventListener('click', () => {
      this.close();
      if (typeof this.onResale === 'function') {
        this.onResale(this.defaults || {});
      }
    });
  }
}

module.exports = ListingChoiceOverlay;
