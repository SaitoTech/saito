const SaitoNFT = require('../../../lib/saito/ui/saito-nft/saito-nft');
const Transaction = require('../../../lib/saito/transaction').default;
const { executeListingScript } = require('./scripting');
const {
  transactionIndexInBlock,
  returnAmountPaidInPurchase,
  returnPaymentUtxoFromPurchase,
  serializeSlip,
  listingInputSlipJsonFromRecord
} = require('./helpers');
const ORDER_STATUS_PENDING = 'pending';
const ORDER_STATUS_UNCONFIRMED = 'unconfirmed';
const ORDER_STATUS_CONFIRMED = 'confirmed';
const ORDER_STATUS_UNFULFILLABLE = 'unfulfillable';

class Orders {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  async addOrder(blk, tx) {
    if (this.app.BROWSER) {
      return;
    }

    const txmsg = tx.returnMessage?.() || {};

    if (txmsg.module !== 'Store' || txmsg.request !== 'purchase-asset') {
      return;
    }

    const message_ticker = String(txmsg.web3_ticker || '').trim().toUpperCase();
    const web3_purchase = message_ticker !== '' && message_ticker !== 'SAITO';
    let web3_refund_recipient = '';
    if (web3_purchase) {
      for (const candidate of [txmsg.refund, txmsg.buyer]) {
        const key = String(candidate || '').trim();
        if (key && typeof this.app?.crypto?.isPublicKey === 'function' && this.app.crypto.isPublicKey(key)) {
          web3_refund_recipient = key;
          break;
        }
      }
      if (!web3_refund_recipient) {
        console.warn('Store: web3 purchase has no refund recipient');
        return;
      }
    }
    const buyer = web3_purchase ? web3_refund_recipient : txmsg.buyer || tx.from?.[0]?.publicKey;
    const nft_id = String(txmsg.nft_id || '').trim();
    const quantity = Number(txmsg.quantity) || 1;
    const unit_price = BigInt(this.app.wallet.convertSaitoToNolan(txmsg.price) ?? 0);
    const fee = BigInt(this.app.wallet.convertSaitoToNolan(txmsg.fee) ?? 0);
    const total = unit_price * BigInt(quantity) + fee;
    const received_block_id = Number(blk?.id ?? 0);
    const received_block_hash = String(blk?.hash ?? '');
    const received_transaction_id = transactionIndexInBlock(blk, tx);
    const refund_public_key = web3_purchase ? web3_refund_recipient : txmsg.refund || buyer;

    if (!buyer || !nft_id) {
      console.warn('Store: purchase missing buyer or nft_id');
      return;
    }

    if (!web3_purchase && unit_price <= 0n) {
      console.warn('Store: purchase invalid price');
      return;
    }

    const amount_paid = returnAmountPaidInPurchase(tx, txmsg, this.app);
    const payment_utxo = returnPaymentUtxoFromPurchase(tx, txmsg, this.app);
    let refund_order = null;
    if (payment_utxo) {
      if (web3_purchase && !buyer) {
        throw new Error('Store purchase refund recipient is missing');
      }
      const payment_slip = tx.to?.[payment_utxo.payment_output_index];
      let inbound_payment_uuid = '';
      let transfer_uuid = '';
      if (web3_purchase) {
        inbound_payment_uuid =
          typeof txmsg.inbound_payment_uuid === 'string' ? txmsg.inbound_payment_uuid.trim() : '';
        const rawTransfer = txmsg.transfer_uuid;
        if (typeof rawTransfer === 'number' && Number.isSafeInteger(rawTransfer) && rawTransfer > 0) {
          transfer_uuid = String(rawTransfer);
        } else if (typeof rawTransfer === 'string' && /^[1-9]\d*$/.test(rawTransfer.trim())) {
          const parsed = Number(rawTransfer.trim());
          transfer_uuid = Number.isSafeInteger(parsed) ? rawTransfer.trim() : '';
        }
      }
      refund_order = {
        order_tx_sig: tx.signature,
        signature: tx.signature,
        buyer,
        note: String(txmsg.note || ''),
        inbound_payment_uuid,
        transfer_uuid,
        payment_tx_sig: payment_utxo.payment_tx_sig,
        payment_output_index: payment_utxo.payment_output_index,
        payment_amount: Number(payment_utxo.payment_amount),
        utxo_slip: payment_slip ? serializeSlip(payment_slip) : '',
        access_hash: txmsg.access_hash || '',
        access_script: payment_utxo.access_script || txmsg.access_script || '',
        p2sh_address: payment_utxo.p2sh_address || txmsg.p2sh_address || '',
        block_id_received: received_block_id,
        block_hash_received: received_block_hash,
        transaction_id_received: received_transaction_id,
        longest_chain_received: 1,
        status: ORDER_STATUS_PENDING,
        attempts: 0
      };
    }

    const refund = async (reason) => {
      if (!refund_order) {
        console.error(
          'Store: refund requires manual investigation because the purchase has no payment output',
          {
            purchase_tx_sig: tx?.signature || '',
            block_hash: received_block_hash,
            reason
          }
        );
        return;
      }
      try {
        if (!this.app.BROWSER) {
          await this.issueRefund(refund_order, {
            refund_public_key,
            reason
          });
        }
      } catch (err) {
        console.warn('Store: purchase refund failed', reason, err?.message);
      }
    };

    if (web3_purchase) {
      const processor_key =
        typeof this.mod?.returnWeb3TreasuryPublicKey === 'function'
          ? String(this.mod.returnWeb3TreasuryPublicKey() || '').trim()
          : '';
      const processors = processor_key ? [processor_key] : [];
      let sender = '';
      for (const slip of tx?.from || []) {
        const key = String(slip?.publicKey || '').trim();
        if (key) {
          sender = key;
          break;
        }
      }
      if (!processors.includes(sender)) {
        console.warn('Store: web3 purchase is not from the authorized processor', {
          sender,
          authorized: processors
        });
        await refund('web3-purchase-unauthorized');
        return;
      }
    }

    if (web3_purchase) {
      if (amount_paid <= 0n || amount_paid < fee) {
        console.warn(`Store: web3 purchase underpaid. got=${amount_paid} fee=${fee}`);
        await refund('underpaid');
        return;
      }
    } else if (amount_paid < total) {
      console.warn(`Store: purchase underpaid. got=${amount_paid} need=${total}`);
      await refund('underpaid');
      return;
    }

    if (!payment_utxo) {
      console.warn('Store: purchase payment UTXO not found');
      return;
    }

    const summary = await this.mod.database.returnSummaryByBucket(nft_id, Number(unit_price));
    const available = summary
      ? await this.mod.database.sumListingQuantityForBucket(summary.nft_id, summary.price)
      : 0;

    if (!summary || available <= 0) {
      console.warn('Store: purchase summary inactive or missing', nft_id, unit_price.toString());
      await refund('listing-inactive');
      return;
    }

    if (web3_purchase) {
      const listing_ticker = String(summary.web3_ticker || '').trim().toUpperCase();
      const listing_amount = Number(summary.web3_amount);
      const message_amount = Number(txmsg.web3_amount);
      if (
        listing_ticker !== message_ticker ||
        !Number.isFinite(listing_amount) ||
        !Number.isFinite(message_amount) ||
        listing_amount !== message_amount
      ) {
        console.warn('Store: web3 purchase does not match the listing', {
          listing_ticker,
          message_ticker,
          listing_amount,
          message_amount
        });
        await refund('web3-listing-mismatch');
        return;
      }
    }

    if (available < quantity) {
      console.warn('Store: purchase insufficient available quantity', nft_id, unit_price.toString());
      await refund('insufficient-quantity');
      return;
    }

    const now = Date.now();

    try {
      const order = { ...refund_order };
      order.nft_id = summary.nft_id;
      order.price = Number(summary.price ?? 0);
      order.quantity = quantity;
      order.note = String(txmsg.note || '');
      order.created_at = now;
      order.updated_at = now;
      if (web3_purchase && (!order.inbound_payment_uuid || !order.transfer_uuid)) {
        console.warn('Store: web3 purchase is missing a valid inbound payment id or transfer id', {
          inbound_payment_uuid: txmsg.inbound_payment_uuid,
          transfer_uuid: txmsg.transfer_uuid
        });
      }
      if (!(await this.mod.database.insertOrder(order))) {
        console.log('Store: escrow payment already recorded', tx.signature);
        return;
      }
      console.log('Store: escrow payment recorded', tx.signature);
    } catch (err) {
      console.warn('Store: escrow payment record failed', err?.message);
      await refund('queue-failed');
    }
  }

  async confirmOrder(blk, tx) {
    console.log('Store: receiveFulfillmentTransaction start', tx.signature);
    if (this.app.BROWSER || !tx?.signature) {
      await this.mod.listings.addListing(blk, tx);
      return;
    }

    const txmsg = tx.returnMessage?.() || {};
    const fulfill = txmsg.fulfill_sale;
    if (!fulfill?.sale_signature) {
      await this.mod.listings.addListing(blk, tx);
      return;
    }

    const order =
      (await this.mod.database.returnOrderBySettlementSig(tx.signature)) ||
      (await this.mod.database.returnOrderByTxSig(fulfill.sale_signature)) ||
      null;

    await this.mod.listings.markListingsAsSold(blk, tx, {
      buyer: order?.buyer || fulfill.buyer || '',
      note: order?.note || '',
      quantity: order ? Number(order.quantity) || 1 : null,
      inbound_payment_uuid: order?.inbound_payment_uuid || '',
      transfer_uuid: order?.transfer_uuid || ''
    });

    if (order) {
      const block_id = Number(blk?.id ?? 0);
      const block_hash = String(blk?.hash ?? '');
      const transaction_id = transactionIndexInBlock(blk, tx);
      const already_confirmed =
        Number(order.block_id_fulfilled) > 0 &&
        Number(order.longest_chain_fulfilled) === 1 &&
        order.block_hash_fulfilled === block_hash &&
        order.settlement_tx_sig === tx.signature;
      if (!already_confirmed) {
        await this.updateOrderStatus(
          { ...order, settlement_tx_sig: tx.signature },
          ORDER_STATUS_CONFIRMED,
          {
            block_id,
            block_hash,
            transaction_id
          }
        );
      }
    }

    await this.mod.listings.addListing(blk, tx);
  }

  async onChainReorganization(block_id, block_hash, longest_chain) {
    await this.mod.database.updateOrdersReceivedChainState(block_id, block_hash, longest_chain);
    await this.mod.database.updateOrdersFulfilledChainState(block_id, block_hash, longest_chain);
    try {
      await this.mod.database.updateRefundChainState(block_id, block_hash, longest_chain);
    } catch (err) {
      console.error('Store: refund chain status update failed', {
        block_id,
        block_hash,
        error: err?.message || String(err)
      });
    }
  }

  async updateOrderStatus(order, status, blockDetails) {
    if (!order?.id) {
      return false;
    }

    if (status === ORDER_STATUS_CONFIRMED) {
      const block_id = Number(blockDetails?.block_id ?? 0);
      const block_hash = String(blockDetails?.block_hash ?? '');
      const transaction_id = Number(blockDetails?.transaction_id ?? 0);
      try {
        await this.mod.database.updateOrder(order.id, {
          status: ORDER_STATUS_CONFIRMED,
          block_id_fulfilled: block_id,
          block_hash_fulfilled: block_hash,
          transaction_id_fulfilled: transaction_id,
          longest_chain_fulfilled: 1
        });
      } catch (err) {
        console.error('Store: order fulfillment update failed', {
          order_id: order.id,
          settlement_tx_sig: order.settlement_tx_sig || '',
          block_id,
          block_hash,
          transaction_id,
          error: err?.message || String(err)
        });
        return false;
      }
      console.log('Store: settlement included in a block', {
        order_id: order.id,
        settlement_tx_sig: order.settlement_tx_sig || '',
        block_id,
        block_hash,
        transaction_id
      });
      return true;
    }

    if (status === ORDER_STATUS_PENDING || status === ORDER_STATUS_UNCONFIRMED) {
      try {
        await this.mod.database.updateOrder(order.id, { status });
        return true;
      } catch (err) {
        console.error('Store: order status update failed', {
          order_id: order.id,
          status,
          error: err?.message || String(err)
        });
        return false;
      }
    }

    return false;
  }

  async receiveRefund(blk, tx) {
    if (this.app.BROWSER) {
      return null;
    }
    const signature = String(tx?.signature || '');
    if (!signature) {
      return null;
    }
    const changes = await this.mod.database.recordRefundInclusion(signature, {
      block_id: Number(blk?.id ?? 0),
      block_hash: String(blk?.hash ?? ''),
      transaction_id: transactionIndexInBlock(blk, tx)
    });
    if (!changes) {
      console.error('Store: included refund has no saved transaction', { refund_tx_sig: signature });
      return null;
    }
    return this.mod.database.returnRefundBySignature(signature);
  }

  async processOrders() {
    if (this.app.BROWSER) {
      return;
    }

    const pending_rows = await this.mod.listings.load(
      { settlement_pending: true },
      { internal: true }
    );
    if (pending_rows?.length) {
      const settling_orders = await this.mod.database.returnSettlingOrders();
      const reserved = new Set();
      for (const order_row of settling_orders || []) {
        if (!order_row?.settlement_tx_sig) {
          continue;
        }
        const settlement_tx =
          (await this.mod.loadTransactionFromArchive(order_row.settlement_tx_sig)) ||
          (order_row.settlement_tx
            ? this.reconstructSerializedTransaction(order_row.settlement_tx)
            : null);
        const fulfill = settlement_tx?.returnMessage?.()?.fulfill_sale || {};
        const signatures = Array.isArray(fulfill.listing_signatures)
          ? fulfill.listing_signatures.filter(Boolean)
          : [];
        if (!signatures.length && fulfill.prior_inventory) {
          signatures.push(fulfill.prior_inventory);
        }
        for (const signature of signatures) {
          reserved.add(signature);
        }
      }

      const now = Date.now();
      for (const row of pending_rows) {
        if (reserved.has(row.signature)) {
          continue;
        }
        await this.mod.database.clearListingSettlementPending(row.signature, row.block_hash_listed, now);
        await this.mod.listings.refreshSummaryTable(row.nft_id, row.price);
      }
    }

    const orphaned_settling = await this.mod.database.returnOrphanedSettlingOrders();
    for (const order of orphaned_settling || []) {
      console.log('Store: resetting orphaned settlement', {
        order_id: order.id,
        settlement_tx_sig: order.settlement_tx_sig,
        block_id_fulfilled: Number(order.block_id_fulfilled) || 0,
        longest_chain_fulfilled: Number(order.longest_chain_fulfilled) || 0,
        reason: 'settlement was included, then left the longest chain'
      });
      try {
        await this.mod.database.updateOrder(order.id, {
          settlement_tx_sig: '',
          settlement_tx: '',
          status: ORDER_STATUS_PENDING,
          block_id_fulfilled: 0,
          block_hash_fulfilled: '',
          transaction_id_fulfilled: 0,
          longest_chain_fulfilled: 0
        });
      } catch (err) {
        console.error('Store: orphaned settlement reset failed', {
          order_id: order.id,
          error: err?.message || String(err)
        });
        continue;
      }

      const listing_signatures = [];
      if (order.settlement_tx_sig) {
        const settlement_tx =
          (await this.mod.loadTransactionFromArchive(order.settlement_tx_sig)) ||
          (order.settlement_tx ? this.reconstructSerializedTransaction(order.settlement_tx) : null);
        const fulfill = settlement_tx?.returnMessage?.()?.fulfill_sale || {};
        if (Array.isArray(fulfill.listing_signatures)) {
          listing_signatures.push(...fulfill.listing_signatures.filter(Boolean));
        }
        if (!listing_signatures.length && fulfill.prior_inventory) {
          listing_signatures.push(fulfill.prior_inventory);
        }
      }
      const now = Date.now();
      for (const signature of listing_signatures) {
        await this.mod.database.clearListingSettlementPending(signature, null, now);
      }
      await this.mod.listings.refreshSummaryTable(order.nft_id, order.price);
    }

    const orphaned_fulfilled = await this.mod.database.returnOrphanedFulfilledOrders();
    for (const order of orphaned_fulfilled || []) {
      console.log('Store: resetting fulfilled order that left the longest chain', {
        order_id: order.id,
        settlement_tx_sig: order.settlement_tx_sig,
        block_id_fulfilled: Number(order.block_id_fulfilled) || 0,
        longest_chain_fulfilled: Number(order.longest_chain_fulfilled) || 0
      });
      try {
        await this.mod.database.updateOrder(order.id, {
          settlement_tx_sig: '',
          settlement_tx: '',
          status: ORDER_STATUS_PENDING,
          block_id_fulfilled: 0,
          block_hash_fulfilled: '',
          transaction_id_fulfilled: 0,
          longest_chain_fulfilled: 0
        });
      } catch (err) {
        console.error('Store: orphaned fulfillment reset failed', {
          order_id: order.id,
          error: err?.message || String(err)
        });
      }
    }

    const orders = await this.mod.database.returnPendingOrders();
    if (!orders?.length) {
      return;
    }

    const retry_limit = Number(this.mod.order_retry_limit ?? 10);

    for (const order of orders) {
      const processable =
        Number(order?.longest_chain_received) === 1 &&
        !(Number(order?.block_id_fulfilled) > 0 && Number(order?.longest_chain_fulfilled) === 1) &&
        order?.status !== ORDER_STATUS_UNFULFILLABLE &&
        order?.status === ORDER_STATUS_PENDING &&
        !order?.settlement_tx_sig;
      if (!processable) {
        const awaiting_confirmation =
          order?.status === ORDER_STATUS_UNCONFIRMED &&
          order?.settlement_tx_sig &&
          Number(order?.block_id_fulfilled) === 0;
        if (awaiting_confirmation) {
          const signature = String(order?.settlement_tx_sig || '');
          const serialized = String(order?.settlement_tx || '');
          console.log('Store: settlement awaiting confirmation', {
            order_id: order?.id,
            settlement_tx_sig: signature,
            block_id_fulfilled: Number(order?.block_id_fulfilled) || 0,
            stored_transaction: Boolean(serialized),
            reason: 'status is unconfirmed and the settlement has not been included'
          });

          if (!signature || !serialized) {
            console.warn('Store: unconfirmed settlement cannot be rebroadcast', {
              order_id: order?.id,
              settlement_tx_sig: signature,
              reason: 'the database has the signature and not the signed transaction'
            });
            continue;
          }

          let tx = null;
          try {
            tx = this.reconstructSerializedTransaction(serialized);
          } catch (err) {
            console.warn('Store: unconfirmed settlement could not be restored', {
              order_id: order?.id,
              settlement_tx_sig: signature,
              error: err?.message || String(err)
            });
            continue;
          }

          if (!tx?.signature || tx.signature !== signature) {
            console.warn('Store: restored settlement signature does not match the order', {
              order_id: order?.id,
              settlement_tx_sig: signature,
              restored_signature: tx?.signature || ''
            });
            continue;
          }

          try {
            const result = await this.app.network.propagateTransaction(tx);
            console.log('Store: rebroadcast unconfirmed settlement', {
              order_id: order?.id,
              settlement_tx_sig: signature,
              api: 'network.propagateTransaction',
              result: result ?? null,
              peer_acknowledgement: false
            });
          } catch (err) {
            console.warn('Store: rebroadcast of unconfirmed settlement failed', {
              order_id: order?.id,
              settlement_tx_sig: signature,
              api: 'network.propagateTransaction',
              error: err?.message || String(err)
            });
          }
          continue;
        }
        console.log('Store: settlement queue skipped order', {
          order_id: order.id,
          status: order.status,
          settlement_tx_sig: order.settlement_tx_sig || '',
          block_id_fulfilled: Number(order.block_id_fulfilled) || 0,
          longest_chain_fulfilled: Number(order.longest_chain_fulfilled) || 0,
          reason: 'order is not pending'
        });
        continue;
      }

      const quantity = Number(order.quantity) || 1;
      const max_price = Number(order.price ?? 0);
      const summary_row = await this.mod.database.returnSummaryByBucket(order.nft_id, max_price);
      let listing_rows = [];
      if (summary_row && Number(summary_row.quantity_available ?? 0) >= quantity) {
        if (BigInt(order.price ?? 0) >= BigInt(summary_row.price ?? 0)) {
          const required_payment = BigInt(order.price ?? 0) * BigInt(quantity);
          if (BigInt(order.payment_amount ?? 0) >= required_payment) {
            const bucket_price = await this.mod.database.returnLowestSatisfyingPriceForNft(
              order.nft_id,
              max_price,
              quantity
            );
            if (bucket_price !== null) {
              const candidates = await this.mod.listings.load(
                {
                  spendable_bucket: true,
                  nft_id: order.nft_id,
                  price: bucket_price,
                  limit: quantity
                },
                { internal: true }
              );
              if (candidates?.length) {
                let remaining = quantity;
                let usable = true;
                for (const listing_row of candidates) {
                  if (remaining <= 0) {
                    break;
                  }
                  if (!listing_row.access_script || !listingInputSlipJsonFromRecord(listing_row)) {
                    usable = false;
                    break;
                  }
                  if (
                    !(await executeListingScript(
                      this.app,
                      listing_row.access_script,
                      this.mod.store_public_key
                    ))
                  ) {
                    usable = false;
                    break;
                  }
                  const row_qty = Number(listing_row.quantity) || 1;
                  const take_qty = Math.min(row_qty, remaining);
                  listing_rows.push({ ...listing_row, take_qty });
                  remaining -= take_qty;
                }
                if (!usable || remaining > 0) {
                  listing_rows = [];
                }
              }
            }
          }
        }
      }

      if (!listing_rows.length) {
        const attempts = await this.mod.database.incrementOrderAttempts(order.id);
        if (attempts >= retry_limit) {
          try {
            await this.issueRefund(order, {
              refund_public_key: order.buyer,
              reason: 'unable-to-fulfill'
            });
          } catch (err) {
            console.warn('Store: order refund failed', err?.message);
          }
        }
        continue;
      }

      if (await this.fulfillOrder(order, listing_rows)) {
        break;
      }
    }
  }

  reconstructSerializedTransaction(serialized) {
    const tx = new Transaction();
    if (typeof tx.deserialize_from_web === 'function') {
      tx.deserialize_from_web(this.app, serialized);
    }
    return tx;
  }

  async fulfillOrder(order_row, listing_rows) {
    const order = order_row;
    console.log('Store: settlement construction started', {
      order_id: order.id,
      order_tx_sig: order.order_tx_sig,
      nft_id: order.nft_id,
      quantity: Number(order.quantity) || 1,
      listing_signatures: (listing_rows || []).map((row) => row.signature).filter(Boolean)
    });

    let fulfillment_tx = null;
    let listing_tx = null;
    try {
      const primary_signature = listing_rows[0]?.signature;
      listing_tx = primary_signature
        ? await this.mod.loadTransactionFromArchive(primary_signature)
        : null;
      if (!listing_tx) {
        throw new Error('listing transaction not available from archive');
      }

      fulfillment_tx = await this.mod.createFulfillmentTransaction(order, listing_rows, listing_tx);
    } catch (err) {
      console.warn('Store: settlement construction failed', {
        order_id: order.id,
        error: err?.message || String(err)
      });
      return false;
    }

    const signature = String(fulfillment_tx?.signature || '');
    let serialized = '';
    try {
      serialized =
        signature && typeof fulfillment_tx.serialize_to_web === 'function'
          ? fulfillment_tx.serialize_to_web(this.app) || ''
          : '';
    } catch (err) {
      console.warn('Store: settlement serialization failed', {
        order_id: order.id,
        settlement_tx_sig: signature,
        error: err?.message || String(err)
      });
    }
    console.log('Store: settlement signed', {
      order_id: order.id,
      settlement_tx_sig: signature,
      serialized_transaction: Boolean(serialized)
    });
    if (!signature || !serialized) {
      console.warn('Store: settlement was not saved because it has no signature or serialized form', {
        order_id: order.id,
        settlement_tx_sig: signature
      });
      return false;
    }

    const now = Date.now();
    for (const listing_row of listing_rows) {
      await this.mod.database.markListingSettlementPending(
        listing_row.signature,
        listing_row.block_hash_listed,
        now
      );
    }
    await this.mod.listings.refreshSummaryTable(order.nft_id, order.price);

    const primary_signature = listing_rows[0]?.signature;
    if (primary_signature && order.nft_id && !this.mod.image_cache[order.nft_id] && listing_tx) {
      const nft = new SaitoNFT(this.app, this.mod, listing_tx, null);
      const nft_image = nft.returnImage?.() || '';
      if (nft_image) {
        this.mod.image_cache[order.nft_id] = nft_image;
      }
    }

    try {
      await this.mod.database.updateOrder(order.id, {
        settlement_tx_sig: signature,
        settlement_tx: serialized
      });
    } catch (err) {
      console.error('Store: settlement was not propagated because its order update failed', {
        order_id: order.id,
        settlement_tx_sig: signature,
        error: err?.message || String(err)
      });
      return false;
    }
    if (!(await this.updateOrderStatus(order, ORDER_STATUS_UNCONFIRMED))) {
      console.error('Store: settlement was not propagated because its order update failed', {
        order_id: order.id,
        settlement_tx_sig: signature
      });
      return false;
    }
    console.log('Store: settlement persisted', {
      order_id: order.id,
      settlement_tx_sig: signature,
      fields: ['settlement_tx_sig', 'settlement_tx', 'status'],
      status: ORDER_STATUS_UNCONFIRMED
    });

    try {
      const result = await this.app.network.propagateTransaction(fulfillment_tx);
      console.log('Store: settlement submitted', {
        order_id: order.id,
        settlement_tx_sig: signature,
        api: 'network.propagateTransaction',
        result: result ?? null,
        peer_acknowledgement: false
      });
    } catch (err) {
      console.warn('Store: settlement submission failed', {
        order_id: order.id,
        settlement_tx_sig: signature,
        api: 'network.propagateTransaction',
        error: err?.message || String(err)
      });
    }
    return true;
  }

  async resetOrdersForFulfillment(spent_rows = []) {
    const signatures = new Set(
      (spent_rows || []).map((row) => String(row.signature || '')).filter(Boolean)
    );
    if (!signatures.size) {
      return;
    }

    for (const order of await this.mod.database.returnSettlingOrders()) {
      const referenced = [];
      if (order?.settlement_tx_sig) {
        const settlement_tx =
          (await this.mod.loadTransactionFromArchive(order.settlement_tx_sig)) ||
          (order.settlement_tx ? this.reconstructSerializedTransaction(order.settlement_tx) : null);
        const fulfill = settlement_tx?.returnMessage?.()?.fulfill_sale || {};
        if (Array.isArray(fulfill.listing_signatures)) {
          referenced.push(...fulfill.listing_signatures.filter(Boolean));
        }
        if (!referenced.length && fulfill.prior_inventory) {
          referenced.push(fulfill.prior_inventory);
        }
      }
      if (!referenced.some((signature) => signatures.has(String(signature)))) {
        continue;
      }

      await this.mod.database.updateOrder(order.id, {
        settlement_tx_sig: '',
        settlement_tx: '',
        status: ORDER_STATUS_PENDING
      });
      const now = Date.now();
      for (const signature of referenced) {
        await this.mod.database.clearListingSettlementPending(signature, null, now);
      }
    }
  }

  async issueRefund(order, options = {}) {
    const identity = {
      payment_tx_sig: String(order?.payment_tx_sig || '').trim(),
      payment_output_index: Number(order?.payment_output_index ?? 0),
      block_hash_received: String(order?.block_hash_received || ''),
      block_id_received: Number(order?.block_id_received) || 0,
      order_tx_sig: String(order?.order_tx_sig || order?.signature || ''),
      order_id: Number(order?.id) || 0,
      buyer: String(order?.buyer || ''),
      refund_publickey: String(options.refund_public_key || order?.buyer || ''),
      reason: String(options.reason || ''),
      utxo_slip: String(order?.utxo_slip || ''),
      access_script: String(order?.access_script || ''),
      payment_amount: Number(order?.payment_amount) || 0
    };
    if (!identity.payment_tx_sig || !identity.block_hash_received) {
      console.error('Store: refund was not created because its payment identity is incomplete', {
        payment_tx_sig: identity.payment_tx_sig,
        block_hash_received: identity.block_hash_received,
        reason: identity.reason
      });
      if (identity.order_id) {
        try {
          await this.mod.database.updateOrder(identity.order_id, { status: 'unfulfillable' });
        } catch (err) {
          console.error('Store: order could not be marked for manual investigation', {
            order_id: identity.order_id,
            error: err?.message || String(err)
          });
        }
      }
      return { broadcast: false, reason: 'incomplete-payment-identity' };
    }
    let row;
    try {
      row = await this.mod.database.claimRefundIntent(identity);
    } catch (err) {
      console.error('Store: refund intent was not saved', {
        payment_tx_sig: identity.payment_tx_sig,
        payment_output_index: identity.payment_output_index,
        block_hash_received: identity.block_hash_received,
        error: err?.message || String(err)
      });
      return { broadcast: false, reason: 'intent-not-saved', error: err };
    }
    return this.continueRefund(row, order);
  }

  async resumeRefunds() {
    const rows = (await this.mod.database.returnRefundsNeedingAttention()) || [];
    for (const row of rows) {
      try {
        await this.continueRefund(row);
      } catch (err) {
        console.error('Store: refund resume failed', {
          refund_id: row?.id,
          refund_tx_sig: row?.refund_tx_sig || '',
          error: err?.message || String(err)
        });
      }
    }
  }

  async continueRefund(row, order = null) {
    if (!row) {
      return { broadcast: false, reason: 'missing-refund' };
    }
    if (row.refund_status === 'needs_manual') {
      return { broadcast: false, reason: 'needs-manual', refund: row };
    }
    if (row.refund_status === 'confirmed' && Number(row.longest_chain_refunded) === 1) {
      return { broadcast: false, reason: 'confirmed', refund: row };
    }
    const configured = Number(this.mod.refund_retry_ms);
    const retry_ms = Number.isFinite(configured) && configured >= 0 ? configured : 6 * 60 * 60 * 1000;
    if (Number(row?.created_at || 0) + retry_ms <= Date.now()) {
      return this.markRefundForManualProcessing(row, 'refund retry window expired');
    }
    if (!row.refund_tx_sig) {
      const saved = await this.signRefundOnce(row, order);
      if (!saved?.refund_tx_sig) {
        return saved || { broadcast: false, reason: 'not-signed', refund: row };
      }
      row = saved;
    }
    if (row.refund_status === 'needs_manual') {
      return { broadcast: false, reason: 'needs-manual', refund: row };
    }

    if (!row?.refund_tx || !row?.refund_tx_sig) {
      return { broadcast: false, reason: 'missing-saved-transaction', refund: row };
    }
    if (Number(row?.created_at || 0) + retry_ms <= Date.now()) {
      return this.markRefundForManualProcessing(row, 'refund retry window expired');
    }
    const attempts = Number(row.refund_broadcast_attempts || 0) + 1;
    let broadcastError = null;
    try {
      const tx = this.reconstructSerializedTransaction(row.refund_tx);
      await this.app.network.propagateTransaction(tx);
    } catch (err) {
      broadcastError = err;
    }
    const status = broadcastError ? 'uncertain' : 'submitted';
    try {
      await this.mod.database.markRefundStatus(row.id, status, {
        error: broadcastError ? broadcastError.message || String(broadcastError) : '',
        attempts
      });
    } catch (err) {
      console.error('Store: refund status update failed after the saved transaction was kept', {
        refund_id: row.id,
        refund_tx_sig: row.refund_tx_sig,
        error: err?.message || String(err)
      });
    }
    if (broadcastError) {
      console.error('Store: refund propagation failed; the saved transaction will be retried', {
        refund_id: row.id,
        refund_tx_sig: row.refund_tx_sig,
        error: broadcastError.message || String(broadcastError)
      });
    }
    const current = await this.mod.database.returnRefundBySignature(row.refund_tx_sig);
    return {
      broadcast: !broadcastError,
      confirmed: false,
      refund: current || { ...row, refund_status: status, refund_broadcast_attempts: attempts }
    };
  }

  async signRefundOnce(row, order) {
    const source = order || {
      id: row.order_id,
      order_tx_sig: row.order_tx_sig,
      buyer: row.buyer,
      payment_tx_sig: row.payment_tx_sig,
      payment_output_index: row.payment_output_index,
      payment_amount: row.payment_amount,
      utxo_slip: row.utxo_slip,
      access_script: row.access_script,
      block_hash_received: row.block_hash_received,
      block_id_received: row.block_id_received
    };
    let signed;
    try {
      const tx = await this.mod.createOrderRefundTransaction({
        order_row: source,
        refund_public_key: row.refund_publickey,
        reason: row.reason
      });
      if (!tx) {
        throw new Error('refund transaction was not created');
      }
      await tx.sign();
      signed = {
        signature: String(tx.signature || ''),
        serialized:
          typeof tx.serialize_to_web === 'function' ? tx.serialize_to_web(this.app) || '' : ''
      };
    } catch (err) {
      const message = err?.message || String(err);
      const configured = Number(this.mod.refund_retry_ms);
      const retry_ms =
        Number.isFinite(configured) && configured >= 0 ? configured : 6 * 60 * 60 * 1000;
      if (Number(row?.created_at || 0) + retry_ms <= Date.now() || /spent/i.test(message)) {
        return this.markRefundForManualProcessing(row, message);
      }
      console.error('Store: refund transaction was not signed', {
        refund_id: row.id,
        payment_tx_sig: row.payment_tx_sig,
        error: message
      });
      return { broadcast: false, reason: 'sign-failed', error: err, refund: row };
    }
    if (!signed.signature || !signed.serialized) {
      return this.markRefundForManualProcessing(row, 'refund transaction has no signature or serialized form');
    }
    let stored = false;
    try {
      stored = await this.mod.database.saveRefundTransactionIfEmpty(row.id, {
        signature: signed.signature,
        serialized: signed.serialized,
        preparedAt: Date.now()
      });
    } catch (err) {
      console.error('Store: refund transaction was signed but not saved, so it was not broadcast', {
        refund_id: row.id,
        signature: signed.signature,
        error: err?.message || String(err)
      });
      return { broadcast: false, reason: 'save-failed', error: err, refund: row };
    }
    const current = await this.mod.database.returnRefundByPayment(
      row.payment_tx_sig,
      row.payment_output_index,
      row.block_hash_received
    );
    if (!stored && current?.refund_tx_sig && current.refund_tx_sig !== signed.signature) {
      console.error('Store: discarded an unsigned-for-broadcast refund that lost the claim', {
        refund_id: row.id,
        discarded_signature: signed.signature,
        retained_signature: current.refund_tx_sig
      });
    }
    return current;
  }

  async markRefundForManualProcessing(row, error) {
    const message = String(error || 'refund requires manual intervention');
    try {
      await this.mod.database.markRefundStatus(row.id, 'needs_manual', { error: message });
    } catch (err) {
      console.error('Store: could not record that a refund needs manual intervention', {
        refund_id: row.id,
        refund_tx_sig: row.refund_tx_sig || '',
        error: err?.message || String(err)
      });
    }
    console.error('Store: refund requires manual intervention', {
      refund_id: row.id,
      refund_tx_sig: row.refund_tx_sig || '',
      payment_tx_sig: row.payment_tx_sig,
      payment_output_index: row.payment_output_index,
      block_hash_received: row.block_hash_received,
      error: message
    });
    const current =
      (await this.mod.database.returnRefundByPayment(
        row.payment_tx_sig,
        row.payment_output_index,
        row.block_hash_received
      )) || row;
    return { broadcast: false, reason: 'needs-manual', refund: current };
  }
}

module.exports = Orders;
