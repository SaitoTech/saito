module.exports = ({ loading = false } = {}) => {
  return `
    <div class="storefront-admin">
      <div class="store-admin-page-header">
        <h2 class="store-admin-page-title">Your Sales</h2>
      </div>
      <section class="catalog storefront-catalog">
        <div class="storefront-status" data-sales-status ${loading ? '' : 'hidden'} role="status" aria-live="polite">
          ${
            loading
              ? `<div class="saito-spinner" aria-hidden="true"></div>
          <p>Loading sold listings…</p>`
              : ''
          }
        </div>
        <div data-listings-table></div>
        <div class="catalog-footer" data-catalog-footer hidden></div>
      </section>
    </div>
  `;
};
