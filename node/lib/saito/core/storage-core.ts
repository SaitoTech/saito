'use strict';

import saito from '../saito';
import Storage from '../storage';
import fs from 'fs-extra';
import * as JSON from 'json-bigint';
import path from 'path';
import { open } from 'sqlite';
import sqlite3 from 'sqlite3';

import { Saito } from '../app';
import Block from '../block';
import Slip from '../slip';
import { SlipType } from 'saito-js/lib/slip';
import { pbkdf2Sync } from 'crypto';
import node_cryptojs from 'node-cryptojs-aes';

const CryptoJS = node_cryptojs.CryptoJS;
const JsonFormatter = node_cryptojs.JsonFormatter;

// SQLITE_OPEN_NOFOLLOW is supported by the bundled SQLite version but is not
// currently exported by the sqlite3 JavaScript binding.
const SQLITE_OPEN_NOFOLLOW = 0x01000000;

class StorageCore extends Storage {
  public data_dir: any;
  public database_dir: string;
  public config_dir: any;
  public dest: any;
  public db: any;
  public dbname: any;
  public loading_active: any;
  public file_encoding_save: any;
  public file_encoding_load: any;
  public app: Saito;

  constructor(app, data?, dest = 'blocks') {
    super(app);

    this.data_dir = data || path.join(__dirname, '../../../data');
    this.database_dir = this.data_dir;
    this.config_dir = path.join(__dirname, '../../../config');
    this.dest = dest;
    this.db = [];
    this.dbname = [];
    this.loading_active = false;

    this.file_encoding_save = 'utf8';
    this.file_encoding_load = 'utf8';
    //    this.file_encoding_load    = 'binary';
    //this.file_encoding         = 'binary';
  }

  deleteBlockFromDisk(filename) {
    try {
      return fs.unlinkSync(filename);
    } catch (error) {
      console.error(`failed deleting the block file ${filename} from disk`);
      // console.error(error);
    }
  }

  returnPath() {
    return path;
  }

  returnFileSystem() {
    return fs;
  }

  async returnDatabaseByName(dbname) {
    this.validateDatabaseName(dbname);

    const filename = this.resolveDatabaseFilename(dbname);
    this.assertDatabasePathIsRegular(filename, true);

    for (let i = 0; i < this.dbname.length; i++) {
      if (dbname === this.dbname[i]) {
        return this.db[i];
      }
    }
    try {
      const db = await open({
        filename,
        driver: sqlite3.Database,
        mode: sqlite3.OPEN_READWRITE | sqlite3.OPEN_CREATE | SQLITE_OPEN_NOFOLLOW
      });

      // Recheck after opening as defense in depth; SQLITE_OPEN_NOFOLLOW blocks
      // the final-component symlink race in SQLite itself.
      try {
        this.assertDatabasePathIsRegular(filename, false);
      } catch (err) {
        await db.close();
        throw err;
      }

      this.dbname.push(dbname);
      this.db.push(db);

      return this.db[this.db.length - 1];
    } catch (err) {
      if (err?.code === 'SQLITE_PATH_SECURITY') {
        throw err;
      }
      try {
        this.assertDatabasePathIsRegular(filename, true);
      } catch (pathErr) {
        if (pathErr?.code === 'SQLITE_PATH_SECURITY') {
          throw pathErr;
        }
      }
      console.error('Error creating database for db-name: ' + dbname);
      // console.error(err);
      return null;
    }
  }

  validateDatabaseName(dbname) {
    if (typeof dbname !== 'string' || !/^[A-Za-z0-9_-]+$/.test(dbname)) {
      const error = new TypeError(
        'Invalid database name: expected a non-empty identifier containing only ASCII letters, numbers, underscores, or hyphens'
      );
      (error as any).code = 'SQLITE_PATH_SECURITY';
      throw error;
    }
  }

  resolveDatabaseFilename(dbname) {
    const configuredDir = path.resolve(this.database_dir);
    let dirStat;
    let dataDir;
    try {
      dirStat = fs.lstatSync(configuredDir);
      dataDir = fs.realpathSync(configuredDir);
    } catch (err) {
      const error = new Error('Invalid SQLite data directory: it must exist and be accessible');
      (error as any).code = 'SQLITE_PATH_SECURITY';
      throw error;
    }
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      const error = new Error('Invalid SQLite data directory: symlinks and non-directories are rejected');
      (error as any).code = 'SQLITE_PATH_SECURITY';
      throw error;
    }

    const filename = path.resolve(dataDir, `${dbname}.sq3`);
    const relative = path.relative(dataDir, filename);
    if (relative !== `${dbname}.sq3` || path.isAbsolute(relative) || relative.startsWith(`..${path.sep}`)) {
      const error = new Error('SQLite database path escapes the configured data directory');
      (error as any).code = 'SQLITE_PATH_SECURITY';
      throw error;
    }
    return filename;
  }

  assertDatabasePathIsRegular(filename, allowMissing) {
    try {
      const fileStat = fs.lstatSync(filename);
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) {
        const error = new Error('SQLite database path must be a regular file, not a symlink');
        (error as any).code = 'SQLITE_PATH_SECURITY';
        throw error;
      }
    } catch (err) {
      if (err?.code === 'SQLITE_PATH_SECURITY') {
        throw err;
      }
      if (allowMissing && err?.code === 'ENOENT') {
        return;
      }
      const error = new Error('Unable to validate SQLite database path');
      (error as any).code = 'SQLITE_PATH_SECURITY';
      throw error;
    }
  }

  generateBlockFilename(block): string {
    let filename = this.data_dir + '/' + this.dest + '/';
    filename += block.timestamp;
    filename += '-';
    filename += block.hash;
    filename += '.sai';
    return filename;
  }

  async loadBlockFromDisk(filename) {
    try {
      if (fs.existsSync(filename)) {
        const data = fs.readFileSync(filename);
        //       const block = new Block(this.app);
        const block = new Block();
        block.deserialize(data);
        //       block.generateMetadata();
        return block;
      }
    } catch (error) {
      // console.error('Error reading block from disk: ', error);
    }
    return null;
  }

  // async loadBlocksFromDisk(maxblocks = 0) {
  //   this.loading_active = true;
  //
  //   //
  //   // sort files by creation date, and then name
  //   // if two files have the same creation date
  //   //
  //   const dir = `${this.data_dir}/${this.dest}/`;
  //
  //   //
  //   // if this takes a long time, our server can
  //   // just refuse to sync the initial connection
  //   // as when it starts to connect, currently_reindexing
  //   // will be set at 1
  //   //
  //   const files = fs.readdirSync(dir);
  //
  //   //
  //   // "empty" file only
  //   //
  //   if (files.length == 1) {
  //     this.loading_active = false;
  //     return;
  //   }
  //
  //   files.sort(function (a, b) {
  //     // const compres = fs.statSync(dir + a).mtime.getTime() - fs.statSync(dir + b).mtime.getTime();
  //     // if (compres == 0) {
  //     return parseInt(a.split("-")[0]) - parseInt(b.split("-")[0]);
  //     // }
  //     // return compres;
  //   });
  //
  //   for (let i = 0; i < files.length; i++) {
  //     try {
  //       const fileID = files[i];
  //       if (fileID !== "empty" && fileID.includes(".sai")) {
  //         const blk = await this.loadBlockByFilename(dir + fileID);
  //         if (blk == null) {
  //           console.log("block is null: " + fileID);
  //           return null;
  //         }
  //         if (!blk.is_valid) {
  //           console.log("We have saved an invalid block: " + fileID);
  //           return null;
  //         }
  //
  //         await this.app.blockchain.addBlockToBlockchain(blk, true);
  //         console.log("Loaded block " + i + " of " + files.length);
  //       }
  //     } catch (err) {
  //       console.error(err);
  //     }
  //   }
  // }

  /**
   * Saves a block to database and disk and shashmap
   *
   * @param {Block} block block
   */
  // async saveBlock(block: Block): Promise<string> {
  //   try {
  //     const filename = this.generateBlockFilename(block);
  //     if (!fs.existsSync(filename)) {
  //       const fd = fs.openSync(filename, "w");
  //       const buffer = block.serialize();
  //       fs.writeSync(fd, buffer);
  //       fs.fsyncSync(fd);
  //       fs.closeSync(fd);
  //     }
  //     return filename;
  //   } catch (err) {
  //     console.error("ERROR 285029: error saving block to disk ", err);
  //   }
  //   return "";
  // }

  /* deletes block from shashmap and disk */
  // async deleteBlock(bid, bsh, lc) {
  //   const blk = await this.loadBlockByHash(bsh);
  //   if (blk != null) {
  //     //
  //     // delete txs utxoset
  //     //
  //     if (blk.transactions != undefined) {
  //       for (let b = 0; b < blk.transactions.length; b++) {
  //         for (let bb = 0; bb < blk.transactions[b].to.length; bb++) {
  //           this.app.utxoset.delete(blk.transactions[b].to[bb].returnKey());
  //         }
  //       }
  //     }
  //
  //     //
  //     // deleting file
  //     //
  //     const block_filename = await this.returnBlockFilenameByHashPromise(bsh);
  //
  //     fs.unlink(block_filename.toString(), function (err) {
  //       if (err) {
  //         console.error(err);
  //       }
  //     });
  //   }
  // }

  // async loadBlockById(bid) {
  //   // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  //   // @ts-ignore
  //   const bsh = this.app.blockchain.bid_bsh_hmap[bid];
  //   // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  //   // @ts-ignore
  //   const ts = this.app.blockchain.bsh_ts_hmap[bsh];
  //   const filename = ts + "-" + bsh + ".blk";
  //   const blk = await this.loadBlockByFilename(filename);
  //   return blk;
  // }
  //
  async loadBlockByHash(blockHash: string) {
    let block = await this.app.blockchain.getBlock(blockHash);
    if (!block) {
      return null;
    }
    block = await this.loadBlockByFilename(this.data_dir + '/blocks/' + block.file_name);
    return block;
  }

  async loadBlockByFilename(filename: string) {
    try {
      const data = await fs.readFile(filename);
      const block = new Block();
      // console.log("instance : ", block.instance);
      block.deserialize(data);

      // block.generateMetadata();
      // block.generateHashes();
      return block;
    } catch (err) {
      // console.error('Error reading block from disk:', err);
    }

    console.warn('Block not being returned... returning null');
    return null;
  }

  //
  // the options file itself is plaintext json. only the wallet private key is encrypted
  // at rest, and only when SAITO_PASS is set. returns null if no password is available.
  //
  returnOptionsSecret() {
    if (typeof process.env.SAITO_PASS == 'undefined') {
      return null;
    }
    return this.app.crypto.toBase58(
      this.app.crypto.stringToHex(
        'BYTHEPRICKINGOFMYTHUMBSSOMETHINGWICKEDTHISWAYCOMES' + process.env.SAITO_PASS
      )
    );
  }

  isValidPrivateKey(privatekey) {
    return typeof privatekey === 'string' && /^[0-9a-fA-F]{64}$/.test(privatekey);
  }

  //
  // a private key which already looks like a private key is used as-is.
  // WK1: is AES-256-GCM. Any other non-hex value is legacy CryptoJS ciphertext.
  // mutates the options in place.
  //
  async decryptWalletPrivateKey(options) {
    if (!options || !options.wallet) {
      return;
    }

    //
    // camelCasing is what we write, lowercase is kept for options files written by
    // versions predating the WASM switchover
    //
    for (const field of ['privateKey', 'privatekey']) {
      const stored = options.wallet[field];
      if (!stored || this.isValidPrivateKey(stored)) {
        continue;
      }

      const secret = this.returnOptionsSecret();
      if (!secret) {
        throw new Error(
          `the wallet ${field} in the options file is encrypted but SAITO_PASS is not set. ` +
            `set SAITO_PASS to the password it was encrypted with, or replace the ${field} ` +
            `value with a plaintext key.`
        );
      }

      let decrypted = '';
      const standard = typeof stored === 'string' && stored.startsWith('WK1:');
      try {
        if (standard) {
          // loadOptions runs before app.core exists. Resolve the package from
          // saito-js, which is what initS imports, then call its decrypt export.
          const { createRequire } = await import('module');
          const requireFromSaitoJs = createRequire(require.resolve('saito-js/index.node'));
          const wasmModule: any = await import(requireFromSaitoJs.resolve('saito-wasm/pkg/node'));
          const wasm = wasmModule.default || wasmModule;
          const password = process.env.SAITO_PASS ?? '';
          const key = pbkdf2Sync(password, 'saito-wallet-key-v1', 100000, 32, 'sha256');
          const raw = Buffer.from(stored.slice(4), 'base64');
          decrypted = Buffer.from(wasm.decrypt(key, raw)).toString('utf8');
        } else {
          // Deprecated 2026-12-07: CryptoJS wallet-key ciphertext. Read-only so
          // existing files still unlock. Remove once those keys have been saved as WK1.
          const rp = secret.toString('hex');
          const de = CryptoJS.AES.decrypt(stored, rp, { format: JsonFormatter });
          decrypted = CryptoJS.enc.Utf8.stringify(de);
        }
      } catch (err) {
        decrypted = '';
      }
      if (!this.isValidPrivateKey(decrypted)) {
        throw new Error(
          `could not decrypt the wallet ${field} in the options file. SAITO_PASS is most ` +
            `likely incorrect. the options file has not been modified.`
        );
      }

      options.wallet[field] = decrypted;
    }
  }

  /**
   * Load the options file
   */
  async loadOptions() {
    // if (Object.keys(this.app.options).length !== 0) {
    //   return this.app.options;
    // }
    if (fs.existsSync(`${this.config_dir}/options`)) {
      let optionsfile = '';

      // open options file
      try {
        optionsfile = fs
          .readFileSync(`${this.config_dir}/options`, this.file_encoding_load)
          .toString();

        //
        // Deprecated 2026-12-07: the whole options file was CryptoJS-encrypted.
        // Read-only so an old install still starts. The next save rewrites plaintext
        // JSON with a WK1 wallet key. Remove this load once those files are gone.
        //
        let legacyWholeFile = false;
        try {
          const parsedOptions = JSON.parse(optionsfile);
          legacyWholeFile = !!(parsedOptions && parsedOptions.ct);
        } catch (err) {
          legacyWholeFile = false;
        }
        if (legacyWholeFile) {
          const secret = this.returnOptionsSecret();
          if (!secret) {
            throw new Error(
              'the options file is fully encrypted but SAITO_PASS is not set. set SAITO_PASS ' +
                'to the password it was encrypted with.'
            );
          }
          try {
            const rp = secret.toString('hex');
            const de = CryptoJS.AES.decrypt(optionsfile, rp, { format: JsonFormatter });
            optionsfile = CryptoJS.enc.Utf8.stringify(de);
          } catch (err) {
            optionsfile = '';
          }
          if (!optionsfile) {
            throw new Error(
              'could not decrypt the options file. SAITO_PASS is most likely incorrect. ' +
                'the options file has not been modified.'
            );
          }
          console.warn(
            'loaded a legacy fully encrypted options file. it will be rewritten as plaintext ' +
              'json with only the wallet private key encrypted on the next save.'
          );
        }

        if (!optionsfile) {
          throw new Error('Options file empty!');
        }

        const options = JSON.parse(optionsfile);
        await this.decryptWalletPrivateKey(options);

        this.app.options = Object.assign(this.app.options, options);

        // this.convertOptionsBigInt(this.app.options);

        this.app.options.browser_mode = false;
        this.app.options.spv_mode = false;
      } catch (err) {
        // this.app.logger.logError("Error Reading Options File", {message:"", stack: err});
        console.error('Error reading options file: ' + (err?.message || err));
        process.exit();
      }
    } else {
      // default options file
      const defaultOptions = `
        {
          "server": {
            "host": "127.0.0.1",
            "port": 12101,
            "protocol": "http",
            "endpoint": {
              "host": "127.0.0.1",
              "port": 12101,
              "protocol": "http"
            },
            "verification_threads": 4,
            "channel_size": 10000,
            "stat_timer_in_ms": 5000,
            "reconnection_wait_time": 10000,
            "thread_sleep_time_in_ms": 10,
            "block_fetch_batch_size": 10
          },
          "peers": [],
          "spv_mode": false,
          "browser_mode": false,
          "blockchain":{
            "last_block_hash":"0000000000000000000000000000000000000000000000000000000000000000",
            "last_block_id":0,
            "last_timestamp":0,
            "genesis_block_id":0,
            "genesis_timestamp":0,
            "lowest_acceptable_timestamp":0,
            "lowest_acceptable_block_hash":"0000000000000000000000000000000000000000000000000000000000000000",
            "lowest_acceptable_block_id":0,
            "fork_id":"0000000000000000000000000000000000000000000000000000000000000000"
          },
          "wallet": {
          }
        }
      `;
      this.app.options = JSON.parse(defaultOptions);
    }
    const databaseDir = this.app.options.database_dir;
    if (databaseDir !== undefined) {
      if (typeof databaseDir !== 'string' || !databaseDir.trim()) {
        throw new Error('database_dir must be a non-empty directory path');
      }
      this.database_dir = path.resolve(this.config_dir, '..', databaseDir);
    }
    return this.app.options;
  }

  async loadRuntimeOptions() {
    if (fs.existsSync(`${this.config_dir}/runtime.config.js`)) {
      //
      // open runtime config file
      //
      try {
        const configfile = fs.readFileSync(
          `${this.config_dir}/runtime.config.js`,
          this.file_encoding_load
        );
        this.app.options.runtime = JSON.parse(configfile.toString());
      } catch (err) {
        // this.app.logger.logError("Error Reading Runtime Config File", {message:"", stack: err});
        // console.error(err);
        process.exit();
      }
    } else {
      //
      // default options file
      //
      this.app.options.runtime = {};
    }
  }

  //
  // returns app.options as it should be written to disk. when SAITO_PASS is set the wallet
  // private key is swapped for WK1 ciphertext in a shallow copy, so the running app keeps
  // holding the plaintext key.
  //
  //
  // Replace one record under data_dir/<namespace>/<id>.json.
  // data is text the caller has already serialized. The body is synced
  // to a temporary file and renamed over the destination.
  //
  async saveDataFile(namespace, id, data) {
    if (typeof namespace !== 'string' || /^[A-Za-z]{1,32}$/.test(namespace) == false) {
      throw new Error('data file namespace is not valid');
    }
    if (
      typeof id !== 'string' ||
      /^[A-Za-z0-9_-]{1,128}(\.[A-Za-z0-9_-]{1,128})?$/.test(id) == false
    ) {
      throw new Error('data file id is not valid');
    }
    if (typeof data !== 'string') {
      throw new Error('data file body must be a string');
    }

    let record_dir = path.resolve(this.data_dir, namespace);
    let record_path = path.resolve(record_dir, id + '.json');
    let data_root = path.resolve(this.data_dir) + path.sep;
    if (record_path.startsWith(data_root) == false) {
      throw new Error('data file path escapes data_dir');
    }

    if (fs.existsSync(record_dir) == false) {
      fs.mkdirSync(record_dir, { recursive: true });
    }

    let temporary_path = record_path + '.' + Date.now() + '.tmp';
    let file_handle = 0;
    try {
      file_handle = fs.openSync(temporary_path, 'w');
      fs.writeSync(file_handle, data, 0, this.file_encoding_save);
      fs.fsyncSync(file_handle);
    } catch (err) {
      if (file_handle) {
        fs.closeSync(file_handle);
        file_handle = 0;
      }
      if (fs.existsSync(temporary_path)) {
        fs.unlinkSync(temporary_path);
      }
      throw err;
    }
    if (file_handle) {
      fs.closeSync(file_handle);
    }
    fs.renameSync(temporary_path, record_path);
    return true;
  }

  //
  // Read one record. A missing file is null. Invalid JSON is thrown
  // so the caller does not treat a damaged file as a game that was
  // never saved.
  //
  async loadDataFile(namespace, id) {
    if (typeof namespace !== 'string' || /^[A-Za-z]{1,32}$/.test(namespace) == false) {
      throw new Error('data file namespace is not valid');
    }
    if (
      typeof id !== 'string' ||
      /^[A-Za-z0-9_-]{1,128}(\.[A-Za-z0-9_-]{1,128})?$/.test(id) == false
    ) {
      throw new Error('data file id is not valid');
    }

    let record_dir = path.resolve(this.data_dir, namespace);
    let record_path = path.resolve(record_dir, id + '.json');
    let data_root = path.resolve(this.data_dir) + path.sep;
    if (record_path.startsWith(data_root) == false) {
      throw new Error('data file path escapes data_dir');
    }
    if (fs.existsSync(record_path) == false) {
      return null;
    }

    let raw_body = fs.readFileSync(record_path, this.file_encoding_load);
    let body = typeof raw_body === 'string' ? raw_body : String(raw_body);
    return JSON.parse(body);
  }

  //
  // Remove one record. An already-missing file is a normal outcome.
  //
  async deleteDataFile(namespace, id) {
    if (typeof namespace !== 'string' || /^[A-Za-z]{1,32}$/.test(namespace) == false) {
      throw new Error('data file namespace is not valid');
    }
    if (
      typeof id !== 'string' ||
      /^[A-Za-z0-9_-]{1,128}(\.[A-Za-z0-9_-]{1,128})?$/.test(id) == false
    ) {
      throw new Error('data file id is not valid');
    }

    let record_dir = path.resolve(this.data_dir, namespace);
    let record_path = path.resolve(record_dir, id + '.json');
    let data_root = path.resolve(this.data_dir) + path.sep;
    if (record_path.startsWith(data_root) == false) {
      throw new Error('data file path escapes data_dir');
    }
    if (fs.existsSync(record_path) == false) {
      return false;
    }
    fs.unlinkSync(record_path);
    return true;
  }

  returnOptionsForSaving() {
    const secret = this.returnOptionsSecret();
    const options = Object.assign({}, this.app.options);

    // Game bodies are data files. They are not part of the options file.
    delete options.games;

    if (!secret || !options.wallet) {
      return options;
    }

    options.wallet = Object.assign({}, options.wallet);

    const password = process.env.SAITO_PASS ?? '';
    const key = pbkdf2Sync(password, 'saito-wallet-key-v1', 100000, 32, 'sha256');
    for (const field of ['privateKey', 'privatekey']) {
      if (this.isValidPrivateKey(options.wallet[field])) {
        const encrypted = this.app.crypto.encrypt(
          key,
          Buffer.from(options.wallet[field], 'utf8')
        );
        options.wallet[field] = 'WK1:' + Buffer.from(encrypted).toString('base64');
      }
    }

    return options;
  }

  /**
   * Save the options file
   */
  saveOptions() {
    try {
      // the file stays readable json either way -- only the private key is ever ciphertext
      const options_to_save = this.returnOptionsForSaving();

      fs.writeFileSync(
        `${this.config_dir}/options`,
        JSON.stringify(options_to_save, null, 4),
        null
      );
    } catch (err) {
      // this.app.logger.logError("Error thrown in storage.saveOptions", {message: "", stack: err});
      // console.error(err);
      return;
    }
  }

  //
  // token issuance functions below
  //
  returnTokenSupplySlipsFromDisk(): any {
    let v: any = [];
    let tokens_issued = 0;
    let filename;
    let contents;
    let slips;
    let s;

    filename = this.data_dir + '/issuance/issuance';
    contents = fs.readFileSync(filename);
    contents = contents.toString();
    slips = contents.split('\n');
    for (let i = 0; i < slips.length; i++) {
      if (slips[i] !== '') {
        s = this.convertIssuanceIntoSlip(slips[i]);
        if (s != null) {
          v.push(s);
        }
      }
    }

    filename = this.data_dir + '/issuance/default';
    contents = fs.readFileSync(filename);
    contents = contents.toString();
    slips = contents.split('\n');
    for (let i = 0; i < slips.length; i++) {
      if (slips[i] !== '') {
        s = this.convertIssuanceIntoSlip(slips[i]);
        if (s != null) {
          v.push(s);
        }
      }
    }

    filename = this.data_dir + '/issuance/earlybirds';
    contents = fs.readFileSync(filename);
    contents = contents.toString();
    slips = contents.split('\n');
    for (let i = 0; i < slips.length; i++) {
      if (slips[i] !== '') {
        s = this.convertIssuanceIntoSlip(slips[i]);
        if (s != null) {
          v.push(s);
        }
      }
    }

    return v;
  }

  convertIssuanceIntoSlip(line = '') {
    let entries = line.split('\t');
    let amount = BigInt(entries[0]);
    let publicKey = entries[1];
    let type = entries[2];
    let slip = new Slip();
    slip.publicKey = publicKey;
    slip.amount = amount;
    if (type === 'VipOutput') {
      slip.type = SlipType.VipOutput;
    }
    if (type === 'Normal') {
      slip.type = SlipType.Normal;
    }
    return slip;
  }

  // overwrite to stop the server from attempting to reset options live
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  resetOptions() {}

  ///////////////////////
  // saveClientOptions //
  ///////////////////////
  //
  // when browsers connect to our server, we check to see
  // if the client.options file exists in our web directory
  // and generate one here if it does not.
  //
  // this is fed out to client browsers and serves as their
  // default options, specifying us as the node to which they
  // should connect and through which they can route their
  // transactions. :D
  //
  async saveClientOptions() {
    if (this.app.BROWSER == 1) {
      return;
    }
    const client_peer = Object.assign({}, this.app.server.server.endpoint, {
      synctype: 'lite'
    });
    //
    // mostly empty, except that we tell them what our latest
    // block_id is and send them information on where our
    // server is located so that they can sync to it.
    //
    const t: any = {};
    t.keys = [];
    t.peers = [];
    t.services = this.app.options.services;
    t.dns = [];
    t.blockchain = this.app.options.blockchain;
    t.registry = this.app.options.registry;
    t.appstore = {};
    t.appstore.default = await this.app.wallet.getPublicKey();
    t.peers.push(client_peer);

    //
    // write file
    //
    try {
      fs.writeFileSync(`${__dirname}/web/client.options`, JSON.stringify(t));
    } catch (err) {
      // console.error(err);
    }
  }

  getClientOptions(): string {
    if (this.app.BROWSER == 1) {
      return '';
    }
    if (this.app.options) {
      if (this.app.options.client_options) {
        return JSON.stringify(
          {
            ...this.app.options.client_options,
            defaultModule: this.app.options.defaultModule || 'website'
          },
          null,
          2
        );
      }
    }

    const client_peer = Object.assign({}, this.app.server.server.endpoint, {
      synctype: 'lite'
    });
    //
    // mostly empty, except that we tell them what our latest
    // block_id is and send them information on where our
    // server is located so that they can sync to it.
    //
    const t: any = {};
    t.keys = [];
    t.peers = [];
    t.services = this.app.options.services;
    t.dns = [];
    t.runtime = this.app.options.runtime;
    t.blockchain = this.app.options.blockchain;
    t.wallet = {};
    t.consensus = this.app.options.consensus;
    t.registry = this.app.options.registry;
    t.homeModule = this.app.options.homeModule;
    t.defaultModule = this.app.options.defaultModule || 'website';
    //t.appstore             = {};
    //t.appstore.default     = this.app.wallet.getPublicKey();
    t.peers.push(client_peer);

    //
    // return json
    //
    return JSON.stringify(t, null, 2);
  }

  /**
   * TODO: uses a callback and should be moved to await / async promise
   **/
  async returnBlockFilenameByHash(block_hash: string, mycallback) {
    const sql = 'SELECT id, timestamp, block_id FROM blocks WHERE hash = $block_hash';
    const params = { $block_hash: block_hash };

    try {
      const row = await this.db.get(sql, params);
      if (row == undefined) {
        mycallback(null, 'Block not found on this server');
        return;
      }
      const filename = `${row.timestamp}-${block_hash}.blk`;
      mycallback(filename, null);
    } catch (err) {
      // console.error('ERROR getting block filename in storage: ' + err);
      mycallback(null, err);
    }
  }

  returnBlockFilenameByHashPromise(block_hash: string) {
    return new Promise((resolve, reject) => {
      this.returnBlockFilenameByHash(block_hash, (filename, err) => {
        if (err) {
          reject(err);
        }
        resolve(filename);
      }).then((r) => {
        return;
      });
    });
  }

  /**
   *
   * @param {*} sql
   * @param {*} params
   * @param {*} callback
   */
  async runDatabase(sql, params, database, mycallback = null) {
    try {
      const db = await this.returnDatabaseByName(database);
      if (mycallback == null) {
        return await db.run(sql, params);
      } else {
        return await db.run(sql, params, mycallback);
      }
    } catch (err) {
      if (err?.code === 'SQLITE_PATH_SECURITY') {
        throw err;
      }
      // console.error('sql : ', sql);
      // console.error(err);
    }
  }

  /**
   *
   * @param {*} sql
   * @param {*} params
   * @param {*} callback
   */
  async executeDatabase(sql, database) {
    try {
      // console.log("executeDatabase : " + sql);
      const db = await this.returnDatabaseByName(database);
      return await db.exec(sql);
    } catch (err) {
      if (err?.code === 'SQLITE_PATH_SECURITY') {
        throw err;
      }
      // console.error('db error: ', err);
      // console.warn('failed executing sql : ', sql);
    }
  }

  async queryDatabase(sql, params, database) {
    try {
      // console.log("queryDatabase : " + sql);
      const db = await this.returnDatabaseByName(database);
      const rows = await db.all(sql, params);
      if (rows == undefined) {
        return [];
      }
      return rows;
    } catch (err) {
      if (err?.code === 'SQLITE_PATH_SECURITY') {
        throw err;
      }
      // console.error('db error: ', err);
      // console.warn('failed executing sql : ', sql);
      return [];
    }
  }
}

export default StorageCore;
