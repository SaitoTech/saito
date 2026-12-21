function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = () => {
  return `
    <div class="listing-choice">
      <header>
        <div class="heading">
          <h2>Create a listing for sale on the store.</h2>
          <p class="lede">You can sell or rent NFTs, files, applications, or physical items.</p>
        </div>
      </header>
      <div class="body">
        <div class="listing-choice-options">
          <button type="button" class="listing-choice-card" data-action="list-digital">
            <span class="listing-choice-icon" aria-hidden="true"><i class="fa-solid fa-gem"></i></span>
            <span class="listing-choice-kicker">Digital products and NFTs</span>
            <span class="listing-choice-title">I'd like to create and list an NFT or digital product.</span>
            <span class="listing-choice-copy">Create a digital product, mint it as an NFT, and list it on your storefront for sale.</span>
            <span class="listing-choice-cta">Create and list</span>
          </button>
          <button type="button" class="listing-choice-card" data-action="list-physical">
            <span class="listing-choice-icon" aria-hidden="true"><i class="fa-solid fa-box-open"></i></span>
            <span class="listing-choice-kicker">Physical merchandise</span>
            <span class="listing-choice-title">I'd like to sell physical merchandise.</span>
            <span class="listing-choice-copy">List physical products on your storefront, such as clothing, artwork, collectibles, and other merchandise.</span>
            <span class="listing-choice-cta">Create physical listing</span>
          </button>
        </div>
      </div>
    </div>
  `;
};

module.exports.escapeHtml = escapeHtml;
