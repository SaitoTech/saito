const { TERMS_LINK, PRIVACY_LINK } = require('../../legal');
function escapeHTML(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// QA: the prompt now shows what the signature will look like, where the
// signer is in the sequence ("Signature 1 of 3"), a one-line consent
// statement like the established e-signature services, and a "Sign all"
// button whenever more than one box is left, not only for
// "on all pages" fields.
function signTemplate(view) {
  const total = Number(view.total) || 0;
  const position = Number(view.position) || 0;
  const remaining = Number(view.remaining) || 0;
  const progress = total > 1 && position > 0
    ? `<p class="sign-progress">Signature ${position} of ${total}</p>`
    : '';
  const name = String(view.name || '').trim();
  const preview = name
    ? `<p class="sign-preview" aria-label="Your signature">${escapeHTML(name)}</p>`
    : '';
  // With a count available, offer "Sign all" only when more than one box
  // is left; older callers without a count keep the "all pages" button.
  const signAll = view.remaining == null ? Boolean(view.signAll) : remaining > 1;
  const allLabel = remaining > 1 ? `Sign all ${remaining}` : 'Sign All Pages';
  return `
    <form class="saitosign-sign">
      ${progress}
      <p class="title">You are signing as:</p>
      ${preview}
      ${preview ? "" : `<p class="name">${escapeHTML(name)}</p>`}
      <p class="email">${escapeHTML(view.email || '')}</p>
      <p class="sign-consent">By signing, you agree that this is your electronic signature, confirm that the name and email address above are yours, and accept the ${TERMS_LINK} and ${PRIVACY_LINK}. When everyone has signed, a fingerprint of the document is recorded on the public Saito blockchain. Your name, email and the document are not.</p>
      <p class="sign-error" data-sign-error role="alert"></p>
      <div class="actions${signAll ? ' split' : ''}">
        ${signAll ? `<button type="button" class="secondary" data-sign-all data-sign-all-label="${escapeHTML(allLabel)}">${escapeHTML(allLabel)}</button>` : ''}
        <button type="submit" class="primary" data-sign-button>Sign</button>
      </div>
    </form>
  `;
}

module.exports = signTemplate;
