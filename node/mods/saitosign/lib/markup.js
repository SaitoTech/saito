// Marks the sender makes on the pages before sending: a price struck out and
// a new one typed beside it, a clause added, a box ticked. Asked for by
// Arnold (September and December): a counter-offer is a signed PDF that is
// changed and signed again.
//
// While the document is being prepared, marks are kept apart in
// record.markup, so they can be moved or removed. When it is locked for
// signing they are drawn into the PDF itself (applyMarkup). From then on they
// are part of the pages: everyone sees, signs and downloads the same thing,
// and the document's fingerprint covers them.
const { isProtectedPdf, unlockPdf, unlockLibrary } = require('./protected-pdf');

const TYPES = ['strike', 'text', 'highlight', 'line', 'draw', 'ellipse', 'cross'];
const COLORS = { black: '#111111', blue: '#1d4ed8', red: '#c1121f' };
const HIGHLIGHT = '#ffe600';
const MIN_TEXT = 6;
const MAX_TEXT = 48;
const DEFAULT_TEXT = 11;
const LINE_HEIGHT = 1.2;
// Where the first line's letters stand, as a share of the text size.
const ASCENT = 0.92;

function number(value, min, max, fallback) {
  const next = Number(value);
  return value !== null && value !== '' && Number.isFinite(next) ? Math.min(max, Math.max(min, next)) : fallback;
}

// Positions are shares of the page as it is seen; points inside a mark are
// shares of the mark's own box. Sizes are in points.
function cleanMark(mark, index) {
  const type = String(mark?.type || '');
  const page = Number(mark?.page);
  if (!TYPES.includes(type) || !Number.isInteger(page) || page < 1) return null;
  const next = {
    id: Number.isInteger(Number(mark.id)) && Number(mark.id) > 0 ? Number(mark.id) : index + 1,
    type,
    page,
    x: number(mark.x, 0, 1, 0),
    y: number(mark.y, 0, 1, 0),
    width: number(mark.width, 0, 1, 0),
    height: number(mark.height, 0, 1, 0),
    color: COLORS[mark.color] ? mark.color : 'black'
  };
  if (type === 'text') {
    next.text = String(mark.text || '').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\u0000-\u0009\u000b-\u001f]/g, '').slice(0, 5000);
    next.size = number(mark.size, MIN_TEXT, MAX_TEXT, DEFAULT_TEXT);
    next.lines = (Array.isArray(mark.lines) ? mark.lines : next.text.split('\n')).slice(0, 500).map((line) => String(line).replace(/[\u0000-\u001f]/g, ' '));
    if (Number(mark.wrap) > 0) next.wrap = number(mark.wrap, 0.02, 1, 1);
    if (!next.text.trim()) return null;
  } else if (type !== 'ellipse') {
    next.strokes = (Array.isArray(mark.strokes) ? mark.strokes : []).slice(0, 200)
      .map((stroke) => (Array.isArray(stroke) ? stroke : []).slice(0, 4000)
        .map((point) => [number(point?.[0], 0, 1, 0), number(point?.[1], 0, 1, 0)]))
      .filter((stroke) => stroke.length > 1);
    if (!next.strokes.length) return null;
  }
  return next;
}

function cleanMarkup(list) {
  return (Array.isArray(list) ? list : []).slice(0, 2000).map(cleanMark).filter(Boolean);
}

function hasMarkup(record) {
  return Array.isArray(record?.markup) && record.markup.length > 0;
}

function strokeWidth(type) {
  return type === 'draw' ? 1.5 : type === 'cross' ? 1.6 : 1.2;
}

// Breaks text into lines no wider than `width`. Spaces typed by the user at
// the start of a line are kept; a word too long for a line is cut.
function wrapLines(text, width, measure) {
  const lines = [];
  String(text || '').split('\n').forEach((paragraph) => {
    let line = '';
    paragraph.split(/( +)/).filter((part) => part !== '').forEach((part) => {
      if (!line || measure(line + part) <= width) {
        line += part;
      } else if (/^ +$/.test(part)) {
        lines.push(line);
        line = '';
        return;
      } else {
        lines.push(line.replace(/ +$/, ''));
        line = part;
      }
      while (measure(line) > width && Array.from(line).length > 1) {
        const letters = Array.from(line);
        let count = letters.length - 1;
        while (count > 1 && measure(letters.slice(0, count).join('')) > width) count -= 1;
        lines.push(letters.slice(0, count).join(''));
        line = letters.slice(count).join('');
      }
    });
    lines.push(line);
  });
  return lines;
}

function hexColor(lib, hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  return lib.rgb(r, g, b);
}

// The page as it is seen: scans are often stored sideways.
function visiblePage(page) {
  const { x, y, width, height } = page.getCropBox();
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const matrix = {
    90: [0, 1, -1, 0, x + width, y],
    180: [-1, 0, 0, -1, x + width, y + height],
    270: [0, -1, 1, 0, x, y + height]
  }[turn] || [1, 0, 0, 1, x, y];
  const sideways = turn === 90 || turn === 270;
  return { matrix, width: sideways ? height : width, height: sideways ? width : height };
}

// Text the PDF's standard font has no letters for (Chinese, Arabic, ...) is
// drawn as a sharp picture of what the sender saw on the screen.
async function textPicture(mark, color) {
  if (typeof document === 'undefined') {
    throw new Error('This text can only be prepared in a browser.');
  }
  const scale = 4;
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d');
  const font = `${mark.size * scale}px Arial, Helvetica, sans-serif`;
  pen.font = font;
  canvas.width = Math.ceil(Math.max(1, ...mark.lines.map((line) => pen.measureText(line).width)) + scale * 2);
  canvas.height = Math.ceil((mark.lines.length * LINE_HEIGHT + 0.3) * mark.size * scale);
  pen.font = font;
  pen.fillStyle = color;
  mark.lines.forEach((line, index) => pen.fillText(line, 0, (index * LINE_HEIGHT + ASCENT) * mark.size * scale));
  return { png: canvas.toDataURL('image/png'), width: canvas.width / scale, height: canvas.height / scale };
}

async function drawMark(lib, pdf, page, font, mark, size) {
  const left = mark.x * size.width;
  const top = size.height - mark.y * size.height;
  const width = mark.width * size.width;
  const height = mark.height * size.height;
  const hex = COLORS[mark.color];
  const color = hexColor(lib, hex);
  if (mark.type === 'text') {
    // Asked letter by letter: this library prints "?" for one it lacks, without
    // complaining.
    const known = new Set(font.getCharacterSet());
    const plain = mark.lines.every((line) => Array.from(line).every((char) => known.has(char.codePointAt(0))));
    if (!plain) {
      const picture = await textPicture(mark, hex);
      const image = await pdf.embedPng(picture.png);
      page.drawImage(image, { x: left, y: top - picture.height, width: picture.width, height: picture.height });
      return;
    }
    mark.lines.forEach((line, index) => {
      if (line) page.drawText(line, { x: left, y: top - (index * LINE_HEIGHT + ASCENT) * mark.size, size: mark.size, font, color });
    });
    return;
  }
  if (mark.type === 'ellipse') {
    page.drawEllipse({ x: left + width / 2, y: top - height / 2, xScale: width / 2, yScale: height / 2, borderWidth: 1.5, borderColor: color });
    return;
  }
  const points = (stroke) => stroke.map(([px, py]) => [left + px * width, top - py * height]);
  if (mark.type === 'highlight') {
    mark.strokes.map(points).forEach((stroke) => {
      const [[x1, y1], [x2, y2]] = [stroke[0], stroke[stroke.length - 1]];
      page.drawRectangle({ x: Math.min(x1, x2), y: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1), color: hexColor(lib, HIGHLIGHT), blendMode: lib.BlendMode.Multiply });
    });
    return;
  }
  page.pushOperators(
    lib.pushGraphicsState(), lib.setStrokingColor(color), lib.setLineWidth(strokeWidth(mark.type)),
    lib.setLineCap(lib.LineCapStyle.Round), lib.setLineJoin(lib.LineJoinStyle.Round),
    ...mark.strokes.map(points).flatMap((stroke) => [
      lib.moveTo(...stroke[0]), ...stroke.slice(1).map((point) => lib.lineTo(...point)), lib.stroke()
    ]),
    lib.popGraphicsState()
  );
}

// Draws these marks into one PDF. `marks` count pages from 1 within the file.
async function markPdf(bytes, marks) {
  const lib = await unlockLibrary();
  const { PDFDocument, StandardFonts } = lib;
  let head = '';
  for (let at = 0; at < bytes.length; at += 32768) head += String.fromCharCode(...bytes.subarray(at, at + 32768));
  const open = isProtectedPdf(head) ? await unlockPdf(bytes) : bytes;
  let pdf = await PDFDocument.load(open, { updateMetadata: false });
  const pages = pdf.getPageCount();
  // Fields of a fillable form are painted over the page, so a line through a
  // filled-in price would lie under it. Made part of the page first.
  if (pdf.catalog.getAcroForm()) {
    try {
      if (pdf.getForm().getFields().length) pdf.getForm().flatten();
    } catch (err) {
      console.warn('SaitoSign could not flatten a form:', err?.message || err);
      pdf = await PDFDocument.load(open, { updateMetadata: false });
    }
  }
  const font = marks.some((mark) => mark.type === 'text') ? await pdf.embedFont(StandardFonts.Helvetica) : null;
  for (const mark of marks) {
    if (mark.page > pages) throw new Error('A change is on a page that does not exist.');
    const page = pdf.getPage(mark.page - 1);
    const size = visiblePage(page);
    page.pushOperators(lib.pushGraphicsState(), lib.concatTransformationMatrix(...size.matrix));
    await drawMark(lib, pdf, page, font, mark, size);
    page.pushOperators(lib.popGraphicsState());
  }
  const saved = await pdf.save({ useObjectStreams: false });
  if ((await PDFDocument.load(saved, { updateMetadata: false })).getPageCount() !== pages) {
    throw new Error('The changed PDF does not have the same pages.');
  }
  return saved;
}

function pictureUrl(bytes, name) {
  return typeof window !== 'undefined' && typeof URL?.createObjectURL === 'function'
    ? URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' })) : '';
}

// Called just before the document is locked. Nothing changes if it fails.
// The clean pages are remembered, in this tab only, so the sender can go back.
async function applyMarkup(record) {
  const marks = cleanMarkup(record?.markup);
  if (!marks.length) {
    delete record?.markup;
    return false;
  }
  const before = record.document.pdf;
  const next = [];
  let first = 1;
  for (const entry of before) {
    const count = Number(entry.page_count) || 0;
    const start = first;
    const mine = marks.filter((mark) => mark.page >= start && mark.page < start + count)
      .map((mark) => ({ ...mark, page: mark.page - start + 1 }));
    first += count;
    if (!mine.length) {
      next.push(entry);
      continue;
    }
    const bytes = await markPdf(Uint8Array.from(Buffer.from(entry.pdf, 'base64')), mine);
    next.push({ ...entry, pdf: Buffer.from(bytes).toString('base64'), url: pictureUrl(bytes) });
  }
  if (marks.some((mark) => mark.page >= first)) throw new Error('A change is on a page that does not exist.');
  Object.defineProperty(record, 'unmarked', { value: { pdf: before, markup: marks }, configurable: true, enumerable: false, writable: true });
  record.document.pdf = next;
  delete record.markup;
  return true;
}

// Back to clean pages with movable marks. The caller signs the draft again.
function restoreMarkup(record) {
  if (!record?.unmarked || record.finalized) return false;
  record.document.pdf = record.unmarked.pdf;
  record.markup = record.unmarked.markup;
  delete record.unmarked;
  return true;
}

module.exports = {
  TYPES, COLORS, HIGHLIGHT, MIN_TEXT, MAX_TEXT, DEFAULT_TEXT, LINE_HEIGHT, ASCENT,
  cleanMark, cleanMarkup, hasMarkup, strokeWidth, wrapLines, markPdf, applyMarkup, restoreMarkup
};
