class Transactions {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  //
  // by default we just save everything that is an application
  //
  async receiveConfirmedTransaction(blk, tx, conf) {
    if (this.mod.app.BROWSER && !tx.isTo(this.mod.publicKey)) {
      return;
    }

    //
    // save all on-chain transactions -- but only the service node...
    //
    if (Number(conf) == 0 && this.mod.archive.index_blockchain == 1) {
      let block_id = Number(blk.id || 0);
      let block_hash = blk?.hash || '';

      // Use the storage function for standard formatting
      let txmsg = tx.returnMessage();

      if (txmsg?.module == 'spam') {
        return;
      }

      let obj = { block_id, block_hash };

      if (tx.type == 8) {
        obj.field4 = this.mod.app.wallet.computeNFTIdFromTx(tx);
        obj.field1 = txmsg.module || 'NFT';
        obj.preserve = 1;
      }

      setTimeout(async () => {
        let txs = await this.mod.loadTransactions({
          signature: tx.signature
        });
        if (txs?.length > 0) {
          this.mod.updateTransaction(tx, obj);
        } else {
          this.mod.app.storage.saveTransaction(tx, obj, 'localhost');
        }
      }, 10000);
    }
  }
}

module.exports = Transactions;
