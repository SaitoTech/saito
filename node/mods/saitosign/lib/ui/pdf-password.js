// QA 23 Dec: asks for the password of a locked PDF. The password is used once,
// on this device, to open the file. It is not kept and not sent anywhere.
function askPdfPassword({ name, wrong = false } = {}) {
  if (typeof document === 'undefined' || typeof document.createElement('dialog').showModal !== 'function') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'saitosign-pdf-password';
    dialog.innerHTML = `
      <form>
        <h3>This PDF is locked</h3>
        <p><strong data-name></strong> needs a password to open.</p>
        <label>Password
          <input type="password" autocomplete="off" data-1p-ignore data-lpignore="true" data-bwignore="true" />
        </label>
        <p class="wrong" role="alert"></p>
        <p class="hint">The password is used only on this device and is not saved. The document you send will open without a password.</p>
        <div class="buttons">
          <button type="button" data-cancel>Cancel</button>
          <button type="submit" class="accent">Open</button>
        </div>
      </form>`;
    dialog.querySelector('[data-name]').textContent = name || 'This file';
    dialog.querySelector('.wrong').textContent = wrong ? 'That password did not open the file. Please try again.' : '';
    const input = dialog.querySelector('input');
    const finish = (value) => {
      input.value = '';
      dialog.remove();
      resolve(value);
    };
    dialog.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      if (input.value) {
        finish(input.value);
      }
    });
    dialog.querySelector('[data-cancel]').addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    document.body.appendChild(dialog);
    dialog.showModal();
    input.focus();
  });
}

module.exports = { askPdfPassword };
