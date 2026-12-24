const assert = require('node:assert/strict');
const test = require('node:test');
const { JSDOM } = require('jsdom');
const shareFlowSlide = require('../../../mods/saitosign/lib/ui/overlays/distribute.template');
const publishTemplate = require('../../../mods/saitosign/lib/ui/overlays/publish.template');
const shareSlide = require('../../../mods/saitosign/lib/ui/overlays/publish.share');
const { shareProtectionError } = require('../../../mods/saitosign/lib/share-protocol');
const { progressHold, PROGRESS_MINIMUM_MS } = shareSlide;

function sent(outcome) {
  return shareFlowSlide({
    step: 'share-sent',
    shareView: {
      outcome,
      link: 'https://saito.example/share/abc',
      copied: false
    }
  });
}

test('the finished share screen is a confirmation without a step title', () => {
  const success = sent('success');
  const failed = sent('stored');
  assert.equal(success.title, '');
  assert.equal(failed.title, '');
  assert.match(success.body, /Your document has been sent/);
  assert.match(failed.body, /Your document is ready to share/);
  assert.match(success.body, /Invitation emails have been sent to your recipients/);
  assert.doesNotMatch(success.body, /could not send the invitation emails/);
  assert.match(failed.body, /SaitoSign could not send the invitation emails\./);
  assert.doesNotMatch(failed.body, /You can still share the document using the link below/);
  assert.doesNotMatch(failed.body, /Invitation emails have been sent/);
  assert.match(success.body, /You may also send others the above link \(valid for 30 days\)\./);
  assert.match(failed.body, /Share this link instead \(valid for 30 days\)/);
  assert.doesNotMatch(failed.body, /You may also send others the above link/);
  assert.doesNotMatch(success.body, /available for 2 days, then deleted/);
  assert.doesNotMatch(success.body, /download a backup/);
  assert.doesNotMatch(failed.body, /data-publish-action="share-backup"/);
  assert.match(success.body, /data-publish-action="share-copy"/);
});

test('the readiness screen invites recipients directly', () => {
  const slide = shareFlowSlide({
    step: 'share-recipients',
    shareView: {
      protect: false,
      recipients: [{ name: 'Ada', email: 'ada@example.com', signed: false }]
    }
  });
  assert.equal(slide.title, 'Ready to share document?');
  assert.match(slide.subtitle, /invitation with a link to access this document and verify their email address/);
  assert.match(slide.subtitle, /valid for 30 days/);
  assert.match(slide.subtitle, /delete the document and its associated information/);
  assert.match(slide.body, /ada@example.com/);
  assert.doesNotMatch(slide.body, /Encrypt document with password|data-share-protect|data-share-password/);
  assert.doesNotMatch(slide.body, /download a backup/);
  assert.doesNotMatch(`${slide.title} ${slide.subtitle} ${slide.body}`, /separate email-verification|verification email/i);
});

test('password encryption stays available to the sharing checks', () => {
  const slide = shareFlowSlide({
    step: 'share-password',
    shareView: {
      protect: true,
      password: 'secret',
      confirm: 'secret'
    }
  });
  assert.match(slide.body, /data-share-password/);
  assert.match(slide.body, /data-share-password-confirm/);
  assert.equal(shareProtectionError({ protect: true, password: 'secret', confirm: 'other' }), 'The two passwords do not match. Enter the same password in both fields.');
  assert.equal(shareProtectionError({ protect: true, password: '', confirm: '' }), 'Enter a password, or turn password protection off.');
  assert.equal(shareProtectionError({ protect: true, password: 'secret', confirm: 'secret' }), '');
});

test('processing hides the Continue button left over from the ready screen', () => {
  const ready = publishTemplate({
    step: 'ready',
    history: ['select'],
    signers: [{
      index: 0,
      name: 'Ada',
      email: 'ada@example.com',
      places: 1,
      signed: false,
      creator: true,
      requirements: ['Signature required: all pages']
    }]
  });
  const dom = new JSDOM(`<!DOCTYPE html><body>${ready}</body>`);
  publishTemplate.refreshPublishDom(dom.window.document, {
    step: 'share-progress',
    history: ['ready'],
    shareView: {
      outcome: 'working',
      detail: 'Preparing your document...',
      busy: true
    },
    signers: []
  });
  const doc = dom.window.document;
  assert.equal(doc.querySelector('#saitosign-publish-step').dataset.step, 'share-progress');
  assert.match(doc.body.textContent, /Preparing your document/);
  assert.equal(doc.querySelector('.saitosign-publish .actions'), null);
  assert.equal(doc.querySelector('[data-publish-action="ready-yes"]'), null);
});

test('the ready screen continues with one footer button', () => {
  const html = publishTemplate({
    step: 'ready',
    history: ['select'],
    signers: [{
      index: 0,
      name: 'Ada',
      email: 'ada@example.com',
      places: 1,
      signed: false,
      creator: true,
      requirements: ['Signature required: all pages']
    }]
  });
  assert.match(html, /<h3 class="title">Ready to send\?<\/h3>/);
  assert.match(html, /Email Address/);
  assert.match(html, /ada@example.com/);
  assert.match(html, /Signature required: all pages/);
  assert.match(html, />Not signed</);
  assert.match(html, /<div class="actions"><div class="actions-left"><button type="button" class="saito-button-square" data-publish-action="back"/);
  assert.doesNotMatch(html, /<div class="step-head"><button[^>]*data-publish-action="back"/);
  assert.match(html, /data-publish-action="ready-yes">Continue<\/button><\/div>/);
  assert.match(html, /each signer will get an email with a link to sign\./);
  assert.doesNotMatch(html, /ready-sign|click here/);
  assert.doesNotMatch(html, /Ready to share document\?|Encrypt document with password|ready-no|status-choice|I'm ready to sign or share|I need to add more signatures|Is this document ready to sign/);
});

test('a failed share is not shown as a successful upload', () => {
  const failed = shareFlowSlide({
    step: 'share-progress',
    shareView: {
      outcome: 'failed',
      error: 'Sending your document to the sharing server: The sharing server did not confirm that the document was stored.'
    }
  });
  assert.match(failed.body, /did not confirm that the document was stored/);
  assert.match(failed.body, /data-publish-action="share-retry-upload"/);
  assert.doesNotMatch(failed.body, /safely uploaded|Invitation emails have been sent/);
});

test('both upload progress overlays stay centered and have no back button', () => {
  const share = publishTemplate({
    step: 'share-progress',
    history: ['ready'],
    shareView: {
      outcome: 'working',
      detail: 'Sending your document to the sharing server...'
    }
  });
  assert.equal(share.includes('data-publish-action="back"'), false);
  assert.equal(share.includes('step-head'), false);
  assert.match(share, /class="share-confirm"/);
  assert.match(share, /Sharing your document/);
  assert.match(share, /Sending your document to the sharing server/);
  assert.match(share, /share-spinner/);

  const signatures = publishTemplate({
    step: 'signature-upload',
    history: ['signature-complete'],
    uploadStage: 'confirm',
    uploadError: ''
  });
  assert.equal(signatures.includes('data-publish-action="back"'), false);
  assert.equal(signatures.includes('step-head'), false);
  assert.match(signatures, /class="share-confirm"/);
  assert.match(signatures, /Confirming your submission/);
  assert.match(signatures, /successfully received/);
  assert.match(signatures, /share-spinner/);
});

test('each progress overlay keeps its own one-second minimum', () => {
  const now = 10000;
  assert.equal(PROGRESS_MINIMUM_MS, 1000);
  assert.equal(progressHold(now - 400, now), 600);
  assert.equal(progressHold(now - PROGRESS_MINIMUM_MS, now), 0);
  assert.equal(progressHold(now - 4500, now), 0);
  assert.equal(progressHold(0, now), 0);
  assert.equal(progressHold(now - 900, now), 100);
  assert.equal(progressHold(now - 200, now), 800);
});

test('the finished share screen has no back button', () => {
  const html = publishTemplate({
    step: 'share-sent',
    history: ['share-recipients'],
    entry: 'sender',
    shareView: { outcome: 'success', link: 'https://saito.example/share/abc', copied: false }
  });
  assert.equal(html.includes('data-publish-action="back"'), false);
  assert.equal(html.includes('Ready to Sign'), false);
  assert.equal(html.includes('data-publish-action="share-backup"'), false);
});

test('a completed document status downloads the archive instead of asking to share again', () => {
  const completed = shareSlide({
    actionStatus: { required: 1, remaining: 0 },
    signers: [{
      index: 0,
      name: 'Ada',
      email: 'ada@example.com',
      places: 1,
      signed: true,
      creator: true,
      requirements: ['Signature required: page 1']
    }]
  });
  assert.equal(completed.title, 'Document Status');
  assert.match(completed.body, /<th>Signer<\/th>/);
  assert.match(completed.body, /<th>Email Address<\/th>/);
  assert.match(completed.body, /<th>Requirement<\/th>/);
  assert.match(completed.body, /<th>Status<\/th>/);
  assert.match(completed.body, /ada@example.com/);
  assert.match(completed.body, /data-signer-audit="0"/);
  assert.match(completed.body, /Everyone has signed this document\.<\/p>\s*<div class="share-downloads">\s*<button type="button" class="saito-button-primary" data-publish-action="download-completed">Download signed document<\/button>/);
  assert.doesNotMatch(completed.body, /All required signatures have been completed|Download completed document/);
  assert.doesNotMatch(completed.body, /I need to share this document|status-choice/);

  const preparing = shareSlide({
    actionStatus: { required: 2, remaining: 1 },
    signers: []
  });
  assert.match(preparing.body, /data-publish-action="sign-now">I need to sign this document/);
  assert.match(preparing.body, /data-publish-action="skip-sign">I need to share this document/);
  assert.doesNotMatch(preparing.body, /download-completed/);

  const distributing = shareSlide({
    distributeOnly: true,
    actionStatus: { required: 2, remaining: 1 },
    signers: []
  });
  assert.match(distributing.body, /data-publish-action="share">I need to share this document/);
  assert.doesNotMatch(distributing.body, /download-completed/);
});

test('after sending, the invited addresses are listed so a typo can be seen', () => {
  const view = { outcome: 'success', link: 'https://saito.example/share/abc', recipients: [
    { name: 'Hockey RSVPs', email: 'hockeyrvsps@example.com', signed: false },
    { name: 'Ada', email: 'ada@example.com', signed: true }
  ] };
  const { body } = shareFlowSlide({ step: 'share-sent', shareView: view });
  assert.match(body, /hockeyrvsps@example\.com/);
  assert.doesNotMatch(body, /ada@example\.com/);
  const failed = shareFlowSlide({ step: 'share-sent', shareView: { ...view, outcome: 'stored' } });
  assert.doesNotMatch(failed.body, /hockeyrvsps@example\.com/);
});

test('signing ends with where the signed copy and the proof are', () => {
  const { signatureUploadedSlide } = require('../../../mods/saitosign/lib/ui/overlays/publish.share');
  const you = { index: 0, email: 'ada@example.com' };
  const last = signatureUploadedSlide({ you, documentComplete: true, emailNotice: '' }).body;
  assert.match(last, /All done\. Everyone has signed\./);
  assert.match(last, /Check your email\. We sent <strong>ada@example\.com<\/strong>/);
  assert.ok(last.indexOf('Check your email') < last.indexOf('download-completed'));
  const earlier = signatureUploadedSlide({ you, documentComplete: false, emailNotice: '' }).body;
  assert.match(earlier, /You're done for now/);
  assert.doesNotMatch(earlier, /Check your email|download-completed/);
  // A sender who does not sign is told the same after sending.
  const sent = shareFlowSlide({ step: 'share-sent', shareView: { outcome: 'success', senderEmail: 'sam@example.com', recipients: [] } }).body;
  assert.match(sent, /we'll email <strong>sam@example\.com<\/strong>/);
});

test('the start page says what happened to the document that was just finished', () => {
  const splash = require('../../../mods/saitosign/lib/ui/splash.template');
  const note = { name: '<b>Offer.pdf', email: 'ada@example.com', emailed: true, link: 'https://saito.example/saitosign?share=a' };
  const complete = splash({ finished: { ...note, stage: 'complete' } });
  assert.match(complete, /&lt;b&gt;Offer\.pdf has been signed by everyone/);
  assert.match(complete, /Check your email\. We sent <strong>ada@example\.com/);
  assert.match(complete, /href="https:\/\/saito\.example\/saitosign\?share=a">Open the signed document/);
  assert.match(splash({ finished: { ...note, stage: 'complete', emailed: false } }), /email could not be sent/);
  assert.match(splash({ finished: { ...note, stage: 'signed' } }), /When everyone else has signed, we'll email/);
  assert.match(splash({ finished: { ...note, stage: 'sent', link: '' } }), /has been sent for signing/);
  assert.doesNotMatch(splash({}), /class="finished"/);
  assert.doesNotMatch(splash({ finished: { ...note, stage: 'complete' }, files: [{ name: 'Next.pdf' }] }), /class="finished"/);
});
