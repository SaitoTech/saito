const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const { looksDerived, forgetContact } = require('../../known-signers');
const { attachContactList } = require('../contact-list');
const FieldTemplate = require('./field.template');
const DeletePrompt = require('./delete');
const { pdfEntries } = require('../../document');

class FieldOverlay {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod, true);
    this.overlay.class = 'saito-overlay saitosign-overlay';
    this.hooks = {};
    this.deletePrompt = null;
  }

  render(view, hooks = {}) {
    this.hooks = hooks;
    this.view = view;
    this.overlay.show(FieldTemplate(view), () => {
      this.unbindKeys();
      if (this.hooks.onClose) {
        this.hooks.onClose();
      }
    });
    this.attachEvents();
    this.bindKeys();
  }

  close() {
    this.unbindKeys();
    if (this.deletePrompt) {
      const prompt = this.deletePrompt;
      this.deletePrompt = null;
      prompt.close();
    }
    this.overlay.close();
  }

  askDelete() {
    if (this.deletePrompt || !this.view?.replicated) {
      return;
    }
    const prompt = new DeletePrompt(this.app, this.mod);
    this.deletePrompt = prompt;
    prompt.render(
      {
        label: this.view.item_label || '',
        documentName: this.view.document_name || '',
        documentCount: pdfEntries(this.mod.document).length
      },
      {
        onChoose: (scope) => {
          this.deletePrompt = null;
          if (this.hooks.onRemove) {
            this.hooks.onRemove(scope);
          }
        },
        onDismiss: () => {
          this.deletePrompt = null;
        }
      }
    );
  }

  bindKeys() {
    this.unbindKeys();
    this.onKeyDown = (event) => {
      const form = document.querySelector('.saitosign-field');
      if (!form || !form.isConnected || event.isComposing) {
        return;
      }
      if (document.querySelector('.saitosign-delete')) {
        return;
      }
      const target = event.target;
      if (target && target.closest && target.closest('.saito-overlay-closebox')) {
        return;
      }

      if (typeof target?.contactListKey === 'function' && target.contactListKey(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }

      if (event.key === 'Delete') {
        if (isTypingTarget(target) || !this.view?.existing || !this.view?.editable || !this.hooks.onRemove) {
          return;
        }
        if (form.dataset.deleting === '1') {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        if (this.view?.replicated) {
          this.askDelete();
          return;
        }
        form.dataset.deleting = '1';
        Promise.resolve(
          typeof sconfirm === 'function' ? sconfirm('Delete this?') : window.confirm('Delete this?')
        )
          .then((confirmed) => {
            if (confirmed && this.hooks.onRemove) {
              this.hooks.onRemove();
            }
          })
          .finally(() => {
            form.dataset.deleting = '';
          });
        return;
      }

      if (event.key !== 'Enter') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (typeof form.requestSubmit === 'function') {
        form.requestSubmit();
      } else {
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
      }
    };
    document.addEventListener('keydown', this.onKeyDown, true);
  }

  unbindKeys() {
    if (!this.onKeyDown) {
      return;
    }
    document.removeEventListener('keydown', this.onKeyDown, true);
    this.onKeyDown = null;
  }

  attachEvents() {
    const form = document.querySelector('.saitosign-field');
    if (!form) {
      return;
    }

    form.knownSigners = this.view?.known_signers || [];
    const signer_select = form.querySelector('[data-field-signer]');
    const type_select = form.querySelector('[data-field-type]');
    const extra = form.querySelector('.new-signer');
    const refreshMode = () => {
      const button = form.querySelector('.actions button.primary');
      const view = this.view;
      if (!button || !view?.can_sign) {
        return;
      }
      const type = baseFieldType(type_select?.value);
      const chosen = signer_select.value;
      const sign =
        !view.already_signed &&
        (type === 'signature' || type === 'initial') &&
        chosen === String(view.sign_index);
      button.textContent = sign ? 'Sign' : (view.existing ? 'Save' : 'Add box');
      button.dataset.mode = sign ? 'sign' : 'confirm';
    };

    const preview = () => {
      if (this.hooks.onPreview) {
        this.hooks.onPreview(form);
      }
    };

    const refreshDisclosure = () => {
      const ready = signerReady(form);
      const what = form.querySelector('.what');
      if (what) {
        what.hidden = !ready;
      }
      if (type_select && !ready) {
        type_select.value = '';
      } else if (type_select && !type_select.value) {
        type_select.value = 'signature';
      }
      refreshMode();
      preview();
    };

    signer_select.addEventListener('change', () => {
      extra.hidden = signer_select.value !== 'new';
      showError(form, '');
      refreshDisclosure();
      if (!extra.hidden) {
        form.querySelector('[data-signer-name]')?.focus();
      }
    });

    form.querySelector('[data-signer-name]')?.addEventListener('input', (event) => {
      fillCompanion(form, event.target);
      showError(form, '');
      refreshDisclosure();
    });
    form.querySelector('[data-signer-email]')?.addEventListener('input', (event) => {
      fillCompanion(form, event.target);
      showError(form, '');
      refreshDisclosure();
    });

    const name_input = form.querySelector('[data-signer-name]');
    const email_input = form.querySelector('[data-signer-email]');
    attachContactList({
      list: form.querySelector('#saitosign-contacts'),
      inputs: [name_input, email_input].filter(Boolean),
      people: form.knownSigners,
      onForget: (person) => forgetContact(this.app, person.email),
      onChoose: (person) => {
        email_input.value = person.email;
        const named = !looksDerived(person.name, person.email);
        name_input.value = named ? person.name : '';
        showError(form, '');
        refreshDisclosure();
        if (!named) {
          name_input.focus();
        }
      }
    });

    type_select?.addEventListener('change', () => {
      showError(form, '');
      refreshMode();
      preview();
    });

    if (!extra.hidden) {
      form.querySelector('[data-signer-name]')?.focus();
    }

    const remove = form.querySelector('[data-remove-field]');
    if (remove) {
      remove.onclick = (event) => {
        event.preventDefault();
        if (this.view?.replicated) {
          this.askDelete();
          return;
        }
        if (this.hooks.onRemove) {
          this.hooks.onRemove();
        }
      };
    }

    const commit = async (event) => {
      event.preventDefault();
      if (form.dataset.saving === '1') {
        return;
      }
      form.dataset.saving = '1';
      const mode = form.querySelector('.actions button.primary')?.dataset.mode;
      if (mode !== 'sign') {
        const problem = validateFieldForm(form);
        if (problem) {
          showError(form, problem);
          form.dataset.saving = '';
          return;
        }
      }
      showError(form, '');
      let saved = false;
      try {
        if (mode === 'sign' && this.hooks.onSign) {
          saved = await this.hooks.onSign();
        } else if (this.hooks.onSave) {
          saved = this.hooks.onSave(form);
        }
      } catch (err) {
        saved = false;
      }
      if (!saved) {
        form.dataset.saving = '';
      }
    };

    form.addEventListener('submit', commit);
    const place = form.querySelector('.actions button.primary');
    if (place) {
      place.addEventListener('click', commit);
    }
  }
}

function fillCompanion(form, source) {
  const known = form?.knownSigners;
  if (!Array.isArray(known) || !source) {
    return;
  }
  const value = source.value.trim();
  if (!value) {
    return;
  }
  const email = isEmailAddress(value) ? value.toLowerCase() : '';
  let match = null;
  if (email) {
    match = known.find((person) => person.email === email) || null;
  } else {
    const named = known.filter((person) => person.name.toLowerCase() === value.toLowerCase());
    match = named.length === 1 ? named[0] : null;
  }
  if (!match) {
    return;
  }
  const nameInput = form.querySelector('[data-signer-name]');
  const emailInput = form.querySelector('[data-signer-email]');
  if (source === nameInput && emailInput && !emailInput.value.trim()) {
    emailInput.value = match.email;
  }
  // QA M5: never overwrite a name the user already typed. Overwriting it
  // turned "Cal" + Arnold's email into a second "Arnold" box, which the
  // duplicate-email check then merged silently. With the typed name kept,
  // that check now warns instead.
  // QA 21 Dec: and never fill in a name that was only made from the email.
  if (source === emailInput && nameInput && !nameInput.value.trim() && !looksDerived(match.name, match.email)) {
    nameInput.value = match.name;
  }
}

function signerReady(form) {
  const chosen = form.querySelector('[data-field-signer]')?.value;
  if (chosen === 'new') {
    const name = form.querySelector('[data-signer-name]')?.value.trim() || '';
    const email = form.querySelector('[data-signer-email]')?.value.trim() || '';
    return Boolean(name && isEmailAddress(email));
  }
  return chosen !== '' && chosen != null;
}

function validateFieldForm(form) {
  const chosen = form.querySelector('[data-field-signer]')?.value;
  if (chosen === 'new') {
    const name = form.querySelector('[data-signer-name]')?.value.trim() || '';
    const email = form.querySelector('[data-signer-email]')?.value.trim() || '';
    if (!name || !email) {
      return 'Enter a name and email for the new signer.';
    }
    if (!isEmailAddress(email)) {
      return 'Enter a valid email address.';
    }
  } else if (chosen === '' || chosen == null) {
    return 'Choose who this field is for.';
  }

  const what = form.querySelector('.what');
  const typeSelect = form.querySelector('[data-field-type]');
  if (!typeSelect || what?.hidden) {
    return 'Choose who this field is for before selecting a field type.';
  }
  const type = baseFieldType(typeSelect.value);
  if (type !== 'signature' && type !== 'date' && type !== 'initial') {
    return 'Please choose what this user should do.';
  }
  return '';
}

function baseFieldType(type) {
  return type === 'signature-all' ? 'signature' : type === 'initial-all' ? 'initial' : type;
}

function showError(form, message) {
  const slot = form.querySelector('[data-form-error]');
  if (!slot) {
    return;
  }
  slot.hidden = !message;
  slot.textContent = message || '';
}

function isEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function isTypingTarget(target) {
  if (!target) {
    return false;
  }
  if (typeof target.matches === 'function' && target.matches('input, textarea, select')) {
    return true;
  }
  return Boolean(target.closest && target.closest('input, textarea, select'));
}

module.exports = FieldOverlay;
