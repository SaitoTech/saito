/**
 * Fit game player-box avatars by visible artwork rather than source-canvas size.
 *
 * Saito Avatar Standard images are square canvases with a circular background and
 * optional artwork extending past that circle. Transparent (or edge-connected
 * light) padding must not shrink the portrait relative to a tighter crop.
 */

const SAMPLE_MAX = 256;
const FULL_BLEED_COVERAGE = 0.96;
const ALPHA_MIN = 16;

function pixelIndex(width, x, y) {
  return (y * width + x) * 4;
}

function isTransparent(data, i) {
  return data[i + 3] < ALPHA_MIN;
}

function isNearWhite(data, i) {
  const r = data[i];
  const g = data[i + 1];
  const b = data[i + 2];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  // Light studio backdrops, including off-white checkerboards, are padding.
  return min >= 200 && max - min <= 40;
}

function cornerFlags(data, width, height) {
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1]
  ];
  let light = 0;
  let opaqueLight = 0;
  for (const [x, y] of corners) {
    const i = pixelIndex(width, x, y);
    if (isTransparent(data, i) || isNearWhite(data, i)) {
      light += 1;
    }
    if (!isTransparent(data, i) && isNearWhite(data, i)) {
      opaqueLight += 1;
    }
  }
  return { light: light >= 3, opaqueLight: opaqueLight >= 3 };
}

function cornersAreLight(data, width, height) {
  return cornerFlags(data, width, height).light;
}

function isPaddingPixel(data, i, treatLightAsPadding) {
  if (isTransparent(data, i)) {
    return true;
  }
  return treatLightAsPadding && isNearWhite(data, i);
}

/**
 * Mark edge-connected padding so interior light artwork is preserved.
 */
function markEdgePadding(data, width, height, treatLightAsPadding) {
  const padding = new Uint8Array(width * height);
  const stack = [];

  const tryPush = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) {
      return;
    }
    const idx = y * width + x;
    if (padding[idx]) {
      return;
    }
    if (!isPaddingPixel(data, pixelIndex(width, x, y), treatLightAsPadding)) {
      return;
    }
    padding[idx] = 1;
    stack.push(idx);
  };

  for (let x = 0; x < width; x++) {
    tryPush(x, 0);
    tryPush(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    tryPush(0, y);
    tryPush(width - 1, y);
  }

  while (stack.length) {
    const idx = stack.pop();
    const x = idx % width;
    const y = (idx - x) / width;
    tryPush(x + 1, y);
    tryPush(x - 1, y);
    tryPush(x, y + 1);
    tryPush(x, y - 1);
  }

  return padding;
}

function analyzeAvatarPixels(data, width, height) {
  if (!data || !width || !height) {
    return {
      fullBleed: true,
      minX: 0,
      minY: 0,
      maxX: Math.max(0, (width || 1) - 1),
      maxY: Math.max(0, (height || 1) - 1),
      width: width || 1,
      height: height || 1
    };
  }

  const treatLightAsPadding = cornersAreLight(data, width, height);
  const padding = markEdgePadding(data, width, height, treatLightAsPadding);

  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (padding[y * width + x]) {
        continue;
      }
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }

  if (maxX < 0) {
    return {
      fullBleed: true,
      minX: 0,
      minY: 0,
      maxX: width - 1,
      maxY: height - 1,
      width,
      height
    };
  }

  const bboxW = maxX - minX + 1;
  const bboxH = maxY - minY + 1;
  const coverage = (bboxW * bboxH) / (width * height);
  const inset =
    minX <= width * 0.02 &&
    minY <= height * 0.02 &&
    width - 1 - maxX <= width * 0.02 &&
    height - 1 - maxY <= height * 0.02;

  return {
    fullBleed: coverage >= FULL_BLEED_COVERAGE && inset,
    minX,
    minY,
    maxX,
    maxY,
    width,
    height
  };
}

function knockoutLightPadding(img) {
  if (!img || img.dataset.avatarPaddingCleared === '1') {
    return false;
  }

  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) {
    return false;
  }

  const canvas = document.createElement('canvas');
  canvas.width = naturalW;
  canvas.height = naturalH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return false;
  }

  try {
    ctx.drawImage(img, 0, 0, naturalW, naturalH);
    const imageData = ctx.getImageData(0, 0, naturalW, naturalH);
    const data = imageData.data;
    if (!cornerFlags(data, naturalW, naturalH).opaqueLight) {
      canvas.remove();
      return false;
    }

    const padding = markEdgePadding(data, naturalW, naturalH, true);
    let cleared = 0;
    for (let i = 0; i < padding.length; i++) {
      if (!padding[i]) {
        continue;
      }
      data[i * 4 + 3] = 0;
      cleared += 1;
    }

    if (!cleared) {
      canvas.remove();
      return false;
    }

    ctx.putImageData(imageData, 0, 0);
    img.dataset.avatarPaddingCleared = '1';
    img.src = canvas.toDataURL('image/png');
    canvas.remove();
    return true;
  } catch (err) {
    canvas.remove();
    return false;
  }
}

function sampleImage(img) {
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) {
    return null;
  }

  const scale = Math.min(1, SAMPLE_MAX / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return null;
  }

  try {
    ctx.drawImage(img, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    const analysis = analyzeAvatarPixels(imageData.data, width, height);
    canvas.remove();
    return {
      analysis,
      naturalW,
      naturalH,
      sampleW: width,
      sampleH: height
    };
  } catch (err) {
    canvas.remove();
    return null;
  }
}

function resetAvatarImage(img) {
  img.style.position = '';
  img.style.left = '';
  img.style.top = '';
  img.style.width = '';
  img.style.height = '';
  img.style.maxWidth = '';
  img.style.maxHeight = '';
  img.style.transform = '';
  img.style.objectFit = '';
  img.classList.remove('saito-avatar-fitted');
}

function applyFullBleed(img) {
  resetAvatarImage(img);
  img.style.width = '100%';
  img.style.height = '100%';
  img.style.objectFit = 'contain';
  img.style.objectPosition = 'center center';
}

function applyContentFit(img, sample) {
  const frame = img.parentElement;
  if (!frame) {
    return;
  }

  const frameW = frame.clientWidth;
  const frameH = frame.clientHeight;
  if (!frameW || !frameH) {
    return;
  }

  const { analysis, naturalW, naturalH, sampleW, sampleH } = sample;
  const scaleX = naturalW / sampleW;
  const scaleY = naturalH / sampleH;
  const minX = analysis.minX * scaleX;
  const minY = analysis.minY * scaleY;
  const maxX = (analysis.maxX + 1) * scaleX;
  const maxY = (analysis.maxY + 1) * scaleY;
  const bboxW = Math.max(1, maxX - minX);
  const bboxH = Math.max(1, maxY - minY);
  const fit = Math.min(frameW / bboxW, frameH / bboxH);

  const drawW = naturalW * fit;
  const drawH = naturalH * fit;
  const bboxCenterX = ((minX + maxX) / 2) * fit;
  const bboxCenterY = ((minY + maxY) / 2) * fit;

  img.style.position = 'absolute';
  img.style.maxWidth = 'none';
  img.style.maxHeight = 'none';
  img.style.width = `${drawW}px`;
  img.style.height = `${drawH}px`;
  img.style.left = `${frameW / 2 - bboxCenterX}px`;
  img.style.top = `${frameH / 2 - bboxCenterY}px`;
  img.style.objectFit = 'fill';
  img.style.transform = 'none';
  img.classList.add('saito-avatar-fitted');
}

function bindAvatarFit(img) {
  if (!img || img.dataset.avatarFitBound === '1') {
    return;
  }
  img.dataset.avatarFitBound = '1';
  img.addEventListener('load', () => fitAvatarImage(img));

  const frame = img.parentElement;
  if (frame && typeof ResizeObserver !== 'undefined' && !frame.dataset.avatarFitObserved) {
    frame.dataset.avatarFitObserved = '1';
    const observer = new ResizeObserver(() => {
      const current = frame.querySelector('img');
      if (current) {
        fitAvatarImage(current);
      }
    });
    observer.observe(frame);
  }
}

function fitAvatarImage(img) {
  if (!img || typeof document === 'undefined') {
    return;
  }

  bindAvatarFit(img);

  if (!img.complete || !(img.naturalWidth || img.width)) {
    return;
  }

  if (knockoutLightPadding(img)) {
    return;
  }

  const sample = sampleImage(img);
  if (!sample) {
    applyFullBleed(img);
    return;
  }

  if (sample.analysis.fullBleed) {
    applyFullBleed(img);
    return;
  }

  applyContentFit(img, sample);
}

function fitGameAvatars(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return;
  }

  const images = root.querySelectorAll(
    '.playerbox-character-img, .game-playerbox .saito-identicon, .game-playerbox .playerbox-character img'
  );
  images.forEach((img) => fitAvatarImage(img));
}

module.exports = {
  analyzeAvatarPixels,
  fitAvatarImage,
  fitGameAvatars
};
