const { framedImageHtml } = require('../../shared/framed-media');

module.exports = {
  viewTemplate: (view) => {
    const description = view.hasDescription ? view.description : 'No description provided.';
    const loader = view.imageLoading
      ? `<i class="fas fa-spinner fa-spin loader" aria-hidden="true"></i>`
      : '';
    const imageAlt = view.listingTitle || 'Listing image';

    return `
    <article class="listing-detail delist view">
      <header>
        <img class="saito-identicon" src="${view.identicon}" alt="" />
        <div class="meta">
          <h2 class="title" id="delist-overlay-title"><span class="title-text">${view.listingTitle}</span></h2>
          <p class="creator">${view.seller}</p>
        </div>
      </header>

      <div class="body">
        <div class="gallery">
          <div class="media framed-media">
            ${loader}
            ${framedImageHtml(view.images[0], imageAlt)}
          </div>
        </div>

        <div class="details">
          <section class="section purchase-controls">
            <div class="purchase-price">
              <p class="label">${view.primaryLabel}</p>
              <p class="amount">${view.primaryDisplay}</p>
            </div>
            <div class="quantity">
              <p class="label">Quantity</p>
              <p class="amount">${view.supply}</p>
            </div>
          </section>

          <section class="section description">
            <h3 class="label">Description</h3>
            <p class="text">${description}</p>
          </section>

          <section class="section checkout">
            <button type="button" class="saito-button-primary action" data-action="delist">Remove Listing</button>
          </section>
        </div>
      </div>
    </article>
  `;
  }
};
