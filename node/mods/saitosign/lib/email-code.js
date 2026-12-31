// QA: short email codes.
//
// The proof that a signer controls an inbox is the server's signature over
// "Request received for verification of email X with publickey Y". That
// signature is 128 hex characters, which lay users cannot type and often fail
// to copy in full. The server now emails a 6-digit code as well and swaps a
// correct code for the full signature. The emailed link still carries the
// full signature, so links keep working without a round trip.
//
// Codes live in memory on the server, expire after CODE_TTL_MS and allow
// MAX_ATTEMPTS wrong guesses, so a 6-digit code cannot be brute forced.

const CODE_TTL_MS = 30 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_PENDING = 5000;

function codeKey(email, publickey) {
  return `${String(email || '').trim().toLowerCase()}|${String(publickey || '').trim()}`;
}

function randomCode(randomInt) {
  const pick = typeof randomInt === 'function' ? randomInt : secureRandomInt;
  return String(pick(1000000)).padStart(6, '0');
}

// Web Crypto is available in browsers and in Node 19+, so no 'crypto'
// require is needed (that would break the browser bundle).
function webCrypto() {
  if (globalThis.crypto?.getRandomValues) {
    return globalThis.crypto;
  }
  // Older Node (and some test runners) only expose it through the 'crypto'
  // module. module.require is not followed by the browser bundler.
  try {
    if (typeof module !== 'undefined' && typeof module.require === 'function') {
      return module.require('crypto').webcrypto || null;
    }
  } catch (err) {
    return null;
  }
  return null;
}

function secureRandomInt(max) {
  const cryptoApi = webCrypto();
  if (!cryptoApi?.getRandomValues) {
    throw new Error('Secure random numbers are not available.');
  }
  const limit = Math.floor(0x100000000 / max) * max;
  const buf = new Uint32Array(1);
  do {
    cryptoApi.getRandomValues(buf);
  } while (buf[0] >= limit);
  return buf[0] % max;
}

function prune(store, now) {
  for (const [key, entry] of store) {
    if (!entry || entry.expires <= now) {
      store.delete(key);
    }
  }
  while (store.size > MAX_PENDING) {
    const oldest = store.keys().next().value;
    store.delete(oldest);
  }
}

function issueCode(store, { email, publickey, signature, now = Date.now(), randomInt } = {}) {
  prune(store, now);
  // QA 23 Dec: "Send again" used to replace the code, so when the first email
  // was slow, the code in it no longer worked. While a code is valid, the same
  // one is sent again. Wrong guesses keep counting.
  const current = store.get(codeKey(email, publickey));
  if (current) {
    current.signature = String(signature || '');
    current.expires = now + CODE_TTL_MS;
    return current.code;
  }
  const code = randomCode(randomInt);
  store.set(codeKey(email, publickey), {
    code,
    signature: String(signature || ''),
    expires: now + CODE_TTL_MS,
    attempts: 0
  });
  return code;
}

function isShortCode(value) {
  return /^\d{6}$/.test(String(value || '').replace(/\s+/g, ''));
}

function redeemCode(store, { email, publickey, code, now = Date.now() } = {}) {
  const key = codeKey(email, publickey);
  const entry = store.get(key);
  if (!entry || entry.expires <= now) {
    store.delete(key);
    return { success: false, error: 'That code has expired. Please send a new verification email.' };
  }
  const typed = String(code || '').replace(/\s+/g, '');
  if (typed !== entry.code) {
    entry.attempts += 1;
    if (entry.attempts >= MAX_ATTEMPTS) {
      store.delete(key);
      return { success: false, error: 'Too many wrong codes. Please send a new verification email.' };
    }
    return { success: false, error: 'That code is not correct. Please check the email and try again.' };
  }
  store.delete(key);
  return { success: true, signature: entry.signature };
}

module.exports = {
  webCrypto,
  CODE_TTL_MS,
  MAX_ATTEMPTS,
  issueCode,
  redeemCode,
  isShortCode,
  codeKey
};
