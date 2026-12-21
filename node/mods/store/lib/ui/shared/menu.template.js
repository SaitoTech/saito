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
      ${item('settings', 'Settings', { action: 'settings' })}
    </ul>
  `;
}

module.exports = dashboardTemplate;
module.exports.dashboard = dashboardTemplate;
