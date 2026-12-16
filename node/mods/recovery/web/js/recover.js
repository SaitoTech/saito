// Loaded only by /recovery/recover.html. Do not import this file from the Saito application.
(function (root) {
  const HASH1 = 'WHENINDISGRACEWITHFORTUNEANDMENSEYESIALLALONEBEWEEPMYOUTCASTSTATE';
  const CURRENT_PREFIXES = ['WK1:', 'RC1:', 'EC1:'];

  function cryptojs() {
    if (root.CryptoJS && root.JsonFormatter) {
      return { CryptoJS: root.CryptoJS, JsonFormatter: root.JsonFormatter };
    }
    const nodeCrypto = require('node-cryptojs-aes');
    return { CryptoJS: nodeCrypto.CryptoJS, JsonFormatter: nodeCrypto.JsonFormatter };
  }

  async function blake3Hash(text) {
    if (typeof root.saitoBlake3Hash === 'function') {
      return root.saitoBlake3Hash(text);
    }
    if (typeof require === 'function') {
      try {
        return require('blake3').hash(text).toString('hex');
      } catch (err) {
        // The browser copy assigns saitoBlake3Hash after its WebAssembly loads.
      }
    }
    const started = Date.now();
    while (typeof root.saitoBlake3Hash !== 'function') {
      if (Date.now() - started > 10000) {
        throw new Error('Blake3 did not load');
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    return root.saitoBlake3Hash(text);
  }

  function secp256k1() {
    if (root.saitoSecp256k1) {
      return root.saitoSecp256k1;
    }
    return require('secp256k1');
  }

  function asBuffer(bytes) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    }
    return bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  }

  function toBytes(value) {
    if (value instanceof Uint8Array) {
      return value;
    }
    return Uint8Array.from(value);
  }

  function bytesToHex(bytes) {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }

  function hexToBytes(hex) {
    const clean = String(hex || '')
      .trim()
      .replace(/^0x/i, '');
    if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
      return null;
    }
    const out = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      out[i] = parseInt(clean.substr(i * 2, 2), 16);
    }
    return out;
  }

  function decodeBase64(text) {
    const trimmed = String(text || '').replace(/\s+/g, '');
    if (!trimmed || trimmed.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
      return null;
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(trimmed, 'base64'));
    }
    const binary = atob(trimmed);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }

  function utf8FromBytes(bytes) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('utf8');
    }
    return new TextDecoder().decode(bytes);
  }

  function base64ToUtf8(text) {
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(text, 'base64').toString('utf8');
    }
    const binary = atob(text);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  async function recoveryPassphrase(email, password) {
    return blake3Hash((await blake3Hash(String(email) + String(password))) + HASH1);
  }

  function decryptAes(payload, passphrase) {
    const { CryptoJS, JsonFormatter } = cryptojs();
    const decrypted = CryptoJS.AES.decrypt(payload, passphrase, { format: JsonFormatter });
    const text = CryptoJS.enc.Utf8.stringify(decrypted);
    return text || null;
  }

  function identifyLegacyBackup(text) {
    if (typeof text !== 'string' || text.trim() === '') {
      return 'unknown';
    }
    const trimmed = text.trim();
    for (let i = 0; i < CURRENT_PREFIXES.length; i++) {
      if (trimmed.startsWith(CURRENT_PREFIXES[i])) {
        return 'current';
      }
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (
        parsed &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        typeof parsed.ct === 'string' &&
        typeof parsed.iv === 'string' &&
        typeof parsed.s === 'string'
      ) {
        return 'wallet';
      }
    } catch (err) {
      // Not JSON. A Mixin backup is base64, not a JSON object.
    }
    const raw = decodeBase64(trimmed);
    if (!raw || raw.length <= 33 || (raw[0] !== 0x02 && raw[0] !== 0x03)) {
      return 'unknown';
    }
    try {
      const payload = JSON.parse(utf8FromBytes(raw.subarray(33)));
      if (payload && typeof payload === 'object' && typeof payload.ct === 'string') {
        return 'mixin';
      }
    } catch (err) {
      return 'unknown';
    }
    return 'unknown';
  }

  async function decryptWalletBackup(ciphertext, email, password) {
    if (identifyLegacyBackup(ciphertext) !== 'wallet') {
      return null;
    }
    let plain = null;
    try {
      plain = decryptAes(String(ciphertext).trim(), await recoveryPassphrase(email, password));
    } catch (err) {
      return null;
    }
    if (!plain) {
      return null;
    }
    try {
      const parsed = JSON.parse(plain);
      if (
        !parsed ||
        typeof parsed !== 'object' ||
        !parsed.wallet ||
        typeof parsed.wallet.publicKey !== 'string' ||
        !parsed.wallet.publicKey ||
        typeof parsed.wallet.privateKey !== 'string' ||
        !parsed.wallet.privateKey
      ) {
        return null;
      }
    } catch (err) {
      return null;
    }
    return plain;
  }

  function decryptMixinBackup(ciphertext, privateKey) {
    if (identifyLegacyBackup(ciphertext) !== 'mixin') {
      return null;
    }
    const raw = decodeBase64(String(ciphertext).trim());
    const scalar = hexToBytes(privateKey);
    if (!raw || !scalar) {
      return null;
    }
    let plain = null;
    try {
      const curve = secp256k1();
      const ephemeral = raw.subarray(0, 33);
      const uncompressed = toBytes(curve.publicKeyConvert(asBuffer(ephemeral), false));
      const sharedPoint = toBytes(curve.publicKeyTweakMul(asBuffer(uncompressed), asBuffer(scalar)));
      const sharedSecret = bytesToHex(sharedPoint.subarray(1, 33));
      plain = decryptAes(utf8FromBytes(raw.subarray(33)), sharedSecret);
    } catch (err) {
      return null;
    }
    if (!plain) {
      return null;
    }
    let credentials = null;
    try {
      credentials = JSON.parse(base64ToUtf8(plain));
    } catch (err) {
      return null;
    }
    if (
      !credentials ||
      typeof credentials !== 'object' ||
      Array.isArray(credentials) ||
      !credentials.user_id
    ) {
      return null;
    }
    return credentials;
  }

  function persistedMixin(app, userId) {
    const saved = app.options && app.options.mixin;
    if (!saved || saved.user_id !== userId) {
      return false;
    }
    if (typeof localStorage === 'undefined') {
      return true;
    }
    try {
      const stored = JSON.parse(localStorage.getItem('options') || 'null');
      return !!(stored && stored.mixin && stored.mixin.user_id === userId);
    } catch (err) {
      return false;
    }
  }

  async function restoreLegacyBackup(kind, value) {
    const app = root.saito;
    if (!app || !app.wallet || typeof app.wallet.onUpgrade !== 'function') {
      throw new Error('Saito did not finish starting');
    }
    if (kind === 'wallet') {
      const result = await app.wallet.onUpgrade('import', '', value);
      if (result !== true) {
        return false;
      }
      root.location.assign('/recovery/success.html');
      return true;
    }
    if (kind !== 'mixin') {
      return false;
    }
    const mixin = app.modules && app.modules.returnModule && app.modules.returnModule('Mixin');
    if (!mixin || !mixin.accounts || typeof mixin.accounts.saveCredentials !== 'function') {
      return { installed: false };
    }
    mixin.accounts.saveCredentials(value);
    if (!persistedMixin(app, value.user_id)) {
      return false;
    }
    root.location.assign('/recovery/success.html?kind=mixin');
    return true;
  }

  const api = {
    identifyLegacyBackup: identifyLegacyBackup,
    decryptWalletBackup: decryptWalletBackup,
    decryptMixinBackup: decryptMixinBackup,
    restoreLegacyBackup: restoreLegacyBackup
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.SaitoLegacyRecovery = api;

  function startPage() {
    const page = document.getElementById('legacy-recovery');
    if (!page) {
      return;
    }
    const form = document.getElementById('legacy-recovery-form');
    const dropZone = document.getElementById('drop-zone');
    const fileInput = document.getElementById('backup-file');
    const backupName = document.getElementById('backup-name');
    const emailField = document.getElementById('email-field');
    const passwordField = document.getElementById('password-field');
    const keyField = document.getElementById('key-field');
    const emailInput = document.getElementById('recovery-email');
    const passwordInput = document.getElementById('recovery-password');
    const keyInput = document.getElementById('recovery-key');
    const restoreButton = document.getElementById('restore-button');
    const status = document.getElementById('status');
    let ciphertext = '';

    function setStatus(message) {
      status.textContent = message;
    }

    function showBackup(text, label) {
      ciphertext = text;
      const kind = identifyLegacyBackup(text);
      backupName.hidden = false;
      backupName.textContent = label || 'Backup loaded';
      emailField.hidden = kind !== 'wallet';
      passwordField.hidden = kind !== 'wallet';
      keyField.hidden = kind !== 'mixin';
      restoreButton.hidden = kind !== 'wallet' && kind !== 'mixin';
      if (kind === 'wallet') {
        setStatus('Wallet backup recognized. Enter the email and password that created it.');
      } else if (kind === 'mixin') {
        setStatus('Mixin backup recognized. Enter the Saito private key for this backup.');
      } else if (kind === 'current') {
        setStatus('This file uses the current encryption format. Restore it in the Saito application.');
      } else {
        setStatus('This file is not a legacy Saito wallet backup or a legacy Mixin backup.');
      }
    }

    function readFile(file) {
      const reader = new FileReader();
      reader.onload = function () {
        showBackup(String(reader.result), file && file.name ? file.name : 'Selected backup');
      };
      reader.onerror = function () {
        setStatus('The backup file could not be read.');
      };
      reader.readAsText(file);
    }

    try {
      const stored = sessionStorage.getItem('saito.legacyCiphertext');
      if (stored) {
        sessionStorage.removeItem('saito.legacyCiphertext');
        showBackup(stored, 'Backup received from Saito');
      }
    } catch (err) {
      setStatus('This browser could not read the backup passed by Saito.');
    }

    fileInput.addEventListener('change', function () {
      if (fileInput.files && fileInput.files[0]) {
        readFile(fileInput.files[0]);
      }
    });
    dropZone.addEventListener('dragover', function (event) {
      event.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', function () {
      dropZone.classList.remove('dragover');
    });
    dropZone.addEventListener('drop', function (event) {
      event.preventDefault();
      dropZone.classList.remove('dragover');
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file) {
        readFile(file);
      }
    });

    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      const kind = identifyLegacyBackup(ciphertext);
      if (kind !== 'wallet' && kind !== 'mixin') {
        setStatus('Choose a legacy backup before restoring.');
        return;
      }
      restoreButton.disabled = true;
      try {
        if (kind === 'wallet') {
          const plain = await decryptWalletBackup(ciphertext, emailInput.value, passwordInput.value);
          if (!plain) {
            setStatus('The email or password could not decrypt this backup.');
            return;
          }
          const restored = await restoreLegacyBackup('wallet', plain);
          if (!restored) {
            setStatus('The backup was decrypted, but Saito did not save it.');
          }
          return;
        }
        const credentials = decryptMixinBackup(ciphertext, keyInput.value);
        if (!credentials) {
          setStatus('The private key could not decrypt this backup.');
          return;
        }
        const restored = await restoreLegacyBackup('mixin', credentials);
        if (restored && restored.installed === false) {
          setStatus('The Mixin credentials were decrypted. Mixin is not installed, so they were not saved.');
          return;
        }
        if (!restored) {
          setStatus('The backup was decrypted, but Saito did not save it.');
        }
      } catch (err) {
        setStatus(err && err.message ? err.message : 'Recovery failed.');
      } finally {
        restoreButton.disabled = false;
      }
    });
  }

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', startPage);
    } else {
      startPage();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
