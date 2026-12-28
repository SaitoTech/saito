/**
 * Seller-side Main Store submission.
 * One client path for create-overlay, auto-submit, and My Listings.
 *
 * app.options.store.auto_submit_listings — preference (default false)
 */

function ensureStoreOptions(app) {
  if (!app.options || typeof app.options !== 'object') {
    app.options = {};
  }
  if (!app.options.store || typeof app.options.store !== 'object') {
    app.options.store = {};
  }
  return app.options.store;
}

function isAutoSubmitListings(app) {
  return !!ensureStoreOptions(app).auto_submit_listings;
}

function setAutoSubmitListings(app, enabled) {
  ensureStoreOptions(app).auto_submit_listings = !!enabled;
  app.storage.saveOptions();
}

function isStoreWeb3Active(app) {
  return ensureStoreOptions(app).web3_active === true;
}

function markStoreWeb3Active(app) {
  const store = ensureStoreOptions(app);
  if (store.web3_active === true) {
    return false;
  }
  store.web3_active = true;
  app.storage?.saveOptions?.();
  return true;
}

function refreshSellerListings(mod) {
  const manager = mod?.main?.manager;
  if (!manager) {
    return;
  }
  if (manager.activePanel === 'admin-listings') {
    void manager.adminListings.loadPage({ page: manager.adminListings.page || 1, force: true });
    return;
  }
  if (typeof manager.storefront?.reloadInventory === 'function') {
    void manager.storefront.reloadInventory();
  }
}

async function submitListingForApproval(app, mod, signature) {
  const sig = String(signature || '').trim();
  if (!sig) {
    throw new Error('Listing signature required');
  }
  const response = await mod.requestModerateSubmit(sig);
  if (!response || response.err || response.ok === false) {
    throw new Error(response?.err || 'Unable to submit listing');
  }
  refreshSellerListings(mod);
  return response;
}

async function submitAfterListingRowReady(app, mod, signature) {
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await submitListingForApproval(app, mod, signature);
    } catch (err) {
      lastErr = err;
      const missing = /not found/i.test(String(err?.message || ''));
      if (!missing || attempt === 4) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
  }
  throw lastErr;
}

function scheduleSubmitAfterListingConfirmed(app, mod, signature) {
  const sig = String(signature || '').trim();
  if (!sig || !app?.connection) {
    return;
  }

  const onLifecycle = (entry) => {
    if (String(entry?.listing_signature || '') !== sig) {
      return;
    }
    if (entry.phase !== 'complete') {
      return;
    }
    app.connection.off('store-listing-lifecycle', onLifecycle);
    submitAfterListingRowReady(app, mod, sig).catch((err) => {
      console.warn('Store: store-moderate-submit after create failed', err?.message || err);
      if (typeof siteMessage === 'function') {
        siteMessage(
          'Your listing was created, but it could not be submitted for Store approval. You can submit it from My Listings.',
          5000
        );
      }
    });
  };

  app.connection.on('store-listing-lifecycle', onLifecycle);
}

module.exports = {
  ensureStoreOptions,
  isStoreWeb3Active,
  markStoreWeb3Active,
  isAutoSubmitListings,
  setAutoSubmitListings,
  submitListingForApproval,
  scheduleSubmitAfterListingConfirmed
};
