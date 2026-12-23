const { looksDerived } = require('../known-signers');

const CONTACT_LIMIT = 6;

// QA 22 Dec: Chrome's own suggestion pop-up did not open while typing, so the
// contact list is drawn here. Matches the start of any word in the name, or
// any part of the email.
function matchContacts(people, value) {
  const wanted = String(value || '').trim().toLowerCase();
  if (!wanted) {
    return [];
  }
  return (Array.isArray(people) ? people : []).filter((person) => {
    const email = String(person?.email || '').toLowerCase();
    if (!email) {
      return false;
    }
    const name = looksDerived(person.name, email) ? '' : String(person.name || '').toLowerCase();
    return email.includes(wanted)
      || name.startsWith(wanted)
      || name.split(/[\s-]+/).some((word) => word.startsWith(wanted));
  }).slice(0, CONTACT_LIMIT);
}

// `inputs` are the name and email boxes; choosing a contact fills both.
function attachContactList({ list, inputs, people, onChoose, onForget }) {
  if (!list) {
    return;
  }
  let shown = [];
  let active = -1;

  const hide = () => {
    shown = [];
    active = -1;
    list.hidden = true;
    list.replaceChildren();
    inputs.forEach((input) => {
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
    });
  };

  const mark = (input) => {
    [...list.children].forEach((row, index) => {
      row.setAttribute('aria-selected', index === active ? 'true' : 'false');
    });
    if (active >= 0) {
      input.setAttribute('aria-activedescendant', list.children[active].id);
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  };

  const choose = (person) => {
    hide();
    onChoose(person);
  };

  const show = (input) => {
    shown = matchContacts(people, input.value);
    active = -1;
    if (!shown.length) {
      hide();
      return;
    }
    list.replaceChildren(...shown.map((person, index) => {
      const row = document.createElement('div');
      row.id = `saitosign-contact-${index}`;
      row.className = 'contact';
      row.setAttribute('role', 'option');
      const derived = looksDerived(person.name, person.email);
      [derived ? '' : person.name, person.email].filter(Boolean).forEach((text) => {
        const span = document.createElement('span');
        span.textContent = text;
        row.appendChild(span);
      });
      if (onForget) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'forget';
        remove.tabIndex = -1;
        remove.textContent = '×';
        remove.title = 'Remove from my contacts';
        remove.setAttribute('aria-label', `Remove ${person.email} from my contacts`);
        remove.addEventListener('mousedown', (event) => {
          event.preventDefault();
          event.stopPropagation();
          onForget(person);
          people.splice(people.indexOf(person), 1);
          show(input);
        });
        row.appendChild(remove);
      }
      // mousedown, not click: the box would lose focus and hide the list first.
      row.addEventListener('mousedown', (event) => {
        event.preventDefault();
        choose(person);
      });
      return row;
    }));
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    mark(input);
  };

  inputs.forEach((input) => {
    input.addEventListener('input', () => show(input));
    input.addEventListener('blur', hide);
    // Returns true when the key was used by the list.
    input.contactListKey = (key) => {
      if (!shown.length) {
        return false;
      }
      if (key === 'ArrowDown' || key === 'ArrowUp') {
        const step = key === 'ArrowDown' ? 1 : -1;
        active = active < 0 && step < 0 ? shown.length - 1 : (active + step + shown.length) % shown.length;
        mark(input);
        return true;
      }
      if (key === 'Enter' && active >= 0) {
        choose(shown[active]);
        return true;
      }
      if (key === 'Escape') {
        hide();
        return true;
      }
      return false;
    };
  });
}

module.exports = { matchContacts, attachContactList };
