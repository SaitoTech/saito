class ArchiveStats {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  render(container = '.main') {
    const el = document.querySelector(container);
    if (!el) {
      return;
    }
    el.innerHTML = `
      <div class="archive-page">
        <h1>Archive Stats</h1>
        <p>One snapshot from the connected Archive node. Payload size is the recorded transaction size, not disk usage.</p>
        <div id="archive-stats-body">Loading…</div>
      </div>
    `;
    this.load();
  }

  peer() {
    const peers = this.app.network?.getPeers?.() || [];
    const list = Array.isArray(peers) ? peers : [];
    return list.find((peer) => (peer.services || []).some((s) => s.service === 'archive')) || null;
  }

  load() {
    const body = document.getElementById('archive-stats-body');
    const peer = this.peer();
    if (!peer) {
      if (body) {
        body.textContent = 'Archive unavailable';
      }
      return;
    }
    let done = false;
    const timer = setTimeout(() => {
      if (done) {
        return;
      }
      done = true;
      if (body) {
        body.textContent = 'Archive unavailable';
      }
    }, 20000);
    this.app.network.sendRequestAsTransaction(
      'archive',
      { request: 'summary' },
      (res) => {
        if (done) {
          return;
        }
        done = true;
        clearTimeout(timer);
        if (!body) {
          return;
        }
        if (!res || res.err) {
          body.textContent = 'Archive unavailable';
          return;
        }
        const days = res.prune_public_days;
        body.innerHTML = `
          <dl class="archive-stats">
            <dt>Stored transactions</dt><dd>${Number(res.tx_count) || 0}</dd>
            <dt>Preserved</dt><dd>${Number(res.preserved_count) || 0}</dd>
            <dt>Access-controlled records</dt><dd>${Number(res.private_count) || 0}</dd>
            <dt>Recorded payload size</dt><dd>${Number(res.payload_bytes) || 0} bytes</dd>
            <dt>Flagged</dt><dd>${Number(res.flagged_count) || 0}</dd>
            <dt>Public retention</dt><dd>${days} days</dd>
            <dt>Private retention</dt><dd>${Number(res.prune_private_ms) || 0} ms</dd>
          </dl>
        `;
      },
      peer.publicKey
    );
  }
}

module.exports = ArchiveStats;
