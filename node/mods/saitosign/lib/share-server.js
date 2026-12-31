const { configuredPublicOrigin } = require('./recovery');
const { buttonEmail, sender } = require('./share-email');
const { SHARE_RETENTION_MS, retentionPhrase, recipientList, invalidRecipients, normalizeEmail, shareLink, recipientLink, sameToken } = require('./share-protocol');
const { allActionsSigned, createServerFinalization, stampSignerCompletion } = require('./auth');
const { createChainProof, sendChainProof } = require('./chain-proof');
const { rememberFiles } = require('./file-check');
const { saveAcceptance } = require('./legal');
const { safeZone, signingDeadline, deadlineText } = require('./deadline');
const {
  commitCanonicalMerge,
  uploaderKey,
  PUBLIC_KEY_MISMATCH
} = require('./signature-merge');

function hashRecipientSecret(app, secret) {
  return app.crypto.hash(String(secret || ''));
}

function assignRecipientSecrets(app, recipients) {
  return (Array.isArray(recipients) ? recipients : []).map((recipient) => {
    if (recipient?.verify_secret && recipient?.verify_hash) {
      return recipient;
    }
    const verify_secret = app.crypto.generateSecureRandomBytes(32).toString('hex');
    return {
      ...recipient,
      verify_secret,
      verify_hash: hashRecipientSecret(app, verify_secret)
    };
  });
}

function recipientForSecret(app, recipients, secret) {
  const presented = String(secret || '').trim();
  if (!presented) {
    return null;
  }
  const hash = hashRecipientSecret(app, presented);
  const matches = (Array.isArray(recipients) ? recipients : []).filter((recipient) => {
    return recipient?.verify_hash && sameToken(recipient.verify_hash, hash);
  });
  return matches.length === 1 ? matches[0] : null;
}

function shareError(error) {
  return { success: false, error };
}

function storedShare(mod, share, stored, reused) {
  return {
    success: true,
    reused: reused === true,
    document_id: share.document_id,
    token: share.token,
    document_hash: stored.document_hash,
    expires_at: stored.expires_at,
    link: shareLink(configuredPublicOrigin(mod.app), share.document_id, share.token)
  };
}

async function existingShare(mod, clientKey) {
  if (!clientKey || typeof mod.database.readShareByClientKey !== 'function') {
    return null;
  }
  const share = await mod.database.readShareByClientKey(clientKey).catch(() => null);
  if (!share) {
    return null;
  }
  const stored = await mod.database.getDocument(share.document_id).catch(() => null);
  if (!stored || stored.expired) {
    return null;
  }
  return storedShare(mod, share, stored, true);
}

function mailFailure(err) {
  return String(err?.message || err || 'The mail relay did not accept the message.')
    .replace(/\s+/g, ' ')
    .replace(/SG\.[A-Za-z0-9._-]+/g, 'SG.[redacted]')
    .trim()
    .slice(0, 300);
}

async function createShare(mod, data) {
  const recipients = recipientList(data.recipients);
  if (!recipients.length || invalidRecipients(recipients).length) {
    return shareError('Enter a valid email address for each recipient.');
  }
  const clientKey = String(data.client_key || '').trim();
  const already = await existingShare(mod, clientKey);
  if (already) {
    return already;
  }
  const purpose = data.purpose === 'access' ? 'access' : 'sign';
  const encrypted = data.is_encrypted === true;
  const payload = encrypted ? String(data.document || '') : data.document;
  if (encrypted && !payload) {
    return shareError('The encrypted document was not included in the upload.');
  }
  if (payload) {
    const omitted = await unfinalizedEmailOmitted(mod, payload, encrypted ? String(data.password || '') : '');
    if (omitted) {
      return shareError('Email verification is required and cannot be removed.');
    }
  }
  const settings = {
    time_zone: safeZone(data.time_zone),
    asks: { photo: data.asks?.photo === true, passport: data.asks?.passport === true }
  };
  const now = Date.now();
  if (purpose === 'sign') {
    settings.deadline = signingDeadline(now, settings.time_zone);
  }
  let stored;
  try {
    stored = await mod.database.saveDocument(payload, {
      isEncrypted: encrypted,
      expiresAt: settings.deadline || now + SHARE_RETENTION_MS,
      tier: data.tier === 'premium' ? 'premium' : 'free'
    });
  } catch (err) {
    const detail = String(err?.message || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    return shareError(detail
      ? `${detail} Nothing was shared. Your recipients and password are still on this screen. Try again.`
      : 'SaitoSign could not store this document. Nothing was shared. Your recipients and password are still on this screen. Try again.');
  }
  const share = {
    document_id: stored.document_id,
    token: mod.app.crypto.generateSecureRandomBytes(32).toString('hex'),
    purpose,
    originator_name: String(data.originator_name || '').trim() || 'A SaitoSign user',
    originator_email: String(data.originator_email || '').trim(),
    document_name: String(data.document_name || 'document').trim() || 'document',
    recipients,
    created_at: Date.now(),
    client_key: clientKey,
    settings
  };
  try {
    await mod.database.saveShare(share);
  } catch (err) {
    const raced = await existingShare(mod, clientKey);
    try {
      await mod.database.deleteDocument(stored.document_id);
    } catch (cleanup) {}
    if (raced) {
      return raced;
    }
    const detail = mailFailure(err);
    return shareError(detail
      ? `SaitoSign could not save the recipient list: ${detail}. Nothing was shared. Try again.`
      : 'SaitoSign could not save the recipient list. Nothing was shared. Try again.');
  }
  return storedShare(mod, share, stored, false);
}

async function fetchShare(mod, data) {
  const id = String(data.document_id || '').trim();
  const share = await mod.database.readShare(id).catch(() => null);
  if (!share || !sameToken(share.token, data.token)) {
    return shareError('This document is not available. It may have passed its signing deadline and been deleted. Ask the sender to send it again.');
  }
  let stored;
  try {
    stored = await mod.database.getDocument(id);
  } catch (err) {
    return shareError(err?.code === 'expired' ? 'This shared document has expired.' : 'The shared document could not be read.');
  }
  if (!stored || stored.expired) {
    return shareError(`This document has expired. Ask the sender to send it again.`);
  }
  return {
    success: true,
    document_id: id,
    document_hash: stored.document_hash,
    is_encrypted: stored.is_encrypted,
    expires_at: stored.expires_at,
    purpose: share.purpose,
    originator_name: share.originator_name,
    document_name: share.document_name,
    document: stored.is_encrypted ? stored.document_data : stored.document
  };
}

const mergeQueues = new Map();

function enqueueMerge(id, task) {
  const previous = mergeQueues.get(id) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  mergeQueues.set(id, run);
  return run.finally(() => {
    if (mergeQueues.get(id) === run) {
      mergeQueues.delete(id);
    }
  });
}

async function updateShare(mod, data, tx, password) {
  const id = String(data.document_id || '').trim();
  const share = await mod.database.readShare(id).catch(() => null);
  if (!share || !sameToken(share.token, data.token)) {
    return shareError('This document is not available. It may have passed its signing deadline and been deleted. Ask the sender to send it again.');
  }
  return enqueueMerge(id, () => mergeShare(mod, id, share, data, tx, password));
}

async function serverIdentity(mod) {
  let serverKey = String(mod.publicKey || '').trim();
  if (!serverKey && typeof mod.app?.wallet?.getPublicKey === 'function') {
    serverKey = String(await mod.app.wallet.getPublicKey()).trim();
  }
  return serverKey;
}

async function mergeShare(mod, id, share, data, tx, password) {
  const encrypted = data.is_encrypted === true;
  const signer = uploaderKey(mod.app, tx);
  if (!signer.ok) {
    return shareError(signer.error);
  }
  const serverKey = await serverIdentity(mod);
  if (!serverKey) {
    return shareError('SaitoSign could not confirm the identity server for this signature.');
  }
  if (encrypted && !password) {
    return shareError('Enter the document password so SaitoSign can validate this encrypted document.');
  }
  let submitted;
  try {
    const { documentFromStored } = require('./share-client');
    submitted = await documentFromStored(mod.app, data.document, encrypted ? password : '');
  } catch (err) {
    if (err?.code === 'password') {
      return shareError('The password could not unlock this document.');
    }
    return shareError(err?.message || 'The signed document could not be read.');
  }
  let merged;
  let proofTx = null;
  let made = [];
  const now = Date.now();
  try {
    const { zipPackage } = require('./archive');
    const { encryptPackage } = require('./envelope');
    const { documentFromStored } = require('./share-client');
    merged = await commitCanonicalMerge({
      app: mod.app,
      signerKey: signer.publicKey,
      serverKey,
      submitted,
      restart: data.restart_signer === true,
      // One clock reading, so the last signer's time equals the completion time.
      stamp: (record, slot) => stampSignerCompletion(mod.app, record, slot, serverKey, now),
      finalize: async (record) => {
        const result = await createServerFinalization(mod.app, record, serverKey, now);
        if (result.created) {
          // Before the PDF is built, so the blockchain ID can be printed on it.
          try {
            proofTx = await createChainProof(mod.app, record, serverKey, configuredPublicOrigin(mod.app));
          } catch (err) {
            // A signed document must not fail because of the blockchain.
            console.error('SaitoSign could not prepare the blockchain entry:', err?.message || err);
          }
        }
        return result;
      },
      readCanonical: async () => {
        const stored = await mod.database.getDocument(id);
        if (!stored) {
          const missing = new Error('SaitoSign document was not found.');
          missing.code = 'not_found';
          throw missing;
        }
        if (stored.expired) {
          const expired = new Error('This shared document has expired.');
          expired.code = 'expired';
          throw expired;
        }
        if (Boolean(stored.is_encrypted) !== encrypted) {
          const invalid = new Error('The stored document type does not match this update.');
          invalid.code = 'invalid';
          throw invalid;
        }
        const payload = stored.is_encrypted ? stored.document_data : stored.document;
        return {
          record: await documentFromStored(mod.app, payload, encrypted ? password : ''),
          storageHash: stored.document_hash
        };
      },
      buildArchive: async (record) => {
        const serverExportModule = await import(/* webpackIgnore: true */ './server-export.js');
        const serverExport = serverExportModule.default || serverExportModule;
        const archive = await serverExport.buildServerDocumentArchive(mod.app, record);
        made = archive.made || [];
        const packed = zipPackage(archive.bytes);
        if (!encrypted) {
          return packed;
        }
        return encryptPackage(JSON.stringify(packed), password);
      },
      writeCanonical: (packed, expectedHash, meta) => {
        const expiry = meta?.finalizedNow ? 'final' : 'retain';
        const writeOptions = {
          expectedHash,
          expiry,
          finalizedAt: meta?.finalizedAt,
          retentionMs: SHARE_RETENTION_MS
        };
        if (encrypted) {
          return mod.database.updateSharedPayload(id, packed, { ...writeOptions, isEncrypted: true });
        }
        return mod.database.saveMergedPayload(id, packed, writeOptions);
      }
    });
  } catch (err) {
    return shareUpdateError(err);
  }
  if (!merged.ok) {
    return shareError(merged.error);
  }
  if (merged.stored) {
    await noteAcceptance(mod, data.acceptance, { role: 'signer', publickey: signer.publicKey, email: merged.record?.users?.[merged.slot]?.email, document_hash: String(merged.record?.hash || '') });
  }
  const complete = merged.complete === true && allActionsSigned(mod.app, merged.record.actions, merged.record.users, merged.record) === true;
  let completionEmail = null;
  let notification = { attempted: false, failed: false };
  if (merged.stored && merged.finalizedNow && proofTx && merged.record.chainProof) {
    try {
      await sendChainProof(mod, merged.record, proofTx);
    } catch (err) {
      console.error('SaitoSign blockchain entry was not sent; it will be tried again:', err?.message || err);
    }
  }
  if (merged.stored && merged.finalizedNow && merged.record.chainProof) {
    await rememberFiles(mod, merged.record.chainProof.id, made)
      .catch((err) => console.error('SaitoSign could not note the finished files:', err?.message || err));
  }
  if (merged.stored && merged.finalizedNow) {
    const party = merged.record?.users?.[merged.slot];
    completionEmail = await sendCompletionEmail(mod, share, merged.record, party?.email);
    notification = {
      attempted: true,
      failed: completionEmail?.failed === true
    };
  } else if (merged.stored) {
    const party = merged.record?.users?.[merged.slot];
    notification = await notifySignatureMerge(mod, share, {
      complete,
      signerName: merged.signerName,
      signerEmail: party?.email
    });
  }
  return {
    success: true,
    document_id: id,
    document_hash: merged.storageHash,
    is_encrypted: encrypted,
    merged: merged.stored === true,
    already_present: merged.stored !== true,
    added: merged.added,
    complete,
    finalized: Boolean(merged.record?.serverFinalization) && complete,
    // QA: hand the completion stamp back so the signer's own copy (and the
    // PDF they download straight away) shows when the signing finished.
    server_finalization: complete && merged.record?.serverFinalization ? merged.record.serverFinalization : null,
    chain_proof: complete && merged.record?.chainProof ? merged.record.chainProof : null,
    signer_completions: merged.record?.signerCompletions || [],
    completion_email_sent: completionEmail?.sent || 0,
    notification_attempted: notification?.attempted === true,
    notification_failed: notification?.failed === true,
    stages: ['uploaded', 'verified', 'validated', 'merged', 'saved']
  };
}

function shareUpdateError(err) {
  if (err?.code === 'password') {
    return shareError('The password could not unlock this document.');
  }
  if (err?.code === 'conflict') {
    return shareError('conflict');
  }
  if (err?.code === 'expired') {
    return shareError('This shared document has expired.');
  }
  if (err?.code === 'invalid') {
    return shareError(err.message);
  }
  return shareError(err?.message || 'The updated document could not be stored. Try the upload again.');
}

function notificationRecipients(share, signerEmail) {
  const seen = new Set();
  const emails = [];
  const add = (value) => {
    const email = normalizeEmail(value);
    if (!email || seen.has(email)) {
      return;
    }
    seen.add(email);
    emails.push(email);
  };
  const recipients = Array.isArray(share?.recipients) ? share.recipients : [];
  recipients.forEach((recipient) => add(recipient?.email));
  add(share?.originator_email);
  add(signerEmail);
  return emails;
}

async function sendCompletionEmail(mod, share, record, signerEmail) {
  try {
    const mail = mod.app.modules.returnModule('MailRelay');
    if (!mail || typeof mail.sendMail !== 'function') {
      console.error('SaitoSign completion email was not sent: the mail relay is unavailable.');
      return { sent: 0, failed: true };
    }
    const link = shareLink(configuredPublicOrigin(mod.app), share.document_id, share.token);
    // QA 20 Dec: name the document, so separate documents do not merge into
    // one Gmail conversation and people can tell which one finished.
    const docName = String(record?.document?.name || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
    const subject = docName
      ? `Completed: everyone has signed ${docName}`
      : 'Your SaitoSign document has been completed';
    const body = buttonEmail({
      before: [
        docName ? `"${docName}" has been signed by everyone.` : 'Your document has been signed by everyone.',
        'You can now download the signed document and the certificate, which is the proof of who signed and when.'
      ],
      button: 'Get the signed document and certificate',
      link,
      after: [`Please keep your own copy. This one stays available for ${retentionPhrase()} and is then permanently deleted from our server.`]
    });
    const targets = notificationRecipients(share, signerEmail);
    (Array.isArray(record?.users) ? record.users : []).forEach((user) => {
      const email = normalizeEmail(user?.email);
      if (email && !targets.includes(email)) {
        targets.push(email);
      }
    });
    let sent = 0;
    for (let i = 0; i < targets.length; i += 1) {
      try {
        await mail.sendMail({
          to: targets[i],
          ...sender({ name: share.originator_name, email: share.originator_email }),
          subject,
          ...body
        });
        sent += 1;
      } catch (err) {
        console.error(mailFailure(err));
      }
    }
    if (sent !== targets.length) {
      console.error(`SaitoSign completion email reached ${sent} of ${targets.length} parties. It was not retried.`);
    }
    return { sent, failed: sent !== targets.length };
  } catch (err) {
    console.error(mailFailure(err));
    return { sent: 0, failed: true };
  }
}

async function notifySignatureMerge(mod, share, details) {
  const targets = notificationRecipients(share, details.signerEmail);
  if (!targets.length) {
    return { attempted: false, failed: false };
  }
  try {
    const mail = mod.app.modules.returnModule('MailRelay');
    if (!mail || typeof mail.sendMail !== 'function') {
      return { attempted: true, failed: true };
    }
    const link = shareLink(configuredPublicOrigin(mod.app), share.document_id, share.token);
    const name = String(details.signerName || '').trim() || 'A signer';
    const subject = `${name} completed the required signatures on ${share.document_name}`;
    const body = buttonEmail({
      before: [`${name} has completed the required signatures on "${share.document_name}".`],
      button: 'Open the latest version',
      link
    });
    let sent = 0;
    for (let i = 0; i < targets.length; i += 1) {
      try {
        await mail.sendMail({
          to: targets[i],
          ...sender({ name: share.originator_name, email: share.originator_email }),
          subject,
          ...body
        });
        sent += 1;
      } catch (err) {
        console.error(mailFailure(err));
      }
    }
    return { attempted: true, failed: sent !== targets.length };
  } catch (err) {
    console.error(mailFailure(err));
    return { attempted: true, failed: true };
  }
}

async function unfinalizedEmailOmitted(mod, payload, password) {
  try {
    const { documentFromStored } = require('./share-client');
    const record = await documentFromStored(mod.app, payload, password || '');
    return record?.finalized !== true && record?.metadata?.verification?.email === false;
  } catch (err) {
    return false;
  }
}

async function ensureRecipientSecrets(mod, share) {
  const recipients = assignRecipientSecrets(mod.app, share.recipients);
  const changed = recipients.some((recipient, index) => recipient !== share.recipients[index]);
  if (!changed) {
    return share;
  }
  await mod.database.updateShareRecipients(share.document_id, recipients);
  return { ...share, recipients };
}

// Said in the invitation, before the person decides to sign (Arnold, 24 Dec).
function identityNotice(asks, name) {
  const items = [];
  if (asks?.photo) items.push('take a photo of yourself');
  if (asks?.passport) items.push("add a photo of your passport or driver's licence");
  if (!items.length) return '';
  return `${name} has asked you to ${items.join(' and to ')} when you sign, as a record of who signed. Everyone with the link to this document can see it. It is deleted from SaitoSign ${retentionPhrase()} after everyone has signed, or at the signing deadline if someone has not. Anyone who downloads the full record (ZIP) keeps a copy.`;
}

async function inviteShare(mod, data) {
  const id = String(data.document_id || '').trim();
  const storedShare = await mod.database.readShare(id).catch(() => null);
  if (!storedShare || !sameToken(storedShare.token, data.token)) {
    return shareError('This sharing link is not valid.');
  }
  let share;
  try {
    share = await ensureRecipientSecrets(mod, storedShare);
  } catch (err) {
    return shareError('SaitoSign could not save the invitation secrets, so the emails were not sent.');
  }
  const origin = configuredPublicOrigin(mod.app);
  const link = shareLink(origin, id, share.token);
  if (!link) {
    return shareError('This server does not have a public address configured, so the invitation link could not be created.');
  }
  const mail = mod.app.modules.returnModule('MailRelay');
  if (!mail || typeof mail.sendMail !== 'function') {
    return {
      success: false,
      stored: true,
      link,
      error: 'SaitoSign could not find the mail relay, so the invitation emails were not sent.'
    };
  }
  if (typeof mail.ensureMailRelayService === 'function') {
    mail.ensureMailRelayService();
  }
  const signing = share.purpose === 'sign';
  const deadline = signing ? Number(share.settings?.deadline) || 0 : 0;
  const until = deadline ? `Please sign by the end of ${deadlineText(deadline, share.settings.time_zone)}. After that the document is deleted from SaitoSign.` : '';
  const notice = signing ? identityNotice(share.settings?.asks, share.originator_name) : '';
  const subject = signing
    ? `Please sign ${share.document_name}`
    : `${share.originator_name} shared ${share.document_name} with you`;
  const bodyFor = (address) => buttonEmail({
    before: [
      signing
        ? `${share.originator_name} asked you to sign "${share.document_name}" in SaitoSign.`
        : `${share.originator_name} gave you access to "${share.document_name}" in SaitoSign.`,
      until,
      notice
    ].filter(Boolean),
    button: signing ? 'Review and sign' : 'Open the document',
    link: address,
    after: [
      signing ? 'The first time you sign on a phone or computer, SaitoSign emails you a 6-digit code to confirm it is you.' : '',
      `${signing ? 'Once everyone has signed, SaitoSign' : 'SaitoSign'} keeps the document for ${retentionPhrase()}, then deletes it.`,
      share.originator_email ? `If you were not expecting this, you can ignore the message or contact ${share.originator_email}.` : 'If you were not expecting this, you can ignore the message.'
    ].filter(Boolean)
  });
  const requested = Array.isArray(data.recipients) ? recipientList(data.recipients) : null;
  const targets = requested
    ? share.recipients.filter((recipient) => requested.some((item) => item.email === normalizeEmail(recipient.email)))
    : share.recipients;
  const failed = [];
  let sent = 0;
  for (let i = 0; i < targets.length; i += 1) {
    const recipient = targets[i];
    const personal = recipientLink(origin, id, share.token, recipient.verify_secret) || link;
    try {
      await mail.sendMail({
        to: recipient.email,
        ...sender({ name: share.originator_name, email: share.originator_email }),
        subject,
        ...bodyFor(personal)
      });
      sent += 1;
    } catch (err) {
      failed.push(`${recipient.email}: ${mailFailure(err)}`);
    }
  }
  if (failed.length) {
    return {
      success: false,
      stored: true,
      link,
      sent,
      error: `The mail relay rejected ${failed.length === 1 ? 'an invitation' : 'invitations'}. ${failed.join(' ')}`
    };
  }
  return { success: true, stored: true, link, sent };
}

async function redeemEmail(mod, data, tx) {
  const signer = uploaderKey(mod.app, tx);
  if (!signer.ok) {
    return shareError(signer.error);
  }
  const id = String(data.document_id || '').trim();
  const share = await mod.database.readShare(id).catch(() => null);
  if (!share || !sameToken(share.token, data.token)) {
    return shareError('This sharing link is not valid.');
  }
  let stored;
  try {
    stored = await mod.database.getDocument(id);
  } catch (err) {
    return shareError(err?.code === 'expired' ? 'This shared document has expired.' : 'The shared document could not be read.');
  }
  if (!stored || stored.expired) {
    return shareError('This shared document has expired.');
  }
  const recipient = recipientForSecret(mod.app, share.recipients, data.verify_secret);
  if (!recipient || !recipient.email) {
    return shareError('This invitation could not be verified.');
  }
  // The link says who was invited, and no more. It used to confirm the email
  // as well, so anyone it was forwarded to could sign as that person (22 Dec).
  // The email is confirmed by code, once on each device.
  return {
    success: true,
    email: recipient.email,
    signer_index: Number.isInteger(recipient.signerIndex) ? recipient.signerIndex : null
  };
}

// A person who has signed must not be stopped because this record failed.
async function noteAcceptance(mod, entry, person) {
  try {
    if (await saveAcceptance(mod, entry, person)) return;
    console.error(`SaitoSign has no valid acceptance of the terms from a ${person.role}.`);
  } catch (err) {
    console.error('SaitoSign could not save an acceptance of the terms:', err?.message || err);
  }
}

async function handleShareRequest(mod, data, tx) {
  let password = '';
  if (data && Object.prototype.hasOwnProperty.call(data, 'password')) {
    password = String(data.password || '');
    delete data.password;
  }
  const action = String(data?.action || '');
  if (!mod.database || mod.app.BROWSER) {
    return shareError('Document sharing is only available from the SaitoSign server.');
  }
  if (action === 'create') {
    const result = await createShare(mod, data);
    const sender = result?.success ? uploaderKey(mod.app, tx) : null;
    if (sender?.ok) await noteAcceptance(mod, data.acceptance, { role: 'sender', publickey: sender.publicKey, email: data.originator_email });
    return result;
  }
  if (action === 'fetch') return fetchShare(mod, data);
  if (action === 'update') return updateShare(mod, data, tx, password);
  if (action === 'invite') return inviteShare(mod, data);
  if (action === 'redeem-email') return redeemEmail(mod, data, tx);
  return shareError('SaitoSign did not recognize that sharing request.');
}

module.exports = {
  handleShareRequest,
  PUBLIC_KEY_MISMATCH,
  assignRecipientSecrets,
  recipientForSecret,
  hashRecipientSecret,
  redeemEmail
};
