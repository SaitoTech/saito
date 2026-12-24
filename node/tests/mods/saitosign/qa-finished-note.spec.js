const { finishedNote } = require('../../../mods/saitosign/lib/ui/overlays/publish');

test('the note for the start page follows how far the document got', () => {
  const you = { email: 'ada@example.com' };
  expect(finishedNote({ step: 'signature-uploaded', documentComplete: true, emailNotice: '', you, shareLink: 'https://x/y' }, 'Offer.pdf'))
    .toEqual({ name: 'Offer.pdf', stage: 'complete', email: 'ada@example.com', emailed: true, link: 'https://x/y' });
  expect(finishedNote({ step: 'signature-uploaded', documentComplete: false, emailNotice: 'x', you }, 'Offer.pdf')).toMatchObject({ stage: 'signed', emailed: false });
  expect(finishedNote({ step: 'share-sent', shareView: { outcome: 'success', senderEmail: 'sam@example.com' } }, '')).toMatchObject({ name: 'Your document', stage: 'sent', email: 'sam@example.com' });
  expect(finishedNote({ step: 'share-sent', shareView: { outcome: 'stored' } }, 'Offer.pdf')).toBe(null);
});
