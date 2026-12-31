const { isCategoryId, isNftId } = require('./categories');

const IDENTITY_MAX_NAME = 60;
const IDENTITY_MAX_DESCRIPTION = 280;
const IDENTITY_MAX_LOGO_BYTES = 200 * 1024;
const IDENTITY_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const STORE_STYLE_KEYS = ['primary', 'foreground', 'background', 'card'];
const STORE_STYLE_COLOUR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function storedStyleColours(style = {}) {
  const next = {};
  if (!style || typeof style !== 'object' || Array.isArray(style)) {
    return next;
  }
  for (const key of STORE_STYLE_KEYS) {
    const colour = String(style[key] == null ? '' : style[key]).trim();
    if (STORE_STYLE_COLOUR.test(colour)) {
      next[key] = colour;
    }
  }
  return next;
}

function normalizeStoreStyle(value, current = {}) {
  const base = storedStyleColours(current);
  if (value == null || value === '') {
    return {};
  }
  let style = value;
  if (typeof style === 'string') {
    try {
      style = JSON.parse(style);
    } catch (err) {
      throw new Error('Invalid store style');
    }
  }
  if (!style || typeof style !== 'object' || Array.isArray(style)) {
    throw new Error('Invalid store style');
  }
  const keys = Object.keys(style);
  if (!keys.length) {
    return {};
  }
  if (keys.some((key) => !STORE_STYLE_KEYS.includes(key))) {
    throw new Error('Unsupported store style');
  }
  const next = { ...base };
  for (const key of keys) {
    if (style[key] == null || String(style[key]).trim() === '') {
      delete next[key];
      continue;
    }
    const colour = String(style[key]).trim();
    if (!STORE_STYLE_COLOUR.test(colour)) {
      throw new Error('Store colour must be a hex colour');
    }
    next[key] = colour;
  }
  return next;
}

const FEATURED_LABEL_ID = 'featured';
const DEFAULT_FEATURED_NAME = 'Featured Items';
const MAX_CATEGORIES = 30;
const CATEGORY_MAX_NAME = 40;
const MAX_FEATURED = 200;
const OWNER_FIELDS = ['store_key', 'seller_public_key', 'public_key', 'publickey', 'owner', 'seller'];
const PUBLIC_SECTIONS = ['identity', 'categories', 'featured', 'web3'];

class Merchant {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  async load(data = {}, { sender = '' } = {}) {
    const store_key = String(data.public_key || '').trim();
    const rawInclude = data.include;
    let include;
    if (rawInclude == null || rawInclude === '') {
      include = new Set(PUBLIC_SECTIONS);
    } else {
      const values = Array.isArray(rawInclude) ? rawInclude : String(rawInclude).split(',');
      include = new Set(
        values.map((value) => String(value || '').trim().toLowerCase()).filter(Boolean)
      );
      if (!include.size) {
        include = new Set(PUBLIC_SECTIONS);
      }
    }

    const wantsDashboard = include.has('dashboard');
    const dashboardOnly = wantsDashboard && [...include].every((section) => section === 'dashboard');
    const authorized = Boolean(store_key && sender && sender === store_key);

    if (dashboardOnly && !authorized) {
      return { err: 'Unauthorized' };
    }

    const response = { public_key: store_key };

    if (include.has('identity') || include.has('dashboard') || !wantsDashboard) {
      const identity = await this.mod.database.returnStoreIdentity(store_key);
      const logo = String(identity.logo || '');
      response.name = String(identity.name || '');
      response.description = String(identity.description || '');
      response.logo = logo;
      response.updated_at = identity.updated_at;
      response.has_logo = logo.startsWith('data:image/');
      response.logo_updated_at = Number(identity.updated_at || 0) || 0;
      response.style = identity.style && typeof identity.style === 'object' ? identity.style : {};
    }

    if (include.has('categories')) {
      response.categories = await this.mod.database.returnStoreCategories(store_key);
    }

    if (include.has('featured')) {
      const featured = await this.mod.database.returnFeaturedConfig(store_key);
      response.featured_name = featured.name;
      response.featured_visible = featured.visible;
      response.featured = await this.mod.database.returnFeaturedNftIds(store_key);
    }

    if (include.has('web3')) {
      response.web3_payments_enabled = this.mod.web3PaymentsEnabled() === true;
    }

    if (wantsDashboard && authorized) {
      const home = await this.mod.database.returnMerchantHome(store_key);
      response.active_listings = home.active_listings;
      response.published_listings = home.published_listings;
      response.sales_count = home.sales_count;
      response.pending_purchases = home.pending_purchases;
      response.saito_nolan = home.saito_nolan;
      response.web3_revenue = home.web3_revenue;
      response.customized = home.customized;
      response.activity = home.activity;
    }

    return response;
  }

  async update(tx, data, sender) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid payload');
    }
    if (OWNER_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(data, field))) {
      throw new Error('Owner identity fields are not allowed');
    }
    if (!sender) {
      throw new Error('Invalid signature');
    }

    const scope = data.scope == null || data.scope === '' ? '' : String(data.scope);
    if (scope && scope !== 'main') {
      throw new Error('Invalid scope');
    }
    let store_key = sender;
    if (scope === 'main') {
      if (typeof this.mod.isStoreAdmin !== 'function' || !this.mod.isStoreAdmin(tx)) {
        throw new Error('Unauthorized');
      }
      store_key = '';
    }

    const wantsIdentity =
      Object.prototype.hasOwnProperty.call(data, 'name') ||
      Object.prototype.hasOwnProperty.call(data, 'description') ||
      Object.prototype.hasOwnProperty.call(data, 'logo') ||
      Object.prototype.hasOwnProperty.call(data, 'logo_unchanged') ||
      Object.prototype.hasOwnProperty.call(data, 'style');
    const wantsCategories =
      Object.prototype.hasOwnProperty.call(data, 'categories') ||
      Object.prototype.hasOwnProperty.call(data, 'featured_name') ||
      Object.prototype.hasOwnProperty.call(data, 'featured_visible');
    const wantsFeatured = Object.prototype.hasOwnProperty.call(data, 'featured');

    if (!wantsIdentity && !wantsCategories && !wantsFeatured) {
      throw new Error('No merchant fields to update');
    }

    const response = { ok: 1, store_key, public_key: store_key };

    if (wantsIdentity) {
      const current = await this.mod.database.returnStoreIdentity(store_key);
      let name = current.name;
      if (Object.prototype.hasOwnProperty.call(data, 'name')) {
        name = String(data.name == null ? '' : data.name)
          .replace(/\s+/g, ' ')
          .trim();
        if (name.length > IDENTITY_MAX_NAME) {
          throw new Error('Store name is too long');
        }
      }
      let description = current.description;
      if (Object.prototype.hasOwnProperty.call(data, 'description')) {
        description = String(data.description == null ? '' : data.description)
          .replace(/\r\n/g, '\n')
          .trim();
        if (description.length > IDENTITY_MAX_DESCRIPTION) {
          throw new Error('Store description is too long');
        }
      }
      let logo = current.logo;
      let style = storedStyleColours(current.style);
      if (Object.prototype.hasOwnProperty.call(data, 'style')) {
        style = normalizeStoreStyle(data.style, style);
      }
      if (data.logo_unchanged === true || data.logo_unchanged === 1) {
        logo = current.logo;
      } else if (Object.prototype.hasOwnProperty.call(data, 'logo')) {
        // Store logos must be validated against both their declared format and
        // actual file contents, with a size limit.
        const raw = String(data.logo == null ? '' : data.logo).trim();
        if (!raw) {
          logo = '';
        } else {
          if (!raw.startsWith('data:image/')) {
            throw new Error('Logo must be a PNG, JPEG, or WebP image');
          }
          const comma = raw.indexOf(',');
          if (comma === -1 || !raw.slice(0, comma).includes(';base64')) {
            throw new Error('Logo must be a PNG, JPEG, or WebP image');
          }
          const mime = raw.slice(5, comma).split(';')[0].toLowerCase();
          const normalized = mime === 'image/jpg' ? 'image/jpeg' : mime;
          if (!IDENTITY_LOGO_MIMES.has(normalized)) {
            throw new Error('Logo must be a PNG, JPEG, or WebP image');
          }
          const bytes = Buffer.from(raw.slice(comma + 1), 'base64');
          if (!bytes.length || bytes.length > IDENTITY_MAX_LOGO_BYTES) {
            throw new Error('Logo must be smaller than 200 KB');
          }
          if (
            normalized === 'image/png' &&
            !(bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
          ) {
            throw new Error('Logo file is not a valid PNG');
          }
          if (normalized === 'image/jpeg' && !(bytes[0] === 0xff && bytes[1] === 0xd8)) {
            throw new Error('Logo file is not a valid JPEG');
          }
          if (
            normalized === 'image/webp' &&
            !(
              bytes.slice(0, 4).toString('ascii') === 'RIFF' &&
              bytes.slice(8, 12).toString('ascii') === 'WEBP'
            )
          ) {
            throw new Error('Logo file is not a valid WebP');
          }
          logo = `data:${normalized};base64,${bytes.toString('base64')}`;
        }
      }
      const saved = await this.mod.database.saveStoreIdentity(store_key, {
        name,
        description,
        logo,
        style
      });
      const savedLogo = String(saved.logo || '');
      response.name = String(saved.name || '');
      response.description = String(saved.description || '');
      response.has_logo = savedLogo.startsWith('data:image/');
      response.logo_updated_at = Number(saved.updated_at || 0) || 0;
      response.style = saved.style && typeof saved.style === 'object' ? saved.style : {};
    }

    if (wantsCategories) {
      let categories;
      if (Object.prototype.hasOwnProperty.call(data, 'categories')) {
        // Category data is part of the Merchant update and must be validated
        // before persistence, including protection against attempts to supply
        // Store-owner identity fields.
        const incoming = data.categories;
        if (!Array.isArray(incoming)) {
          throw new Error('Categories must be a list');
        }
        if (incoming.length > MAX_CATEGORIES) {
          throw new Error('A store can have at most 30 categories');
        }
        const ids = new Set();
        const names = new Set();
        const clean = [];
        incoming.forEach((entry, index) => {
          const pending = [entry];
          let has_owner_field = false;
          while (pending.length) {
            const value = pending.pop();
            if (!value || typeof value !== 'object') {
              continue;
            }
            if (Array.isArray(value)) {
              for (const nested of value) {
                pending.push(nested);
              }
              continue;
            }
            if (OWNER_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(value, field))) {
              has_owner_field = true;
              break;
            }
          }
          if (has_owner_field) {
            throw new Error('Owner identity fields are not allowed');
          }
          const category_id = String(entry?.category_id || entry?.id || '').trim();
          const name = String(entry?.name || '').trim();
          const listing_order = String(entry?.listing_order || 'newest').trim();
          if (!isCategoryId(category_id)) {
            throw new Error('Invalid category id');
          }
          if (!name || name.length > CATEGORY_MAX_NAME) {
            throw new Error('Invalid category name');
          }
          if (name.toLowerCase() === 'featured' || category_id === 'featured') {
            throw new Error('Featured is reserved');
          }
          if (listing_order !== 'newest' && listing_order !== 'alphabetical') {
            throw new Error('Invalid listing order');
          }
          if (ids.has(category_id)) {
            throw new Error('Duplicate category id');
          }
          const name_key = name.toLowerCase();
          if (names.has(name_key)) {
            throw new Error('Duplicate category name');
          }
          ids.add(category_id);
          names.add(name_key);
          const visible =
            entry?.visible === false || entry?.visible === 0 || entry?.visible === '0' ? 0 : 1;
          clean.push({
            category_id,
            name,
            sort_order: index,
            listing_order,
            visible
          });
        });
        categories = clean;
      } else {
        categories = await this.mod.database.returnStoreCategories(store_key);
      }
      const currentFeatured = await this.mod.database.returnFeaturedConfig(store_key);
      const fallback = store_key ? DEFAULT_FEATURED_NAME : 'Featured';
      const featured_name = String(
        Object.prototype.hasOwnProperty.call(data, 'featured_name')
          ? data.featured_name == null
            ? DEFAULT_FEATURED_NAME
            : data.featured_name
          : currentFeatured.name || fallback
      )
        .trim()
        .replace(/\s+/g, ' ');
      if (!featured_name || featured_name.length > CATEGORY_MAX_NAME) {
        throw new Error('Invalid featured name');
      }
      if (
        categories.some(
          (entry) => String(entry?.name || '').trim().toLowerCase() === featured_name.toLowerCase()
        )
      ) {
        throw new Error('That category already exists');
      }
      let featured_visible;
      if (Object.prototype.hasOwnProperty.call(data, 'featured_visible')) {
        const value = data.featured_visible;
        if (value === false || value === 0 || value === '0') {
          featured_visible = 0;
        } else if (value === true || value === 1 || value === '1') {
          featured_visible = 1;
        } else {
          featured_visible = 1;
        }
      } else {
        const value = currentFeatured.visible;
        if (value === false || value === 0 || value === '0') {
          featured_visible = 0;
        } else if (value === true || value === 1 || value === '1') {
          featured_visible = 1;
        } else {
          featured_visible = 1;
        }
      }
      const stored = categories.slice();
      stored.push({
        category_id: FEATURED_LABEL_ID,
        name: featured_name,
        sort_order: -1,
        listing_order: 'newest',
        visible: featured_visible
      });
      await this.mod.database.replaceStoreCategories(store_key, stored);
      response.categories = categories;
      response.featured_name = featured_name;
      response.featured_visible = featured_visible;
    }

    if (wantsFeatured) {
      if (!Array.isArray(data.featured)) {
        throw new Error('Featured listings must be a list');
      }
      if (data.featured.length > MAX_FEATURED) {
        throw new Error('A store can feature at most 200 assets');
      }
      const seen = new Set();
      const ids = data.featured.map((value) => {
        const nft_id = String(value || '')
          .trim()
          .toLowerCase();
        if (!isNftId(nft_id)) {
          throw new Error('Invalid NFT id');
        }
        if (seen.has(nft_id)) {
          throw new Error('Duplicate NFT id');
        }
        seen.add(nft_id);
        return nft_id;
      });
      if (store_key) {
        for (const nft_id of ids) {
          const owned = await this.mod.database.nftHasActiveListing(nft_id, { seller: store_key });
          if (!owned) {
            throw new Error('Featured asset is not an active listing for this store');
          }
        }
      } else {
        const whitelist = this.mod.returnMarketplaceWhitelist?.() || [];
        for (const nft_id of ids) {
          const eligible = await this.mod.database.nftHasActiveListing(nft_id, {
            marketplace: { whitelist_sellers: whitelist }
          });
          if (!eligible) {
            throw new Error('Featured asset is not eligible for the main Store');
          }
        }
      }
      await this.mod.database.replaceStoreFeatured(store_key, ids);
      response.featured = ids;
    }

    return response;
  }
}

module.exports = Merchant;
module.exports.normalizeStoreStyle = normalizeStoreStyle;
