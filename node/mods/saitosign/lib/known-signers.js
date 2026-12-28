const SIGNER_CACHE_LIMIT = 100;

function isEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return isEmailAddress(email) ? email : '';
}

function normalizeName(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function nameFromEmail(email) {
  return String(email || '')
    .split('@')[0]
    .replace(/[._+-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function keyEntries(app) {
  const live = Array.isArray(app?.keychain?.keys) ? app.keychain.keys : [];
  const stored = Array.isArray(app?.options?.keys) ? app.options.keys : [];
  if (!live.length) {
    return stored;
  }
  if (!stored.length) {
    return live;
  }
  const seen = new Set(live.map((key) => String(key?.publicKey || key?.publickey || '')));
  return live.concat(stored.filter((key) => !seen.has(String(key?.publicKey || key?.publickey || ''))));
}

function emailOnKey(key) {
  return normalizeEmail(key?.email) || normalizeEmail(key?.identifier);
}

function nameOnKey(key, email) {
  const identifier = normalizeName(key?.identifier);
  if (identifier && !isEmailAddress(identifier)) {
    return identifier;
  }
  const name = normalizeName(key?.name);
  if (name && !isEmailAddress(name)) {
    return name;
  }
  return nameFromEmail(email);
}

function keylistSigners(app) {
  const seen = new Set();
  const people = [];
  keyEntries(app).forEach((key) => {
    const email = emailOnKey(key);
    if (!email || seen.has(email)) {
      return;
    }
    seen.add(email);
    people.push({
      name: nameOnKey(key, email),
      email,
      publickey: String(key?.publicKey || key?.publickey || '').trim()
    });
  });
  return people;
}

function cachedSigners(app) {
  const list = app?.options?.saitosign?.signers;
  if (!Array.isArray(list)) {
    return [];
  }
  const seen = new Set();
  const people = [];
  list.forEach((entry) => {
    const email = normalizeEmail(entry?.email);
    const name = normalizeName(entry?.name);
    if (!email || !name || seen.has(email)) {
      return;
    }
    seen.add(email);
    people.push({ name, email });
  });
  return people;
}

function sameSigners(left, right) {
  return left.length === right.length && left.every((entry, index) => {
    return entry.name === right[index].name && entry.email === right[index].email;
  });
}

function writeCachedSigners(app, signers) {
  if (!app.options || typeof app.options !== 'object') {
    app.options = {};
  }
  if (!app.options.saitosign || typeof app.options.saitosign !== 'object' || Array.isArray(app.options.saitosign)) {
    app.options.saitosign = {};
  }
  app.options.saitosign.signers = signers.slice(0, SIGNER_CACHE_LIMIT);
  if (typeof app.storage?.saveOptions === 'function') {
    app.storage.saveOptions();
  }
}

// QA 20 Dec: a name the sender typed is kept even when that email also sits
// on a Saito key. Before, such entries were pruned and the key's email was
// turned into a name ("ashuchat"), which then appeared on invitations and on
// the signed PDF with no way to correct it.
function pruneCachedSigners(app) {
  const named = new Set(keylistSigners(app)
    .filter((person) => !looksDerived(person.name, person.email))
    .map((person) => person.email));
  const next = cachedSigners(app).filter((person) => !named.has(person.email)).slice(0, SIGNER_CACHE_LIMIT);
  if (!sameSigners(cachedSigners(app), next)) {
    writeCachedSigners(app, next);
  }
  return next;
}

function looksDerived(name, email) {
  // Names made from an email are lower case, so "Jane Seller" typed for
  // jane.seller@... is a real name and is kept.
  const label = normalizeName(name);
  const address = normalizeEmail(email);
  return !label || label === nameFromEmail(address) || label.toLowerCase() === address;
}

function rememberedName(app, email) {
  const address = normalizeEmail(email);
  if (!address) {
    return '';
  }
  const cached = cachedSigners(app).find((person) => person.email === address);
  return cached && !looksDerived(cached.name, address) ? cached.name : '';
}

// Contacts the user removed. Some come from Saito keys, which SaitoSign should
// not delete, so removed ones are listed here and left out.
function hiddenContacts(app) {
  const list = app?.options?.saitosign?.hidden_contacts;
  return Array.isArray(list) ? list.map(normalizeEmail).filter(Boolean) : [];
}

function writeHidden(app, emails) {
  writeCachedSigners(app, cachedSigners(app));
  app.options.saitosign.hidden_contacts = emails.slice(0, SIGNER_CACHE_LIMIT);
  app.storage?.saveOptions?.();
}

function forgetContact(app, email) {
  const address = normalizeEmail(email);
  if (!app || !address) {
    return;
  }
  dropCachedSigner(app, address);
  if (keylistSigners(app).some((person) => person.email === address) && !hiddenContacts(app).includes(address)) {
    writeHidden(app, [address].concat(hiddenContacts(app)));
  }
}

function knownSigners(app) {
  const keys = keylistSigners(app).map((person) => {
    const typed = rememberedName(app, person.email);
    return typed ? { ...person, name: typed } : person;
  });
  const hidden = hiddenContacts(app);
  const seen = new Set(keys.map((person) => person.email));
  const cached = pruneCachedSigners(app).filter((person) => {
    if (seen.has(person.email)) {
      return false;
    }
    seen.add(person.email);
    return true;
  });
  return keys.concat(cached).filter((person) => !hidden.includes(person.email));
}

function matchSigner(app, value) {
  const raw = normalizeName(value);
  if (!raw) {
    return null;
  }
  const people = knownSigners(app);
  const email = normalizeEmail(raw);
  if (email) {
    return people.find((person) => person.email === email) || null;
  }
  const named = people.filter((person) => person.name.toLowerCase() === raw.toLowerCase());
  return named.length === 1 ? named[0] : null;
}

function rememberSigner(app, name, email) {
  const address = normalizeEmail(email);
  const label = normalizeName(name);
  if (!app || !address || !label || isEmailAddress(label)) {
    return;
  }
  // Typing a removed contact in again brings it back.
  if (hiddenContacts(app).includes(address)) {
    writeHidden(app, hiddenContacts(app).filter((entry) => entry !== address));
  }
  // A name made from the email ("ashuchat") never replaces a real name the
  // sender typed earlier.
  if (looksDerived(label, address) && rememberedName(app, address)) {
    return;
  }
  // A Saito key that already carries a real name needs no cached copy.
  if (keylistSigners(app).some((person) => person.email === address && !looksDerived(person.name, address))) {
    dropCachedSigner(app, address);
    return;
  }
  const next = [{ name: label, email: address }]
    .concat(cachedSigners(app).filter((person) => person.email !== address))
    .slice(0, SIGNER_CACHE_LIMIT);
  if (!sameSigners(cachedSigners(app), next)) {
    writeCachedSigners(app, next);
  }
}

function dropCachedSigner(app, email) {
  const address = normalizeEmail(email);
  if (!app || !address) {
    return;
  }
  const current = cachedSigners(app);
  const next = current.filter((person) => person.email !== address);
  if (next.length !== current.length) {
    writeCachedSigners(app, next);
  }
}

module.exports = {
  SIGNER_CACHE_LIMIT,
  knownSigners,
  matchSigner,
  rememberSigner,
  rememberedName,
  looksDerived,
  forgetContact,
  dropCachedSigner
};
