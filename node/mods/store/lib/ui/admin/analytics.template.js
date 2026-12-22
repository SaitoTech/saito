function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatDay(day = '') {
  const value = String(day || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return value;
  }
  try {
    return new Date(`${value}T00:00:00.000Z`).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: 'UTC'
    });
  } catch (err) {
    return value;
  }
}

function formatWhen(value) {
  let n = Number(value) || 0;
  if (n > 0 && n < 1e12) {
    n *= 1000;
  }
  if (!n) {
    return '';
  }
  try {
    return new Date(n).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  } catch (err) {
    return '';
  }
}

function formatPrice(product = {}) {
  return String(product.price_display || '').trim();
}

function rangeNote(data = {}) {
  const start = formatDay(data.start_day);
  const end = formatDay(data.end_day);
  const tracking = data.first_day
    ? `View tracking on this Store node began on ${formatDay(data.first_day)}.`
    : 'View tracking begins when this feature is installed. Earlier visits were not recorded.';
  return `${start} – ${end}. ${tracking} Sales figures use confirmed sales in the same date range.`;
}

function emptyState() {
  return `
    <section class="merchant-panel">
      <div class="merchant-empty">
        <p class="merchant-empty-title">No Store activity recorded yet</p>
        <p>Views will appear here as customers browse your store. View tracking begins when this feature is installed, so earlier visits are not included.</p>
      </div>
    </section>
  `;
}

function metric(label, value, hint) {
  return `
    <article class="merchant-metric">
      <p class="merchant-metric-label">${escapeHtml(label)}</p>
      <p class="merchant-metric-value">${escapeHtml(String(value))}</p>
      <p class="merchant-metric-hint">${escapeHtml(hint)}</p>
    </article>
  `;
}

function rangeControls(data = {}, loading = false) {
  return `
    <form class="analytics-range" data-analytics-range>
      <label>
        From
        <input type="date" name="start_day" value="${escapeHtml(data.start_day || '')}" ${loading ? 'disabled' : ''} />
      </label>
      <label>
        To
        <input type="date" name="end_day" value="${escapeHtml(data.end_day || '')}" ${loading ? 'disabled' : ''} />
      </label>
      <button type="submit" class="saito-button-secondary" ${loading ? 'disabled' : ''}>Update</button>
    </form>
  `;
}

function activityTable(activity = []) {
  if (!activity.length) {
    return '<p class="merchant-checklist-note">No daily activity in this range.</p>';
  }
  const rows = activity
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(formatDay(row.day))}</td>
          <td>${escapeHtml(String(row.store_views || 0))}</td>
          <td>${escapeHtml(String(row.product_views || 0))}</td>
        </tr>
      `
    )
    .join('');
  return `
    <div class="analytics-table-wrap">
      <table class="analytics-table">
        <thead>
          <tr>
            <th>Day</th>
            <th>Store views</th>
            <th>Product views</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function categoryTable(categories = []) {
  if (!categories.length) {
    return '<p class="merchant-checklist-note">No categories yet.</p>';
  }
  const rows = categories
    .map(
      (category) => `
        <tr>
          <td>
            <button type="button" class="analytics-link" data-action="open-category" data-category-id="${escapeHtml(category.category_id)}">
              ${escapeHtml(category.name || category.category_id)}
            </button>
          </td>
          <td>${escapeHtml(String(category.views || 0))}</td>
          <td>${escapeHtml(String(category.product_views || 0))}</td>
          <td>${escapeHtml(String(category.sales_count || 0))}</td>
        </tr>
      `
    )
    .join('');
  return `
    <div class="analytics-table-wrap">
      <table class="analytics-table">
        <thead>
          <tr>
            <th>Category</th>
            <th>Category views</th>
            <th>Product views</th>
            <th>Sales</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function productTable(products = []) {
  if (!products.length) {
    return '<p class="merchant-checklist-note">No products to show.</p>';
  }
  const rows = products
    .map(
      (product) => `
        <tr>
          <td>
            <button type="button" class="analytics-link" data-action="open-product" data-product-id="${escapeHtml(product.target_id)}">
              ${escapeHtml(product.title || 'Untitled product')}
            </button>
            <span class="analytics-meta">${escapeHtml(product.category_name || product.category || 'Uncategorized')}</span>
          </td>
          <td>${escapeHtml(String(product.views || 0))}</td>
          <td>${escapeHtml(String(product.sales_count || 0))}</td>
          <td>${escapeHtml(product.status || '')}</td>
        </tr>
      `
    )
    .join('');
  return `
    <div class="analytics-table-wrap">
      <table class="analytics-table">
        <thead>
          <tr>
            <th>Product</th>
            <th>Views</th>
            <th>Sales</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

function overview(data = {}) {
  const hasViews = Number(data.store_views) > 0 || Number(data.product_views) > 0;
  const hasSales = Number(data.sales_count) > 0;
  return `
    <section class="merchant-overview">
      ${metric('Store views', data.store_views || 0, 'Public storefront visits in this range')}
      ${metric('Product views', data.product_views || 0, 'Public product opens in this range')}
      ${metric('Confirmed sales', data.sales_count || 0, 'Confirmed sales in this range')}
    </section>
    ${!hasViews && !hasSales ? emptyState() : ''}
    <section class="merchant-panel">
      <h3>Activity over time</h3>
      <p class="merchant-checklist-note">Daily store views and product views for the selected range.</p>
      ${activityTable(data.activity || [])}
    </section>
    <section class="merchant-panel">
      <h3>Categories</h3>
      <p class="merchant-checklist-note">Select a category to inspect its products.</p>
      ${categoryTable(data.categories || [])}
    </section>
    <section class="merchant-panel">
      <h3>Products</h3>
      <p class="merchant-checklist-note">Ranked by views. Sales are confirmed sales in the same date range.</p>
      ${productTable(data.products || [])}
    </section>
  `;
}

function categoryDetail(data = {}) {
  const category = data.category || {};
  return `
    <p class="analytics-crumb">
      <button type="button" class="analytics-link" data-action="open-overview">Analytics</button>
      <span aria-hidden="true">/</span>
      <span>${escapeHtml(category.name || category.category_id || 'Category')}</span>
    </p>
    <section class="merchant-overview">
      ${metric('Category views', category.views || 0, 'Times this category was opened')}
      ${metric('Product views', category.product_views || 0, 'Product opens in this category')}
      ${metric('Confirmed sales', category.sales_count || 0, 'Confirmed sales in this range')}
    </section>
    <section class="merchant-panel">
      <h3>${escapeHtml(category.name || 'Category')} products</h3>
      ${productTable(category.products || [])}
    </section>
  `;
}

function productDetail(data = {}) {
  const product = data.product || {};
  const dailyRows = (product.daily || [])
    .map(
      (row) => `
        <tr>
          <td>${escapeHtml(formatDay(row.day))}</td>
          <td>${escapeHtml(String(row.views || 0))}</td>
        </tr>
      `
    )
    .join('');
  const sales = Array.isArray(product.sales) ? product.sales : [];
  const salesHtml = sales.length
    ? `<ol class="merchant-activity">${sales
        .map((sale) => {
          const when = formatWhen(sale.sold_at);
          const qty = Number(sale.quantity_sold) || 0;
          return `
            <li class="merchant-activity-item">
              <span class="merchant-activity-kind">Sale</span>
              <span class="merchant-activity-title">${escapeHtml(sale.title || product.title || 'Untitled product')}</span>
              <span class="merchant-activity-meta">${escapeHtml([when, qty ? `Quantity ${qty}` : ''].filter(Boolean).join(' · '))}</span>
            </li>
          `;
        })
        .join('')}</ol>`
    : '<p class="merchant-checklist-note">No confirmed sales in this date range.</p>';

  return `
    <p class="analytics-crumb">
      <button type="button" class="analytics-link" data-action="open-overview">Analytics</button>
      ${
        product.category
          ? `<span aria-hidden="true">/</span>
             <button type="button" class="analytics-link" data-action="open-category" data-category-id="${escapeHtml(product.category)}">${escapeHtml(product.category_name || product.category)}</button>`
          : ''
      }
      <span aria-hidden="true">/</span>
      <span>${escapeHtml(product.title || 'Product')}</span>
    </p>
    <section class="merchant-overview">
      ${metric('Product views', product.views || 0, 'Public opens in this range')}
      ${metric('Confirmed sales', product.sales_count || 0, 'Confirmed sales in this range')}
      ${metric('Price', formatPrice(product) || '—', product.status || 'Listing')}
    </section>
    <section class="merchant-panel">
      <h3>Views over time</h3>
      <div class="analytics-table-wrap">
        <table class="analytics-table">
          <thead>
            <tr>
              <th>Day</th>
              <th>Views</th>
            </tr>
          </thead>
          <tbody>${dailyRows}</tbody>
        </table>
      </div>
    </section>
    <section class="merchant-panel">
      <h3>Confirmed sales</h3>
      <p class="merchant-checklist-note">Sales in the selected date range, from existing Store sale records.</p>
      ${salesHtml}
    </section>
  `;
}

module.exports = ({
  loading = false,
  failed = false,
  data = null,
  view = 'overview'
} = {}) => {
  const range = data || {};
  let body = '';
  if (loading && !data) {
    body = `
      <section class="merchant-panel" aria-busy="true">
        <div class="saito-spinner" aria-hidden="true"></div>
        <p>Loading analytics…</p>
      </section>
    `;
  } else if (failed && !data) {
    body = `
      <section class="merchant-panel">
        <div class="merchant-empty">
          <p class="merchant-empty-title">Analytics unavailable</p>
          <p>Store activity appears when the store records can be loaded.</p>
        </div>
      </section>
    `;
  } else if (view === 'category' && data?.category) {
    body = categoryDetail(data);
  } else if (view === 'product' && data?.product) {
    body = productDetail(data);
  } else {
    body = overview(data || {});
  }

  return `
    <div class="storefront-admin analytics-page">
      <div class="store-admin-page-header">
        <h2 class="store-admin-page-title">Analytics</h2>
      </div>
      <p class="analytics-lead">${escapeHtml(rangeNote(range))}</p>
      ${rangeControls(range, loading)}
      ${body}
    </div>
  `;
};
