const SaitoOverlay = require('../../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const DelistTemplate = require('./delist.template');
const { Listing, DREAMSCAPE_PLACEHOLDER } = require('../../../listings');
const { isStoreRentalListing } = require('../../../categories');
const Teaser = require('../../store/teaser');
const {
  escapeHtml,
  hasCurrencyLabel,
  returnCreatedDate,
  returnListingMeta
} = require('../../shared/listing-view');

async function loadListingSpend(app, mod, signature = '') {
  const sig = String(signature || '').trim();
  if (!sig) {
    throw new Error('Listing signature required');
  }
  const response = await mod.requestListingsPage({
    signature: sig,
    include_spend: true,
    signed: true
  });
  const listing = Array.isArray(response?.listings) ? response.listings[0] : null;
  if (!listing?.signature || !listing?.access_script) {
    throw new Error(response?.err || 'Listing spend data unavailable');
  }
  return listing;
}

class DelistOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.summary = null;
    this.busy = false;

    this.app.connection.on('store-delist-asset', (data) => {
      this.onStoreDelistAsset(data);
    });
  }

  escapeHtml(value = '') {
    return escapeHtml(this.app, value);
  }

  hasCurrencyLabel(value = '') {
    return hasCurrencyLabel(value);
  }

  returnCreatedDate(summary = {}) {
    return returnCreatedDate(summary);
  }

  returnProductType(summary = {}) {
    if (summary.type) {
      return summary.type;
    }
    if (summary.nft || summary.nft_id || summary.badge) {
      return 'NFT';
    }
    return 'Digital';
  }

  returnListingMeta(summary = {}) {
    return returnListingMeta(summary);
  }

  returnViewModel(summary = {}) {
    if (summary.listing_tx) {
      summary.loadListingTransaction();
    }
    const listingTitle = this.escapeHtml(String(summary.title || '').trim() || 'Untitled Item');
    const seller = summary.seller || 'anon-store';
    const display = summary.getMediaDisplayState?.() || {};
    const listingImage =
      display.backgroundImage || (summary.image ? summary.getImage?.() || '' : '');
    const placeholder =
      display.loading || display.innerHtml
        ? ''
        : summary.getPlaceholderImage?.() || DREAMSCAPE_PLACEHOLDER;
    const rawImages = [listingImage || placeholder].filter(Boolean);
    const normalizedImages = rawImages
      .filter((src) => this.app?.browser?.isSafeMediaUrl?.(src))
      .map((src) => this.escapeHtml(src));
    if (!normalizedImages.length) {
      normalizedImages.push(this.escapeHtml(DREAMSCAPE_PLACEHOLDER));
    }

    const listingMeta = this.returnListingMeta(summary);
    const isRental = isStoreRentalListing(summary, listingMeta);
    const priceValue = Teaser.displayPrice(summary) || '';
    const currency = summary.currency || summary.denomination || 'SAITO';
    const primaryDisplay = this.escapeHtml(
      this.hasCurrencyLabel(priceValue) ? String(priceValue) : `${priceValue || 'N/A'} ${currency}`
    );
    const description = this.escapeHtml(summary.description || '');
    const supply =
      Number(summary.quantity_total ?? summary.quantity ?? summary.quantity_available ?? 1) ||
      1;

    return {
      identicon: this.escapeHtml(this.app?.keychain?.returnIdenticon?.(seller) || ''),
      listingTitle,
      seller: this.escapeHtml(seller),
      images: normalizedImages,
      primaryLabel: this.escapeHtml(isRental ? 'Rental Price' : 'Price'),
      primaryDisplay,
      supply,
      description,
      hasDescription: !!description,
      productType: this.escapeHtml(isRental ? 'store-nft-rental' : this.returnProductType(summary)),
      createdDate: this.escapeHtml(this.returnCreatedDate(summary)),
      imageLoading: summary.getMediaDisplayState?.().loading ?? false
    };
  }

  open(summary) {
    if (!(summary instanceof Listing) || !summary.listing_signature) {
      return;
    }
    this.summary = summary;
    this.render(summary);

    const finish = () => {
      if (this.overlay?.visible && this.summary === summary) {
        this.render(summary);
      }
    };

    if (!summary.listing_tx && summary.listing_signature) {
      summary.loadListingTransaction(() => {
        if (summary.getMediaDisplayState?.().loading) {
          summary.enrichMedia(finish);
          return;
        }
        finish();
      });
      return;
    }

    if (summary.getMediaDisplayState?.().loading) {
      summary.enrichMedia(finish);
    }
  }

  render(summary = this.summary) {
    if (!(summary instanceof Listing)) {
      return;
    }
    this.summary = summary;
    this.overlay.show(DelistTemplate.viewTemplate(this.returnViewModel(summary)));
    this.attachEvents();
    this.applyProductMedia(summary);
  }

  applyProductMedia(summary = this.summary) {
    if (!(summary instanceof Listing)) {
      return;
    }

    const media = document.querySelector('.listing-detail.delist .media');
    if (!media) {
      return;
    }

    const display = summary.getMediaDisplayState?.() || {};
    const images = media.querySelectorAll('.image, .image-blur');
    let content = media.querySelector('.media-content');
    if (display.loading) {
      return;
    }

    if (display.innerHtml) {
      images.forEach((img) => {
        img.style.display = 'none';
      });
      if (!content) {
        content = document.createElement('div');
        content.className = 'media-content';
        media.appendChild(content);
      }
      content.innerHTML = display.innerHtml;
      return;
    }

    if (content) {
      content.remove();
    }
    images.forEach((img) => {
      img.style.display = '';
      if (display.backgroundImage && this.app?.browser?.isSafeMediaUrl?.(display.backgroundImage)) {
        img.setAttribute('src', display.backgroundImage);
      }
    });
  }

  attachEvents() {
    const root = document.querySelector('.listing-detail.delist');
    if (!root) {
      return;
    }

    const delistBtn = root.querySelector('[data-action="delist"]');
    if (!delistBtn) {
      return;
    }

    delistBtn.onclick = async (e) => {
      e.preventDefault();
      if (this.busy || delistBtn.disabled) {
        return;
      }
      this.busy = true;
      delistBtn.disabled = true;
      try {
        await this.submitDelist();
      } catch (err) {
        console.error('Store: delist failed', err);
        if (typeof siteMessage === 'function') {
          siteMessage(err?.message || 'Delist failed', 4000);
        }
        delistBtn.disabled = false;
        this.busy = false;
      }
    };
  }

  async submitDelist() {
    const summary = this.summary;
    if (!(summary instanceof Listing) || !summary.listing_signature) {
      throw new Error('Listing is unavailable');
    }

    const listing_row = await loadListingSpend(this.app, this.mod, summary.listing_signature);
    let listing_tx = summary.listing_tx || null;
    if (!listing_tx) {
      listing_tx = await this.mod.loadTransactionFromArchive(summary.listing_signature);
    }

    const tx = await this.mod.createDelistAssetTransaction(listing_row, listing_tx);
    this.app.network.propagateTransaction(tx);

    const title = String(summary.title || '').trim() || 'Listing';
    this.overlay.close();
    this.watchDelist(tx, title, summary);
  }

  watchDelist(tx, listingTitle = '', summary = null) {
    if (!tx?.signature) {
      throw new Error('Delist requires a signed transaction');
    }
    if (!this.mod.transaction_monitor) {
      throw new Error('transaction_monitor is not initialized');
    }

    const lead = listingTitle
      ? `Delisting ${listingTitle} and returning the NFT to your wallet.`
      : 'Delisting this asset and returning the NFT to your wallet.';

    this.mod.transaction_monitor.render({
      tx,
      title: 'Delisting Asset',
      lead,
      subtitle: 'Waiting for confirmation...',
      auto_continue_on_confirm: true,
      callback: (result) => {
        this.busy = false;
        if (result?.status === 'confirmed') {
          this.onDelistConfirmed(summary);
        }
      }
    });
  }

  onStoreDelistAsset({ conf, tx } = {}) {
    if (Number(conf) !== 0 || !tx?.signature) {
      return;
    }
    // Monitor callback owns refresh when this client broadcast the delist.
  }

  onDelistConfirmed(summary = this.summary) {
    if (typeof siteMessage === 'function') {
      const title = String(summary?.title || '').trim() || 'Listing';
      siteMessage(`Delisted: ${title}`, 4000);
    }

    const manager = this.mod.main?.manager;
    if (manager?.activePanel === 'admin-listings') {
      void manager.adminListings.loadPage({ page: manager.adminListings.page || 1, force: true });
    } else if (manager?.storefront?.reloadInventory) {
      void manager.storefront.reloadInventory();
    }

    this.app.connection.emit('saito-nft-list-render-request');
    if (typeof this.app.wallet?.updateNFTList === 'function') {
      void this.app.wallet.updateNFTList();
    }
  }
}

module.exports = DelistOverlay;
