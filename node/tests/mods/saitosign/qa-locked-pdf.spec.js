const assert = require('node:assert/strict');
const test = require('node:test');
const lib = '../../../mods/saitosign/lib/';
const { openPdfs, hasPdf } = require(lib + 'document');
const { isProtectedPdf, PASSWORD_MESSAGE } = require(lib + 'protected-pdf');

async function locked(pages = 3) {
  const { PDFDocument } = await import('@cantoo/pdf-lib');
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) doc.addPage([612, 792]).drawText(`Page ${i + 1}`, { x: 50, y: 700 });
  doc.encrypt({ userPassword: 'right-one', ownerPassword: 'owner' });
  return new File([await doc.save()], 'locked.pdf', { type: 'application/pdf' });
}

test('a locked PDF opens with its password, asking again after a wrong one', async () => {
  const asked = [];
  const answers = ['wrong-one', 'right-one'];
  const record = await openPdfs([await locked()], { askPassword: async (request) => { asked.push(request); return answers.shift(); } });
  assert.deepEqual(asked, [{ name: 'locked.pdf', wrong: false }, { name: 'locked.pdf', wrong: true }]);
  assert.equal(hasPdf(record), true);
  assert.equal(record.document.page_count, 3);
  assert.equal(record.document.name, 'locked.pdf');
  // What is sent on is unlocked, and the password is nowhere in the record.
  assert.equal(isProtectedPdf(Buffer.from(record.document.pdf[0].pdf, 'base64').toString('latin1')), false);
  assert.doesNotMatch(JSON.stringify(record), /right-one/);
});

test('cancelling the password box leaves the file out, with a plain message', async () => {
  await assert.rejects(openPdfs([await locked(1)], { askPassword: async () => null }), (err) => err.code === 'pdf-password' && err.message === PASSWORD_MESSAGE);
});
