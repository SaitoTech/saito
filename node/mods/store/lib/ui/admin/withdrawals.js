const AdminWithdrawalsTemplate = require('./withdrawals.template');
const WithdrawalOverlay = require('./overlays/withdrawal');
const { decimalIsPositive } = require('../../web3-amount');
const { requestStoreWeb3Tickers } = require('../shared/overlays/listing-field-edit');

class AdminWithdrawals {
  constructor(app, mod, container = '') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.overlay = new WithdrawalOverlay(app, mod);
    this.balances = {};
    this.received = {};
    this.payments = [];
    this.withdrawals = [];
    this.historyFilter = 'all';

    this.app.connection.on('saito-purchase-cryptos', () => {
      if (!this.isVisible()) {
        return;
      }
      this.render(this.container, { requestTickers: false });
    });
  }

  isVisible() {
    if (!this.container) {
      return false;
    }
    const panel = document.querySelector(this.container);
    return !!panel?.classList.contains('is-active');
  }

  currencyIcon(ticker = '') {
    const symbol = String(ticker || '').trim().toUpperCase();
    const mixin = this.app?.modules?.returnModule?.('Mixin');
    const currencies = Array.isArray(mixin?.available_currencies) ? mixin.available_currencies : [];
    const match = currencies.find((currency) => String(currency?.ticker || '').toUpperCase() === symbol);
    if (match?.icon_url) {
      return String(match.icon_url);
    }
    const installed = Array.isArray(mixin?.crypto_mods) ? mixin.crypto_mods : [];
    const crypto = installed.find((item) => String(item?.ticker || '').toUpperCase() === symbol);
    return String(crypto?.icon_url || '');
  }

  returnRows() {
    const tickers = new Set([
      ...Object.keys(this.balances || {}),
      ...Object.keys(this.received || {}),
      ...(this.payments || []).map((row) => String(row?.ticker || '').trim().toUpperCase()),
      ...(this.withdrawals || []).map((row) => String(row?.ticker || '').trim().toUpperCase())
    ]);
    return [...tickers]
      .map((ticker) => {
        const symbol = String(ticker || '').trim().toUpperCase();
        const balance = this.balances[symbol] || {};
        const received = this.received[symbol] || {};
        return {
          ticker: symbol,
          eligible: balance.eligible || 0,
          pending: balance.pending || 0,
          received: received.amount || 0,
          received_count: Number(received.count) || 0,
          icon_url: this.currencyIcon(symbol)
        };
      })
      .filter(
        (row) =>
          row.ticker &&
          row.ticker !== 'SAITO' &&
          (decimalIsPositive(row.eligible) ||
            decimalIsPositive(row.pending) ||
            decimalIsPositive(row.received))
      )
      .sort((left, right) => left.ticker.localeCompare(right.ticker));
  }

  returnActivity() {
    const payments = (this.payments || []).map((row) => ({
      kind: 'payment',
      at: Number(row.at) || 0,
      ticker: String(row.ticker || '').trim().toUpperCase(),
      amount: row.amount || 0,
      description: String(row.description || '').trim() || 'Cryptocurrency payment',
      status: row.status || '',
      reference: String(row.reference || '').trim()
    }));
    const withdrawals = (this.withdrawals || []).map((row) => {
      const address = String(row.withdrawal_address || '').trim();
      return {
        kind: 'withdrawal',
        at: Number(row.created_at) || 0,
        ticker: String(row.ticker || '').trim().toUpperCase(),
        amount: row.withdrawal_amount || 0,
        description: address ? `To ${address}` : 'Withdrawal',
        status: row.status || '',
        reference: String(row.payment_reference || row.saito_tx_sig || row.request_id || '').trim()
      };
    });
    return [...payments, ...withdrawals].sort((left, right) => right.at - left.at);
  }

  applyBalances(response = {}) {
    const pending = response?.pending && typeof response.pending === 'object' ? response.pending : {};
    const eligible =
      response?.eligible && typeof response.eligible === 'object' ? response.eligible : {};
    const balances = {};
    for (const ticker of Object.keys({ ...pending, ...eligible })) {
      const symbol = String(ticker || '').trim().toUpperCase();
      if (!symbol || symbol === 'SAITO') {
        continue;
      }
      balances[symbol] = {
        pending: pending[ticker] ?? pending[symbol] ?? 0,
        eligible: eligible[ticker] ?? eligible[symbol] ?? 0
      };
    }
    this.balances = balances;
  }

  applyHistory(response = {}) {
    this.withdrawals = Array.isArray(response?.withdrawals) ? response.withdrawals : [];
    this.payments = Array.isArray(response?.payments) ? response.payments : [];
    const received = {};
    const source = response?.received && typeof response.received === 'object' ? response.received : {};
    for (const [ticker, entry] of Object.entries(source)) {
      const symbol = String(ticker || '').trim().toUpperCase();
      if (!symbol || symbol === 'SAITO') {
        continue;
      }
      received[symbol] = {
        amount: entry?.amount || 0,
        count: Number(entry?.count) || 0
      };
    }
    this.received = received;
  }

  async loadBalances() {
    try {
      const response = await this.mod.requestProceeds();
      this.applyBalances(response || {});
    } catch (err) {
      this.balances = {};
    }
  }

  async loadHistory() {
    try {
      const response = await this.mod.requestWithdrawals();
      this.applyHistory(response || {});
    } catch (err) {
      this.withdrawals = [];
      this.payments = [];
      this.received = {};
    }
  }

  ensureStyles() {
    if (typeof document === 'undefined' || document.querySelector('link[data-store-withdrawals]')) {
      return;
    }
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/store/css/store-withdrawals.css';
    link.setAttribute('data-store-withdrawals', '');
    document.head.appendChild(link);
  }

  render(container = '', options = {}) {
    if (container) {
      this.container = container;
    }
    if (!this.container) {
      return;
    }

    this.ensureStyles();
    if (options.requestTickers !== false) {
      requestStoreWeb3Tickers(this.app);
    }
    this.app.browser.replaceElementContentBySelector(
      AdminWithdrawalsTemplate({
        rows: this.returnRows(),
        activity: this.returnActivity(),
        filter: this.historyFilter
      }),
      this.container
    );
    this.attachEvents();
  }

  async show() {
    await Promise.all([this.loadBalances(), this.loadHistory()]);
    this.render();
  }

  attachEvents() {
    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }
    root.querySelectorAll('[data-action="withdraw"]').forEach((link) => {
      link.addEventListener('click', async (e) => {
        e.preventDefault();
        const ticker = link.getAttribute('data-ticker') || '';
        await this.loadBalances();
        this.render(this.container, { requestTickers: false });
        const row = this.returnRows().find((item) => item.ticker === ticker);
        if (!row || !decimalIsPositive(row.eligible)) {
          return;
        }
        await this.overlay.open(ticker, () => {
          void this.show();
        });
      });
    });
    root.querySelectorAll('[data-action="history-filter"]').forEach((button) => {
      button.addEventListener('click', (e) => {
        e.preventDefault();
        const filter = button.getAttribute('data-filter') || 'all';
        this.historyFilter = ['all', 'payments', 'withdrawals'].includes(filter) ? filter : 'all';
        this.render(this.container, { requestTickers: false });
      });
    });
  }
}

module.exports = AdminWithdrawals;
