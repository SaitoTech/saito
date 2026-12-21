const { decimalIsPositive } = require('../../web3-amount');

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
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

module.exports = ({ rows = [] } = {}) => {
  const hasEligible = rows.some((row) => decimalIsPositive(row.eligible));
  const body = hasEligible
    ? rows
        .map((row) => {
          const ticker = escapeHtml(row.ticker);
          const eligible = row.eligible || 0;
          const pending = row.pending || 0;
          const withdraw = decimalIsPositive(eligible)
            ? `<button type="button" class="withdraw-link" data-action="withdraw" data-ticker="${ticker}">Withdraw</button>`
            : '';
          return `
            <tr>
              <th scope="row">${ticker}</th>
              <td>
                <div class="eligible">
                  <span class="amount">${escapeHtml(formatAmount(eligible))}</span>
                  <span class="label">eligible</span>
                  ${withdraw}
                </div>
                <div class="pending">
                  <span class="amount">${escapeHtml(formatAmount(pending))}</span>
                  <span class="label">pending</span>
                </div>
              </td>
            </tr>`;
        })
        .join('')
    : '';

  return `
    <div class="storefront-admin">
      <div class="store-admin-page-header">
        <h2 class="store-admin-page-title">Withdrawals</h2>
      </div>
      ${
        hasEligible
          ? `<section class="store-withdrawals">
        <table class="balances">
          <tbody>${body}</tbody>
        </table>
      </section>`
          : `<div class="storefront-empty">
        <div class="empty store-empty-state">
          <p>You have no balance in non-SAITO cryptocurrencies.</p>
        </div>
      </div>`
      }
    </div>
  `;
};
