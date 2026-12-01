// Registry data is current service metadata. Keys remain the explorer identity.
class ScanRegistry {
  constructor(mod) {
    this.mod = mod;
    this.names = new Map();
    this.provider = '';
  }

  selected() {
    const provider = this.mod.app.options?.scan?.registry || '';
    if (provider !== this.provider) {
      this.provider = provider;
      this.names.clear();
    }
    return provider;
  }

  async query(provider, payload) {
    const { app } = this.mod;
    return new Promise((resolve) => {
      const finish = (data) => {
        clearTimeout(timer);
        resolve(this.selected() === provider ? data : null);
      };
      const timer = setTimeout(() => finish(null), 2000);
      try {
        const local = app.modules.returnModule('Registry');
        let pending;
        if (provider === this.mod.publicKey && local?.registry_publickey === provider) {
          pending = payload.keys
            ? local.fetchIdentifiersFromDatabase(payload.keys.slice(), finish)
            : local.checkIdentifierInDatabase(payload.identifier, finish);
        } else {
          pending = app.network.sendRequestAsTransaction(
            'registry query',
            payload,
            finish,
            provider
          );
        }
        Promise.resolve(pending).catch(() => finish(null));
      } catch {
        finish(null);
      }
    });
  }

  async byKeys(keys) {
    const provider = this.selected();
    if (!provider) return {};
    const addresses = [...new Set(keys)]
      .slice(0, 200)
      .filter((key) => this.mod.app.crypto.isPublicKey(key));
    const now = Date.now();
    const missing = addresses.filter((key) => (this.names.get(key)?.expires || 0) <= now);
    if (missing.length) {
      const rows = await this.query(provider, { request: 'registry query', keys: missing });
      if (this.selected() !== provider) return {};
      for (const key of missing) {
        const name = rows?.[key];
        if (typeof name === 'string' && name !== key) {
          if (this.names.size >= 10000) this.names.delete(this.names.keys().next().value);
          this.names.set(key, { name: name.slice(0, 51), expires: now + 60000 });
        } else this.names.delete(key);
      }
    }
    return Object.fromEntries(
      addresses.filter((k) => this.names.has(k)).map((k) => [k, this.names.get(k).name])
    );
  }

  async byName(identifier) {
    const provider = this.selected();
    if (
      !provider ||
      typeof identifier !== 'string' ||
      identifier.length > 51 ||
      !/^[A-Za-z0-9]+@[A-Za-z0-9.-]+$/.test(identifier)
    )
      return [];
    const rows = await this.query(provider, { request: 'registry namecheck', identifier });
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((r) => r.identifier === identifier && this.mod.app.crypto.isPublicKey(r.publickey))
      .slice(0, 32)
      .map((r) => ({ identifier, address: r.publickey }));
  }
}

module.exports = ScanRegistry;
