class ArchiveRecords {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.source = 'browser';
    this.rows = [];
  }

  render(container = '.main') {
    const el = document.querySelector(container);
    if (!el) {
      return;
    }
    el.innerHTML = `
      <div class="archive-page">
        <h1>Records</h1>
        <label for="archive-records-source">Source</label>
        <select id="archive-records-source" class="saito-input">
          <option value="browser" ${this.source === 'browser' ? 'selected' : ''}>This browser</option>
          <option value="node" ${this.source === 'node' ? 'selected' : ''}>Connected Archive node</option>
        </select>
        <p class="archive-records-note">This browser reads the local IndexedDB archive. The connected Archive node is a remote peer advertising the archive service. Deleting a remote record uses the same storage delete request. A public row can be deleted when this wallet is the key recorded on that row. An access-controlled row deletes only when tx.optional.access_script matches the stored owner and the signed request passes that script.</p>
        <div id="archive-records-status"></div>
        <div id="archive-records-list"></div>
      </div>
    `;
    document.getElementById('archive-records-source')?.addEventListener('change', (e) => {
      this.source = e.target.value;
      this.rows = [];
      this.load();
    });
    this.load();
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
    return list.find((peer) => (peer.services || []).some((s) => s.service === 'archive')) || null;
  }

  async load() {
    const list = document.getElementById('archive-records-list');
    if (list) {
      list.innerHTML = '';
    }
    if (this.source === 'browser') {
      try {
        this.rows = (await this.mod.loadTransactions({ limit: 25 })) || [];
        this.draw(this.rows.map((row) => ({ key: row.sig, label: row.sig, tx: row })));
      } catch (err) {
        this.status('Unable to read this browser archive.');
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
      this.status('Archive unavailable');
    }, 20000);
    this.app.storage.loadTransactions(
      { limit: 25 },
      (txs) => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        this.rows = txs || [];
        this.status('');
        this.draw(
          this.rows.map((tx) => ({
            key: tx.signature,
            label: tx.signature,
            tx
          }))
        );
      },
      peer
    );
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
        <article class="archive-record">
          <code>${this.escape(item.label || '')}</code>
          <button type="button" data-record-index="${i}" class="archive-record-delete">Delete</button>
          <pre class="archive-pre">${this.escape(this.preview(item.tx))}</pre>
        </article>`
      )
      .join('');
    list.querySelectorAll('.archive-record-delete').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.getAttribute('data-record-index'));
        this.remove(items[index]);
      });
    });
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
          preserve: tx.preserve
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
    if (this.source === 'browser') {
      await this.mod.deleteTransaction(item.key);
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
        this.load();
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

module.exports = ArchiveRecords;
