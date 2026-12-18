// QA: floating "?" help button for lay users.
//
// One round button at the bottom-right of every SaitoSign screen. It opens a
// side panel with:
//   1. "What to do on this screen" - short tips for the step the user is on,
//      worked out from what is currently on the page (no changes to the
//      existing flows are needed);
//   2. a short FAQ;
//   3. a way to ask for help.
// The first time someone uses SaitoSign on a device, the panel opens once on
// its own with the three basic steps; "Don't show again" turns that off.

const STORAGE_KEY = 'saitosign_help_seen';
const SUPPORT_EMAIL = 'support@saito.tech';

const TIPS = {
  upload: {
    title: 'Getting started',
    steps: [
      'Drag a PDF onto the box, or click it to choose a file.',
      'Next you will click on the page wherever someone needs to sign.',
      'Finally you send it. Everyone gets an email with a link to sign.'
    ]
  },
  prepare: {
    title: 'Placing signature boxes',
    steps: [
      'Click on the page where someone must sign. Choose who signs and whether it is a signature or a date box.',
      'Drag a box to move it. Click a box to change it or delete it.',
      'Each person gets their own colour. When every box is placed, click Continue.'
    ]
  },
  send: {
    title: 'Sending the document',
    steps: [
      'Check the list of signers and their email addresses.',
      'Enter your own email so we can send you the signed copy.',
      'Click Continue. Each signer gets an email with a link. If you are also a signer, choose "Sign it now".'
    ]
  },
  verify: {
    title: 'Confirming who you are',
    steps: [
      'We email you a code to prove the email address is yours.',
      'Click the link in that email, or copy the code and paste it here.',
      'No email after a minute? Check your spam or junk folder.'
    ]
  },
  sign: {
    title: 'Signing',
    steps: [
      'Click each orange box to sign it, or use "Sign All Pages".',
      'Each box turns green and shows your name once signed. Date boxes are filled in automatically when everyone has finished signing.',
      'When every box is green, click the button at the bottom of the left panel.'
    ]
  },
  done: {
    title: 'All done',
    steps: [
      'Download your signed copy now and keep it safe.',
      'Everyone also gets the signed copy by email once all parties have signed.',
      'The download is a PDF; the "evidence package" ZIP holds the cryptographic proof.'
    ]
  }
};

const FAQ = [
  ['Is this legally binding?', 'Electronic signatures are accepted for most agreements in most countries. Some documents (for example certain property transfers or wills) may need a wet signature or witness. If in doubt, ask your lawyer.'],
  ['Where is my document stored?', 'If you send by link, an encrypted copy is kept on the SaitoSign server only until everyone has signed and for a short time afterwards. If you export the file instead, it never leaves your hands.'],
  ['What does the blockchain record prove?', 'Each signature is tied to a cryptographic key and to the exact version of the document. Anyone can later check that the document has not been changed and who signed it.'],
  ['I started on my phone. Can I finish on my laptop?', 'Yes. Open the same link on your laptop and confirm your email address again. Your place will move to that device.'],
  ['The link has expired. What now?', 'Ask the sender to send the document again.'],
  ['Someone else\'s name is shown, not mine.', 'This link was meant for someone else. Close the page and ask the sender to add you.']
];

function currentContext() {
  if (document.querySelector('.saitosign-publish .verify-flow, .saitosign-who, .saitosign-identity')) return 'verify';
  if (document.querySelector('[data-sender-email], .share-recipient-table')) return 'send';
  if (document.querySelector('[data-publish-action="download-completed"]')) return 'done';
  if (document.querySelector('.dropzone')) return 'upload';
  if (document.querySelector('[data-awaiting-identity]')) return 'verify';
  if (document.querySelector('.pdf-page .field.signed, .rail .row.signed') || document.querySelector('[data-open-field]') && !document.querySelector('[data-add-field]')) return 'sign';
  return 'prepare';
}

function escapeHTML(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function panelHTML(context, firstRun) {
  const tip = TIPS[context] || TIPS.prepare;
  const steps = tip.steps.map((step) => `<li>${escapeHTML(step)}</li>`).join('');
  const faq = FAQ.map(([q, a]) => `<details><summary>${escapeHTML(q)}</summary><p>${escapeHTML(a)}</p></details>`).join('');
  const intro = firstRun
    ? `<p class="saitosign-help-intro">Welcome to SaitoSign. Three steps: <b>upload</b> a PDF, <b>place</b> signature boxes, <b>send</b> it. You can open this help any time with the ? button.</p>`
    : '';
  return `
    <div class="saitosign-help-head">
      <p class="saitosign-help-title">Help</p>
      <button type="button" class="saitosign-help-close" data-help-close aria-label="Close help">&times;</button>
    </div>
    ${intro}
    <section>
      <p class="saitosign-help-section">What to do on this screen: ${escapeHTML(tip.title)}</p>
      <ol>${steps}</ol>
    </section>
    <section>
      <p class="saitosign-help-section">Common questions</p>
      ${faq}
    </section>
    <section>
      <p class="saitosign-help-section">Still stuck?</p>
      <p>Email <a href="mailto:${SUPPORT_EMAIL}?subject=SaitoSign%20help">${SUPPORT_EMAIL}</a> and tell us which screen you are on.</p>
    </section>
    ${firstRun ? '<label class="saitosign-help-dismiss"><input type="checkbox" data-help-dismiss checked> Don\'t show this automatically again</label>' : ''}
  `;
}

class Help {
  constructor() {
    this.open = false;
  }

  install() {
    if (typeof document === 'undefined' || document.querySelector('.saitosign-help-button')) {
      return;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'saitosign-help-button';
    button.setAttribute('aria-label', 'Help');
    button.textContent = '?';
    button.addEventListener('click', () => (this.open ? this.hide() : this.show(false)));
    document.body.appendChild(button);

    let seen = false;
    try { seen = localStorage.getItem(STORAGE_KEY) === '1'; } catch (err) { seen = true; }
    if (!seen) {
      setTimeout(() => this.show(true), 800);
    }
  }

  show(firstRun) {
    this.hide();
    const panel = document.createElement('aside');
    panel.className = 'saitosign-help-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'SaitoSign help');
    panel.innerHTML = panelHTML(currentContext(), firstRun);
    panel.addEventListener('click', (event) => {
      if (event.target.closest('[data-help-close]')) this.hide();
    });
    document.body.appendChild(panel);
    this.panel = panel;
    this.firstRun = firstRun;
    this.open = true;
  }

  hide() {
    if (this.panel) {
      if (this.firstRun) {
        const dismiss = this.panel.querySelector('[data-help-dismiss]');
        try { if (!dismiss || dismiss.checked) localStorage.setItem(STORAGE_KEY, '1'); } catch (err) {}
      }
      this.panel.remove();
      this.panel = null;
    }
    this.open = false;
  }
}

module.exports = Help;
module.exports.currentContext = currentContext;
module.exports.TIPS = TIPS;
