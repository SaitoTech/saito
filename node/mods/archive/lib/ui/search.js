const SIGNATURE_RE = /^[a-f0-9]{128}$/i;

class ArchiveSearch {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.token = 0;
    this.source = 'browser';
    this.rows = [];
  }

  render(container = '.main') {
    const el = document.querySelector(container);
    if (!el) {
      return;
    }
    el.innerHTML = `
      <div class="archive-page archive-explorer">
        <a class="archive-back" href="/archive" data-archive-route="home">Back</a>
        <h1>Archive Explorer</h1>
        <p>Look up one transaction by its signature, or browse the records an Archive is keeping.</p>
        <section class="archive-lookup">
          <h2>Transaction lookup</h2>
          <form class="archive-search-form" id="archive-search-form">
            <input class="saito-input" id="archive-search-signature" placeholder="128-character transaction signature" autocomplete="off" spellcheck="false">
            <button class="saito-button-primary" type="submit">Look up</button>
          </form>
          <div id="archive-search-result" class="archive-search-result"></div>
          <div id="archive-search-archive" class="archive-search-result"></div>
        </section>
        <section class="archive-browse">
          <div class="archive-browse-head">
            <h2>Stored records</h2>
            <label for="archive-records-source">Source
              <select id="archive-records-source" class="saito-input">
                <option value="browser" ${this.source === 'browser' ? 'selected' : ''}>This browser</option>
                <option value="node" ${this.source === 'node' ? 'selected' : ''}>Connected Archive node</option>
              </select>
            </label>
          </div>
          <p class="archive-records-note">This browser reads the local IndexedDB archive. The connected Archive node is a remote peer advertising the archive service. Deleting a remote record uses the same storage delete request. A public row can be deleted when this wallet is the key recorded on that row. An access-controlled row deletes only when tx.optional.access_script matches the stored owner and the signed request passes that script.</p>
          <div id="archive-records-status"></div>
          <div class="archive-explorer-layout">
            <div id="archive-records-list"></div>
            <aside id="archive-record-detail" class="archive-record-detail"><p>Select a record to inspect its fields and JSON.</p></aside>
          </div>
        </section>
      </div>
    `;
    document.getElementById('archive-search-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      this.lookup(document.getElementById('archive-search-signature')?.value || '');
    });
    document.getElementById('archive-records-source')?.addEventListener('change', (e) => {
      this.source = e.target.value;
      this.rows = [];
      this.clearDetail();
      this.load();
    });
    this.load();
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

  status(text) {
    const el = document.getElementById('archive-records-status');
    if (el) {
      el.textContent = text;
    }
  }

  peer() {
    const peers = this.app.network?.getPeers?.() || [];
    const list = Array.isArray(peers) ? peers : [];
    return list.find((item) => (item.services || []).some((s) => s.service === 'archive')) || null;
  }

  async load() {
    const list = document.getElementById('archive-records-list');
    const source = this.source;
    if (list) {
      list.innerHTML = '';
    }
    if (source === 'browser') {
      try {
        this.rows = (await this.mod.loadTransactions({ limit: 25 })) || [];
        if (source !== this.source) {
          return;
        }
        this.draw(this.rows.map((row) => this.itemFrom(row, row.sig, source)));
      } catch (err) {
        if (source === this.source) {
          this.status('Unable to read this browser archive.');
        }
      }
      return;
    }

    const peer = this.peer();
    if (!peer) {
      this.status('Archive unavailable');
      return;
    }
    this.status('Loading from the connected Archive node…');
    let done = false;
    const timer = setTimeout(() => {
      if (done) {
        return;
      }
      done = true;
      if (source === this.source) {
        this.status('Archive unavailable');
      }
    }, 20000);
    this.app.storage.loadTransactions(
      { limit: 25 },
      (txs) => {
        if (done || source !== this.source) {
          return;
        }
        done = true;
        clearTimeout(timer);
        this.rows = txs || [];
        this.status('');
        this.draw(this.rows.map((tx) => this.itemFrom(tx, tx.signature, source)));
      },
      peer
    );
  }

  itemFrom(tx, key, source) {
    return { key, label: key, tx, source };
  }

  draw(items) {
    const list = document.getElementById('archive-records-list');
    if (!list) {
      return;
    }
    if (!items.length) {
      list.innerHTML = '<p>No records.</p>';
      return;
    }
    list.innerHTML = items
      .map(
        (item, i) => `
        <button type="button" class="archive-record" data-record-index="${i}">
          <code>${this.escape(item.label || '')}</code>
        </button>`
      )
      .join('');
    list.querySelectorAll('.archive-record').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.getAttribute('data-record-index'));
        this.inspect(items[index]);
        list.querySelectorAll('.archive-record').forEach((row) => row.classList.remove('is-selected'));
        button.classList.add('is-selected');
      });
    });
  }

  clearDetail() {
    const detail = document.getElementById('archive-record-detail');
    if (detail) {
      detail.innerHTML = '<p>Select a record to inspect its fields and JSON.</p>';
    }
  }

  inspect(item) {
    const detail = document.getElementById('archive-record-detail');
    if (!detail || !item) {
      return;
    }
    if (item.source !== this.source) {
      this.status('The source changed. Select a record from the current list.');
      return;
    }
    const fields = this.fields(item.tx)
      .map(
        ([name, value]) =>
          `<dt>${this.escape(name)}</dt><dd>${this.escape(value)}</dd>`
      )
      .join('');
    detail.innerHTML = `
      <dl class="archive-record-meta">${fields}</dl>
      <h3>JSON</h3>
      <pre class="archive-pre">${this.escape(this.preview(item.tx))}</pre>
      <button type="button" class="archive-record-delete">Delete</button>
    `;
    detail.querySelector('.archive-record-delete')?.addEventListener('click', () => {
      this.remove(item);
    });
  }

  fields(tx) {
    const signature = tx?.sig || tx?.signature || '';
    const preserved = tx?.preserve == 1 ? 'Yes' : tx?.preserve == 0 ? 'No' : '';
    const rows = [
      ['Signature', signature],
      ['Module', tx?.field1 || ''],
      ['Created', tx?.created_at || tx?.timestamp || ''],
      ['Updated', tx?.updated_at || ''],
      ['Recorded size', tx?.tx_size ?? ''],
      ['Preserved', preserved],
      ['Access', tx?.owner ? 'Access controlled' : 'Public'],
      ['Public key', tx?.publickey || tx?.publicKey || '']
    ];
    return rows.filter(([, value]) => value !== '' && value !== undefined && value !== null);
  }

  preview(tx) {
    try {
      if (tx?.returnMessage) {
        return JSON.stringify(tx.returnMessage(), null, 2);
      }
      return JSON.stringify(
        {
          sig: tx.sig,
          field1: tx.field1,
          owner: tx.owner ? '(access controlled)' : '',
          tx_size: tx.tx_size,
          preserve: tx.preserve,
          created_at: tx.created_at,
          updated_at: tx.updated_at,
          publickey: tx.publickey
        },
        null,
        2
      );
    } catch (err) {
      return '';
    }
  }

  async remove(item) {
    if (!item) {
      return;
    }
    if (item.source !== this.source) {
      this.status('The source changed. Reload before deleting.');
      return;
    }
    if (this.source === 'browser') {
      await this.mod.deleteTransaction(item.key);
      this.clearDetail();
      this.load();
      return;
    }
    const peer = this.peer();
    if (!peer || !item.tx?.serialize_to_web) {
      this.status('Archive unavailable');
      return;
    }
    this.app.storage.deleteTransaction(
      item.tx,
      () => {
        this.clearDetail();
        this.load();
      },
      peer
    );
  }
}

module.exports = ArchiveSearch;
