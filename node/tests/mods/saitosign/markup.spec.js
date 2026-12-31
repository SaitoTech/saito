const assert = require('node:assert/strict');
const test = require('node:test');
const { PDFDocument, StandardFonts, degrees } = require('pdf-lib');
const { applyMarkup, cleanMarkup, restoreMarkup, wrapLines } = require('../../../mods/saitosign/lib/markup');
const { finalizeDocument } = require('../../../mods/saitosign/lib/auth');
const { copy } = require('../../../mods/saitosign/lib/document');

async function record(rotate = 0, fillable = false) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  page.setRotation(degrees(rotate));
  page.drawText('Price $500,000', { x: 60, y: 700, size: 12, font: await pdf.embedFont(StandardFonts.Helvetica) });
  if (fillable) {
    const field = pdf.getForm().createTextField('price');
    field.setText('$500,000');
    field.addToPage(page, { x: 60, y: 600, width: 100, height: 20 });
  }
  const file = { name: 'A.pdf', pdf: Buffer.from(await pdf.save()).toString('base64'), page_count: 1, page_width: 612, page_height: 792, url: '' };
  return { document: { name: 'A.pdf', pdf: [file], page_count: 1 }, users: [], actions: [], creator: 'me' };
}

const strike = { id: 1, type: 'strike', page: 1, x: 0.1, y: 0.1, width: 0.2, height: 0, strokes: [[[0, 0], [1, 0]]] };
const price = { id: 2, type: 'text', page: 1, x: 0.4, y: 0.1, size: 12, text: '$520,000' };

async function words(doc) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const file = await pdfjs.getDocument({ data: new Uint8Array(Buffer.from(doc.document.pdf[0].pdf, 'base64')), useSystemFonts: true }).promise;
  const page = await file.getPage(1);
  const view = page.getViewport({ scale: 1 });
  return (await page.getTextContent()).items.filter((item) => item.str.trim())
    .map((item) => ({ text: item.str, at: view.convertToViewportPoint(item.transform[4], item.transform[5]), size: view }));
}

test('marks become part of the pages, and the sender can go back to clean ones', async () => {
  const doc = await record();
  const clean = doc.document.pdf[0].pdf;
  doc.markup = [strike, price];
  assert.equal(await applyMarkup(doc), true);
  assert.equal(doc.markup, undefined);
  assert.notEqual(doc.document.pdf[0].pdf, clean);
  assert.deepEqual((await words(doc)).map((word) => word.text), ['Price $500,000', '$520,000']);
  assert.equal(JSON.stringify(copy(doc)).includes('unmarked'), false);
  assert.equal(restoreMarkup(doc), true);
  assert.equal(doc.document.pdf[0].pdf, clean);
  assert.equal(doc.markup.length, 2);
});

test('on pages stored sideways, text lands where it was placed, upright', async () => {
  for (const rotate of [0, 90, 180, 270]) {
    const doc = await record(rotate);
    doc.markup = [price];
    await applyMarkup(doc);
    const { at, size } = (await words(doc)).find((word) => word.text === '$520,000');
    assert.ok(Math.abs(at[0] / size.width - 0.4) < 0.01, `x on a page turned ${rotate}`);
    assert.ok(Math.abs((at[1] - 12 * 0.92) / size.height - 0.1) < 0.01, `y on a page turned ${rotate}`);
  }
});

test('a filled-in form field becomes part of the page, so a strikeout is not hidden under it', async () => {
  const doc = await record(0, true);
  doc.markup = [strike];
  await applyMarkup(doc);
  const out = await PDFDocument.load(Buffer.from(doc.document.pdf[0].pdf, 'base64'));
  assert.equal(out.getForm().getFields().length, 0);
  assert.ok((await words(doc)).some((word) => word.text === '$500,000'));
});

test('text the PDF font cannot write is never replaced by question marks', async () => {
  const doc = await record();
  const clean = doc.document.pdf[0].pdf;
  doc.markup = [{ ...price, text: '价格 520,000' }];
  // Drawn as a picture in a browser; there is no browser here, so it must refuse.
  await assert.rejects(applyMarkup(doc), /browser/);
  assert.equal(doc.document.pdf[0].pdf, clean);
  assert.equal(doc.markup.length, 1);
});

test('a document is never locked while marks are not yet on its pages', async () => {
  const doc = await record();
  doc.markup = [strike];
  assert.equal(await finalizeDocument({}, doc, 'me'), false);
  assert.equal(doc.finalized, undefined);
});

test('a mark on a page that does not exist stops everything', async () => {
  const doc = await record();
  doc.markup = [strike, { ...price, page: 4 }];
  await assert.rejects(applyMarkup(doc));
  assert.equal(doc.markup.length, 2);
});

test('marks from a saved draft are cleaned before use', () => {
  const [mark] = cleanMarkup([{ ...price, color: '"><script>', size: 9999, x: 'NaN', extra: 1 }, { type: 'evil', page: 1 }, { ...strike, strokes: [] }, null]);
  assert.equal(mark.color, 'black');
  assert.equal(mark.size, 48);
  assert.equal(mark.x, 0);
  assert.equal(mark.extra, undefined);
  assert.equal(cleanMarkup([{ type: 'evil', page: 1 }, null, { ...strike, strokes: [] }]).length, 0);
});

test('long text wraps at words, and keeps the lines the user typed', () => {
  const measure = (text) => text.length;
  assert.deepEqual(wrapLines('one two three\n\nfour', 8, measure), ['one two', 'three', '', 'four']);
  assert.deepEqual(wrapLines('abcdefghij', 4, measure), ['abcd', 'efgh', 'ij']);
});
