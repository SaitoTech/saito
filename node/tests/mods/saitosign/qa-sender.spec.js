const assert = require('node:assert/strict');
const test = require('node:test');
const { sender } = require('../../../mods/saitosign/lib/share-email');
const buildMessage = require('../../../mods/mailrelay/lib/message');

test('emails name the person who asked, and replies go to them', () => {
  assert.deepEqual(sender({ name: 'Arnold Shuchat', email: 'arnold@example.com' }), {
    from: '"Arnold Shuchat via SaitoSign" <no-reply@saito.tech>', replyTo: 'arnold@example.com', trackLinks: false
  });
  assert.equal(sender({ name: 'A SaitoSign user' }).from, 'SaitoSign <no-reply@saito.tech>');
  assert.equal(sender({ name: 'x@bank.example' }).from, 'SaitoSign <no-reply@saito.tech>');
  // A typed name cannot add an address or a header line.
  assert.equal(sender({ name: 'Eve" <eve@evil.example>,\r\nBcc: x' }).from, 'SaitoSign <no-reply@saito.tech>');
  assert.equal(sender({ name: 'Ann "The\r\nBoss" <Lee>' }).from, '"Ann The Boss Lee via SaitoSign" <no-reply@saito.tech>');
  assert.equal('replyTo' in sender({ name: 'Ann', email: 'a@b.co, c@d.co' }), false);
});

test('the mail relay sends both versions, the reply address and untracked links', () => {
  const mail = { to: 'j@example.com', subject: 'Hi', text: 'plain', html: '<p>rich</p>', ishtml: true, ...sender({ name: 'Ann Lee', email: 'ann@example.com' }) };
  const message = buildMessage(mail);
  assert.equal(message.text, 'plain');
  assert.equal(message.html, '<p>rich</p>');
  assert.equal(message.replyTo, 'ann@example.com');
  assert.deepEqual(JSON.parse(message.headers['X-SMTPAPI'].value), { filters: { clicktrack: { settings: { enable: 0 } } } });
  const relayed = buildMessage(mail, { fromPeer: true });
  assert.equal(relayed.replyTo, undefined);
  assert.equal(relayed.headers, undefined);
  assert.equal(buildMessage({ to: 'j@example.com', text: '<p>old</p>', ishtml: true }).text, undefined);
});
