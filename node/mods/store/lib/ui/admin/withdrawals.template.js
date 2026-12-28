const { decimalIsPositive } = require('../../web3-amount');

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatAmount(value) {
  const raw = String(value ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(raw)) {
    const [whole, fraction = ''] = raw.split('.');
    const head = whole.replace(/^0+(?=\d)/, '') || '0';
    const tail = fraction.replace(/0+$/, '');
    const normalized = tail ? `${head}.${tail}` : head;
    const [shownWhole, shownFraction = ''] = normalized.split('.');
    const grouped = shownWhole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return shownFraction ? `${grouped}.${shownFraction}` : grouped;
  }
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    return '0';
  }
  return amount.toLocaleString('en-US', { maximumFractionDigits: 8 });
}

function formatDate(value) {
  let time = Number(value);
  if (!Number.isFinite(time) || time <= 0) {
    return '—';
  }
  if (time < 1e12) {
    time *= 1000;
  }
  try {
    return new Date(time).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  } catch (err) {
    return '—';
  }
}

function shortReference(value = '') {
  const key = String(value || '').trim();
  if (!key) {
    return '—';
  }
  if (key.length <= 18) {
    return key;
  }
  return `${key.slice(0, 8)}…${key.slice(-6)}`;
}

function statusLabel(value) {
  if (value === 'available') {
    return 'Available';
  }
  if (value === 'pending') {
    return 'Pending';
  }
  if (value === 'withdrawn') {
    return 'Withdrawn';
  }
  if (value === 'accepted') {
    return 'Accepted';
  }
  if (value === 'submitted') {
    return 'Queued for manual payment';
  }
  if (value === 'forward_failed') {
    return 'Forwarding failed';
  }
  if (value === 'completed') {
    return 'Completed';
  }
  if (value === 'rejected') {
    return 'Rejected';
  }
  return String(value || '—');
}

function statusClass(value) {
  if (value === 'available' || value === 'completed' || value === 'withdrawn') {
    return 'is-positive';
  }
  if (value === 'pending' || value === 'accepted' || value === 'submitted') {
    return 'is-pending';
  }
  if (value === 'rejected' || value === 'forward_failed') {
    return 'is-negative';
  }
  return '';
}

function amountWithTicker(amount, ticker) {
  return `${formatAmount(amount || 0)} ${String(ticker || '').trim()}`.trim();
}

function summaryLines(rows, field) {
  const lines = rows
    .map((row) => {
      const amount = row[field] || 0;
      if (field !== 'received' && !decimalIsPositive(amount) && rows.length > 1) {
        return '';
      }
      return `<span>${escapeHtml(amountWithTicker(amount, row.ticker))}</span>`;
    })
    .filter(Boolean);
  if (!lines.length) {
    return rows
      .map((row) => `<span>${escapeHtml(amountWithTicker(0, row.ticker))}</span>`)
      .join('');
  }
  return lines.join('');
}

function summaryCards(rows = []) {
  if (!rows.length) {
    return '';
  }
  const paymentCount = rows.reduce((sum, row) => sum + (Number(row.received_count) || 0), 0);
  const paymentHint =
    paymentCount === 1 ? '1 payment' : paymentCount > 1 ? `${paymentCount} payments` : 'No payments yet';
  return `
    <section class="withdrawals-summary" aria-label="Balance summary">
      <article class="withdrawals-card is-available">
        <p class="withdrawals-card-label">Available to withdraw</p>
        <p class="withdrawals-card-value">${summaryLines(rows, 'eligible')}</p>
        <p class="withdrawals-card-hint">Ready for withdrawal after maturity</p>
      </article>
      <article class="withdrawals-card is-pending">
        <p class="withdrawals-card-label">Pending</p>
        <p class="withdrawals-card-value">${summaryLines(rows, 'pending')}</p>
        <p class="withdrawals-card-hint">Received payments still maturing</p>
      </article>
      <article class="withdrawals-card is-received">
        <p class="withdrawals-card-label">Total received</p>
        <p class="withdrawals-card-value">${summaryLines(rows, 'received')}</p>
        <p class="withdrawals-card-hint">Lifetime cryptocurrency payments, including amounts already withdrawn. ${escapeHtml(paymentHint)}.</p>
      </article>
    </section>
  `;
}

function balancesTable(rows = []) {
  if (!rows.length) {
    return '';
  }
  const body = rows
    .map((row) => {
      const ticker = escapeHtml(row.ticker);
      const icon = String(row.icon_url || '').trim();
      const iconHtml = icon
        ? `<img class="withdrawals-asset-icon" src="${escapeHtml(icon)}" alt="" />`
        : `<span class="withdrawals-asset-mark" aria-hidden="true">${ticker.slice(0, 1)}</span>`;
      const withdraw = decimalIsPositive(row.eligible)
        ? `<button type="button" class="saito-button-primary withdrawals-withdraw" data-action="withdraw" data-ticker="${ticker}">Withdraw</button>`
        : '<span class="withdrawals-muted">—</span>';
      return `
        <tr>
          <th scope="row">
            <span class="withdrawals-asset">
              ${iconHtml}
              <span>${ticker}</span>
            </span>
          </th>
          <td class="withdrawals-amount">${escapeHtml(formatAmount(row.eligible || 0))}</td>
          <td class="withdrawals-amount">${escapeHtml(formatAmount(row.pending || 0))}</td>
          <td class="withdrawals-amount">${escapeHtml(formatAmount(row.received || 0))}</td>
          <td class="withdrawals-actions">${withdraw}</td>
        </tr>`;
    })
    .join('');

  return `
    <section class="withdrawals-panel">
      <div class="withdrawals-panel-head">
        <h3>Cryptocurrency balances</h3>
        <p>Available amounts can be withdrawn. Pending amounts are still maturing. Total received is the lifetime amount of each cryptocurrency paid to this store.</p>
      </div>
      <div class="withdrawals-table-wrap">
        <table class="withdrawals-table">
          <thead>
            <tr>
              <th scope="col">Asset</th>
              <th scope="col">Available</th>
              <th scope="col">Pending</th>
              <th scope="col">Total received</th>
              <th scope="col" class="withdrawals-actions">Actions</th>
            </tr>
          </thead>
          <tbody>${body}</tbody>
        </table>
      </div>
    </section>
  `;
}

function historyFilters(filter = 'all') {
  const item = (id, label) => {
    const active = filter === id;
    return `<button type="button" class="withdrawals-filter${active ? ' is-active' : ''}" data-action="history-filter" data-filter="${id}" aria-pressed="${active ? 'true' : 'false'}">${label}</button>`;
  };
  return `
    <div class="withdrawals-filters" role="group" aria-label="Transaction history filters">
      ${item('all', 'All Activity')}
      ${item('payments', 'Payments Received')}
      ${item('withdrawals', 'Withdrawals')}
    </div>
  `;
}

function historyTable(activity = [], filter = 'all') {
  const rows = (activity || []).filter((entry) => {
    if (filter === 'payments') {
      return entry.kind === 'payment';
    }
    if (filter === 'withdrawals') {
      return entry.kind === 'withdrawal';
    }
    return true;
  });

  if (!rows.length) {
    const empty =
      filter === 'payments'
        ? 'No cryptocurrency payments have been received yet.'
        : filter === 'withdrawals'
          ? 'No withdrawals have been requested yet.'
          : 'No cryptocurrency payments or withdrawals yet.';
    return `<p class="withdrawals-empty">${empty}</p>`;
  }

  const body = rows
    .map((entry) => {
      const payment = entry.kind === 'payment';
      const amount = `${payment ? '+' : '−'}${formatAmount(entry.amount || 0)}`;
      const reference = String(entry.reference || '').trim();
      return `
        <tr>
          <td>${escapeHtml(formatDate(entry.at))}</td>
          <td>${payment ? 'Payment received' : 'Withdrawal'}</td>
          <td>${escapeHtml(entry.ticker || '')}</td>
          <td class="withdrawals-amount ${payment ? 'is-in' : 'is-out'}">${escapeHtml(amount)}</td>
          <td>${escapeHtml(entry.description || '—')}</td>
          <td><span class="withdrawals-status ${statusClass(entry.status)}">${escapeHtml(statusLabel(entry.status))}</span></td>
          <td class="withdrawals-reference" title="${escapeHtml(reference)}">${escapeHtml(shortReference(reference))}</td>
        </tr>`;
    })
    .join('');

  return `
    <div class="withdrawals-table-wrap">
      <table class="withdrawals-table withdrawals-history-table">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Type</th>
            <th scope="col">Asset</th>
            <th scope="col">Amount</th>
            <th scope="col">Description</th>
            <th scope="col">Status</th>
            <th scope="col">Reference</th>
          </tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
    </div>
  `;
}

module.exports = ({ rows = [], activity = [], filter = 'all' } = {}) => {
  const visibleRows = (rows || []).filter(
    (row) =>
      decimalIsPositive(row.eligible) ||
      decimalIsPositive(row.pending) ||
      decimalIsPositive(row.received)
  );
  const history = Array.isArray(activity) ? activity : [];
  const hasActivity = visibleRows.length > 0 || history.length > 0;

  return `
    <div class="storefront-admin store-withdrawals-page">
      <div class="store-admin-page-header">
        <div>
          <h2 class="store-admin-page-title">Withdrawals</h2>
          <p class="withdrawals-lead">Manage cryptocurrency proceeds, withdraw available funds, and review payment history.</p>
        </div>
      </div>
      ${
        hasActivity
          ? `${summaryCards(visibleRows)}
      ${balancesTable(visibleRows)}
      <section class="withdrawals-panel">
        <div class="withdrawals-panel-head">
          <h3>Transaction history</h3>
          <p>Incoming cryptocurrency payments and outgoing withdrawals, newest first.</p>
        </div>
        ${historyFilters(filter)}
        ${historyTable(history, filter)}
      </section>`
          : `<div class="storefront-empty">
        <div class="empty store-empty-state">
          <p>You have no cryptocurrency payments or withdrawal balances yet.</p>
        </div>
      </div>`
      }
    </div>
  `;
};
