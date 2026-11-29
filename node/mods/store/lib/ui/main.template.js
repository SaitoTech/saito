module.exports = () => {
  return `
    <div class="store">
      <div class="store-invitation store-own-banner" data-own-store hidden>
        <button type="button" class="store-own-banner-link" data-manage-store>
          <span data-banner-copy="manage">click here to manage your store</span>
          <span data-banner-copy="visit" hidden>Your Store · Visit your storefront →</span>
        </button>
        <button type="button" class="store-own-banner-close" data-dismiss-banner aria-label="Dismiss store banner">×</button>
      </div>
      <nav class="store-catalog-nav" aria-label="Store"></nav>
      <nav class="menu dashboard" aria-label="Store admin"></nav>
      <div class="main-column">
        <main class="manager"></main>
      </div>
      <footer class="store-invitation store-page-footer" hidden>
        <p>This store is hosted on the Saito network. <button type="button" data-create-store>Click here to create your own store</button>.</p>
      </footer>
    </div>
  `;
};
