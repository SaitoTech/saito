const KeyTemplate = require('./keyentry.template');
const PhraseTemplate = require('./phraseentry.template');
const PasswordTemplate = require('./passwordentry.template');
const SaitoOverlay = require('./../../saito-overlay/saito-overlay');

// Set this to the Saito Wiki page for manual restoration when that page exists.
const RECOVERY_MANUAL_WIKI_URL = '';

class SaitoRecover {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;

    this.modal_overlay = new SaitoOverlay(this.app, this.mod);
  }

  render(mode = 'key') {
    if (mode == 'key') {
      this.modal_overlay.show(KeyTemplate());
    } else {
      this.modal_overlay.show(PhraseTemplate());
    }

    this.attachEvents();
    this.focusPrimaryInput();
  }

  focusPrimaryInput() {
    let input =
      document.getElementById('private-key-input') || document.getElementById('seed-phrase-input');
    if (!input) {
      return;
    }
    // Defer until overlay is painted so paste works without an extra click
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
    });
  }

  attachEvents() {
    // Form submit covers both the Enter button and RETURN in the input
    if (document.getElementById('private-key-input')) {
      let form = document.getElementById('key-entry-template');
      if (form) {
        form.onsubmit = (e) => {
          e.preventDefault();
          let privatekey = document.getElementById('private-key-input').value;
          this.loadPrivateKey(privatekey);
        };
      }
    }

    if (document.getElementById('seed-phrase-submit')) {
      document.getElementById('seed-phrase-submit').onclick = (e) => {
        let seedPhrase = document.getElementById('seed-phrase-input').value;
        let privatekey = this.app.crypto.getPrivateKeyFromSeed(seedPhrase);
        this.loadPrivateKey(privatekey);
      };
    }

    if (document.getElementById('input-seed-phrase')) {
      document.getElementById('input-seed-phrase').onclick = () => {
        this.render('phrase');
      };
    }

    if (document.getElementById('input-private-key')) {
      document.getElementById('input-private-key').onclick = () => {
        this.render('key');
      };
    }
  }

  legacyBackupMessage() {
    let message =
      'Deprecated encryption format\n\n' +
      'This backup uses an older encryption format that is no longer supported for automatic restoration. ' +
      'You can download the original encrypted backup and follow the manual restoration instructions in the Saito Wiki.';
    if (RECOVERY_MANUAL_WIKI_URL) {
      message += '\n\n' + RECOVERY_MANUAL_WIKI_URL;
    }
    message += '\n\nChoose OK to download the original encrypted backup.';
    return message;
  }

  async offerLegacyDownload(ciphertext, filename) {
    let confirmed = await sconfirm(this.legacyBackupMessage());
    if (!confirmed) {
      return;
    }
    let blob = new Blob([ciphertext], { type: 'application/octet-stream' });
    let url = URL.createObjectURL(blob);
    let link = document.createElement('a');
    link.href = url;
    link.download = filename || 'saito-wallet-backup.aes';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  loadFile() {
    if (!document.getElementById('file-input')) {
      this.app.browser.addElementToDom(
        `<input id="file-input" class="file-input" type="file" accept=".json, .aes" style="display:none;" />`
      );
    }

    let this_self = this;

    document.getElementById('file-input').addEventListener(
      'change',
      async function (e) {
        var file = e.target.files[0];

        let wallet_reader = new FileReader();
        wallet_reader.readAsBinaryString(file);
        wallet_reader.onloadend = async () => {
          let wallet = wallet_reader.result.toString();
          let recovery = this_self.app.modules?.returnModule?.('Recovery');
          if (!recovery) {
            salert('Recovery is not available.');
            return;
          }

          let kind = recovery.backupKind(wallet);
          if (kind === 'legacy') {
            await this_self.offerLegacyDownload(wallet, file?.name || 'saito-wallet-backup.aes');
            return;
          }
          if (kind === 'plain') {
            await this_self.installWallet(wallet);
            return;
          }
          if (kind === 'rc1') {
            this_self.modal_overlay.show(PasswordTemplate());
            document.querySelector('#wallet-decryption-submit').onclick = (e) => {
              e.preventDefault();
              let email = document.querySelector('.saito-overlay-form-email').value;
              let password = document.querySelector('.saito-overlay-form-password').value;
              let decryption_secret = recovery.returnDecryptionSecret(email, password);
              let decrypted = recovery.decryptBackup(wallet, decryption_secret);
              if (decrypted.error === 'password') {
                salert('Invalid email and/or password');
                return;
              }
              if (decrypted.error) {
                salert('This backup is invalid or damaged.');
                return;
              }
              this_self.installWallet(decrypted.wallet);
            };
            return;
          }
          salert(
            kind === 'damaged'
              ? 'This backup is invalid or damaged.'
              : 'This backup format is unsupported.'
          );
        };
      },
      { once: true }
    );

    document.getElementById('file-input').click();
  }

  async installWallet(wallet) {
    try {
      let result = await this.app.wallet.onUpgrade('import', '', wallet);

      if (result === true) {
        let c = await sconfirm('Success! Confirm to reload');
        if (c) {
          reloadWindow(300);
        }
      } else {
        salert('Error installing wallet');
        console.error(result);
      }
    } catch (err) {
      console.err('Install Wallet ERROR: ', err);
      salert('Unable to install wallet');
    }
  }

  async loadPrivateKey(privatekey) {
    if (privatekey) {
      try {
        let result = await this.app.wallet.onUpgrade('import', privatekey);

        if (result === true) {
          let c = await sconfirm('Success! Confirm to reload');
          if (c) {
            reloadWindow(300);
          }
        } else {
          let err = result;
          salert('Something went wrong: ' + err.name);
        }
      } catch (e) {
        salert('Restore Private Key ERROR: <br> ' + e);
        console.error('Restore Private Key ERROR: ' + e);
      }
    }
  }
}

module.exports = SaitoRecover;
