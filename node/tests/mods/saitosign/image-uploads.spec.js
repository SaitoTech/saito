const assert = require('node:assert/strict');
const test = require('node:test');
const { PDFDocument } = require('pdf-lib');
const { pdfFromJpegs } = require('../../../mods/saitosign/lib/image-pdf');
const { officeMessage, pictureKind, prepareUpload } = require('../../../mods/saitosign/lib/upload');
const { openPdfs } = require('../../../mods/saitosign/lib/document');

// Only the size and the bytes matter here, not what the picture shows.
const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);

test('pictures become Letter pages, turned to suit each picture', async () => {
  const bytes = pdfFromJpegs([{ width: 1200, height: 1600, bytes: jpeg }, { width: 1600, height: 1200, bytes: jpeg }]);
  const read = await PDFDocument.load(bytes);
  assert.deepEqual(read.getPages().map((page) => page.getSize()), [{ width: 612, height: 792 }, { width: 792, height: 612 }]);
  const record = await openPdfs([new File([bytes], 'scan.pdf', { type: 'application/pdf' })]);
  assert.equal(record.document.page_count, 2);
});

test('pictures are recognised by their content, not their name', () => {
  const kind = (text) => pictureKind(Uint8Array.from(text, (char) => char.charCodeAt(0)));
  assert.equal(kind('\xff\xd8\xff\xe0'), 'jpeg');
  assert.equal(kind('\x89PNG\r\n\x1a\n'), 'png');
  assert.equal(kind('II*\0\b\0\0\0'), 'tiff');
  assert.equal(kind('MM\0*\0\0\0\b'), 'tiff');
  assert.equal(kind('\0\0\0\x18ftypheic'), 'heic');
  assert.equal(kind('%PDF-1.7'), '');
});

test('PDFs and SaitoSign files pass through unchanged; Word files get plain advice', async () => {
  const pdf = new File(['%PDF-1.7'], 'contract.pdf');
  assert.equal(await prepareUpload(pdf), pdf);
  const saved = new File(['{}'], 'contract.saitosign');
  assert.equal(await prepareUpload(saved), saved);
  assert.match(officeMessage('Contract.docx'), /word processor document.*Save as PDF/);
  await assert.rejects(prepareUpload(new File(['PK\x03\x04'], 'Contract.docx')), { code: 'upload' });
});
