const SaitoOverlay = require('../../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const ListingChoiceTemplate = require('./listing-choice.template');

class ListingChoiceOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.defaults = {};
    this.onDigital = null;
    this.onPhysical = null;
  }

  render(defaults = {}) {
    this.defaults = defaults || {};
    this.overlay.show(ListingChoiceTemplate(), () => {
      if (typeof this.defaults?.callback === 'function') {
        this.defaults.callback({ status: 'cancelled' });
      }
    });
    this.attachEvents();
  }

  close() {
    this.overlay.callback_on_close = null;
    this.overlay.close();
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
  }
}

module.exports = ListingChoiceOverlay;
