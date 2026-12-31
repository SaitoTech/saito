// The Terms of Use and Privacy Policy people accept by pressing Send or Sign.
// The texts are in web/legal/<name>-<version>.md (the browser build cannot take
// .md files elsewhere). To change one, add a file with a
// new version and change the number here. Keep the old file: people accepted it.
const VERSIONS = { terms: '1.0', privacy: '1.0' };

const link = (name, label) => `<a href="/saitosign/${name}" target="_blank" rel="noopener">${label}</a>`;
const TERMS_LINK = link('terms', 'Terms of Use');
const PRIVACY_LINK = link('privacy', 'Privacy Policy');

function acceptanceMessage(entry) {
  return `SaitoSign: ${entry.name || 'unnamed'} <${entry.email || 'no email'}>, ${entry.role} of document ${entry.document_hash}, accepted Terms of Use ${entry.terms} and Privacy Policy ${entry.privacy} at ${entry.at}`;
}

// Made on the person's own device and signed with their own key.
async function createAcceptance(app, { role, name, email, document_hash }) {
  const entry = {
    role,
    name: String(name || '').trim(),
    email: String(email || '').trim(),
    document_hash: String(document_hash || ''),
    terms: VERSIONS.terms,
    privacy: VERSIONS.privacy,
    at: new Date().toISOString()
  };
  entry.signature = app.crypto.signMessage(acceptanceMessage(entry), await app.wallet.getPrivateKey());
  return entry;
}

// On the server. `publickey` is the key that signed the request, `email` the
// address the document has for this person.
async function saveAcceptance(mod, entry, { role, publickey, email, document_hash }, now = Date.now()) {
  if (!entry || typeof entry !== 'object' || !publickey) return false;
  const text = (value) => String(value ?? '').slice(0, 320);
  const clean = Object.fromEntries(['role', 'name', 'email', 'document_hash', 'terms', 'privacy', 'at', 'signature'].map((key) => [key, text(entry[key])]));
  const same = (left, right) => String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase();
  if (clean.role !== role || !same(clean.email, email) || (document_hash && clean.document_hash !== document_hash)
    || !/^\d+\.\d+$/.test(clean.terms) || !/^\d+\.\d+$/.test(clean.privacy)
    || mod.app.crypto.verifyMessage(acceptanceMessage(clean), clean.signature, publickey) !== true) {
    return false;
  }
  await mod.database.saveAcceptance({ ...clean, publickey }, now);
  return true;
}

module.exports = { VERSIONS, TERMS_LINK, PRIVACY_LINK, acceptanceMessage, createAcceptance, saveAcceptance };
