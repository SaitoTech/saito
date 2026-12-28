const VaultTemplate = require('./vault.template');

class VaultView {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  render(container = '.main') {
    const el = document.querySelector(container);
    if (!el) {
      return;
    }
    el.innerHTML = VaultTemplate(this.app, this.mod);
    const vault = this.mod.vault;
    document.getElementById('vault-secure-btn')?.addEventListener('click', () => {
      vault?.access_file_overlay?.file_upload_overlay?.render();
    });
    document.getElementById('vault-access-link')?.addEventListener('click', () => {
      vault?.access_file_overlay?.render();
    });
  }
}

module.exports = VaultView;
