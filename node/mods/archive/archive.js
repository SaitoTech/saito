const ModTemplate = require('../../lib/templates/modtemplate');
const JsStore = require('jsstore');
const path = require('path');
const Transaction = require('../../lib/saito/transaction').default;
const PeerService = require('saito-js/lib/peer_service').default;
const SaitoHeader = require('../../lib/saito/ui/saito-header/saito-header');
const ArchiveSettings = require('./lib/ui/settings');
const Database = require('./lib/database');
const Transactions = require('./lib/transactions');
const Files = require('./lib/files');
const Vault = require('./lib/vault');
const ArchiveMain = require('./lib/ui/main');
const ArchiveAdmin = require('./lib/admin/archive-admin');

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 21;
const MIN_RETENTION_DAYS = 1;
const MAX_RETENTION_DAYS = 3650;

function savedRetentionMs(value) {
  const ms = Number(value);
  if (!Number.isFinite(ms) || ms <= 0 || ms % DAY_MS !== 0) {
    return null;
  }
  const days = ms / DAY_MS;
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS) {
    return null;
  }
  return ms;
}

function retentionDaysFromInput(value) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const days = typeof value === 'string' ? Number(value.trim()) : value;
  if (!Number.isInteger(days) || days < MIN_RETENTION_DAYS || days > MAX_RETENTION_DAYS) {
    return null;
  }
  return days;
}

//
// HOW THE ARCHIVE SAVES TXS
//
// modules call ---> app.storage.saveTransaction()
//    ---> saveTransaction() sends TX to peers via "archive" request="save" transaction
//    ---> peers receive by handlePeerTransaction();
//    ---> peers save to DB
//
// HOW THE ARCHIVE LOADS TXS
//
// modules call ---> app.storage.loadTransactions()
//    ---> loadTransactions() sends TX to peers via "archive" request="save" transaction
//    ---> peers receive by handlePeerTransaction();
//    ---> peers fetch from DB, return via callback or return TX
//

class Archive extends ModTemplate {
  constructor(app) {
    super(app);

    this.name = 'Archive';
    this.slug = 'archive';
    this.description = 'Supports the saving and serving of network transactions';
    this.categories = 'Utilities Core';
    this.class = 'utility';
    this.status = 'prod';
    this.localDB = null;
    this.opt_out = ['Chat', 'RedSquare', 'Blog']; // Modules that handle their own automated storage
    this.styles = ['/archive/style.css'];

    //
    // if this is set to 1, this archive node will respect ownership
    // specifications provided in the form of access_hash scripts. an
    // example of an application that needs this is the Vault, which
    // manually sets it on init.
    //
    // any read / write / delete requests must pass the access hash
    //
    // if access_hash is 0, the archive node will return all content
    // on request like a normal archive node, not respect ownership
    // limitations like a private archive node that wants to limit
    // usage of privately-uploaded data.
    //
    //this.enforce_access_hash = 0; // ignore access_hash
    this.enforce_access_hash = 1; // don't serve txs with access_hash restrictions

    this.schema = [
      'id',
      'user_id',
      'publickey',
      'owner',
      'sig',
      'field1',
      'field2',
      'field3',
      'field4',
      'field5',
      'block_id',
      'block_hash',
      'created_at',
      'updated_at',
      'tx',
      'tx_size',
      'flagged',
      'preserve'
    ];
    //
    //
    //
    this.prune_public_ts = DEFAULT_RETENTION_DAYS * DAY_MS;
    this.prune_private_ts = DEFAULT_RETENTION_DAYS * DAY_MS;

    //
    // settings saved and loaded from app.options
    //
    this.archive = {
      index_blockchain: 0,
      last_prune: 0
    };

    this.directory = null;
    this.files = null;
    this.database = new Database(app, this);
    this.transactions = new Transactions(app, this);
    this.vault = new Vault(app, this);

    if (this.app.BROWSER == 0) {
      this.archive.index_blockchain = 1;
    } else {
      this.localDB = new JsStore.Connection(new Worker('/saito/lib/jsstore/jsstore.worker.js'));
    }
  }

  // /vault is the same application as /archive. The file page is selected from the path.
  isSlug(slug) {
    return slug === this.returnSlug() || slug === 'vault';
  }

  async initialize(app) {
    await super.initialize(app);
    this.load();

    // File-backed transactions live beside archive.sq3, even with a custom database_dir.
    if (!app.BROWSER) {
      const databaseFile = app.storage.resolveDatabaseFilename('archive');
      this.directory = path.join(path.dirname(databaseFile), 'archive');
    }
    this.files = new Files(this.directory);

    if (app.BROWSER) {
      await this.database.initialize();

      //
      // dedicated logic for purges
      //
      // if version is below 5.555, then reset in-browser DB
      //
      if (this.archive?.wallet_version) {
        let wv = this.archive.wallet_version;
        try {
          wv = parseFloat(wv);
        } catch (err) {
          console.error(err);
          wv = 0;
        }
        if (wv <= 5.555) {
          console.warn('PURGING LOCAL DB ', wv);
          await this.localDB.dropDb();
          await this.database.initialize();
        }
      }
    } else {
      const fs = this.app.storage.returnFileSystem();
      if (fs) {
        const data_dir = this.directory;
        if (!fs.existsSync(data_dir)) {
          fs.mkdirSync(data_dir, { recursive: true });
          console.info('Created directory for archive to store large transactions');
        }
        const archiveStat = fs.lstatSync(data_dir);
        if (archiveStat.isSymbolicLink() || !archiveStat.isDirectory()) {
          throw new Error('Archive directory must not be a symlink');
        }
      }
    }

    if (this.vault) {
      this.vault.initialize();
    }

    let now = new Date().getTime();
    //
    // Don't prune more than once a day, but otherwise on connection/spin up
    //
    if (!this.archive?.last_prune || this.archive.last_prune + 24 * 60 * 60 * 1000 < now) {
      this.database.pruneArchive();
    }

    setInterval(
      () => {
        this.database.pruneArchive();
      },
      24 * 60 * 60 * 1000 + 5000
    );
  }

  async render() {
    if (!this.app.BROWSER || !this.browser_active) {
      return;
    }

    if (!this.header) {
      this.header = new SaitoHeader(this.app, this);
      await this.header.initialize(this.app);
      this.addComponent(this.header);
    }

    if (!this.main) {
      this.main = new ArchiveMain(this.app, this);
      this.addComponent(this.main);
    }

    await super.render();
  }

  returnServices() {
    let services = [];
    if (this.app.BROWSER == 0) {
      services.push(new PeerService(null, 'archive'));
    }
    // Browsers do not advertise the vault service unless offerService is set.
    if (!this.app.BROWSER || this.offerService) {
      services.push(new PeerService(null, 'vault', 'Secure File Vault'));
    }
    return services;
  }

  async onConfirmation(blk, tx, conf) {
    return this.transactions.receiveConfirmedTransaction(blk, tx, conf);
  }

  async onPeerServiceUp(app, peer, service = {}) {
    if (service.service === 'vault' && this.vault) {
      this.vault.peer = peer;
      this.vault.peer_connected = true;
    }
  }

  onConnectionUnstable(app, publicKey) {
    if (this.vault?.peer && this.vault.peer.publicKey === publicKey) {
      this.vault.peer = null;
      this.vault.peer_connected = false;
    }
  }

  respondTo(type = '', obj) {
    if (type === 'admin-config') {
      return {
        id: this.returnSlug(),
        name: 'Archive',
        getConfig: () => this.adminGetConfig(),
        updateConfig: (data) => this.adminUpdateConfig(data)
      };
    }
    if (type === 'admin-sidebar') {
      if (!this.app.BROWSER) {
        return null;
      }
      return {
        id: 'archive',
        name: 'Archive',
        render: () => {
          if (!this.admin_ui) {
            this.admin_ui = new ArchiveAdmin(this.app, this);
          }
          this.admin_ui.render();
        }
      };
    }
    if (!this.vault) {
      return null;
    }
    return this.vault.respondTo(type, obj);
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback) {
    if (tx == null) {
      return 0;
    }

    let req = tx.returnMessage();

    if (typeof req?.request === 'string' && req.request.indexOf('vault') === 0) {
      if (!this.vault) {
        return 0;
      }
      let handled = await this.vault.handlePeerTransaction(app, tx, peer, mycallback);
      return handled || 0;
    }

    if (!req?.request || !req?.data) {
      return 0;
    }

    //
    // saves TX containing archive insert instruction
    //
    if (req.request === 'archive') {
      if (req.data.request === 'summary') {
        if (this.app.BROWSER) {
          if (mycallback) {
            mycallback({ err: 'summary_unavailable' });
          }
          return 1;
        }
        try {
          let summary = await this.database.returnSummary();
          if (mycallback) {
            mycallback(summary);
          }
        } catch (err) {
          if (mycallback) {
            mycallback({ err: 'summary_unavailable' });
          }
        }
        return 1;
      }

      if (req.data.request === 'load') {
        let ts1 = Date.now();

        //
        // add REQUESTER and TS to submitted object
        //
        // over-write any existing information / vars in order to
        // avoid users submitting with correct information inappropriately
        //
        if (req.data) {
          if (typeof req.data === 'object' && req.data !== null && !Array.isArray(req.data)) {
            if (peer && peer.publicKey) {
              req.data.REQUESTER = peer.publicKey;
              req.data.NOW = new Date().getTime();
            } else {
              req.data.REQUESTER = '';
              req.data.NOW = new Date().getTime();
            }
          }
        }

        //
        //Duplicates loadTransactionsWithCallback, but that's fine
        //
        let txs = await this.loadTransactions(req.data);
        if (mycallback) {
          mycallback(txs);
          return 1;
        }
      }

      let newtx = new Transaction();
      newtx.deserialize_from_web(app, req.data.serial_transaction);

      if (req.data.request === 'delete') {
        // The signed peer request is the authorization subject, matching
        // vault access and rental checkout. Ignore any request_tx in the payload.
        req.data.request_tx = tx;
        let deleted = await this.deleteTransaction(newtx, req.data, peer);
        if (mycallback) {
          mycallback({ deleted: deleted === true });
          return 1;
        }
      }
      if (req.data.request === 'multidelete') {
        await this.deleteTransactions(req.data, peer);
      }
      if (req.data.request === 'save') {
        await this.saveTransaction(newtx, req.data);
      }
      if (req.data.request === 'update') {
        await this.updateTransaction(newtx, req.data, peer);
      }

      // archive returns 0 if callback not sent !
      return 0;
    }

    return super.handlePeerTransaction(app, tx, peer, mycallback);
  }

  async saveTransaction(tx, obj = {}) {
    return this.database.saveTransaction(tx, obj);
  }

  async updateTransaction(tx, obj = {}, peer = null) {
    return this.database.updateTransaction(tx, obj, peer);
  }

  async loadTransactionsWithCallback(obj = {}, callback = null) {
    return this.database.loadTransactionsWithCallback(obj, callback);
  }

  async loadTransactions(obj = {}) {
    return this.database.loadTransactions(obj);
  }

  async deleteTransaction(tx, obj = {}, peer = null) {
    return this.database.deleteTransaction(tx, obj, peer);
  }

  async deleteTransactions(obj = {}, peer = null) {
    return this.database.deleteTransactions(obj, peer);
  }

  //////////////////////////
  // listen to everything //
  //////////////////////////
  shouldAffixCallbackToModule(modname) {
    if (this.opt_out.includes(modname)) {
      return 0;
    }

    return 1;
  }

  ///////////////
  // save/load //
  ///////////////
  hasSettings() {
    return true;
  }

  loadSettings(container = '.saito-module-settings') {
    let settings = new ArchiveSettings(this.app, this, container);
    settings.render();
  }

  load() {
    if (this.app.options.archive) {
      this.archive = this.app.options.archive;
    } else {
      this.archive = {};
      this.archive.index_blockchain = 0;
      if (this.app.BROWSER == 0) {
        this.archive.index_blockchain = 1;
      }
      this.save();
    }
    this.prune_public_ts = savedRetentionMs(this.archive.prune_public_ts) || DEFAULT_RETENTION_DAYS * DAY_MS;
    this.prune_private_ts = savedRetentionMs(this.archive.prune_private_ts) || DEFAULT_RETENTION_DAYS * DAY_MS;
  }

  // Server options.archive is the only retention store. Values are whole days.
  // A missing or non-day value uses the 21-day default, including older installs
  // that never saved a private retention and previously kept ~5.2 days in memory.
  async adminGetConfig() {
    const summary = await this.archiveSummary();
    return {
      public_days: Math.round(this.prune_public_ts / DAY_MS),
      private_days: Math.round(this.prune_private_ts / DAY_MS),
      directory: this.directory || '',
      last_prune: this.archive?.last_prune || 0,
      prune_frequency: 'Once per day',
      summary,
      database: this.databaseFileUsage(),
      files: this.archiveDirectoryUsage()
    };
  }

  async adminUpdateConfig(data = {}) {
    if (data.action !== 'save-retention') {
      throw new Error('Unknown archive administration action.');
    }
    const publicDays = retentionDaysFromInput(data.public_days);
    const privateDays = retentionDaysFromInput(data.private_days);
    if (publicDays == null || privateDays == null) {
      throw new Error('Retention must be a whole number of days between 1 and 3650.');
    }
    this.prune_public_ts = publicDays * DAY_MS;
    this.prune_private_ts = privateDays * DAY_MS;
    this.archive.prune_public_ts = this.prune_public_ts;
    this.archive.prune_private_ts = this.prune_private_ts;
    this.save();
    return this.adminGetConfig();
  }

  async archiveSummary() {
    try {
      const summary = await this.database.returnSummary();
      if (summary?.err) {
        return { available: false, reason: String(summary.err) };
      }
      return {
        available: true,
        tx_count: summary.tx_count,
        database_rows: summary.tx_count,
        preserved_count: summary.preserved_count,
        private_count: summary.private_count,
        flagged_count: summary.flagged_count,
        payload_bytes: summary.payload_bytes
      };
    } catch (err) {
      return { available: false, reason: err.message || 'Archive summary is unavailable.' };
    }
  }

  databaseFileUsage() {
    const storage = this.app.storage;
    const fs = storage?.returnFileSystem?.();
    if (!fs || typeof storage.resolveDatabaseFilename !== 'function') {
      return { available: false, reason: 'Database path is not available on this process.' };
    }
    const dbname = this.dbname || this.returnSlug();
    let main;
    try {
      main = storage.resolveDatabaseFilename(dbname);
    } catch (err) {
      return { available: false, reason: err.message || 'Database path is unavailable.' };
    }
    return this.sumRegularFiles(fs, main, [`${main}-wal`, `${main}-shm`, `${main}-journal`], true);
  }

  archiveDirectoryUsage() {
    const fs = this.app.storage?.returnFileSystem?.();
    const dir = this.directory;
    if (!fs || !dir) {
      return { available: false, reason: 'Archive directory is not configured.', path: dir || '' };
    }
    let dirStat;
    try {
      dirStat = fs.lstatSync(dir);
    } catch (err) {
      return {
        available: false,
        reason: err.code === 'ENOENT' ? 'Archive directory does not exist.' : err.message,
        path: dir
      };
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      return { available: false, reason: 'Archive directory is not a regular directory.', path: dir };
    }
    let names;
    try {
      names = fs.readdirSync(dir);
    } catch (err) {
      return { available: false, reason: err.message || 'Archive directory could not be read.', path: dir };
    }
    let bytes = 0;
    let files = 0;
    for (const name of names) {
      const full = path.join(dir, name);
      let stat;
      try {
        stat = fs.lstatSync(full);
      } catch (err) {
        if (err.code === 'ENOENT') {
          continue;
        }
        return { available: false, reason: err.message || 'Archive file could not be measured.', path: dir };
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        continue;
      }
      bytes += stat.size;
      files += 1;
    }
    return { available: true, bytes, files, path: dir };
  }

  sumRegularFiles(fs, main, companions, requireMain) {
    const paths = [main, ...companions];
    let bytes = 0;
    const files = [];
    let mainExists = false;
    for (const file of paths) {
      let stat;
      try {
        stat = fs.lstatSync(file);
      } catch (err) {
        if (err.code === 'ENOENT') {
          continue;
        }
        return { available: false, reason: err.message || 'Database file could not be measured.', path: main };
      }
      if (stat.isSymbolicLink() || !stat.isFile()) {
        if (file === main) {
          return { available: false, reason: 'Archive database is not a regular file.', path: main };
        }
        continue;
      }
      if (file === main) {
        mainExists = true;
      }
      bytes += stat.size;
      files.push(path.basename(file));
    }
    if (requireMain && !mainExists) {
      return { available: false, reason: 'Archive database file was not found.', path: main };
    }
    return { available: true, bytes, files, path: main };
  }

  save() {
    this.archive.wallet_version = this.app.options.wallet.version;
    this.app.options.archive = this.archive;
    this.app.storage.saveOptions();
  }

  async onUpgrade(type, privatekey, walletfile) {
    if (type == 'nuke' && this.localDB) {
      try {
        await this.localDB.dropDb();
      } catch (err) {
        // DB may already have been removed by storage.resetBrowserInstallation().
      }
      try {
        await this.database.initialize();
      } catch (err) {
        // Reload after Nuke recreates the DB; avoid failing the wipe path.
      }
    }
    return 1;
  }

  webServer(app, expressapp, express) {
    super.webServer(app, expressapp, express);
    const fs = app?.storage?.returnFileSystem();
    const indexPath = path.join(__dirname, 'web', 'index.html');
    expressapp.get('/vault', (req, res) => {
      if (!fs?.existsSync(indexPath)) {
        res.status(404).send('not found');
        return;
      }
      res.setHeader('Content-type', 'text/html');
      res.charset = 'UTF-8';
      res.send(fs.readFileSync(indexPath, 'utf8'));
    });
  }
}

module.exports = Archive;
