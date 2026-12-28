class Main {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  render() {
    this.attachEvents();
    // TEMPORARY DIAGNOSTIC: print Mixin price details when the Buy Saito page loads.
    this.mod.printBuySaitoPriceDiagnostics?.('Buy Saito page load');
  }

  attachEvents() {
    this.mod.purchase_overlay?.renderAmountPage();

    const button = document.getElementById('mixin-buysaito-launch');
    if (button) {
      button.onclick = (e) => {
        e.preventDefault();
        this.app.connection.emit('saito-purchase-launch');
      };
    }
  }
}

module.exports = Main;
