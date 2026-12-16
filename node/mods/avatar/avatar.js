const ModTemplate = require('../../lib/templates/modtemplate');

// Poker, Word Blocks, and Chess draw player portraits in a square box
// (12rem, object-fit: cover). Five of the six portraits in each game are
// 1254×1254; player1 is 1283×1226 and is cover-cropped into that same square.
const PLAYERBOX_IMAGE_PX = 1254;

// Browser.resizeImg default byte budget for an image stored on a transaction.
const PLAYERBOX_IMAGE_TARGET_KB = 512;

const NFT_TYPE = 'avatar-nft';

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('unreadable image'));
    img.src = src;
  });
}

async function squarePlayerboxImage(dataUri) {
  const img = await loadImage(dataUri);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;

  if (
    width === PLAYERBOX_IMAGE_PX &&
    height === PLAYERBOX_IMAGE_PX &&
    /^data:image\/jpeg/i.test(dataUri)
  ) {
    return dataUri;
  }

  const side = Math.min(width, height);
  const sx = Math.floor((width - side) / 2);
  const sy = Math.floor((height - side) / 2);
  const canvas = document.createElement('canvas');
  canvas.width = PLAYERBOX_IMAGE_PX;
  canvas.height = PLAYERBOX_IMAGE_PX;
  canvas
    .getContext('2d')
    .drawImage(img, sx, sy, side, side, 0, 0, PLAYERBOX_IMAGE_PX, PLAYERBOX_IMAGE_PX);

  let quality = 1;
  let last = Infinity;
  let out = canvas.toDataURL('image/jpeg', quality);
  while (out.length / 1024 > PLAYERBOX_IMAGE_TARGET_KB && out.length < last) {
    last = out.length;
    quality *= 0.9;
    out = canvas.toDataURL('image/jpeg', quality);
  }

  canvas.remove();
  return out;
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

    return null;
  }

  async prepareImage(file) {
    if (typeof file !== 'string' || !/^data:image\//i.test(file)) {
      salert('Attach an image to create an Avatar NFT');
      return false;
    }

    try {
      return await squarePlayerboxImage(file);
    } catch (err) {
      console.error('Avatar: image failed', err);
      salert('Unable to process the selected image');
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
