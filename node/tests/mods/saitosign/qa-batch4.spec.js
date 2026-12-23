const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const lib = '../../../mods/saitosign/lib/';
const { looksDerived, rememberSigner, rememberedName } = require(lib + 'known-signers');
const { adoptTypedName, openPdfs } = require(lib + 'document');
const { rememberEmail } = require(lib + 'auth');
const { matchContacts } = require(lib + 'ui/contact-list');
const { isProtectedPdf, unlockPdf, PASSWORD_MESSAGE } = require(lib + 'protected-pdf');
const { PDFDocument } = require('pdf-lib');

const fixture = (name) => new Uint8Array(readFileSync(path.join(__dirname, 'fixtures', name)));
const upload = (name) => openPdfs([new File([fixture(name)], name, { type: 'application/pdf' })]);

function wallet() {
  const keys = [];
  return {
    options: { keys },
    storage: { saveOptions() {} },
    keychain: {
      keys,
      returnKey: (publicKey) => keys.find((key) => key.publicKey === publicKey) || null,
      addKey(publicKey, data) {
        const found = keys.find((key) => key.publicKey === publicKey);
        if (found) Object.assign(found, data);
        else keys.push({ publicKey, ...data });
      }
    }
  };
}

test('a typed "Jane Seller" is a real name even for jane.seller@...', () => {
  assert.equal(looksDerived('Jane Seller', 'jane.seller@example.com'), false);
  assert.equal(looksDerived('jane seller', 'Jane.Seller@example.com'), true);
  const record = { creator: 'me', users: [{ name: 'jane seller', email: 'jane.seller@example.com' }] };
  assert.equal(adoptTypedName(record, 0, 'Jane Seller', 'me'), true);
});

test('confirming an email keeps the full name typed for it', () => {
  const app = wallet();
  rememberSigner(app, 'Arnold Shuchat', 'ashuchat@example.com');
  rememberEmail(app, 'device-key', 'ashuchat@example.com');
  assert.equal(rememberedName(app, 'ashuchat@example.com'), 'Arnold Shuchat');
});

test('contacts match any word of the name, or the email', () => {
  const people = [
    { name: 'Hockey RSVPs', email: 'league@example.com' },
    { name: 'Arnold Shuchat', email: 'ashuchat@example.com' }
  ];
  const found = (value) => matchContacts(people, value).map((person) => person.email);
  assert.deepEqual(found('Hock'), ['league@example.com']);
  assert.deepEqual(found('shu'), ['ashuchat@example.com']);
  assert.deepEqual(found('league@'), ['league@example.com']);
  assert.deepEqual(found(''), []);
});

test('a protected PDF that opens without a password is read in full and can be completed', async () => {
  const bytes = fixture('protected-no-password.pdf');
  assert.equal(isProtectedPdf(Buffer.from(bytes).toString('latin1')), true);
  const record = await upload('protected-no-password.pdf');
  assert.equal(record.document.page_count, 3);
  assert.deepEqual([record.document.page_width, record.document.page_height], [612, 1008]);
  // The original is kept exactly as it was uploaded.
  assert.equal(record.document.pdf[0].pdf, Buffer.from(bytes).toString('base64'));
  const open = await PDFDocument.load(await unlockPdf(bytes));
  assert.equal(open.getPageCount(), 3);
});

test('a PDF that needs a password is refused at upload, in plain words', async () => {
  await assert.rejects(upload('password-needed.pdf'), (err) => {
    return err.code === 'pdf-password' && err.message === PASSWORD_MESSAGE;
  });
});
