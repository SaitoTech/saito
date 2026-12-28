function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

module.exports = ({
  listings = [],
  caption = '',
  categoryNames = {},
  featuredIds = [],
  showFeatured = false
} = {}) => {
  const featured = new Set((featuredIds || []).map((id) => String(id || '').toLowerCase()));
  const isFeaturedCategory = (categoryId = '') => {
    const id = String(categoryId || '').trim();
    return !id || id === 'featured' || !categoryNames[id];
  };
  const rows = (listings || [])
    .map((summary) => {
      const signature = escapeHtml(summary.listing_signature || '');
      const title = escapeHtml(String(summary.title || '').trim() || 'Untitled Item');
      const categoryId = String(summary.category || '');
      const category = escapeHtml(
        categoryId ? categoryNames[categoryId] || categoryId : 'Featured'
      );
      const ticker = String(summary.web3_ticker || '').trim().toUpperCase();
      const web3Amount = String(summary.web3_amount || '').trim();
      let price = '';
      if (ticker && ticker !== 'SAITO' && web3Amount) {
        price = `${web3Amount} ${ticker}`;
      } else {
        try {
          const nolan = BigInt(summary.price ?? 0);
          if (nolan > 0n && summary.app?.wallet?.convertNolanToSaito) {
            price = `${summary.app.wallet.convertNolanToSaito(nolan)} SAITO`;
          } else if (nolan > 0n) {
            price = String(nolan);
          }
        } catch (err) {
          if (summary.price != null && summary.price !== '' && Number(summary.price) !== 0) {
            price = String(summary.price);
          }
        }
      }
      const quantity = Number(summary.quantity_total ?? summary.quantity ?? summary.quantity_available ?? 0) || 0;
      const nftId = String(summary.nft_id || '').toLowerCase();
      const featuredCategory = isFeaturedCategory(categoryId);
      const featuredChecked = featuredCategory || featured.has(nftId);
      const featuredCell = showFeatured
        ? `<td class="listings-featured"><input type="checkbox" data-feature-nft="${escapeHtml(nftId)}" ${featuredChecked ? 'checked' : ''} ${featuredCategory ? 'disabled' : ''} aria-label="Featured" /></td>`
        : '';
      return `
          <tr data-signature="${signature}">
            <td class="listings-title">${title}</td>
            <td class="listings-price">${price || '—'}</td>
            <td class="listings-quantity">${quantity}</td>
            <td class="listings-category">${category}</td>
            ${featuredCell}
          </tr>`;
    })
    .join('');

  const captionHtml = caption ? `<caption>${escapeHtml(caption)}</caption>` : '';

  return `
    <div class="listings-table-wrap">
      <table class="listings-table admin-listings-table">
        ${captionHtml}
        <thead>
          <tr>
            <th scope="col" class="listings-title">Title</th>
            <th scope="col" class="listings-price">Price</th>
            <th scope="col" class="listings-quantity">Quantity</th>
            <th scope="col" class="listings-category">Category</th>
            ${showFeatured ? '<th scope="col" class="listings-featured">Featured</th>' : ''}
          </tr>
        </thead>
        <tbody>${rows}
        </tbody>
      </table>
    </div>
  `;
};
