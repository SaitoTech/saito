function catalogStatus({ loading = true } = {}) {
  return loading
    ? `<div class="storefront-status" data-shipping-status role="status" aria-live="polite">
        <div class="saito-spinner" aria-hidden="true"></div>
        <p>Loading orders…</p>
      </div>`
    : `<div class="storefront-status" data-shipping-status hidden></div>`;
}

module.exports = ({ loading = false } = {}) => {
  return `
    <div class="storefront-admin">
      <div class="store-admin-page-header">
        <h2 class="store-admin-page-title">Shipping</h2>
      </div>
      <section class="catalog storefront-catalog">
        ${catalogStatus({ loading })}
        <div data-listings-table></div>
      </section>
    </div>
  `;
};
