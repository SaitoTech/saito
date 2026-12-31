const SaitoHeader = require('../../../../../lib/saito/ui/saito-header/saito-header');
const { identityTemplate, catalogLinksTemplate } = require('./header.template');

const STORE_STYLE_PROPERTIES = {
  primary: '--saito-primary',
  foreground: '--saito-foreground',
  background: '--saito-background',
  card: '--saito-card'
};
const STORE_STYLE_COLOUR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

const WORDMARK_VIEWBOX = '0 0 381 134';
const CUBE_VIEWBOX = '0 0 118 134';

const MENU_MANAGE = 'saito_header_menu_item_store_manage';
const MENU_MINE = 'saito_header_menu_item_store_mine';
const MENU_LIST = 'saito_header_menu_item_store_list';
const MENU_MODERATE = 'saito_header_menu_item_store_moderate';
const UTILITY_IDS = [MENU_MANAGE, MENU_MINE, MENU_LIST, MENU_MODERATE];

class StoreHeader extends SaitoHeader {
  constructor(app, mod) {
    super(app, mod);
    this.header_class = 'store';
    this.storeKey = '';
    this.catalogCategories = [];
    this.catalogActive = 'featured';
    this.featuredVisible = true;
    this.storeIdentity = { name: '', description: '', has_logo: false, logo_updated_at: 0, style: {} };
    this.searchBox = null;
    this.catalogNav = null;
  }

  async initialize(app) {
    await super.initialize(app);
    app.connection.on('registry-update-identifier', (publicKey) => {
      if (publicKey && publicKey === this.storeKey) {
        this.paintIdentity();
      }
    });
    app.connection.on('wallet-updated', () => {
      void this.mod.main?.menu?.refreshHasStore?.();
      this.syncOwnStoreBanner();
    });
    app.connection.on('store-profile-link-updated', () => {
      this.syncOwnStoreBanner();
    });
    app.connection.on('store-identity-updated', (entry) => {
      const key = String(entry?.public_key || '').trim();
      if (key === String(this.storeKey || '').trim()) {
        void this.refreshIdentity();
      }
    });
  }

  async render() {
    await super.render();
    this.paintIdentity();
    this.syncUtilityMenu();
    this.syncOwnStoreBanner();
  }

  resetHeaderLogo() {
    super.resetHeaderLogo();
    this.paintIdentity();
  }

  setStorefront(publicKey = '') {
    const key = String(publicKey || '').trim();
    const changed = key !== this.storeKey;
    this.storeKey = key;
    if (changed) {
      this.storeIdentity = { name: '', description: '', has_logo: false, logo_updated_at: 0, style: {} };
      this.applyStoreStyle({});
    }
    if (changed && this.searchBox) {
      this.searchBox.term = '';
      const input = this.catalogNav?.querySelector('[data-store-search-input]');
      if (input) {
        input.value = '';
      }
    }
    this.paintIdentity();
    this.paintCatalog();
    this.syncUtilityMenu();
    this.syncOwnStoreBanner();
  }

  setIdentity(identity = {}) {
    const style = {};
    for (const key of Object.keys(STORE_STYLE_PROPERTIES)) {
      const colour = String(identity?.style?.[key] == null ? '' : identity.style[key]).trim();
      if (STORE_STYLE_COLOUR.test(colour)) {
        style[key] = colour;
      }
    }
    this.storeIdentity = {
      name: String(identity?.name || '').trim(),
      description: String(identity?.description || '').trim(),
      has_logo: identity?.has_logo === true,
      logo_updated_at: Number(identity?.logo_updated_at || 0) || 0,
      style
    };
    this.applyStoreStyle(style);
    this.paintIdentity();
  }

  applyStoreStyle(style = {}) {
    const root = document.documentElement;
    if (!root) {
      return;
    }
    for (const [key, property] of Object.entries(STORE_STYLE_PROPERTIES)) {
      const colour = String(style?.[key] == null ? '' : style[key]).trim();
      if (STORE_STYLE_COLOUR.test(colour)) {
        root.style.setProperty(property, colour);
      } else {
        root.style.removeProperty(property);
      }
    }
  }

  async refreshIdentity() {
    const { loadStoreIdentity } = require('./listing-pages');
    try {
      const identity = await loadStoreIdentity(this.app, this.mod, {
        public_key: this.storeKey || '',
        scope: this.storeKey ? '' : 'main'
      });
      this.setIdentity({
        name: identity.name,
        description: identity.description,
        has_logo: String(identity.logo || '').startsWith('data:image/'),
        logo_updated_at: identity.updated_at,
        style: identity.style
      });
    } catch (err) {
      console.warn('Store: identity refresh failed', err?.message || err);
    }
  }

  logoUrl() {
    if (!this.storeIdentity?.has_logo) {
      return '';
    }
    const slug = this.mod.returnSlug?.() || 'store';
    const version = this.storeIdentity.logo_updated_at || Date.now();
    if (this.storeKey) {
      return `/${slug}/logo/${encodeURIComponent(this.storeKey)}?v=${version}`;
    }
    return `/${slug}/logo?v=${version}`;
  }

  setCatalog({ categories = [], active = this.catalogActive, featuredVisible } = {}) {
    this.catalogCategories = Array.isArray(categories) ? categories : [];
    if (featuredVisible != null) {
      this.featuredVisible = featuredVisible !== false && featuredVisible !== 0;
    }
    this.catalogActive = this.normalizeActive(active);
    this.paintCatalog();
  }

  setCatalogActive(view = '') {
    this.catalogActive = this.normalizeActive(view);
    const links = this.catalogNav?.querySelector('.store-catalog-links');
    if (!links || !links.childElementCount) {
      this.paintCatalog();
      return;
    }
    const homeOn = this.featuredVisible && (this.catalogActive === 'featured' || this.catalogActive === '');
    links.querySelectorAll('[data-nav]').forEach((button) => {
      const on =
        button.getAttribute('data-nav') === 'home'
          ? homeOn
          : button.getAttribute('data-category') === this.catalogActive;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-current', on ? 'page' : 'false');
    });
  }

  attachCatalog(selector = '') {
    const nav = selector ? document.querySelector(selector) : document.querySelector('.store-catalog-nav');
    if (!nav) {
      return;
    }
    if (!nav.querySelector('.store-catalog-links')) {
      nav.innerHTML =
        '<div class="store-catalog-links"></div><div class="store-search-slot" data-store-search></div>';
    }
    if (this.catalogNav !== nav) {
      this.catalogNav = nav;
      nav.addEventListener('click', (event) => this.onCatalogClick(event));
    }
    this.paintCatalog();
  }

  attachPublicChrome() {
    const create = document.querySelector('[data-create-store]');
    if (create && create.dataset.bound !== '1') {
      create.dataset.bound = '1';
      create.addEventListener('click', (event) => {
        event.preventDefault();
        this.mod.main?.openSell?.();
      });
    }
    const previewReturn = document.querySelector('[data-preview-return]');
    if (previewReturn && previewReturn.dataset.bound !== '1') {
      previewReturn.dataset.bound = '1';
      previewReturn.addEventListener('click', (event) => {
        event.preventDefault();
        this.openPreviewAdmin();
      });
    }
    this.syncOwnStoreBanner();
  }

  /**
   * The strip follows the logged-in wallet's store record (the Profile store
   * URL), never the storefront on screen and never a listing count.
   * A profile store URL shows Manage Store in the catalogue on public pages.
   * The administration page keeps the visit-storefront strip. No URL shows the
   * creation footer.
   */
  syncOwnStoreBanner() {
    const footer = document.querySelector('.store > .store-page-footer');
    const onModerate = !!document.querySelector('.saito-container .store.store-moderate');
    const onAdmin = !!document.querySelector('.saito-container .store.admin-store');
    const hasStore = Boolean(String(this.mod?.returnProfileStoreUrl?.() || '').trim());
    const showManage = !onAdmin && !onModerate && hasStore;
    const preview =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('preview') === 'true';
    const storeKey = String(this.storeKey || this.mod?.returnStorefrontKeyFromPath?.() || '').trim();
    const showPreview = preview && !onAdmin && !onModerate && Boolean(storeKey);
    if (footer) {
      footer.hidden = onAdmin || onModerate || (hasStore && !showPreview);
      footer.classList.toggle('is-preview', showPreview);
      const invitation = footer.querySelector('[data-store-invitation]');
      if (invitation) {
        invitation.hidden = hasStore;
      }
      const notice = footer.querySelector('[data-store-preview]');
      if (notice) {
        notice.hidden = !showPreview;
      }
      const previewReturn = footer.querySelector('[data-preview-return]');
      if (previewReturn) {
        previewReturn.setAttribute(
          'href',
          storeKey ? this.mod.returnAdminPath?.(storeKey) || '#' : '#'
        );
      }
    }
    this.syncManageLink(showManage);
    this.syncUtilityMenu();
  }

  syncManageLink(show = false) {
    const nav = this.catalogNav || document.querySelector('.store > .store-catalog-nav');
    if (!nav) {
      return;
    }
    let link = nav.querySelector('[data-manage-nav]');
    if (!link) {
      const slot = nav.querySelector('[data-store-search]');
      const markup = `<button type="button" class="store-nav-link store-manage-link" data-manage-nav hidden><i class="fa-solid fa-store" aria-hidden="true"></i><span>Manage Store</span></button>`;
      if (slot) {
        slot.insertAdjacentHTML('beforebegin', markup);
      } else {
        nav.insertAdjacentHTML('beforeend', markup);
      }
      link = nav.querySelector('[data-manage-nav]');
      link?.addEventListener('click', (event) => {
        event.preventDefault();
        this.openOwnAdmin();
      });
    }
    if (link) {
      link.hidden = !show;
    }
  }

  onCatalogClick(event) {
    const button = event.target.closest?.('[data-nav]');
    if (!button || !this.catalogNav?.contains(button)) {
      return;
    }
    const kind = button.getAttribute('data-nav');
    if (kind === 'home') {
      this.setCatalogActive('featured');
      this.openCatalog('', true);
      return;
    }
    if (kind === 'category') {
      const category = button.getAttribute('data-category') || '';
      this.setCatalogActive(category);
      this.openCatalog(category, false);
    }
  }

  openCatalog(category = '', featured = false) {
    if (this.storeKey) {
      this.mod.main?.openStorefront?.(this.storeKey, {
        category: featured ? '' : category,
        featured,
        admin: false
      });
      return;
    }
    if (featured) {
      this.mod.main?.onNavigate?.('featured', {});
      return;
    }
    this.mod.main?.onNavigate?.('', { category });
  }

  paintIdentity() {
    const header = document.getElementById('saito-header');
    if (!header) {
      return;
    }
    const seller = String(this.storeKey || '').trim();
    const identity = this.storeIdentity || {};
    const customName = String(identity.name || '').trim();
    const description = String(identity.description || '').trim();
    const showIdentity = Boolean(seller || customName || description || identity.has_logo);
    header.classList.toggle('store-seller', Boolean(seller) || showIdentity);
    const svg = header.querySelector('.saito-header-logo');
    const wrapper = header.querySelector('.saito-header-logo-wrapper');
    const logoUrl = this.logoUrl();
    header.querySelector('.store-header-logo-image')?.remove();
    if (svg) {
      svg.hidden = Boolean(logoUrl);
      svg.style.display = logoUrl ? 'none' : '';
      if (!logoUrl) {
        svg.setAttribute('viewBox', seller || showIdentity ? CUBE_VIEWBOX : WORDMARK_VIEWBOX);
      }
    }
    if (logoUrl && wrapper) {
      const image = document.createElement('img');
      image.className = 'store-header-logo-image';
      image.alt = customName || 'Store logo';
      image.src = logoUrl;
      image.addEventListener('error', () => {
        image.remove();
        if (svg) {
          svg.hidden = false;
          svg.style.display = '';
        }
      });
      wrapper.appendChild(image);
    }
    header.querySelector('.store-header-identity')?.remove();
    if (!showIdentity || !wrapper) {
      return;
    }
    wrapper.insertAdjacentHTML(
      'afterend',
      identityTemplate({
        name: customName || (seller ? this.returnSellerName(seller) : ''),
        description,
        publicKey: seller
      })
    );
  }

  paintCatalog() {
    const nav = this.catalogNav;
    if (!nav) {
      return;
    }
    let links = nav.querySelector('.store-catalog-links');
    let slot = nav.querySelector('[data-store-search]');
    if (!links || !slot) {
      nav.innerHTML =
        '<div class="store-catalog-links"></div><div class="store-search-slot" data-store-search></div>';
      links = nav.querySelector('.store-catalog-links');
      slot = nav.querySelector('[data-store-search]');
    }
    if (links) {
      links.innerHTML = catalogLinksTemplate({
        showHome: this.featuredVisible,
        categories: this.catalogCategories,
        active: this.catalogActive
      });
    }
    if (slot && this.searchBox) {
      this.searchBox.setPublicKey(this.storeKey || '');
      if (!slot.querySelector('[data-store-search-form]')) {
        this.searchBox.mount(slot);
      }
    }
  }

  returnSellerName(publicKey = '') {
    const key = String(publicKey || '').trim();
    const named = String(this.app.keychain?.returnUsername?.(key) || '').trim();
    if (named && named !== key) {
      return named;
    }
    if (!key) {
      return '';
    }
    return `Anon-${key.slice(0, 6)}`;
  }

  normalizeActive(view = '') {
    const next = String(view || '').trim();
    if (!next || next === 'featured') {
      return 'featured';
    }
    return next;
  }

  syncUtilityMenu() {
    const specs = this.utilityMenuSpecs();
    const wanted = new Set(specs.map((spec) => spec.id));
    UTILITY_IDS.forEach((id) => {
      if (wanted.has(id)) {
        return;
      }
      document.getElementById(id)?.remove();
      delete this.callbacks[id];
    });
    specs.forEach((spec) => {
      this.callbacks[spec.id] = spec.callback;
      if (document.getElementById(spec.id)) {
        return;
      }
      this.addMenuItem(
        {
          text: spec.text,
          icon: spec.icon,
          type: 'navigation'
        },
        spec.id
      );
      this.bindUtilityItem(spec.id);
    });
  }

  utilityMenuSpecs() {
    const ownKey = String(this.mod?.publicKey || '').trim();
    const storeKey = String(this.storeKey || '').trim();
    const ownStore = Boolean(ownKey && storeKey && storeKey === ownKey);
    const onMain = !storeKey;
    const profileStore = Boolean(String(this.mod?.returnProfileStoreUrl?.() || '').trim());
    const onAdmin = !!document.querySelector(
      '.saito-container .store.admin-store, .saito-container .store.store-moderate'
    );
    const showShortcut = profileStore && !onAdmin;
    const hasStore = Boolean(this.mod?.main?.menu?.has_store);
    const pending = Math.max(0, Number(this.mod?.listings_to_moderate) || 0);
    const specs = [];

    if (ownStore || showShortcut) {
      specs.push({
        id: MENU_MANAGE,
        text: 'Manage Store',
        icon: 'fa-solid fa-store',
        callback: () => this.openOwnAdmin()
      });
    } else if (onMain && hasStore) {
      specs.push({
        id: MENU_MINE,
        text: 'My Saito Store',
        icon: 'fa-solid fa-store',
        callback: () => this.openOwnAdmin()
      });
    } else if (onMain) {
      specs.push({
        id: MENU_LIST,
        text: 'List Item for Sale',
        icon: 'fa-solid fa-plus',
        callback: () => this.mod.main?.openSell?.()
      });
    }

    if (pending > 0) {
      specs.push({
        id: MENU_MODERATE,
        text: 'Moderate',
        icon: 'fa-solid fa-clipboard-check',
        callback: () => this.mod.main?.openModerate?.()
      });
    }

    return specs;
  }

  openOwnAdmin() {
    const key = String(this.mod?.publicKey || '').trim();
    if (!key) {
      return;
    }
    this.mod.main?.openStorefront?.(key, { admin: true });
  }

  openPreviewAdmin() {
    const storeKey = String(this.storeKey || this.mod?.returnStorefrontKeyFromPath?.() || '').trim();
    if (!storeKey) {
      return;
    }
    this.mod.main?.openStorefront?.(storeKey, { admin: true });
  }

  bindUtilityItem(id = '') {
    const item = document.getElementById(id);
    if (!item || item.dataset.storeBound === '1') {
      return;
    }
    item.dataset.storeBound = '1';
    item.addEventListener('click', (event) => {
      event.preventDefault();
      this.toggleMenu();
      const callback = this.callbacks[id];
      if (typeof callback === 'function') {
        callback(this.app, item.getAttribute('data-id'));
      }
    });
  }
}

module.exports = StoreHeader;
