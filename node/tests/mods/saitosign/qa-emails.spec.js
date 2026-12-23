const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('crypto');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const { attachContactList } = require('../../../mods/saitosign/lib/ui/contact-list');
const { buttonEmail } = require('../../../mods/saitosign/lib/share-email');
const { handleShareRequest } = require('../../../mods/saitosign/lib/share-server');
const buildMessage = require('../../../mods/mailrelay/lib/message');
const fieldTemplate = require('../../../mods/saitosign/lib/ui/overlays/field.template');

test('emails carry one button, the plain address, and escaped names', () => {
  const mail = buttonEmail({
    before: ['<img src=x onerror=1> asked you to sign "A & B.pdf".'],
    button: 'Review and sign',
    link: 'https://staging.saito.io/saitosign?share=1&token=2#verify=3'
  });
  assert.equal(mail.ishtml, true);
  assert.equal((mail.html.match(/<a /g) || []).length, 1);
  assert.match(mail.html, /href="https:\/\/staging\.saito\.io\/saitosign\?share=1&amp;token=2#verify=3"/);
  assert.match(mail.html, />Review and sign<\/a>/);
  assert.match(mail.html, /copy this address/);
  assert.doesNotMatch(mail.html, /<img/);
  assert.match(mail.text, /share=1&token=2#verify=3/);
});

test('each invited signer gets their own link, and the mail relay accepts the message', async () => {
  const sent = [];
  const share = {
    document_id: 'doc-1', token: 'share-token', purpose: 'sign', originator_name: 'Arnold Shuchat',
    originator_email: 'arnold@example.com', document_name: 'Lease.pdf',
    recipients: [{ email: 'ada@example.com' }, { email: 'bo@example.com' }]
  };
  const mod = {
    app: {
      options: { server: { endpoint: { protocol: 'https', host: 'sign.example', port: 443 } } },
      crypto: {
        generateSecureRandomBytes: (length = 32) => randomBytes(length),
        hash: (value) => createHash('sha256').update(String(value)).digest('hex')
      },
      modules: { returnModule: () => ({ sendMail: async (mail) => { sent.push(buildMessage(mail)); } }) }
    },
    database: { readShare: async () => share, updateShareRecipients: async () => {} }
  };
  const result = await handleShareRequest(mod, { action: 'invite', document_id: 'doc-1', token: 'share-token' });
  assert.equal(result.success, true, result.error);
  assert.equal(sent.length, 2);
  const links = sent.map((mail) => /href="([^"]+)"/.exec(mail.html)[1]);
  assert.match(links[0], /verify=/);
  assert.notEqual(links[0], links[1]);
  assert.match(sent[0].html, /Arnold Shuchat asked you to sign &quot;Lease\.pdf&quot;/);
});

test('a name made from an email is not suggested, but the address still is', () => {
  const people = [{ name: 'ashuchat', email: 'ashuchat@gmail.com' }, { name: 'Jane Seller', email: 'jane@example.com' }];
  const doc = new JSDOM(fieldTemplate({
    signers: [], choose_new: true, editable: true, type: 'signature', known_signers: people
  })).window.document;
  const input = doc.querySelector('[data-signer-name]');
  const list = doc.querySelector('#saitosign-contacts');
  global.document = doc;
  try {
    attachContactList({ list, inputs: [input], people, onChoose() {} });
    const rows = (value) => {
      input.value = value;
      input.dispatchEvent(new doc.defaultView.Event('input'));
      return [...list.children].map((row) => [...row.children].map((span) => span.textContent));
    };
    assert.deepEqual(rows('ashu'), [['ashuchat@gmail.com']]);
    assert.deepEqual(rows('Jan'), [['Jane Seller', 'jane@example.com']]);
  } finally {
    delete global.document;
  }
});
