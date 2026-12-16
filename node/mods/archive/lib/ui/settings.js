const SettingsTemplate = require('./settings.template');

class ArchiveSettings {
  constructor(app, mod, container = '.saito-module-settings') {
    this.app = app;
    this.mod = mod;
    this.container = container;
  }

  render() {
    this.app.browser.addElementToSelector(SettingsTemplate(this.app, this.mod), this.container);
    this.attachEvents();
  }

  attachEvents() {
    let input = document.getElementById('archive-prune-public-days');
    if (!input) {
      return;
    }

    input.addEventListener('change', () => {
      let days = Number(input.value);
      if (!Number.isInteger(days) || days < 1) {
        let current = Math.round(this.mod.prune_public_ts / (24 * 60 * 60 * 1000));
        input.value = String(current > 0 ? current : 1);
        return;
      }
      let ms = days * 24 * 60 * 60 * 1000;
      this.mod.prune_public_ts = ms;
      this.mod.archive.prune_public_ts = ms;
      this.mod.save();
    });
  }
}

module.exports = ArchiveSettings;
