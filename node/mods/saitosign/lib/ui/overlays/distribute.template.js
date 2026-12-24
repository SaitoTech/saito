const { escapeHTML } = require('./publish.escape');
const { deadlineText, SIGNING_DAYS } = require('../../deadline');
const { retentionPhrase } = require('../../share-protocol');


function choice(action, title, note, prominent) {
  return `
    <button type="button" class="status-choice stacked${prominent ? ' active' : ''}" data-publish-action="${action}">
      <span>${escapeHTML(title)}</span>
      <span class="choice-note">${escapeHTML(note)}</span>
    </button>
  `;
}

function recipientsHTML(view) {
  const rows = (view.recipients || []).map((recipient) => {
    const email = recipient.email
      ? escapeHTML(recipient.email)
      : 'No email address recorded';
    return `
      <tr>
        <td>
          <span class="share-signer">
            <span class="share-signer-name">${escapeHTML(recipient.name || 'Signer')}</span>
            ${recipient.signed ? '<span class="share-signed">Signed</span>' : ''}
          </span>
        </td>
        <td>${email}</td>
      </tr>
    `;
  }).join('');
  return `
    <div class="share-people">
      <table class="signing-table share-recipient-table">
        <tbody>${rows}</tbody>
      </table>
    </div>
  `;
}

// QA 22 Dec: people who set a document up for someone else were asked whether
// they are a signer, with no way to say no. Every version now has a way out.
function afterSending(view) {
  const choices = view.signChoices || [];
  const sign = (signer, label) => `<button type="button" class="saito-button-primary" data-publish-action="sign-after-send" data-signer-index="${Number(signer.index)}">${escapeHTML(label)}</button>`;
  const leave = (kind, label) => `<button type="button" class="saito-button-${kind}" data-publish-action="return-home">${label}</button>`;
  if (view.signNow === 'maybe') {
    return `<p class="share-instruction">Do you also need to sign?</p>
            ${leave('primary', "No, I'm done")}
            ${choices.map((signer) => sign(signer, `Yes, sign as ${signer.name}`).replace('button-primary', 'button-secondary')).join('')}`;
  }
  if (view.signNow) {
    return `${sign(choices[0] || {}, 'Sign it now')}
            ${leave('secondary', "I'll sign later")}`;
  }
  const address = String(view.senderEmail || '').trim();
  const next = view.outcome === 'success' && address
    ? `<p class="share-instruction">You're done for now. When everyone has signed, we'll email <strong>${escapeHTML(address)}</strong> a link to the signed document and the certificate.</p>`
    : '';
  return `${next}${leave('primary', 'Done')}`;
}

function validity(view) {
  if (view.purpose === 'access') return `valid for ${retentionPhrase()}`;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return view.expiresAt ? `valid until the end of ${deadlineText(view.expiresAt, zone)}` : `valid for ${SIGNING_DAYS} business days`;
}

function shareFlowSlide(state) {
  const view = state.shareView || {};
  const error = view.error ? `<p class="note fail">${escapeHTML(view.error)}</p>` : '';
  const step = state.step;
  if (step === 'share-manual') {
    return {
      title: 'Export and share manually',
      subtitle: 'Exporting is the safest way to share your document. You retain complete control over your files, and your document is never uploaded to our servers. Saito has no access to its contents.',
      body: `
        <div class="share-step">
          <p class="share-instruction">Export your document as a ZIP file and send it to anyone who needs to sign or access it.</p>
          ${error}
        </div>
      `
    };
  }
  if (step === 'share-exported') {
    return {
      title: 'Document exported successfully.',
      subtitle: 'Your ZIP file is ready to share. Send this file to the people who need to sign or access your document.',
      body: `
        <div class="share-step">
          <p class="share-instruction">Your browser downloaded ${escapeHTML(view.filename)}. Look in your downloads folder.</p>
          <p class="share-instruction">After someone signs it, they need to export a new ZIP and send that file onward. SaitoSign does not deliver the updated file for you.</p>
        </div>
      `
    };
  }
  if (step === 'share-privacy') {
    return {
      title: 'How should SaitoSign store this document?',
      body: `
        <div class="share-step">
          <div class="status-choices">
            ${choice('share-standard', 'Standard sharing', 'Your document is uploaded to SaitoSign and stored temporarily so we can distribute it to the people you invite.', true)}
            ${choice('share-encrypted', 'Encrypted sharing', 'Your document is encrypted on your device before being uploaded. SaitoSign stores and distributes the encrypted file but cannot read its contents.', false)}
          </div>
          ${error}
        </div>
      `
    };
  }
  if (step === 'share-password') {
    return {
      title: 'Create the document password',
      subtitle: 'This password is needed by everyone who wants to open or sign the document.',
      body: `
        <div class="share-step">
          <p class="share-instruction">SaitoSign does not receive or store your password. Share it with recipients separately from the document link. If the password is lost, SaitoSign cannot recover the document.</p>
          <div class="verify-form">
            <div class="verify-field">
              <label for="saitosign-share-password">Password</label>
              <input id="saitosign-share-password" type="password" data-share-password value="${escapeHTML(view.password || '')}" autocomplete="new-password">
            </div>
            <div class="verify-field">
              <label for="saitosign-share-password-confirm">Confirm password</label>
              <input id="saitosign-share-password-confirm" type="password" data-share-password-confirm value="${escapeHTML(view.confirm || '')}" autocomplete="new-password">
            </div>
          </div>
          ${error}
        </div>
      `
    };
  }
  if (step === 'share-recipients') {
    return {
      title: 'Ready to share document?',
      subtitle: `The following email addresses will receive an invitation with a link to access this document and verify their email address. They have ${SIGNING_DAYS} business days to sign. We'll email you before time runs out, so you can give them longer. Unsigned documents are then deleted.`,
      body: `
        <div class="share-step">
          ${recipientsHTML(view)}
          <div class="verify-field share-sender">
            <label for="saitosign-sender-email">Your email, so we can send you the signed copy</label>
            <input id="saitosign-sender-email" type="email" data-sender-email value="${escapeHTML(view.senderEmail || '')}" autocomplete="email" placeholder="you@example.com">
          </div>
          ${error}
        </div>
      `
    };
  }
  if (step === 'share-progress') {
    const working = view.outcome !== 'failed';
    const detail = working
      ? `<div class="share-progress-copy"><p class="share-status">${escapeHTML(view.detail || 'Preparing your document...')}</p><p class="share-elapsed"></p></div>`
      : '';
    const retry = view.outcome === 'failed'
      ? '<button type="button" class="share-backup-button" data-publish-action="share-retry-upload">Retry</button>'
      : '';
    return {
      title: 'Sharing your document',
      body: `
        <div class="share-step share-result">
          <div class="share-confirm">
            ${working ? '<div class="share-spinner" role="status" aria-label="Working"></div>' : ''}
            <p class="share-status">Sharing your document</p>
            ${detail}
            ${error}
            ${retry}
          </div>
        </div>
      `
    };
  }
  if (step === 'share-sent') {
    const sent = view.outcome === 'success';
    // QA 23 Dec: a mistyped address went unnoticed, so list where it went.
    const invited = sent ? (view.recipients || []).filter((recipient) => !recipient.signed) : [];
    const link = view.link
      ? `
        <div class="share-link-field">
          <input type="text" readonly value="${escapeHTML(view.link)}" aria-label="Sharing link">
          <button type="button" class="share-copy" data-publish-action="share-copy" aria-label="${view.copied ? 'Copied' : 'Copy link'}">
            <i class="fa-solid ${view.copied ? 'fa-check' : 'fa-copy'}" aria-hidden="true"></i>
          </button>
        </div>
      `
      : '';
    return {
      title: '',
      body: `
        <div class="share-step share-result">
          <div class="share-confirm">
            <i class="fa-solid fa-circle-check share-mark" aria-hidden="true"></i>
            <p class="share-status">${sent ? 'Your document has been sent' : 'Your document is ready to share'}</p>
            <p class="share-instruction">${escapeHTML(sent
              ? (invited.length ? 'Invitation emails have been sent to:' : 'Invitation emails have been sent to your recipients.')
              : 'SaitoSign could not send the invitation emails.')}</p>
            ${invited.length ? `${recipientsHTML({ recipients: invited })}
            <p class="share-instruction">Is an address wrong? That person will not get the email. Start again with the right address.</p>` : ''}
            ${link}
            <p class="share-instruction">${sent
              ? `You may also send others the above link (${validity(view)}).`
              : `Share this link instead (${validity(view)})`}</p>
            ${afterSending(view)}
          </div>
        </div>
      `
    };
  }
  if (step === 'share-unlock') {
    return {
      title: 'This document is password protected',
      subtitle: 'The document has been encrypted by the person who shared it with you. Enter the password they provided to decrypt and view the document.',
      body: `
        <div class="share-step">
          <div class="verify-field">
            <label for="saitosign-share-unlock">Password</label>
            <input id="saitosign-share-unlock" type="password" data-share-password value="${escapeHTML(view.password || '')}" autocomplete="current-password">
          </div>
          ${error}
        </div>
      `
    };
  }
  if (step === 'share-retry') {
    return {
      title: view.heading || 'Signature saved locally — upload required',
      subtitle: view.detail || '',
      body: `
        <div class="share-step">
          ${view.needsPassword ? `
            <div class="verify-field">
              <label for="saitosign-share-retry-password">Password</label>
              <input id="saitosign-share-retry-password" type="password" data-share-password value="${escapeHTML(view.password || '')}" autocomplete="current-password">
            </div>
          ` : ''}
          ${error}
        </div>
      `
    };
  }
  return {
    title: 'How do you want to share this with others?',
    body: `
      <div class="share-step">
        <div class="status-choices">
          ${choice('share-manual', 'I want to export a file for manual distribution.', 'Export a ZIP file and send it yourself. The document is not uploaded.', false)}
          ${choice('share-assisted', 'I want the server to email links.', 'Upload the document and email a link to each recipient.', true)}
        </div>
        ${error}
      </div>
    `
  };
}

module.exports = shareFlowSlide;
