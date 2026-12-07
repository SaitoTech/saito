const SettingsTemplate = require('./settings.template');
const NavigationEditor = require('../navigation-editor');
const { isAutoSubmitListings, setAutoSubmitListings } = require('../listing-approval');

class SettingsPage {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  isProfileLinked() {
    const url = String(this.mod.returnStorefrontUrl?.(this.mod.publicKey) || '').trim();
    if (!url) {
      return false;
    }
    return this.mod.returnProfileStoreUrl?.() === url;
  }

  render(container = '.store > .main-column > .manager') {
    this.app.browser.replaceElementContentBySelector(
      SettingsTemplate({
        profileLinkChecked: this.isProfileLinked(),
        autoSubmitListings: isAutoSubmitListings(this.app)
      }),
      container
    );
    this.attachEvents();
    this.navigation = new NavigationEditor(this.app, this.mod, {
      scope: '',
      container: '.store-settings [data-store-navigation]'
    });
    void this.navigation.load().catch((err) => {
      console.warn('Store: navigation editor failed', err?.message || err);
    });
  }

  attachEvents() {
    const toggle = document.querySelector('.store-settings [data-action="toggle-profile-link"]');
    toggle?.addEventListener('change', async () => {
      const url = this.mod.returnStorefrontUrl?.(this.mod.publicKey) || '';
      try {
        if (toggle.checked) {
          if (!url) {
            toggle.checked = false;
            return;
          }
          await this.mod.updateProfile?.(url);
          this.app.connection.emit('store-profile-link-updated');
        } else {
          await this.mod.updateProfile?.('');
        }
      } catch (err) {
        console.warn('Store: profile link toggle failed', err?.message || err);
        toggle.checked = !toggle.checked;
      }
    });

    const autoSubmit = document.querySelector('.store-settings [data-action="toggle-auto-submit"]');
    autoSubmit?.addEventListener('change', () => {
      setAutoSubmitListings(this.app, autoSubmit.checked);
    });
  }
}

module.exports = SettingsPage;
