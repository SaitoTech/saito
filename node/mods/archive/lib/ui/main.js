const HomeTemplate = require('./main.template');
const VaultView = require('./vault');
const ArchiveSearch = require('./search');
const ArchiveStats = require('./stats');
const ArchiveSettings = require('./settings');

class ArchiveMain {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.vaultView = new VaultView(app, mod);
    this.search = new ArchiveSearch(app, mod);
    this.stats = new ArchiveStats(app, mod);
    this.name = 'ArchiveMain';
  }

  render() {
    const route = this.route();
    document.body?.classList.add('archive-app');
    document.body?.classList.toggle('archive-splash', route === 'home');
    if (route === 'vault') {
      this.vaultView.render('.main');
      this.bindRoutes();
      return;
    }
    if (route === 'search') {
      if ((window.location.hash || '').replace('#', '') === 'records') {
        window.history.replaceState({}, '', '/archive#search');
      }
      this.search.render('.main');
      this.bindRoutes();
      return;
    }
    if (route === 'stats') {
      this.stats.render('.main');
      this.bindRoutes();
      return;
    }
    if (route === 'faq') {
      const el = document.querySelector('.main');
      if (el) {
        el.innerHTML = `
          <div class="archive-page">
            <a class="archive-back" href="/archive" data-archive-route="home">Back</a>
            <h1>FAQ</h1>
            <p>Coming Soon</p>
          </div>
        `;
      }
      this.bindRoutes();
      return;
    }
    if (route === 'settings') {
      const el = document.querySelector('.main');
      if (el) {
        el.innerHTML = '<div class="archive-page" id="archive-settings-page"><h1>Settings</h1></div>';
      }
      const settings = new ArchiveSettings(this.app, this.mod, '#archive-settings-page');
      settings.render();
      this.bindRoutes();
      return;
    }
    const el = document.querySelector('.main');
    if (el) {
      el.innerHTML = HomeTemplate();
    }
    this.bindRoutes();
    this.loadSummary();
  }

  route() {
    const path = window.location.pathname || '';
    if (path === '/vault' || path.endsWith('/vault')) {
      return 'vault';
    }
    const hash = (window.location.hash || '').replace('#', '');
    if (hash === 'records') {
      return 'search';
    }
    if (hash === 'vault' || hash === 'search' || hash === 'stats' || hash === 'settings' || hash === 'faq') {
      return hash;
    }
    return 'home';
  }

  bindRoutes() {
    document.querySelectorAll('[data-archive-action]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const action = link.getAttribute('data-archive-action');
        if (action === 'upload') {
          this.openVaultUpload();
        }
        if (action === 'download') {
          this.openVaultAccess();
        }
      });
    });
    document.querySelectorAll('[data-archive-route]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        const route = link.getAttribute('data-archive-route');
        const next = route === 'home' ? '/archive' : `/archive#${route}`;
        window.history.pushState({}, '', next);
        this.render();
      });
    });
    if (!this.listening) {
      this.listening = true;
      window.addEventListener('hashchange', () => this.render());
      window.addEventListener('popstate', () => this.render());
    }
  }

  openVaultUpload() {
    const overlay = this.mod.vault?.access_file_overlay?.file_upload_overlay;
    if (typeof overlay?.render !== 'function') {
      this.homeNotice('File upload is unavailable');
      return;
    }
    overlay.render();
  }

  openVaultAccess() {
    const overlay = this.mod.vault?.access_file_overlay;
    if (typeof overlay?.render !== 'function') {
      this.homeNotice('File access is unavailable');
      return;
    }
    overlay.render();
  }

  homeNotice(text) {
    const status = document.getElementById('archive-home-summary');
    if (status) {
      status.textContent = text;
    }
  }

  loadSummary() {
    const peers = this.app.network?.getPeers?.() || [];
    const list = Array.isArray(peers) ? peers : [];
    const peer = list.find((item) => (item.services || []).some((s) => s.service === 'archive'));
    if (!peer) {
      return;
    }
    this.app.network.sendRequestAsTransaction(
      'archive',
      { request: 'summary' },
      (res) => {
        const node = document.getElementById('archive-home-summary');
        if (!document.getElementById('archive-stat-count')) {
          return;
        }
        if (!res || res.err) {
          return;
        }
        const count = document.getElementById('archive-stat-count');
        const preserved = document.getElementById('archive-stat-preserved');
        const bytes = document.getElementById('archive-stat-bytes');
        if (count) {
          count.textContent = String(Number(res.tx_count) || 0);
        }
        if (preserved) {
          preserved.textContent = String(Number(res.preserved_count) || 0);
        }
        if (bytes) {
          bytes.textContent = this.formatBytes(Number(res.payload_bytes) || 0);
        }
        if (node) {
          node.textContent = '';
        }
      },
      peer.publicKey
    );
  }

  formatBytes(bytes) {
    if (bytes < 1024) {
      return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
      return `${(bytes / 1024).toFixed(1)} KB`;
    }
    if (bytes < 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
}

module.exports = ArchiveMain;
