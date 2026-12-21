const EmptyPanel = require('./empty-panel');
const AdminShippingTemplate = require('./shipping.template');
const AdminShippingTableTemplate = require('./shipping-table.template');
const { loadListingsPage } = require('../shared/listing-pages');
const { DEFAULT_PAGE_SIZE, isStoreShippableType } = require('../../categories');

const EMPTY_MESSAGE = 'You have no orders that require shipping.';

function listingNftType(app, listing = {}) {
  const fromNft =
    (typeof listing?.nft?.returnType === 'function' ? listing.nft.returnType() : '') ||
    listing?.nft?.nft_type ||
    '';
  if (fromNft) {
    return fromNft;
  }
  try {
    const slip = JSON.parse(listing.utxo_slip3 || '');
    const key = String(slip?.utxoKey || slip?.utxo_key || '').trim();
    return key ? app?.wallet?.extractNFTType?.(key) || '' : '';
  } catch (err) {
    return '';
  }
}

class AdminShipping {
  constructor(app, mod, container = '') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.orders = [];
    this.loading = false;
    this.loadFailed = false;
    this.loadToken = 0;
    this.empty = new EmptyPanel(app, mod, {
      title: '',
      body: EMPTY_MESSAGE,
      actionLabel: '',
      onAction: null
    });
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }
    if (!this.container) {
      return;
    }

    this.app.browser.replaceElementContentBySelector(
      AdminShippingTemplate({ loading: this.loading }),
      this.container
    );
    if (this.loading) {
      return;
    }
    this.renderResults();
  }

  async show() {
    await this.load();
  }

  async decryptNotes(orders = []) {
    let private_key = '';
    try {
      private_key = await this.app.wallet.getPrivateKey();
    } catch (err) {
      console.warn('Store: seller private key unavailable for shipping note', err?.message || err);
    }

    for (const order of orders) {
      order.address = '';
      const ciphertext = String(order.note || '').trim();
      const buyer = String(order.buyer || '').trim();
      if (!ciphertext || !buyer || !private_key) {
        continue;
      }
      try {
        const shared_secret = this.app.crypto.generateSharedSecret(private_key, buyer);
        if (!ciphertext.startsWith('ST1:')) {
          throw new Error('missing ST1 prefix');
        }
        const plain = Buffer.from(
          this.app.crypto.decrypt(
            Buffer.from(shared_secret, 'hex'),
            Buffer.from(ciphertext.slice(4), 'base64')
          )
        ).toString('utf8');
        if (plain) {
          order.address = plain;
        }
      } catch (err) {
        console.warn('Store: shipping address decrypt failed', err?.message || err);
      }
    }
  }

  async load() {
    const seller = String(this.mod.publicKey || '').trim();
    const token = ++this.loadToken;
    this.loading = true;
    this.loadFailed = false;
    this.orders = [];
    this.render();

    if (!seller) {
      this.loading = false;
      this.render();
      return;
    }

    try {
      const orders = [];
      let page = 1;
      let hasNext = true;
      while (hasNext && page <= 20) {
        const result = await loadListingsPage(this.app, this.mod, {
          public_key: seller,
          category: '',
          offset: (page - 1) * DEFAULT_PAGE_SIZE,
          page_size: DEFAULT_PAGE_SIZE,
          status: 'sold'
        });
        if (token !== this.loadToken) {
          return;
        }
        for (const listing of result.listings || []) {
          if (!isStoreShippableType(listingNftType(this.app, listing))) {
            continue;
          }
          orders.push({
            reference: listing.listing_signature || listing.signature || '',
            title: listing.title || '',
            quantity: listing.quantity_sold || listing.quantity_total || 0,
            sold_at: listing.sold_at || 0,
            buyer: listing.buyer || '',
            note: listing.note || ''
          });
        }
        hasNext = !!result.pagination?.has_next;
        page += 1;
      }
      await this.decryptNotes(orders);
      if (token !== this.loadToken) {
        return;
      }
      this.orders = orders;
    } catch (err) {
      console.warn('Store: shipping orders failed', err?.message || err);
      if (token !== this.loadToken) {
        return;
      }
      this.orders = [];
      this.loadFailed = true;
    }

    this.loading = false;
    this.render();
  }

  renderResults() {
    const status = document.querySelector(`${this.container} [data-shipping-status]`);
    const host = document.querySelector(`${this.container} [data-listings-table]`);
    if (!host) {
      return;
    }
    if (status) {
      status.hidden = true;
      status.innerHTML = '';
    }
    if (this.loadFailed) {
      host.innerHTML = '<p class="empty">Unable to load shipping orders.</p>';
      return;
    }
    if (!this.orders.length) {
      host.innerHTML = '<div class="storefront-empty"></div>';
      this.empty.render(`${this.container} .storefront-empty`);
      return;
    }
    host.innerHTML = AdminShippingTableTemplate({ orders: this.orders });
  }
}

module.exports = AdminShipping;
