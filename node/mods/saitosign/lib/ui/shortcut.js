// "Keep SaitoSign handy" (Arnold, 31 Dec): once somebody has finished a
// document, invite them to save a shortcut so they come back. Browsers that
// can add one themselves do it from the button; the others get one short
// instruction. "No thanks" and a saved shortcut both end it on this device.
const STORAGE_KEY = 'saitosign_shortcut';
let installPrompt = null;
let listening = false;

function remember(value) {
  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch (err) {}
}

function shortcutWanted() {
  try {
    if (localStorage.getItem(STORAGE_KEY)) return false;
  } catch (err) {
    return false;
  }
  // Already opened from a shortcut.
  return !(typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && ['standalone', 'minimal-ui'].some((mode) => window.matchMedia(`(display-mode: ${mode})`).matches));
}

function deviceKind(nav = typeof navigator === 'undefined' ? {} : navigator) {
  const agent = String(nav.userAgent || '');
  // iPads say they are Macs, but only iPads have a touch screen.
  if (/iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && Number(nav.maxTouchPoints) > 1)) return 'apple';
  if (/Android/.test(agent)) return 'android';
  return 'computer';
}

// The address in the bar can be a private document link that expires, so
// computers get a clean link to drag instead of "bookmark this page".
function stepsHTML(kind) {
  if (kind === 'apple') {
    return '<p>Tap the <strong>Share</strong> button in your browser, then <strong>Add to Home Screen</strong>.</p>';
  }
  if (kind === 'android') {
    return '<p>Open your browser\'s <strong>menu</strong>, then tap <strong>Add to Home screen</strong>.</p>';
  }
  return '<p>Drag this link to your bookmarks bar: <a class="shortcut-link" href="/saitosign">SaitoSign</a></p>';
}

function shortcutHTML() {
  if (!shortcutWanted()) return '';
  return `
    <section class="saitosign-shortcut" aria-label="Save a shortcut to SaitoSign">
      <img src="/saito/img/touch/pwa-192x192.png" alt="" width="48" height="48">
      <div>
        <p class="shortcut-title">Need something signed yourself?</p>
        <p>SaitoSign is free, with no account. Save a shortcut so it's there next time.</p>
        <div class="shortcut-actions">
          <button type="button" class="saito-button-primary" data-shortcut="add">Save a shortcut</button>
          <button type="button" class="saito-button-secondary" data-shortcut="no">No thanks</button>
        </div>
        <div class="shortcut-steps" role="status"></div>
      </div>
    </section>
  `;
}

function closeCards(message) {
  document.querySelectorAll('.saitosign-shortcut').forEach((card) => {
    if (message) {
      card.innerHTML = `<p role="status">${message}</p>`;
    } else {
      card.remove();
    }
  });
}

async function onClick(event) {
  const button = event.target.closest?.('[data-shortcut]');
  if (!button) return;
  event.preventDefault();
  if (button.dataset.shortcut === 'no') {
    remember('no');
    closeCards();
    return;
  }
  if (installPrompt) {
    const prompt = installPrompt;
    installPrompt = null; // a browser lets each one be used once
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice?.outcome === 'accepted') {
        remember('saved');
        closeCards('Saved. Open SaitoSign from its icon next time.');
        return;
      }
    } catch (err) {}
  }
  const steps = button.closest('.saitosign-shortcut')?.querySelector('.shortcut-steps');
  if (steps) steps.innerHTML = stepsHTML(deviceKind());
}

function installShortcut() {
  if (listening || typeof window === 'undefined' || typeof document === 'undefined') return;
  listening = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    // Hold the browser's own banner back; ours comes after a finished document.
    event.preventDefault();
    installPrompt = event;
  });
  window.addEventListener('appinstalled', () => remember('saved'));
  document.addEventListener('click', onClick);
}

module.exports = { shortcutHTML, shortcutWanted, installShortcut, deviceKind, stepsHTML, STORAGE_KEY };
