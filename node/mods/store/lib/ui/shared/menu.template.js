/** Seller sidebar. Home is the merchant dashboard. */
function dashboardTemplate({ dashboardView = 'store-admin' } = {}) {
  const view = ['store-admin', 'active', 'sold', 'analytics', 'withdrawals', 'shipping', 'settings'].includes(dashboardView)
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
      ${item('shipping', 'Shipping')}
      ${item('withdrawals', 'Withdrawals')}
      ${item('analytics', 'Analytics')}
      ${item('settings', 'Settings', { action: 'settings' })}
    </ul>
  `;
}

module.exports = dashboardTemplate;
module.exports.dashboard = dashboardTemplate;
