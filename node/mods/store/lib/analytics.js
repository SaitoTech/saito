const { isCategoryId, isNftId } = require('./categories');

const KINDS = new Set(['store', 'category', 'product']);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_RANGE_DAYS = 30;
const MAX_RANGE_DAYS = 366;
const SESSION_PREFIX = 'store-analytics:';

function utcDay(date = new Date()) {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) {
    return '';
  }
  return value.toISOString().slice(0, 10);
}

function addUtcDays(day = '', amount = 0) {
  if (!DAY.test(day)) {
    return '';
  }
  const next = new Date(`${day}T00:00:00.000Z`);
  next.setUTCDate(next.getUTCDate() + Number(amount || 0));
  return utcDay(next);
}

function dayStartMs(day = '') {
  if (!DAY.test(day)) {
    return 0;
  }
  return Date.parse(`${day}T00:00:00.000Z`);
}

function productTargetId(nft_id = '', price = 0) {
  const id = String(nft_id || '').trim();
  if (!isNftId(id)) {
    return '';
  }
  return `${id}:${Number(price) || 0}`;
}

function parseProductTargetId(target_id = '') {
  const value = String(target_id || '');
  const split = value.lastIndexOf(':');
  if (split <= 0) {
    return null;
  }
  const nft_id = value.slice(0, split);
  const price = Number(value.slice(split + 1));
  if (!isNftId(nft_id) || !Number.isFinite(price)) {
    return null;
  }
  return { nft_id, price };
}

function enumerateDays(start_day = '', end_day = '') {
  const days = [];
  let current = start_day;
  while (current && current <= end_day) {
    days.push(current);
    current = addUtcDays(current, 1);
    if (days.length > MAX_RANGE_DAYS) {
      break;
    }
  }
  return days;
}

class Analytics {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  defaultRange() {
    const end_day = utcDay();
    return {
      start_day: addUtcDays(end_day, 1 - DEFAULT_RANGE_DAYS),
      end_day
    };
  }

  normalizeRange(start_day = '', end_day = '') {
    const fallback = this.defaultRange();
    let start = DAY.test(String(start_day || '')) ? String(start_day) : fallback.start_day;
    let end = DAY.test(String(end_day || '')) ? String(end_day) : fallback.end_day;
    if (start > end) {
      const swap = start;
      start = end;
      end = swap;
    }
    const earliest = addUtcDays(end, 1 - MAX_RANGE_DAYS);
    if (start < earliest) {
      start = earliest;
    }
    return { start_day: start, end_day: end };
  }

  isStoreKey(store_key = '') {
    const key = String(store_key || '');
    if (key === '') {
      return true;
    }
    if (typeof this.app?.crypto?.isPublicKey === 'function') {
      return this.app.crypto.isPublicKey(key) === true;
    }
    return key.length >= 44 && key.length <= 64;
  }

  normalizeView(data = {}) {
    const store_key = String(data.store_key ?? data.public_key ?? '');
    const kind = String(data.kind || '').trim().toLowerCase();
    let target_id = String(data.target_id || '').trim();
    if (!this.isStoreKey(store_key) || !KINDS.has(kind)) {
      return null;
    }
    if (kind === 'store') {
      target_id = '';
    } else if (kind === 'category') {
      if (!isCategoryId(target_id)) {
        return null;
      }
    } else if (!parseProductTargetId(target_id)) {
      return null;
    }
    return { store_key, kind, target_id };
  }

  sessionKey(view = {}) {
    return `${SESSION_PREFIX}${view.store_key || ''}:${view.kind || ''}:${view.target_id || ''}`;
  }

  alreadyRecorded(view = {}) {
    try {
      return sessionStorage.getItem(this.sessionKey(view)) === '1';
    } catch (err) {
      return false;
    }
  }

  markRecorded(view = {}) {
    try {
      sessionStorage.setItem(this.sessionKey(view), '1');
    } catch (err) {
      // Session storage is only a duplicate suppressor.
    }
  }

  /**
   * Browser-only. Fire-and-forget so catalog rendering never waits on analytics.
   */
  recordPublicView(data = {}) {
    if (!this.app?.BROWSER) {
      return;
    }
    const view = this.normalizeView(data);
    if (!view) {
      return;
    }
    const owner = String(this.mod.publicKey || '').trim();
    if (owner && view.store_key && view.store_key === owner) {
      return;
    }
    if (this.alreadyRecorded(view)) {
      return;
    }
    this.markRecorded(view);
    if (typeof this.mod.recordStoreView !== 'function') {
      return;
    }
    void this.mod.recordStoreView(view).catch(() => {});
  }

  async recordView(data = {}) {
    const view = this.normalizeView(data);
    if (!view) {
      return { err: 'Invalid analytics view' };
    }
    const day = utcDay();
    if (!day) {
      return { err: 'Unable to record view' };
    }
    try {
      await this.mod.database.incrementStoreAnalyticsView({
        store_key: view.store_key,
        day,
        kind: view.kind,
        target_id: view.target_id
      });
      return { ok: 1 };
    } catch (err) {
      return { err: err?.message || 'Unable to record view' };
    }
  }

  productKey(nft_id = '', price = 0) {
    return productTargetId(nft_id, price);
  }

  formatPrice(product = {}) {
    const ticker = String(product.web3_ticker || '')
      .trim()
      .toUpperCase();
    const amount = String(product.web3_amount || '').trim();
    if (ticker && amount) {
      return `${amount} ${ticker}`;
    }
    try {
      const nolan = BigInt(product.price ?? 0);
      if (this.app?.wallet?.convertNolanToSaito) {
        return `${this.app.wallet.convertNolanToSaito(nolan)} SAITO`;
      }
      return `${nolan.toString()} nolan`;
    } catch (err) {
      return '';
    }
  }

  async loadForOwner(store_key = '', query = {}) {
    const key = String(store_key || '');
    const range = this.normalizeRange(query.start_day, query.end_day);
    const start_ms = dayStartMs(range.start_day);
    const end_ms = dayStartMs(addUtcDays(range.end_day, 1));
    const rows = await this.mod.database.returnStoreAnalyticsRows({
      store_key: key,
      start_day: range.start_day,
      end_day: range.end_day
    });
    const first_day = await this.mod.database.returnStoreAnalyticsFirstDay(key);
    const categories = key ? await this.mod.database.returnStoreCategories(key) : [];
    const listings = key ? await this.mod.database.returnMerchantAnalyticsListings(key) : [];
    const sales = key
      ? await this.mod.database.returnMerchantSalesInRange({
          seller: key,
          start_ms,
          end_ms
        })
      : [];

    const activityMap = new Map();
    for (const day of enumerateDays(range.start_day, range.end_day)) {
      activityMap.set(day, { day, store_views: 0, product_views: 0, category_views: 0 });
    }

    let store_views = 0;
    let product_views = 0;
    const categoryViews = new Map();
    const productViews = new Map();
    const productDaily = new Map();

    for (const row of rows || []) {
      const day = String(row.day || '');
      const kind = String(row.kind || '');
      const views = Math.max(0, Number(row.views) || 0);
      const bucket = activityMap.get(day);
      if (kind === 'store') {
        store_views += views;
        if (bucket) {
          bucket.store_views += views;
        }
      } else if (kind === 'category') {
        const category_id = String(row.target_id || '');
        categoryViews.set(category_id, (categoryViews.get(category_id) || 0) + views);
        if (bucket) {
          bucket.category_views += views;
        }
      } else if (kind === 'product') {
        const target_id = String(row.target_id || '');
        productViews.set(target_id, (productViews.get(target_id) || 0) + views);
        product_views += views;
        if (bucket) {
          bucket.product_views += views;
        }
        if (!productDaily.has(target_id)) {
          productDaily.set(target_id, new Map());
        }
        productDaily.get(target_id).set(day, views);
      }
    }

    const salesByProduct = new Map();
    const salesByCategory = new Map();
    const productSales = new Map();
    for (const sale of sales || []) {
      const target_id = this.productKey(sale.nft_id, sale.price);
      if (!target_id) {
        continue;
      }
      const qty = this.mod.database.merchantSaleQuantity(sale);
      salesByProduct.set(target_id, (salesByProduct.get(target_id) || 0) + 1);
      if (!productSales.has(target_id)) {
        productSales.set(target_id, []);
      }
      productSales.get(target_id).push({
        sold_at: Number(sale.sold_at) || 0,
        quantity_sold: qty,
        title: String(sale.title || '').trim(),
        signature: String(sale.signature || '')
      });
    }

    const productsById = new Map();
    for (const listing of listings || []) {
      const target_id = this.productKey(listing.nft_id, listing.price);
      if (!target_id) {
        continue;
      }
      const current = productsById.get(target_id);
      const sold = Number(listing.longest_chain_sold) === 1 || Number(listing.quantity) <= 0;
      if (!current) {
        productsById.set(target_id, {
          target_id,
          nft_id: String(listing.nft_id || ''),
          price: Number(listing.price) || 0,
          title: String(listing.title || '').trim(),
          category: String(listing.category || ''),
          signature: String(listing.signature || ''),
          web3_ticker: String(listing.web3_ticker || ''),
          web3_amount: String(listing.web3_amount || ''),
          status: sold ? 'sold' : 'active'
        });
      } else if (!sold) {
        current.status = 'active';
        if (!current.title && listing.title) {
          current.title = String(listing.title || '').trim();
        }
      }
    }

    for (const [target_id, views] of productViews.entries()) {
      if (!productsById.has(target_id)) {
        const parsed = parseProductTargetId(target_id) || { nft_id: '', price: 0 };
        productsById.set(target_id, {
          target_id,
          nft_id: parsed.nft_id,
          price: parsed.price,
          title: '',
          category: '',
          signature: '',
          web3_ticker: '',
          web3_amount: '',
          status: 'unavailable'
        });
      }
      productsById.get(target_id).views = views;
    }

    const categoryNames = new Map(
      (categories || []).map((category) => [
        String(category.category_id || ''),
        String(category.name || category.category_id || '')
      ])
    );

    const products = [...productsById.values()]
      .map((product) => {
        const sales_count = salesByProduct.get(product.target_id) || 0;
        const category = String(product.category || '');
        if (category) {
          salesByCategory.set(category, (salesByCategory.get(category) || 0) + sales_count);
        }
        return {
          ...product,
          title: product.title || 'Untitled product',
          category_name: categoryNames.get(category) || category,
          price_display: this.formatPrice(product),
          views: Number(product.views) || 0,
          sales_count
        };
      })
      .sort((a, b) => b.views - a.views || b.sales_count - a.sales_count || a.title.localeCompare(b.title));

    const categoryRows = (categories || []).map((category) => {
      const category_id = String(category.category_id || '');
      const categoryProducts = products.filter((product) => product.category === category_id);
      return {
        category_id,
        name: String(category.name || category_id),
        views: categoryViews.get(category_id) || 0,
        product_views: categoryProducts.reduce((sum, product) => sum + product.views, 0),
        sales_count: salesByCategory.get(category_id) || 0,
        product_count: categoryProducts.length
      };
    });
    for (const [category_id, views] of categoryViews.entries()) {
      if (!categoryRows.some((category) => category.category_id === category_id)) {
        categoryRows.push({
          category_id,
          name: category_id,
          views,
          product_views: 0,
          sales_count: 0,
          product_count: 0
        });
      }
    }
    categoryRows.sort((a, b) => b.views - a.views || a.name.localeCompare(b.name));

    const sales_count = (sales || []).length;
    const response = {
      store_key: key,
      start_day: range.start_day,
      end_day: range.end_day,
      first_day,
      store_views,
      product_views,
      sales_count,
      activity: [...activityMap.values()],
      categories: categoryRows,
      products
    };

    const category_id = String(query.category_id || '').trim();
    if (category_id && isCategoryId(category_id)) {
      const category = categoryRows.find((row) => row.category_id === category_id) || {
        category_id,
        name: categoryNames.get(category_id) || category_id,
        views: 0,
        product_views: 0,
        sales_count: 0,
        product_count: 0
      };
      response.category = {
        ...category,
        products: products.filter((product) => product.category === category_id)
      };
    }

    const product_id = String(query.product_id || '').trim();
    if (product_id && parseProductTargetId(product_id)) {
      const product = products.find((row) => row.target_id === product_id) || {
        target_id: product_id,
        title: 'Untitled product',
        views: 0,
        sales_count: 0,
        status: 'unavailable',
        price_display: ''
      };
      const dailyMap = productDaily.get(product_id) || new Map();
      response.product = {
        ...product,
        daily: enumerateDays(range.start_day, range.end_day).map((day) => ({
          day,
          views: dailyMap.get(day) || 0
        })),
        sales: productSales.get(product_id) || []
      };
    }

    return response;
  }
}

module.exports = Analytics;
module.exports.productTargetId = productTargetId;
module.exports.parseProductTargetId = parseProductTargetId;
module.exports.utcDay = utcDay;
