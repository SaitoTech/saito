const SIGNATURE_RE = /^[a-f0-9]{128}$/i;

class ArchiveSearch {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.token = 0;
  }

  render(container = '.main') {
    const el = document.querySelector(container);
    if (!el) {
      return;
    }
    el.innerHTML = `
      <div class="archive-page">
        <h1>Find a Transaction</h1>
        <form class="archive-search-form" id="archive-search-form">
          <input class="saito-input" id="archive-search-signature" placeholder="128-character transaction signature" autocomplete="off" spellcheck="false">
          <button class="saito-button-primary" type="submit">Look up</button>
        </form>
        <div id="archive-search-result" class="archive-search-result"></div>
        <div id="archive-search-archive" class="archive-search-result"></div>
      </div>
    `;
    document.getElementById('archive-search-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.lookup(document.getElementById('archive-search-signature')?.value || '');
    });
  }

  setResult(html) {
    const el = document.getElementById('archive-search-result');
    if (el) {
      el.innerHTML = html;
    }
  }

  peers(service) {
    const peers = this.app.network?.getPeers?.() || [];
    const list = Array.isArray(peers) ? peers : [];
    return list.filter((peer) => (peer.services || []).some((s) => s.service === service));
  }

  async lookup(raw) {
    const signature = String(raw || '').trim();
    const token = ++this.token;
    if (!SIGNATURE_RE.test(signature)) {
      this.setResult('<p>Enter a 128-character hexadecimal signature.</p>');
      return;
    }

    const explorers = this.peers('Explorer');
    const archives = this.peers('archive');
    const archiveSlot = document.getElementById('archive-search-archive');
    if (!archives.length) {
      if (archiveSlot) {
        archiveSlot.textContent = 'Archive unavailable';
      }
    } else {
      if (archiveSlot) {
        archiveSlot.textContent = 'Checking the Archive node…';
      }
      this.fillArchive(archives[0], signature, 'archive-search-archive');
    }
    if (!explorers.length) {
      this.setResult('<p class="archive-status">Explorer unavailable</p>');
      return;
    }

    this.setResult('<p>Looking up…</p>');
    let settled = false;
    const finish = (html) => {
      if (settled || token !== this.token) {
        return;
      }
      settled = true;
      this.setResult(html);
    };

    const timer = setTimeout(() => finish('<p class="archive-status">Lookup timed out</p>'), 20000);

    this.app.network.sendRequestAsTransaction(
      'request transaction',
      { request: 'request transaction', signature },
      async (response) => {
        if (token !== this.token) {
          return;
        }
        if (!response || response.err) {
          clearTimeout(timer);
          finish('<p class="archive-status">Explorer unavailable</p>');
          return;
        }
        if (!response.success) {
          clearTimeout(timer);
          finish('<p class="archive-status">Explorer unavailable</p>');
          return;
        }
        const found = response.data || {};
        const status = found.status || '';
        if (status === 'NOT FOUND') {
          clearTimeout(timer);
          finish('<p class="archive-status">Not found</p>');
          return;
        }
        if (status === 'UNCONFIRMED') {
          clearTimeout(timer);
          finish('<p class="archive-status">Unconfirmed</p>');
          return;
        }
        if (status === 'NOT ON LONGEST CHAIN') {
          await this.loadBlock(explorers[0], found, 'Not on longest chain', finish, timer, token);
          return;
        }
        if (status === 'CONFIRMED') {
          await this.loadBlock(explorers[0], found, 'Confirmed', finish, timer, token);
          return;
        }
        clearTimeout(timer);
        finish(`<p class="archive-status">${this.escape(status || 'Explorer unavailable')}</p>`);
      },
      explorers[0].publicKey
    );

    if (!archives.length) {
      // Explorer result still stands. Archive availability is reported beside it
      // only after the chain status is known, inside loadBlock / the status text.
    }
  }

  async loadBlock(peer, found, label, finish, timer, token) {
    const block_hash = found.block_hash || found.hash || '';
    const block_id = found.block_id;
    if (!block_hash && (block_id === undefined || block_id === null || block_id === '')) {
      clearTimeout(timer);
      finish(`<p class="archive-status">${label}</p><p class="archive-status">Block body unavailable</p>`);
      return;
    }
    const data = { request: 'request block', include_transactions: true };
    if (block_hash) {
      data.hash = String(block_hash);
    } else {
      data.block_id = String(block_id);
    }
    this.app.network.sendRequestAsTransaction(
      'request block',
      data,
      (response) => {
        if (token !== this.token) {
          return;
        }
        clearTimeout(timer);
        if (!response?.success || !response.data) {
          finish(
            `<p class="archive-status">${label}</p><p class="archive-status">Block body unavailable</p>`
          );
          return;
        }
        finish(
          `<p class="archive-status">${label}</p><pre class="archive-pre">${this.escape(JSON.stringify(response.data, null, 2))}</pre>`
        );
      },
      peer.publicKey
    );
  }

  fillArchive(peer, signature, holder) {
    if (!signature) {
      return;
    }
    let done = false;
    const timer = setTimeout(() => {
      if (done) {
        return;
      }
      done = true;
      const el = document.getElementById(holder);
      if (el) {
        el.textContent = 'Lookup timed out';
      }
    }, 20000);
    this.app.storage.loadTransactions(
      { signature },
      (txs) => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        const el = document.getElementById(holder);
        if (!el) {
          return;
        }
        el.textContent = txs && txs.length ? 'Stored on the connected Archive node.' : 'Not found';
      },
      peer
    );
  }

  escape(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }
}

module.exports = ArchiveSearch;
