const { buttonEmail, sender } = require('./share-email');

const MAIL_WAIT_MS = 6000;

async function signEmailVerification(app, email, publickey) {
  const message = emailVerificationMessage(email, publickey);
  const signature = app.crypto.signMessage(message, await app.wallet.getPrivateKey());
  return { message, signature };
}

async function verifyEmail(app, email, publickey, shortCode = '') {
  const { message, signature } = await signEmailVerification(app, email, publickey);
  const link = verificationLink(app, signature);
  // QA: lay users could not type or reliably copy the 128-character code, so
  // the email leads with the link and, when the server issued one, a 6-digit
  // code. QA 20 Dec: the 128-character code for older clients is only added
  // when there is no link; with a link it looked like spam and the link
  // already carries it.
  const ask = 'You were asked to confirm this email address before signing a document with SaitoSign.';
  const ignore = 'If you did not ask for this, you can ignore this email. Nobody can sign as you without it.';
  // QA 23 Dec: same short message with a button as the other emails. A bare
  // tracking link in plain text looks like spam to mail filters.
  const body = link && shortCode
    ? buttonEmail({
      before: [ask, `Your 6-digit code: ${shortCode}`, 'Type it into SaitoSign. It works for 30 minutes. Or press the button:'],
      button: 'Confirm it is me',
      link,
      after: [ignore]
    })
    : {
      text: [
        'Hello,', '', ask, '',
        ...(link ? ['Click this link to confirm it is you:', '', link, ''] : []),
        ...(shortCode
          ? ['Type this 6-digit code into SaitoSign:', '', `    ${shortCode}`, '', 'The code works for 30 minutes.', '']
          : ['Or copy this code into SaitoSign:', '', signature, '']),
        ignore, '', 'Thanks,', 'SaitoSign',
        ...(shortCode ? ['', '', 'For older versions of SaitoSign, the full code is:', signature] : [])
      ].join('\n'),
      ishtml: false
    };

  const mail = app.modules.returnModule('MailRelay');
  const sending = Promise.resolve().then(() => mail.sendMail({
    to: email,
    ...sender(),
    subject: shortCode ? `Your SaitoSign code: ${shortCode}` : 'Verify your email for SaitoSign',
    ...body
  }));
  sending.catch((err) => console.error('SaitoSign code email was not sent:', err?.message || err));
  // QA 23 Dec: a failed send used to be reported as sent, so the signer waited
  // for a code that was never coming. Wait for the mail service to accept or
  // refuse it, but not so long that the page gives up first.
  let timer = null;
  try {
    await Promise.race([sending, new Promise((resolve) => { timer = setTimeout(resolve, MAIL_WAIT_MS); })]);
  } finally {
    clearTimeout(timer);
  }

  return { message, signature };
}

async function verifyPhoto(app, publickey, image) {
  const photo = String(image || '').trim();
  const key = String(publickey || '').trim();
  if (!photo || !key) {
    throw new Error('That photo could not be saved.');
  }
  const digest = app.crypto.hash(photo);
  const message = `Photo received for verification of publickey ${key} with image ${digest}`;
  const signature = app.crypto.signMessage(message, await app.wallet.getPrivateKey());
  return {
    method: 'photo',
    publickey: key,
    message,
    signature,
    photo
  };
}

async function verifyPassport(app, publickey, image) {
  const documentImage = String(image || '').trim();
  const key = String(publickey || '').trim();
  if (!documentImage.startsWith('data:image/') || !key) {
    throw new Error('That passport image could not be saved.');
  }
  const digest = app.crypto.hash(documentImage);
  const message = `Passport image supplied for verification of publickey ${key} with image ${digest}`;
  const signature = app.crypto.signMessage(message, await app.wallet.getPrivateKey());
  return { method: 'passport', publickey: key, message, signature, image: documentImage };
}

function verificationLink(app, signature) {
  const origin = configuredPublicOrigin(app);
  if (!origin || !signature) {
    return '';
  }
  return `${origin}/saitosign?code=${encodeURIComponent(signature)}`;
}

function verifyEmailSignature(app, email, publickey, signature, serverkey) {
  const message = `Request received for verification of email ${email} with publickey ${publickey}`;
  return app.crypto.verifyMessage(message, signature, serverkey);
}

function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => canonicalJSON(item)).join(',') + ']';
  }
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((key) => JSON.stringify(key) + ':' + canonicalJSON(value[key]))
      .join(',') +
    '}'
  );
}

function pdfPayload(pdf) {
  if (!Array.isArray(pdf)) {
    return [];
  }
  return pdf.map((entry) => ({
    name: String(entry?.name || ''),
    pdf: String(entry?.pdf || '')
  }));
}

function pdfHash(app, pdf) {
  return app.crypto.hash(canonicalJSON(pdfPayload(pdf)));
}

function requireEmailVerification(record) {
  if (!record || record.finalized) {
    return;
  }
  if (record.metadata?.verification && typeof record.metadata.verification === 'object') {
    record.metadata.verification.email = true;
  }
}

function signingConfigurationError(record) {
  if (!pdfPayload(record?.document?.pdf).length) {
    return 'Add the PDF before finalizing this document.';
  }
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  const users = Array.isArray(record?.users) ? record.users : [];
  const required = actions.filter((action) => action?.type === 'signature' || action?.type === 'initial');
  if (!required.length) {
    return 'Add at least one signature position before finalizing this document.';
  }
  for (const action of actions) {
    if (action?.type !== 'signature' && action?.type !== 'initial' && action?.type !== 'date') {
      return 'Each signing action needs a valid type.';
    }
    if (!Number.isInteger(Number(action.id)) || Number(action.id) < 1 || !placedAction(action)) {
      return 'Each signing action needs a page and position.';
    }
    if (action.type !== 'signature' && action.type !== 'initial') {
      continue;
    }
    const user = users[Number(action.user)];
    if (!user) {
      return 'Assign a signer to every signature position.';
    }
    if (!String(user.name || '').trim() || !isEmailAddress(user.email)) {
      return 'Each signer needs a name and email address.';
    }
  }
  if (!record?.metadata || typeof record.metadata !== 'object' || !record.metadata.verification) {
    return 'Choose how signers verify their identity before finalizing this document.';
  }
  if (record.metadata.verification.email !== true) {
    return 'Email verification is required.';
  }
  return '';
}

function placedAction(action) {
  const page = Number(action?.page);
  const x = Number(action?.x);
  const y = Number(action?.y);
  const width = Number(action?.width);
  const height = Number(action?.height);
  return Number.isInteger(page) && page >= 1
    && [x, y, width, height].every((value) => Number.isFinite(value) && value >= 0 && value <= 1)
    && width > 0 && height > 0;
}

function actionPayload(action) {
  const next = {
    id: Number(action.id),
    type: action.type,
    user: Number(action.user),
    page: Number(action.page),
    x: Number(action.x),
    y: Number(action.y),
    width: Number(action.width),
    height: Number(action.height)
  };
  const group = String(action?.group || '').trim();
  if (group) {
    next.group = group;
  }
  return next;
}

function finalizationPayload(app, record, creator = record?.creator) {
  return {
    version: 1,
    creator: String(creator || '').trim(),
    document: {
      name: record?.document?.name || '',
      pdf_hash: pdfHash(app, record?.document?.pdf),
      page_count: Number(record?.document?.page_count) || 0,
      page_width: Number(record?.document?.page_width) || 0,
      page_height: Number(record?.document?.page_height) || 0
    },
    users: (record?.users || []).map((user) => ({ name: String(user?.name || '').trim() })),
    actions: (record?.actions || []).map(actionPayload),
    metadata: record?.metadata || null
  };
}

function creatorProofPayload(app, record, creator = record?.creator) {
  const finalized = record?.finalized === true;
  return {
    version: 1,
    creator: String(creator || '').trim(),
    pdf_hash: pdfHash(app, record?.document?.pdf),
    finalized,
    contract_hash: finalized ? app.crypto.hash(canonicalJSON(finalizationPayload(app, record, creator))) : ''
  };
}

async function createCreatorProof(app, record, creator = record?.creator) {
  const publickey = String(creator || '').trim();
  if (!publickey || !pdfPayload(record?.document?.pdf).length) {
    return false;
  }
  const privateKey = await app.wallet.getPrivateKey();
  const payload = creatorProofPayload(app, record, publickey);
  record.creatorProof = {
    version: 1,
    creator: publickey,
    finalized: payload.finalized,
    contract_hash: payload.contract_hash,
    signature: app.crypto.signMessage(canonicalJSON(payload), privateKey)
  };
  return true;
}

function verifyCreatorProof(app, record) {
  const proof = record?.creatorProof;
  const creator = String(record?.creator || '').trim();
  return Boolean(
    creator && proof?.version === 1 &&
    String(proof.creator || '').trim() === creator &&
    // Earlier SaitoSign builds signed this payload but omitted these duplicated
    // metadata fields from the proof object. Treat those legacy omissions as
    // their signed payload values so editable creator drafts remain usable.
    (proof.finalized === undefined || proof.finalized === (record.finalized === true)) &&
    (proof.contract_hash === undefined || String(proof.contract_hash) === creatorProofPayload(app, record, creator).contract_hash) &&
    proof.signature &&
    app.crypto.verifyMessage(canonicalJSON(creatorProofPayload(app, record, creator)), proof.signature, creator)
  );
}

async function finalizeDocument(app, record, creator) {
  const publickey = String(creator || '').trim();
  if (!publickey || !record || record.finalized) {
    return false;
  }
  // Marks must be part of the pages first (applyMarkup), or nobody would sign them.
  if (Array.isArray(record.markup) && record.markup.length) {
    return false;
  }
  if (record.metadata?.verification) {
    requireEmailVerification(record);
  }
  if (signingConfigurationError(record)) {
    return false;
  }
  record.creator = publickey;
  record.hash = documentHash(app, record);
  const privateKey = await app.wallet.getPrivateKey();
  const signature = app.crypto.signMessage(canonicalJSON(finalizationPayload(app, record, publickey)), privateKey);
  record.finalization = { version: 1, creator: publickey, signature };
  record.finalized = true;
  await createCreatorProof(app, record, publickey);
  record.edited = true;
  return true;
}

async function unfinalizeDocument(app, record) {
  const creator = String(record?.creator || '').trim();
  if (!record?.finalized || !creator || !walletKeys(app).includes(creator)) {
    return false;
  }
  if (!verifyCreatorProof(app, record) || !verifyFinalization(app, record)) {
    return false;
  }

  const previous = {
    finalized: record.finalized,
    finalization: record.finalization,
    creatorProof: record.creatorProof ? JSON.parse(JSON.stringify(record.creatorProof)) : null,
    hash: String(record.hash || ''),
    signatures: (record.users || []).map((user) => (user.signatures || []).map((entry) => ({ ...entry })))
  };
  record.finalized = false;
  record.finalization = null;
  record.hash = '';
  (record.users || []).forEach((user) => {
    user.signatures = [];
  });
  record.edited = true;
  const proved = await createCreatorProof(app, record, creator);
  if (!proved || record.finalized || !verifyCreatorProof(app, record)) {
    record.finalized = previous.finalized;
    record.finalization = previous.finalization;
    record.creatorProof = previous.creatorProof;
    record.hash = previous.hash;
    (record.users || []).forEach((user, index) => {
      user.signatures = previous.signatures[index] || [];
    });
    return false;
  }
  return true;
}

function verifyFinalization(app, record) {
  const finalization = record?.finalization;
  const creator = String(record?.creator || '').trim();
  return Boolean(
    record?.finalized === true &&
    finalization?.version === 1 &&
    creator &&
    String(finalization.creator || '').trim() === creator &&
    finalization.signature &&
    app.crypto.verifyMessage(canonicalJSON(finalizationPayload(app, record, creator)), finalization.signature, creator)
  );
}

function signAction(app, action, privateKey, documentHashValue) {
  const commitment = String(documentHashValue || '').trim();
  if (!commitment) {
    return null;
  }
  const payload = { ...actionPayload(action), document_hash: commitment };
  const signature = app.crypto.signMessage(canonicalJSON(payload), privateKey);
  return { id: payload.id, signature, document_hash: commitment };
}

function actionSignature(user, action) {
  const found = signatureEntry(user, action);
  return typeof found?.signature === 'string' ? found.signature : '';
}

function signatureEntry(user, action) {
  const id = Number(action?.id);
  const list = Array.isArray(user?.signatures) ? user.signatures : [];
  return list.find((entry) => Number(entry?.id) === id) || null;
}

function addSignature(app, action, privateKey, documentHashValue) {
  return signAction(app, { ...action, type: 'signature' }, privateKey, documentHashValue);
}

function addInitial(app, action, privateKey, documentHashValue) {
  return signAction(app, { ...action, type: 'initial' }, privateKey, documentHashValue);
}

function actionSignatureEvidence(app, record, user, action) {
  const entry = signatureEntry(user, action);
  const documentHash = String(record?.hash || '').trim();
  const payload = canonicalJSON({ ...actionPayload(action), document_hash: documentHash });
  return {
    id: Number(action?.id),
    type: action?.type === 'initial' ? 'initial' : 'signature',
    page: Number(action?.page) || 0,
    group: String(action?.group || '').trim(),
    payload,
    documentHash,
    signature: typeof entry?.signature === 'string' ? entry.signature : '',
    recordedHash: String(entry?.document_hash || ''),
    publicKey: String(user?.publickey || '').trim(),
    recorded: Boolean(entry?.signature),
    valid: verifyActionSignature(app, action, user, record) === true
  };
}

function emailEvidence(app, user) {
  const entries = Array.isArray(user?.verifications) ? user.verifications : [];
  return entries
    .filter((entry) => verificationMethod(entry) === 'email')
    .map((entry) => ({
      message: String(entry?.message || ''),
      code: String(entry?.signature || ''),
      serverKey: String(entry?.publickey || '').trim(),
      signerKey: String(user?.publickey || '').trim(),
      returned: entry?.returned === true,
      valid: validVerification(app, entry, user) === true
    }));
}

function imageEvidence(app, user) {
  const entries = Array.isArray(user?.verifications) ? user.verifications : [];
  const images = [];
  entries.forEach((entry) => {
    const method = verificationMethod(entry);
    const src = method === 'photo'
      ? String(entry?.photo || '').trim()
      : method === 'passport'
        ? String(entry?.image || '').trim()
        : '';
    if (!src.startsWith('data:image/')) {
      return;
    }
    images.push({
      kind: method === 'passport' ? 'Passport identity page' : 'Photograph',
      src,
      message: String(entry?.message || ''),
      signature: String(entry?.signature || ''),
      publicKey: String(entry?.publickey || '').trim(),
      valid: validVerification(app, entry, user) === true
    });
  });
  return images;
}

const { configuredPublicOrigin } = require('./recovery');
const { rememberedName } = require('./known-signers');

const verificationCache = new WeakMap();

function verifyActionSignature(app, action, user, record) {
  const publicKey = String(user?.publickey || '');
  const entry = signatureEntry(user, action);
  const expected = String(record?.hash || '').trim();
  if (!action || !entry?.signature || !publicKey || !commitmentIntact(app, record)) {
    return false;
  }
  if (action.type !== 'signature' && action.type !== 'initial') {
    return false;
  }
  if (String(entry.document_hash || '') !== expected) {
    return false;
  }
  const payload = canonicalJSON({ ...actionPayload(action), document_hash: expected });
  let bucket = verificationCache.get(record);
  if (!bucket) {
    bucket = new Map();
    verificationCache.set(record, bucket);
  }
  const key = `${expected}\0${publicKey}\0${entry.signature}\0${payload}`;
  if (bucket.get(key) === true) {
    return true;
  }
  const valid = app.crypto.verifyMessage(payload, entry.signature, publicKey) === true;
  if (valid) {
    bucket.set(key, true);
  }
  return valid;
}

function requiredActions(actions) {
  return (actions || []).filter((action) => action.type === 'signature' || action.type === 'initial');
}

function userActionsSigned(app, actions, users, userIndex, record) {
  const user = users?.[userIndex];
  return requiredActions(actions)
    .filter((action) => action.user === userIndex)
    .every((action) => verifyActionSignature(app, action, user, record));
}

function acceptedSignatureKeys(record) {
  const accepted = new Set();
  (record?.users || []).forEach((user, index) => {
    const list = Array.isArray(user?.signatures) ? user.signatures : [];
    list.forEach((entry) => {
      const signature = typeof entry?.signature === 'string' ? entry.signature : '';
      const id = Number(entry?.id);
      if (!signature || !Number.isInteger(id)) {
        return;
      }
      accepted.add(`${index}:${id}:${signature}`);
    });
  });
  return accepted;
}

function rememberAcceptedSignatures(share, record) {
  if (!share || !record) {
    return;
  }
  share.acceptedSignatures = acceptedSignatureKeys(record);
}

function userSignaturesUploaded(app, record, accepted) {
  if (!record?.finalized || !(accepted instanceof Set)) {
    return false;
  }
  const keys = walletKeys(app);
  if (!keys.length) {
    return false;
  }
  const index = (record.users || []).findIndex((user) => keys.includes(String(user?.publickey || '').trim()));
  if (index < 0) {
    return false;
  }
  const mine = requiredActions(record.actions).filter((action) => action.user === index);
  if (!mine.length || !userActionsSigned(app, record.actions, record.users, index, record)) {
    return false;
  }
  const user = record.users[index];
  return mine.every((action) => {
    const entry = signatureEntry(user, action);
    return Boolean(entry?.signature) && accepted.has(`${index}:${Number(action.id)}:${entry.signature}`);
  });
}

function allActionsSigned(app, actions, users, record) {
  return requiredActions(actions).every((action) =>
    verifyActionSignature(app, action, users?.[action.user], record)
  );
}

function actionStatus(app, actions, users, userIndex, record) {
  const required = requiredActions(actions);
  const signed = required.filter((action) =>
    verifyActionSignature(app, action, users?.[action.user], record)
  ).length;
  const mine = required.filter((action) => action.user === userIndex);
  const mineSigned = mine.filter((action) =>
    verifyActionSignature(app, action, users?.[userIndex], record)
  ).length;
  return {
    required: required.length,
    signed,
    remaining: required.length - signed,
    mine: mine.length,
    mineSigned,
    userComplete: mineSigned === mine.length,
    complete: signed === required.length
  };
}

function isEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function nameFromEmail(email) {
  return String(email)
    .split('@')[0]
    .replace(/[._+-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function walletKeys(app) {
  const raw = String(app.wallet?.publicKey || '').trim();
  const keys = [];
  if (raw) {
    keys.push(raw);
  }
  if (/^[0-9a-fA-F]+$/.test(raw) && raw.length >= 64 && app.crypto?.compressPublicKey) {
    const compressed = app.crypto.compressPublicKey(raw);
    if (compressed && !keys.includes(compressed)) {
      keys.push(compressed);
    }
  }
  return keys;
}

function emailOnKey(stored) {
  const email = String(stored?.email || '').trim();
  if (isEmailAddress(email)) {
    return email;
  }
  const identifier = String(stored?.identifier || '').trim();
  if (isEmailAddress(identifier)) {
    return identifier;
  }
  return '';
}

function knownSigner(app, signers) {
  const list = Array.isArray(signers) ? signers : [];
  const keys = walletKeys(app);
  const byKey = list.filter((signer) => {
    const key = String(signer?.publickey || signer?.publicKey || '').trim();
    return Boolean(key) && keys.includes(key);
  });
  if (byKey.length === 1) {
    return byKey[0];
  }
  return null;
}

function myKeychainEmail(app) {
  if (!app.keychain) {
    return null;
  }
  for (const publickey of walletKeys(app)) {
    const email = emailOnKey(app.keychain.returnKey(publickey, true));
    if (!email) {
      continue;
    }
    const keys = walletKeys(app);
    // QA 20 Dec: use the name the person typed for themselves before
    // ("Arnold Shuchat"), not one made from the email ("ashuchat").
    // QA 21 Dec: when no real name is known, say so (named: false), so the
    // sender is asked for it instead of signing as "ashuchat".
    const typed = rememberedName(app, email);
    return {
      name: typed || nameFromEmail(email) || email,
      named: Boolean(typed),
      email,
      publickey: keys[keys.length - 1]
    };
  }
  return null;
}

function clearEmailIdentifier(app, publickey) {
  const key = String(publickey || '').trim();
  if (!app?.keychain || !key) {
    return;
  }
  const identifier = String(app.keychain.returnKey(key, true)?.identifier || '').trim();
  if (isEmailAddress(identifier)) {
    app.keychain.addKey(key, { identifier: '' });
  }
}

function rememberEmail(app, publickey, email) {
  const address = String(email || '').trim();
  const key = String(publickey || '').trim();
  if (!app.keychain || !key || !isEmailAddress(address)) {
    return;
  }
  const existing = app.keychain.returnKey(key, true);
  const data = { email: address };
  const identifier = String(existing?.identifier || '').trim();
  if (isEmailAddress(identifier)) {
    data.identifier = '';
  }
  app.keychain.addKey(key, data);
  // QA 22 Dec: confirming an email must not lose the full name typed for it.
  const { rememberedName, dropCachedSigner } = require('./known-signers');
  if (!rememberedName(app, address)) {
    dropCachedSigner(app, address);
  }
}

function emailVerificationMessage(email, publickey) {
  return `Request received for verification of email ${email} with publickey ${publickey}`;
}

function verificationMethod(entry) {
  const method = String(entry?.method || '').trim();
  if (method) {
    return method;
  }
  return String(entry?.message || '').startsWith('Request received for verification of email ')
    ? 'email'
    : '';
}

function validVerification(app, entry, user) {
  const email = String(user?.email || '').trim();
  const publickey = String(user?.publickey || '').trim();
  const method = verificationMethod(entry);
  if (!entry?.signature || !entry?.message || !entry?.publickey || !publickey) {
    return false;
  }

  if (method === 'email') {
    if (!isEmailAddress(email) || entry.message !== emailVerificationMessage(email, publickey)) {
      return false;
    }
    return app.crypto.verifyMessage(entry.message, entry.signature, entry.publickey);
  }

  if (method === 'photo') {
    const photo = String(entry.photo || '').trim();
    if (!photo || entry.publickey !== publickey) {
      return false;
    }
    const message = `Photo received for verification of publickey ${publickey} with image ${app.crypto.hash(photo)}`;
    return entry.message === message && app.crypto.verifyMessage(message, entry.signature, publickey);
  }

  if (method === 'passport') {
    const image = String(entry.image || '').trim();
    if (!image.startsWith('data:image/') || entry.publickey !== publickey) {
      return false;
    }
    const message = `Passport image supplied for verification of publickey ${publickey} with image ${app.crypto.hash(image)}`;
    return entry.message === message && app.crypto.verifyMessage(message, entry.signature, publickey);
  }

  return false;
}

function requiredVerificationIds(record) {
  const metadata = record?.metadata || {};
  const tier = metadata.tier === 'premium' ? 'premium' : 'free';
  const verification = metadata.verification || {};
  const ids = [];
  if (verification.email !== false) {
    ids.push('email');
  }
  if (verification.photo === true) {
    ids.push('photo');
  }
  if (tier === 'premium' && verification.passport === true) {
    ids.push('passport');
  }
  if (tier === 'premium' && verification.phone === true) {
    ids.push('mobile');
  }
  if (tier === 'premium' && verification.legal_review === true) {
    ids.push('thirdParty');
  }
  return ids;
}

function verificationSatisfied(app, record, user) {
  const known = verifiedMethods(app, user);
  return requiredVerificationIds(record).every((id) => known.includes(id));
}

function verifiedMethods(app, user) {
  const entries = Array.isArray(user?.verifications) ? user.verifications : [];
  const found = [];
  entries.forEach((entry) => {
    if (!validVerification(app, entry, user)) {
      return;
    }
    const method = verificationMethod(entry);
    if (method) {
      found.push(method);
    }
  });
  return found;
}

function verifiedEmail(app, user) {
  const email = String(user?.email || '').trim();
  const publickey = String(user?.publickey || '').trim();
  if (!isEmailAddress(email) || !publickey) {
    return '';
  }
  const entries = Array.isArray(user.verifications) ? user.verifications : [];
  const holds = entries.some((entry) => {
    if (!entry?.signature || !entry?.message || !entry?.publickey) {
      return false;
    }
    return validVerification(app, entry, user) && verificationMethod(entry) === 'email';
  });
  return holds ? email : '';
}

function canonicalVerification(metadata) {
  const tier = metadata?.tier === 'premium' ? 'premium' : 'free';
  const verification = metadata?.verification || {};
  const next = {
    tier,
    tier_owner: String(metadata?.tier_owner || '').trim(),
    verification: {
      email: verification.email !== false,
      phone: tier === 'premium' && verification.phone === true,
      photo: verification.photo === true,
      passport: verification.passport === true,
      legal_review: tier === 'premium' && verification.legal_review === true
    }
  };
  if (tier === 'premium') {
    next.online_signing = metadata.online_signing === true;
    next.archive_contract = metadata.archive_contract === true;
  }
  return next;
}

function documentCommitment(record) {
  const signers = (record?.users || []).map((user, index) => ({
    index,
    name: String(user?.name || '').trim(),
    email: String(user?.email || '').trim().toLowerCase()
  }));
  const actions = (record?.actions || []).map((action) => actionPayload(action))
    .sort((left, right) => left.id - right.id);
  return {
    version: 1,
    creator: String(record?.creator || '').trim(),
    document: {
      name: String(record?.document?.name || ''),
      pdf: pdfPayload(record?.document?.pdf),
      page_count: Number(record?.document?.page_count) || 0,
      page_width: Number(record?.document?.page_width) || 0,
      page_height: Number(record?.document?.page_height) || 0
    },
    signers,
    actions,
    verification: canonicalVerification(record?.metadata)
  };
}

function documentHash(app, record) {
  const hash = app.crypto.hash(canonicalJSON(documentCommitment(record)));
  commitmentCache.set(record, {
    stamp: commitmentStamp(record),
    refs: pdfRefs(record),
    hash
  });
  return hash;
}

const commitmentCache = new WeakMap();

function commitmentStamp(record) {
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  const users = Array.isArray(record?.users) ? record.users : [];
  const verification = record?.metadata?.verification || {};
  const parts = [
    String(record?.creator || ''),
    String(record?.document?.name || ''),
    String(Number(record?.document?.page_count) || 0),
    String(Number(record?.document?.page_width) || 0),
    String(Number(record?.document?.page_height) || 0)
  ];
  for (let index = 0; index < actions.length; index += 1) {
    const action = actions[index];
    parts.push(
      action?.id,
      action?.type,
      action?.user,
      action?.page,
      action?.x,
      action?.y,
      action?.width,
      action?.height,
      action?.group || ''
    );
  }
  for (let index = 0; index < users.length; index += 1) {
    const user = users[index];
    parts.push(user?.name || '', user?.email || '', user?.publickey || '');
  }
  parts.push(
    verification.email,
    verification.phone,
    verification.photo,
    verification.passport,
    verification.legal_review,
    record?.metadata?.tier,
    record?.metadata?.tier_owner,
    record?.metadata?.online_signing,
    record?.metadata?.archive_contract
  );
  return parts.join('\0');
}

function pdfRefs(record) {
  const pdf = record?.document?.pdf;
  if (!Array.isArray(pdf)) {
    return [];
  }
  return pdf.map((entry) => entry?.pdf);
}

function sameRefs(left, right) {
  if (left.length !== right.length) {
    return false;
  }
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) {
      return false;
    }
  }
  return true;
}

function cachedDocumentHash(app, record) {
  const stamp = commitmentStamp(record);
  const refs = pdfRefs(record);
  const cached = commitmentCache.get(record);
  if (cached && cached.stamp === stamp && sameRefs(cached.refs, refs)) {
    return cached.hash;
  }
  return documentHash(app, record);
}

function commitmentIntact(app, record) {
  const stored = String(record?.hash || '').trim();
  if (!record?.finalized || !stored) {
    return false;
  }
  return stored === cachedDocumentHash(app, record);
}

function documentFullyVerified(app, record) {
  const required = requiredActions(record?.actions);
  return Boolean(
    required.length > 0 &&
    commitmentIntact(app, record) &&
    verifyFinalization(app, record) &&
    allActionsSigned(app, record.actions, record.users, record)
  );
}

function documentUnchanged(app, record) {
  const hash = String(record?.hash || '');
  return Boolean(hash) && hash === cachedDocumentHash(app, record);
}

function contractDocuments(app, record) {
  const files = pdfPayload(record?.document?.pdf);
  const documents = files.map((entry) => ({
    kind: 'pdf',
    name: entry.name,
    hash: app.crypto.hash(canonicalJSON({ name: entry.name, pdf: entry.pdf }))
  }));
  documents.push({
    kind: 'pdf_set',
    name: '',
    hash: pdfHash(app, record?.document?.pdf)
  });
  documents.push({
    kind: 'commitment',
    name: '',
    hash: String(record?.hash || '').trim()
  });
  documents.push({
    kind: 'creator_contract',
    name: '',
    hash: String(record?.creatorProof?.contract_hash || '').trim()
  });
  documents.sort((left, right) => left.kind.localeCompare(right.kind)
    || String(left.name).localeCompare(String(right.name))
    || String(left.hash).localeCompare(String(right.hash)));
  return documents;
}

function collectedSignatures(record) {
  const list = [];
  const creator = String(record?.creator || '').trim();
  const finalization = record?.finalization;
  if (finalization?.signature) {
    list.push({
      kind: 'creator_finalization',
      user: -1,
      id: 0,
      publickey: String(finalization.creator || creator).trim(),
      signature: String(finalization.signature),
      document_hash: '',
      message: '',
      type: ''
    });
  }
  const proof = record?.creatorProof;
  if (proof?.signature) {
    list.push({
      kind: 'creator_proof',
      user: -1,
      id: 0,
      publickey: String(proof.creator || creator).trim(),
      signature: String(proof.signature),
      document_hash: String(proof.contract_hash || ''),
      message: '',
      type: ''
    });
  }
  const users = Array.isArray(record?.users) ? record.users : [];
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  users.forEach((user, index) => {
    const publickey = String(user?.publickey || '').trim();
    (Array.isArray(user?.verifications) ? user.verifications : []).forEach((entry) => {
      const kind = verificationMethod(entry);
      if (kind !== 'email' && kind !== 'photo' && kind !== 'passport') {
        return;
      }
      if (!entry?.signature) {
        return;
      }
      list.push({
        kind,
        user: index,
        id: 0,
        publickey: String(entry.publickey || '').trim(),
        signature: String(entry.signature),
        document_hash: '',
        message: String(entry.message || ''),
        type: ''
      });
    });
    (Array.isArray(user?.signatures) ? user.signatures : []).forEach((entry) => {
      if (!entry?.signature) {
        return;
      }
      const action = actions.find((item) => Number(item?.id) === Number(entry.id));
      list.push({
        kind: 'user_action',
        user: index,
        id: Number(entry.id) || 0,
        publickey,
        signature: String(entry.signature),
        document_hash: String(entry.document_hash || ''),
        message: '',
        type: action?.type === 'initial' ? 'initial' : 'signature'
      });
    });
  });
  list.sort((left, right) => left.kind.localeCompare(right.kind)
    || left.user - right.user
    || left.id - right.id
    || String(left.signature).localeCompare(String(right.signature)));
  return list;
}

// Version 2 also covers the completion time. In version 1 the time stood
// beside the signature, so it could be changed without breaking it.
function serverFinalizationMessage(app, record, finalizedAt = '') {
  return `Request received for finalization of documents ${canonicalJSON(contractDocuments(app, record))} with signatures ${canonicalJSON(collectedSignatures(record))}${finalizedAt ? ` at ${finalizedAt}` : ''}`;
}

// QA 23 Dec (Arnold): record when each signer finished everything they had to
// sign. One time per person; single signatures and initials are not timed.
function signerCompletionMessage(record, index, completedAt) {
  const user = record?.users?.[index];
  const signatures = (Array.isArray(user?.signatures) ? user.signatures : [])
    .map((entry) => ({ id: Number(entry?.id), signature: String(entry?.signature || '') }))
    .sort((left, right) => left.id - right.id);
  return `SaitoSign signer ${index} completed document ${String(record?.hash || '')} with publickey ${String(user?.publickey || '').trim()} and signatures ${canonicalJSON(signatures)} at ${completedAt}`;
}

function signerFinished(app, record, index) {
  const user = record?.users?.[index];
  const mine = requiredActions(record?.actions).filter((action) => Number(action.user) === index);
  return Boolean(user) && mine.length > 0
    && mine.every((action) => verifyActionSignature(app, action, user, record) === true);
}

// Used for reminders: has this person made every signature asked of them?
function signerActionsComplete(app, record, index) {
  return signerFinished(app, record, index);
}

function signerCompletedAt(app, record, index, serverKey) {
  const key = String(serverKey || '').trim();
  const entry = (Array.isArray(record?.signerCompletions) ? record.signerCompletions : [])
    .find((item) => Number(item?.user) === index);
  if (!key || !entry?.signature || String(entry.publickey || '').trim() !== key || !entry.completed_at) {
    return '';
  }
  const message = signerCompletionMessage(record, index, entry.completed_at);
  return app.crypto.verifyMessage(message, entry.signature, key) === true ? String(entry.completed_at) : '';
}

// Called by the server right after it accepted this signer's signatures.
async function stampSignerCompletion(app, record, index, serverPublicKey, now = Date.now()) {
  const serverKey = String(serverPublicKey || '').trim();
  if (!serverKey || record?.serverFinalization || !signerFinished(app, record, index)
    || signerCompletedAt(app, record, index, serverKey)) {
    return false;
  }
  const completed_at = new Date(now).toISOString();
  const signature = app.crypto.signMessage(signerCompletionMessage(record, index, completed_at), await app.wallet.getPrivateKey());
  record.signerCompletions = (Array.isArray(record.signerCompletions) ? record.signerCompletions : [])
    .filter((item) => Number(item?.user) !== index)
    .concat({ user: index, completed_at, publickey: serverKey, signature });
  return true;
}

function emailServerKeys(record) {
  const keys = [];
  (Array.isArray(record?.users) ? record.users : []).forEach((user) => {
    (Array.isArray(user?.verifications) ? user.verifications : []).forEach((entry) => {
      if (verificationMethod(entry) !== 'email') {
        return;
      }
      const key = String(entry?.publickey || '').trim();
      if (key && !keys.includes(key)) {
        keys.push(key);
      }
    });
  });
  return keys;
}

function verifyServerAttestation(app, record, expectedServerKey) {
  const proof = record?.serverFinalization;
  if (!proof || typeof proof !== 'object') {
    return false;
  }
  const key = String(proof.publickey || '').trim();
  const signature = String(proof.signature || '');
  const message = String(proof.message || '');
  const version = Number(proof.version);
  if ((version !== 1 && version !== 2) || !key || !signature || !message || !String(proof.finalized_at || '').trim()) {
    return false;
  }
  const expected = String(expectedServerKey || '').trim();
  if (expected && key !== expected) {
    return false;
  }
  const known = emailServerKeys(record);
  if (known.length && !known.includes(key)) {
    return false;
  }
  if (!expected && !known.length) {
    return false;
  }
  if (message !== serverFinalizationMessage(app, record, version === 2 ? proof.finalized_at : '')) {
    return false;
  }
  return app.crypto.verifyMessage(message, signature, key) === true;
}

function storedUserSignaturesVerify(app, record) {
  const users = Array.isArray(record?.users) ? record.users : [];
  const actions = Array.isArray(record?.actions) ? record.actions : [];
  for (let index = 0; index < users.length; index += 1) {
    const signatures = Array.isArray(users[index]?.signatures) ? users[index].signatures : [];
    for (let i = 0; i < signatures.length; i += 1) {
      const action = actions.find((item) => Number(item?.id) === Number(signatures[i]?.id));
      if (!action || Number(action.user) !== index) {
        return false;
      }
      if (verifyActionSignature(app, action, users[index], record) !== true) {
        return false;
      }
    }
  }
  return true;
}

function includedProofsVerify(app, record) {
  const users = Array.isArray(record?.users) ? record.users : [];
  for (let index = 0; index < users.length; index += 1) {
    const entries = Array.isArray(users[index]?.verifications) ? users[index].verifications : [];
    for (let i = 0; i < entries.length; i += 1) {
      const kind = verificationMethod(entries[i]);
      if (kind !== 'email' && kind !== 'photo' && kind !== 'passport') {
        continue;
      }
      if (validVerification(app, entries[i], users[index]) !== true) {
        return false;
      }
    }
  }
  return true;
}

function serverFinalizationReady(app, record) {
  if (!commitmentIntact(app, record) || !verifyFinalization(app, record) || !verifyCreatorProof(app, record)) {
    return false;
  }
  if (allActionsSigned(app, record?.actions, record?.users, record) !== true) {
    return false;
  }
  if (!storedUserSignaturesVerify(app, record) || !includedProofsVerify(app, record)) {
    return false;
  }
  const required = new Set(requiredActions(record?.actions).map((action) => Number(action.user)));
  const users = Array.isArray(record?.users) ? record.users : [];
  for (const index of required) {
    if (!users[index] || verificationSatisfied(app, record, users[index]) !== true) {
      return false;
    }
  }
  return required.size > 0;
}

async function createServerFinalization(app, record, serverPublicKey, now = Date.now()) {
  const serverKey = String(serverPublicKey || '').trim();
  if (!record || !serverKey) {
    return { created: false, incomplete: true };
  }
  if (record.serverFinalization) {
    if (verifyServerAttestation(app, record, serverKey)) {
      return { created: false, already: true };
    }
    return { created: false, invalid: true };
  }
  if (!serverFinalizationReady(app, record)) {
    return { created: false, incomplete: true };
  }
  const privateKey = await app.wallet.getPrivateKey();
  const finalized_at = new Date(now).toISOString();
  const message = serverFinalizationMessage(app, record, finalized_at);
  const signature = app.crypto.signMessage(message, privateKey);
  record.serverFinalization = {
    version: 2,
    publickey: serverKey,
    message,
    signature,
    finalized_at
  };
  if (verifyServerAttestation(app, record, serverKey) !== true) {
    delete record.serverFinalization;
    return { created: false, invalid: true };
  }
  return { created: true, finalizedAt: record.serverFinalization.finalized_at };
}

function rememberVerifiedEmails(app, record) {
  const users = Array.isArray(record?.users) ? record.users : [];
  users.forEach((user) => {
    const email = verifiedEmail(app, user);
    if (email) {
      rememberEmail(app, user.publickey, email);
    }
  });
}

module.exports = {
  verifyEmail,
  signEmailVerification,
  verifyPhoto,
  verifyPassport,
  verifyEmailSignature,
  walletKeys,
  verificationLink,
  addSignature,
  addInitial,
  verifyActionSignature,
  finalizationPayload,
  createCreatorProof,
  verifyCreatorProof,
  finalizeDocument,
  unfinalizeDocument,
  verifyFinalization,
  documentHash,
  documentUnchanged,
  commitmentIntact,
  documentFullyVerified,
  signingConfigurationError,
  requireEmailVerification,
  userActionsSigned,
  acceptedSignatureKeys,
  rememberAcceptedSignatures,
  userSignaturesUploaded,
  allActionsSigned,
  actionStatus,
  myKeychainEmail,
  knownSigner,
  clearEmailIdentifier,
  rememberEmail,
  rememberVerifiedEmails,
  verifiedMethods,
  verifiedEmail,
  verificationSatisfied,
  validVerification,
  verificationMethod,
  actionSignatureEvidence,
  emailEvidence,
  imageEvidence,
  emailVerificationMessage,
  contractDocuments,
  collectedSignatures,
  serverFinalizationMessage,
  serverFinalizationReady,
  signerActionsComplete,
  signerCompletedAt,
  stampSignerCompletion,
  createServerFinalization,
  verifyServerAttestation
};
