/**
 * Shared listing image frame.
 *
 * The same source is drawn twice: a cover-scaled, blurred copy fills the
 * container, and the foreground image keeps its own aspect ratio.
 * Callers pass an already-escaped URL and alt text.
 */
function framedImageHtml(src = '', alt = '') {
  return `<img class="image-blur" src="${src}" alt="" aria-hidden="true" /><img class="image" src="${src}" alt="${alt}" />`;
}

module.exports = { framedImageHtml };
