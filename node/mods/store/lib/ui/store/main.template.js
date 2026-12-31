module.exports = () => {
  return `
    <div class="store">
      <nav class="store-catalog-nav" aria-label="Store"></nav>
      <nav class="menu dashboard" aria-label="Store admin"></nav>
      <div class="main-column">
        <main class="manager"></main>
      </div>
      <footer class="store-invitation store-page-footer" hidden>
        <p data-store-invitation>This store is hosted on the Saito network. <button type="button" data-create-store>Click here to create your own store</button>.</p>
        <p class="store-preview-notice" data-store-preview hidden>This is what your store looks like to buyers — <a href="#" data-preview-return>click to return to your admin page</a>.</p>
      </footer>
    </div>
  `;
};
