const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const lib = '../../../mods/saitosign/lib/';
const { signatureText, minimumBox, signerColor, widthForName } = require(lib + 'box-text');
const { knownSigners, rememberSigner, forgetContact } = require(lib + 'known-signers');
const { attachContactList } = require(lib + 'ui/contact-list');
const fieldTemplate = require(lib + 'ui/overlays/field.template');

const letter = { document: { pdf: [{ page_count: 1, page_width: 612, page_height: 792 }, { page_count: 2, page_width: 612, page_height: 1008 }] } };
const box = (width, height, page = 1) => ({ page, width: width / 612, height: height / (page === 1 ? 792 : 1008) });

test('a box shows the full name while it can be read, then initials', () => {
  assert.equal(signatureText(letter, box(104, 16), 'Arnold Shuchat'), 'Arnold Shuchat');
  assert.equal(signatureText(letter, box(104, 10), 'Arnold Shuchat'), 'Arnold Shuchat');
  assert.equal(signatureText(letter, box(104, 8), 'Arnold Shuchat'), 'AS');
  assert.equal(signatureText(letter, box(20, 16), 'Arnold Shuchat'), 'AS');
  assert.equal(signatureText(letter, box(20, 16), 'Hockeyrsvps'), 'H');
  // Measured on the page the box is on, here a Legal page.
  assert.equal(signatureText(letter, box(104, 8, 2), 'Arnold Shuchat'), 'AS');
  assert.equal(signatureText(letter, box(104, 16, 2), 'Arnold Shuchat'), 'Arnold Shuchat');
});

test('a box can be as small as 8 points on any page size', () => {
  assert.equal(Math.round(minimumBox(letter, 1).height * 792), 8);
  assert.equal(Math.round(minimumBox(letter, 3).height * 1008), 8);
  assert.notEqual(signerColor(0), signerColor(1));
});

test('a removed contact stays away, also one from a Saito key, until typed again', () => {
  const app = { options: { keys: [{ publicKey: 'k', email: 'key@example.com', name: 'Key Person' }] }, storage: { saveOptions() {} } };
  rememberSigner(app, 'Wrong Address', 'wrong@example.com');
  const emails = () => knownSigners(app).map((person) => person.email).sort();
  assert.deepEqual(emails(), ['key@example.com', 'wrong@example.com']);
  forgetContact(app, 'wrong@example.com');
  forgetContact(app, 'key@example.com');
  assert.deepEqual(emails(), []);
  assert.equal(app.options.keys.length, 1);
  rememberSigner(app, 'Key Person', 'key@example.com');
  assert.deepEqual(emails(), ['key@example.com']);
});

test('the x removes a contact without choosing it, and the boxes do not ask browsers for an email', () => {
  const people = [{ name: 'Hockey One', email: 'one@example.com' }, { name: 'Hockey Two', email: 'two@example.com' }];
  const dom = new JSDOM(fieldTemplate({ signers: [], choose_new: true, known_signers: people, editable: true }));
  const { document } = dom.window;
  const before = global.document;
  global.document = document;
  try {
    const email = document.querySelector('[data-signer-email]');
    assert.equal(email.type, 'text');
    const name = document.querySelector('[data-signer-name]');
    const gone = [];
    const chosen = [];
    attachContactList({ list: document.querySelector('#saitosign-contacts'), inputs: [name, email], people, onChoose: (person) => chosen.push(person.email), onForget: (person) => gone.push(person.email) });
    name.value = 'Hock';
    name.dispatchEvent(new dom.window.Event('input'));
    document.querySelector('.forget').dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    assert.deepEqual(gone, ['one@example.com']);
    assert.deepEqual(chosen, []);
    assert.equal(document.querySelectorAll('.contact').length, 1);
  } finally {
    global.document = before;
  }
});

test('a new box is only as wide as the name needs, and still shows all of it', () => {
  const widths = ['Al Li', 'Arnold Shuchat', 'Christopher Montgomery-Smith'].map((name) => {
    const width = widthForName(letter, 1, 16 / 792, name);
    assert.equal(signatureText(letter, { page: 1, width, height: 16 / 792 }, name), name);
    return width * 612;
  });
  assert.ok(widths[0] < widths[1] && widths[1] < 90 && widths[1] < widths[2]);
});
