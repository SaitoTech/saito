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
    <section class="catalog storefront-catalog">
      ${catalogStatus({ loading })}
      <div class="teasers" aria-label="Creator listings"></div>
    </section>
  `;
};
