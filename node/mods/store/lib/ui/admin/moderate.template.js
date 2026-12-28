function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatListedDate(ms) {
  const n = Number(ms);
  if (!n) {
    return '—';
  }
  const date = new Date(n);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleDateString();
}

function shortKey(key = '') {
  const value = String(key || '').trim();
  if (!value) {
    return 'anon';
  }
  if (value.length <= 18) {
    return value;
  }
  return `${value.slice(0, 8)}…${value.slice(-8)}`;
}

function riskLabel(value = '') {
  if (value === 'Low' || value === 'Medium' || value === 'High' || value === 'Dangerous') {
    return value;
  }
  return 'Unclassified';
}

function sortAttrs(column, sort, direction) {
  const on = column === sort;
  const aria = on ? (direction === 'asc' ? 'ascending' : 'descending') : 'none';
  const cls = on ? ' is-sorted' : '';
  return `class="is-sortable${cls}" data-sort="${column}" aria-sort="${aria}"`;
}

function table({
  listings = [],
  sort = 'created_at',
  direction = 'desc'
} = {}) {
  const dir = String(direction || '').toLowerCase() === 'asc' ? 'asc' : 'desc';
  const rows = (listings || [])
    .map((summary) => {
      const signature = escapeHtml(summary.listing_signature || '');
      const seller = String(summary.seller || '').trim();
      const sellerLabel = escapeHtml(shortKey(seller));
      const sellerFull = escapeHtml(seller);
      const title = escapeHtml(String(summary.title || '').trim() || 'Untitled Item');
      const ticker = String(summary.web3_ticker || '').trim().toUpperCase();
      const web3Amount = String(summary.web3_amount || '').trim();
      let priceValue = '';
      if (ticker && ticker !== 'SAITO' && web3Amount) {
        priceValue = `${web3Amount} ${ticker}`;
      } else {
        try {
          const nolan = BigInt(summary.price ?? 0);
          if (nolan > 0n && summary.app?.wallet?.convertNolanToSaito) {
            priceValue = `${summary.app.wallet.convertNolanToSaito(nolan)} SAITO`;
          } else if (nolan > 0n) {
            priceValue = String(nolan);
          }
        } catch (err) {
          if (summary.price != null && summary.price !== '' && Number(summary.price) !== 0) {
            priceValue = String(summary.price);
          }
        }
      }
      const price = escapeHtml(priceValue || '—');
      const listed = escapeHtml(formatListedDate(summary.created_at));
      const risk = riskLabel(summary.risk);
      const riskAttr = escapeHtml(risk);
      return `
          <tr data-signature="${signature}">
            <td class="select-cell">
              <input type="checkbox" data-select-row aria-label="Select listing" />
            </td>
            <td class="user-cell">
              <button type="button" class="user-key" data-action="message-seller" data-public-key="${sellerFull}" title="${sellerFull}">${sellerLabel}</button>
            </td>
            <td>${title}</td>
            <td>${price}</td>
            <td class="listed-cell">${listed}</td>
            <td class="view-cell">
              <a href="#" class="view-link" data-action="preview-listing">listing</a>
              <a href="#" class="view-link" data-action="inspect-listing">inspect</a>
            </td>
            <td class="risk-cell">
              <span class="risk-badge" data-risk="${riskAttr}">${riskAttr}</span>
            </td>
          </tr>`;
    })
    .join('');

  return `
    <div class="listings-table-wrap">
      <table class="listings-table moderation-table">
        <caption>Listings awaiting moderation</caption>
        <thead>
          <tr>
            <th scope="col" class="select-cell">
              <input type="checkbox" data-select-all aria-label="Select all visible listings" />
            </th>
            <th scope="col" ${sortAttrs('seller', sort, dir)}>User</th>
            <th scope="col" ${sortAttrs('title', sort, dir)}>Title</th>
            <th scope="col" ${sortAttrs('price', sort, dir)}>Price</th>
            <th scope="col" ${sortAttrs('created_at', sort, dir)}>Listed</th>
            <th scope="col">View</th>
            <th scope="col" ${sortAttrs('risk', sort, dir)}>Risk</th>
          </tr>
        </thead>
        <tbody>${rows}
        </tbody>
      </table>
    </div>
  `;
}

module.exports = ({ loading = true, denied = false } = {}) => {
  if (denied) {
    return `
    <div class="storefront-admin">
    <section class="catalog storefront-catalog moderation-page" data-moderation-root>
      <div class="empty store-empty-state" role="status">
        <h2>Not available</h2>
        <p>You are not authorized to moderate Store listings.</p>
      </div>
    </section>
    </div>
  `;
  }

  const status = loading
    ? `<div class="storefront-status" data-storefront-status role="status" aria-live="polite">
        <div class="saito-spinner" aria-hidden="true"></div>
        <p>Loading listings…</p>
      </div>`
    : `<div class="storefront-status" data-storefront-status hidden></div>`;

  return `
    <div class="storefront-admin">
    <section class="catalog storefront-catalog moderation-page" data-moderation-root>
      ${status}
      <div class="moderation-toolbar">
        <label>
          Main Store category
          <select data-market-category aria-label="Main Store category">
            <option value="">Uncategorized</option>
          </select>
        </label>
        <button type="button" class="saito-button-primary" data-action="approve" disabled>Approve</button>
        <button type="button" class="saito-button-secondary" data-action="reject" disabled>Reject</button>
      </div>
      <div data-listings-table></div>
      <div class="catalog-footer" data-catalog-footer hidden></div>
    </section>
    </div>
  `;
};

module.exports.table = table;
module.exports.escapeHtml = escapeHtml;
