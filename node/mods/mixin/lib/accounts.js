class Accounts {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  getCredentials() {
    return this.mod?.credentials && typeof this.mod.credentials === 'object'
      ? this.mod.credentials
      : {};
  }

  saveCredentials(credentials) {
    const next = credentials && typeof credentials === 'object' ? { ...credentials } : {};
    delete next.api_key;
    delete next.deposit_addresses;
    delete next.operation_mode;
    delete next.execution_mode;
    delete next.admin_choice;
    delete next.fulfillment_mode;
    delete next.payout_mode;
    delete next.treasury_provider_publickeys;
    delete next.treasury_delegate_publickeys;
    this.mod.credentials = next;
    this.mod.account_created = next.user_id ? 1 : 0;
    this.mod.save();
  }

  areCredentialsDeprecated(credentials) {
    return typeof credentials?.pin_token_base64 !== 'undefined';
  }

  encryptCredentials(credentials, publicKey) {
    const ephemeralPrivate = this.app.crypto.generateKeys();
    const ephemeralPublic = this.app.crypto.generatePublicKey(ephemeralPrivate);
    const shared = this.app.crypto.generateSharedSecret(ephemeralPrivate, publicKey);
    const sealed = this.app.crypto.encrypt(
      Buffer.from(shared, 'hex'),
      Buffer.from(JSON.stringify(credentials), 'utf8')
    );
    return 'EC1:' + ephemeralPublic + ':' + Buffer.from(sealed).toString('base64');
  }

  decryptEc1Credentials(ciphertext, privateKey) {
    const stored = typeof ciphertext === 'string' ? ciphertext : '';
    const body = stored.startsWith('EC1:') ? stored.slice(4) : '';
    const splitAt = body.indexOf(':');
    const ephemeralPublic = splitAt > 0 ? body.slice(0, splitAt) : '';
    const payload = splitAt > 0 ? body.slice(splitAt + 1) : '';
    if (!ephemeralPublic || !payload) {
      throw new Error('Mixin credential backup is damaged');
    }
    let plain = '';
    try {
      const shared = this.app.crypto.generateSharedSecret(privateKey, ephemeralPublic);
      plain = Buffer.from(
        this.app.crypto.decrypt(Buffer.from(shared, 'hex'), Buffer.from(payload, 'base64'))
      ).toString('utf8');
    } catch (err) {
      throw new Error('Mixin credential backup is damaged');
    }
    try {
      return JSON.parse(plain);
    } catch (err) {
      throw new Error('Mixin credential backup is damaged');
    }
  }

  decryptCredentials(ciphertext, privateKey) {
    const stored = typeof ciphertext === 'string' ? ciphertext : '';
    if (stored.startsWith('EC1:')) {
      return this.decryptEc1Credentials(stored, privateKey);
    }
    const decrypted = this.app.crypto.decryptWithPrivateKey(
      Buffer.from(ciphertext, 'base64'),
      privateKey
    );
    return JSON.parse(decrypted.toString('utf8'));
  }

  // Browser restore accepts EC1 backups only. Server decrypt still reads older envelopes.
  async restoreBrowserCredentials(ciphertext, privateKey) {
    const stored = typeof ciphertext === 'string' ? ciphertext : '';
    if (!stored.startsWith('EC1:')) {
      if (!stored) {
        throw new Error('Mixin credential backup is empty');
      }
      await this.offerLegacyDownload(stored);
      throw new Error('This Mixin backup uses an older encryption format that this version cannot decrypt');
    }
    let parsed;
    try {
      parsed = this.decryptEc1Credentials(stored, privateKey);
    } catch (err) {
      throw new Error('Mixin credential backup is damaged');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !parsed.user_id) {
      throw new Error('Mixin credential backup is damaged');
    }
    return parsed;
  }

  legacyBackupMessage() {
    return (
      'Legacy encryption format detected\n\n' +
      'This backup uses an older encryption format that cannot be restored directly by this version of Saito. ' +
      'To restore access, you need to use the Legacy Recovery application.\n\n' +
      'Choose OK to continue.'
    );
  }

  async offerLegacyDownload(ciphertext) {
    const confirmDialog = typeof sconfirm === 'function' ? sconfirm : globalThis.sconfirm;
    const confirmed = await confirmDialog(this.legacyBackupMessage());
    if (!confirmed) {
      return;
    }
    sessionStorage.setItem('saito.legacyCiphertext', ciphertext);
    window.location.assign('/recovery/recover.html');
  }

  async createAccount(publicKey, options = {}) {
    if (options?.additional !== true) {
      const existing = await this.mod.database.getCredentials(publicKey);
      if (existing.length) {
        return { ciphertext: existing[0].ciphertext, restored: true, user_id: existing[0].user_id };
      }
    }

    const credentials = await this.mod.api.createAccount(`Saito User ${publicKey}`);
    const ciphertext = this.encryptCredentials(credentials, publicKey);
    await this.mod.database.saveCredentials(publicKey, ciphertext, credentials.user_id);
    return { ciphertext, restored: false, user_id: credentials.user_id };
  }

  async createAddress(assetId, chainId, credentials = null) {
    const selected = credentials || this.getCredentials();
    if (!selected?.user_id) {
      return false;
    }
    const address = await this.mod.api.createAddress(selected, chainId);
    if (!address) {
      return false;
    }

    await this.mod.database.insertAddress({
      mixinUserId: selected.user_id,
      publicKey: this.mod.publicKey,
      assetId,
      address,
      createdAt: Date.now()
    });
    if (!this.app.BROWSER && typeof this.mod.rememberDepositAddress === 'function') {
      const ticker = (this.mod.crypto_mods || []).find((item) => item.asset_id === assetId)?.ticker || '';
      this.mod.rememberDepositAddress({
        address,
        assetId,
        ticker,
        mixinUserId: selected.user_id
      });
    }

    if (this.app.BROWSER) {
      this.app.network.sendRequestAsTransaction(
        'mixin save new deposit address',
        {
          user_id: selected.user_id,
          asset_id: assetId,
          address,
          publickey: this.mod.publicKey
        },
        function () {},
        this.mod.mixin_peer?.publicKey
      );
    }

    return address;
  }
}

module.exports = Accounts;
