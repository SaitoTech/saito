const RegisterUsernameTemplate = require('./register-username.template');
const SaitoOverlay = require('./../../../lib/saito/ui/saito-overlay/saito-overlay');
const SaitoLoader = require('./../../../lib/saito/ui/saito-loader/saito-loader');

class RegisterUsername {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(this.app, this.mod);
    this.loader = new SaitoLoader(this.app, this.mod, '#register-username-template');
  }

  render(msg = '') {
    this.overlay.show(RegisterUsernameTemplate(this.app, this.mod, msg));
    this.attachEvents();
  }

  attachEvents() {
    document.querySelector('#saito-overlay-form-input')?.select();

    document.getElementById('login').onclick = (e) => {
      this.overlay.remove();
      this.app.connection.emit('recovery-login-overlay-render-request');
      return;
    };

    document.querySelector('.saito-overlay-form-submit').onclick = (e) => {
      e.preventDefault();
      var identifier = document.querySelector('#saito-overlay-form-input').value;
      if (identifier) {
        if (identifier.indexOf('@') > -1) {
          identifier = identifier.substring(0, identifier.indexOf('@'));
        }

        try {
          document.querySelector('.saito-overlay-form-header-title').innerHTML =
            'Registering name...';
          document
            .querySelector('.saito-overlay-form-header-title')
            .classList.add('saito-cached-loader', 'loading');

          document.querySelector('.saito-overlay-form-text').remove();
          document.querySelector('#saito-overlay-form-input').remove();
          document.querySelector('.saito-button-row').remove();
          this.loader.render();
          this.app.browser.addElementToId(
            `<div class="saito-overlay-form-subtext">Registration in process, please wait...</div>`,
            'register-username-template'
          );
        } catch (err) {
          console.log(err);
        }

        let domain = this.mod.domain;
        const fullIdentifier = `${identifier}${domain}`;
        if (
          typeof domain !== 'string' ||
          !/^@[^@\s]+$/.test(domain) ||
          fullIdentifier.length > 51 ||
          !/^[0-9A-Za-z]+@[^@\s]+$/.test(fullIdentifier)
        ) {
          salert('Identifier must be 51 characters or fewer and contain only alphanumeric characters');
          this.render();
          return;
        }

        let data = {
          identifier: fullIdentifier,
          request: 'registry namecheck'
        };

        let registry_peer_pk = this.mod.peers[0]?.publicKey || null;

        this.app.network.sendRequestAsTransaction(
          'registry query',
          data,
          async (results) => {
            if (!Array.isArray(results)) {
              salert('Registry lookup failed. Please try again.');
              this.render();
              return;
            }
            if (results.length > 0) {
              salert('Identifier already in use. Please select another');
              this.render();
              return;
            } else {
              console.log('REGISTRY: name available, try to register');
              try {
                let register_success = await this.mod.tryRegisterIdentifier(identifier, domain);
                if (register_success) {
                  console.log('REGISTRY: tx to register successfully sent');
                  //
                  // mark wallet that we have registered username
                  //
                  this.app.keychain.addKey(this.mod.publicKey, { has_registered_username: true });

                  // Change Saito-header / Settings page
                  this.app.connection.emit('registry-update-identifier', this.mod.publicKey);

                  //Fake responsiveness
                  setTimeout(() => {
                    this.overlay.remove();
                  }, 3000);
                } else {
                  salert('Error 411413: Error Registering Username');
                  this.render();
                }
              } catch (err) {
                salert(err.message || 'Error Registering Username');
                this.render();
                console.error(err);
              }
            }
          },
          registry_peer_pk
        );
      }
    };
  }
}

module.exports = RegisterUsername;
