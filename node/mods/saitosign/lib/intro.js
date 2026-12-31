// The introduction a new visitor sees before the upload page (Arnold, 30 Dec).
// It is for people who come to SaitoSign on their own. Signers who follow an
// email link never see it. It stops for good after "Don't show me this
// again", and by itself once it has been shown three times on this device.
const STORAGE_KEY = 'saitosign_intro';
const MAX_VIEWS = 3;
const DISMISSED = 'off';

function introStorage() {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch (err) {
    return null;
  }
}

// Without storage we could not remember a "no", so we do not start.
function introWanted(storage = introStorage()) {
  try {
    const value = storage.getItem(STORAGE_KEY);
    return value !== DISMISSED && (Number(value) || 0) < MAX_VIEWS;
  } catch (err) {
    return false;
  }
}

function countIntroView(storage = introStorage()) {
  try {
    storage.setItem(STORAGE_KEY, String((Number(storage.getItem(STORAGE_KEY)) || 0) + 1));
  } catch (err) {}
}

function dismissIntro(storage = introStorage()) {
  try {
    storage.setItem(STORAGE_KEY, DISMISSED);
  } catch (err) {}
}

// Links in emails carry a document or a code in the address.
function plainVisit(location) {
  const search = new URLSearchParams(String(location?.search || ''));
  const hash = String(location?.hash || '');
  return !['share', 'token', 'code', 'verify'].some((name) => search.has(name) || hash.includes(`${name}=`));
}

module.exports = { introWanted, countIntroView, dismissIntro, plainVisit, STORAGE_KEY, MAX_VIEWS };
