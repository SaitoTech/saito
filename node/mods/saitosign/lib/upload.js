const { pdfFromJpegs } = require('./image-pdf');

const ACCEPT = 'application/pdf,.pdf,image/jpeg,image/png,image/webp,image/gif,image/bmp,image/tiff,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.gif,.bmp,.tif,.tiff,.heic,.heif';
const CHOOSE_MESSAGE = 'Choose a PDF, a photo or scan (JPEG, PNG, TIFF), or a SaitoSign document.';
// 300 dots per inch on the long side of a Letter page.
const MAX_SIDE = 3300;
const MAX_PIXELS = 120e6;
const MAX_TIFF_PAGES = 200;
const JPEG_QUALITY = 0.92;

class UploadError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UploadError';
    this.code = 'upload';
  }
}

const OFFICE = [
  [/\.(docx?|docm|dotx?|odt|rtf|pages)$/i, 'word processor document'],
  [/\.(xlsx?|xlsm|ods|csv|numbers)$/i, 'spreadsheet'],
  [/\.(pptx?|odp|key)$/i, 'presentation']
];

// Not converted here: the layout could shift, and nobody should sign
// something that looks different from the original.
function officeMessage(name) {
  const found = OFFICE.find(([pattern]) => pattern.test(String(name || '')));
  return found
    ? `This is a ${found[1]}. Open it, choose "Save as PDF" (or Print, then "Save as PDF"), and upload the PDF.`
    : '';
}

// Goes by the content: file names and browser types are often wrong.
function pictureKind(bytes) {
  const text = String.fromCharCode(...bytes.slice(0, 16));
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (text.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (/^GIF8[79]a/.test(text)) return 'gif';
  if (text.startsWith('RIFF') && text.slice(8, 12) === 'WEBP') return 'webp';
  if (text.startsWith('II*\0') || text.startsWith('MM\0*')) return 'tiff';
  if (text.startsWith('BM') && text.slice(6, 10) === '\0\0\0\0') return 'bmp';
  if (text.slice(4, 8) === 'ftyp' && /^(heic|heix|heim|heis|hevc|mif1|msf1|avif)/.test(text.slice(8))) return 'heic';
  return '';
}

async function jpegFrom(source, width, height, turn = 0) {
  if (!width || !height || width * height > MAX_PIXELS) {
    throw new UploadError('This picture is too large to open here. Save a smaller copy, or save it as a PDF, and upload that.');
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = turn % 180 ? h : w;
  canvas.height = turn % 180 ? w : h;
  const context = canvas.getContext('2d');
  // See-through areas would turn black in a JPEG.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((turn * Math.PI) / 180);
  context.drawImage(source, -w / 2, -h / 2, w, h);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) {
    throw new Error('jpeg');
  }
  const image = { width: canvas.width, height: canvas.height, bytes: new Uint8Array(await blob.arrayBuffer()) };
  canvas.width = 0;
  canvas.height = 0;
  return image;
}

async function pagesFromTiff(bytes) {
  const UTIF = require('utif2');
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  // Bit 1 of tag 254 marks a thumbnail of another page.
  const entries = UTIF.decode(buffer).filter((entry) => entry.t256 && !(entry.t254?.[0] & 1));
  if (entries.length > MAX_TIFF_PAGES) {
    throw new UploadError(`This TIFF has more than ${MAX_TIFF_PAGES} pages. Save it as a PDF and upload that.`);
  }
  const pages = [];
  for (const entry of entries) {
    if (entry.t256[0] * entry.t257[0] > MAX_PIXELS) {
      throw new UploadError('This picture is too large to open here. Save a smaller copy, or save it as a PDF, and upload that.');
    }
    UTIF.decodeImage(buffer, entry, entries);
    const canvas = document.createElement('canvas');
    canvas.width = entry.width;
    canvas.height = entry.height;
    const rgba = new Uint8ClampedArray(UTIF.toRGBA8(entry));
    canvas.getContext('2d').putImageData(new ImageData(rgba, entry.width, entry.height), 0, 0);
    // Faxes often have fewer dots down the page than across it.
    const across = Number(entry.t282?.[0]) || 1;
    const down = Number(entry.t283?.[0]) || 1;
    const stretch = across / down > 0.2 && across / down < 5 ? across / down : 1;
    const turn = { 3: 180, 6: 90, 8: 270 }[entry.t274?.[0]] || 0;
    pages.push(await jpegFrom(canvas, entry.width, Math.round(entry.height * stretch), turn));
    delete entry.data;
  }
  return pages;
}

async function pagesFromPicture(file) {
  // Phone photos carry a "this way up" note, which the browser applies here.
  const bitmap = await createImageBitmap(file);
  try {
    return [await jpegFrom(bitmap, bitmap.width, bitmap.height)];
  } finally {
    bitmap.close();
  }
}

// Returns a PDF for a picture, and any other file as it is. The picture is
// redrawn, so the place and phone details stored in a photo are not passed on
// to the other signers.
async function prepareUpload(file) {
  const kind = pictureKind(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
  if (!kind) {
    const message = officeMessage(file.name);
    if (message) {
      throw new UploadError(message);
    }
    return file;
  }
  let pages;
  try {
    pages = kind === 'tiff'
      ? await pagesFromTiff(new Uint8Array(await file.arrayBuffer()))
      : await pagesFromPicture(file);
    if (!pages.length) {
      throw new Error('no pages');
    }
  } catch (err) {
    if (err instanceof UploadError) {
      throw err;
    }
    throw new UploadError(kind === 'heic'
      ? 'This browser cannot open iPhone (HEIC) photos. Save the photo as a JPEG, or open SaitoSign on the iPhone itself, and try again.'
      : 'That picture could not be opened. It may be damaged. Try saving it as a PDF and upload that.');
  }
  const name = `${String(file.name || 'picture').replace(/\.[^.]+$/, '') || 'picture'}.pdf`;
  return new File([pdfFromJpegs(pages)], name, { type: 'application/pdf' });
}

module.exports = { ACCEPT, CHOOSE_MESSAGE, UploadError, officeMessage, pictureKind, prepareUpload };
