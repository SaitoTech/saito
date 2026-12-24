const methodsTemplate = require('./publish.methods');
const { requiredComplete } = require('./publish.flow');
const { escapeHTML } = require('./publish.escape');
const passportTemplate = require('./passport.template');

// QA: shorter, plainer wording for lay signers.
const pendingTitle = "Confirm it's you";
const pendingSubtitle = 'Before you sign, we need to check your details. Anything you provide here is attached to the signed document and shared with the other signers.';
const completeTitle = 'All done. Taking you to the document to sign.';
const completeSubtitle = 'Any photos you provided are stored with the document. Everyone who can open the document can see them.';

function emailAddress(state) {
  return state.you && state.you.email ? state.you.email : '';
}

function emailFrame() {
  return emailPanel({
    you: { email: '' },
    verificationMethods: [{ id: 'email', status: 'pending' }]
  }).replace(/\s(?:id|for|name|data-[\w-]+)(?:="[^"]*")?/g, '');
}

function emailPanel(state) {
  const email = state.verificationMethods.find((method) => method.id === 'email');
  if (email && email.status === 'verified') {
    return `
      <div class="verify-success" role="status">
        <span class="verify-success-mark" aria-hidden="true"><i class="fa-solid fa-check"></i></span>
        <div>
          <h4>Email address confirmed</h4>
          <p>Thanks. Your email address is confirmed.</p>
        </div>
      </div>
    `;
  }

  const sent = Boolean(email && email.status === 'sent');
  const ready = state.checking || sent;
  const error = state.verifyError ? `<p class="note fail">${escapeHTML(state.verifyError)}</p>` : '';
  const dev = state.devCode
    ? `<p class="dev-code">DEV MODE (no email sent) - code: <code>${escapeHTML(state.devCode)}</code></p>`
    : '';
  const submit = state.checking
    ? `<button type="button" class="verify-action accent" disabled aria-label="Checking"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i></button>`
    : `<button type="button" class="verify-action accent" data-publish-action="submit-signature"${ready ? '' : ' disabled'}>Confirm</button>`;

  return `
    <h4 class="verify-panel-title">Check your email</h4>
    <p class="verify-explain">${sent
      ? `We sent a 6-digit code to <strong>${escapeHTML(emailAddress(state))}</strong>. Type it below, or click the link in the email.`
      : "We'll email you a 6-digit code to prove this address is yours."}</p>
    <p class="verify-explain">Can't find it? Check your spam or junk folder, or send it again. It usually arrives within a minute, but some email services take longer. Any code we sent you in the last 30 minutes still works.</p>
    ${dev}
    <div class="verify-form">
      <div class="verify-field">
        <label for="saitosign-verify-email">Email address</label>
        <div class="send-row">
          <input id="saitosign-verify-email" data-verify-email type="email" value="${escapeHTML(emailAddress(state))}" aria-label="Email address" autocomplete="email" />
          <button type="button" class="verify-action accent" data-publish-action="send-email">${sent ? 'Send again' : 'Email me a code'}</button>
        </div>
      </div>
      <div class="verify-field${ready ? '' : ' waiting'}">
        <label for="saitosign-verify-code">6-digit code</label>
        <div class="send-row">
          <input id="saitosign-verify-code" data-verify-signature type="text" inputmode="numeric" placeholder="123456" value="${escapeHTML(state.pendingCode || '')}" aria-label="6-digit code" autocomplete="one-time-code"${ready && !state.checking ? '' : ' disabled'} />
          ${submit}
        </div>
      </div>
    </div>
    ${error}
  `;
}

function photoPanel(state) {
  const photo = state.verificationMethods.find((method) => method.id === 'photo');
  if (photo && photo.status === 'verified') {
    const src = photoSource(photo.photo);
    const image = src
      ? `<img class="verified-photo" src="${escapeHTML(src)}" alt="Verification photograph">`
      : '';
    return `
      <p class="heading">Your photo has been attached.</p>
      ${image}
    `;
  }

  const method = photo || { description: '' };
  return `
    <p class="heading">Take a photo.</p>
    <p>${escapeHTML(method.description)}</p>
    <p>The person who sent this document asked for it. It is stored with the document, and everyone who can open the document can see it.</p>
    <div class="send-row">
      <button type="button" class="verify-action" data-publish-action="take-photo">Take Photo</button>
    </div>
  `;
}

function passportPanel(state) {
  const method = state.verificationMethods.find((item) => item.id === 'passport');
  return `
    <p class="heading">Upload a photo of your passport or driver's licence.</p>
    <p>${escapeHTML(method?.description || '')}</p>
    ${passportTemplate(method?.image || '', state.passportError || '')}
  `;
}

function photoSource(value) {
  const src = String(value || '').trim();
  return src.startsWith('data:image/') ? src : '';
}

function verifySlide(state) {
  const upsell = state.verificationMethods.find((method) => method.id === state.upsell);
  const focus = state.focus || 'email';
  const method = state.verificationMethods.find((item) => item.id === focus);
  const panel = upsell
    ? `<p class="heading">${escapeHTML(upsell.description)}</p>`
    : focus === 'photo'
      ? photoPanel(state)
      : focus === 'passport'
        ? passportPanel(state)
        : focus === 'email'
          ? emailPanel(state)
          : `<p class="heading">${escapeHTML(method?.description || 'This verification method is not available.')}</p>`;

  const complete = requiredComplete(state);
  return {
    title: complete ? completeTitle : pendingTitle,
    subtitle: complete ? completeSubtitle : pendingSubtitle,
    body: `
      <div class="verify-flow">
        ${methodsTemplate(state.verificationMethods, state.upsell || focus)}
        <div class="detail">
          <div class="verify-panel">${panel}</div>
          <div class="verify-sizer" aria-hidden="true" inert>${emailFrame()}</div>
        </div>
      </div>
    `
  };
}

module.exports = verifySlide;
