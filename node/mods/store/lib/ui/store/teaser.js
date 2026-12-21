const TeaserTemplate = require('./teaser.template');
const { framedImageHtml } = require('../shared/framed-media');
const { Listing, DREAMSCAPE_PLACEHOLDER } = require('../../listings');

function summaryBucketKey(nft_id = '', price = 0) {
  return `${nft_id}:${Number(price)}`;
}

function escapeAttr(value = '') {
  return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function cssEscape(value = '') {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(String(value));
  }
  return String(value).replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
}

function listingTeaserIdentity(summary) {
  if (summary?.listing_signature) {
    return {
      attr: 'data-listing-signature',
      value: String(summary.listing_signature)
    };
  }
  return {
    attr: 'data-listing-bucket',
    value: summaryBucketKey(summary?.nft_id, summary?.price)
  };
}

function listingTeaserDataAttrs(summary) {
  const { attr, value } = listingTeaserIdentity(summary);
  if (!value) {
    return '';
  }
  return `${attr}="${escapeAttr(value)}"`;
}

function listingTeaserSelector(summary) {
  const { attr, value } = listingTeaserIdentity(summary);
  if (!value) {
    return '';
  }
  return `.teaser[${attr}="${cssEscape(value)}"]`;
}

class Teaser {
  constructor(app, mod, summary = null, container = '') {
    this.app = app;
    this.mod = mod;
    this.summary = summary;
    this.container = container;
  }

  static displayPrice(summary = {}) {
    const ticker = String(summary.web3_ticker || '').trim().toUpperCase();
    const amount = String(summary.web3_amount || '').trim();
    if (ticker && ticker !== 'SAITO' && amount) {
      return `${amount} ${ticker}`;
    }
    try {
      const nolan = BigInt(summary.price ?? 0);
      if (nolan > 0n && summary.app?.wallet?.convertNolanToSaito) {
        return `${summary.app.wallet.convertNolanToSaito(nolan)} SAITO`;
      }
      if (nolan > 0n) {
        return String(nolan);
      }
    } catch (err) {
      // Non-integral / unexpected price values should not blank the card.
    }
    const raw = summary.price;
    if (raw != null && raw !== '' && Number(raw) !== 0) {
      return String(raw);
    }
    return '';
  }

  static formatListingPrice(value) {
    const raw = String(value ?? '').trim();
    if (!raw) {
      return '';
    }
    const numeric = raw.replace(/SAITO/gi, '').replace(/,/g, '').trim();
    if (!numeric || !Number.isFinite(Number(numeric))) {
      return /[a-zA-Z]/.test(raw) ? raw : `${raw} SAITO`;
    }
    return `${Number(numeric).toLocaleString('en-US', { maximumFractionDigits: 8 })} SAITO`;
  }

  /** All mounted teaser instances for this listing (browse + storefront, etc.). */
  static returnTeaserCards(summary) {
    const selector = listingTeaserSelector(summary);
    if (!selector || typeof document === 'undefined') {
      return [];
    }
    return Array.from(document.querySelectorAll(selector));
  }

  static setMediaLoading(app, summary, loading = false) {
    for (const card of Teaser.returnTeaserCards(summary)) {
      const media = card.querySelector('.media');
      if (media) {
        media.classList.toggle('loading', loading);
      }
    }
  }

  static updateMedia(app, summary) {
    if (!(summary instanceof Listing) || !summary.nft_id) {
      return;
    }

    Teaser.applyMediaDisplay(app, summary, summary.getMediaDisplayState());
    Teaser.applyInfoDisplay(summary);
  }

  static applyInfoDisplay(summary) {
    if (!(summary instanceof Listing)) {
      return;
    }

    const cards = Teaser.returnTeaserCards(summary);
    if (!cards.length) {
      return;
    }

    if (summary.listing_tx) {
      summary.loadListingTransaction();
    }

    const title = String(summary.title || '').trim() || 'Untitled Item';
    const description = String(summary.description || '').trim();
    const price = Teaser.formatListingPrice(Teaser.displayPrice(summary));

    for (const card of cards) {
      const titleEl = card.querySelector('.title');
      if (titleEl) {
        titleEl.textContent = title;
      }

      const descriptionEl = card.querySelector('.description');
      if (descriptionEl) {
        descriptionEl.textContent = description;
      }

      const priceEl = card.querySelector('.info .price');
      if (priceEl) {
        priceEl.textContent = price;
      }
    }
  }

  static mountFramedImages(media, url, alt = '') {
    if (!media) {
      return;
    }
    media.classList.add('framed-media');
    let blur = media.querySelector(':scope > .image-blur');
    let image = media.querySelector(':scope > .image');
    if (!blur) {
      blur = document.createElement('img');
      blur.className = 'image-blur';
      blur.alt = '';
      blur.setAttribute('aria-hidden', 'true');
      media.insertBefore(blur, media.firstChild);
    }
    if (!image) {
      image = document.createElement('img');
      image.className = 'image';
      blur.insertAdjacentElement('afterend', image);
    }
    image.alt = alt || '';
    blur.hidden = false;
    image.hidden = false;
    blur.style.display = '';
    image.style.display = '';
    if (blur.getAttribute('src') !== url) {
      blur.setAttribute('src', url);
    }
    if (image.getAttribute('src') !== url) {
      image.setAttribute('src', url);
    }
  }

  static applyMediaToElement(app, media, display = {}, placeholder = DREAMSCAPE_PLACEHOLDER) {
    if (!media) {
      return;
    }

    media.classList.add('framed-media');
    media.classList.toggle('loading', !!display.loading);
    if (display.loading) {
      return;
    }

    media.classList.remove('loading');
    media.querySelector('.loader')?.remove();
    media.classList.remove('placeholder', 'has-image', 'has-media-content');
    media.style.background = '';

    const images = media.querySelectorAll(':scope > .image, :scope > .image-blur');
    let content = media.querySelector(':scope > .media-content');
    if (display.innerHtml) {
      images.forEach((img) => {
        img.hidden = true;
      });
      if (!content) {
        content = document.createElement('div');
        content.className = 'media-content';
        media.appendChild(content);
      }
      content.innerHTML = display.innerHtml;
      media.classList.add('has-media-content');
      return;
    }

    if (content) {
      content.remove();
    }

    const bg = display.backgroundImage;
    const url = bg && app?.browser?.isSafeMediaUrl?.(bg) ? bg : placeholder;
    const usingPlaceholder = url === placeholder;
    media.classList.add(usingPlaceholder ? 'placeholder' : 'has-image');
    Teaser.mountFramedImages(media, url, '');
    Teaser.bindImageFallback(media, url, placeholder);
  }

  static bindImageFallback(media, url, placeholder) {
    const image = media.querySelector(':scope > .image');
    const blur = media.querySelector(':scope > .image-blur');
    if (!image) {
      return;
    }
    const expected = String(url || '');
    media.dataset.mediaUrl = expected;
    image.onerror = () => {
      if (media.dataset.mediaUrl !== expected) {
        return;
      }
      image.onerror = null;
      if (expected === placeholder) {
        if (blur) {
          blur.hidden = true;
        }
        return;
      }
      media.classList.remove('has-image');
      media.classList.add('placeholder');
      Teaser.mountFramedImages(media, placeholder, '');
      Teaser.bindImageFallback(media, placeholder, placeholder);
    };
    if (blur) {
      blur.onerror = () => {
        blur.hidden = true;
      };
    }
  }

  static applyMediaDisplay(app, summary, display = {}) {
    const placeholder =
      typeof summary?.getPlaceholderImage === 'function'
        ? summary.getPlaceholderImage()
        : DREAMSCAPE_PLACEHOLDER;
    for (const card of Teaser.returnTeaserCards(summary)) {
      Teaser.applyMediaToElement(app, card.querySelector('.media'), display, placeholder);
    }
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }

    if (!this.container || !(this.summary instanceof Listing)) {
      return;
    }

    if (this.summary.listing_tx) {
      this.summary.loadListingTransaction();
    }
    const display = this.summary.getMediaDisplayState();
    const image = this.summary.image
      ? this.summary.getImage()
      : this.summary.getPlaceholderImage();
    const mediaClass = this.returnMediaClass(image, display);
    const mediaHtml = this.returnMediaHtml(image, display);
    const showLoading = !!display.loading;
    const price = Teaser.formatListingPrice(Teaser.displayPrice(this.summary));
    const templateData = {
      title: String(this.summary.title || '').trim() || 'Untitled Item',
      description: String(this.summary.description || '').trim(),
      price,
      featured: this.summary.featured === true || this.summary.is_featured === true,
      show_buy_now: this.summary.show_buy_now ?? this.summary.can_buy ?? this.summary.badge ?? false
    };

    this.app.browser.addElementToSelector(
      TeaserTemplate(
        templateData,
        listingTeaserDataAttrs(this.summary),
        mediaClass,
        mediaHtml,
        showLoading
      ),
      this.container
    );

    if (!display.loading) {
      Teaser.applyMediaDisplay(this.app, this.summary, display);
    }

    this.attachEvents();
    this.beginMediaEnrichment();
  }

  beginMediaEnrichment() {
    if (!this.summary.getMediaDisplayState().loading || this.summary._media_enriched) {
      return;
    }

    Teaser.setMediaLoading(this.app, this.summary, true);
    this.summary.enrichMedia(() => {
      Teaser.updateMedia(this.app, this.summary);
    });
  }

  returnMediaClass(image = '', display = {}) {
    if (display.backgroundImage || display.innerHtml) {
      return display.backgroundImage ? 'has-image' : 'has-media-content';
    }
    if (!image) {
      return 'placeholder';
    }
    return 'has-image';
  }

  returnMediaHtml(image = '', display = {}) {
    if (display.innerHtml || display.loading) {
      return '';
    }
    const fallback = this.summary.getPlaceholderImage?.() || DREAMSCAPE_PLACEHOLDER;
    const raw = display.backgroundImage || image || fallback;
    const url = this.app.browser.isSafeMediaUrl(raw) ? raw : fallback;
    const alt = String(this.summary.title || '').trim() || 'Listing image';
    return framedImageHtml(this.escapeHtml(url), this.escapeHtml(alt));
  }

  escapeHtml(value = '') {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  attachEvents() {
    const root = this.container ? document.querySelector(this.container) : null;
    if (!root) {
      return;
    }

    const selector = listingTeaserSelector(this.summary);
    if (!selector) {
      return;
    }

    const cards = root.querySelectorAll(selector);
    const teaserCard = cards[cards.length - 1];
    if (!teaserCard) {
      return;
    }

    const open = (e) => {
      e.preventDefault();
      const detail = this.mod.main?.listing_detail || this.mod.main?.product_overlay;
      detail?.open?.(this.summary);
    };

    teaserCard.onclick = open;
    teaserCard.onkeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        open(e);
      }
    };
  }
}

module.exports = Teaser;
module.exports.summaryBucketKey = summaryBucketKey;
module.exports.listingTeaserIdentity = listingTeaserIdentity;
module.exports.listingTeaserDataAttrs = listingTeaserDataAttrs;
module.exports.listingTeaserSelector = listingTeaserSelector;
