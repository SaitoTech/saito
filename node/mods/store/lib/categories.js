const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE_SIZE = 48;
const STORE_SHIPPABLE_TYPE = 'store-shippable';
const CATEGORY_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const NFT_ID = /^[0-9a-fA-F]{66}$/;
const LISTING_SIGNATURE = /^[0-9a-fA-F]{128}$/;
const RESERVED_CATEGORY_IDS = new Set([
  'admin',
  'moderate',
  'cache',
  'listing',
  'category',
  'featured',
  's'
]);
const SHIPPABLE_INSTRUCTION =
  'This is a physical, shippable item. Please provide your shipping address in the note to the seller, or contact the seller separately for fulfillment instructions.';

function storeCategoryLabel(category = '') {
  return String(category || '').trim();
}

function isCategoryId(value = '') {
  const id = String(value || '');
  return id.length >= 1 && id.length <= 32 && CATEGORY_ID.test(id) && !RESERVED_CATEGORY_IDS.has(id);
}

function isNftId(value = '') {
  return NFT_ID.test(String(value || ''));
}

function isListingSignature(value = '') {
  return LISTING_SIGNATURE.test(String(value || ''));
}

function normalizeCategoryId(value = '') {
  const id = String(value || '').trim();
  return isCategoryId(id) ? id : '';
}

function isStoreShippableType(nft_type = '') {
  return (
    String(nft_type || '')
      .trim()
      .toLowerCase() === STORE_SHIPPABLE_TYPE
  );
}

function returnNftType(app, nft) {
  if (typeof nft?.returnType === 'function') {
    const typed = nft.returnType();
    if (typed) {
      return typed;
    }
  }
  if (nft?.nft_type) {
    return nft.nft_type;
  }
  const key = nft?.slip3?.utxo_key || nft?.slip3?.public_key || '';
  return app?.wallet?.extractNFTType?.(key) || '';
}

function withShippableInstruction(description = '') {
  const text = String(description || '').trim();
  if (!text) {
    return SHIPPABLE_INSTRUCTION;
  }
  if (text.includes(SHIPPABLE_INSTRUCTION)) {
    return text;
  }
  return `${text}\n\n${SHIPPABLE_INSTRUCTION}`;
}

function listingDescriptionForNft(app, nft, listing = {}) {
  const mode = String(listing?.listing_mode || '')
    .trim()
    .toLowerCase();
  const type = returnNftType(app, nft);
  if (mode === 'rent' || type === 'store-nft-rental' || !isStoreShippableType(type)) {
    return listing.description || '';
  }
  return withShippableInstruction(listing.description);
}

function normalizePageSize(page_size) {
  const n = Number(page_size);
  if (!Number.isFinite(n) || n <= 0) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(n)));
}

function normalizePage(page) {
  const n = Number(page);
  if (!Number.isFinite(n) || n <= 0) {
    return 1;
  }
  return Math.floor(n);
}

function normalizeOffset(offset) {
  const n = Number(offset);
  if (!Number.isFinite(n) || n < 0) {
    return 0;
  }
  return Math.floor(n);
}

/**
 * Vault rental NFT that the Store RENT picker lists as rental source inventory.
 * Exact type only — not vault-nft-key / vault masters, not store-nft-rental.
 */
function isVaultRentalNftType(nft_type = '') {
  return (
    String(nft_type || '')
      .trim()
      .toLowerCase() === 'vault-nft-rental'
  );
}

/**
 * NFTs eligible for the Store SELL picker.
 * Vault rental NFTs are RENT-only; Store disposable rentals are not ordinary sell stock.
 */
function isSellableNftType(nft_type = '') {
  const type = String(nft_type || '')
    .trim()
    .toLowerCase();
  if (type === 'vault-nft-rental') {
    return false;
  }
  if (type === 'store-nft-rental') {
    return false;
  }
  return true;
}

/**
 * Buyer-facing rental listing detection from summary + listing txmsg.listing.
 */
function isStoreRentalListing(summary = {}, listing_meta = {}) {
  if (String(listing_meta?.listing_mode || '').toLowerCase() === 'rent') {
    return true;
  }
  const nft_type =
    (typeof summary?.nft?.returnType === 'function' ? summary.nft.returnType() : '') ||
    summary?.nft?.nft_type ||
    summary?.productType ||
    '';
  return String(nft_type).trim().toLowerCase() === 'store-nft-rental';
}

function normalizeListingMode(mode = 'sell') {
  return String(mode || '').toLowerCase() === 'rent' ? 'rent' : 'sell';
}

module.exports = {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  STORE_SHIPPABLE_TYPE,
  SHIPPABLE_INSTRUCTION,
  storeCategoryLabel,
  isCategoryId,
  isNftId,
  isListingSignature,
  normalizeCategoryId,
  isStoreShippableType,
  returnNftType,
  withShippableInstruction,
  listingDescriptionForNft,
  normalizePageSize,
  normalizePage,
  normalizeOffset,
  isVaultRentalNftType,
  isSellableNftType,
  isStoreRentalListing,
  normalizeListingMode
};
