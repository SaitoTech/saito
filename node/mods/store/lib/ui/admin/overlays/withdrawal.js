const SaitoOverlay = require('../../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const WithdrawalTemplate = require('./withdrawal.template');
const { decimalIsPositive } = require('../../../web3-amount');
const { SUPPORT_EMAIL, SUPPORT_URL } = WithdrawalTemplate;
const { normalizeWithdrawalEmail } = require('../../../email');

class WithdrawalOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod);
    this.ticker = '';
    this.eligible = '0';
    this.error = '';
    this.message = '';
    this.prepared = null;
    this.statusText = 'Preparing your TRX withdrawal request.';
    this.submitting = false;
    this.email = '';
    this.onClose = null;
  }

  walletEmail() {
    try {
      const key = this.app.keychain?.returnKey?.(this.app.wallet?.publicKey);
      return String(key?.email || '').trim();
    } catch (err) {
      return '';
    }
  }

  readSubmittedEmail() {
    const input = document.querySelector('.store-withdrawal input[name="email"]');
    if (input && typeof input.value === 'string') {
      return input.value;
    }
    return String(this.email || '');
  }

  localAccount(ticker = this.ticker) {
    const crypto = this.app.wallet?.returnCryptoModuleByTicker?.(ticker);
    const activated = !!(
      crypto &&
      (crypto.isActivated?.() || crypto.options?.isActivated || crypto.address)
    );
    return {
      crypto,
      activated,
      address: String(crypto?.address || '')
    };
  }

  async loadEligibleAmount(ticker = this.ticker) {
    try {
      const response = await this.mod.requestProceeds();
      const amount = response?.eligible?.[ticker];
      return decimalIsPositive(amount) ? String(amount) : '0';
    } catch (err) {
      return '0';
    }
  }

  show(state, extra = {}) {
    this.overlay.show(
      WithdrawalTemplate({
        state,
        ticker: this.ticker,
        eligible: this.eligible,
        error: this.error,
        message: this.message,
        statusText: this.statusText,
        supportEmail: SUPPORT_EMAIL,
        supportUrl: SUPPORT_URL,
        email: this.email,
        ...extra
      }),
      this.onClose
    );
    this.attachEvents();
  }

  async open(ticker = '', onClose = null) {
    this.ticker = String(ticker || '').trim().toUpperCase();
    this.error = '';
    this.eligible = '0';
    this.statusText = `Preparing your ${this.ticker} withdrawal request.`;
    this.submitting = false;
    this.email = this.walletEmail();
    this.onClose = typeof onClose === 'function' ? onClose : null;
    this.show('loading');
    await this.refresh();
  }

  async refresh() {
    this.eligible = await this.loadEligibleAmount(this.ticker);
    if (!decimalIsPositive(this.eligible)) {
      this.show('ineligible');
      return;
    }
    const account = this.localAccount();
    if (!account.activated || !account.address) {
      this.show('activate');
      return;
    }
    this.show('ready', { address: account.address });
  }

  async activateAccount() {
    const account = this.localAccount();
    if (typeof account.crypto?.activate !== 'function') {
      this.error = `A local ${this.ticker} account is not available in this wallet.`;
      this.show('activate');
      return;
    }
    this.error = '';
    this.statusText = `Preparing your ${this.ticker} withdrawal request.`;
    this.show('loading');
    let activated = false;
    try {
      activated = await account.crypto.activate();
    } catch (err) {
      activated = false;
    }
    const address = String(account.crypto.address || '');
    if (!activated || !address) {
      this.error = `Could not create a local ${this.ticker} account.`;
      this.show('activate');
      return;
    }
    await this.refresh();
  }

  async requestFromStore(send) {
    try {
      return (await send()) || {};
    } catch (err) {
      return {
        err:
          err?.message === 'Store peer unavailable'
            ? 'Store is not connected.'
            : err?.message || 'Store is not connected.'
      };
    }
  }

  async requestQuote() {
    if (this.submitting) {
      return;
    }
    this.submitting = true;
    try {
      await this.prepareAndSubmit();
    } finally {
      this.submitting = false;
    }
  }

  async prepareAndSubmit() {
    const account = this.localAccount();
    this.email = this.readSubmittedEmail();
    this.error = '';
    this.message = '';
    this.prepared = null;
    this.statusText = 'Retrieving withdrawal details...';
    this.show('quoting');
    const withdrawal = await this.requestFromStore(() =>
      this.mod.requestWithdrawalQuote({
        ticker: this.ticker,
        withdrawal_address: account.address
      })
    );
    if (withdrawal?.err || !withdrawal?.data || !withdrawal?.signature) {
      this.error = withdrawal?.err || 'The Store could not prepare a withdrawal quote.';
      this.show('failed');
      return;
    }
    const required = BigInt(this.app.wallet.convertSaitoToNolan(withdrawal.data.amount) ?? 0);
    let balance = 0n;
    try {
      balance = BigInt(await this.app.wallet.getBalance());
    } catch (err) {
      balance = 0n;
    }
    if (balance < required) {
      this.show('insufficient');
      return;
    }
    let prepared = null;
    try {
      prepared = await this.app.wallet.createUnsignedTransactionWithDefaultFee(withdrawal.data.publickey, required);
    } catch (err) {
      const text = err?.message || String(err || '');
      if (text.toLowerCase().includes('insufficient')) {
        this.show('insufficient');
        return;
      }
      this.error = text || 'The withdrawal transaction could not be prepared.';
      this.show('failed');
      return;
    }
    const outputs = (prepared?.to || []).reduce((sum, slip) => {
      try {
        return sum + BigInt(slip?.amount ?? 0);
      } catch (err) {
        return sum;
      }
    }, 0n);
    if (!prepared || balance < outputs) {
      this.prepared = null;
      this.show('insufficient');
      return;
    }
    this.mod.attachWithdrawalMessage(prepared, withdrawal, this.email);
    this.prepared = prepared;
    await this.signAndSubmit();
  }

  async signAndSubmit() {
    if (!this.prepared || typeof this.prepared.sign !== 'function') {
      this.error = 'The withdrawal request is not ready to sign.';
      this.show('failed');
      return;
    }
    this.statusText = 'Signing your Saito transaction...';
    this.show('signing');
    try {
      await this.prepared.sign();
    } catch (err) {
      this.error = err?.message || 'The withdrawal transaction was not signed.';
      this.show('failed');
      return;
    }
    const serialized =
      typeof this.prepared.serialize_to_web === 'function'
        ? this.prepared.serialize_to_web(this.app)
        : '';
    this.statusText = 'Submitting your withdrawal request...';
    this.show('submitting');
    const result = await this.requestFromStore(() =>
      this.mod.requestWithdrawalRequest(serialized || this.prepared)
    );
    if (!result || (result.status == null && result.err == null && result.message == null)) {
      this.error = 'The Store did not confirm this request. It was not submitted again.';
      this.show('failed');
      return;
    }
    if (result?.status === 'submitted') {
      this.message = result.message || 'Withdrawal request submitted.';
      this.show('submitted');
      return;
    }
    if (result?.status === 'accepted') {
      this.message = result.message || 'Withdrawal request accepted by the Store. The external cryptocurrency has not been sent.';
      this.show('accepted');
      return;
    }
    this.error = result?.err || result?.message || 'The withdrawal request was not accepted.';
    this.message = result?.message || '';
    this.show('failed');
  }

  attachEvents() {
    const root = document.querySelector('.store-withdrawal');
    if (!root) {
      return;
    }
    root.querySelector('[data-action="activate-account"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      return this.activateAccount();
    });
    root.querySelector('[data-action="confirm-withdraw"]')?.addEventListener('click', (e) => {
      e.preventDefault();
      return this.requestQuote();
    });
    root.querySelector('[data-action="open-wallet"]')?.addEventListener('click', async (e) => {
      e.preventDefault();
      if (typeof this.app.wallet?.setPreferredCrypto === 'function') {
        await this.app.wallet.setPreferredCrypto(this.ticker);
      }
      this.app.connection?.emit?.('saito-crypto-wallet-history-render-request', {
        ticker: this.ticker
      });
    });
    root.addEventListener('submit', (e) => {
      e.preventDefault();
    });
  }
}

module.exports = WithdrawalOverlay;
