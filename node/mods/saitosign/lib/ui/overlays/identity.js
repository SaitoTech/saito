const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const IdentityTemplate = require('./identity.template');

class IdentityPrompt {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod, true);
    this.overlay.class = 'saito-overlay saitosign-overlay';
    this.hooks = {};
  }

  render(name, hooks = {}) {
    this.hooks = hooks;
    this.overlay.show(IdentityTemplate(name), () => {
      if (this.hooks.onClose) {
        this.hooks.onClose();
      }
    });
    const form = document.querySelector('.saitosign-identity');
    if (!form) {
      return;
    }
    form.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-identity]');
      if (!choice) {
        return;
      }
      event.preventDefault();
      const yes = choice.dataset.identity === 'yes';
      if (!yes) {
        // QA: "No" used to close silently. Tell the person what to do.
        const who = form.querySelector('.who')?.textContent || 'someone else';
        form.innerHTML = `
          <p class="title">This document was sent to ${escapeText(who)}</p>
          <p>You can read it, but only ${escapeText(who)} can sign it. If you received this link by mistake, please close this page. If you think you should be signing, ask the sender to add you.</p>
          <div class="actions"><button type="button" class="primary" data-identity-ok>OK</button></div>`;
        form.querySelector('[data-identity-ok]')?.addEventListener('click', () => this.overlay.close());
        return;
      }
      this.overlay.close();
      if (this.hooks.onYes) {
        this.hooks.onYes();
      }
    });
  }
}

function escapeText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

module.exports = IdentityPrompt;
