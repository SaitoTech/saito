const ModTemplate = require('../../lib/templates/modtemplate');
const ScanRegistry = require('./lib/registry');

class Scan extends ModTemplate {
  constructor(app) {
    super(app);
    this.name = 'Scan';
    this.appname = 'SaitoScan';
    this.slug = 'scan';
    this.description = 'Search Saito blocks, transactions, assets and historical output flows.';
    this.categories = 'Utilities Blockchain';
    this.class = 'utility';
    this.runtimeStatus = { phase: 'initializing' };
    this.pendingSnapshot = { rows: [], observed_at: null, error: 'Waiting for first sample' };
    this.registry = new ScanRegistry(this);
  }

  // ModTemplate installs top-level SQL files into SQLite. Scan owns its PG migrations.
  async installModule() {}

  async initialize(app) {
    await super.initialize(app);
    this.db_tables = [];
    if (app.BROWSER || this.runtime) return;
    const { default: ScanRuntime } = await import(/* webpackIgnore: true */ './lib/runtime.js');
    this.runtime = new ScanRuntime(this);
    this.runtime.start();
  }

  onNewBlock(block) {
    this.runtime?.observe(block);
  }

  onChainReorganization() {
    this.runtime?.observe();
  }

  async destroy() {
    await this.runtime?.close();
    this.runtime = null;
    this.database = null;
  }

  registryNames(keys) {
    return this.registry.byKeys(keys);
  }
  registrySearch(name) {
    return this.registry.byName(name);
  }

  respondTo(type, obj) {
    if (type !== 'admin-config') return super.respondTo(type, obj);
    const snapshot = () => ({ registry: this.registry.selected() });
    return {
      id: this.slug,
      name: this.appname,
      getConfig: async () => ({
        ...snapshot(),
        postgres: await require('./lib/postgres-settings').adminSettings(this.app)
      }),
      updateConfig: async (data) => {
        if (['test-postgres', 'save-postgres'].includes(data.action)) {
          let candidate;
          try {
            if (typeof data.encrypted !== 'string' || data.encrypted.length > 65536)
              throw new Error();
            const clear = this.app.crypto.decryptWithPrivateKey(
              Buffer.from(data.encrypted, 'base64'),
              await this.app.wallet.getPrivateKey()
            );
            candidate = JSON.parse(clear.toString('utf8'));
            if (!candidate || typeof candidate !== 'object') throw new Error();
          } catch {
            throw new Error('Could not read the encrypted PostgreSQL settings.');
          }
          const { updateSettings } = require('./lib/postgres-settings');
          return updateSettings(this.app, candidate, data.action === 'save-postgres');
        }
        const { registry } = data;
        if (typeof registry !== 'string')
          throw new Error('Supply a registry public key or clear the field');
        const key = registry.trim();
        if (key && !this.app.crypto.isPublicKey(key))
          throw new Error('Invalid registry public key');
        const options = (this.app.options.scan ||= {});
        const previous = options.registry;
        options.registry = key;
        try {
          await this.app.storage.saveOptions();
        } catch (err) {
          options.registry = previous;
          throw err;
        }
        return snapshot();
      }
    };
  }

  webServer(app, expressapp, express, base) {
    // The framework calls this hook twice for the base module.
    if (base === '/') return;
    require('./lib/routes').registerRoutes(
      expressapp,
      this,
      app.options?.defaultModule === this.slug
    );
  }
}

module.exports = Scan;
