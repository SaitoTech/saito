function escapeHTML(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Suggestions are drawn by ../contact-list.js. The note says where the list
// comes from, since people asked whether a contact list was kept.
function knownSignerList(people) {
  const list = Array.isArray(people) ? people : [];
  if (!list.length) {
    return '';
  }
  return `<div id="saitosign-contacts" class="contacts" role="listbox" aria-label="Your contacts" hidden></div>
        <p class="contacts-hint">Start typing to pick from people you have sent documents to. This list is kept only on this device.</p>`;
}

// QA 23 Dec: browsers and password managers offered the user's own accounts on
// top of the contact list. They ignore autocomplete="off" on an email box, so
// these are plain text boxes marked as holding a one-time value, and the
// contact list opens above them, since those pop-ups open below.
function fieldTemplate(view) {
  const chooseNew = Boolean(view.choose_new);
  const signerReady = view.signer_ready !== false;
  const type = String(view.type || '');
  const types = [
    ['signature', 'Signature'],
    ['signature-all', 'Signature – on all pages'],
    // QA (decision with David): no separate "initials" option. A signature
    // box can be drawn as small as needed. Older documents with initial
    // fields still open, sign and print as before.
    ['date', 'Date (filled in when signing is complete)']
  ]
    .map(([value, label]) => {
      const selected = type === value ? ' selected' : '';
      const disabled = value === '' ? ' disabled' : '';
      return `<option value="${value}"${selected}${disabled}>${label}</option>`;
    })
    .join('');

  const signers = view.signers
    .map((signer) => {
      const selected = !chooseNew && signer.index === view.signer_index ? ' selected' : '';
      return `<option value="${signer.index}"${selected}>${escapeHTML(signer.name)}</option>`;
    })
    .join('');

  const remove = view.existing && view.editable
    ? '<button type="button" data-remove-field aria-label="Delete"><i class="fa-solid fa-trash" aria-hidden="true"></i></button>'
    : '';
  // QA: plain wording. "Confirm" did not say what would happen.
  const primary = view.can_sign ? 'Sign' : (view.existing ? 'Save' : 'Add box');
  const mode = view.can_sign ? 'sign' : 'confirm';
  const disabled = view.editable ? '' : ' disabled';
  const submit = view.editable || view.can_sign
    ? `<button type="submit" class="primary" data-mode="${mode}">${primary}</button>`
    : '';

  return `
    <form class="saitosign-field" autocomplete="off">
      <label>
        Who signs here?
        <select data-field-signer${disabled}>
          ${signers}
          <option value="new"${chooseNew ? ' selected' : ''}>+ Add a person</option>
        </select>
      </label>
      <div class="new-signer"${chooseNew ? '' : ' hidden'}>
        <input data-signer-name name="signer-who" type="text" placeholder="Full name" value="${escapeHTML(view.new_name || '')}" aria-label="Signer name" autocomplete="one-time-code" autocapitalize="words" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore="true" data-form-type="other" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="saitosign-contacts" />
        <input data-signer-email name="signer-where" type="text" inputmode="email" placeholder="Email address" value="${escapeHTML(view.new_email || '')}" aria-label="Signer email" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore="true" data-form-type="other" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="saitosign-contacts" />
        ${knownSignerList(view.known_signers)}
      </div>
      <div class="what"${signerReady ? '' : ' hidden'}>
        <select data-field-type aria-label="What should this user do?"${disabled}>${types}</select>
      </div>
      <p class="form-error" data-form-error hidden></p>
      <div class="actions">
        ${remove}
        ${submit}
      </div>
    </form>
  `;
}

module.exports = fieldTemplate;
