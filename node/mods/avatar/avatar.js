const ModTemplate = require('../../lib/templates/modtemplate');

const AVATAR_IMAGE_PX = 1000;
const AVATAR_CONTENT_PX = 900;
const AVATAR_SAFETY_MARGIN_PX = 10;
const AVATAR_CENTER = AVATAR_IMAGE_PX / 2;
const ANALYSIS_MAX_PX = 1000;
const ALPHA_TRANSPARENT = 16;
const CORNER_PATCH = 4;
const NFT_TYPE = 'avatar-nft';
const LOCAL_AVATARS = [
  '/saito/img/avatars/player1.png',
  '/saito/img/avatars/player2.png',
  '/saito/img/avatars/player3.png',
  '/saito/img/avatars/player4.png',
  '/saito/img/avatars/player5.png',
  '/saito/img/avatars/player6.png'
];

function avatarSrcForPublicKey(publicKey) {
  let hash = 0;
  for (let i = 0; i < publicKey.length; i++) {
    hash = (hash * 33 + publicKey.charCodeAt(i)) >>> 0;
  }
  return LOCAL_AVATARS[hash % LOCAL_AVATARS.length];
}

let lastNormalizedUri = '';

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      img.src = '';
      reject(new Error('unreadable'));
    };
    img.src = src;
  });
}

async function normalizeImage(dataUri) {
  if (dataUri === lastNormalizedUri) {
    return dataUri;
  }

  if (!/^data:image\/png[;,]/i.test(dataUri)) {
    throw new Error('png-required');
  }

  const img = await loadImage(dataUri);
  const sourceWidth = img.naturalWidth || img.width;
  const sourceHeight = img.naturalHeight || img.height;
  let analysisCanvas = null;
  let outputCanvas = null;

  try {
    if (sourceWidth < 8 || sourceHeight < 8) {
      throw new Error('unsafe');
    }

    // Analysis canvas: inspect alpha at a bounded resolution.
    const analysisScale = Math.min(1, ANALYSIS_MAX_PX / Math.max(sourceWidth, sourceHeight));
    const analysisWidth = Math.max(1, Math.round(sourceWidth * analysisScale));
    const analysisHeight = Math.max(1, Math.round(sourceHeight * analysisScale));
    const scaleX = analysisWidth / sourceWidth;
    const scaleY = analysisHeight / sourceHeight;

    analysisCanvas = document.createElement('canvas');
    analysisCanvas.width = analysisWidth;
    analysisCanvas.height = analysisHeight;
    const analysisCtx = analysisCanvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });
    if (!analysisCtx) {
      throw new Error('png-encode');
    }
    analysisCtx.imageSmoothingEnabled = true;
    analysisCtx.imageSmoothingQuality = 'high';
    analysisCtx.clearRect(0, 0, analysisWidth, analysisHeight);
    analysisCtx.drawImage(img, 0, 0, analysisWidth, analysisHeight);
    const analysisData = analysisCtx.getImageData(0, 0, analysisWidth, analysisHeight).data;

    analysisCanvas.width = 0;
    analysisCanvas.height = 0;
    analysisCanvas.remove();
    analysisCanvas = null;

    const alphaAt = (x, y) => analysisData[(y * analysisWidth + x) * 4 + 3];
    const isVisible = (x, y) => alphaAt(x, y) >= ALPHA_TRANSPARENT;

    // Visible bounds from alpha.
    let minX = analysisWidth;
    let minY = analysisHeight;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < analysisHeight; y++) {
      for (let x = 0; x < analysisWidth; x++) {
        if (isVisible(x, y)) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) {
      throw new Error('unsafe');
    }

    const boundsWidth = maxX - minX + 1;
    const boundsHeight = maxY - minY + 1;
    const boundsCenterX = (minX + maxX + 1) / 2;
    const boundsCenterY = (minY + maxY + 1) / 2;

    const sourceMinX = minX / scaleX;
    const sourceMinY = minY / scaleY;
    const sourceMaxX = (maxX + 1) / scaleX;
    const sourceMaxY = (maxY + 1) / scaleY;
    const sourceBoundsWidth = boundsWidth / scaleX;
    const sourceBoundsHeight = boundsHeight / scaleY;
    const sourceBoundsCenterX = boundsCenterX / scaleX;
    const sourceBoundsCenterY = boundsCenterY / scaleY;

    // Transparent exterior: all four corner patches must be clear.
    const cornerPatch = Math.max(1, Math.min(CORNER_PATCH, analysisWidth, analysisHeight));
    const cornerTransparent = (originX, originY) => {
      for (let y = originY; y < originY + cornerPatch; y++) {
        for (let x = originX; x < originX + cornerPatch; x++) {
          if (alphaAt(x, y) >= ALPHA_TRANSPARENT) {
            return false;
          }
        }
      }
      return true;
    };
    const transparentExterior =
      cornerTransparent(0, 0) &&
      cornerTransparent(analysisWidth - cornerPatch, 0) &&
      cornerTransparent(0, analysisHeight - cornerPatch) &&
      cornerTransparent(analysisWidth - cornerPatch, analysisHeight - cornerPatch);

    // Circle detection is used only for scale and position. Clean rows are
    // those whose opaque span already ends in transparency, so a hat or
    // shoulder on other rows does not inflate the measured diameter.
    let sourceCircle = null;
    if (transparentExterior) {
      const rowSpan = (y) => {
        let left = -1;
        let right = -1;
        for (let x = 0; x < analysisWidth; x++) {
          if (isVisible(x, y)) {
            if (left < 0) {
              left = x;
            }
            right = x;
          }
        }
        if (left < 0) {
          return null;
        }
        return { y, left, right, width: right - left + 1, cx: (left + right + 1) / 2 };
      };

      const cleanSpans = [];
      for (let y = minY; y <= maxY; y++) {
        const span = rowSpan(y);
        if (!span) {
          continue;
        }
        const leftX = span.left - 2;
        const rightX = span.right + 2;
        const leftClear = leftX < 0 || !isVisible(leftX, span.y);
        const rightClear = rightX >= analysisWidth || !isVisible(rightX, span.y);
        if (leftClear && rightClear) {
          cleanSpans.push(span);
        }
      }

      if (cleanSpans.length >= 5) {
        const runs = [];
        let currentRun = [];
        for (const span of cleanSpans) {
          const prev = currentRun[currentRun.length - 1];
          const similar =
            prev &&
            span.y === prev.y + 1 &&
            Math.abs(span.width - prev.width) <= Math.max(3, prev.width * 0.06);
          if (!currentRun.length || similar) {
            currentRun.push(span);
          } else {
            if (currentRun.length >= 5) {
              runs.push(currentRun);
            }
            currentRun = [span];
          }
        }
        if (currentRun.length >= 5) {
          runs.push(currentRun);
        }

        let bestCircle = null;
        for (const run of runs) {
          const maxWidth = Math.max(...run.map((span) => span.width));
          const equator = run.filter((span) => span.width >= maxWidth * 0.97);
          if (equator.length < 3) {
            continue;
          }

          const equatorWidths = equator.map((span) => span.width).sort((a, b) => a - b);
          const equatorCenters = equator.map((span) => span.cx).sort((a, b) => a - b);
          const equatorRows = equator.map((span) => span.y).sort((a, b) => a - b);
          const diameter = equatorWidths[Math.floor(equatorWidths.length / 2)];
          const cx = equatorCenters[Math.floor(equatorCenters.length / 2)];
          const cy = equatorRows[Math.floor(equatorRows.length / 2)];
          const radius = diameter / 2;

          if (diameter < Math.min(analysisWidth, analysisHeight) * 0.28) {
            continue;
          }

          const widthSpread =
            Math.max(...equator.map((span) => span.width)) -
            Math.min(...equator.map((span) => span.width));
          if (widthSpread > diameter * 0.08) {
            continue;
          }

          const probeY = Math.round(cy - radius * 0.55);
          if (probeY >= 0 && probeY < analysisHeight) {
            const probe = rowSpan(probeY);
            const expected =
              2 * Math.sqrt(Math.max(0, radius * radius - (probeY - cy) * (probeY - cy)));
            if (probe && Math.abs(probe.width - expected) > diameter * 0.18) {
              continue;
            }
          }

          let interiorHits = 0;
          let interiorTotal = 0;
          const interiorRadius = radius * 0.9;
          const sampleStep = Math.max(1, Math.round(interiorRadius / 18));
          const interiorR2 = interiorRadius * interiorRadius;
          for (let y = 0; y < analysisHeight; y += sampleStep) {
            for (let x = 0; x < analysisWidth; x += sampleStep) {
              const dx = x + 0.5 - cx;
              const dy = y + 0.5 - cy;
              if (dx * dx + dy * dy > interiorR2) {
                continue;
              }
              interiorTotal += 1;
              if (isVisible(x, y)) {
                interiorHits += 1;
              }
            }
          }
          const interior = interiorTotal ? interiorHits / interiorTotal : 0;
          if (interior < 0.8) {
            continue;
          }

          const offset = (radius * 1.08) / Math.SQRT2;
          const diagonalSamples = [
            [cx - offset, cy - offset],
            [cx + offset, cy - offset],
            [cx - offset, cy + offset],
            [cx + offset, cy + offset]
          ];
          let clearDiagonals = 0;
          for (const [sampleX, sampleY] of diagonalSamples) {
            const ix = Math.round(sampleX);
            const iy = Math.round(sampleY);
            if (
              ix < 0 ||
              iy < 0 ||
              ix >= analysisWidth ||
              iy >= analysisHeight ||
              !isVisible(ix, iy)
            ) {
              clearDiagonals += 1;
            }
          }
          if (clearDiagonals < 3) {
            continue;
          }

          if (!bestCircle || diameter > bestCircle.diameter) {
            bestCircle = { cx, cy, diameter };
          }
        }

        if (bestCircle) {
          sourceCircle = {
            cx: bestCircle.cx / scaleX,
            cy: bestCircle.cy / scaleY,
            diameter: bestCircle.diameter / scaleX
          };
        }
      }
    }

    // Placement: circular avatars use the detected circle; otherwise fit
    // visible bounds into the 900 px content area.
    let scale;
    let dx;
    let dy;
    if (sourceCircle) {
      const targetScale = AVATAR_CONTENT_PX / sourceCircle.diameter;
      const inner = AVATAR_CENTER - AVATAR_SAFETY_MARGIN_PX;
      const limits = [];
      // One extra pixel covers canvas smoothing beyond the measured alpha bounds.
      const paddedMinX = sourceMinX - 1;
      const paddedMinY = sourceMinY - 1;
      const paddedMaxX = sourceMaxX + 1;
      const paddedMaxY = sourceMaxY + 1;
      if (sourceCircle.cx > paddedMinX) {
        limits.push(inner / (sourceCircle.cx - paddedMinX));
      }
      if (paddedMaxX > sourceCircle.cx) {
        limits.push(inner / (paddedMaxX - sourceCircle.cx));
      }
      if (sourceCircle.cy > paddedMinY) {
        limits.push(inner / (sourceCircle.cy - paddedMinY));
      }
      if (paddedMaxY > sourceCircle.cy) {
        limits.push(inner / (paddedMaxY - sourceCircle.cy));
      }
      const maxScale = limits.length ? Math.min(...limits) : Infinity;
      scale = Math.min(targetScale, maxScale);
      dx = AVATAR_CENTER - sourceCircle.cx * scale;
      dy = AVATAR_CENTER - sourceCircle.cy * scale;
    } else {
      scale = Math.min(
        AVATAR_CONTENT_PX / sourceBoundsWidth,
        AVATAR_CONTENT_PX / sourceBoundsHeight
      );
      dx = AVATAR_CENTER - sourceBoundsCenterX * scale;
      dy = AVATAR_CENTER - sourceBoundsCenterY * scale;
    }

    if (
      sourceWidth === AVATAR_IMAGE_PX &&
      sourceHeight === AVATAR_IMAGE_PX &&
      Math.abs(scale - 1) < 0.01 &&
      Math.abs(dx) < 1 &&
      Math.abs(dy) < 1
    ) {
      lastNormalizedUri = dataUri;
      return dataUri;
    }

    // Draw the entire original image onto a transparent 1000 x 1000 canvas.
    outputCanvas = document.createElement('canvas');
    outputCanvas.width = AVATAR_IMAGE_PX;
    outputCanvas.height = AVATAR_IMAGE_PX;
    const outputCtx = outputCanvas.getContext('2d', { alpha: true, colorSpace: 'srgb' });
    if (!outputCtx) {
      throw new Error('png-encode');
    }
    outputCtx.imageSmoothingEnabled = true;
    outputCtx.imageSmoothingQuality = 'high';
    outputCtx.clearRect(0, 0, AVATAR_IMAGE_PX, AVATAR_IMAGE_PX);
    outputCtx.drawImage(img, dx, dy, sourceWidth * scale, sourceHeight * scale);

    const blob = await new Promise((resolve) => {
      outputCanvas.toBlob((result) => resolve(result), 'image/png');
    });
    if (!blob || blob.type !== 'image/png') {
      throw new Error('png-encode');
    }

    const encodedUri = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('png-encode'));
      reader.readAsDataURL(blob);
    });
    if (typeof encodedUri !== 'string' || !/^data:image\/png[;,]/i.test(encodedUri)) {
      throw new Error('png-encode');
    }

    lastNormalizedUri = encodedUri;
    return encodedUri;
  } finally {
    if (analysisCanvas) {
      analysisCanvas.width = 0;
      analysisCanvas.height = 0;
      analysisCanvas.remove();
    }
    if (outputCanvas) {
      outputCanvas.width = 0;
      outputCanvas.height = 0;
      outputCanvas.remove();
    }
    img.onload = null;
    img.onerror = null;
    img.src = '';
  }
}

class Avatar extends ModTemplate {
  constructor(app) {
    super(app);
    this.name = 'Avatar';
    this.slug = 'avatar';
    this.description = 'Avatar image NFTs for game player boxes.';
  }

  respondTo(type = '', obj = null) {
    if (type === 'saito-create-nft') {
      return {
        title: 'Avatar',
        class: [NFT_TYPE],
        upload_text: 'drag-and-drop image to upload',
        on_file_selected: (file) => this.prepareImage(file),
        createData: (file, metadata) => this.createAvatarData(file, metadata)
      };
    }

    if (type === 'game-nft-share') {
      return {
        nft_type: NFT_TYPE,
        auto_share: true,
        max: 1,
        require_enabled: true
      };
    }

    if (type === 'saito-enable-nft') {
      return obj?.nft_type === NFT_TYPE ? { nft_type: NFT_TYPE } : null;
    }

    if (type === 'onDomUpdated') {
      return {
        onDomUpdated: (addedNodes) => this.onDomUpdated(addedNodes)
      };
    }

    return null;
  }

  onDomUpdated(addedNodes) {
    const treat = (nodes) => {
      nodes.forEach((el) => {
        if (el.classList) {
          if (
            el.classList.contains('saito-identicon') &&
            !el.classList.contains('saito-avatar')
          ) {
            const publicKey = el.dataset?.id || el.getAttribute?.('data-id') || '';
            if (publicKey) {
              this.replaceIdenticon(el, publicKey);
            }
          }
        }
        if (el.childNodes && el.childNodes.length >= 1) {
          treat(el.childNodes);
        }
      });
    };

    treat(addedNodes);
  }

  replaceIdenticon(el, publicKey) {
    if (!el || el.tagName !== 'IMG') {
      return;
    }

    el.src = avatarSrcForPublicKey(publicKey);
    el.classList.add('saito-avatar');
  }

  async prepareImage(file) {
    if (typeof file !== 'string' || !/^data:image\//i.test(file)) {
      salert('Attach a PNG image to create an Avatar NFT');
      return false;
    }

    if (!/^data:image\/png[;,]/i.test(file) && file !== lastNormalizedUri) {
      salert('Avatar NFTs currently require a PNG image');
      return false;
    }

    try {
      return await normalizeImage(file);
    } catch (err) {
      console.error('Avatar: image failed', err);
      if (err && err.message === 'png-required') {
        salert('Avatar NFTs currently require a PNG image');
      } else if (err && err.message === 'png-encode') {
        salert('This browser could not encode the avatar as PNG');
      } else if (err && err.message === 'unsafe') {
        salert('This image cannot be normalized safely. Use a PNG that contains visible artwork.');
      } else if (err && err.message === 'unreadable') {
        salert('The selected image could not be read');
      } else {
        salert('Unable to process the selected image');
      }
      return false;
    }
  }

  async createAvatarData(file, metadata = {}) {
    const image = await this.prepareImage(metadata.image || file);
    if (!image) {
      return false;
    }
    return { image };
  }
}

module.exports = Avatar;
