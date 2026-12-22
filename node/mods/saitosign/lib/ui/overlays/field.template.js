const { looksDerived } = require('../../known-signers');

function escapeHTML(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// QA 20 Dec: one suggestion per person in each box. Typing the start of a
// name offers "Arnold Shuchat  ashuchat@gmail.com"; typing the start of an
// email offers the address with the name beside it. The note says where the
// list comes from, since people asked whether a contact list was kept.
function knownSignerList(people) {
  const list = Array.isArray(people) ? people : [];
  if (!list.length) {
    return '';
  }
  // A name that is only the first part of the email is not worth suggesting.
  const names = list.filter((person) => !looksDerived(person.name, person.email)).map((person) => `<option value="${escapeHTML(person.name)}" label="${escapeHTML(person.email)}"></option>`).join('');
  const emails = list.map((person) => `<option value="${escapeHTML(person.email)}" label="${escapeHTML(person.name)}"></option>`).join('');
  return `<datalist id="saitosign-known-signers-field">${names}</datalist>
        <datalist id="saitosign-known-signers-email">${emails}</datalist>
        <p class="contacts-hint">Start typing to pick from people you have sent documents to. This list is kept only on this device.</p>`;
}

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
        <input data-signer-name type="text" placeholder="Full name" value="${escapeHTML(view.new_name || '')}" aria-label="Signer name" autocomplete="name" list="saitosign-known-signers-field" />
        <input data-signer-email type="email" placeholder="Email address" value="${escapeHTML(view.new_email || '')}" aria-label="Signer email" autocomplete="off" list="saitosign-known-signers-email" />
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
