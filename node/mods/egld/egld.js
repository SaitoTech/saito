const CryptoModule = require('../../lib/templates/cryptomodule');
const {
  ApiNetworkProvider,
  ProxyNetworkProvider,
  Account,
  UserSigner,
  Address,
  UserWallet,
  Transaction,
  TransactionComputer,
  UserSecretKey,
  Mnemonic
} = require('@multiversx/sdk-core');
const PeerService = require('saito-js/lib/peer_service').default;

class EGLDModule extends CryptoModule {
  constructor(app) {
    super(app, 'EGLD');

    // For interacting with the network api
    this.apiNetworkProvider = null;
    this.proxyNetworkProvider = null;
    this.networkConfig = null;

    this.slug = 'egld';
    this.status = 'prod';
    this.class = 'utility';
    this.account = null;
    this.address_obj = null;
    this.secretKey = null;

    /* Should default to testnet if no ENV variables...
    this.base_url = "https://testnet-api.multiversx.com";
    this.network_provider_url = "https://testnet-gateway.multiversx.com";
    this.explorer_url = "https://testnet-explorer.multiversx.com";
    */
  }

  async initialize(app) {
    try {
      await super.initialize(app);
    } catch (error) {
      console.error('Error initialize:', error);
    }
  }

  async activate() {
    try {
      if (!this.isActivated()) {
        this.app.connection.emit('saito-header-install-crypto', this.ticker);
      }

      await this.setupNetwork();

      await this.getAddress();

      await this.updateAccount();

      await super.activate();
    } catch (error) {
      console.error('Error activate:', error);
    }
  }

  async getAddress() {
    try {
      let mnemonic = null;

      let mnemonic_text =
        this.options?.mnemonic_text ||
        this.app.crypto.convertPrivateKeyToBIP39Mnemonic(await this.app.wallet.getPrivateKey());

      let save_me = false;

      if (mnemonic_text) {
        mnemonic = Mnemonic.fromString(mnemonic_text);
      } else {
        // Generate Ed25519 key pair
        mnemonic = Mnemonic.generate();
        save_me = true;
      }

      this.secretKey = mnemonic.deriveKey(0);
      const publicKey = this.secretKey.generatePublicKey();
      this.address_obj = publicKey.toAddress();

      if (save_me) {
        this.options.mnemonic_text = mnemonic.text;
      }

      this.options.address = this.address = this.address_obj.toBech32();
    } catch (error) {
      console.error('Error creating EGLD address:', error);
    }
  }

  async updateAccount() {
    try {
      if (this.apiNetworkProvider == null) {
        console.warn('No API Network Provided...');
        return;
      }

      if (this.address_obj != null) {
        if (this.account == null) {
          this.account = new Account(this.address_obj);
        }
        // console.log("updateAccount this.address_obj:", this.address_obj);

        const accOnNetwork = await this.apiNetworkProvider.getAccount(this.address_obj);
        this.account.update(accOnNetwork);

        this.options.bigIntBalance = BigInt(this.account.balance.toNumber());
        this.options.balance = this.balance = this.convertAtomicToEgld(this.options.bigIntBalance);
        this.options.nonce = this.account.nonce;

        // console.log("updateAccount account: ", this.account);
        // console.log("updateAccount account balance bigint: ", this.balance);
        //console.log("updateAccount account balance: ", this.account.balance.toString());
      }
    } catch (error) {
      console.error('Error updating EGLD account:', error);
    }
  }

  async fetchBalance() {
    return this.updateAccount();
  }

  formatReadableNum(num) {
    try {
      if (num % 1 === 0) {
        return num.toString(); // Return as is for integers
      }
      let numStr = num.toString();
      let decimalIndex = numStr.indexOf('.');
      if (decimalIndex !== -1) {
        let trailingZerosTrimmed = numStr.replace(/(\.\d*?)0+$/, '$1'); // Remove trailing zeros
        return trailingZerosTrimmed;
      }
      return numStr; // Return unchanged if no decimal part exists
    } catch (error) {
      console.error('Error formatReadableNum:', error);
    }
  }

  async getNonce() {
    try {
      await this.updateAccount();
      return this.options.nonce;
    } catch (error) {
      console.error('Error getNonce:', error);
    }
  }

  /**
   * epoch: 1846
   * fee: "50000000000000"
   * function: "transfer"
   * gasLimit: 50000
   * gasPrice: 1000000000
   * gasUsed: 50000
   * miniBlockHash: "2ed16b9169ee4ebeecc574dbff7dd2fd1ebf2d5cbb52249b13adf29d03c506cd"
   * nonce: 34
   * receiver: "erd12fqc02q7rs7gnwwkdzqau38j4zgz4wnq2der5z88rxez26ccvlqqr95vls"
   * receiverShard: 0
   * round: 26589487
   * sender: "erd1u7pqwrpe9840gaaepll4prvm97y0f7rga29kvn4ndte83hsj43qq6d3c24"
   * senderShard: 0
   * signature: "e3bb58305a351448b64ce22087609eb3e876bdfa5ffca6c3af5732fc2870badb5aa89bc074fd44e3211fdc8bb818fcc2ae8e2e56185e73c158b683d6bdbba801"
   * status: "success"
   * timestamp: 1755654522
   * txHash: "eb90cf107c2952abe10dfa7ceab8bfcdb05087197a60a8fd83e0e17d03e0f192"
   * value: "750000000000000000"
   *
   */

  async fetchHistory(ts = null, callback = null) {
    try {
      const address = Address.newFromBech32(this.address);
      const transactions = await this.apiNetworkProvider.doGetGeneric(
        `accounts/${address.toBech32()}/transactions`
      );

      const keys = this.app.keychain.returnKeys();

      console.log('return history: ', transactions);
      let timestamp = 0;

      if (transactions.length > 0) {
        // Make sure in ascending order
        transactions.sort((a, b) => a.timestamp - b.timestamp);
        for (let t of transactions) {
          timestamp = t.timestamp * 1000;
          if (timestamp < this.history_update_ts) {
            continue;
          }

          let amount = this.convertAtomicToEgld(BigInt(t.value));
          let fee = this.convertAtomicToEgld(BigInt(t.fee));

          const obj = {
            counter_party: {},
            timestamp,
            amount: Number(amount),
            fee: Number(fee),
            trans_hash: t.txHash
          };

          if (t.sender === this.address) {
            // I am the sender
            obj.counter_party.address = t.receiver;
            obj.type = 'send';
            obj.amount = -obj.amount;
          } else {
            // I am the receiver
            obj.counter_party.address = t.sender;
            obj.type = 'receive';
          }

          if (t.status !== 'success') {
            obj.status = t.status;
          }

          // look for egld address in my saito keychain
          for (let k of keys) {
            if (
              k.crypto_addresses &&
              k.crypto_addresses[this.ticker] == obj.counter_party.address
            ) {
              obj.counter_party.publicKey = k.publicKey;
              break;
            }
          }

          this.history.push(obj);
        }
        this.history_update_ts = Math.max(this.history_update_ts, timestamp) + 1;
        this.save();
      }

      if (callback) {
        callback(transactions);
        return;
      }

      /*await this.updateAccount();
      let balance = BigInt(this.account.balance); // Start with the latest balance

      let html = '';
      if (transactions.length > 0) {
        transactions.sort((a, b) => b.timestamp - a.timestamp);

        for (let i = 0; i < transactions.length; i++) {
          const row = transactions[i];

          const created_at = new Date(row.timestamp * 1000).toLocaleString(); // Convert timestamp to readable date
          const amount = BigInt(row.value);
          const type =
            row.sender.toLowerCase() === this.address.toLowerCase() ? 'Withdraw' : 'Deposit';

          let fee = BigInt(row.fee);

          const displayed_balance = this.convertAtomicToEgld(balance);

          if (row.status == 'invalid') {
            balance += fee;
          } else if (type === 'Withdraw') {
            balance += amount + fee;
          } else {
            balance -= amount;
          }

          const trans_hash = row.txHash;
          const sender_html = `
                        <a class="history-tx-link" href="${this.options.explorer_url}/transactions/${trans_hash}" target="_blank">
                            <div class="history-tx-id">${trans_hash}</div>
                            <i class="fa-solid fa-arrow-up-right-from-square"></i>
                        </a>`;

          html += `<div class='saito-table-row'>
                        <div class='mixin-his-created-at'>${created_at}</div>
                        <div>${type} ${row.status == 'invalid' ? '(Invalid)' : ''}</div>
                        <div class='${type.toLowerCase()} ${row.status}'>
                            ${this.convertAtomicToEgld(amount)} EGLD
                            ${type == 'Withdraw' ? `(${this.convertAtomicToEgld(fee)} fee)` : ``}
                        </div>
                        <div>${displayed_balance} EGLD</div>
                        <div>${sender_html}</div>
                    </div>`;
        }
      }*/
    } catch (error) {
      console.error('Error fetchHistory:', error);
    }

    if (callback) {
      callback([]);
    }
  }

  async sendPayment(amount = '', recipient = '', unique_hash = '') {
    try {
      console.log('inside sendPayment ////');
      console.log('amount, recipient, unique_hash: ', amount, recipient, unique_hash);

      console.log('this.egld: ', this.options);

      if (this.address_obj == null) {
        this.load();
      }

      // update account to get latest nonce
      this.updateAccount();

      // Determine chainID from api-urls
      let chainID = '1';

      if (this.options.base_url.includes('devnet')) {
        chainID = 'D';
      }
      if (this.options.base_url.includes('testnet')) {
        chainID = 'T';
      }

      let txObj = {
        value: this.convertEgldToAtomic(amount),
        sender: this.address_obj,
        receiver: Address.newFromBech32(recipient),
        chainID,
        nonce: this.options.nonce,
        gasLimit: 50000
        //data: "SAITO multiwallet transfer"
      };
      console.log('txObj: ', txObj);

      // get funds to you address before creating the transaction
      const transaction = new Transaction(txObj);

      // let gasLimit =   this.networkConfig.erd_min_gas_limit +
      //                 this.networkConfig.erd_gas_per_data_byte * (Buffer.from(transaction.data, "hex").length);
      console.log('transaction before: ', transaction);

      // serialize transaction for signing
      const txComputer = new TransactionComputer();
      const serializedTX = txComputer.computeBytesForSigning(transaction);

      console.log('serializedTX: ', serializedTX);

      // set the signature
      transaction.signature = this.secretKey.sign(serializedTX);

      console.log('transaction after: ', transaction);

      // broadcast transaction
      const txHash = await this.apiNetworkProvider.sendTransaction(transaction);
      console.log('txHash: ', txHash);

      return txHash;
    } catch (error) {
      console.error('Error sendPayment:', error);
    }
  }

  async receivePayment(amount = '', sender = '', unique_hash = '') {
    let timestamp = 0;
    let this_self = this;
    let status = 0;
    try {
      console.log('amount, sender, timestamp, unique_hash:');
      console.log(amount, sender, timestamp, unique_hash);

      const address = Address.newFromBech32(this.address);
      const txs = await this.apiNetworkProvider.doGetGeneric(
        `accounts/${address.toBech32()}/transactions`
      );

      console.log('receivePayment transactions: ', txs);

      let tx = txs[0];
      //compare timestamps
      timestamp = Math.floor(timestamp / 1000);
      console.log(
        'received_datetime - snapshot_datetime - diff : ',
        timestamp,
        tx.timestamp,
        tx.timestamp - timestamp
      );

      if (tx.timestamp - timestamp > 0) {
        console.log('*************************************');
        console.log('snapshot response ///');

        let senders = tx.senders;

        console.log('sender: ', sender);
        console.log('sender: ', tx.sender);
        console.log('sender == : ', sender == tx.sender);

        // filter out opponents
        if (tx.sender == sender) {
          console.log('opponent_id matched ////');
          console.log('tx: ', tx);

          let snapshot_amount = this.convertAtomicToEgld(tx.value);
          console.log('amount: ', amount);
          console.log('snapshot_amount: ', snapshot_amount);

          if (Number(snapshot_amount) == Number(amount)) {
            console.log('checking status ///');

            // check tx status
            if (tx.status == 'success') {
              console.log('match found ///');
              return 1;
            }
          }
        }
      }

      console.log('receivePayment status: ', status);
      return status;
    } catch (error) {
      console.error('Error fetching transaction status:', error.message);
      return status;
    }
  }

  async getTransactionStatus(txHash) {
    try {
      const transactionDetails = await this.apiNetworkProvider.getTransaction(txHash);
      return transactionDetails;
    } catch (error) {
      console.error('Error fetching transaction status:', error.message);
    }
  }

  async checkWithdrawalFeeForAddress(address, callback) {
    try {
      let fee = BigInt(this.networkConfig.MinGasLimit * this.networkConfig.MinGasPrice);
      console.log('egld fee;', fee);
      return callback(this.convertAtomicToEgld(fee));
    } catch (error) {
      console.error('Error checkWithdrawalFeeForAddress:', error);
    }
  }

  convertEgldToAtomic(amount = '0.0') {
    try {
      let bigIntNum = 0;
      let num = Number(amount);
      if (num > 0) {
        bigIntNum = num * 1000000000000000000; // 100,000,000
      }

      return bigIntNum;
    } catch (error) {
      console.error('Error convertEgldToAtomic:', error);
    }
  }

  convertAtomicToEgld(amount = BigInt(0)) {
    try {
      let string = '0.00';
      let num = 0;
      let bigint_divider = 1000000000000000000n;

      num = Number((BigInt(amount) * 1000000000000000000n) / bigint_divider) / 1000000000000000000;

      num = num.toFixed(5);

      string = num.toString();
      return string;
    } catch (error) {
      console.error('Error convertAtomicToEgld:', error);
    }
  }

  getEnv() {
    try {
      if (typeof process.env.EGLD != 'undefined') {
        return JSON.parse(process.env.EGLD);
      } else {
        console.error('EGLD: Env variable not found');
        return {};
      }
    } catch (error) {
      console.error('Error env:', error);
    }
  }

  async setupNetwork() {
    try {
      let this_self = this;

      if (!this_self.options?.base_url) {
        await this_self.sendFetchEnvTransaction(async function (res) {
          if (typeof res == 'object' && Object.keys(res).length > 0) {
            this_self.options.base_url = res.base_url;
            this_self.options.explorer_url = res.explorer_url;
            this_self.options.network_provider_url = res.network_provider_url;
            await this_self.initiateNetwork();
          }
        });
      } else {
        await this_self.initiateNetwork();
      }
    } catch (err) {
      console.error(err);
    }
  }

  async initiateNetwork() {
    try {
      if (this.apiNetworkProvider == null) {
        // console.log("initiateNetwork: ////");

        this.apiNetworkProvider = new ApiNetworkProvider(this.options.base_url, {
          clientName: 'multiversx-your-client-name'
        });
        this.proxyNetworkProvider = new ProxyNetworkProvider(this.options.network_provider_url, {
          clientName: 'multiversx-your-client-name'
        });
        this.networkConfig = await this.apiNetworkProvider.getNetworkConfig();
      }
    } catch (err) {
      console.error(err);
    }
  }

  returnServices() {
    try {
      let services = [];
      if (this.app.BROWSER == 0) {
        services.push(new PeerService(null, 'egld'));
      }
      return services;
    } catch (error) {
      console.error('Error returnServices:', error);
    }
  }

  async onPeerServiceUp(app, peer, service = {}) {
    try {
      if (!app.BROWSER) {
        return;
      }

      if (service.service == 'egld') {
        await this.setupNetwork();
      }
    } catch (error) {
      console.error('Error onPeerServiceUp:', error);
    }
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback) {
    try {
      if (tx == null) {
        return 0;
      }
      let message = tx.returnMessage();

      //
      // we receive requests to create accounts here
      //
      if (message.request === 'egld fetch env') {
        await this.receiveFetchEnvTransaction(app, tx, peer, mycallback);
      }

      return super.handlePeerTransaction(app, tx, peer, mycallback);
    } catch (error) {
      console.error('Error handlePeerTransaction:', error);
    }
  }

  async sendFetchEnvTransaction(callback = null) {
    try {
      let this_self = this;
      let peers = await this.app.network.getPeers();
      // we cannot create an account if the network is down
      if (peers.length == 0) {
        console.warn('No peers');
        return;
      }

      let data = {};
      this_self.app.network.sendRequestAsTransaction(
        'egld fetch env',
        data,
        function (res) {
          // console.log("Callback for sendCreateAccountTransaction request: ", res);
          if (typeof res == 'object' && Object.keys(res).length > 0) {
            //console.log("response from env", res);
          }

          if (callback) {
            return callback(res);
          }
        },
        peers[0].publicKey
      );
    } catch (error) {
      console.error('Error sendFetchEnvTransaction:', error);
    }
  }

  async receiveFetchEnvTransaction(app, tx, peer, callback) {
    try {
      if (app.BROWSER == 0) {
        let m = this.getEnv();
        //console.log("m: ", m);
        if (!m) {
          console.error('MIXIN ENV variable missing.');
          return;
        }

        return callback(m);
      }
    } catch (error) {
      console.error('Error receiveFetchEnvTransaction:', error);
    }
  }

  validateAddress(address) {
    return Address.isValid(address);
  }

  respondTo(type = '', obj) {
    try {
      if (type == 'crypto-logo') {
        if (obj?.ticker == this.ticker) {
          return {
            svg: `<?xml version="1.0" encoding="utf-8"?>
                            <!-- Generator: Adobe Illustrator 27.0.1, SVG Export Plug-In . SVG Version: 6.00 Build 0)  -->
                            <svg version="1.1" id="Layer_1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px"
                                 viewBox="0 0 192 148" style="enable-background:new 0 0 192 148;" xml:space="preserve">
                            <style type="text/css">
                                .st0{fill:#23F7DD;}
                            </style>
                            <path class="st0" d="M106.4,74L192,28L177.6,0.2L99.2,32.1c-2,0.8-4.3,0.8-6.3,0L14.5,0.2L0.1,28l85.6,46l-85.6,46l14.4,27.8
                                l78.4-31.9c2-0.8,4.3-0.8,6.3,0l78.4,31.9l14.4-27.8L106.4,74z"/>
                            </svg>
                        `,
            img: '/egld/img/logo.png'
          };
        }
      }
      return null;
    } catch (error) {
      console.error('Error respondTo:', error);
    }
  }
}

module.exports = EGLDModule;
