const MainTemplate = require('./main.template');
const Menu = require('../shared/menu');
const Manager = require('./manager');
const NftPickerOverlay = require('./overlays/nft-picker');
const ListingChoiceOverlay = require('./overlays/listing-choice');
const PrepareStoreOverlay = require('./overlays/prepare-store');
const ListingDetailOverlay = require('./overlays/listing-detail');
const ListingInspectOverlay = require('../admin/overlays/listing-inspect');
const RentalListingOverlay = require('./overlays/rental-listing');
const PurchaseOverlay = require('./overlays/purchase');
const Web3PaymentOverlay = require('./overlays/web3-payment');
const AdminSettings = require('../admin/settings');
const SearchBox = require('./searchbox');
const SearchView = require('./search');
const PurchaseLifecycle = require('./purchase-lifecycle');
const ListingLifecycle = require('./listing-lifecycle');
const { normalizeListingMode, isSellableNftType } = require('../../categories');
const { requestStoreWeb3Tickers } = require('../shared/overlays/listing-field-edit');

class Main {
  constructor(app, mod, container = '.saito-container') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    /** @type {'marketplace' | 'user-store' | 'admin'} */
    this.composition = 'marketplace';

    if (!this.mod.purchase_lifecycle) {
      this.mod.purchase_lifecycle = new PurchaseLifecycle(app, mod);
    }
    if (!this.mod.listing_lifecycle) {
      this.mod.listing_lifecycle = new ListingLifecycle(app, mod);
    }

    this.menu = new Menu(app, mod, '', {
      onNavigate: (view, opts) => this.onNavigate(view, opts),
      onSell: () => this.openSell(),
      onSettings: () => this.openSettings()
    });
    this.searchView = new SearchView(app, mod, '', {
      onPage: (offset) => this.activeSearch?.search(offset)
    });
    this.activeSearch = null;
    this.searchBox = new SearchBox(app, mod, {
      publicKey: '',
      onResults: (result) => this.showSearch(this.searchBox, result),
      onClear: () => this.clearSearch()
    });
    if (this.mod.header) {
      this.mod.header.searchBox = this.searchBox;
    }
    this.manager = new Manager(app, mod, '', {
      onSell: () => this.openSell()
    });
    this.nft_picker = null;
    this.listing_choice = null;
    this.create_nft_overlay = null;
    this.prepare_store = null;
    this.listing_detail = null;
    this.listing_inspect = null;
    this.purchase_overlay = null;
    this.settings = null;

    // Compatibility aliases for existing callers (store.respondTo, teaser, detail buy).
    this.product_overlay = null;
    this.listing_overlay = null;
    this.purchase_flow = null;
    this.creation_for_key = '';
    this.creation_offered_for = '';
    this.creation_dismissed_for = '';

    this.app.connection.on('store-render-listings', () => {
      this.manager.reloadBrowsePage();
    });

    if (this.app.BROWSER && typeof window !== 'undefined') {
      window.addEventListener('popstate', () => this.onPathChange());
    }
  }

  showSearch(box, result) {
    this.activeSearch = box;
    this.manager.show('search');
    this.searchView.show(result);
  }

  clearSearch() {
    this.manager.show(this.composition === 'user-store' ? 'storefront' : 'browse');
  }

  storeRoot() {
    return document.querySelector(`${this.container} .store`);
  }

  /**
   * Public storefronts share one header catalogue row.
   * Admin keeps the dashboard menu and hides that row.
   */
  setComposition(mode = 'marketplace', publicKey = '') {
    const next = mode === 'user-store' ? 'user-store' : mode === 'admin' ? 'admin' : 'marketplace';
    this.composition = next;

    const store = this.storeRoot();
    if (store) {
      store.classList.toggle('user-store', next === 'user-store');
      store.classList.toggle('admin-store', next === 'admin');
      store.classList.remove('store-moderate');
    }

    const sellerKey =
      next === 'marketplace' ? '' : String(publicKey || this.mod.publicKey || '').trim();
    this.mod.header?.setStorefront(sellerKey);

    if (next === 'admin') {
      this.menu.setMode('dashboard', {
        dashboardView: this.menu.dashboardView || 'store-admin'
      });
      this.mod.header?.syncOwnStoreBanner?.();
      void this.mod.header?.refreshIdentity?.();
      return;
    }

    this.menu.mode = 'browse';
    this.mod.header?.paintCatalog?.();
    this.mod.header?.syncOwnStoreBanner?.();
  }

  onPathChange() {
    const route = this.mod.returnStoreRouteFromPath?.() || {
      publicKey: '',
      admin: false,
      moderate: false,
      category: ''
    };
    if (route.moderate) {
      void this.openModerate({ updateUrl: false });
      return;
    }
    if (route.publicKey) {
      this.openStorefront(route.publicKey, {
        updateUrl: false,
        admin: !!route.admin,
        category: route.category,
        featured: !!route.featured && !route.category && !route.admin
      });
      return;
    }
    const featured = !!route.featured && !route.category;
    this.setComposition('marketplace');
    this.menu.setActive(route.category || (featured ? 'featured' : ''));
    this.manager.show('browse');
    this.loadBrowsePage({ category: route.category || '', featured, page: 1 });
  }

  async initialize() {
    this.nft_picker = new NftPickerOverlay(this.app, this.mod);
    this.listing_choice = new ListingChoiceOverlay(this.app, this.mod);
    this.prepare_store = new PrepareStoreOverlay(this.app, this.mod);
    this.listing_detail = new ListingDetailOverlay(this.app, this.mod);
    this.listing_inspect = new ListingInspectOverlay(this.app, this.mod);
    this.rental_listing = new RentalListingOverlay(this.app, this.mod);
    this.purchase_overlay = new PurchaseOverlay(this.app, this.mod);
    this.web3_payment = new Web3PaymentOverlay(this.app, this.mod);
    this.settings = new AdminSettings(this.app, this.mod, {
      scope: '',
      context: 'merchant'
    });

    this.listing_choice.onDigital = (defaults) => {
      this.startDigitalListing(defaults || {});
    };
    this.listing_choice.onPhysical = (defaults) => {
      this.startPhysicalListing(defaults || {});
    };
    this.listing_choice.onResale = (defaults) => {
      this.nft_picker.render(defaults || {});
    };
    this.nft_picker.onSelect = (nft, defaults) => {
      if (normalizeListingMode(defaults?.listing_mode) === 'rent') {
        this.rental_listing.render({ source_nft: nft, defaults });
        return;
      }
      this.listing_detail.render({ mode: 'edit', nft, defaults });
    };
    this.listing_detail.onBack = (defaults) => {
      this.nft_picker.render(defaults || {});
    };
    this.rental_listing.onBack = (defaults) => {
      this.nft_picker.render({ ...(defaults || {}), listing_mode: 'rent' });
    };

    this.product_overlay = this.listing_detail;
    this.purchase_flow = this.purchase_overlay;
    this.listing_overlay = {
      render: (defaults = {}) => this.openSell(defaults)
    };
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }

    const root = document.querySelector(this.container);
    if (root) {
      root.classList.add('store-container');
    }

    this.app.browser.replaceElementContentBySelector(MainTemplate(), this.container);

    this.menu.container = `${this.container} .store > .menu`;
    if (this.mod.header) {
      this.mod.header.searchBox = this.searchBox;
      this.mod.header.attachCatalog(`${this.container} .store > .store-catalog-nav`);
      this.mod.header.attachPublicChrome();
    }
    if (this.menu.mode === 'dashboard') {
      this.menu.render();
    }
    this.manager.render(`${this.container} .store > .main-column > .manager`);
    this.searchView.render(`${this.container} .store [data-panel="search"]`);
  }

  onNavigate(view = '', opts = {}) {
    this.closeSettings();

    if (view === 'my-store' || view === 'store-admin') {
      this.openStorefront(this.mod.publicKey, { admin: true });
      return;
    }

    if (view === 'view-store') {
      this.openStorefront(this.mod.publicKey, { admin: false, preview: true });
      return;
    }

    if (view === 'active') {
      this.openStorefront(this.mod.publicKey, {
        updateUrl: true,
        celebrate: false,
        admin: true,
        dashboardView: 'active'
      });
      return;
    }

    if (view === 'sold') {
      this.openSales();
      return;
    }

    if (view === 'analytics') {
      this.openAnalytics();
      return;
    }

    if (view === 'withdrawals') {
      this.openWithdrawals();
      return;
    }

    if (view === 'shipping') {
      this.openShipping();
      return;
    }

    if (view === 'moderation') {
      void this.openModerate();
      return;
    }

    if (view === 'featured') {
      this.setComposition('marketplace');
      this.menu.setActive('featured');
      this.manager.show('browse');
      this.setBrowseUrl({ featured: true });
      this.loadBrowsePage({ category: '', featured: true, page: 1, scroll: true });
      return;
    }

    // Category browse (data-category from menu items).
    if (Object.prototype.hasOwnProperty.call(opts, 'category') && opts.category) {
      const category = String(opts.category || '');
      this.setComposition('marketplace');
      this.menu.setActive(category);
      this.manager.show('browse');
      this.setBrowseUrl({ category });
      this.loadBrowsePage({
        category,
        featured: false,
        page: 1,
        scroll: true
      });
    }
  }

  loadBrowsePage({ category = '', page = 1, scroll = false, featured = false } = {}) {
    return this.manager.loadBrowsePage({ category, page, scroll, featured });
  }

  /**
   * Open a public creator storefront, or the owner's administration page.
   * /store/<pk> is the public storefront for every visitor, including the owner.
   * Administration is entered through Manage Store or /store/<pk>/admin.
   */
  async openStorefront(
    publicKey = '',
    {
      updateUrl = true,
      celebrate = false,
      dashboardView = 'store-admin',
      admin = false,
      category = '',
      featured,
      skipStoreCreation = false,
      preview = false
    } = {}
  ) {
    const key = String(publicKey || this.mod.publicKey || '').trim();
    if (!key) {
      return;
    }

    const isOwn = !!this.mod.publicKey && key === this.mod.publicKey;
    let offerCreation = false;

    if (isOwn && this.creation_for_key !== key) {
      this.creation_for_key = key;
      this.creation_offered_for = '';
      this.creation_dismissed_for = '';
    }

    if (admin) {
      if (isOwn) {
        const exists = await this.ownStoreRecordExists();
        offerCreation = exists === false;
        const view = celebrate
          ? 'store-admin'
          : ['store-admin', 'active'].includes(dashboardView)
            ? dashboardView
            : 'store-admin';
        this.menu.dashboardView = view;
        this.setComposition('admin');
        if (celebrate) {
          this.manager.adminHome.armSuccessBanner();
        }
        if (view === 'active') {
          await this.manager.showAdminListings(key);
        } else {
          await this.manager.showAdminHome(key);
        }
      } else {
        this.setComposition('marketplace');
        await this.manager.showAdminHome(key, { denied: true });
      }

      if (updateUrl || offerCreation) {
        this.setAdminUrl(key);
      }
      this.mod.header?.syncOwnStoreBanner?.();
      if (offerCreation && !skipStoreCreation) {
        this.maybeOfferStoreCreation(key);
      }
      return;
    }

    const showFeatured = featured !== false && (!category || featured === true);
    this.setComposition('user-store', key);
    this.mod.header?.setCatalogActive?.(showFeatured ? 'featured' : category);
    await this.manager.showStorefront(key, {
      category: showFeatured ? '' : category,
      featured: showFeatured
    });

    if (updateUrl) {
      this.setStorefrontUrl(key, showFeatured ? '' : category, { preview });
    }
    this.mod.header?.syncOwnStoreBanner?.();
  }

  /**
   * The store record is the profile store URL published by creation, or any
   * listing already saved for this key. An initialized store with no listings
   * still counts. Unknown checks do not count as absence.
   */
  async ownStoreRecordExists() {
    const key = String(this.mod.publicKey || '').trim();
    if (!key) {
      return null;
    }
    if (String(this.mod.returnProfileStoreUrl?.() || '').trim()) {
      return true;
    }
    const menu = this.menu;
    if (menu?.has_store && (!menu.checked_key || menu.checked_key === key)) {
      return true;
    }
    const storefront = this.manager?.storefront;
    if (
      storefront?.inventoryLoaded &&
      storefront.publicKey === key &&
      (storefront.activeSummaries?.length || 0) > 0
    ) {
      return true;
    }
    const listings = this.manager?.adminListings;
    if (
      listings?.inventoryLoaded &&
      listings.publicKey === key &&
      (listings.activeSummaries?.length || 0) > 0
    ) {
      return true;
    }
    if (menu?.store_check_done && menu.checked_key === key && !menu.has_store) {
      return false;
    }
    if (!this.mod.store_public_key) {
      return null;
    }

    try {
      const { loadListingsPage } = require('../shared/listing-pages');
      const result = await loadListingsPage(this.app, this.mod, {
        public_key: key,
        category: '',
        offset: 0,
        page_size: 1
      });
      if (String(this.mod.returnProfileStoreUrl?.() || '').trim()) {
        return true;
      }
      const total = Number(result?.pagination?.total ?? result?.listings?.length ?? 0);
      return total > 0;
    } catch (err) {
      console.warn('Store: existence check failed', err?.message || err);
      return null;
    }
  }

  /**
   * Open preparation on the administration page. Closing the completion
   * overlay leaves the user there, not on the public storefront.
   */
  openStoreCreation(defaults = {}) {
    if (!this.prepare_store || this.prepare_store.overlay?.visible) {
      return;
    }
    const key = String(this.mod.publicKey || '').trim();
    this.prepare_store.onDismiss = () => {
      this.creation_dismissed_for = key;
    };

    const present = () => {
      this.prepare_store.render(defaults || {});
    };
    const onAdmin = !!document.querySelector('.store.admin-store');
    if (!onAdmin && key) {
      this.menu.dashboardView = 'store-admin';
      this.setComposition('admin');
      this.setAdminUrl(key);
      void this.manager.showAdminHome(key);
    }
    present();
  }

  /**
   * Empty-storefront owner link: initialize through the existing Profile
   * store URL publication when needed, then open Manage Store. Do not show
   * the first-run preparation overlay.
   */
  async openOwnStoreFromEmptyState() {
    const key = String(this.mod.publicKey || '').trim();
    if (!key) {
      return;
    }
    await this.initializeOwnStoreIfNeeded();
    await this.openStorefront(key, { admin: true, skipStoreCreation: true });
  }

  async initializeOwnStoreIfNeeded() {
    const exists = await this.ownStoreRecordExists();
    if (exists !== false) {
      return;
    }
    try {
      if (typeof this.prepare_store?.publishStorefrontLink === 'function') {
        await this.prepare_store.publishStorefrontLink();
      }
    } catch (err) {
      console.warn('Store: store initialization failed', err?.message || err);
    }
  }

  maybeOfferStoreCreation(key = '') {
    const own = String(key || '').trim();
    if (!own || own !== String(this.mod.publicKey || '').trim()) {
      return;
    }
    if (this.creation_dismissed_for === own || this.creation_offered_for === own) {
      return;
    }
    if (this.prepare_store?.overlay?.visible) {
      return;
    }
    this.creation_offered_for = own;
    this.openStoreCreation();
  }

  openSales() {
    this.menu.dashboardView = 'sold';
    this.setComposition('admin');
    this.manager.showSales();
    if (this.mod.publicKey) {
      this.setAdminUrl(this.mod.publicKey);
    }
  }

  openAnalytics() {
    this.menu.dashboardView = 'analytics';
    this.setComposition('admin');
    this.manager.showAnalytics();
    if (this.mod.publicKey) {
      this.setAdminUrl(this.mod.publicKey);
    }
  }

  openWithdrawals() {
    this.menu.dashboardView = 'withdrawals';
    this.setComposition('admin');
    this.manager.showWithdrawals();
    if (this.mod.publicKey) {
      this.setAdminUrl(this.mod.publicKey);
    }
  }

  openShipping() {
    this.menu.dashboardView = 'shipping';
    this.setComposition('admin');
    this.manager.showShipping();
    if (this.mod.publicKey) {
      this.setAdminUrl(this.mod.publicKey);
    }
  }

  setBrowseUrl({ category = '', featured = false } = {}) {
    if (!this.app.BROWSER || typeof history === 'undefined') {
      return;
    }
    const slug = '/' + (this.mod.returnSlug?.() || 'store');
    const path = category ? `${slug}/category/${encodeURIComponent(category)}` : slug;
    if (window.location.pathname !== path) {
      history.pushState({ store: featured ? 'featured' : 'browse', category }, '', path);
    }
  }

  setModerateUrl() {
    if (!this.app.BROWSER || typeof history === 'undefined') {
      return;
    }
    const path = '/' + (this.mod.returnSlug?.() || 'store') + '/moderate';
    if (window.location.pathname !== path) {
      history.pushState({ store: 'moderate' }, '', path);
    }
  }

  openModerate({ updateUrl = true } = {}) {
    this.setComposition('marketplace');
    this.storeRoot()?.classList.add('store-moderate');
    this.menu.setActive('moderation');
    void this.manager.showModerate();
    if (updateUrl) {
      this.setModerateUrl();
    }
  }

  setStorefrontUrl(publicKey = '', category = '', { preview = false } = {}) {
    if (!this.app.BROWSER || typeof history === 'undefined' || !publicKey) {
      return;
    }
    const base = this.mod.returnStorefrontPath?.(publicKey);
    const path = base && category ? `${base}/${encodeURIComponent(category)}` : base;
    if (!path) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (preview || params.get('preview') === 'true') {
      params.set('preview', 'true');
    }
    const query = params.toString();
    const next = query ? `${path}?${query}` : path;
    if (`${window.location.pathname}${window.location.search}` !== next) {
      history.pushState({ store: 'storefront', publicKey, category }, '', next);
    }
  }

  setAdminUrl(publicKey = '') {
    if (!this.app.BROWSER || typeof history === 'undefined' || !publicKey) {
      return;
    }
    const path = this.mod.returnAdminPath?.(publicKey);
    if (path && window.location.pathname !== path) {
      history.pushState({ store: 'admin', publicKey }, '', path);
    }
  }

  /**
   * True when this wallet already has a storefront (menu cache, Profile URL, or listings).
   */
  hasOwnStore() {
    if (this.menu?.has_store) {
      return true;
    }
    if (this.mod.returnProfileStoreUrl?.()) {
      return true;
    }
    const storefront = this.manager?.storefront;
    if (
      storefront?.inventoryLoaded &&
      storefront.publicKey === this.mod.publicKey &&
      storefront.activeSummaries?.length > 0
    ) {
      return true;
    }
    const listings = this.manager?.adminListings;
    return !!(
      listings?.inventoryLoaded &&
      listings.publicKey === this.mod.publicKey &&
      listings.activeSummaries?.length > 0
    );
  }

  openSell(defaults = {}) {
    requestStoreWeb3Tickers(this.app);
    const next = {
      ...defaults,
      listing_mode: normalizeListingMode(defaults.listing_mode)
    };
    if (next?.nft) {
      if (next.listing_mode === 'rent') {
        this.rental_listing.render({ source_nft: next.nft, defaults: next });
        return;
      }
      this.listing_detail.render({ mode: 'edit', nft: next.nft, defaults: next });
      return;
    }

    if (this.prepare_store && !this.hasOwnStore()) {
      this.openStoreCreation(next);
      return;
    }

    if (next.listing_mode === 'rent' || next.skip_choice) {
      this.nft_picker.render(next);
      return;
    }

    this.listing_choice.render(next);
  }

  returnCreateNftOverlay() {
    const headerOverlay = this.mod.header?.select_nft_overlay?.create_nft_overlay;
    if (headerOverlay) {
      return headerOverlay;
    }
    if (!this.create_nft_overlay) {
      const CreateNFT = require('../../../../../lib/saito/ui/saito-nft/overlays/create-overlay');
      this.create_nft_overlay = new CreateNFT(this.app, this.mod);
    }
    return this.create_nft_overlay;
  }

  startDigitalListing(defaults = {}) {
    this.mod.physical_nft_descriptor = null;
    this.openCreateNft(defaults, {});
  }

  startPhysicalListing(defaults = {}) {
    this.mod.physical_nft_descriptor = this.returnPhysicalNftDescriptor();
    this.openCreateNft(defaults, {
      product: 'shippable',
      type: 'store-shippable',
      locked: ['type']
    });
  }

  returnPhysicalNftDescriptor() {
    const app = this.app;
    const prepareImage = async (file) => {
      if (typeof file !== 'string' || !/^data:image\//i.test(file)) {
        salert('Attach an image of the physical product');
        return false;
      }
      if (typeof app?.browser?.resizeImg !== 'function') {
        return file;
      }
      try {
        return await app.browser.resizeImg(file, 128, { w: 512, h: 512 });
      } catch (err) {
        console.error('Store: product image failed', err);
        salert('Unable to process the selected image');
        return false;
      }
    };

    return {
      title: 'Shippable',
      class: ['store-shippable'],
      upload_text: 'drag-and-drop a product image',
      on_file_selected: (file) => prepareImage(file),
      createData: async (file, metadata = {}) => {
        const titleInput = document.querySelector('.saito-nft-create .secondary input.title');
        const typedTitle = String(titleInput?.value || '').trim();
        const title = typedTitle || (titleInput ? '' : String(metadata.title || '').trim());
        if (!title) {
          salert('Add a title for this physical product');
          return false;
        }
        const image = await prepareImage(metadata.image || file);
        if (!image) {
          return false;
        }
        return { image };
      }
    };
  }

  openCreateNft(defaults = {}, createDefaults = {}) {
    const createNft = this.returnCreateNftOverlay();
    const next = { ...(defaults || {}) };
    if (createDefaults.product) {
      next.product = createDefaults.product;
    }
    delete next.callback;
    createNft.render({
      ...next,
      ...createDefaults,
      callback: (result) => {
        void this.onNftCreateResult(result, next);
      }
    });
    if (createDefaults.product === 'shippable') {
      this.presentPhysicalProductForm();
    }
  }

  presentPhysicalProductForm() {
    const root = document.querySelector('.saito-nft-create');
    if (!root) {
      return;
    }
    root.classList.add('store-shippable-create');
    const title = root.querySelector('#create-nft-overlay-title');
    if (title) {
      title.textContent = 'Create a physical product';
    }
    const titleLabel = root.querySelector('label[for="create-nft-title"]');
    if (titleLabel) {
      titleLabel.textContent = 'Product title';
    }
    const titleInput = root.querySelector('#create-nft-title');
    if (titleInput) {
      titleInput.placeholder = 'Name this product';
      titleInput.required = true;
    }
    const descriptionLabel = root.querySelector('label[for="create-nft-description"]');
    if (descriptionLabel) {
      descriptionLabel.textContent = 'Product description';
    }
    const description = root.querySelector('#create-nft-description');
    if (description) {
      description.placeholder = 'Describe the physical product buyers will receive';
    }
    const next = root.querySelector('#next-step');
    if (next) {
      next.textContent = 'Continue';
    }
    const confirm = root.querySelector('#create_nft');
    if (confirm) {
      confirm.textContent = 'Create product';
    }
  }

  async walletHasSellableNft() {
    try {
      await this.app.wallet.updateNFTList();
    } catch (err) {
      console.warn('Store: NFT list refresh failed', err?.message || err);
    }
    return (this.app.options?.wallet?.nfts || []).some((rec) => {
      try {
        const type = this.app.wallet.extractNFTType(rec?.slip3?.utxo_key || '') || '';
        return isSellableNftType(type);
      } catch (err) {
        return false;
      }
    });
  }

  async onNftCreateResult(result = {}, defaults = {}) {
    this.mod.physical_nft_descriptor = null;
    if (result?.status === 'cancelled') {
      if (await this.walletHasSellableNft()) {
        this.nft_picker.render(defaults);
        return;
      }
      this.listing_choice.render(defaults);
      return;
    }
    if (result?.status !== 'created') {
      this.listing_choice.render(defaults);
      return;
    }
    this.watchCreatedNft(result, defaults);
  }

  watchCreatedNft(result = {}, defaults = {}) {
    if (!this.mod.transaction_monitor) {
      void this.openPickerAfterNftRefresh(result, defaults);
      return;
    }
    const physical = defaults.product === 'shippable';
    this.mod.transaction_monitor.render({
      tx: result.tx,
      nft_id: result.nft_id || '',
      title: physical ? 'Creating your product' : 'Creating your NFT',
      lead: physical
        ? 'Your physical product is being broadcast to the Saito network.'
        : 'Your NFT is being broadcast to the Saito network.',
      subtitle: 'Waiting for confirmation...',
      successTitle: physical ? 'Product confirmed' : 'NFT confirmed',
      successLead: physical
        ? 'Your product is in your wallet and ready to list.'
        : 'Your NFT is in your wallet and ready to list.',
      successActionLabel: 'Choose NFT',
      callback: (monitorResult) => {
        if (monitorResult?.status === 'confirmed') {
          void this.openPickerAfterNftRefresh(result, defaults);
          return;
        }
        this.listing_choice.render(defaults);
      }
    });
  }

  async openPickerAfterNftRefresh(result = {}, defaults = {}) {
    const wantedId = String(result.nft_id || '').trim();
    const signature = String(result.signature || result.tx?.signature || '').trim();
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        await this.app.wallet.updateNFTList();
      } catch (err) {
        console.warn('Store: NFT list refresh failed', err?.message || err);
      }
      const found = (this.app.options?.wallet?.nfts || []).some((rec) => {
        const id = String(rec?.id || '').trim();
        const txSig = String(rec?.tx_sig || '').trim();
        return (wantedId && id === wantedId) || (signature && txSig === signature);
      });
      if (found || (!wantedId && !signature)) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 750));
    }
    this.nft_picker.render(defaults);
  }

  openSettings() {
    this.menu.setDashboardView('settings');
    const manager = document.querySelector(`${this.container} .store > .main-column > .manager`);
    if (!manager) {
      return;
    }
    let host = manager.parentElement.querySelector(':scope > .store-settings-host');
    if (!host) {
      host = document.createElement('div');
      host.className = 'store-settings-host';
      manager.insertAdjacentElement('beforebegin', host);
    }
    manager.hidden = true;
    const hostSelector = `${this.container} .store > .main-column > .store-settings-host`;
    this.app.browser.replaceElementContentBySelector(
      `
        <div class="storefront-admin">
          <div class="store-admin-page-header">
            <h2 class="store-admin-page-title">Store Settings</h2>
            <span class="store-settings-save" data-action="save-settings" aria-live="polite"></span>
          </div>
          <div class="store-settings">
            <div data-store-settings></div>
          </div>
        </div>
      `,
      hostSelector
    );
    if (!this.settings) {
      this.settings = new AdminSettings(this.app, this.mod, {
        scope: '',
        context: 'merchant',
        container: `${hostSelector} [data-store-settings]`
      });
    } else {
      this.settings.container = `${hostSelector} [data-store-settings]`;
    }
    if (this.settings.loaded) {
      this.settings.render();
      return;
    }
    this.settings.render();
    void this.settings.load().catch((err) => {
      console.warn('Store: settings failed', err?.message || err);
      const settingsHost = document.querySelector(`${hostSelector} [data-store-settings]`);
      if (settingsHost) {
        settingsHost.innerHTML = '<p class="store-settings-help">Settings could not be loaded.</p>';
      }
    });
  }

  closeSettings() {
    const manager = document.querySelector(`${this.container} .store > .main-column > .manager`);
    if (manager) {
      manager.hidden = false;
    }
    document.querySelector(`${this.container} .store > .main-column > .store-settings-host`)?.remove();
  }
}

module.exports = Main;
