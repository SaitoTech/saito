module.exports = {
  overlay() {
    return `
    <div class="prepare-store preparing">
      <header>
        <div class="heading">
          <h2 data-prepare-title>Preparing your store</h2>
        </div>
      </header>
      <div class="body">
        <div class="preparing-panel">
          <div class="saito-spinner" aria-hidden="true"></div>
          <p class="status" data-prepare-status>Checking store URL</p>
        </div>
        <div class="ready-panel" hidden></div>
      </div>
    </div>
    `;
  },

  ready() {
    return `
      <div class="ready-confirm">
        <h2 class="ready-title">Your Store is Ready!</h2>
        <button type="button" class="saito-button-primary ready-action" data-action="get-started">Get Started</button>
      </div>
    `;
  }
};
