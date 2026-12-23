// What a signature box shows. A signature and an "initial" are the same thing
// in a different size (decision with David), so there is one field type and
// the box decides: the full name when it can be read, otherwise initials.
// The screen and the finished PDF both ask here, so they always agree.
const MIN_BOX_POINTS = 8;
const READABLE_POINTS = 6.5;
const SIGNER_COLORS = ['#e85d04', '#1d7874', '#315a9b', '#9b2226', '#6a4c93', '#0a7ea4', '#bc6c25', '#2d6a4f'];

function signerColor(index) {
  const n = Number(index);
  return Number.isInteger(n) && n >= 0 ? SIGNER_COLORS[n % SIGNER_COLORS.length] : '#6b625b';
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return parts.length ? parts.map((part) => Array.from(part)[0]).join('').toUpperCase().slice(0, 6) : '—';
}

// The size of the page a box is on, in points, as stored with the document.
function pagePoints(record, page) {
  let left = Number(page);
  const entries = Array.isArray(record?.document?.pdf) ? record.document.pdf : [];
  const entry = entries.find((item) => {
    const count = Number(item?.page_count) || 0;
    if (left <= count) return true;
    left -= count;
    return false;
  });
  return {
    width: Number(entry?.page_width) || Number(record?.document?.page_width) || 612,
    height: Number(entry?.page_height) || Number(record?.document?.page_height) || 792
  };
}

function minimumBox(record, page) {
  const size = pagePoints(record, page);
  return { width: MIN_BOX_POINTS / size.width, height: MIN_BOX_POINTS / size.height };
}

// Letters of the handwriting font are a little under half their height wide;
// Chinese, Japanese and Korean characters are as wide as they are tall.
function widthInEms(text) {
  return Array.from(String(text || '')).reduce((sum, char) => sum + (/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/.test(char) ? 1 : 0.46), 0);
}

function signatureText(record, action, name) {
  const full = String(name || '').trim();
  if (!full) return '';
  const page = pagePoints(record, action?.page);
  const height = (Number(action?.height) || 0) * page.height;
  const width = (Number(action?.width) || 0) * page.width - 4;
  const size = Math.min(height * 0.72, width / widthInEms(full));
  return size >= READABLE_POINTS ? full : initials(full);
}

// How wide a box has to be, as a share of the page, for this name to fill it.
function widthForName(record, page, height, name) {
  const size = pagePoints(record, page);
  return Math.min(0.5, (widthInEms(String(name || '').trim()) * height * size.height * 0.72 + 10) / size.width);
}

module.exports = { widthForName, MIN_BOX_POINTS, signerColor, initials, pagePoints, minimumBox, signatureText };
