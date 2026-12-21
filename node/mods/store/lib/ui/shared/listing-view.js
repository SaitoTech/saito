/**
 * Shared listing overlay helpers used by listing detail and delist.
 */

function escapeHtml(app, value = '') {
  if (app?.browser?.escapeHTML) {
    return app.browser.escapeHTML(String(value));
  }
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hasCurrencyLabel(value = '') {
  return /[a-zA-Z]/.test(String(value));
}

function returnCreatedDate(summary = {}) {
  const raw = summary.created_at || summary.createdAt || summary.timestamp || Date.now();
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    return new Date().toLocaleDateString();
  }
  return date.toLocaleDateString();
}

function returnListingMeta(summary = {}) {
  const tx = summary.listing_tx;
  const txmsg = tx?.returnMessage?.() || tx?.msg || {};
  return txmsg.listing || {};
}

module.exports = {
  escapeHtml,
  hasCurrencyLabel,
  returnCreatedDate,
  returnListingMeta
};
