function catalogStatus({ loading = true } = {}) {
  return loading
    ? `<div class="storefront-status" data-storefront-status role="status" aria-live="polite">
        <div class="saito-spinner" aria-hidden="true"></div>
        <p>Loading listings...</p>
      </div>`
    : `<div class="storefront-status" data-storefront-status hidden></div>`;
}

module.exports = ({ loading = true } = {}) => {
  return `
    <div class="storefront-admin admin-listings-page">
      <div class="store-admin-page-header">
        <h2 class="store-admin-page-title">Your Listings</h2>
        <button type="button" class="saito-button-primary" data-action="add-listing">Add Listing</button>
      </div>
      <section class="catalog storefront-catalog">
        ${catalogStatus({ loading })}
        <div data-listings-table></div>
        <div class="catalog-footer" data-catalog-footer hidden></div>
      </section>
    </div>
  `;
};
