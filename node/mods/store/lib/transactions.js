const Slip = require('../../../lib/saito/slip').default;
const Transaction = require('../../../lib/saito/transaction').default;
const SaitoNFT = require('../../../lib/saito/ui/saito-nft/saito-nft');
const { SlipType } = require('saito-js/lib/slip');
const { TransactionType } = require('saito-js/lib/transaction');
const {
  createListingScript,
  createPurchaseScript,
  signAccessScriptWitness
} = require('./scripting');
const { listingDescriptionForNft, normalizeOffset, normalizePageSize } = require('./categories');
const {
  slipPublicKey,
  paymentInputFromOrder,
  listingInputSlipJsonFromRecord,
  listingTxmsg,
  listRustP2shInputIndexes
} = require('./helpers');
const Withdrawals = require('./withdrawals');

function verifyTransactionSender(app, tx) {
  try {
    const signer = String(tx?.from?.[0]?.publicKey || '').trim();
    if (
      !signer ||
      !tx?.signature ||
      typeof app?.crypto?.fromBase58 !== 'function' ||
      typeof tx.getHashForSignature !== 'function'
    ) {
      return '';
    }
    if (typeof tx.generateHashForSignature === 'function') {
      tx.generateHashForSignature();
    }
    const hash = Buffer.from(tx.getHashForSignature() || []);
    const signature = Buffer.from(String(tx.signature), 'hex');
    const publicKey = Buffer.from(app.crypto.fromBase58(signer), 'hex');
    if (hash.length !== 32 || signature.length !== 64 || publicKey.length !== 33) {
      return '';
    }
    if (app.core.crypto.verifySignature(hash, signature.toString('hex'), signer) !== true) {
      return '';
    }
    if (typeof tx.isFrom === 'function' && tx.isFrom(signer) !== true) {
      return '';
    }
    return signer;
  } catch (err) {
    return '';
  }
}

function requestData(tx) {
  const txmsg = typeof tx?.returnMessage === 'function' ? tx.returnMessage() : tx?.msg;
  if (txmsg?.data && typeof txmsg.data === 'object' && !Array.isArray(txmsg.data)) {
    return txmsg.data;
  }
  return txmsg && typeof txmsg === 'object' && !Array.isArray(txmsg) ? txmsg : {};
}

function partitionCustodyDeposit(row_custody, take_qty, row_qty) {
  const buyer = row_qty > 0 ? (row_custody * BigInt(take_qty)) / BigInt(row_qty) : 0n;
  return { buyer, remaining: row_custody - buyer };
}

function p2shPaymentRecipient(app, p2sh_address, context) {
  const recipient = slipPublicKey(app, p2sh_address) || p2sh_address;
  if (
    !recipient ||
    (recipient === p2sh_address && p2sh_address?.length === 66 && p2sh_address?.startsWith('00'))
  ) {
    const log = context === 'createPurchaseAssetTransaction' ? console.error : console.log;
    log(`Store: ${context} slipPublicKey failed`, p2sh_address, recipient);
    throw new Error('invalid recipient public key');
  }
  return recipient;
}

function wantsSignedMerchantLoad(data = {}) {
  const include = data.include;
  if (include == null || include === '') {
    return false;
  }
  const values = Array.isArray(include) ? include : String(include).split(',');
  return values.map((value) => String(value || '').trim().toLowerCase()).includes('dashboard');
}

function wantsSignedListingsLoad(data = {}) {
  return (
    data.include_spend === true ||
    data.include_spend === 1 ||
    data.include_spend === '1'
  );
}

function wantsPrivateSoldListings(data = {}) {
  return String(data.status || '').toLowerCase() === 'sold';
}

module.exports = {
  async createListAssetTransaction(nft, listing = {}) {
    if (!nft?.tx && typeof nft?.fetchTransaction === 'function') {
      await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
          if (!settled) {
            settled = true;
            resolve();
          }
        };
        nft.fetchTransaction(finish);
        setTimeout(finish, 8000);
      });
    }

    if (!nft?.tx) {
      throw new Error('NFT transaction is missing — cannot list without original NFT data');
    }

    if (!nft.txmsg && typeof nft.buildNFTData === 'function') {
      nft.buildNFTData(nft.tx);
    }

    if (!nft.txmsg) {
      throw new Error('NFT transaction message is missing — cannot list without original NFT data');
    }

    const script_info = createListingScript(this.app, {
      seller_publickey: await this.app.wallet.getPublicKey(),
      store_publickey: this.store_public_key
    });

    const txmsg = JSON.parse(JSON.stringify(nft.txmsg));
    delete txmsg.request;
    delete txmsg.access_script;
    delete txmsg.access_hash;
    delete txmsg.p2sh_address;
    delete txmsg.access_scripts;
    delete txmsg.fulfill_sale;
    delete txmsg.listing_signature;
    delete txmsg.listing;
    txmsg.module = 'Store';
    txmsg.request = 'list-asset';
    txmsg.access_script = script_info.access_script;
    txmsg.access_hash = script_info.access_hash;
    txmsg.p2sh_address = script_info.p2sh_address;
    const listing_for_tx = {
      ...listing,
      description: listingDescriptionForNft(this.app, nft, listing)
    };
    txmsg.listing = listing_for_tx;

    const slip_public_key = p2shPaymentRecipient(
      this.app,
      script_info.p2sh_address,
      'createListAssetTransaction'
    );
    let newtx = await this.app.wallet.createNFTTransaction(
      nft,
      slip_public_key,
      listing.quantity_total ?? nft.amount,
      BigInt(0),
      BigInt(0),
      txmsg
    );
    newtx.msg = newtx.msg || {};
    newtx.msg.module = 'Store';
    newtx.msg.request = 'list-asset';
    newtx.msg.access_script = script_info.access_script;
    newtx.msg.access_hash = script_info.access_hash;
    newtx.msg.p2sh_address = script_info.p2sh_address;
    newtx.msg.listing = listing_for_tx;
    delete newtx.msg.access_scripts;
    delete newtx.msg.fulfill_sale;
    delete newtx.msg.listing_signature;

    const is_store_rental =
      (typeof nft.returnType === 'function' && nft.returnType() === 'store-nft-rental') ||
      String(listing?.listing_mode || '').toLowerCase() === 'rent';
    if (is_store_rental) {
      nft.nft_type = 'store-nft-rental';
    }
    const listing_transfer_data = is_store_rental ? { delegated: true } : {};
    newtx = await nft.modifyBeforeSend(newtx, this.store_public_key, listing_transfer_data);
    if (!newtx) {
      throw new Error('NFT transfer blocked before list-asset broadcast');
    }
    newtx.msg = newtx.msg || {};
    newtx.msg.module = 'Store';
    newtx.msg.request = 'list-asset';
    newtx.msg.access_script = script_info.access_script;
    newtx.msg.access_hash = script_info.access_hash;
    newtx.msg.p2sh_address = script_info.p2sh_address;
    newtx.msg.listing = listing_for_tx;
    delete newtx.msg.access_scripts;
    delete newtx.msg.fulfill_sale;
    delete newtx.msg.listing_signature;

    await newtx.sign();

    console.log('Store: createListAssetTransaction complete', newtx.signature);
    return newtx;
  },

  async receiveListAssetTransaction(blk, tx) {
    return this.listings.listAsset(blk, tx);
  },

  async receiveATRListAssetTransaction(blk, atr_tx) {
    return this.listings.listAsset(blk, atr_tx);
  },

  attachFulfillmentTxmsg(fulfillment_tx, order_row, listing_rows = [], listing_tx = null) {
    if (!fulfillment_tx || !order_row || !listing_rows.length || !listing_tx) {
      throw new Error('fulfillment transaction, order, listing rows, and listing tx are required');
    }

    const primary_listing_row = listing_rows[0];
    const listing_txmsg = listingTxmsg(listing_tx);
    const buyer = order_row.buyer || '';
    const buy_qty = Number(order_row.quantity) || 1;
    const unit_price = Number(order_row.price ?? primary_listing_row.price ?? 0);

    let relist_listing_row = primary_listing_row;
    let relist_remainder = 0;
    for (const listing_row of listing_rows) {
      const row_qty = Number(listing_row.quantity ?? 1);
      const take_qty = Number(listing_row.take_qty ?? row_qty);
      const remainder = row_qty - take_qty;
      if (remainder > 0) {
        relist_listing_row = listing_row;
        relist_remainder = remainder;
        break;
      }
    }

    const pay_descriptor =
      relist_listing_row.p2sh_address || primary_listing_row.p2sh_address || '';
    const base_listing = listing_txmsg.listing || {
      nft_id: primary_listing_row.nft_id,
      price: String(this.app.wallet.convertNolanToSaito(BigInt(unit_price)) ?? unit_price),
      denomination: 'SAITO',
      pay_descriptor
    };

    const existing_access_scripts = Array.isArray(fulfillment_tx.msg?.access_scripts)
      ? fulfillment_tx.msg.access_scripts
      : null;

    fulfillment_tx.msg = {
      ...JSON.parse(JSON.stringify(listing_txmsg || {})),
      ...(fulfillment_tx.msg || {})
    };
    fulfillment_tx.msg.module = 'Store';
    fulfillment_tx.msg.request = 'list-asset';
    fulfillment_tx.msg.fulfill_sale = {
      sale_signature: order_row.order_tx_sig || order_row.signature,
      prior_inventory: primary_listing_row.signature,
      listing_signatures: listing_rows.map((row) => row.signature).filter(Boolean),
      buyer,
      quantity: buy_qty,
      seller: relist_listing_row.seller || primary_listing_row.seller || ''
    };

    if (relist_remainder > 0) {
      fulfillment_tx.msg.access_script = relist_listing_row.access_script || '';
      fulfillment_tx.msg.access_hash = relist_listing_row.access_hash || '';
      fulfillment_tx.msg.p2sh_address = relist_listing_row.p2sh_address || '';
      fulfillment_tx.msg.listing = {
        ...base_listing,
        nft_id: primary_listing_row.nft_id || base_listing.nft_id,
        denomination: base_listing.denomination || 'SAITO',
        pay_descriptor,
        nft_amount: relist_remainder,
        quantity: relist_remainder
      };
    } else {
      fulfillment_tx.msg.access_script = primary_listing_row.access_script || '';
      fulfillment_tx.msg.access_hash = primary_listing_row.access_hash || '';
      fulfillment_tx.msg.p2sh_address = primary_listing_row.p2sh_address || '';
      fulfillment_tx.msg.listing = {
        ...base_listing,
        nft_id: primary_listing_row.nft_id || base_listing.nft_id,
        denomination: base_listing.denomination || 'SAITO',
        pay_descriptor: primary_listing_row.p2sh_address || pay_descriptor,
        nft_amount: 0,
        quantity: 0
      };
    }

    if (existing_access_scripts) {
      fulfillment_tx.msg.access_scripts = existing_access_scripts;
    }

    return fulfillment_tx;
  },

  async createFulfillmentTransaction(order_row, listing_rows = [], listing_tx = null) {
    if (!order_row) {
      throw new Error('order_row is required');
    }
    if (!listing_rows.length) {
      throw new Error('listing rows are required');
    }

    const buyer = order_row.buyer || '';
    const buy_qty = Number(order_row.quantity) || 1;
    const allocated_total = listing_rows.reduce(
      (sum, row) => sum + Number(row.take_qty ?? row.quantity ?? 0),
      0
    );
    if (buy_qty <= 0 || allocated_total !== buy_qty) {
      throw new Error('invalid fulfillment quantity');
    }

    const primary_listing_row = listing_rows[0];
    const buyer_template_json = listingInputSlipJsonFromRecord(primary_listing_row);
    if (!buyer_template_json) {
      throw new Error('listing utxo slips not available');
    }

    const payment_input = paymentInputFromOrder(order_row);
    if (!payment_input) {
      throw new Error('payment utxo slip not available');
    }

    const payment_access_script = order_row.access_script || '';
    if (!payment_access_script) {
      throw new Error('payment access script not available on order');
    }

    const payment_utxo_key = String(payment_input.utxoKey || '');
    if (!payment_utxo_key) {
      throw new Error('P2SH input is missing utxoset key');
    }

    const access_script_jobs = [];
    const fulfillment_tx = new Transaction();
    fulfillment_tx.timestamp = Date.now();
    fulfillment_tx.type = TransactionType.Bound;
    fulfillment_tx.msg = {};

    fulfillment_tx.addFromSlip(payment_input);
    access_script_jobs.push({
      access_script: payment_access_script,
      message: payment_utxo_key,
      role: 'payment'
    });

    const partial_relists = [];

    for (const listing_row of listing_rows) {
      const take_qty = Number(listing_row.take_qty ?? listing_row.quantity ?? 0);
      const row_qty = Number(listing_row.quantity ?? 1);
      const listing_access_script = listing_row.access_script || '';

      if (!listing_access_script) {
        throw new Error('listing access script not available');
      }

      if (take_qty <= 0 || take_qty > row_qty) {
        throw new Error('invalid fulfillment quantity');
      }

      const row_triple_json = listingInputSlipJsonFromRecord(listing_row);
      if (!row_triple_json) {
        throw new Error('listing utxo slips not available');
      }

      const listing_p2sh_public_key =
        slipPublicKey(this.app, listing_row.p2sh_address) || listing_row.p2sh_address;

      for (let j = 0; j < row_triple_json.length; j++) {
        const slip_json = row_triple_json[j];
        const listing_utxo_key = String(slip_json?.utxoKey || '');
        const listing_input = new Slip(undefined, slip_json);
        const is_custody = j === 1;

        if (is_custody && !listing_utxo_key) {
          throw new Error('P2SH input is missing utxoset key');
        }

        fulfillment_tx.addFromSlip(listing_input);

        if (is_custody) {
          access_script_jobs.push({
            access_script: listing_access_script,
            message: listing_utxo_key,
            role: `listing-custody-${listing_row.signature || listing_rows.indexOf(listing_row)}`
          });
        }
      }

      const remainder = row_qty - take_qty;
      if (remainder > 0) {
        if (partial_relists.length) {
          throw new Error('multiple partial listing consumptions are not supported');
        }
        partial_relists.push({
          listing_row,
          row_triple_json,
          listing_p2sh_public_key,
          remainder
        });
      }
    }

    let buyer_custody_total = 0n;
    for (const listing_row of listing_rows) {
      const take_qty = Number(listing_row.take_qty ?? listing_row.quantity ?? 0);
      const row_qty = Number(listing_row.quantity ?? 1);
      const row_triple_json = listingInputSlipJsonFromRecord(listing_row);
      if (!row_triple_json || row_qty <= 0 || take_qty <= 0) {
        continue;
      }
      const row_custody = BigInt(row_triple_json[1]?.amount ?? 0);
      const { buyer } = partitionCustodyDeposit(row_custody, take_qty, row_qty);
      buyer_custody_total += buyer;
    }

    {
      const buyer_out1 = new Slip(undefined, buyer_template_json[0]);
      buyer_out1.amount = BigInt(buy_qty);
      fulfillment_tx.addToSlip(buyer_out1);
    }
    {
      const buyer_out2 = new Slip(undefined, buyer_template_json[1]);
      buyer_out2.publicKey = buyer;
      buyer_out2.amount = buyer_custody_total;
      fulfillment_tx.addToSlip(buyer_out2);
    }
    {
      const buyer_out3 = new Slip(undefined, buyer_template_json[2]);
      fulfillment_tx.addToSlip(buyer_out3);
    }

    for (const relist of partial_relists) {
      {
        const relist_out1 = new Slip(undefined, relist.row_triple_json[0]);
        relist_out1.amount = BigInt(relist.remainder);
        fulfillment_tx.addToSlip(relist_out1);
      }
      {
        const relist_out2 = new Slip(undefined, relist.row_triple_json[1]);
        relist_out2.publicKey = relist.listing_p2sh_public_key;
        const row_custody = BigInt(relist.row_triple_json[1]?.amount ?? 0);
        const row_qty = Number(relist.listing_row.quantity ?? 1);
        const take_qty = row_qty - relist.remainder;
        const { remaining } = partitionCustodyDeposit(row_custody, take_qty, row_qty);
        relist_out2.amount = remaining;
        fulfillment_tx.addToSlip(relist_out2);
      }
      {
        const relist_out3 = new Slip(undefined, relist.row_triple_json[2]);
        fulfillment_tx.addToSlip(relist_out3);
      }
    }

    const unit_price = BigInt(order_row.price ?? primary_listing_row.price ?? 0);
    const web3_ticker = String(primary_listing_row.web3_ticker || '').trim().toUpperCase();
    const web3_sale = web3_ticker !== '' && web3_ticker !== 'SAITO';
    const seller_amounts = new Map();
    if (web3_sale) {
      const paid = BigInt(order_row.payment_amount ?? 0);
      const fee_nolan = BigInt(this.app.wallet.convertSaitoToNolan(this.fee || 0) ?? 0);
      const net = paid > fee_nolan ? paid - fee_nolan : 0n;
      const shares = [];
      let total_take = 0;
      for (const listing_row of listing_rows) {
        const seller = listing_row.seller || '';
        const take_qty = Number(listing_row.take_qty ?? listing_row.quantity ?? 0);
        if (!seller || take_qty <= 0) {
          continue;
        }
        shares.push({ seller, take_qty });
        total_take += take_qty;
      }
      let assigned = 0n;
      shares.forEach((share, index) => {
        const amount =
          index === shares.length - 1 || total_take <= 0
            ? net - assigned
            : (net * BigInt(share.take_qty)) / BigInt(total_take);
        assigned += amount;
        const prior = seller_amounts.get(share.seller) || 0n;
        seller_amounts.set(share.seller, prior + amount);
      });
    } else {
      for (const listing_row of listing_rows) {
        const seller = listing_row.seller || '';
        if (!seller) {
          continue;
        }
        const take_qty = Number(listing_row.take_qty ?? listing_row.quantity ?? 0);
        const prior = seller_amounts.get(seller) || 0n;
        seller_amounts.set(seller, prior + unit_price * BigInt(take_qty));
      }
    }
    for (const [seller, amount] of seller_amounts.entries()) {
      if (amount <= 0n) {
        continue;
      }
      const seller_slip = new Slip();
      seller_slip.publicKey = seller;
      seller_slip.amount = amount;
      seller_slip.type = SlipType.Normal;
      fulfillment_tx.addToSlip(seller_slip);
    }

    const outputs = fulfillment_tx.to || [];
    for (let i = 0; i < outputs.length; i++) {
      outputs[i].index = i;
    }

    const auth_parts = [];
    for (let i = 0; i < outputs.length; i++) {
      const slip = outputs[i];
      const pk_b58 = String(slip?.publicKey || '');
      if (!pk_b58) {
        throw new Error('fulfillment output is missing a public key');
      }
      const pk_bytes = Buffer.from(this.app.crypto.fromBase58(pk_b58), 'hex');
      const amount_buf = Buffer.alloc(8);
      amount_buf.writeBigUInt64BE(BigInt(slip?.amount ?? 0));
      auth_parts.push(pk_bytes);
      auth_parts.push(amount_buf);
      auth_parts.push(Buffer.from([Number(slip.index) & 0xff]));
      auth_parts.push(Buffer.from([Number(slip.type ?? 0) & 0xff]));
    }
    const p2sh_auth_hash = String(this.app.crypto.hash(Buffer.concat(auth_parts)));

    const access_scripts = [];
    for (const job of access_script_jobs) {
      const auth_message = `${job.message}|${p2sh_auth_hash}`;
      access_scripts.push(
        await signAccessScriptWitness(this.app, job.access_script, auth_message)
      );
    }

    fulfillment_tx.msg.access_scripts = access_scripts;

    const p2sh_indexes = listRustP2shInputIndexes(this.app, fulfillment_tx);
    if (access_scripts.length !== p2sh_indexes.length) {
      throw new Error(
        `access script count ${access_scripts.length} does not match P2SH input count ${p2sh_indexes.length}`
      );
    }

    if (listing_tx) {
      this.attachFulfillmentTxmsg(fulfillment_tx, order_row, listing_rows, listing_tx);
    }

    if (listing_tx) {
      const listing_txmsg = listingTxmsg(listing_tx);
      const rental_nft = new SaitoNFT(this.app, this, listing_tx, null);
      const is_store_rental =
        (typeof rental_nft.returnType === 'function' &&
          rental_nft.returnType() === 'store-nft-rental') ||
        String(listing_txmsg?.listing?.listing_mode || '').toLowerCase() === 'rent';
      if (is_store_rental) {
        rental_nft.nft_type = 'store-nft-rental';
        const buyer = String(order_row?.buyer || '').trim();
        const mutated = await rental_nft.modifyBeforeSend(fulfillment_tx, buyer);
        if (!mutated) {
          throw new Error('store-nft-rental fulfillment transfer hop blocked');
        }
      }
    }

    await fulfillment_tx.sign();
    return fulfillment_tx;
  },

  async receiveFulfillmentTransaction(blk, tx) {
    return this.orders.confirmOrder(blk, tx);
  },

  async createDelistAssetTransaction(listing_row, listing_tx = null) {
    if (!listing_row?.signature) {
      throw new Error('listing row is required');
    }

    const seller =
      String(listing_row.seller || '').trim() || (await this.app.wallet.getPublicKey());
    const my_key = await this.app.wallet.getPublicKey();
    if (!seller || seller !== my_key) {
      throw new Error('only the listing seller can delist');
    }

    const row_qty = Number(listing_row.quantity ?? 1);
    if (row_qty <= 0) {
      throw new Error('invalid listing quantity');
    }

    const listing_access_script = listing_row.access_script || '';
    if (!listing_access_script) {
      throw new Error('listing access script not available');
    }

    const row_triple_json = listingInputSlipJsonFromRecord(listing_row);
    if (!row_triple_json) {
      throw new Error('listing utxo slips not available');
    }

    const custody_utxo_key = String(row_triple_json[1]?.utxoKey || '');
    if (!custody_utxo_key) {
      throw new Error('P2SH input is missing utxoset key');
    }

    const delist_tx = new Transaction();
    delist_tx.timestamp = Date.now();
    delist_tx.type = TransactionType.Bound;
    delist_tx.msg = {};

    for (let j = 0; j < row_triple_json.length; j++) {
      delist_tx.addFromSlip(new Slip(undefined, row_triple_json[j]));
    }

    {
      const out1 = new Slip(undefined, row_triple_json[0]);
      out1.amount = BigInt(row_triple_json[0]?.amount ?? row_qty);
      delist_tx.addToSlip(out1);
    }
    {
      const out2 = new Slip(undefined, row_triple_json[1]);
      out2.publicKey = seller;
      out2.amount = BigInt(row_triple_json[1]?.amount ?? 0);
      delist_tx.addToSlip(out2);
    }
    {
      delist_tx.addToSlip(new Slip(undefined, row_triple_json[2]));
    }

    const outputs = delist_tx.to || [];
    for (let i = 0; i < outputs.length; i++) {
      outputs[i].index = i;
    }

    const auth_parts = [];
    for (let i = 0; i < outputs.length; i++) {
      const slip = outputs[i];
      const pk_b58 = String(slip?.publicKey || '');
      if (!pk_b58) {
        throw new Error('delist output is missing a public key');
      }
      const pk_bytes = Buffer.from(this.app.crypto.fromBase58(pk_b58), 'hex');
      const amount_buf = Buffer.alloc(8);
      amount_buf.writeBigUInt64BE(BigInt(slip?.amount ?? 0));
      auth_parts.push(pk_bytes);
      auth_parts.push(amount_buf);
      auth_parts.push(Buffer.from([Number(slip.index) & 0xff]));
      auth_parts.push(Buffer.from([Number(slip.type ?? 0) & 0xff]));
    }
    const p2sh_auth_hash = String(this.app.crypto.hash(Buffer.concat(auth_parts)));
    const auth_message = `${custody_utxo_key}|${p2sh_auth_hash}`;

    const access_scripts = [
      await signAccessScriptWitness(this.app, listing_access_script, auth_message)
    ];

    const p2sh_indexes = listRustP2shInputIndexes(this.app, delist_tx);
    if (access_scripts.length !== p2sh_indexes.length) {
      throw new Error(
        `access script count ${access_scripts.length} does not match P2SH input count ${p2sh_indexes.length}`
      );
    }

    const listing_txmsg = listing_tx ? listingTxmsg(listing_tx) : {};
    const nft_msg = JSON.parse(JSON.stringify(listing_txmsg || {}));
    delete nft_msg.request;
    delete nft_msg.access_scripts;
    delete nft_msg.fulfill_sale;
    delete nft_msg.listing_signature;

    delist_tx.msg = {
      ...nft_msg,
      module: 'Store',
      request: 'delist-asset',
      listing_signature: listing_row.signature,
      seller,
      nft_id: listing_row.nft_id || nft_msg.nft_id || nft_msg.listing?.nft_id || '',
      quantity: row_qty,
      access_script: listing_access_script,
      access_hash: listing_row.access_hash || '',
      p2sh_address: listing_row.p2sh_address || '',
      access_scripts
    };

    if (listing_tx) {
      const rental_nft = new SaitoNFT(this.app, this, listing_tx, null);
      const is_store_rental =
        (typeof rental_nft.returnType === 'function' &&
          rental_nft.returnType() === 'store-nft-rental') ||
        String(listing_txmsg?.listing?.listing_mode || '').toLowerCase() === 'rent';
      if (is_store_rental) {
        rental_nft.nft_type = 'store-nft-rental';
        const mutated = await rental_nft.modifyBeforeSend(delist_tx, seller);
        if (!mutated) {
          throw new Error('store-nft-rental delist transfer hop blocked');
        }
        delist_tx.msg = delist_tx.msg || {};
        delist_tx.msg.module = 'Store';
        delist_tx.msg.request = 'delist-asset';
        delist_tx.msg.listing_signature = listing_row.signature;
        delist_tx.msg.seller = seller;
        delist_tx.msg.nft_id =
          listing_row.nft_id || delist_tx.msg.nft_id || delist_tx.msg.listing?.nft_id || '';
        delist_tx.msg.quantity = row_qty;
        delist_tx.msg.access_script = listing_access_script;
        delist_tx.msg.access_hash = listing_row.access_hash || '';
        delist_tx.msg.p2sh_address = listing_row.p2sh_address || '';
        delist_tx.msg.access_scripts = access_scripts;
      }
    }

    await delist_tx.sign();
    return delist_tx;
  },

  async receiveDelistAssetTransaction(blk, tx) {
    return this.listings.delistAsset(blk, tx);
  },

  async createPurchaseAssetTransaction(summary, sale = {}, nolan_to_send = 0n) {
    if (!this.store_public_key) {
      throw new Error('Store public key is not configured');
    }

    if (!summary?.nft_id) {
      throw new Error('Listing nft_id is required for purchase');
    }

    const web3_ticker = String(summary.web3_ticker || '').trim().toUpperCase();
    const web3_amount = String(summary.web3_amount || '').trim();
    const web3_sale = web3_ticker !== '' && web3_ticker !== 'SAITO';
    const bucket_price = Number(summary.price ?? 0);
    if (web3_sale) {
      if (!(Number(web3_amount) > 0)) {
        throw new Error('Web3 price is required for purchase');
      }
    } else if (!Number.isFinite(bucket_price) || bucket_price <= 0) {
      throw new Error('Listing price is required for purchase');
    }

    const buyer_publickey = await this.app.wallet.getPublicKey();

    const script_info = createPurchaseScript(this.app, {
      buyer_publickey,
      store_publickey: this.store_public_key
    });
    const payment_recipient = p2shPaymentRecipient(
      this.app,
      script_info.p2sh_address,
      'createPurchaseAssetTransaction'
    );

    const unfunded = web3_sale || sale.unfunded === true;
    const newtx = unfunded
      ? await this.app.wallet.createUnsignedTransactionWithDefaultFee(payment_recipient, 0n, 0n)
      : await this.app.wallet.createUnsignedTransactionWithDefaultFee(
          payment_recipient,
          nolan_to_send
        );

    newtx.msg = {
      module: 'Store',
      request: 'purchase-asset',
      buyer: buyer_publickey,
      refund: buyer_publickey,
      nft_id: summary.nft_id,
      quantity: Number(sale.quantity) || 1,
      price: web3_sale ? '0' : String(sale.price),
      fee: String(sale.fee),
      access_script: script_info.access_script,
      access_hash: script_info.access_hash,
      p2sh_address: script_info.p2sh_address
    };
    if (web3_sale) {
      newtx.msg.web3_ticker = web3_ticker;
      newtx.msg.web3_amount = web3_amount;
    }

    const note = String(sale.note || '').trim();
    if (note) {
      const seller_publickey = String(summary.seller || '').trim();
      if (!seller_publickey) {
        throw new Error('Seller public key is unavailable; cannot encrypt note');
      }
      const buyer_privatekey = await this.app.wallet.getPrivateKey();
      if (!buyer_privatekey) {
        throw new Error('Wallet private key is unavailable; cannot encrypt note');
      }
      const shared_secret = this.app.crypto.generateSharedSecret(
        buyer_privatekey,
        seller_publickey
      );
      const encrypted = this.app.crypto.encrypt(
        Buffer.from(shared_secret, 'hex'),
        Buffer.from(note, 'utf8')
      );
      const ciphertext = 'ST1:' + Buffer.from(encrypted).toString('base64');
      if (!ciphertext || typeof ciphertext !== 'string' || ciphertext === note) {
        throw new Error('Failed to encrypt note to seller');
      }
      newtx.msg.note = ciphertext;
    }

    await newtx.sign();
    return newtx;
  },

  async receivePurchaseAssetTransaction(blk, tx) {
    return this.orders.addOrder(blk, tx);
  },

  async createOrderRefundTransaction({
    order_row,
    refund_public_key = '',
    reason = 'unable-to-fulfill'
  } = {}) {
    const order = order_row;
    if (!order) {
      return null;
    }

    const payment_input = paymentInputFromOrder(order);
    if (!payment_input) {
      throw new Error('payment input not available');
    }

    const payment_access_script = order.access_script || '';
    if (!payment_access_script) {
      throw new Error('payment access script not available on order');
    }

    const refund_to = refund_public_key || order.buyer || '';
    if (!refund_to) {
      throw new Error('refund recipient not available');
    }

    const amount = BigInt(order.payment_amount ?? payment_input.amount ?? 0);
    if (amount <= 0n) {
      throw new Error('refund amount not available');
    }

    const tx = new Transaction();
    tx.timestamp = Date.now();

    tx.addFromSlip(payment_input);

    const refund_slip = new Slip();
    refund_slip.publicKey = refund_to;
    refund_slip.amount = amount;
    refund_slip.type = SlipType.Normal;
    tx.addToSlip(refund_slip);

    tx.msg = {
      module: 'Store',
      request: 'order-refund',
      type: 'order-refund',
      order_tx_sig: order.order_tx_sig || order.signature || '',
      buyer: order.buyer || '',
      refund: refund_to,
      reason,
      payment_tx_sig: order.payment_tx_sig || order.order_tx_sig || '',
      payment_output_index: Number(order.payment_output_index ?? 0),
      payment_amount: String(order.payment_amount ?? 0)
    };

    const refund_outputs = tx.to || [];
    for (let i = 0; i < refund_outputs.length; i++) {
      refund_outputs[i].index = i;
    }

    const refund_auth_parts = [];
    for (let i = 0; i < refund_outputs.length; i++) {
      const slip = refund_outputs[i];
      const pk_b58 = String(slip?.publicKey || '');
      if (!pk_b58) {
        throw new Error('refund output is missing a public key');
      }
      const pk_bytes = Buffer.from(this.app.crypto.fromBase58(pk_b58), 'hex');
      const amount_buf = Buffer.alloc(8);
      amount_buf.writeBigUInt64BE(BigInt(slip?.amount ?? 0));
      refund_auth_parts.push(pk_bytes);
      refund_auth_parts.push(amount_buf);
      refund_auth_parts.push(Buffer.from([Number(slip.index) & 0xff]));
      refund_auth_parts.push(Buffer.from([Number(slip.type ?? 0) & 0xff]));
    }
    const refund_p2sh_auth_hash = String(this.app.crypto.hash(Buffer.concat(refund_auth_parts)));

    const payment_utxo_key = String(payment_input.utxoKey || '');
    if (!payment_utxo_key) {
      throw new Error('P2SH input is missing utxoset key');
    }
    const refund_auth_message = `${payment_utxo_key}|${refund_p2sh_auth_hash}`;

    tx.msg.access_scripts = [
      await signAccessScriptWitness(this.app, payment_access_script, refund_auth_message)
    ];

    return tx;
  },

  async receiveOrderRefundTransaction(blk, tx) {
    return this.orders.receiveRefund(blk, tx);
  },

  async rebuildSummaryTable() {
    return this.listings.rebuildSummaryTable();
  },

  sendStorePeerRequest(request, data, callback, signed = false) {
    const peerKey = this.store_public_key;
    if (!peerKey || !this.app?.network?.sendRequestAsTransaction) {
      if (typeof callback === 'function') {
        callback({ err: 'Store peer unavailable' });
      }
      return null;
    }
    return this.app.network.sendRequestAsTransaction(request, data, callback, peerKey, signed);
  },

  requestStorePeer(request, data, signed = false) {
    return new Promise((resolve, reject) => {
      this.sendStorePeerRequest(request, data, (response) => resolve(response), signed);
    }).then((response) => {
      if (response?.err === 'Store peer unavailable') {
        throw new Error('Store peer unavailable');
      }
      return response;
    });
  },

  requestMerchant({ public_key = '', include = null, signed = false } = {}) {
    const data = {
      module: 'Store',
      public_key: String(public_key || '')
    };
    if (include != null) {
      data.include = include;
    }
    return this.requestStorePeer('store-load-merchant', data, signed || wantsSignedMerchantLoad(data));
  },

  async receiveLoadMerchantRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        const data = requestData(tx);
        const sender = wantsSignedMerchantLoad(data) ? verifyTransactionSender(this.app, tx) : '';
        if (wantsSignedMerchantLoad(data) && !sender) {
          mycallback({ err: 'Unauthorized' });
          return 1;
        }
        mycallback(await this.merchant.load(data, { sender }));
      } catch (err) {
        mycallback({ err: err?.message || 'Unable to load store' });
      }
      return 1;
    }
    return 0;
  },

  createUpdateStoreMerchantTransaction(fields = {}, scope = '', callback = null) {
    const data = { module: 'Store' };
    if (scope) {
      data.scope = scope;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'name')) {
      data.name = fields.name;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'description')) {
      data.description = fields.description;
    }
    if (fields.logo_unchanged) {
      data.logo_unchanged = 1;
    } else if (Object.prototype.hasOwnProperty.call(fields, 'logo')) {
      data.logo = fields.logo;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'style')) {
      data.style = fields.style;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'categories')) {
      data.categories = fields.categories;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'featured_name')) {
      const featured_name = String(fields.featured_name || '').trim();
      if (featured_name) {
        data.featured_name = featured_name;
      }
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'featured_visible')) {
      data.featured_visible =
        fields.featured_visible === false || fields.featured_visible === 0 ? 0 : 1;
    }
    if (Object.prototype.hasOwnProperty.call(fields, 'featured')) {
      data.featured = fields.featured;
    }
    const peerKey = this.store_public_key;
    if (!peerKey || !this.app?.network?.sendRequestAsTransaction) {
      if (typeof callback === 'function') {
        callback({ err: 'Store peer unavailable' });
      }
      return null;
    }
    return this.app.network.sendRequestAsTransaction(
      'store-update-merchant',
      data,
      callback,
      peerKey,
      true
    );
  },

  async receiveUpdateMerchantRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        const sender = verifyTransactionSender(this.app, tx);
        mycallback(await this.merchant.update(tx, requestData(tx), sender));
      } catch (err) {
        mycallback({ err: err?.message || 'Unable to update store' });
      }
      return 1;
    }
    return 0;
  },

  requestListingsPage({
    public_key = '',
    category = '',
    offset = 0,
    page_size = 24,
    status = 'active',
    featured = false,
    signature = '',
    nft_id = '',
    search_term = '',
    include_spend = false,
    sort = '',
    direction = '',
    signed = false
  } = {}) {
    const data = {
      module: 'Store',
      public_key: String(public_key || ''),
      category: String(category || ''),
      offset: normalizeOffset(offset),
      page_size: normalizePageSize(page_size),
      status: String(status || 'active').toLowerCase(),
      featured: featured ? 1 : 0
    };
    if (signature) {
      data.signature = String(signature);
    }
    if (nft_id) {
      data.nft_id = String(nft_id);
    }
    if (search_term) {
      data.search_term = String(search_term);
    }
    if (include_spend) {
      data.include_spend = 1;
    }
    if (sort) {
      data.sort = sort;
    }
    if (direction) {
      data.direction = direction;
    }
    return this.requestStorePeer(
      'store-load-listings',
      data,
      signed || wantsSignedListingsLoad(data) || wantsPrivateSoldListings(data)
    );
  },

  async receiveLoadListingsRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        const data = requestData(tx);
        const required = wantsSignedListingsLoad(data) || wantsPrivateSoldListings(data);
        const sender = verifyTransactionSender(this.app, tx);
        if (required && !sender) {
          mycallback({
            err: 'Unauthorized',
            listings: []
          });
          return 1;
        }
        const result = await this.listings.load(data, { sender });
        const include_spend =
          data.include_spend === true || data.include_spend === 1 || data.include_spend === '1';
        mycallback({
          ...result,
          listings: (result.listings || []).map((listing) => {
            const payload = {
              nft_id: listing.nft_id,
              seller: listing.seller,
              category: listing.category || '',
              title: listing.title,
              description: listing.description,
              listing_signature: listing.listing_signature || '',
              price: listing.price,
              web3_ticker: listing.web3_ticker || '',
              web3_amount: listing.web3_amount || '',
              quantity: listing.quantity,
              quantity_total: listing.quantity_total,
              quantity_available: listing.quantity_available,
              status: listing.status,
              created_at: listing.created_at,
              updated_at: listing.updated_at,
              subtitle: listing.subtitle,
              badge: listing.badge,
              note: listing.note || '',
              buyer: listing.buyer || '',
              quantity_sold: listing.quantity_sold || 0,
              sold_at: listing.sold_at || 0,
              approved: Number.isFinite(listing.approved) ? listing.approved : 0,
              risk: listing.risk || ''
            };
            if (include_spend) {
              Object.assign(payload, {
                signature: listing.signature || listing.listing_signature,
                nft_id: listing.nft_id,
                seller: listing.seller,
                quantity: listing.quantity_total ?? listing.quantity,
                price: listing.price,
                category: listing.category,
                access_script: listing.access_script,
                access_hash: listing.access_hash,
                p2sh_address: listing.p2sh_address,
                utxo_slip1: listing.utxo_slip1,
                utxo_slip2: listing.utxo_slip2,
                utxo_slip3: listing.utxo_slip3
              });
            }
            return payload;
          })
        });
      } catch (err) {
        mycallback({
          err: err?.message || 'Unable to load listings',
          listings: []
        });
      }
      return 1;
    }
    return 0;
  },

  requestModerateSubmit(signature = '') {
    return this.requestStorePeer(
      'store-moderate-submit',
      {
        module: 'Store',
        signature: String(signature || '').trim()
      },
      true
    );
  },

  async receiveModerateSubmitRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        const sender = verifyTransactionSender(this.app, tx);
        const data = requestData(tx);
        mycallback(await this.moderation.submit(data.signature, sender));
      } catch (err) {
        mycallback({ err: err?.message || 'Unable to submit listing' });
      }
      return 1;
    }
    return 0;
  },

  requestModerateListings({
    offset = 0,
    page_size = 24,
    sort = '',
    direction = '',
    moderation_only = false
  } = {}) {
    const data = {
      module: 'Store',
      offset: normalizeOffset(offset),
      page_size: normalizePageSize(page_size)
    };
    if (sort) {
      data.sort = sort;
    }
    if (direction) {
      data.direction = direction;
    }
    if (moderation_only) {
      data.moderation_only = 1;
    }
    return this.requestStorePeer('store-moderate-listings', data, true);
  },

  async receiveModerateListingsRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        const sender = verifyTransactionSender(this.app, tx);
        const moderator = Boolean(sender && this.moderation.isModerationAuthorized(tx));
        mycallback(await this.moderation.load(requestData(tx), { sender, moderator }));
      } catch (err) {
        mycallback({
          err: err?.message || 'Unable to load moderation queue',
          authorized: 0,
          pending: 0,
          listings: []
        });
      }
      return 1;
    }
    return 0;
  },

  requestModerateReview({ action = '', signatures = [], signature = '', market_category = '' } = {}) {
    const payload = {
      module: 'Store',
      action,
      signatures
    };
    if (signature) {
      payload.signature = signature;
    }
    if ((action === 'approve' || action === 'unapprove') && market_category) {
      payload.market_category = market_category;
    }
    return this.requestStorePeer('store-moderate-review', payload, true);
  },

  async receiveModerateReviewRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      if (!verifyTransactionSender(this.app, tx) || !this.moderation.isModerationAuthorized(tx)) {
        mycallback({
          err: 'Unauthorized access',
          authorized: 0,
          pending: 0,
          results: []
        });
        return 1;
      }
      mycallback(await this.moderation.review(requestData(tx)));
      return 1;
    }
    return 0;
  },

  requestStoreModerationState() {
    if (!this.app.BROWSER) {
      return;
    }
    this.requestModerateListings({ moderation_only: true })
      .then((response) => {
        this.applyStoreModerationResponse(response);
      })
      .catch(() => {});
  },

  requestProceeds() {
    return this.requestStorePeer('store-load-proceeds', { module: 'Store' }, true);
  },

  requestWithdrawals() {
    return this.requestStorePeer('store-load-withdrawals', { module: 'Store' }, true);
  },

  recordStoreView({ store_key = '', kind = '', target_id = '' } = {}) {
    return this.requestStorePeer(
      'store-record-view',
      {
        module: 'Store',
        store_key: String(store_key || ''),
        kind: String(kind || ''),
        target_id: String(target_id || '')
      },
      false
    );
  },

  requestAnalytics({
    public_key = '',
    start_day = '',
    end_day = '',
    category_id = '',
    product_id = ''
  } = {}) {
    return this.requestStorePeer(
      'store-load-analytics',
      {
        module: 'Store',
        public_key: String(public_key || ''),
        start_day: String(start_day || ''),
        end_day: String(end_day || ''),
        category_id: String(category_id || ''),
        product_id: String(product_id || '')
      },
      true
    );
  },

  async receiveRecordViewRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        mycallback(await this.analytics.recordView(requestData(tx)));
      } catch (err) {
        mycallback({ err: err?.message || 'Unable to record view' });
      }
      return 1;
    }
    return 0;
  },

  async receiveLoadAnalyticsRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      try {
        const data = requestData(tx);
        const sender = verifyTransactionSender(this.app, tx);
        if (!sender) {
          mycallback({ err: 'Unauthorized' });
          return 1;
        }
        const store_key = String(data.public_key ?? '');
        if (store_key === '') {
          if (typeof this.isStoreAdmin !== 'function' || !this.isStoreAdmin(tx)) {
            mycallback({ err: 'Unauthorized' });
            return 1;
          }
        } else if (sender !== store_key) {
          mycallback({ err: 'Unauthorized' });
          return 1;
        }
        mycallback(await this.analytics.loadForOwner(store_key, data));
      } catch (err) {
        mycallback({ err: err?.message || 'Unable to load analytics' });
      }
      return 1;
    }
    return 0;
  },

  async receiveProceedsRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      const sender = verifyTransactionSender(this.app, tx);
      if (!sender) {
        mycallback({ err: 'Unauthorized', pending: {}, eligible: {} });
        return 1;
      }
      mycallback(await this.withdrawals.loadProceeds(sender));
      return 1;
    }
    return 0;
  },

  async receiveWithdrawalsRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      const sender = verifyTransactionSender(this.app, tx);
      if (!sender) {
        mycallback({ err: 'Unauthorized', withdrawals: [], payments: [], received: {} });
        return 1;
      }
      mycallback(await this.withdrawals.loadMerchantHistory(sender));
      return 1;
    }
    return 0;
  },

  requestWithdrawalQuote({ ticker = '', withdrawal_address = '' } = {}) {
    return this.requestStorePeer(
      'store-withdrawal-quote',
      {
        module: 'Store',
        ticker,
        withdrawal_address
      },
      true
    );
  },

  async receiveWithdrawalQuoteRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      const seller = verifyTransactionSender(this.app, tx);
      const data = requestData(tx);
      const withdrawal = await this.withdrawals.createWithdrawal({
        seller,
        ticker: data.ticker,
        withdrawalAddress: data.withdrawal_address
      });
      mycallback(withdrawal);
      return 1;
    }
    return 0;
  },

  attachWithdrawalMessage(tx, withdrawal, email = '') {
    return this.withdrawals.attachWithdrawalMessage(tx, withdrawal, email);
  },

  requestWithdrawalRequest(serialized) {
    return this.requestStorePeer(
      'store-withdrawal-request',
      {
        module: 'Store',
        transaction: serialized
      },
      true
    );
  },

  async receiveWithdrawalRequest(tx, mycallback = null) {
    if (!this.app.BROWSER && mycallback != null) {
      mycallback(await this.withdrawals.submitWithdrawal(tx));
      return 1;
    }
    return 0;
  },

  async receiveStorePeerTransaction(tx, mycallback = null) {
    const txmsg = tx.returnMessage();
    const request = txmsg?.request;

    if (request === 'store-load-merchant') {
      return this.receiveLoadMerchantRequest(tx, mycallback);
    }
    if (request === 'store-update-merchant') {
      return this.receiveUpdateMerchantRequest(tx, mycallback);
    }
    if (request === 'store-load-listings') {
      return this.receiveLoadListingsRequest(tx, mycallback);
    }
    if (request === 'store-moderate-submit') {
      return this.receiveModerateSubmitRequest(tx, mycallback);
    }
    if (request === 'store-moderate-listings') {
      return this.receiveModerateListingsRequest(tx, mycallback);
    }
    if (request === 'store-moderate-review') {
      return this.receiveModerateReviewRequest(tx, mycallback);
    }
    if (request === 'store-load-proceeds') {
      return this.receiveProceedsRequest(tx, mycallback);
    }
    if (request === 'store-load-withdrawals') {
      return this.receiveWithdrawalsRequest(tx, mycallback);
    }
    if (request === 'store-withdrawal-quote') {
      return this.receiveWithdrawalQuoteRequest(tx, mycallback);
    }
    if (request === 'store-withdrawal-request') {
      return this.receiveWithdrawalRequest(tx, mycallback);
    }
    if (request === 'store-record-view') {
      return this.receiveRecordViewRequest(tx, mycallback);
    }
    if (request === 'store-load-analytics') {
      return this.receiveLoadAnalyticsRequest(tx, mycallback);
    }

    return 0;
  }
};

module.exports.quote = Withdrawals.quote;
module.exports.verifyTransactionSender = verifyTransactionSender;
