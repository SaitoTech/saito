const ModTemplate = require('./../../lib/templates/modtemplate');
const RegisterUsernameOverlay = require('./lib/register-username');
const PeerService = require('saito-js/lib/peer_service').default;
const AppSettings = require('./lib/registry-settings');
const RegistryDatabase = require('./lib/database');

class Registry extends ModTemplate {
  constructor(app) {
    super(app);

    this.app = app;
    this.name = 'Registry';
    this.slug = 'registry';
    this.description = 'Saito DNS support';
    this.categories = 'Core Utilities Messaging';
    this.class = 'utility';
    this.status = 'prod';
    //
    // master DNS publickey for this module
    //
    //this.registry_publickey = 'zYCCXRZt2DyPD9UmxRfwFgLTNAqCd5VE8RuNneg4aNMK';
    this.registry_publickey = 'sFQuGQ6teVaHs6AAtBBWeDwtGMCGCPNyhTJqYDXCvvVK';

    //
    // peers
    //
    this.peers = [];

    //
    // we keep an in-memory list of cached keys to avoid the need for contant
    // database lookups. this is used primarily by browsers but also by servers
    // to avoid the need for database hits on simple DNS queries.
    //
    // this set of cached keys is updated by the browser in fetchManyIdentifiers()
    // after it gets a response from the server. It is updated by the server in
    // handlePeerTransaction() when it fields a request from the browser.
    //
    // servers will periodically remove content
    //
    this.cached_keys = {};
    this.keys_to_look_up = [];

    //
    // we keep a copy of our own publicKey for convenience. this is set in
    // super.initialize(app).
    //
    this.publicKey = '';

    //
    // Username suffix stored with registry identifiers, e.g. omskian@saito.
    //
    this.domain = '@saito';

    //
    // set true for testing locally
    // All it does is allows both main nodes and lite clients to update
    // this.registry_publickey with the public key of the main node
    //
    this.local_dev = 1;
    this.database = new RegistryDatabase(app);

    //
    // EVENTS
    //
    // Saito Registry module supports two main events, one that fetches identifiers from
    // the DNS service and then updates the DOM, and a second that starts the registration
    // process by showing a popup. The first is the entry point for most applications.
    //
    this.app.connection.on('registry-fetch-identifiers-and-update-dom', async (keys) => {
      if (!Array.isArray(keys)) {
        return;
      }
      //
      // every 1 in 20 times, clear cache of anonymous keys to requery
      //
      if (this.peers.length && Math.random() < 0.05) {
        for (let i of Object.keys(this.cached_keys)) {
          if (i == this.cached_keys[i]) {
            delete this.cached_keys[i];
          }
        }
      }

      for (let i = 0; i < keys.length; i++) {
        if (this.cached_keys[keys[i]]) {
          this.app.browser.updateAddressHTML(keys[i], this.cached_keys[keys[i]]);
        } else {
          if (!this.keys_to_look_up.includes(keys[i])) {
            this.keys_to_look_up.push(keys[i]);
          }
        }
      }

      if (!this.peers.length) {
        return;
      }

      let unidentified_keys = Array.from(this.keys_to_look_up);
      this.keys_to_look_up = [];

      this.fetchManyIdentifiers(unidentified_keys, (answer) => {
        //
        // This callback is run in the browser
        //
        Object.entries(answer).forEach(([key, value]) => {
          if (value !== this.publicKey) {
            //
            // if this is a key that is stored in our keychain, then we want
            // to update the cached value that we have stored there as well
            //
            if (this.app.keychain.returnKey(key, true) && key !== value) {
              this.app.keychain.addKey({
                publicKey: key,
                identifier: value
              });
            }

            this.app.browser.updateAddressHTML(key, value);
          }
        });

        this.app.connection.emit('update-username-in-game');

        //
        // save all keys queried to cache so even if we get nothing
        // back we won't query the server again for them.
        //
        for (let i = 0; i < unidentified_keys.length; i++) {
          if (!this.cached_keys[unidentified_keys[i]]) {
            this.cached_keys[unidentified_keys[i]] = unidentified_keys[i];
          }
        }
      });
    });

    this.app.connection.on('register-username-or-login', (obj) => {
      let key = this.app.keychain.returnKey(this.publicKey);
      if (key?.has_registered_username) {
        return;
      }
      if (!this.register_username_overlay) {
        this.register_username_overlay = new RegisterUsernameOverlay(this.app, this);
      }
      if (obj?.success_callback) {
        this.callback = obj.success_callback;
      }
      this.register_username_overlay.render(obj?.msg);
    });

    if (this.app.BROWSER) {
      let xhr = new XMLHttpRequest();
      xhr.open('GET', '/saito/lib/adjectives.json', true); //true -> async
      xhr.responseType = 'json'; //only in async
      xhr.send();
      xhr.onload = () => {
        if (xhr.status != 200) {
          console.error('problem loading dictionary!');
        } else {
          this.wordlist1 = xhr.response;
        }
      };

      let xhr2 = new XMLHttpRequest();
      xhr2.open('GET', '/saito/lib/nouns.json', true); //true -> async
      xhr2.responseType = 'json'; //only in async
      xhr2.send();
      xhr2.onload = () => {
        if (xhr2.status != 200) {
          console.error('problem loading dictionary!');
        } else {
          this.wordlist2 = xhr2.response;
        }
      };
    }

    return this;
  }

  //
  // initialization
  //
  async initialize(app) {
    await super.initialize(app);
    this.database.app = this.app;

    if (this.app.BROWSER == 0) {
      const endpointHost = app.options?.server?.endpoint?.host || '';
      if (endpointHost.includes('localhost') || endpointHost.includes('testnet')) {
        this.registry_publickey = this.publicKey;
        console.log('Registry public key: ' + this.registry_publickey);
      }
    } else {
      if (
        window.location.host.includes('localhost') ||
        window.location.host.includes('testnet')
      ) {
        this.local_dev = true;
      } else {
        this.local_dev = false;
      }
    }

    if (!this.app.options.registry) {
      this.app.options.registry = {};
    }

  }

  async installModule(app) {
    if (app.BROWSER) {
      return;
    }
    this.database.app = app;
    await this.database.ensureSchema();
  }

  //
  // let people know we have a registry
  //
  returnServices() {
    let services = [];

    //
    // So all full nodes can act as a registry of sorts
    // (or at leastreroute requests to the actual registry)
    //
    if (this.app.BROWSER == 0) {
      services.push(new PeerService(null, 'registry', 'saito'));
    }
    return services;
  }

  //
  // fetching identifiers
  //
  // this function is run on the browsers, triggered by the event that wants to re-write the DOM
  // so it will query the first peer it sees that runs the registry module and ask it for the
  // identifiers
  //
  // this first checks the cache that browsers maintain in their own memory that maps keys to
  // identifiers and only fetches information from the server when that does not work or find
  // an address. this is intended to limit the load on the parent server.
  //
  fetchManyIdentifiers(publickeys = [], mycallback = null) {
    if (mycallback == null) {
      return;
    }

    if (!Array.isArray(publickeys)) {
      mycallback({});
      return 0;
    }

    const found_keys = {};
    const missing_keys = [];

    [...new Set(publickeys)].forEach((publickey) => {
      if (!this.isValidPublicKey(publickey)) {
        return;
      }
      const identifier = this.app.keychain.returnIdentifierByPublicKey(publickey);

      //returns "" if not found
      if (identifier) {
        found_keys[publickey] = identifier;
      } else {
        missing_keys.push(publickey);
      }
    });

    if (missing_keys.length == 0) {
      mycallback(found_keys);
      return 1;
    }

    if (!this.app.BROWSER && this.publicKey == this.registry_publickey) {
      const batches = this.splitLookupBatches(missing_keys);
      Promise.all(batches.map((keys) => new Promise((resolve) =>
        this.fetchIdentifiersFromDatabase(keys, resolve)
      ))).then((results) => {
        for (const identifiers of results) {
          Object.assign(found_keys, identifiers);
          Object.assign(this.cached_keys, identifiers);
        }
        mycallback(found_keys);
      });
    } else {
      const peer = this.peers[0];
      if (!peer) {
        mycallback(found_keys);
        return 0;
      }
      const batches = this.splitLookupBatches(missing_keys);
      Promise.all(batches.map((keys) => new Promise((resolve) =>
        this.queryKeys(peer, keys, resolve)
      ))).then((results) => {
        for (const identifiers of results) {
          Object.assign(found_keys, identifiers);
          Object.assign(this.cached_keys, identifiers);
        }
        mycallback(found_keys);
      });
    }
    return 1;
  }

  splitLookupBatches(keys) {
    const batches = [];
    for (let index = 0; index < keys.length; index += RegistryDatabase.MAX_LOOKUP_KEYS) {
      batches.push(keys.slice(index, index + RegistryDatabase.MAX_LOOKUP_KEYS));
    }
    return batches;
  }

  onDomUpdated(addedNodes) {
    let unknown_keys = [];
    let registry_app = this.app;

    function treat(nodes) {
      nodes.forEach((el) => {
        if (el.classList) {
          if (el.classList.contains('saito-address') && !el.classList.contains('treated')) {
            el.classList.add('treated');
            let key = el.dataset?.id;
            if (key && registry_app.crypto.isPublicKey(key)) {
              // Returns registered name from our keychain or empty string
              let identifier = registry_app.keychain.returnIdentifierByPublicKey(key);

              if (identifier) {
                el.innerText = identifier;
                registry_app.browser.updateAddressHTML(key, identifier);
              } else {
                // Prettify anon key
                el.innerHTML = registry_app.keychain.returnUsername(key);

                // Gather keys to query register
                if (!unknown_keys.includes(key)) {
                  unknown_keys.push(key);
                }
              }
            }
          }
        }
        if (el.childNodes.length >= 1) {
          treat(el.childNodes);
        }
      });
    }

    treat(addedNodes);
    if (unknown_keys.length > 0) {
      this.app.connection.emit('registry-fetch-identifiers-and-update-dom', unknown_keys);
    }
  }

  respondTo(type = '') {
    let registry_self = this;

    if (type === 'onDomUpdated') {
      return {
        onDomUpdated: (addedNodes) => this.onDomUpdated(addedNodes)
      };
    }

    if (type == 'saito-return-key') {
      return {
        returnKey: (data = null) => {
          //
          // data might be a publickey, permit flexibility
          // in how this is called by pushing it into a
          // suitable object for searching
          //
          if (typeof data === 'string') {
            let d = { publicKey: '' };
            d.publicKey = data;
            data = d;
          }

          //
          // if keys exist
          //
          for (let key in registry_self.cached_keys) {
            if (key === data?.publicKey) {
              if (registry_self.cached_keys[key] && key !== registry_self.cached_keys[key]) {
                return {
                  publicKey: key,
                  identifier: registry_self.cached_keys[key]
                };
              } else {
                return { publicKey: key };
              }
            } else if (registry_self.cached_keys[key] === data?.identifier) {
              return {
                publicKey: key,
                identifier: registry_self.cached_keys[key]
              };
            }
          }

          return null;
        },

        returnKeys: () => {
          keyList = [];

          for (let key in registry_self.cached_keys) {
            keyList.push({
              publicKey: key,
              identifier: registry_self.cached_keys[key]
            });
          }

          return keyList;
        }
      };
    }

    if (type == 'saito-translate-anonymous') {
      return {
        translate: (publicKey) => {
          if (!this.app.options?.registry?.override_names) {
            return null;
          }

          // Convert public key into base16 number
          let pk = this.app.crypto.fromBase58(publicKey);

          //Extract first and last 5 digits
          let p1 = pk.slice(-6, -5);
          let n1 = pk.slice(-5, -3);
          let n2 = pk.slice(-3);

          // Map into a number space of about 2000 & 4000
          let f1 = 1 + (parseInt(p1, 16) % 8);

          let num1 = f1 * parseInt(n1, 16);
          let num2 = parseInt(n2, 16);

          // Look up 2 words from Scrabble dictionary
          return `<span class='saito-anon'>"${this.wordlist1[num1]} ${this.wordlist2[num2]}"</span><i class="fa-solid fa-user-secret"></i>`;
        }
      };
    }

    return super.respondTo(type);
  }

  //
  // Creates and sends an on-chain tx to register the identifier @ the domain
  // The complete identifier, including its domain, is limited to 51 characters.
  //
  async tryRegisterIdentifier(identifier, domain = this.domain) {
    if (identifier instanceof String) identifier = identifier.toString();
    if (typeof identifier !== 'string') {
      throw TypeError('identifier must be a string');
    }
    if (typeof domain !== 'string' || !/^@[^@\s]+$/.test(domain)) {
      throw new TypeError('Invalid Registry domain');
    }
    if (!this.isValidPublicKey(this.registry_publickey)) {
      throw new TypeError('Invalid Registry authority public key');
    }
    identifier += domain;
    if (identifier.length > 51) {
      throw Error('Identifier must be 51 characters or fewer, including the domain');
    }
    if (!/^[0-9A-Za-z]+@[^@\s]+$/.test(identifier)) {
      throw Error('Alphanumeric Characters only');
    }

    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(
      this.registry_publickey
    );
    if (!newtx) {
      throw Error('NULL TX CREATED IN REGISTRY MODULE');
    }

    newtx.msg.module = 'Registry';
    newtx.msg.request = 'register';
    newtx.msg.identifier = identifier;

    await newtx.sign();
    await this.app.network.propagateTransaction(newtx);

    //console.log("REGISTRY tx: ", newtx);

    // sucessful send
    return true;
  }

  //
  // A finished registry username is a name plus this.domain, e.g. omskian@saito.
  // Partial input such as "omskian@sai" is not a lookup.
  //
  identifierUsesKnownDomain(identifier) {
    return typeof identifier === 'string' && Boolean(this.domain) && identifier.endsWith(this.domain) && identifier.split('@').length === 2;
  }

  isRegistryIdentifier(identifier) {
    if (typeof identifier !== 'string' || !this.domain || !identifier.endsWith(this.domain)) {
      return false;
    }
    const name = identifier.slice(0, -this.domain.length);
    return /^[0-9A-Za-z]+$/.test(name) && identifier.length <= 51;
  }

  isValidLookupIdentifier(identifier) {
    return typeof identifier === 'string' &&
      identifier.length <= 51 &&
      /^[0-9A-Za-z]+@[^@\s]+$/.test(identifier);
  }

  isValidPublicKey(publicKey) {
    return typeof publicKey === 'string' &&
      publicKey.length <= 128 &&
      typeof this.app?.crypto?.isPublicKey === 'function' &&
      this.app.crypto.isPublicKey(publicKey);
  }

  hasExactFields(value, fields) {
    return value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((field) => Object.prototype.hasOwnProperty.call(value, field));
  }

  validateIdentifierRows(rows, requestedIdentifier) {
    if (!Array.isArray(rows) || rows.length > 100) {
      return [];
    }
    return rows.filter((row) =>
      this.hasExactFields(row, ['publickey', 'identifier']) &&
      this.isValidPublicKey(row.publickey) &&
      row.identifier === requestedIdentifier &&
      this.isValidLookupIdentifier(row.identifier)
    );
  }

  validateIdentifierMap(value, requestedKeys = null, maxEntries = RegistryDatabase.MAX_LOOKUP_KEYS) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return {};
    }
    const result = {};
    const entries = Object.entries(value);
    if (entries.length > maxEntries) {
      return result;
    }
    for (const [publicKey, identifier] of entries) {
      if (
        !this.isValidPublicKey(publicKey) ||
        (requestedKeys && !requestedKeys.includes(publicKey)) ||
        (identifier !== publicKey && !this.isValidLookupIdentifier(identifier))
      ) {
        continue;
      }
      result[publicKey] = identifier;
    }
    return result;
  }

  //
  // Local keychain first, then one registry namecheck for a finished username.
  // Returns a Saito public key, or null.
  //
  async resolveIdentifier(identifier) {
    if (!this.isRegistryIdentifier(identifier)) {
      return null;
    }

    const local = this.app.keychain?.returnPublicKeyByIdentifier?.(identifier);
    if (local && this.app.crypto.isPublicKey(local)) {
      return local;
    }

    const peer = this.peers[0]?.publicKey;
    if (!this.isValidPublicKey(peer)) {
      return null;
    }

    const rows = await new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) {
          return;
        }
        settled = true;
        resolve(Array.isArray(value) ? value : []);
      };

      try {
        this.app.network.sendRequestAsTransaction(
          'registry query',
          { request: 'registry namecheck', identifier },
          (res) => finish(this.validateIdentifierRows(res, identifier)),
          peer
        );
      } catch (err) {
        finish([]);
      }

      setTimeout(() => finish([]), 8000);
    });

    const row = rows.find(
      (entry) => entry?.identifier === identifier && this.app.crypto.isPublicKey(entry.publickey)
    );
    if (!row) {
      return null;
    }

    this.app.keychain?.addKey?.(row.publickey, { identifier });
    return row.publickey;
  }

  /**
   * QueryKeys is a cross network database search for a set of public keys
   * Typically we call it from the browser on the first peer claiming to have a registry service
   */
  queryKeys(peer, keys, mycallback) {
    if (!this.isValidPublicKey(peer?.publicKey)) {
      console.error('Attempting to query keys from undefined peer');
      console.log('Available Registry service peers:', this.peers);
      if (mycallback) {
        mycallback({});
      }
      return;
    }

    if (!Array.isArray(keys) || keys.length < 1 || keys.length > RegistryDatabase.MAX_LOOKUP_KEYS) {
      mycallback?.({});
      return 0;
    }
    const requestedKeys = [...new Set(keys)];
    if (requestedKeys.some((key) => !this.isValidPublicKey(key))) {
      mycallback?.({});
      return 0;
    }

    let data = {
      request: 'registry query',
      keys: requestedKeys
    };

    //console.log(`REGISTRY queryKeys from ${this.publicKey} to ${peer.publicKey}`);
    return this.app.network.sendRequestAsTransaction(
      'registry query',
      data,
      mycallback
        ? (identifiers) => mycallback(this.validateIdentifierMap(identifiers, requestedKeys))
        : mycallback,
      peer.publicKey
    );
  }

  onPeerServiceUp(app, peer, service = {}) {
    if (service.service === 'registry') {
      if (!this.isValidPublicKey(peer?.publicKey)) {
        return;
      }
      let should_push = true;
      for (let i = 0; i < this.peers.length; i++) {
        if (this.peers[i].publicKey == peer.publicKey) {
          // refresh / overwrite reference to peer
          this.peers[i] = peer;
          should_push = false;
        }
      }
      if (should_push) {
        this.peers.push(peer);
      }

      //
      // We want to allow service nodes to connect to each other as registry peers
      // but don't need to do any of the other processing
      //
      if (!app.BROWSER) {
        return;
      }

      console.log('============== REGISTRY connected ==============');

      //
      // if we have instructed the server to run this application locally then we
      // want browsers (connecting to the server) to update their registry publickey
      // so the publickey of the server.
      //

      if (this.local_dev) {
        this.registry_publickey = peer.publicKey;
      }

      let myKey = app.keychain.returnKey(this.publicKey, true);
      const walletKey = String(app.wallet?.publicKey || '').trim();
      const alreadyInWallet = Boolean(walletKey) && walletKey === String(this.publicKey || '').trim();
      if (!alreadyInWallet && myKey?.identifier && this.identifierUsesKnownDomain(myKey.identifier)) {
        let registry_self = this;

        this.queryKeys(peer, [this.publicKey], function (identifiers) {
          for (let key in identifiers) {
            if (key == myKey.publicKey) {
              if (identifiers[key] !== myKey.identifier) {
                console.log('REGISTRY: Identifier mismatch...');
                console.log(
                  `REGISTRY: Expecting ${myKey.identifier}, but Registry has ${identifiers[key]}`
                );
              }
              return;
            }
          }

          const name = myKey.identifier.slice(0, -registry_self.domain.length);
          registry_self.tryRegisterIdentifier(name, registry_self.domain);
          console.log('REGISTRY: Attempting to register our name again');
        });
      } else if (!myKey?.identifier && myKey?.has_registered_username) {
        console.log('REGISTRY: unset registering... status');
        this.app.keychain.addKey(this.publicKey, {
          has_registered_username: false
        });
        this.app.connection.emit('registry-update-identifier', this.publicKey);
      }

      // Bulk get cached keys
      let msg = {
        request: 'cached keys'
      };

      this.app.network.sendRequestAsTransaction(
        'registry',
        msg,
        (keys) => {
          console.debug('Synching cached keys with peer: ', keys);
          const validKeys = this.validateIdentifierMap(keys, null, RegistryDatabase.MAX_CACHED_KEYS);
          for (let key in validKeys) {
            if (!this.cached_keys[key] || key == this.cached_keys[key]) {
              this.cached_keys[key] = validKeys[key];
              this.app.browser.updateAddressHTML(key, validKeys[key]);
            }
          }
          // Try again know that we have cached and looked up the keys...
          this.app.connection.emit(
            'registry-fetch-identifiers-and-update-dom',
            this.keys_to_look_up
          );
        },
        peer.publicKey
      );
    }
  }

  /////////////////////////////
  // HANDLE PEER TRANSACTION //
  /////////////////////////////
  //
  // data queries hit here
  //
  async handlePeerTransaction(app, newtx = null, peer, mycallback = null) {
    if (!newtx || typeof mycallback !== 'function') {
      return 0;
    }
    let txmsg;
    try {
      txmsg = newtx.returnMessage();
    } catch (err) {
      return 0;
    }

    if (txmsg?.request !== 'registry query' && txmsg?.request !== 'registry') {
      return 0;
    }
    if (this.app.BROWSER) {
      return 0;
    }

    const sender = newtx.from?.[0]?.publicKey || newtx.from?.[0]?.publickey;
    if (!this.isValidPublicKey(peer?.publicKey) || sender !== peer.publicKey) {
      return 0;
    }
    if (!this.acceptsPeerSignature(newtx, sender)) {
      return 0;
    }

    const data = txmsg.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      mycallback({ err: 'Invalid Registry request' });
      return 1;
    }

    if (txmsg.request === 'registry query' && data.request === 'registry query') {
      if (!this.hasExactFields(data, ['request', 'keys'])) {
        mycallback({ err: 'Invalid Registry request' });
        return 1;
      }
      if (!Array.isArray(data.keys) || data.keys.length < 1 || data.keys.length > RegistryDatabase.MAX_LOOKUP_KEYS || data.keys.some((key) => !this.isValidPublicKey(key))) {
        mycallback({ err: 'Invalid Registry request' });
        return 1;
      }
      return this.fetchIdentifiersFromDatabase(data.keys, mycallback);
    }

    if (txmsg.request === 'registry query' && data.request === 'registry namecheck') {
      if (!this.hasExactFields(data, ['request', 'identifier']) || !this.isValidLookupIdentifier(data.identifier)) {
        mycallback({ err: 'Invalid Registry request' });
        return 1;
      }
      return this.checkIdentifierInDatabase(data.identifier, mycallback);
    }

    if (txmsg.request === 'registry' && data.request === 'cached keys') {
      if (!this.hasExactFields(data, ['request'])) {
        mycallback({ err: 'Invalid Registry request' });
        return 1;
      }
      const cacheSnapshot = Object.fromEntries(
        Object.entries(this.cached_keys).slice(0, RegistryDatabase.MAX_CACHED_KEYS)
      );
      mycallback(this.validateIdentifierMap(cacheSnapshot, null, RegistryDatabase.MAX_CACHED_KEYS));
      return 1;
    }

    mycallback({ err: 'Invalid Registry request' });
    return 1;
  }

  //
  // There are TWO types of requests that this module will process on-chain. The first is
  // the request to REGISTER an address on this.domain. This will only be processed by the node that
  // is running the publickey identified in this module as the "registry_publickey".
  //
  // The second is a confirmation that the node running the domain broadcasts into the network
  // with a proof-of-registration. All nodes that run the DNS service should listen for
  // these messages and add the records into their own copy of the database, along with the
  // signed proof-of-registration.
  //
  async onConfirmation(blk, tx, conf) {
    let txmsg = tx.returnMessage();

    if (Number(conf) == 0) {
      if (txmsg?.module === 'Registry') {
        const registrant = tx.from?.[0]?.publicKey || tx.from?.[0]?.publickey;
        if (!this.isValidLookupIdentifier(txmsg.identifier) || !this.isValidPublicKey(registrant)) {
          return;
        }

        console.log(`REGISTRY: ${registrant} -> ${txmsg.identifier}`);

        /////////////////////////////////////////
        // REGISTRATION REQUESTS - main server //
        /////////////////////////////////////////
        if (!this.app.BROWSER && tx.isTo(this.publicKey) && this.publicKey === this.registry_publickey) {
          console.log('I AM THE REGISTERING MACHINE!');
          let identifier = txmsg.identifier;
          let publickey = registrant;
          let unixtime = new Date().getTime();
          let bid = blk.id;
          let bsh = blk.hash;
          let lock_block = 0;
          let signed_message = identifier + publickey + bid + bsh;
          let sig = this.app.crypto.signMessage(
            signed_message,
            await this.app.wallet.getPrivateKey()
          );
          //this.app.wallet.signMessage(signed_message);
          let signer = this.registry_publickey;
          let lc = 1;

          // servers update database
          let res = await this.addRecord(
            identifier,
            publickey,
            unixtime,
            bid,
            bsh,
            lock_block,
            sig,
            signer,
            1
          );
          let fee = BigInt(0); //tx.returnPaymentTo(this.publicKey);

          let newtx = await this.app.wallet.createUnsignedTransaction(
            tx.from[0].publicKey,
            BigInt(0),
            fee
          );

          // send message
          if (res == 1) {
            newtx.msg.module = 'Email';
            newtx.msg.origin = 'Registry';
            newtx.msg.title = 'Address Registration Success!';
            newtx.msg.identifier = identifier;
            newtx.msg.publickey = publickey;
            newtx.msg.unixtime = unixtime;
            newtx.msg.bid = bid;
            newtx.msg.bsh = bsh;
            newtx.msg.lock_block = lock_block;
            newtx.msg.signer = signer;
            newtx.msg.signed_message = signed_message;
            newtx.msg.signature = sig;
          } else {
            newtx.msg.module = 'Email';
            newtx.msg.title = 'Address Registration Failed!';
            newtx.msg.identifier = identifier;
            newtx.msg.publickey = publickey;
            newtx.msg.unixtime = unixtime;
            newtx.msg.bid = bid;
            newtx.msg.bsh = bsh;
            newtx.msg.lock_block = lock_block;
            newtx.msg.signer = signer;
            newtx.msg.signed_message = '';
            newtx.msg.signature = '';
          }

          console.log('REGISTRY signing transaction...');
          await newtx.sign();
          console.log('REGISTRY propagating transaction...');
          await this.app.network.propagateTransaction(newtx);
          console.log('REGISTRY done propagating transaction...');

          return;
        }
      }

      ////////////////////////////////////////
      // OTHER SERVERS - mirror central DNS //
      ////////////////////////////////////////
      if (txmsg?.module == 'Email' && txmsg?.origin === 'Registry') {
        console.log('REGISTRY EMAIL: ' + txmsg.title, 'to: ', tx.to[0].publicKey);
        console.log(tx);

        if ((tx.from?.[0]?.publicKey || tx.from?.[0]?.publickey) === this.registry_publickey) {
          console.log('FROM THE REGISTRAR!');
          try {
            //
            // am email? for us? from the DNS registrar?
            //
            let publickey = tx.to?.[0]?.publicKey || tx.to?.[0]?.publickey;
            let identifier = txmsg.identifier;
            let signed_message = txmsg.signed_message;
            let sig = txmsg.signature;
            let bid = txmsg.bid;
            let bsh = txmsg.bsh;
            let unixtime = txmsg.unixtime;
            let lock_block = txmsg.lock_block;
            let signer = txmsg.signer;
            let lc = 1;

            const numericBid = Number(bid);
            if (
              txmsg.title === 'Address Registration Success!' &&
              this.isValidLookupIdentifier(identifier) &&
              this.isValidPublicKey(publickey) &&
              Number.isSafeInteger(unixtime) && unixtime >= 0 &&
              Number.isSafeInteger(numericBid) && numericBid >= 0 &&
              typeof bsh === 'string' && bsh.length > 0 && bsh.length <= 128 &&
              Number.isSafeInteger(lock_block) && lock_block >= 0 &&
              signer === this.registry_publickey &&
              signed_message === `${identifier}${publickey}${bid}${bsh}` &&
              typeof sig === 'string' && sig.length > 0 && sig.length <= 512 &&
              this.app.crypto.verifyMessage(signed_message, sig, this.registry_publickey)
            ) {
              if (this.publicKey != this.registry_publickey) {
                // servers update database
                if (!this.app.BROWSER) {
                  let res = await this.addRecord(
                    identifier,
                    publickey,
                    unixtime,
                    numericBid,
                    bsh,
                    lock_block,
                    sig,
                    signer,
                    1
                  );
                }

                if (tx.isTo(this.publicKey)) {
                  this.app.keychain.addKey(tx.to[0].publicKey, {
                    identifier: identifier,
                    watched: true,
                    block_id: blk.id,
                    block_hash: blk.hash,
                    lc: 1
                  });
                  console.info('***********************');
                  console.info('verification success for : ' + identifier);
                  console.info('***********************');

                  this.app.browser.updateAddressHTML(tx.to[0].publicKey, identifier);
                  this.app.connection.emit('registry-update-identifier', tx.to[0].publicKey);

                  if (this.callback) {
                    this.callback(identifier);
                  }
                }
              }
            }
          } catch (err) {
            console.error('ERROR verifying username registration message: ', err);
          }
        }
      }
    }
  }

  /*
   * Lightly recursive, server side code to look up keys in the registry database
   * Invoked through a peer request.
   * Any requested keys not found are passed on to any peers with the DNS publickey
   */
  async fetchIdentifiersFromDatabase(keys, mycallback = null) {
    if (typeof mycallback !== 'function') {
      return 0;
    }
    if (this.app.BROWSER) {
      mycallback({});
      return 0;
    }
    const registry_self = this;
    const found_keys = {};
    const uniqueKeys = Array.isArray(keys) ? [...new Set(keys)] : [];
    if (
      uniqueKeys.length > RegistryDatabase.MAX_LOOKUP_KEYS ||
      uniqueKeys.some((key) => !this.isValidPublicKey(key))
    ) {
      mycallback?.({});
      return 0;
    }
    if (uniqueKeys.length === 0) {
      mycallback?.({});
      return 0;
    }

    let rows;
    try {
      rows = await this.database.findByPublicKeys(uniqueKeys);
    } catch (err) {
      mycallback({});
      return 0;
    }
    for (const row of rows || []) {
      if (!this.isValidPublicKey(row.publickey) || typeof row.identifier !== 'string') {
        continue;
      }
      // Preserve the existing 51-character public lookup response limit. The
      // signed database record itself remains unchanged.
      const identifier = row.identifier.slice(0, 51);
      found_keys[row.publickey] = identifier;
      this.cached_keys[row.publickey] = identifier;
    }

    //
    // which keys are we missing ?
    //
    const found_check = Object.keys(found_keys);
    const missing_keys = uniqueKeys.filter((key) => !found_check.includes(key));

    //console.log("this REGISTRY found", found_keys, "but not", missing_keys);

    //
    // Fallback because browsers don't automatically have DNS as a peer
    //
    if (missing_keys.length > 0 && this.publicKey !== this.registry_publickey) {
      let has_peer = false;
      //
      // if we were asked about any missing keys, ask our parent server
      //
      for (let i = 0; i < this.peers.length; i++) {
        if (this.peers[i].publicKey == this.registry_publickey) {
          has_peer = true;
          // ask the parent for the missing values, cache results
          return this.queryKeys(this.peers[i], missing_keys, (res) => {
            //
            // This is run by the main service node
            //
            for (let key in res) {
              if (res[key] !== key) {
                if (registry_self.isValidPublicKey(key) && registry_self.isValidLookupIdentifier(res[key])) {
                  registry_self.cached_keys[key] = res[key];
                  found_keys[key] = res[key];
                }
              }
            }

            if (mycallback) {
              //console.log("REGISTRY: run nested DB callback on found keys", found_keys);
              mycallback(found_keys);
              return 1;
            }
          });
        }
      }

      if (!has_peer) {
        console.log('REGISTRY: Not a peer with the central DNS');
        //
        // Run callback to prevent us from spamming this node
        // with repeated requests of the same damn keys
        //
        mycallback(found_keys);
      }

      //No peer found...
      return 0;
    } else if (mycallback) {
      //
      // This is run by either the main service node or the proper registry node
      //
      //console.log("REGISTRY: run DB callback on found keys", found_keys);
      mycallback(found_keys);
      return found_check.length > 0;
    }
  }

  async checkIdentifierInDatabase(identifier, mycallback = null) {
    if (typeof mycallback !== 'function' || !this.isValidLookupIdentifier(identifier)) {
      return 0;
    }

    if (!this.app.BROWSER) {
      try {
        const rows = this.validateIdentifierRows(
          await this.database.findByIdentifier(identifier),
          identifier
        );
        if (this.publicKey == this.registry_publickey || rows.length > 0) {
          mycallback(rows);
          return 1;
        }
      } catch (err) {
        if (this.publicKey == this.registry_publickey) {
          mycallback([]);
          return 1;
        }
      }
    }

    const peer = this.peers.find((candidate) => candidate.publicKey === this.registry_publickey);
    if (!this.isValidPublicKey(peer?.publicKey)) {
      mycallback([]);
      return 0;
    }
    this.app.network.sendRequestAsTransaction(
      'registry query',
      { request: 'registry namecheck', identifier },
      (rows) => mycallback(this.validateIdentifierRows(rows, identifier)),
      peer.publicKey
    );
    return 1;
  }

  // Unsigned peer requests carry a 128-zero placeholder, which is truthy.
  // getHashForSignature() is empty until generated, and app.crypto.verifySignature
  // hashes that digest again, so a real signature is checked directly.
  acceptsPeerSignature(newtx, sender) {
    const signature = newtx?.signature;
    if (!signature || (typeof signature === 'string' && /^0+$/.test(signature))) {
      return true;
    }
    if (typeof signature !== 'string') {
      return false;
    }
    try {
      if (typeof newtx.generateHashForSignature === 'function') {
        newtx.generateHashForSignature();
      }
      const hash = typeof newtx.getHashForSignature === 'function' ? newtx.getHashForSignature() : null;
      const digest = hash ? Buffer.from(hash) : null;
      const verify = this.app.core?.crypto?.verifySignature;
      if (typeof verify !== 'function' || !digest || digest.length !== 32) {
        return false;
      }
      return verify(digest, signature, sender) === true;
    } catch (err) {
      return false;
    }
  }

  async addRecord(
    identifier = '',
    publickey = '',
    unixtime = 0,
    bid = 0,
    bsh = '',
    lock_block = 0,
    sig = '',
    signer = '',
    lc = 1
  ) {
    const res = await this.database.insertRecord({
      identifier,
      publickey,
      unixtime,
      bid: this.normalizeBlockHeight(bid),
      bsh,
      lock_block: lock_block,
      sig,
      signer,
      lc
    });
    return res?.changes;
  }

  normalizeBlockHeight(bid) {
    if (typeof bid === 'number' && Number.isSafeInteger(bid) && bid >= 0) {
      return bid;
    }
    if (typeof bid === 'bigint' && bid >= BigInt(0) && bid <= BigInt(Number.MAX_SAFE_INTEGER)) {
      return Number(bid);
    }
    throw new TypeError('Invalid Registry block height');
  }

  async onChainReorganization(bid, bsh, lc) {
    if (this.app.BROWSER) {
      return;
    }
    const status = lc === true || lc === 1 ? 1 : lc === false || lc === 0 ? 0 : null;
    if (status === null) {
      throw new TypeError('Invalid Registry chain status');
    }
    if (typeof bsh !== 'string') {
      throw new TypeError('Invalid Registry block hash');
    }
    return this.database.updateChainStatus(this.normalizeBlockHeight(bid), bsh, status);
  }

  shouldAffixCallbackToModule(modname) {
    if (modname == this.name) {
      return 1;
    }
    if (modname == 'Email') {
      return 1;
    }
    return 0;
  }

  hasSettings() {
    return true;
  }

  loadSettings(container) {
    let as = new AppSettings(this.app, this, container);
    as.render();
  }
}

module.exports = Registry;
