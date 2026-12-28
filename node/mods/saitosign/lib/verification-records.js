const {
  emailVerificationMessage,
  validVerification,
  verificationMethod,
  verifiedMethods
} = require('./auth');

function walletSignerKey(app) {
  let publickey = String(app?.wallet?.publicKey || '').trim();
  if (/^[0-9a-fA-F]+$/.test(publickey) && publickey.length >= 64 && typeof app?.crypto?.compressPublicKey === 'function') {
    publickey = String(app.crypto.compressPublicKey(publickey) || '').trim();
  }
  return publickey;
}

function namedPublicKey(entry, email) {
  const prefix = `Request received for verification of email ${email} with publickey `;
  const message = String(entry?.message || '');
  if (!email || !message.startsWith(prefix)) {
    return '';
  }
  const named = message.slice(prefix.length);
  if (!named || /\s/.test(named) || message !== emailVerificationMessage(email, named)) {
    return '';
  }
  return named;
}

function signerKeyForRecord(app, user, email) {
  const wanted = String(email || user?.email || '').trim();
  const entries = Array.isArray(user?.verifications) ? user.verifications : [];
  for (const entry of entries) {
    if (verificationMethod(entry) !== 'email') {
      continue;
    }
    const named = namedPublicKey(entry, wanted);
    if (!named) {
      continue;
    }
    const probe = { ...(user || {}), email: wanted, publickey: named };
    // QA C4/C6: an email proof names the device key that earned it. Reuse that
    // key only when this device actually holds it. Otherwise this is a new
    // device (phone -> laptop, or signing on the sender's computer): use this
    // device's key so the old proofs no longer count, the signer re-verifies
    // by email, and the slot is re-bound to a key that can really sign here.
    // Previously the old key was reused, which showed "verified", then no
    // fields could be signed and a false "Signed Successfully" appeared.
    if (validVerification(app, entry, probe) && deviceKeys(app).includes(named)) {
      return named;
    }
  }
  return walletSignerKey(app);
}

function deviceKeys(app) {
  const keys = [];
  const raw = String(app?.wallet?.publicKey || '').trim();
  if (raw) keys.push(raw);
  const compressed = walletSignerKey(app);
  if (compressed && !keys.includes(compressed)) keys.push(compressed);
  return keys;
}

function proofPublicKey(user, fallback) {
  const current = String(user?.publickey || '').trim();
  return current || String(fallback || '').trim();
}

function rememberMethod(entry) {
  const method = verificationMethod(entry);
  if (!entry || (entry.method && String(entry.method).trim() === method)) {
    return entry;
  }
  if (!method) {
    return entry;
  }
  return { ...entry, method };
}

function keepMethod(app, user, entry) {
  const incoming = verificationMethod(entry);
  const kept = (Array.isArray(user?.verifications) ? user.verifications : []).filter((item) => {
    const itemMethod = verificationMethod(item);
    if (!itemMethod || (incoming && itemMethod === incoming)) {
      return false;
    }
    return validVerification(app, item, user);
  }).map((item) => rememberMethod(item));
  const stored = rememberMethod(entry);
  kept.push(stored);
  if (user) {
    user.verifications = kept;
  }
  return kept;
}

function copyVerification(entry) {
  const next = {
    method: verificationMethod(entry),
    publickey: String(entry?.publickey || ''),
    message: String(entry?.message || ''),
    signature: String(entry?.signature || '')
  };
  if (entry?.returned === true) {
    next.returned = true;
  }
  const photo = typeof entry?.photo === 'string' ? entry.photo : '';
  if (photo) {
    next.photo = photo;
  }
  const image = typeof entry?.image === 'string' ? entry.image : '';
  if (image) {
    next.image = image;
  }
  return next;
}

function storedPhoto(user) {
  const entries = Array.isArray(user?.verifications) ? user.verifications : [];
  const entry = entries.find((item) => verificationMethod(item) === 'photo' && typeof item.photo === 'string');
  const image = String(entry?.photo || '').trim();
  return image.startsWith('data:image/') ? image : '';
}

function storedPassport(user) {
  const entries = Array.isArray(user?.verifications) ? user.verifications : [];
  const entry = entries.find((item) => verificationMethod(item) === 'passport' && typeof item.image === 'string');
  const image = String(entry?.image || '').trim();
  return image.startsWith('data:image/') ? image : '';
}

// QA 20 Dec: an email confirmed on this device is remembered for 30 days, so
// the same person is not asked for a new code for every document. The proof
// is the server's signature over (email, this device's key); the server
// checks it exactly as before, so it proves nothing weaker than a new code.
const EMAIL_PROOF_DAYS = 30;
const EMAIL_PROOF_LIMIT = 20;

function storedEmailProofs(app) {
  const list = app?.options?.saitosign?.email_proofs;
  return Array.isArray(list) ? list : [];
}

function rememberEmailProof(app, entry, now = Date.now()) {
  if (!app || !entry?.signature || !entry?.message || !entry?.publickey) {
    return;
  }
  if (!app.options || typeof app.options !== 'object') {
    app.options = {};
  }
  if (!app.options.saitosign || typeof app.options.saitosign !== 'object' || Array.isArray(app.options.saitosign)) {
    app.options.saitosign = {};
  }
  const kept = {
    method: 'email',
    publickey: String(entry.publickey),
    message: String(entry.message),
    signature: String(entry.signature),
    saved_at: now
  };
  app.options.saitosign.email_proofs = [kept]
    .concat(storedEmailProofs(app).filter((item) => item?.message !== kept.message))
    .slice(0, EMAIL_PROOF_LIMIT);
  if (typeof app.storage?.saveOptions === 'function') {
    app.storage.saveOptions();
  }
}

function reuseEmailProof(app, user, publickey, now = Date.now()) {
  const email = String(user?.email || '').trim().toLowerCase();
  const key = String(publickey || '').trim();
  if (!user || !email || !key || verifiedMethods(app, user).includes('email')) {
    return false;
  }
  const wanted = emailVerificationMessage(String(user.email).trim(), key);
  const fresh = now - EMAIL_PROOF_DAYS * 24 * 60 * 60 * 1000;
  const found = storedEmailProofs(app).find((item) => item?.message === wanted && Number(item.saved_at) >= fresh);
  if (!found) {
    return false;
  }
  const entry = { method: 'email', publickey: found.publickey, message: found.message, signature: found.signature, returned: true };
  const trial = { ...user, publickey: user.publickey || key, verifications: [entry] };
  if (!validVerification(app, entry, trial)) {
    return false;
  }
  if (!user.publickey) {
    user.publickey = key;
  }
  keepMethod(app, user, entry);
  return true;
}

function applyKnownVerifications(app, user, state) {
  const known = verifiedMethods(app, user);
  const image = storedPhoto(user);
  const passport = storedPassport(user);
  const verificationMethods = (state?.verificationMethods || []).map((method) => {
    if (!method.required) {
      return method;
    }
    if (!known.includes(method.id)) {
      return method.status === 'verified'
        ? { ...method, status: 'pending' }
        : method;
    }
    const next = method.status === 'verified' ? method : { ...method, status: 'verified', selected: true };
    if (method.id === 'photo' && image) {
      return { ...next, photo: image };
    }
    if (method.id === 'passport' && passport) {
      return { ...next, image: passport };
    }
    return next;
  });
  return { ...(state || {}), verificationMethods };
}

module.exports = {
  EMAIL_PROOF_DAYS,
  applyKnownVerifications,
  rememberEmailProof,
  reuseEmailProof,
  copyVerification,
  keepMethod,
  proofPublicKey,
  signerKeyForRecord
};
