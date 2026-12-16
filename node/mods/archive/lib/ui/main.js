const HomeTemplate = require('./main.template');
const VaultView = require('./vault');
const ArchiveSearch = require('./search');
const ArchiveStats = require('./stats');
const ArchiveRecords = require('./records');
const ArchiveSettings = require('./settings');

class ArchiveMain {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.vaultView = new VaultView(app, mod);
    this.search = new ArchiveSearch(app, mod);
    this.stats = new ArchiveStats(app, mod);
    this.records = new ArchiveRecords(app, mod);
    this.name = 'ArchiveMain';
  }

  render() {
    const route = this.route();
    if (route === 'vault') {
      this.vaultView.render('.main');
      this.bindRoutes();
      return;
    }
    if (route === 'search') {
      this.search.render('.main');
      this.bindRoutes();
      return;
    }
    if (route === 'stats') {
      this.stats.render('.main');
      this.bindRoutes();
      return;
    }
    if (route === 'records') {
      this.records.render('.main');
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
      el.innerHTML = HomeTemplate('<p id="archive-home-summary">Loading node summary…</p>');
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
    if (hash === 'vault' || hash === 'search' || hash === 'stats' || hash === 'records' || hash === 'settings') {
      return hash;
    }
    return 'home';
  }

  bindRoutes() {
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

  loadSummary() {
    const peers = this.app.network?.getPeers?.() || [];
    const list = Array.isArray(peers) ? peers : [];
    const peer = list.find((item) => (item.services || []).some((s) => s.service === 'archive'));
    const slot = document.getElementById('archive-home-summary');
    if (!peer) {
      if (slot) {
        slot.textContent = 'Archive unavailable';
      }
      return;
    }
    this.app.network.sendRequestAsTransaction(
      'archive',
      { request: 'summary' },
      (res) => {
        const node = document.getElementById('archive-home-summary');
        if (!node) {
          return;
        }
        if (!res || res.err) {
          node.textContent = 'Archive unavailable';
          return;
        }
        node.textContent = `${Number(res.tx_count) || 0} stored transactions, ${Number(res.preserved_count) || 0} preserved, ${Number(res.payload_bytes) || 0} bytes recorded.`;
      },
      peer.publicKey
    );
  }
}

module.exports = ArchiveMain;
