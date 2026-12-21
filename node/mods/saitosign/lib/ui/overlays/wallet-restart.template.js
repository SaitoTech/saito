const { escapeHTML } = require('./publish.escape');

// QA 20 Dec: lay users do not know what a "wallet" is. Say what happened in
// plain words: they started on another device or browser. Warn clearly only
// when continuing here would undo signatures already made there.
function walletRestartTemplate(name, options = {}) {
  const who = name ? `<p class="who">${escapeHTML(name)}</p>` : '';
  const signed = options.signed === true;
  const body = signed
    ? `<p>You already signed this document on another device or browser.</p>
      <p>If you continue here, those signatures are removed and you sign again on this device. Other people's signatures are not affected.</p>`
    : `<p>You started on another device or browser. You have not signed yet, so you can simply carry on here.</p>`;
  return `
    <form class="saitosign-identity">
      <p class="title">${signed ? 'Already signed on another device' : 'Continue on this device?'}</p>
      ${who}
      ${body}
      <div class="actions">
        <button type="button" data-wallet-restart="no">${signed ? 'Keep my signatures' : 'Cancel'}</button>
        <button type="button" class="primary" data-wallet-restart="yes">${signed ? 'Sign again here' : 'Continue here'}</button>
      </div>
    </form>
  `;
}

module.exports = walletRestartTemplate;
