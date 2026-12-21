const { isCategoryId } = require('./categories');

class Moderation {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  isModerationAuthorized(tx) {
    return typeof this.mod.canModerateStore === 'function' && this.mod.canModerateStore(tx) === true;
  }

  async load(data = {}, { sender = '', moderator = false } = {}) {
    if (!sender) {
      if (
        data.moderation_only === true ||
        data.moderation_only === 1 ||
        data.moderation_only === '1'
      ) {
        return { authorized: 0, pending: 0, listings: [] };
      }
      return {
        err: 'Unauthorized access',
        authorized: 0,
        pending: 0,
        listings: []
      };
    }

    const authorized = moderator ? 1 : 0;
    const pending = authorized ? await this.mod.database.countPendingModerationListings() : 0;

    if (
      data.moderation_only === true ||
      data.moderation_only === 1 ||
      data.moderation_only === '1'
    ) {
      return {
        authorized,
        pending,
        listings: []
      };
    }

    if (!moderator) {
      return {
        err: 'Unauthorized access',
        authorized: 0,
        pending: 0,
        listings: []
      };
    }

    const result = await this.mod.listings.load(
      {
        pending_moderation: true,
        offset: data.offset,
        page_size: data.page_size,
        sort: data.sort,
        direction: data.direction
      },
      { internal: true }
    );
    const catalog = await this.mod.listings.catalogContext('');
    const listings = [];
    for (const listing of result.listings || []) {
      listings.push({
        nft_id: listing.nft_id,
        seller: listing.seller,
        category: listing.category || '',
        title: listing.title,
        description: listing.description,
        listing_signature: listing.listing_signature || '',
        price: listing.price,
        web3_ticker: listing.web3_ticker || '',
        web3_amount: listing.web3_amount || '',
        quantity: listing.quantity,
        quantity_total: listing.quantity_total,
        quantity_available: listing.quantity_available,
        status: listing.status,
        created_at: listing.created_at,
        updated_at: listing.updated_at,
        subtitle: listing.subtitle,
        badge: listing.badge,
        note: '',
        buyer: '',
        quantity_sold: listing.quantity_sold || 0,
        sold_at: listing.sold_at || 0,
        approved: Number.isFinite(listing.approved) ? listing.approved : 0,
        risk: listing.risk || ''
      });
    }
    return {
      listings,
      public_key: '',
      category: '',
      ...catalog,
      authorized: 1,
      pending: await this.mod.database.countPendingModerationListings(),
      sort: result.sort,
      direction: result.direction,
      pagination: result.pagination
    };
  }

  async submit(signature, sender) {
    const sig = String(signature || '').trim();
    if (!sig) {
      return { err: 'Listing signature required' };
    }
    if (!sender) {
      return { err: 'Unauthorized' };
    }
    const listing = (
      await this.mod.listings.load({ signature: sig, canonical: true }, { internal: true })
    )[0];
    if (!listing) {
      return { err: 'Listing not found' };
    }
    if (String(listing.seller || '') !== sender) {
      return { err: 'Unauthorized' };
    }
    const result = await this.mod.database.submitListingForMainStore(sig);
    if (!result?.ok) {
      return { err: result?.err || 'Unable to submit listing' };
    }
    return {
      ok: true,
      signature: sig,
      approved: result.approved,
      unchanged: !!result.unchanged
    };
  }

  async review({ action = '', signatures = [], signature = '', market_category = '' } = {}) {
    const next_action = String(action || '')
      .trim()
      .toLowerCase();
    const category = String(market_category || '').trim();
    if (category) {
      if (!isCategoryId(category)) {
        return { err: 'Invalid category', results: [] };
      }
      const known = await this.mod.database.returnStoreCategory('', category);
      if (!known) {
        return { err: 'Unknown main Store category', results: [] };
      }
    }

    if (next_action === 'unapprove') {
      const sig = String(signature || (Array.isArray(signatures) ? signatures[0] : '') || '').trim();
      if (!sig) {
        return { err: 'Listing signature required' };
      }
      const listing = (
        await this.mod.listings.load({ signature: sig, canonical: true }, { internal: true })
      )[0];
      if (!listing) {
        return { err: 'Listing not found' };
      }
      const ok = await this.mod.database.setListingApproved(sig, false);
      if (!ok) {
        return { err: 'Unable to update listing' };
      }
      const pending = await this.mod.database.countPendingModerationListings();
      return {
        authorized: 1,
        pending,
        signature: sig,
        approved: 0,
        market_category: String(listing.market_category || ''),
        results: [{ signature: sig, ok: true, approved: 0, err: '' }]
      };
    }

    if (next_action !== 'approve' && next_action !== 'reject') {
      return { err: 'Invalid action', results: [] };
    }

    const sigs = Array.isArray(signatures)
      ? [...new Set(signatures.map((sig) => String(sig || '').trim()).filter(Boolean))]
      : [];
    if (!sigs.length && signature) {
      sigs.push(String(signature).trim());
    }

    const results = [];
    for (const sig of sigs) {
      let result = await this.mod.database.moderatePendingListing(sig, next_action);
      if (!result?.ok && next_action === 'approve') {
        const listing = (
          await this.mod.listings.load({ signature: sig, canonical: true }, { internal: true })
        )[0];
        if (listing && Number(listing.approved ?? 0) !== 2) {
          const ok = await this.mod.database.setListingApproved(sig, true);
          result = ok
            ? { ok: true, approved: 1 }
            : {
                ok: false,
                err: 'Unable to update listing',
                approved: Number(listing.approved ?? 0)
              };
        }
      }
      if (result?.ok && next_action === 'approve' && category) {
        await this.mod.database.setListingMarketCategory(sig, category);
      }
      results.push({
        signature: sig,
        ok: !!result?.ok,
        approved: result?.approved,
        err: result?.err || ''
      });
    }

    const pending = await this.mod.database.countPendingModerationListings();
    return {
      authorized: 1,
      pending,
      results
    };
  }
}

module.exports = Moderation;
