module.exports = () => {
  return `
    <div class="store">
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
