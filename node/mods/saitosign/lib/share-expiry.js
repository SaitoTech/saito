// Server only: ends, warns about and extends documents waiting for signatures.
const { configuredPublicOrigin } = require('./recovery');
const { buttonEmail, escapeHTML, sender } = require('./share-email');
const { SHARE_RETENTION_MS, recipientLink, sameToken } = require('./share-protocol');
const { signingDeadline, warningTime, deadlineText, SIGNING_DAYS } = require('./deadline');

// A document has a signing deadline while settings.deadline is its expiry.
// Once everyone has signed, the expiry is 30 days from then instead.
function waitingForSignatures(share, expiresAt) {
  return share?.purpose === 'sign' && Boolean(expiresAt) && Number(share.settings?.deadline) === Number(expiresAt);
}

// Only the sender gets this link, so other signers cannot extend.
async function extendKey(app, documentId) {
  return app.crypto.hash(`${await app.wallet.getPrivateKey()}|saitosign extend|${documentId}`);
}

async function extendLink(mod, documentId) {
  const origin = String(configuredPublicOrigin(mod.app) || '').replace(/\/+$/, '');
  return origin ? `${origin}/saitosign/extend?id=${documentId}&key=${await extendKey(mod.app, documentId)}` : '';
}

// Who still has to sign; null when an encrypted document cannot be read.
async function outstandingSigners(mod, share) {
  try {
    const stored = await mod.database.getDocument(share.document_id);
    if (!stored || stored.is_encrypted) return null;
    const { documentFromStored } = require('./share-client');
    const { signerActionsComplete } = require('./auth');
    const record = await documentFromStored(mod.app, stored.document, '');
    const waiting = [];
    (record.users || []).forEach((user, index) => {
      const signs = (record.actions || []).some((action) => Number(action.user) === index && (action.type === 'signature' || action.type === 'initial'));
      if (signs && !signerActionsComplete(mod.app, record, index)) {
        waiting.push({ index, name: String(user.name || user.email || `Signer ${index + 1}`), email: String(user.email || '').trim().toLowerCase() });
      }
    });
    return waiting;
  } catch (err) {
    return null;
  }
}

async function send(mod, to, subject, body, who) {
  const mail = mod.app.modules.returnModule('MailRelay');
  await mail.sendMail({ to, ...sender(who), subject, ...body });
}

async function warnSender(mod, share, expiresAt) {
  const link = await extendLink(mod, share.document_id);
  if (!link) return;
  const waiting = await outstandingSigners(mod, share);
  const who = waiting?.length ? `Still to sign: ${waiting.map((signer) => signer.name).join(', ')}.` : 'Not everyone has signed yet.';
  await send(mod, share.originator_email, `Time is running out to sign ${share.document_name}`, buttonEmail({
    before: [
      `"${share.document_name}" can be signed until the end of ${deadlineText(expiresAt, share.settings.time_zone)}. ${who}`,
      'After that it is deleted from SaitoSign, including any signatures already made. You can give everyone more time.'
    ],
    button: `Give them ${SIGNING_DAYS} more business days`,
    link,
    after: ['If you no longer need this document, you do not have to do anything.']
  }));
}

async function tellSenderItEnded(mod, share) {
  const text = [
    `"${share.document_name}" was not signed by everyone in time, so it has been deleted from SaitoSign, including any signatures already made.`,
    'If you still need it signed, please send it again.'
  ];
  await send(mod, share.originator_email, `Not signed in time: ${share.document_name}`, {
    text: text.join('\n\n'),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#222222;max-width:560px">${text.map((line) => `<p>${escapeHTML(line)}</p>`).join('')}</div>`,
    ishtml: true
  });
}

// Runs every hour. One failing document or email does not stop the others.
async function sweepDocuments(mod, now = Date.now()) {
  const db = mod.database;
  const attempt = async (label, work) => {
    try { await work(); } catch (err) { console.error(`SaitoSign ${label} failed:`, err?.message || err); }
  };
  // The time the Privacy Policy gives.
  await attempt('acceptance clean-up', () => db.deleteOldAcceptances(now - 6 * 365.25 * 24 * 60 * 60 * 1000));
  // Sent before deadlines existed: start the clock now, so nobody loses a
  // document without a warning.
  for (const id of await db.listWithoutExpiry()) {
    await attempt('deadline', async () => {
      const share = await db.readShare(id);
      const signing = share?.purpose === 'sign';
      const expiresAt = signing ? signingDeadline(now, share.settings.time_zone) : now + SHARE_RETENTION_MS;
      await db.setExpiry(id, null, expiresAt);
      if (signing) await db.updateShareSettings(id, { ...share.settings, deadline: expiresAt });
    });
  }
  for (const item of await db.listExpiredDocuments(now)) {
    await attempt('deletion', async () => {
      const share = await db.readShare(item.document_id);
      await db.deleteShared(item.document_id);
      if (waitingForSignatures(share, item.expires_at) && share.originator_email) {
        await tellSenderItEnded(mod, share);
      }
    });
  }
  for (const item of await db.listExpiringShares(now)) {
    await attempt('warning', async () => {
      const share = await db.readShare(item.document_id);
      if (!waitingForSignatures(share, item.expires_at) || !share.originator_email
        || Number(share.settings.warned) === item.expires_at || now < warningTime(item.expires_at, share.settings.time_zone)) {
        return;
      }
      await warnSender(mod, share, item.expires_at);
      await db.updateShareSettings(item.document_id, { ...share.settings, warned: item.expires_at });
    });
  }
}

async function findExtendable(mod, id, key) {
  const documentId = /^[0-9a-f]{32}$/.test(String(id || '')) ? String(id) : '';
  if (!documentId || !sameToken(await extendKey(mod.app, documentId), key)) {
    return { error: 'This link is not valid.' };
  }
  const share = await mod.database.readShare(documentId);
  const stored = share ? await mod.database.getDocumentMetadata(documentId) : null;
  if (!stored || stored.expired) {
    return { error: 'This document has expired and was deleted. Please send it again.' };
  }
  if (!waitingForSignatures(share, stored.expires_at)) {
    return { error: 'Everyone has signed this document, so it does not need more time.' };
  }
  return { share, expiresAt: Number(stored.expires_at) };
}

async function extendDocument(mod, id, key, now = Date.now()) {
  const found = await findExtendable(mod, id, key);
  if (found.error) return found;
  const { share } = found;
  const deadline = signingDeadline(now, share.settings.time_zone);
  const until = deadlineText(Math.max(deadline, found.expiresAt), share.settings.time_zone);
  // A second click on the same day changes nothing and sends nothing.
  if (deadline <= found.expiresAt) return { share, until, reminded: [] };
  if (!await mod.database.setExpiry(share.document_id, found.expiresAt, deadline)) {
    return { error: 'This document has just changed. Please open the link again.' };
  }
  await mod.database.updateShareSettings(share.document_id, { ...share.settings, deadline });
  const reminded = [];
  for (const signer of (await outstandingSigners(mod, share)) || []) {
    const recipient = share.recipients.find((item) => item.email === signer.email);
    const link = recipient && recipientLink(configuredPublicOrigin(mod.app), share.document_id, share.token, recipient.verify_secret);
    if (!link) continue;
    try {
      await send(mod, recipient.email, `Reminder: please sign ${share.document_name}`, buttonEmail({
        before: [`${share.originator_name} is waiting for your signature on "${share.document_name}". You now have until the end of ${until}.`],
        button: 'Review and sign',
        link
      }), { name: share.originator_name, email: share.originator_email });
      reminded.push(signer.name);
    } catch (err) {
      console.error('SaitoSign reminder was not sent:', err?.message || err);
    }
  }
  return { share, until, reminded };
}

// Opening the link only shows a button. Mail scanners open links by
// themselves, and that must not extend anything.
async function extendPage(mod, { id, key, confirm = false }) {
  const result = confirm ? await extendDocument(mod, id, key) : await findExtendable(mod, id, key);
  const name = result.share ? `<strong>${escapeHTML(result.share.document_name)}</strong>` : '';
  let body = `<p>${escapeHTML(result.error || '')}</p>`;
  if (!result.error && confirm) {
    body = `<h1>Done</h1><p>${name} can now be signed until the end of ${escapeHTML(result.until)}.</p>${result.reminded.length ? `<p>We sent a reminder to ${escapeHTML(result.reminded.join(', '))}.</p>` : ''}<p>You can close this tab.</p>`;
  } else if (!result.error) {
    body = `<h1>Give signers more time?</h1><p>${name} can be signed until the end of ${escapeHTML(deadlineText(result.expiresAt, result.share.settings.time_zone))}.</p>
      <form method="post" action="/saitosign/extend?id=${encodeURIComponent(id)}&amp;key=${encodeURIComponent(key)}"><button>Give them ${SIGNING_DAYS} more business days</button></form>
      <p class="small">Counted from today. Anyone who has not signed gets a reminder.</p>`;
  }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>SaitoSign</title>
<style>body{margin:0;background:#141414;color:#f2f0ed;font:17px/1.5 Arial,Helvetica,sans-serif}main{max-width:520px;margin:12vh auto;padding:0 24px}h1{font-size:26px}strong{overflow-wrap:anywhere}button{padding:14px 24px;border:0;border-radius:6px;background:#f54900;color:#fff;font:bold 17px Arial,sans-serif;cursor:pointer}.brand{font-weight:bold;font-size:20px}.brand span{color:#f54900}.small{color:#aaa;font-size:14px}</style></head>
<body><main><p class="brand">Saito<span>Sign</span></p>${body}</main></body></html>`;
}

module.exports = { sweepDocuments, extendDocument, extendPage, extendKey, waitingForSignatures };
