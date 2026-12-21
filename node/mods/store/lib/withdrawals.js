const Transaction = require('../../../lib/saito/transaction').default;
const {
  addDecimalAmounts,
  multiplyDecimalAmount,
  web3SaleTicker,
  decimalIsPositive
} = require('./web3-amount');
const { normalizeWithdrawalEmail, sendWithdrawalNotices } = require('./email');

const WITHDRAWAL_TTL_MS = 25 * 60 * 1000;
const EMBEDDED_WITHDRAWAL_REQUEST = 'store-withdrawal';

function serializeWithdrawal(value) {
  if (Array.isArray(value)) {
    return `[${value.map((item) => serializeWithdrawal(item)).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${serializeWithdrawal(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

function isValidWithdrawalAddress(ticker, address) {
  try {
    const MixinModule = require('../../mixin/lib/mixinmodule');
    return (
      MixinModule.prototype.validateAddress.call({ ticker, chain_id: '', mixin: null }, address) ===
      true
    );
  } catch (err) {
    return false;
  }
}

function calculateTreasuryPayment(tx, treasury) {
  let total = 0n;
  let addressed = false;
  for (const slip of tx?.to || []) {
    if (String(slip?.publicKey || '') !== treasury) {
      continue;
    }
    addressed = true;
    try {
      total += BigInt(slip.amount ?? 0);
    } catch (err) {
      return { addressed: false, total: 0n };
    }
  }
  return { addressed, total };
}

// Mixin still imports these names from withdrawal-quote.js.
function quoteIsExpired(timestamp, now = Date.now()) {
  const time = Number(String(timestamp || '').split('-')[0]);
  return !Number.isFinite(time) || now - time > WITHDRAWAL_TTL_MS;
}

function verifyQuote(app, data, signature, publicKey) {
  if (!data || !signature || !publicKey || !app?.crypto?.verifyMessage) {
    return false;
  }
  try {
    return app.crypto.verifyMessage(serializeWithdrawal(data), signature, publicKey) === true;
  } catch (err) {
    return false;
  }
}

class Withdrawals {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  async loadProceeds(sender = '') {
    let latestBlockId = null;
    try {
      latestBlockId = Number(await this.app.blockchain?.getLatestBlockId?.());
    } catch (err) {
      latestBlockId = null;
    }
    if (!sender) {
      return { pending: {}, eligible: {} };
    }
    const rows = await this.mod.database.returnWeb3WithdrawalBalances(sender);
    return this.calculateProceedsByTicker(rows, latestBlockId, this.mod.web3_withdrawal_blocks);
  }

  /**
   * A canonical sale becomes eligible once `waitBlocks` Saito blocks have been
   * produced after its inclusion block. Anything else unprocessed stays pending.
   */
  calculateProceedsByTicker(rows = [], latestBlockId, waitBlocks = 0) {
    const wait = Math.max(0, Math.floor(Number(waitBlocks) || 0));
    const latest = Number(latestBlockId);
    const pending = {};
    const eligible = {};

    for (const row of rows || []) {
      const ticker = web3SaleTicker(row?.web3_ticker);
      const earned = multiplyDecimalAmount(row?.web3_amount, row?.quantity_sold);
      if (!ticker || !decimalIsPositive(earned)) {
        continue;
      }
      const soldBlock = Number(row?.block_id_sold);
      const canonical = Number(row?.longest_chain_sold) === 1;
      const matured =
        canonical && Number.isFinite(latest) && soldBlock > 0 && latest >= soldBlock + wait;
      const bucket = matured ? eligible : pending;
      bucket[ticker] = addDecimalAmounts(bucket[ticker] || '0', earned);
    }

    return { pending, eligible };
  }

  async createWithdrawal({ seller, ticker, withdrawalAddress } = {}) {
    const symbol = String(ticker || '')
      .trim()
      .toUpperCase();
    const address = String(withdrawalAddress || '').trim();
    const treasury = String(this.mod.returnWeb3TreasuryPublicKey?.() || '').trim();
    if (!seller) {
      return { err: 'A signed request is required.' };
    }
    if (!symbol || symbol === 'SAITO') {
      return { err: 'A web3 ticker is required.' };
    }
    if (!address) {
      return { err: 'A withdrawal address is required.' };
    }
    if (!treasury) {
      return { err: 'The treasury public key is not configured.' };
    }
    const sales = await this.loadEligibleSales(seller, symbol);
    if (!sales.length) {
      return { err: 'No eligible proceeds are available for withdrawal.' };
    }
    const withdrawalAmount = this.calculateWithdrawalAmount(sales);
    if (!withdrawalAmount || withdrawalAmount === '0') {
      return { err: 'No eligible proceeds are available for withdrawal.' };
    }
    this.mod.withdrawalQuoteSequence = Number(this.mod.withdrawalQuoteSequence || 0) + 1;
    const time = Number(Date.now());
    const suffix = Number(this.mod.withdrawalQuoteSequence) || 0;
    const data = {
      amount: String(this.mod.fee ?? 0),
      publickey: treasury,
      ticker: symbol,
      withdrawal_amount: withdrawalAmount,
      withdrawal_address: address,
      transfer_uuids: sales.map((row) => String(row.transfer_uuid)),
      payment_uuids: sales.map((row) => String(row.inbound_payment_uuid)),
      timestamp: `${time}-${suffix}`
    };
    const privateKey = await this.app.wallet.getPrivateKey();
    const signature = this.app.crypto.signMessage(serializeWithdrawal(data), privateKey);
    return { data, signature };
  }

  async loadEligibleSales(seller, ticker) {
    let latest = NaN;
    try {
      latest = Number(await this.app.blockchain?.getLatestBlockId?.());
    } catch (err) {
      latest = NaN;
    }
    const wait = Number(this.mod.web3_withdrawal_blocks);
    if (!seller || !ticker || !Number.isFinite(latest) || !Number.isFinite(wait)) {
      return [];
    }
    const rows = await this.mod.database.loadEligibleWithdrawalSales(seller, ticker);
    return (rows || []).filter((row) => latest >= Number(row.block_id_sold) + wait);
  }

  calculateWithdrawalAmount(rows) {
    let total = '0';
    for (const row of rows) {
      const earned = multiplyDecimalAmount(row.web3_amount, row.quantity_sold);
      if (!earned) {
        return '';
      }
      total = addDecimalAmounts(total, earned);
    }
    return total;
  }

  attachWithdrawalMessage(tx, withdrawal, email = '') {
    const normalized = normalizeWithdrawalEmail(email);
    tx.msg = {
      module: 'Store',
      request: EMBEDDED_WITHDRAWAL_REQUEST,
      data: withdrawal.data,
      signature: withdrawal.signature,
      ...(normalized ? { email: normalized } : {})
    };
    return tx;
  }

  reconstructSerializedTransaction(serialized) {
    try {
      const tx = new Transaction();
      tx.deserialize_from_web(this.app, serialized);
      return tx;
    } catch (err) {
      return null;
    }
  }

  async validateWithdrawal(tx, data, signature, sender) {
    if (
      !data ||
      !signature ||
      !this.mod.publicKey ||
      !this.app?.crypto?.verifyMessage
    ) {
      return { err: 'The store withdrawal quote signature is not valid.' };
    }
    try {
      if (
        this.app.crypto.verifyMessage(
          serializeWithdrawal(data),
          signature,
          this.mod.publicKey
        ) !== true
      ) {
        return { err: 'The store withdrawal quote signature is not valid.' };
      }
    } catch (err) {
      return { err: 'The store withdrawal quote signature is not valid.' };
    }
    const time = Number(String(data.timestamp || '').split('-')[0]);
    if (!Number.isFinite(time) || Date.now() - time > WITHDRAWAL_TTL_MS) {
      return { err: 'The withdrawal quote has expired.' };
    }
    const consumed = await this.mod.database.loadWithdrawalByRequest(data.timestamp);
    if (consumed && consumed.saito_tx_sig !== tx.signature) {
      return { err: 'That withdrawal quote was already used.' };
    }
    const treasury = String(this.mod.returnWeb3TreasuryPublicKey?.() || '').trim();
    if (
      data.publickey !== treasury ||
      String(data.amount) !== String(this.mod.fee ?? 0) ||
      String(data.ticker || '').toUpperCase() !== String(data.ticker || '')
    ) {
      return { err: 'The withdrawal quote does not match the current treasury terms.' };
    }
    const ticker = String(data.ticker || '')
      .trim()
      .toUpperCase();
    if (data.ticker !== ticker) {
      return { err: 'The withdrawal quote does not match the current treasury terms.' };
    }

    const transfers = Array.isArray(data?.transfer_uuids) ? data.transfer_uuids : null;
    const payments = Array.isArray(data?.payment_uuids) ? data.payment_uuids : null;
    if (!transfers || !payments || transfers.length !== payments.length || !transfers.length) {
      return { err: 'The withdrawal quote identifiers are not valid.' };
    }
    const seenTransfers = new Set();
    const seenPayments = new Set();
    const pairs = [];
    for (let i = 0; i < transfers.length; i += 1) {
      const transfer = String(transfers[i] || '').trim();
      const payment = String(payments[i] || '').trim();
      if (!transfer || !payment || seenTransfers.has(transfer) || seenPayments.has(payment)) {
        return { err: 'The withdrawal quote identifiers are not valid.' };
      }
      seenTransfers.add(transfer);
      seenPayments.add(payment);
      pairs.push({ transfer, payment });
    }

    const address = String(data.withdrawal_address || '').trim();
    if (!address) {
      return { err: 'The withdrawal address is missing from the signed quote.' };
    }
    if (!isValidWithdrawalAddress(ticker, address)) {
      return { err: 'The withdrawal address is not valid for this cryptocurrency.' };
    }
    const sales = await this.loadEligibleSales(sender, ticker);
    const expected = this.calculateWithdrawalAmount(
      pairs
        .map((pair) =>
          sales.find(
            (row) =>
              row.transfer_uuid === pair.transfer && row.inbound_payment_uuid === pair.payment
          )
        )
        .filter(Boolean)
    );
    const matched = pairs.every((pair) =>
      sales.some(
        (row) => row.transfer_uuid === pair.transfer && row.inbound_payment_uuid === pair.payment
      )
    );
    if (!matched || expected !== String(data.withdrawal_amount)) {
      return { err: 'The quoted proceeds are no longer eligible.' };
    }
    const required = BigInt(this.app.wallet.convertSaitoToNolan(data.amount) ?? 0);
    const paid = calculateTreasuryPayment(tx, data.publickey);
    if (!paid.addressed || paid.total < required) {
      return { err: 'The transaction does not pay the treasury the required SAITO amount.' };
    }

    return { ticker, address, pairs };
  }

  async submitWithdrawal(outer, serialized = '') {
    const message = outer?.returnMessage?.() || {};
    const envelope = message.data && typeof message.data === 'object' ? message.data : {};
    const embedded = envelope.transaction ?? message.transaction;
    let tx = outer;
    let stored = serialized;
    if (embedded && typeof embedded === 'object') {
      tx = embedded;
      stored = serialized || embedded.signature || '';
    } else if (typeof embedded === 'string' && embedded) {
      stored = embedded;
      tx = this.reconstructSerializedTransaction(embedded);
      if (!tx) {
        return { err: 'The withdrawal transaction could not be read.' };
      }
    }
    const txmsg = tx.returnMessage?.() || {};
    if (txmsg.request !== EMBEDDED_WITHDRAWAL_REQUEST) {
      return { err: 'That transaction is not a store withdrawal.' };
    }
    const sender = String(tx.from?.[0]?.publicKey || '').trim();
    if (!tx.signature || !sender) {
      return { err: 'The withdrawal transaction is not signed.' };
    }
    if (typeof tx.isValid === 'function' && tx.isValid() !== true) {
      return { err: 'The withdrawal transaction signature is not valid.' };
    }
    const outerSender = String(outer?.from?.[0]?.publicKey || sender).trim();
    if (outer !== tx && outerSender !== sender) {
      return { err: 'The withdrawal transaction sender does not match the request.' };
    }
    if (!stored && typeof tx.serialize_to_web === 'function') {
      stored = tx.serialize_to_web(this.app) || '';
    }

    const existing = await this.mod.database.loadWithdrawalByTransaction(tx.signature);
    if (existing) {
      return this.resumeWithdrawal(existing, tx);
    }

    const data = txmsg.data;
    const signature = String(txmsg.signature || '');
    const validated = await this.validateWithdrawal(tx, data, signature, sender);
    if (validated.err) {
      return validated;
    }
    const { ticker, address, pairs } = validated;

    const now = Date.now();
    let created;
    try {
      created = await this.mod.database.reserveWithdrawal(
        {
          request_id: data.timestamp,
          requester_publickey: sender,
          treasury_publickey: data.publickey,
          ticker,
          saito_amount: String(data.amount),
          withdrawal_amount: String(data.withdrawal_amount),
          withdrawal_address: address,
          transfer_uuids: JSON.stringify(data.transfer_uuids),
          payment_uuids: JSON.stringify(data.payment_uuids),
          quote_timestamp: data.timestamp,
          quote_signature: signature,
          quote_data: serializeWithdrawal(data),
          saito_tx_sig: tx.signature,
          saito_tx: stored || '',
          created_at: now
        },
        pairs
      );
    } catch (err) {
      const prior = await this.mod.database.loadWithdrawalByTransaction(tx.signature);
      if (prior) {
        return this.resumeWithdrawal(prior, tx);
      }
      const reused = await this.mod.database.loadWithdrawalByRequest(data.timestamp);
      if (reused) {
        return { err: 'That withdrawal quote was already used.' };
      }
      return { err: err?.message || 'The withdrawal could not be reserved.' };
    }

    if (!created) {
      return { err: 'The withdrawal could not be reserved.' };
    }
    const row = await this.mod.database.loadWithdrawalByRequest(data.timestamp);
    if (!row) {
      return { err: 'The withdrawal could not be reserved.' };
    }
    return this.forwardWithdrawal(row.id, tx);
  }

  async resumeWithdrawal(row, tx) {
    if (row.status === 'submitted') {
      return {
        status: 'submitted',
        message:
          'Withdrawal request submitted to the treasury. The external cryptocurrency has not been sent.',
        id: row.id
      };
    }
    if (row.status === 'accepted' || row.status === 'forward_failed') {
      return this.forwardWithdrawal(row.id, tx);
    }
    return {
      status: row.status,
      message:
        'Withdrawal request accepted by the Store. The external cryptocurrency has not been sent.',
      id: row.id,
      err: row.last_error || ''
    };
  }

  async forwardWithdrawal(id, tx) {
    const row = await this.mod.database.loadWithdrawal(id);
    if (!row) {
      return { err: 'The withdrawal request was not found.' };
    }
    if (row.status === 'submitted') {
      return {
        status: 'submitted',
        message:
          'Withdrawal request submitted to the treasury. The external cryptocurrency has not been sent.',
        id: row.id
      };
    }
    const treasury = row.treasury_publickey;
    let result;
    if (treasury === this.mod.publicKey) {
      const mixin = this.app.modules?.returnModule?.('Mixin');
      if (!mixin?.receiveStoreWithdrawal) {
        result = { err: 'The local Mixin module is not available.' };
      } else {
        result = await mixin.receiveStoreWithdrawal(tx, { publicKey: this.mod.publicKey });
      }
    } else if (
      (this.app.network?.peers || []).some((peer) => String(peer?.publicKey || '') === treasury) &&
      this.app.network?.sendRequestAsTransaction
    ) {
      result = await new Promise((resolve) => {
        this.app.network.sendRequestAsTransaction(
          EMBEDDED_WITHDRAWAL_REQUEST,
          {
            module: 'Mixin',
            transaction: row.saito_tx || ''
          },
          (response) => resolve(response || { err: 'The treasury did not accept the withdrawal.' }),
          treasury
        );
      });
    } else {
      result = { err: 'The treasury is not connected.' };
    }

    const now = Date.now();
    if (result?.err || !result?.transfer_id) {
      const error = result?.err || 'The treasury did not record the withdrawal.';
      await this.mod.database.updateWithdrawal({
        id,
        status: 'forward_failed',
        last_error: error,
        updated_at: now
      });
      return {
        status: 'forward_failed',
        err: error,
        message: 'The Store accepted the withdrawal, but it was not submitted to the treasury.',
        id
      };
    }
    const updated = await this.mod.database.updateWithdrawal({
      id,
      status: 'submitted',
      mixin_transfer_id: result.transfer_id,
      updated_at: now
    });
    if (Number(updated?.changes || 0) === 1) {
      const message = tx?.returnMessage?.() || {};
      sendWithdrawalNotices(this.app, {
        ticker: row.ticker,
        publicKey: row.requester_publickey,
        address: row.withdrawal_address,
        amount: row.withdrawal_amount,
        email: normalizeWithdrawalEmail(message.email),
        requestedAt: row.created_at || now
      });
    }
    return {
      status: 'submitted',
      message:
        'Withdrawal request submitted to the treasury. The external cryptocurrency has not been sent.',
      id,
      transfer_id: result.transfer_id
    };
  }
}

module.exports = Withdrawals;
module.exports.quote = {
  QUOTE_TTL_MS: WITHDRAWAL_TTL_MS,
  canonicalJson: serializeWithdrawal,
  quoteIsExpired,
  verifyQuote
};
module.exports.EMBEDDED_WITHDRAWAL_REQUEST = EMBEDDED_WITHDRAWAL_REQUEST;
