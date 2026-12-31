// QA: floating "?" help button for lay users.
//
// One round button at the bottom-right of every SaitoSign screen. It opens a
// side panel with:
//   1. "What to do on this screen" - short tips for the step the user is on,
//      worked out from what is currently on the page (no changes to the
//      existing flows are needed);
//   2. a short FAQ;
//   3. a way to ask for help.
// The first time someone uses SaitoSign on a device, a small hint appears next
// to the button for a few seconds. (Opening the whole panel by itself covered
// the upload box on phones and showed sender steps to signers.)

const { retentionPhrase } = require('../share-protocol');

const STORAGE_KEY = 'saitosign_help_seen';
const SUPPORT_EMAIL = 'support@saito.tech';

const TIPS = {
  upload: {
    title: 'Getting started',
    steps: [
      'Drag a PDF, photo or scan onto the box, or click it to choose a file. Save Word documents as a PDF first.',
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
      'We email you a 6-digit code to prove the email address is yours.',
      'Type the code here, or click the link in that email.',
      'No email after a minute? Check your spam or junk folder, then use "Send again".'
    ]
  },
  sign: {
    title: 'Signing',
    steps: [
      'We take you to each of your boxes in turn. Click Sign, or "Sign all" to sign every box at once.',
      'Each box turns green and shows your name once signed. Date boxes are filled in automatically when everyone has finished signing.',
      'When your last box is signed, your signature is sent automatically. You can then close the page.'
    ]
  },
  done: {
    title: 'All done',
    steps: [
      'Download the signed document now and keep it safe.',
      'Everyone also gets the signed copy by email once all parties have signed.',
      'The certificate records who signed and when. Keep it with the document, or choose "Both as one PDF" for a final contract.'
    ]
  }
};

const FAQ = [
  ['Is this legally binding?', 'Electronic signatures are accepted for most agreements in most countries. Some documents (for example certain property transfers or wills) may need a wet signature or witness. If in doubt, ask your lawyer.'],
  ['Where is my document stored?', `If you send by link, a copy is kept on the SaitoSign server. Signers have 5 business days, and the sender can give them more. Once everyone has signed, it is deleted after ${retentionPhrase()}. If you export the file instead, it never leaves your hands.`],
  ['What does the blockchain record prove?', 'When everyone has signed, a fingerprint of the document and its signatures is recorded on the Saito blockchain. The ID is printed at the foot of each page of the signed PDF; click it to see the record. It shows that exactly this version, with these signatures, existed at that time. The document, names and emails are not on the blockchain.'],
  ['How do I make a counter-offer?', 'Upload the signed PDF. Choose Strikeout and drag across the old price, then choose Text, click beside it and type the new one. Click the change and choose "Add initials" to put a small signing box beside it for each person. Your changes are locked in when you send it.'],
  ['How do I know a signed PDF has not been changed?', 'Click the Saito blockchain ID at the foot of any page, or go to this site and add /saitosign/check to the address. Drop the PDF there. It tells you whether it is the exact file SaitoSign made after everyone signed. Your PDF is not uploaded.'],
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
      setTimeout(() => this.hint(), 1200);
    }
  }

  hint() {
    if (this.open || document.querySelector('.saitosign-help-hint')) {
      return;
    }
    const bubble = document.createElement('div');
    bubble.className = 'saitosign-help-hint';
    bubble.setAttribute('role', 'status');
    bubble.textContent = 'New to SaitoSign? Tap ? for help on any screen.';
    const done = () => {
      bubble.remove();
      try { localStorage.setItem(STORAGE_KEY, '1'); } catch (err) {}
    };
    bubble.addEventListener('click', (event) => {
      event.stopPropagation();
      done();
      this.show(false);
    });
    document.body.appendChild(bubble);
    // Get out of the way as soon as the person does anything.
    const dismiss = (event) => {
      if (event?.target && bubble.contains(event.target)) {
        return;
      }
      document.removeEventListener('pointerdown', dismiss, true);
      document.removeEventListener('keydown', dismiss, true);
      done();
    };
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', dismiss, true);
    setTimeout(dismiss, 8000);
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
