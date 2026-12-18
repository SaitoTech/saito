const { STORE_CATEGORIES, STORE_CATEGORY_LIST, categoryViewKey } = require('../categories');

function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Public marketplace sidebar. Featured is a page, not a saved category. */
function browseTemplate({
  showMyStore = false,
  categories = [],
  featuredName = 'Featured',
  featuredVisible = true
} = {}) {
  const categoryItems = (Array.isArray(categories) ? categories : [])
    .map((category) => {
      const id = String(category.category_id || category.id || '');
      const name = String(category.name || id);
      return `<li class="item" role="button" tabindex="0" data-view="${escapeHtml(id)}" data-category="${escapeHtml(id)}">${escapeHtml(name)}</li>`;
    })
    .join('\n      ');

  const footerItem = showMyStore
    ? `<li class="item" role="button" tabindex="0" data-view="my-store">My Saito Store</li>`
    : `<li class="item" role="button" tabindex="0" data-action="list-item">List Item for Sale</li>`;

  return `
    <div class="store-search-slot" data-store-search></div>
    <ul class="list saito-menu-select-subtle" role="list">
      <li class="item moderation-item" id="store-menu-moderate" hidden role="button" tabindex="-1" data-view="moderation" aria-hidden="true">
        <span class="label">Moderate</span>
        <span class="saito-notification-dot badge" data-moderation-count aria-hidden="true">0</span>
      </li>
      ${
        featuredVisible
          ? `<li class="item" role="button" tabindex="0" data-view="featured">${escapeHtml(featuredName || 'Featured')}</li>`
          : ''
      }
      ${categoryItems}
      <li class="divider" role="separator"></li>
      ${footerItem}
    </ul>
  `;
}

/** Seller sidebar. Home is the merchant dashboard. Withdrawals appear only when web3 payouts exist. */
function dashboardTemplate({ dashboardView = 'store-admin', showWithdrawals = false } = {}) {
  const view = ['store-admin', 'active', 'sold', 'withdrawals', 'settings'].includes(dashboardView)
    ? dashboardView
    : 'store-admin';

  const item = (id, label, { action = '' } = {}) => {
    const on = view === id;
    const active = on ? ' active' : '';
    const current = on ? 'page' : 'false';
    const attr = action ? `data-action="${action}"` : `data-view="${id}"`;
    return `<li class="item${active}" role="button" tabindex="0" ${attr} aria-current="${current}"><span class="label">${label}</span></li>`;
  };

  return `
    <ul class="list saito-menu-select-subtle" role="list">
      ${item('store-admin', 'Home')}
      ${item('active', 'Listings')}
      ${item('sold', 'Sales')}
      ${showWithdrawals ? item('withdrawals', 'Withdrawals') : ''}
      ${item('view-store', 'View Store')}
      ${item('settings', 'Settings', { action: 'settings' })}
    </ul>
  `;
}

module.exports = browseTemplate;
module.exports.browse = browseTemplate;
module.exports.dashboard = dashboardTemplate;
module.exports.STORE_CATEGORIES = STORE_CATEGORIES;
module.exports.STORE_CATEGORY_LIST = STORE_CATEGORY_LIST;
module.exports.categoryViewKey = categoryViewKey;
