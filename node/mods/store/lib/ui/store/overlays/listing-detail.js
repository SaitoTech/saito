const SaitoOverlay = require('../../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const ListingDetailTemplate = require('./listing-detail.template');
const ListingFieldEdit = require('../../shared/overlays/listing-field-edit');
const { returnStoreWeb3Tickers, requestStoreWeb3Tickers } = ListingFieldEdit;
const { Listing, DREAMSCAPE_PLACEHOLDER } = require('../../../listings');
const Teaser = require('../teaser');
const { summaryBucketKey } = Teaser;
const {
  isStoreRentalListing,
  storeCategoryLabel,
  isStoreShippableType,
  returnNftType,
  withShippableInstruction
} = require('../../../categories');
const { durationLabel, rightsLabel } = require('./rental-listing.template');
const { yieldForPaint } = require('../purchase-service');
const {
  isAutoSubmitListings,
  markStoreWeb3Active,
  scheduleSubmitAfterListingConfirmed
} = require('../../shared/listing-approval');
const {
  escapeHtml,
  hasCurrencyLabel,
  returnCreatedDate,
  returnListingMeta
} = require('../../shared/listing-view');

class ListingDetailOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.field_edit = new ListingFieldEdit(app, mod);
    this.mode = 'view';
    this.summary = null;
    this.selectedNft = null;
    this.defaults = {};
    this.preview = false;
    this.onBack = null;
    this.listing = {
      title: '',
      description: '',
      price: '1',
      quantity_total: 1,
      quantity_available: 1
    };
    this.max_quantity_total = 1;

    this.app.connection.on('store-listing-updated', (summary) => {
      if (
        this.overlay?.visible &&
        this.mode === 'view' &&
        this.summary?.nft_id &&
        summaryBucketKey(this.summary.nft_id, this.summary.price) ===
          summaryBucketKey(summary.nft_id, summary.price)
      ) {
        // Paint only — do not restart archive/media loading.
        this.render(summary);
      }
    });
  }

  escapeHtml(value = '') {
    return escapeHtml(this.app, value);
  }

  returnFallbackImage() {
    return "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1200' height='800'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' x2='1' y1='0' y2='1'%3E%3Cstop stop-color='%23132736'/%3E%3Cstop offset='1' stop-color='%233c8fcb'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='1200' height='800' fill='url(%23g)'/%3E%3C/svg%3E";
  }

  returnMediaHtml(nft) {
    if (!nft) {
      return ListingDetailTemplate.mediaImage(this.returnFallbackImage());
    }

    if (nft.image) {
      if (this.app?.browser?.isSafeMediaUrl?.(nft.image)) {
        return ListingDetailTemplate.mediaImage(this.escapeHtml(nft.image));
      }
      return ListingDetailTemplate.mediaImage(this.returnFallbackImage());
    }

    const textContent =
      nft.text || nft.json || nft.js || nft.css || nft.description || 'NFT content';
    return ListingDetailTemplate.mediaText(this.escapeHtml(textContent));
  }

  returnFileTypeFromNft(nft) {
    const type = nft?.returnType?.() || nft?.nft_type || 'unknown';
    if (type === 'image') {
      return 'image';
    }
    return type;
  }

  returnCreatedDate(summary = {}) {
    return returnCreatedDate(summary);
  }

  hasCurrencyLabel(value = '') {
    return hasCurrencyLabel(value);
  }

  formatSaitoPriceDisplay(value, currency = 'SAITO') {
    const raw = String(value ?? '').trim();
    if (!raw || raw === 'N/A') {
      return raw === 'N/A' ? 'N/A' : '';
    }
    const numeric = raw.replace(/SAITO/gi, '').replace(/,/g, '').trim();
    if (!numeric || !Number.isFinite(Number(numeric))) {
      return this.hasCurrencyLabel(raw) ? raw : `${raw} ${currency}`;
    }
    const formatted = Number(numeric).toLocaleString('en-US', { maximumFractionDigits: 8 });
    return `${formatted} ${currency}`;
  }

  returnProductType(summary = {}) {
    const nft_type =
      (typeof summary?.nft?.returnType === 'function' ? summary.nft.returnType() : '') ||
      summary?.nft?.nft_type ||
      summary?.type ||
      '';
    return storeCategoryLabel(summary.category, nft_type);
  }

  returnListingMeta(summary = {}) {
    return returnListingMeta(summary);
  }

  recordPublicView(summary = {}) {
    if (this.preview) {
      return;
    }
    const seller = String(summary?.seller || '').trim();
    const target_id = summaryBucketKey(summary?.nft_id, summary?.price);
    if (!seller || !target_id) {
      return;
    }
    this.mod.analytics?.recordPublicView?.({
      store_key: seller,
      kind: 'product',
      target_id
    });
  }

  returnSellerDisplay(seller = '') {
    const key = String(seller || '').trim();
    if (!key) {
      return { text: 'anon-store', isKey: false };
    }
    const identifier = this.app?.keychain?.returnIdentifierByPublicKey?.(key) || '';
    if (identifier && identifier !== key) {
      return { text: identifier, isKey: false };
    }
    return { text: key, isKey: true };
  }

  returnViewModel(summary = {}) {
    if (summary.listing_tx) {
      summary.loadListingTransaction();
    }
    const listingTitle = this.escapeHtml(String(summary.title || '').trim() || 'Untitled Item');
    const sellerKey = String(summary.seller || '').trim();
    const sellerDisplay = this.returnSellerDisplay(sellerKey);
    const nftId = String(summary.nft_id || summary.nft?.id || summary.nft?.uuid || '').trim();

    const display = summary.getMediaDisplayState?.() || {};
    const listingImage =
      display.backgroundImage || (summary.image ? summary.getImage?.() || '' : '');
    const placeholder =
      display.loading || display.innerHtml
        ? ''
        : summary.getPlaceholderImage?.() || DREAMSCAPE_PLACEHOLDER;
    const rawImages = Array.isArray(summary.images)
      ? summary.images.filter(Boolean)
      : [listingImage || placeholder];
    const normalizedImages = rawImages
      .filter((src) => this.app?.browser?.isSafeMediaUrl?.(src))
      .map((src) => this.escapeHtml(src));
    if (!normalizedImages.length) {
      normalizedImages.push(this.escapeHtml(DREAMSCAPE_PLACEHOLDER));
    }

    const listingMeta = this.returnListingMeta(summary);
    const isRental = isStoreRentalListing(summary, listingMeta);

    const priceValue = Teaser.displayPrice(summary) || summary.reserve_price || '';
    const bidValue = summary.current_bid || summary.currentBid || '';
    const isBid = !!bidValue && !priceValue && !isRental;
    const primaryValue = isBid ? bidValue : priceValue || 'N/A';
    const primaryLabel = isRental ? 'Rental Price' : isBid ? 'Current Bid' : 'Price';
    const currency = summary.currency || summary.denomination || 'SAITO';
    const nextBid = summary.next_bid || summary.nextMinBid || '';
    const actionText = isRental ? 'Rent' : isBid ? 'Bid' : 'Buy';
    const rawDescription = String(summary.description || '').trim();
    const description = this.escapeHtml(rawDescription);
    const primaryDisplay = this.escapeHtml(this.formatSaitoPriceDisplay(primaryValue, currency));
    const nextBidDisplay = this.escapeHtml(this.formatSaitoPriceDisplay(nextBid, currency));
    const unitMatch = String(primaryValue).match(/[\d.]+/);
    const unitAmount = unitMatch ? unitMatch[0] : '';
    const currencyCode = String(currency || 'SAITO').trim() || 'SAITO';
    const available = Math.max(0, Number(summary.quantity ?? summary.quantity_available ?? 0) || 0);
    const supply = available > 0 ? available : 1;

    const durationHours = listingMeta.rental_duration_hours || summary.nft?.data?.duration_hours;
    const rights = listingMeta.rental_rights || summary.nft?.data?.rights || 'all';
    const createdRaw = summary.created_at || summary.createdAt || summary.timestamp;
    const productType = String(this.returnProductType(summary) || '').trim();
    const fileType =
      (typeof summary?.nft?.returnType === 'function' ? summary.nft.returnType() : '') ||
      summary?.nft?.nft_type ||
      '';

    return {
      identicon: this.escapeHtml(
        this.app?.keychain?.returnIdenticon?.(nftId || sellerKey) || ''
      ),
      listingTitle,
      nftId: this.escapeHtml(nftId),
      nftIdDisplay: this.escapeHtml(nftId || '—'),
      seller: this.escapeHtml(sellerDisplay.text),
      sellerIsKey: sellerDisplay.isKey,
      images: normalizedImages,
      hasGallery: normalizedImages.length > 1,
      primaryLabel: this.escapeHtml(primaryLabel),
      primaryDisplay,
      canShare: !!sellerKey && !!nftId,
      nextBid,
      showNextBid: !!nextBid && !isRental,
      nextBidDisplay,
      supply,
      inventory: available,
      unitAmount,
      currencyCode: this.escapeHtml(currencyCode),
      showQuantity: !isRental,
      actionText: this.escapeHtml(actionText),
      description,
      hasDescription: rawDescription.length > 0,
      productType: this.escapeHtml(productType),
      showType: !!productType && !/^(nft|unknown|other)$/i.test(productType),
      createdDate: createdRaw ? this.escapeHtml(this.returnCreatedDate(summary)) : '',
      fileType: this.escapeHtml(String(fileType || '').trim()),
      showFile: !!fileType && !/^(image|unknown|nft)$/i.test(String(fileType)),
      imageLoading: summary.getMediaDisplayState?.().loading ?? false,
      isRental,
      rentalDuration: this.escapeHtml(durationHours ? durationLabel(durationHours) : ''),
      rentalRights: this.escapeHtml(rightsLabel(rights))
    };
  }

  returnEditView(nft) {
    const seller = this.mod.publicKey || 'anon-store';
    const priceNum = Number(this.listing.price) || 1;
    const creator =
      (typeof nft?.returnCreator === 'function' ? nft.returnCreator() : null) ||
      nft?.creator ||
      nft?.slip1?.publicKey ||
      nft?.slip1?.public_key ||
      '';
    const nftId = nft?.id || nft?.uuid || '';
    const nftIdenticon = this.app?.keychain?.returnIdenticon?.(nftId || creator || seller) || '';

    return {
      listingTitle: this.escapeHtml(this.listing.title),
      seller: this.escapeHtml(seller),
      creatorDisplay: this.escapeHtml(creator || 'Unknown creator'),
      nftIdenticon,
      mediaHtml: this.returnMediaHtml(nft),
      description: this.escapeHtml(this.listing.description),
      priceDisplay: this.formatSaitoPriceDisplay(
        this.listing.price,
        this.listing.web3_ticker || 'SAITO'
      ),
      productType: this.escapeHtml(nft?.returnType?.() || 'NFT'),
      fileType: this.escapeHtml(this.returnFileTypeFromNft(nft)),
      createdDate: new Date().toLocaleDateString(),
      supply: Math.max(1, Number(this.listing.quantity_total) || 1),
      maxSupply: Math.max(1, Number(this.max_quantity_total) || 1)
    };
  }

  resetListingFromNft(nft) {
    const max_quantity_total = Number(nft?.getTotalAmount?.() || nft?.amount || 1) || 1;
    this.max_quantity_total = max_quantity_total;
    const description = isStoreShippableType(returnNftType(this.app, nft))
      ? withShippableInstruction(nft?.description || '')
      : nft?.description || '';
    this.listing = {
      title: nft?.title || 'Untitled NFT',
      description,
      price: '1',
      web3_ticker: 'SAITO',
      web3_amount: '1',
      quantity_total: max_quantity_total,
      quantity_available: max_quantity_total,
      category: ''
    };
  }

  applyProductMedia(summary = this.summary) {
    if (!(summary instanceof Listing)) {
      return;
    }

    const display = summary.getMediaDisplayState?.() || {};
    const media = document.querySelector('.listing-detail .media');
    if (!media) {
      return;
    }

    let content = media.querySelector('.media-content');
    const images = media.querySelectorAll('.image, .image-blur');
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
    if (display.backgroundImage && this.app?.browser?.isSafeMediaUrl?.(display.backgroundImage)) {
      this.setViewImage(display.backgroundImage);
    }
    images.forEach((img) => {
      img.style.display = '';
    });
  }

  setViewImage(src) {
    const media = document.querySelector('.listing-detail.view .media');
    if (!media || !src) {
      return;
    }
    media.querySelectorAll('.image, .image-blur').forEach((img) => {
      img.hidden = false;
      if (img.getAttribute('src') !== src) {
        img.setAttribute('src', src);
      }
    });
  }

  /**
   * Open a listing for viewing: paint immediately, then load anything missing.
   * Callers that only need a repaint (media updates, etc.) should use render().
   * preview: hide purchase controls (moderation inspect).
   */
  open(summary, { preview = false } = {}) {
    this.preview = !!preview;
    this.render(summary);
    if (!(summary instanceof Listing)) {
      return;
    }
    this.recordPublicView(summary);

    const finish = () => {
      if (this.overlay?.visible && this.mode === 'view' && this.summary === summary) {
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

  /**
   * Paint the overlay from current state. Does not load or enrich data.
   * View: render(summary) | Edit: render({ mode: 'edit', nft, defaults })
   */
  render(input = null) {
    if (input && !(input instanceof Listing) && input.mode === 'edit') {
      this.renderEdit(input.nft, input.defaults || {});
      return;
    }

    this.mode = 'view';
    if (input) {
      this.summary = input;
    }
    const view = this.returnViewModel(this.summary || {});
    this.overlay.show(ListingDetailTemplate.viewTemplate(view));
    this.attachViewEvents();
    this.applyProductMedia();
  }

  renderEdit(nft, defaults = {}) {
    this.mode = 'edit';
    this.listing_busy = false;
    this.defaults = defaults;
    this.selectedNft = nft?.nft || nft;
    this.resetListingFromNft(this.selectedNft);

    const view = this.returnEditView(this.selectedNft);
    this.overlay.show(ListingDetailTemplate.editTemplate(view), () => {
      if (typeof this.defaults?.callback === 'function') {
        this.defaults.callback({ status: 'cancelled' });
      }
    });
    this.attachEditEvents();
    this.applyEditDefaults();
    void this.loadSellerCategories();
  }

  async loadSellerCategories() {
    const select = document.querySelector('.listing-detail.edit [data-field="category"]');
    if (!select) {
      return;
    }
    try {
      const { loadListingsPage } = require('../../shared/listing-pages');
      const result = await loadListingsPage(this.app, this.mod, {
        public_key: this.mod.publicKey || '',
        category: '',
        featured: false,
        offset: 0,
        page_size: 1
      });
      const categories = result.categories || [];
      const featuredLabel = String(result.featured_name || 'Featured')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;');
      const options = [
        `<option value="">${featuredLabel}</option>`,
        ...categories.map((category) => {
          const id = String(category.category_id || '');
          const name = String(category.name || id)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;');
          return `<option value="${id}">${name}</option>`;
        })
      ];
      select.innerHTML = options.join('');
      const current = String(this.listing?.category || '');
      select.value = [...select.options].some((option) => option.value === current) ? current : '';
      this.listing.category = select.value || '';
      select.addEventListener('change', () => {
        this.listing.category = select.value || '';
      });
    } catch (err) {
      console.warn('Store: listing categories failed', err?.message || err);
    }
  }

  attachViewEvents() {
    const root = document.querySelector('.listing-detail');
    if (!root) {
      return;
    }

    const mainImage = root.querySelector('.image');
    const blurImage = root.querySelector('.image-blur');
    root.querySelectorAll('.thumb').forEach((thumb) => {
      thumb.onclick = (e) => {
        e.preventDefault();
        const src = thumb.getAttribute('data-src');
        if (src) {
          this.setViewImage(src);
        }
        root.querySelectorAll('.thumb').forEach((n) => {
          n.classList.remove('active');
          n.setAttribute('aria-pressed', 'false');
        });
        thumb.classList.add('active');
        thumb.setAttribute('aria-pressed', 'true');
      };
    });

    if (blurImage) {
      blurImage.onerror = () => {
        blurImage.hidden = true;
      };
    }

    if (mainImage) {
      mainImage.onerror = () => {
        const summary = this.summary;
        const display = summary?.getMediaDisplayState?.() || {};
        if (display.innerHtml || display.loading) {
          return;
        }
        mainImage.onerror = null;
        if (!(summary instanceof Listing)) {
          return;
        }
        summary.enrichMedia(() => {
          if (this.overlay?.visible && this.mode === 'view' && this.summary === summary) {
            this.render(summary);
          }
        });
      };
    }

    const shareBtn = root.querySelector('[data-action="share"]');
    if (shareBtn) {
      shareBtn.onclick = async () => {
        const summary = this.summary;
        if (summary.listing_tx) {
          summary.loadListingTransaction();
        }
        const longUrl = `${window.location.origin}/${this.mod.slug}/${encodeURIComponent(summary.seller || '')}/${encodeURIComponent(summary.nft_id)}`;
        shareBtn.disabled = true;
        let url = longUrl;
        try {
          url = await this.mod.createShortLink(longUrl);
        } catch (err) {
          console.warn('Store: short link unavailable', err);
        } finally {
          shareBtn.disabled = false;
        }
        this.app.browser.handleShare({ title: String(summary.title || '').trim() || 'Untitled Item', url });
      };
    }

    this.bindQuantity(root);

    const buyBtn = root.querySelector('[data-action="buy"]');
    if (this.preview) {
      const checkout = root.querySelector('.checkout');
      if (checkout) {
        checkout.hidden = true;
      }
      if (buyBtn) {
        buyBtn.disabled = true;
      }
      return;
    }
    if (buyBtn) {
      buyBtn.onclick = async (e) => {
        e.preventDefault();
        const summary = this.summary;
        if (!(summary instanceof Listing)) {
          return;
        }

        const listingMeta = this.returnListingMeta(summary);
        const isRental = isStoreRentalListing(summary, listingMeta);
        const qtyInput = root.querySelector('#listing-qty');
        const max = Math.max(1, Number(qtyInput?.getAttribute('max')) || summary.quantity || summary.quantity_available || 1);
        let quantity = isRental ? 1 : Math.floor(Number(qtyInput?.value) || 1);
        if (!Number.isFinite(quantity) || quantity < 1) {
          quantity = 1;
        }
        if (quantity > max) {
          quantity = max;
        }
        const noteEl = root.querySelector('#listing-note');
        const note = noteEl ? String(noteEl.value || '').trim() : '';

        if (buyBtn.disabled) {
          return;
        }
        buyBtn.disabled = true;

        const ticker = String(summary.web3_ticker || '').trim().toUpperCase();
        const web3Payment = this.mod.main?.web3_payment;
        try {
          if (ticker && ticker !== 'SAITO' && web3Payment?.isWeb3Summary(summary)) {
            if (!this.mod.web3PaymentsEnabled?.()) {
              salert('Web3 payments are not enabled for this Store.');
              return;
            }
            await web3Payment.start(summary, quantity, { note });
            return;
          }
          await this.mod.main?.purchase_flow?.startPurchase(summary, quantity, { note });
        } finally {
          buyBtn.disabled = false;
        }
      };
    }
  }

  clampQuantity(value, max) {
    const limit = Math.max(1, Math.floor(Number(max) || 1));
    let qty = Math.floor(Number(value));
    if (!Number.isFinite(qty) || qty < 1) {
      qty = 1;
    }
    if (qty > limit) {
      qty = limit;
    }
    return { qty, max: limit };
  }

  returnMaxQuantity() {
    const nft = this.selectedNft;
    const raw = Number(nft?.getTotalAmount?.() || nft?.amount || this.max_quantity_total || 1);
    const max = Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 1;
    this.max_quantity_total = max;
    return max;
  }

  listingQuantityIsValid(raw, max) {
    const text = String(raw ?? '').trim();
    if (!/^\d+$/.test(text)) {
      return false;
    }
    const qty = Number(text);
    return qty >= 1 && qty <= max;
  }

  bindQuantity(root) {
    const input = root?.querySelector('#listing-qty');
    if (!input) {
      return;
    }
    const down = root.querySelector('[data-qty="down"]');
    const up = root.querySelector('[data-qty="up"]');
    const apply = (next) => {
      const { qty, max } = this.clampQuantity(next, input.getAttribute('max'));
      input.value = String(qty);
      input.setAttribute('max', String(max));
      if (down) {
        down.disabled = qty <= 1;
      }
      if (up) {
        up.disabled = qty >= max;
      }
    };
    down?.addEventListener('click', () => apply(Number(input.value) - 1));
    up?.addEventListener('click', () => apply(Number(input.value) + 1));
    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d]/g, '');
    });
    input.addEventListener('change', () => apply(input.value));
    apply(input.value || 1);
  }

  bindListingQuantity(root) {
    const input = root?.querySelector('#listing-available-qty');
    if (!input) {
      return;
    }
    const down = root.querySelector('.offer-available [data-qty="down"]');
    const up = root.querySelector('.offer-available [data-qty="up"]');
    const locked = this.defaults?.locked?.includes('quantity');
    const paint = (qtyText, max) => {
      input.setAttribute('max', String(max));
      const qty = Number(qtyText);
      const valid = this.listingQuantityIsValid(qtyText, max);
      if (down) {
        down.disabled = locked || !valid || qty <= 1;
      }
      if (up) {
        up.disabled = locked || !valid || qty >= max;
      }
      if (locked) {
        input.readOnly = true;
      }
      const submit = root.querySelector('[data-action="submit"]');
      if (submit && !this.listing_busy) {
        submit.disabled = !valid;
      }
    };
    const apply = (next, { refreshMax = false } = {}) => {
      const max = refreshMax ? this.returnMaxQuantity() : this.max_quantity_total;
      const { qty } = this.clampQuantity(next, max);
      input.value = String(qty);
      this.listing.quantity_total = qty;
      this.listing.quantity_available = qty;
      paint(input.value, max);
    };
    this.syncListingQuantity = () => apply(input.value, { refreshMax: true });
    this.refreshListingQuantity = () => {
      const max = this.returnMaxQuantity();
      paint(input.value, max);
    };
    down?.addEventListener('click', () => apply(Number(input.value) - 1, { refreshMax: true }));
    up?.addEventListener('click', () => apply(Number(input.value) + 1, { refreshMax: true }));
    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^\d]/g, '');
      const max = this.returnMaxQuantity();
      const entered = Number(input.value);
      if (input.value && Number.isFinite(entered) && entered > max) {
        apply(max, { refreshMax: true });
      } else {
        this.refreshListingQuantity();
      }
    });
    input.addEventListener('change', () => apply(input.value, { refreshMax: true }));
    apply(input.value || 1, { refreshMax: true });
  }

  attachEditEvents() {
    const root = document.querySelector('.listing-detail.edit:not(.rental-ready)');
    if (!root) {
      return;
    }

    const openFieldEdit = (field) => {
      if (this.defaults?.locked?.includes(field.lockKey || field.name)) {
        return;
      }

      this.field_edit.render({
        title: field.title,
        value: field.value,
        multiline: !!field.multiline,
        inputType: field.inputType || 'text',
        placeholder: field.placeholder || '',
        onSave: (raw) => {
          const result = field.parse(raw);
          if (result === false) {
            return false;
          }
          field.apply(result);
          return true;
        }
      });
    };

    root.querySelector('[data-edit="title"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      openFieldEdit({
        name: 'title',
        title: 'Edit Title',
        value: this.listing.title,
        placeholder: 'Listing title',
        parse: (raw) => {
          const next = String(raw || '').trim();
          return next || false;
        },
        apply: (next) => {
          this.listing.title = next;
          root.querySelector('[data-field="title"]').textContent = next;
        }
      });
    });

    root.querySelector('[data-edit="description"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      openFieldEdit({
        name: 'description',
        lockKey: 'description',
        title: 'Edit Description',
        value: this.listing.description,
        multiline: true,
        placeholder: 'Describe this listing',
        parse: (raw) => String(raw ?? '').trim(),
        apply: (next) => {
          this.listing.description = next;
          root.querySelector('[data-field="description"]').textContent =
            next || 'No description provided.';
        }
      });
    });

    root.querySelector('[data-edit="price"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      if (this.defaults?.locked?.includes('price')) {
        return;
      }
      requestStoreWeb3Tickers(this.app);
      const ticker = String(this.listing.web3_ticker || 'SAITO').trim().toUpperCase() || 'SAITO';
      this.field_edit.render({
        title: 'Edit Price',
        value: String(this.listing.price),
        inputType: 'text',
        placeholder: 'Price',
        tickers: returnStoreWeb3Tickers(this.app, ticker),
        ticker,
        onSave: (raw, selectedTicker) => {
          const cleaned = String(raw || '')
            .trim()
            .replace(/[^\d.]/g, '');
          if (!cleaned) {
            return false;
          }
          const nextTicker = String(selectedTicker || 'SAITO').trim().toUpperCase() || 'SAITO';
          this.listing.price = cleaned;
          this.listing.web3_ticker = nextTicker;
          this.listing.web3_amount = cleaned;
          const priceEl = root.querySelector('[data-field="price"]');
          if (priceEl) {
            priceEl.textContent = this.formatSaitoPriceDisplay(cleaned, nextTicker);
          }
          return true;
        }
      });
      const input = document.getElementById('saito-overlay-form-input');
      if (input) {
        input.setAttribute('inputmode', 'decimal');
        input.addEventListener('beforeinput', (ev) => {
          if (!ev.data || !String(ev.inputType || '').startsWith('insert')) {
            return;
          }
          if (/[^\d.]/.test(ev.data)) {
            ev.preventDefault();
            return;
          }
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? start;
          const next = input.value.slice(0, start) + ev.data + input.value.slice(end);
          const dot = next.indexOf('.');
          if (dot !== -1 && next.slice(dot + 1).includes('.')) {
            ev.preventDefault();
          }
        });
        input.addEventListener('input', () => {
          const prev = input.value;
          let cleaned = prev.replace(/[^\d.]/g, '');
          const dot = cleaned.indexOf('.');
          if (dot !== -1) {
            cleaned = cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
          }
          if (cleaned === prev) {
            return;
          }
          const pos = input.selectionStart;
          input.value = cleaned;
          if (typeof pos === 'number') {
            const nextPos = Math.max(0, pos - (prev.length - cleaned.length));
            input.setSelectionRange(nextPos, nextPos);
          }
        });
      }
    });

    this.bindListingQuantity(root);

    const submitBtn = root.querySelector('[data-action="submit"]');
    if (submitBtn) {
      submitBtn.onclick = async (e) => {
        e.preventDefault();
        await this.submitListing();
      };
    }
  }

  applyEditDefaults() {
    const root = document.querySelector('.listing-detail.edit');
    if (!root) {
      return;
    }

    if (this.defaults?.price) {
      this.listing.price = String(this.defaults.price);
      this.listing.web3_amount = String(this.defaults.price);
      const priceEl = root.querySelector('[data-field="price"]');
      if (priceEl) {
        priceEl.textContent = this.formatSaitoPriceDisplay(
          this.listing.price,
          this.listing.web3_ticker || 'SAITO'
        );
      }
      if (this.defaults.locked?.includes('price')) {
        const affordance = root.querySelector('[data-edit="price"]');
        if (affordance) {
          affordance.hidden = true;
        }
      }
    }

    if (this.defaults?.quantity) {
      let qty = parseInt(this.defaults.quantity, 10);
      if (!Number.isFinite(qty) || qty < 1) {
        qty = 1;
      }
      const max = this.returnMaxQuantity();
      if (qty > max) {
        qty = max;
      }
      this.listing.quantity_total = qty;
      this.listing.quantity_available = qty;
      const qtyEl = root.querySelector('#listing-available-qty');
      if (qtyEl) {
        qtyEl.value = String(qty);
      }
    }
    this.syncListingQuantity?.();

    if (this.defaults?.description) {
      this.listing.description = String(this.defaults.description);
    }
    if (isStoreShippableType(returnNftType(this.app, this.selectedNft))) {
      this.listing.description = withShippableInstruction(this.listing.description);
    }
    if (this.defaults?.description || isStoreShippableType(returnNftType(this.app, this.selectedNft))) {
      const descEl = root.querySelector('[data-field="description"]');
      if (descEl) {
        descEl.textContent = this.listing.description || 'No description provided.';
      }
      if (this.defaults.locked?.includes('description')) {
        const affordance = root.querySelector('[data-edit="description"]');
        if (affordance) {
          affordance.hidden = true;
        }
      }
    }
  }

  async submitListing() {
    if (this.listing_busy) {
      return;
    }

    const root = document.querySelector('.listing-detail.edit:not(.rental-ready)');
    const submitBtn = root?.querySelector('[data-action="submit"]');
    if (submitBtn?.disabled) {
      return;
    }

    const restore = () => {
      this.listing_busy = false;
      if (!submitBtn) {
        return;
      }
      submitBtn.removeAttribute('aria-busy');
      submitBtn.textContent = 'Submit Listing';
      const max = this.returnMaxQuantity();
      const raw = root?.querySelector('#listing-available-qty')?.value;
      submitBtn.disabled = !this.listingQuantityIsValid(raw, max);
    };

    this.listing_busy = true;
    if (this.overlay && this.overlay.visible === false) {
      restore();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.setAttribute('aria-busy', 'true');
      submitBtn.innerHTML =
        '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Preparing listing…';
    }
    await yieldForPaint();

    try {
      const max = this.returnMaxQuantity();
      const qtyInput = root?.querySelector('#listing-available-qty');
      const rawQty = qtyInput ? qtyInput.value : String(this.listing.quantity_total);
      if (!this.listingQuantityIsValid(rawQty, max)) {
        if (qtyInput) {
          qtyInput.setAttribute('max', String(max));
        }
        this.refreshListingQuantity?.();
        if (typeof salert === 'function') {
          salert(`Choose a quantity from 1 to ${max}.`);
        }
        restore();
        return;
      }
      const quantity = Number(rawQty);
      this.listing.quantity_total = quantity;
      this.listing.quantity_available = quantity;

      const ticker = String(this.listing.web3_ticker || 'SAITO').trim().toUpperCase() || 'SAITO';
      this.listing.web3_ticker = ticker;
      this.listing.web3_amount = String(this.listing.price || '').trim();
      const tx = await this.mod.createListAssetTransaction(this.selectedNft, this.listing);
      await this.app.network.propagateTransaction(tx);
      if (ticker !== 'SAITO' && markStoreWeb3Active(this.app)) {
        this.mod.main?.menu?.render?.();
      }

      if (typeof this.defaults?.callback === 'function') {
        this.defaults.callback({
          status: 'listed',
          tx: tx
        });
        this.defaults.callback = null;
      }

      this.beginListingProgress(tx);
      if (isAutoSubmitListings(this.app)) {
        scheduleSubmitAfterListingConfirmed(this.app, this.mod, tx.signature);
      }
    } catch (err) {
      console.error('Store: listing failed', err);
      restore();
      alert(err?.message || 'Listing failed');
    }
  }

  beginListingProgress(tx) {
    if (!this.mod.listing_lifecycle) {
      const ListingLifecycle = require('../listing-lifecycle');
      this.mod.listing_lifecycle = new ListingLifecycle(this.app, this.mod);
    }

    const entry = this.mod.listing_lifecycle.begin({
      nft: this.selectedNft,
      listing: this.listing,
      listingTx: tx,
      sellerPublicKey: this.mod.publicKey
    });

    // Close create-listing UI without treating it as cancel.
    this.overlay.close();

    const title = entry?.title || this.listing?.title || '';
    const safeTitle = String(title)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    const lead = safeTitle
      ? `Your listing for <strong>${safeTitle}</strong> has been broadcast to the Saito network.`
      : 'Your listing has been broadcast to the Saito network.';

    // Progress overlay first so the user never sees a silent close.
    this.mod.transaction_monitor.render({
      tx,
      title: 'Listing Submitted',
      lead,
      subtitle: '',
      successTitle: 'Listing Successful',
      successLead: 'You have successfully added an item to your Saito Store.',
      callback: (result) => {
        if (result?.status === 'cancelled') {
          const active = this.mod.listing_lifecycle?.returnActiveListing?.();
          if (active) {
            this.mod.listing_lifecycle.dismiss(active.id);
          }
        }
      }
    });

    // Switch Store underneath to the seller admin page (when the Store page is active).
    if (this.mod.main?.openStorefront && this.mod.publicKey) {
      Promise.resolve(
        this.mod.main.openStorefront(this.mod.publicKey, {
          celebrate: true,
          admin: true
        })
      ).catch((err) => {
        console.warn('Store: openStorefront after list failed', err?.message || err);
      });
    }
  }
}

module.exports = ListingDetailOverlay;
