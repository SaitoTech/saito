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

// Other Saito apps worth knowing about (Arnold, 31 Dec). Talk is direct
// (WebRTC), but a Saito server introduces the callers and passes the encrypted
// call along when a direct link is not possible, so do not write "no server".
// Saito Docs is left out until its pages say Saito: they say CryptDrive and
// CryptPad, which confused people who had just clicked a Saito link.
const APPS = [
  {
    icon: 'fa-solid fa-video', url: 'https://saito.io/videocall',
    question: 'Need a face-to-face video call?',
    text: 'Saito Talk connects callers directly whenever it can, and calls are always encrypted. No login.',
    link: 'Open Saito Talk'
  }
];

// Opens in this tab: a second Saito tab would ask which tab holds the wallet.
function appHTML(app) {
  return `
    <li>
      <i class="${app.icon}" aria-hidden="true"></i>
      <div>
        <p class="shortcut-title">${app.question}</p>
        <p>${app.text}</p>
        <a class="shortcut-link" href="${app.url}">${app.link}</a>
      </div>
    </li>
  `;
}

function shortcutHTML() {
  if (!shortcutWanted()) return '';
  return `
    <ul class="saitosign-shortcut" aria-label="More you can do, free">
      <li>
        <i class="fa-solid fa-file-signature" aria-hidden="true"></i>
        <div>
          <p class="shortcut-title">Need something signed yourself?</p>
          <p>SaitoSign is free, with no account. Save a shortcut so it's there next time.</p>
          <div class="shortcut-actions">
            <button type="button" class="saito-button-primary" data-shortcut="add">Save a shortcut</button>
            <button type="button" class="saito-button-secondary" data-shortcut="no">No thanks</button>
          </div>
          <div class="shortcut-steps" role="status"></div>
        </div>
      </li>
      ${APPS.map(appHTML).join('')}
    </ul>
  `;
}

function closeCards() {
  document.querySelectorAll('.saitosign-shortcut').forEach((card) => card.remove());
}

function showSaved() {
  document.querySelectorAll('.saitosign-shortcut .shortcut-actions').forEach((actions) => {
    actions.innerHTML = '<p role="status">Saved. Open SaitoSign from its icon next time.</p>';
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
        showSaved();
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

module.exports = { shortcutHTML, shortcutWanted, installShortcut, deviceKind, stepsHTML, APPS, STORAGE_KEY };
