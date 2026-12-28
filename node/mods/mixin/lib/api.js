const Decimal = require('decimal.js');
const { v4 } = require('uuid');
const {
  MixinApi,
  getED25519KeyPair,
  base64RawURLEncode,
  MixinCashier,
  buildSafeTransactionRecipient,
  getUnspentOutputsForRecipients,
  buildSafeTransaction,
  encodeSafeTransaction,
  signSafeTransaction,
  blake3Hash
} = require('@mixin.dev/mixin-node-sdk');

const MIXIN_APP_KEY_FIELDS = ['app_id', 'session_id', 'server_public_key', 'session_private_key'];
// TEMPORARY DIAGNOSTIC: Mixin BuySaito price diagnostics.
const PriceDiagnostics = require('./price-diagnostics');

function mixinAppKeystore(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const keystore = {};
  for (const field of MIXIN_APP_KEY_FIELDS) {
    if (typeof value[field] !== 'string' || !value[field].trim()) {
      return null;
    }
    keystore[field] = value[field].trim();
  }
  return keystore;
}

function mixinAppKeystoreFromEnv() {
  if (typeof process === 'undefined' || typeof process.env.MIXIN === 'undefined') {
    return null;
  }

  try {
    return mixinAppKeystore(JSON.parse(process.env.MIXIN));
  } catch (err) {
    return null;
  }
}

function createAppSession(fallback, userAgent) {
  const keystore = mixinAppKeystoreFromEnv() || mixinAppKeystore(fallback);
  if (!keystore) {
    return null;
  }

  return MixinApi({ keystore, requestConfig: { userAgent, retry: 0 } });
}

function createUserSession(credentials = {}, userAgent) {
  const keystore = {
    app_id: credentials.user_id,
    session_id: credentials.session_id,
    pin_token_base64: credentials.tip_key_base64 || credentials.pin_token_base64,
    session_private_key: credentials.session_seed || credentials.session_private_key
  };
  const spendPrivateKey = credentials.spend_private_key;
  const missing = [];

  for (const [name, value] of Object.entries({ ...keystore, spend_private_key: spendPrivateKey })) {
    if (!value) {
      missing.push(name);
    }
  }

  if (missing.length) {
    throw new Error(`Mixin account configuration is incomplete (missing: ${missing.join(', ')})`);
  }

  return MixinApi({
    keystore,
    // Browser balance/history polls must fail fast; default retry: 5 ≈ 20s per call.
    requestConfig: { timeout: 3000, retry: 0, userAgent }
  });
}

function getWithdrawalFeeQuote(quotes, assetId, chainAssetId) {
  const list = Array.isArray(quotes) ? quotes : quotes ? [quotes] : [];
  const assetQuote = list.find((quote) => quote.asset_id === assetId);
  const chainQuote = list.find((quote) => quote.asset_id === chainAssetId);
  return assetQuote ?? chainQuote ?? (list.length === 1 ? list[0] : null);
}

function memoBytes(memo = '') {
  if (Buffer.isBuffer(memo)) {
    return memo;
  }
  return Buffer.from(String(memo), 'utf8');
}

function pendingBalance(balance, ...deductions) {
  let pending = new Decimal(balance);
  for (const deduction of deductions) {
    pending = pending.minus(deduction);
  }
  return Number(pending.toFixed(8));
}

function formatMixinError(err) {
  const apiError = err?.response?.data?.error;
  if (apiError?.description || apiError?.code) {
    return [apiError.code, apiError.description].filter(Boolean).join(': ');
  }
  if (err instanceof Error) {
    return err.message;
  }
  if (typeof err === 'string') {
    return err;
  }
  try {
    const serialized = JSON.stringify(err);
    return serialized === undefined ? String(err) : serialized;
  } catch (jsonError) {
    return String(err);
  }
}

function snapshotOffset(createdAt = 0) {
  let offset = new Date(createdAt).toISOString();
  offset = offset.substring(0, offset.length - 1);
  return offset + '000000Z';
}

class Api {
  constructor(mod) {
    this.mod = mod;
    this.appKeystore = null;
  }

  get userAgent() {
    return this.mod?.app?.BROWSER ? undefined : this.mod?.user_agent;
  }

  createAppSession() {
    return createAppSession(this.appKeystore, this.userAgent);
  }

  createUserSession(credentials) {
    return createUserSession(credentials, this.userAgent);
  }

  async createAccount(displayName) {
    const appSession = this.createAppSession();
    if (!appSession) {
      throw new Error('Cannot process Mixin account request for peer');
    }

    const { seed: sessionSeed, publicKey: sessionPublicKey } = getED25519KeyPair();
    const sessionPrivateKey = sessionSeed.toString('hex');
    console.log('MIXIN API REQUEST', 'user.createBareUser', 'POST /users');
    const user = await appSession.user.createBareUser(
      displayName,
      base64RawURLEncode(sessionPublicKey)
    );

    // This session exists only long enough to set the first spend key.
    // createUserSession requires that key, so it cannot build this session.
    const session = MixinApi({
      keystore: {
        app_id: user.user_id,
        session_id: user.session_id,
        server_public_key: user.server_public_key,
        session_private_key: sessionPrivateKey
      },
      requestConfig: { userAgent: this.userAgent, retry: 0 }
    });

    const { publicKey: spendPublicKey, seed: spendPrivateKey } = getED25519KeyPair();
    const spendPrivateKeyHex = spendPrivateKey.toString('hex');

    console.log('MIXIN API REQUEST', 'pin.updateTipPin', 'POST /pin/update');
    await session.pin.updateTipPin('', spendPublicKey.toString('hex'), user.tip_counter + 1);
    console.log('MIXIN API REQUEST', 'pin.verifyTipPin', 'POST /pin/verify');
    await session.pin.verifyTipPin(spendPrivateKeyHex);
    console.log('MIXIN API REQUEST', 'safe.register', 'POST /safe/users');
    const account = await session.safe.register(user.user_id, spendPrivateKeyHex, spendPrivateKey);

    return {
      user_id: account.user_id,
      full_name: account.full_name,
      session_id: account.session_id,
      tip_key_base64: account.tip_key_base64,
      spend_private_key: spendPrivateKeyHex,
      spend_public_key: spendPublicKey.toString('hex'),
      session_seed: sessionPrivateKey,
      backed_up: true
    };
  }

  async createAddress(credentials, chainId) {
    if (!chainId) {
      console.error('ERROR: Cannot create Mixin deposit address without a chain ID');
      return false;
    }

    try {
      const session = this.createUserSession(credentials);
      console.log('MIXIN API REQUEST', 'safe.createDeposit', 'POST /safe/deposit/entries', chainId);
      const created = await session.safe.createDeposit(chainId);
      const address = created?.[0]?.destination;
      if (!address) {
        console.error('ERROR: Mixin error create deposit address: Deposit Address undefined!');
        return false;
      }
      console.log('New MIXIN deposit address:', created);
      return address;
    } catch (err) {
      console.error('ERROR: Mixin error create deposit address: ' + formatMixinError(err));
      return false;
    }
  }

  async fetchBalance(credentials, assetId) {
    try {
      const session = this.createUserSession(credentials);
      console.log('MIXIN API REQUEST', 'utxo.safeAssetBalance', 'GET /safe/outputs', assetId);
      return await session.utxo.safeAssetBalance({
        members: [credentials.user_id],
        threshold: 1,
        asset: assetId
      });
    } catch (err) {
      console.error('ERROR: Mixin error fetch safe utxo: ' + err);
      return false;
    }
  }

  async fetchHistory(credentials, assetId, since = 0) {
    try {
      const session = this.createUserSession(credentials);
      console.log('MIXIN API REQUEST', 'safe.fetchSafeSnapshots', 'GET /safe/snapshots', assetId);
      return await session.safe.fetchSafeSnapshots({
        asset: assetId,
        limit: 500,
        offset: snapshotOffset(since)
      });
    } catch (err) {
      console.error('ERROR: Mixin error fetch safe snapshots: ' + err);
      return false;
    }
  }

  async fetchDeposits(credentials, assetId, address) {
    try {
      if (!address) {
        return [];
      }
      const session = this.createUserSession(credentials);
      console.log('MIXIN API REQUEST', 'safe.pendingDeposits', 'GET /safe/deposits', assetId);
      return await session.safe.pendingDeposits({
        asset: assetId,
        destination: address
      });
    } catch (err) {
      console.error('ERROR: Mixin error fetch fetchPendingDeposits: ' + err);
      return false;
    }
  }

  async fetchAsset(assetId) {
    const session = this.createAppSession();
    // Missing application session is an expected unconfigured state, not an
    // API failure. Callers treat false as "no asset info".
    if (!session) {
      // TEMPORARY DIAGNOSTIC: Mixin BuySaito price diagnostics.
      PriceDiagnostics.recordMissingSession(this, assetId);
      return false;
    }
    try {
      console.log('MIXIN API REQUEST', 'network.fetchAsset', `GET /network/assets/${assetId}`);
      const info = await session.network.fetchAsset(assetId);
      // TEMPORARY DIAGNOSTIC: log raw pricing fields before callers store them.
      PriceDiagnostics.recordFetchSuccess(this, assetId, info);
      return info;
    } catch (err) {
      // TEMPORARY DIAGNOSTIC: Mixin BuySaito price diagnostics.
      PriceDiagnostics.recordFetchFailure(this, assetId, err);
      console.error('ERROR: Mixin error check network fee: ' + formatMixinError(err));
      return false;
    }
  }

  async fetchWithdrawalFee(credentials, assetId, address) {
    try {
      const session = this.createUserSession(credentials);
      console.log('MIXIN API REQUEST', 'safe.fetchAsset', `GET /safe/assets/${assetId}`);
      const asset = await session.safe.fetchAsset(assetId);
      let chain = asset;
      if (asset.chain_id !== asset.asset_id) {
        console.log(
          'MIXIN API REQUEST',
          'safe.fetchAsset',
          `GET /safe/assets/${asset.chain_id}`
        );
        chain = await session.safe.fetchAsset(asset.chain_id);
      }
      console.log('MIXIN API REQUEST', 'safe.fetchFee', `GET /safe/assets/${asset.asset_id}/fees`);
      const quotes = await session.safe.fetchFee(asset.asset_id, address);
      const quote = getWithdrawalFeeQuote(quotes, asset.asset_id, chain.asset_id);

      if (!quote?.asset_id || quote.amount == null) {
        throw new Error(`No withdrawal fee available for ${assetId}`);
      }

      let feeAsset = asset;
      if (quote.asset_id === chain.asset_id && quote.asset_id !== asset.asset_id) {
        feeAsset = chain;
      } else if (quote.asset_id !== asset.asset_id && quote.asset_id !== chain.asset_id) {
        console.log(
          'MIXIN API REQUEST',
          'safe.fetchAsset',
          `GET /safe/assets/${quote.asset_id}`
        );
        feeAsset = await session.safe.fetchAsset(quote.asset_id);
      }

      return {
        ...quote,
        amount: quote.amount,
        assetId: quote.asset_id,
        ticker: feeAsset.display_symbol || feeAsset.symbol
      };
    } catch (err) {
      console.error('ERROR: Mixin error check withdrawl fee: ' + err);
      return false;
    }
  }

  async sendToUser(credentials, assetId, mixinUserId, amount, memo = '') {
    const session = this.createUserSession(credentials);
    const spendPrivateKey = credentials.spend_private_key;
    const members = [mixinUserId];
    const threshold = 1;
    const recipients = [buildSafeTransactionRecipient(members, threshold, amount)];
    console.log('MIXIN API REQUEST', 'utxo.safeOutputs', 'GET /safe/outputs', assetId);
    const outputs = await session.utxo.safeOutputs({
      members: [credentials.user_id],
      threshold: 1,
      asset: assetId,
      state: 'unspent'
    });
    console.log('MIXIN API REQUEST', 'utxo.safeAssetBalance', 'GET /safe/outputs', assetId);
    const balance = await session.utxo.safeAssetBalance({
      members: [credentials.user_id],
      threshold: 1,
      asset: assetId,
      state: 'unspent'
    });
    const { utxos, change } = getUnspentOutputsForRecipients(outputs, recipients);

    if (!change.isZero() && !change.isNegative()) {
      recipients.push(
        buildSafeTransactionRecipient(
          outputs[0].receivers,
          outputs[0].receivers_threshold,
          change.toString()
        )
      );
    }

    const requestId = v4();
    console.log('MIXIN API REQUEST', 'utxo.ghostKey', 'POST /safe/keys');
    const ghosts = await session.utxo.ghostKey(recipients, requestId, spendPrivateKey);
    const tx = buildSafeTransaction(utxos, recipients, ghosts, memoBytes(memo));
    let raw;
    try {
      raw = encodeSafeTransaction(tx);
    } catch (err) {
      throw new Error(
        `Unable to encode Mixin Safe transaction (${tx.inputs.length} input(s), ${tx.outputs.length} output(s), asset ${tx.asset}): ${formatMixinError(err)}`
      );
    }

    console.log('MIXIN API REQUEST', 'utxo.verifyTransaction', 'POST /safe/transaction/requests');
    const verifiedTx = await session.utxo.verifyTransaction([{ raw, request_id: requestId }]);
    const signedRaw = signSafeTransaction(tx, verifiedTx[0].views, spendPrivateKey);
    console.log('MIXIN API REQUEST', 'utxo.sendTransactions', 'POST /safe/transactions');
    const sent = await session.utxo.sendTransactions([{ raw: signedRaw, request_id: requestId }]);

    return {
      hash: sent?.[0]?.transaction_hash || '',
      pendingBalance: pendingBalance(balance, amount)
    };
  }

  async sendToAddress(credentials, assetId, address, amount, memo = '') {
    const session = this.createUserSession(credentials);
    const spendPrivateKey = credentials.spend_private_key;
    console.log('MIXIN API REQUEST', 'utxo.safeAssetBalance', 'GET /safe/outputs', assetId);
    const balance = await session.utxo.safeAssetBalance({
      members: [credentials.user_id],
      threshold: 1,
      asset: assetId,
      state: 'unspent'
    });
    console.log('MIXIN API REQUEST', 'safe.fetchAsset', `GET /safe/assets/${assetId}`);
    const asset = await session.safe.fetchAsset(assetId);
    let chain = asset;
    if (asset.chain_id !== asset.asset_id) {
      console.log('MIXIN API REQUEST', 'safe.fetchAsset', `GET /safe/assets/${asset.chain_id}`);
      chain = await session.safe.fetchAsset(asset.chain_id);
    }
    console.log('MIXIN API REQUEST', 'safe.fetchFee', `GET /safe/assets/${asset.asset_id}/fees`);
    const quotes = await session.safe.fetchFee(asset.asset_id, address);
    const quote = getWithdrawalFeeQuote(quotes, asset.asset_id, chain.asset_id);

    if (!quote?.asset_id || quote.amount == null) {
      throw new Error(`No withdrawal fee available for ${assetId}`);
    }

    const assetTicker = asset.display_symbol || asset.symbol;
    let feeAsset = asset;
    if (quote.asset_id === chain.asset_id && quote.asset_id !== asset.asset_id) {
      feeAsset = chain;
    } else if (quote.asset_id !== asset.asset_id && quote.asset_id !== chain.asset_id) {
      console.log('MIXIN API REQUEST', 'safe.fetchAsset', `GET /safe/assets/${quote.asset_id}`);
      feeAsset = await session.safe.fetchAsset(quote.asset_id);
    }
    const feeTicker = feeAsset.display_symbol || feeAsset.symbol;
    const assetRequired = new Decimal(amount).plus(
      quote.asset_id === asset.asset_id ? quote.amount : 0
    );

    if (new Decimal(balance).lessThan(assetRequired)) {
      throw new Error(
        `Insufficient ${assetTicker} balance: ${assetRequired.toString()} required, ${balance} available.`
      );
    }

    if (quote.asset_id !== asset.asset_id) {
      console.log('MIXIN API REQUEST', 'utxo.safeOutputs', 'GET /safe/outputs', assetId);
      const outputs = await session.utxo.safeOutputs({ asset: assetId, state: 'unspent' });
      console.log('MIXIN API REQUEST', 'utxo.safeOutputs', 'GET /safe/outputs', quote.asset_id);
      const feeOutputs = await session.utxo.safeOutputs({
        asset: quote.asset_id,
        state: 'unspent'
      });
      console.log('MIXIN API REQUEST', 'utxo.safeAssetBalance', 'GET /safe/outputs', quote.asset_id);
      const feeBalance = await session.utxo.safeAssetBalance({
        members: [credentials.user_id],
        threshold: 1,
        asset: quote.asset_id,
        state: 'unspent'
      });

      if (new Decimal(feeBalance).lessThan(quote.amount)) {
        throw new Error(
          `A ${feeTicker} balance is required to withdraw ${assetTicker}. ` +
            `The network fee is ${quote.amount} ${feeTicker}, but only ${feeBalance} ${feeTicker} is available.`
        );
      }

      const recipients = [{ amount, destination: address }];
      const { utxos, change } = getUnspentOutputsForRecipients(outputs, recipients);
      if (!change.isZero() && !change.isNegative()) {
        recipients.push(
          buildSafeTransactionRecipient(
            outputs[0].receivers,
            outputs[0].receivers_threshold,
            change.toString()
          )
        );
      }

      const txId = v4();
      console.log('MIXIN API REQUEST', 'utxo.ghostKey', 'POST /safe/keys');
      const ghosts = await session.utxo.ghostKey(recipients, txId, spendPrivateKey);
      const tx = buildSafeTransaction(utxos, recipients, ghosts, memoBytes(memo));
      const raw = encodeSafeTransaction(tx);
      const ref = blake3Hash(Buffer.from(raw, 'hex')).toString('hex');
      const feeRecipients = [buildSafeTransactionRecipient([MixinCashier], 1, quote.amount)];
      const { utxos: feeUtxos, change: feeChange } = getUnspentOutputsForRecipients(
        feeOutputs,
        feeRecipients
      );

      if (!feeChange.isZero() && !feeChange.isNegative()) {
        feeRecipients.push(
          buildSafeTransactionRecipient(
            feeOutputs[0].receivers,
            feeOutputs[0].receivers_threshold,
            feeChange.toString()
          )
        );
      }

      const feeId = v4();
      console.log('MIXIN API REQUEST', 'utxo.ghostKey', 'POST /safe/keys');
      const feeGhosts = await session.utxo.ghostKey(feeRecipients, feeId, spendPrivateKey);
      const feeTx = buildSafeTransaction(feeUtxos, feeRecipients, feeGhosts, memoBytes(), [ref]);
      const feeRaw = encodeSafeTransaction(feeTx);
      console.log('MIXIN API REQUEST', 'utxo.verifyTransaction', 'POST /safe/transaction/requests');
      const txs = await session.utxo.verifyTransaction([
        { raw, request_id: txId },
        { raw: feeRaw, request_id: feeId }
      ]);
      const signedRaw = signSafeTransaction(tx, txs[0].views, spendPrivateKey);
      const signedFeeRaw = signSafeTransaction(feeTx, txs[1].views, spendPrivateKey);
      console.log('MIXIN API REQUEST', 'utxo.sendTransactions', 'POST /safe/transactions');
      const sent = await session.utxo.sendTransactions([
        { raw: signedRaw, request_id: txId },
        { raw: signedFeeRaw, request_id: feeId }
      ]);

      return {
        hash: sent?.[0]?.transaction_hash || '',
        pendingBalance: pendingBalance(balance, amount)
      };
    }

    console.log('MIXIN API REQUEST', 'utxo.safeOutputs', 'GET /safe/outputs', assetId);
    const outputs = await session.utxo.safeOutputs({ asset: assetId, state: 'unspent' });
    const recipients = [
      { amount, destination: address },
      buildSafeTransactionRecipient([MixinCashier], 1, quote.amount)
    ];
    const { utxos, change } = getUnspentOutputsForRecipients(outputs, recipients);
    if (!change.isZero() && !change.isNegative()) {
      recipients.push(
        buildSafeTransactionRecipient(
          outputs[0].receivers,
          outputs[0].receivers_threshold,
          change.toString()
        )
      );
    }

    const requestId = v4();
    console.log('MIXIN API REQUEST', 'utxo.ghostKey', 'POST /safe/keys');
    const ghosts = await session.utxo.ghostKey(recipients, requestId, spendPrivateKey);
    const tx = buildSafeTransaction(utxos, recipients, ghosts, memoBytes(memo));
    const raw = encodeSafeTransaction(tx);
    console.log('MIXIN API REQUEST', 'utxo.verifyTransaction', 'POST /safe/transaction/requests');
    const txs = await session.utxo.verifyTransaction([{ raw, request_id: requestId }]);
    const signedRaw = signSafeTransaction(tx, txs[0].views, spendPrivateKey);
    console.log('MIXIN API REQUEST', 'utxo.sendTransactions', 'POST /safe/transactions');
    const sent = await session.utxo.sendTransactions([{ raw: signedRaw, request_id: requestId }]);

    return {
      hash: sent?.[0]?.transaction_hash || '',
      pendingBalance: pendingBalance(balance, amount, quote.amount)
    };
  }
}

module.exports = Api;
module.exports.MIXIN_APP_KEY_FIELDS = MIXIN_APP_KEY_FIELDS;
module.exports.mixinAppKeystore = mixinAppKeystore;
module.exports.mixinAppKeystoreFromEnv = mixinAppKeystoreFromEnv;
module.exports.createAppSession = createAppSession;
module.exports.createUserSession = createUserSession;
module.exports.getWithdrawalFeeQuote = getWithdrawalFeeQuote;
module.exports.formatMixinError = formatMixinError;
