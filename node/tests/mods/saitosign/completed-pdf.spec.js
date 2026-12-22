const assert = require('node:assert/strict');
const test = require('node:test');
const { createHash } = require('node:crypto');
const { PDFDocument } = require('pdf-lib');
const PDF = require('../../../mods/saitosign/lib/pdf');
const { documentHash, emailVerificationMessage, serverFinalizationMessage } = require('../../../mods/saitosign/lib/auth');
const { zipDocumentTransaction } = require('../../../mods/saitosign/lib/archive');
const { buildServerDocumentArchive } = require('../../../mods/saitosign/lib/server-export');
const { readZip } = require('../../../mods/saitosign/lib/zip');

function createApp() {
  return {
    crypto: {
      hash: (value) => createHash('sha256').update(String(value)).digest('hex'),
      verifyMessage: () => true
    }
  };
}

async function sourcePdf(name, sizes = [[612, 792]]) {
  const document = await PDFDocument.create();
  sizes.forEach((size, index) => {
    const page = document.addPage(size);
    page.drawText(`${name} source page ${index + 1}`, { x: 40, y: 40, size: 12 });
  });
  return Buffer.from(await document.save()).toString('base64');
}

async function fixture({ docs = [['Agreement.pdf', [[612, 792]]]], users = [{ name: 'Ada Lovelace', email: 'ada@example.test', publickey: 'key-ada', verifications: [] }], actions = [{ id: 1, type: 'signature', user: 0, page: 1, x: 0.15, y: 0.65, width: 0.5, height: 0.1 }] } = {}) {
  const app = createApp();
  const pdf = [];
  for (const [name, sizes] of docs) {
    pdf.push({ name, pdf: await sourcePdf(name, sizes), page_count: sizes.length, page_width: sizes[0][0], page_height: sizes[0][1] });
  }
  const record = {
    document: { name: docs[0]?.[0] || 'Completed documents', pdf, page_count: pdf.reduce((sum, entry) => sum + entry.page_count, 0) },
    users: users.map((user) => ({ ...user, signatures: [] })),
    actions: actions.map((action) => ({ width: 0.3, height: 0.08, ...action })),
    finalized: true,
    serverFinalization: { finalized_at: '2026-11-30T12:30:00.000Z' }
  };
  record.hash = documentHash(app, record);
  record.users.forEach((user, userIndex) => {
    user.signatures = record.actions
      .filter((action) => action.user === userIndex && ['signature', 'initial'].includes(action.type))
      .map((action) => ({ id: action.id, signature: `signed-${action.id}`, document_hash: record.hash }));
  });
  record.serverFinalization = {
    version: 1,
    publickey: 'server-key',
    message: serverFinalizationMessage(app, record),
    signature: 'server-signed-completion',
    finalized_at: '2026-11-30T12:30:00.000Z'
  };
  return { app, record };
}

async function outputPdf(app, record) {
  return new PDF(app).generateCompletedPDF(record);
}

async function inspectPdf(bytes) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, isEvalSupported: false });
  try {
    const document = await task.promise;
    const pages = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const text = await page.getTextContent();
      pages.push({
        size: page.view.slice(2).map((value, index) => value - page.view[index]),
        text: text.items.map((item) => item.str).join(' ')
      });
    }
    return pages;
  } finally {
    await task.destroy();
  }
}

test('single PDF with one signer has a cover, cursive signature and appendix record', async () => {
  const { app, record } = await fixture();
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.equal(pages.length, 3);
  assert.match(pages[0].text, /SaitoSign.*Completed Document/);
  assert.match(pages[0].text, /Ada Lovelace/);
  assert.match(pages[0].text, /Session completion: 2026-11-30T12:30:00/);
  assert.match(pages[1].text, /Ada Lovelace/);
  assert.match(pages[2].text, /Appendix.*Electronic Signature Records/);
  assert.match(pages[2].text, /signatures\.json.*action 1/);
});

test('single PDF with multiple signers includes each signer in the summary and appendix', async () => {
  const { app, record } = await fixture({
    users: [
      { name: 'Ada Lovelace', email: 'ada@example.test', publickey: 'key-a', verifications: [] },
      { name: 'Grace Hopper', email: 'grace@example.test', publickey: 'key-g', verifications: [] }
    ],
    actions: [
      { id: 1, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.6, width: 0.4, height: 0.1 },
      { id: 2, type: 'signature', user: 1, page: 1, x: 0.55, y: 0.6, width: 0.4, height: 0.1 }
    ]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[0].text, /Ada Lovelace/);
  assert.match(pages[0].text, /Grace Hopper/);
  assert.match(pages[2].text, /action 1/);
  assert.match(pages[2].text, /action 2/);
});

test('the PDF shows the downloader\'s local time beside UTC, and ignores a bad time zone', async () => {
  const { app, record } = await fixture();
  const local = await inspectPdf(await new PDF(app).generateCompletedPDF(record, { timeZone: 'Asia/Tokyo' }));
  assert.match(local[0].text, /Session completion: 2026-11-30T12:30:00.*UTC/);
  assert.match(local[0].text, /Local time \(Asia\/Tokyo\): Nov 30, 2026, 9:30 PM/);
  assert.match(local[2].text, /9:30 PM [^/]*\/ Nov 30, 2026, 12:30 PM UTC/);
  for (const timeZone of ['Not/AZone', '', null, { a: 1 }, 'UTC', 'x'.repeat(500)]) {
    const pages = await inspectPdf(await new PDF(app).generateCompletedPDF(record, { timeZone }));
    assert.doesNotMatch(pages[0].text, /Local time/);
  }
  assert.doesNotMatch(local[0].text, /in this ZIP/);
});

test('multiple PDFs merge in source order with a page mapping for later documents', async () => {
  const { app, record } = await fixture({
    docs: [['First.pdf', [[612, 792]]], ['Second.pdf', [[792, 612]]]],
    actions: [{ id: 1, type: 'signature', user: 0, page: 2, x: 0.1, y: 0.1, width: 0.4, height: 0.1 }]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.equal(pages.length, 4);
  assert.match(pages[1].text, /First\.pdf source page 1/);
  assert.match(pages[2].text, /Second\.pdf source page 1/);
  assert.match(pages[2].text, /Ada Lovelace/);
  assert.match(pages[3].text, /Original page: 1/);
});

test('different signers can sign different documents', async () => {
  const { app, record } = await fixture({
    docs: [['First.pdf', [[612, 792]]], ['Second.pdf', [[612, 792]]]],
    users: [
      { name: 'Ada Lovelace', email: 'ada@example.test', publickey: 'key-a', verifications: [] },
      { name: 'Grace Hopper', email: 'grace@example.test', publickey: 'key-g', verifications: [] }
    ],
    actions: [
      { id: 1, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.2, width: 0.4, height: 0.1 },
      { id: 2, type: 'signature', user: 1, page: 2, x: 0.1, y: 0.2, width: 0.4, height: 0.1 }
    ]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[1].text, /Ada Lovelace/);
  assert.doesNotMatch(pages[1].text, /Grace Hopper/);
  assert.match(pages[2].text, /Grace Hopper/);
  assert.doesNotMatch(pages[2].text, /Ada Lovelace/);
});

test('multiple fields for one signer each receive a separate appendix entry', async () => {
  const { app, record } = await fixture({
    actions: [
      { id: 1, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.2, width: 0.4, height: 0.1 },
      { id: 2, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.4, width: 0.4, height: 0.1 }
    ]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[2].text, /action 1/);
  assert.match(pages[2].text, /action 2/);
});

test('initial fields render initials and remain individually recorded', async () => {
  const { app, record } = await fixture({
    actions: [{ id: 1, type: 'initial', user: 0, page: 1, x: 0.1, y: 0.7, width: 0.2, height: 0.1 }]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[1].text, /AL/);
  assert.match(pages[2].text, /Field type: Initial/);
});

// QA (decision with David): the process is time-stamped once, when signing
// is complete. Date fields show the server-attested completion time.
test('date fields show the server-attested completion time', async () => {
  const { app, record } = await fixture({
    actions: [
      { id: 1, type: 'signature', user: 0, page: 1, x: 0.1, y: 0.2, width: 0.4, height: 0.1 },
      { id: 2, type: 'date', user: 0, page: 1, x: 0.1, y: 0.4, width: 0.4, height: 0.1 }
    ]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.doesNotMatch(pages[1].text, /Timestamp unavailable/);
  assert.match(pages[1].text, /Nov 30, 2026/);
  assert.match(pages[2].text, /Field type: Timestamp/);
  assert.match(pages[2].text, /Document completed: Nov 30, 2026.*2026-11-30T12:30:00\.000Z, server-attested/);
});

test('signature-on-all-pages actions render on every grouped page', async () => {
  const { app, record } = await fixture({
    docs: [['Agreement.pdf', [[612, 792], [612, 792], [612, 792]]]],
    actions: [1, 2, 3].map((page) => ({ id: page, type: 'signature', user: 0, page, group: 'all-signatures', x: 0.1, y: 0.3, width: 0.5, height: 0.1 }))
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  [1, 2, 3].forEach((index) => assert.match(pages[index].text, /Ada Lovelace/));
  assert.match(pages[4].text, /action 1/);
  assert.match(pages[4].text, /action 2/);
  assert.match(pages[4].text, /action 3/);
});

test('initial-on-all-pages actions render initials on each grouped page', async () => {
  const { app, record } = await fixture({
    docs: [['Agreement.pdf', [[612, 792], [612, 792]]]],
    actions: [1, 2].map((page) => ({ id: page, type: 'initial', user: 0, page, group: 'all-initials', x: 0.1, y: 0.3, width: 0.2, height: 0.1 }))
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[1].text, /AL/);
  assert.match(pages[2].text, /AL/);
});

test('merged pages retain different dimensions and orientations', async () => {
  const { app, record } = await fixture({
    docs: [['Portrait.pdf', [[612, 792]]], ['Landscape.pdf', [[792, 612]]]]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.deepEqual(pages[1].size, [612, 792]);
  assert.deepEqual(pages[2].size, [792, 612]);
});

test('missing optional signer details do not prevent PDF generation', async () => {
  const { app, record } = await fixture({
    users: [{ name: '', email: '', publickey: 'key-a', verifications: [] }]
  });
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[0].text, /Signer 1/);
  assert.match(pages[2].text, /Email: Unavailable/);
  assert.match(pages[2].text, /Public key: key-a/);
});

test('the appendix only marks an email and public-key relationship verified when a returned record validates', async () => {
  const { app, record } = await fixture();
  record.users[0].verifications = [{
    method: 'email',
    publickey: 'server-key',
    message: emailVerificationMessage('ada@example.test', 'key-ada'),
    signature: 'server-signed-email-proof',
    returned: true
  }];
  const pages = await inspectPdf(await outputPdf(app, record));
  assert.match(pages[2].text, /verified against public key by server-key/);
});

test('repeated ZIP exports include root signed.pdf and preserve original PDFs and signing records', async () => {
  const { app, record } = await fixture();
  const original = record.document.pdf.map((entry) => entry.pdf);
  const tx = { serialize_to_web: () => '{"t":"transaction","m":{}}' };
  const browserArchive = await zipDocumentTransaction(app, record, tx);
  const browserEntries = await readZip(browserArchive.bytes);
  assert.ok(!browserEntries.some((entry) => entry.name === 'signed.pdf'));
  const first = await buildServerDocumentArchive(app, record, tx);
  const second = await buildServerDocumentArchive(app, record, tx);
  const firstEntries = await readZip(first.bytes);
  const secondEntries = await readZip(second.bytes);
  const firstNames = firstEntries.map((entry) => entry.name);
  assert.ok(firstNames.includes('signed.pdf'));
  assert.ok(firstNames.includes('PDFs/Agreement.pdf'));
  assert.ok(firstNames.includes('signers/Ada_Lovelace/signatures.json'));
  assert.deepEqual(record.document.pdf.map((entry) => entry.pdf), original);
  assert.deepEqual(
    Array.from(firstEntries.find((entry) => entry.name === 'signed.pdf').data),
    Array.from(secondEntries.find((entry) => entry.name === 'signed.pdf').data)
  );
});

test('a completed session with an unreadable source PDF fails instead of producing an incomplete ZIP', async () => {
  const { app, record } = await fixture();
  record.document.pdf[0].pdf = Buffer.from('not a PDF').toString('base64');
  record.hash = documentHash(app, record);
  record.users[0].signatures.forEach((entry) => { entry.document_hash = record.hash; });
  const tx = { serialize_to_web: () => '{"t":"transaction","m":{}}' };
  await assert.rejects(
    () => buildServerDocumentArchive(app, record, tx),
    /The completed PDF could not be generated: The original PDF .* could not be read/
  );
});


test('a protected PDF that opens without a password can be completed', async () => {
  const { readFileSync } = require('node:fs');
  const bytes = readFileSync(require('node:path').join(__dirname, 'fixtures', 'protected-no-password.pdf'));
  const { app, record } = await fixture({ docs: [['Form.pdf', [[612, 1008], [612, 1008], [612, 1008]]]] });
  record.document.pdf[0].pdf = bytes.toString('base64');
  record.hash = documentHash(app, record);
  record.users[0].signatures[0].document_hash = record.hash;
  record.serverFinalization.message = serverFinalizationMessage(app, record);
  const output = await PDFDocument.load(await outputPdf(app, record));
  assert.ok(output.getPageCount() >= 5);
  assert.deepEqual(output.getPage(3).getSize(), { width: 612, height: 1008 });
});
