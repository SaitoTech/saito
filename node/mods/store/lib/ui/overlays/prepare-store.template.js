function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function storeAddress({ store_url = '' } = {}) {
  const url = escapeHtml(store_url);
  if (!url) {
    return '';
  }

  return `
    <div class="store-address">
      <p class="label">Your store address</p>
      <div class="storefront-url-row">
        <a class="storefront-url" data-storefront-url href="${url}" title="${url}">${url}</a>
        <button type="button" class="saito-icon-button" data-action="copy-url" title="Copy storefront URL" aria-label="Copy storefront URL">
          <i class="fas fa-copy" aria-hidden="true"></i>
        </button>
      </div>
    </div>
  `;
}

module.exports = {
  overlay() {
    return `
    <div class="prepare-store preparing">
      <header>
        <div class="heading">
          <h2 data-prepare-title>Preparing your store</h2>
          <p class="lede" data-prepare-lede hidden>You can now list NFTs and other digital assets for sale or rent.</p>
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

  ready({ store_url = '' } = {}) {
    const step = (n, copy) => `
        <li class="step" data-step="${n}">
          <div class="index" aria-hidden="true">${n}</div>
          <div class="figure">
            <span class="disc" aria-hidden="true"></span>
            <img src="/store/img/store-wizard-plant-${n}.png" alt="">
          </div>
          <p class="copy">${copy}</p>
        </li>`;

    return `
      <ol class="steps">
        ${step(1, "You'll need SAITO to create and list digital assets.")}
        ${step(2, 'Create an NFT or upload media to list and sell.')}
        ${step(3, 'List your NFT or media on your Store.')}
      </ol>
      ${storeAddress({ store_url })}
    `;
  }
};
