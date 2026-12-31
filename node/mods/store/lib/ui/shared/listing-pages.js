const { Listing } = require('../../listings');
const { DEFAULT_PAGE_SIZE, normalizeOffset, normalizePageSize } = require('../../categories');

/**
 * Fetch one page of listings from the Store peer.
 * public_key '' → server applies its ModTools whitelist (active listings).
 * public_key set → that seller's listings for status 'active' (default) or 'sold'.
 */
async function loadListingsPage(
  app,
  mod,
  {
    public_key = '',
    category = '',
    offset = 0,
    page_size = DEFAULT_PAGE_SIZE,
    status = 'active',
    featured = false
  } = {}
) {
  const request = {
    public_key: String(public_key || ''),
    category: String(category || ''),
    offset: normalizeOffset(offset),
    page_size: normalizePageSize(page_size),
    status: String(status || '').toLowerCase() === 'sold' ? 'sold' : 'active',
    featured: featured ? 1 : 0
  };
  const response = await mod.requestListingsPage(request);
  if (!response || response.err || !Array.isArray(response.listings)) {
    throw new Error(response?.err || 'Invalid store-load-listings response');
  }

  const listings = response.listings
    .map((data) => new Listing(app, mod, data))
    .filter((summary) => !!summary.nft_id);

  return {
    listings,
    public_key: response.public_key || request.public_key,
    category: response.category || request.category,
    categories: Array.isArray(response.categories) ? response.categories : [],
    featured_name: String(response.featured_name || ''),
    featured_visible: !(response.featured_visible === 0 || response.featured_visible === false),
    featured: Array.isArray(response.featured) ? response.featured : [],
    identity: response.identity && typeof response.identity === 'object' ? response.identity : {},
    pagination: response.pagination || {
      offset: request.offset,
      page_size: request.page_size,
      total: listings.length,
      total_pages: listings.length ? 1 : 0,
      page: 1,
      has_next: false,
      has_previous: false
    }
  };
}

async function loadStoreIdentity(app, mod, { public_key = '', scope = '' } = {}) {
  const response = await mod.requestMerchant({
    public_key: scope === 'main' ? '' : public_key,
    include: ['identity']
  });
  if (!response || response.err) {
    throw new Error(response?.err || 'Unable to load store identity');
  }
  return {
    name: String(response.name || ''),
    description: String(response.description || ''),
    logo: String(response.logo || ''),
    style: response.style && typeof response.style === 'object' ? response.style : {},
    updated_at: Number(response.updated_at || 0) || 0
  };
}

module.exports = {
  loadListingsPage,
  loadStoreIdentity
};
