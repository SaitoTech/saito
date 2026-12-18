function successBanner() {
  return `
    <aside class="listing-success" data-listing-success role="status" aria-live="polite">
      <button type="button" class="saito-icon-button close" data-action="dismiss-success" aria-label="Dismiss">
        <i class="fa-solid fa-xmark" aria-hidden="true"></i>
      </button>
      <p class="title">Successful Listing!</p>
      <p class="body">Your listing is now live on the Saito Network.</p>
      <p class="body">If you'd like to modify its price, description or sales terms, you can do so at any time by opening your listing.</p>
    </aside>
  `;
}

function dashboard({ showSuccess = false } = {}) {
  const success = showSuccess ? successBanner() : '';

  return `
    ${success}
    <div data-merchant-home></div>
  `;
}

function adminDenied() {
  return `
    <section class="admin-denied" role="status">
      <p class="body">Please login with the appropriate account to manage this Store.</p>
    </section>
  `;
}

function catalogStatus({ loading = true } = {}) {
  return loading
    ? `<div class="storefront-status" data-storefront-status role="status" aria-live="polite">
        <div class="saito-spinner" aria-hidden="true"></div>
        <p>Loading listings…</p>
      </div>`
    : `<div class="storefront-status" data-storefront-status hidden></div>`;
}

function catalog({ loading = true } = {}) {
  return `
    <section class="catalog storefront-catalog">
      ${catalogStatus({ loading })}
      <div class="teasers" aria-label="Creator listings"></div>
    </section>
  `;
}

function adminListingsCatalog({ loading = true } = {}) {
  return `
    <section class="catalog storefront-catalog">
      ${catalogStatus({ loading })}
      <div data-listings-table></div>
      <div class="catalog-footer" data-catalog-footer hidden></div>
    </section>
  `;
}

module.exports = ({
  title = 'Your Store',
  description = '',
  shareUrl = '',
  loading = true,
  isDashboard = false,
  adminSection = 'home',
  adminDenied: denied = false,
  showSuccess = false
} = {}) => {
  if (denied) {
    return adminDenied();
  }

  if (isDashboard && adminSection === 'active') {
    return `
    <div class="storefront-admin">
      <h2 class="store-admin-page-title">Your Listings</h2>
      ${adminListingsCatalog({ loading })}
    </div>
  `;
  }

  if (isDashboard) {
    return `
    <div class="storefront-admin">
      ${dashboard({ shareUrl, showSuccess })}
    </div>
  `;
  }

  return `
    ${catalog({ loading })}
  `;
};
