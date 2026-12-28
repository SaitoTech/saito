function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatWhen(value) {
  const n = Number(value);
  if (!n) {
    return '—';
  }
  const date = new Date(n);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return date.toLocaleString();
}

function shortRef(value = '') {
  const key = String(value || '').trim();
  if (!key) {
    return '—';
  }
  if (key.length <= 14) {
    return key;
  }
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

module.exports = ({ orders = [] } = {}) => {
  const rows = orders
    .map((order) => {
      const reference = String(order.reference || '').trim();
      const title = String(order.title || '').trim() || 'Untitled Item';
      const quantity = Math.max(0, Number(order.quantity) || 0);
      const address = String(order.address || '').trim();
      return `
        <tr>
          <td class="listings-title" title="${escapeHtml(reference)}">${escapeHtml(shortRef(reference))}</td>
          <td class="listings-title">${escapeHtml(title)}</td>
          <td class="listings-quantity">${quantity || '—'}</td>
          <td>${escapeHtml(formatWhen(order.sold_at))}</td>
          <td class="listings-title">${address ? escapeHtml(address) : '—'}</td>
        </tr>`;
    })
    .join('');

  return `
    <div class="listings-table-wrap">
      <table class="listings-table admin-listings-table">
        <thead>
          <tr>
            <th scope="col">Order</th>
            <th scope="col">Item</th>
            <th scope="col">Quantity</th>
            <th scope="col">Order date</th>
            <th scope="col">Shipping address</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
};
