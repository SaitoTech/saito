function card({ action, mediaClass, image, title, copy, cta }) {
  return `
    <button type="button" class="listing-choice-card" data-action="${action}">
      <span class="listing-choice-media ${mediaClass}" aria-hidden="true">
        <img src="${image}" alt="">
      </span>
      <span class="listing-choice-title">${title}</span>
      <span class="listing-choice-copy">${copy}</span>
      <span class="listing-choice-cta">${cta}</span>
    </button>
  `;
}

module.exports = ({ showResale = false } = {}) => {
  const resale = showResale
    ? card({
        action: 'list-resale',
        mediaClass: 'is-resale',
        image: '/store/img/resell-item.png',
        title: 'Resell an NFT I own',
        copy: 'Resell an existing NFT',
        cta: 'Select from wallet <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>'
      })
    : '';

  return `
    <div class="listing-choice">
      <header>
        <div class="heading">
          <h2>What do you want to sell on the store?</h2>
          <p class="lede">You can sell or rent NFTs, files, applications, or physical items.</p>
        </div>
      </header>
      <div class="body">
        <div class="listing-choice-options${showResale ? ' has-resale' : ''}">
          ${card({
            action: 'list-digital',
            mediaClass: 'is-digital',
            image: '/store/img/create-item.png',
            title: 'Sell a digital asset',
            copy: 'Create a digital asset on Saito and list it on the store.',
            cta: 'Create and list'
          })}
          ${card({
            action: 'list-physical',
            mediaClass: 'is-physical',
            image: '/store/img/physical-item.png',
            title: 'Sell physical merchandise',
            copy: 'List physical products on your storefront, such as clothing, artwork, collectibles, and other merchandise.',
            cta: 'Create physical listing'
          })}
          ${resale}
        </div>
      </div>
    </div>
  `;
};
