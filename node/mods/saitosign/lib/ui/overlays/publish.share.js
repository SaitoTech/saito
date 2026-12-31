const { TERMS_LINK, PRIVACY_LINK } = require('../../legal');
// QA 21 Dec: long enough to read, without adding seconds to each signing.
const { shortcutHTML } = require('../shortcut');
const PROGRESS_MINIMUM_MS = 1000;

function progressHold(startedAt, now = Date.now()) {
  const started = Number(startedAt);
  if (!Number.isFinite(started) || started <= 0) {
    return 0;
  }
  return Math.max(0, PROGRESS_MINIMUM_MS - (now - started));
}

function holdProgress(startedAt, now = Date.now()) {
  const wait = progressHold(startedAt, now);
  if (!wait) {
    return Promise.resolve();
  }
  return new Promise((resolve) => setTimeout(resolve, wait));
}

const { escapeHTML } = require('./publish.escape');
const { shareRows } = require('./publish.flow');

function pagesCoverAll(pages, pageCount) {
  const count = Number(pageCount) || 0;
  if (count < 1 || pages.length !== count) {
    return false;
  }
  for (let page = 1; page <= count; page += 1) {
    if (!pages.includes(page)) {
      return false;
    }
  }
  return true;
}

function requirementLines(actions, userIndex, pageCount) {
  const mine = (actions || []).filter((action) =>
    Number(action.user) === userIndex
    && (action.type === 'signature' || action.type === 'initial')
  );
  const pagesByType = { initial: new Set(), signature: new Set() };
  const seenGroups = { initial: new Set(), signature: new Set() };

  mine.forEach((action) => {
    const type = action.type;
    const page = Number(action.page);
    if (!Number.isInteger(page) || page < 1) {
      return;
    }
    const group = String(action.group || '').trim();
    if (group) {
      if (seenGroups[type].has(group)) {
        return;
      }
      seenGroups[type].add(group);
      mine.forEach((item) => {
        if (item.type !== type || String(item.group || '').trim() !== group) {
          return;
        }
        const groupedPage = Number(item.page);
        if (Number.isInteger(groupedPage) && groupedPage > 0) {
          pagesByType[type].add(groupedPage);
        }
      });
      return;
    }
    pagesByType[type].add(page);
  });

  const lines = [];
  ['initial', 'signature'].forEach((type) => {
    const pages = Array.from(pagesByType[type]).sort((left, right) => left - right);
    if (!pages.length) {
      return;
    }
    const kind = type === 'initial' ? 'Initials' : 'Signature';
    const where = pagesCoverAll(pages, pageCount)
      ? 'all pages'
      : `${pages.length === 1 ? 'page' : 'pages'} ${pages.join(', ')}`;
    lines.push(`${kind} required: ${where}`);
  });
  return lines;
}

function peopleHTML(state) {
  const rows = shareRows(state)
    .map((row) => {
      const requirements = (row.requirements || [])
        .map((line) => escapeHTML(line))
        .join('<br>');
      const status = row.signed ? 'Signed' : 'Not signed';
      const email = row.email ? escapeHTML(row.email) : 'Not provided';
      return `
        <tr class="signer-row" data-signer-audit="${escapeHTML(row.index)}" tabindex="0" role="button" aria-label="View verification details for ${escapeHTML(row.name)}">
          <td>${escapeHTML(row.name)}${row.creator ? ' (creator)' : ''}</td>
          <td>${email}</td>
          <td>${requirements}</td>
          <td>${status}</td>
        </tr>
      `;
    })
    .join('');
  return `
    <table class="signing-table">
      <thead>
        <tr>
          <th>Signer</th>
          <th>Email Address</th>
          <th>Requirement</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        ${rows}
      </tbody>
    </table>
  `;
}

function decideChoices() {
  return `
    <div class="status-choices">
      <button type="button" class="status-choice stacked" data-publish-action="sign-yes">
        <span>Yes</span>
        <span class="choice-note">I need to sign this document.</span>
      </button>
      <button type="button" class="status-choice stacked" data-publish-action="sign-no">
        <span>No</span>
        <span class="choice-note">I need to share this with others.</span>
      </button>
    </div>
  `;
}

function downloadChoices() {
  const button = (kind, action, label) => `<button type="button" class="saito-button-${kind}" data-publish-action="${action}">${label}</button>`;
  return `<div class="share-downloads">
      ${button('primary', 'download-completed', 'Download signed document')}
      ${button('secondary', 'download-certificate', 'Download certificate')}
      ${button('secondary', 'download-both', 'Both as one PDF')}
      <p class="share-download-note">The certificate records who signed and when. "Both as one PDF" suits a final, executed contract.</p>
      <button type="button" class="saito-text-link share-evidence" data-publish-action="download-evidence">Download the evidence package (ZIP)</button>
    </div>`;
}

function signedActions() {
  return `
    <p class="share-instruction">Everyone has signed this document.</p>
    ${downloadChoices()}
  `;
}

// The sender of a document that is already out for signature.
function waitingActions(state) {
  const names = (state.signers || []).filter((signer) => !signer.signed).map((signer) => signer.name || signer.email).filter(Boolean);
  const waiting = names.length ? `Waiting for ${names.join(', ')} to sign.` : 'Waiting for signatures.';
  return `
    <p class="share-instruction">${escapeHTML(waiting)} You do not need to do anything else.</p>
    <button type="button" class="saito-button-primary" data-publish-action="close">Done</button>
    <p class="share-download-note">Need to sign it too? Choose Done, then click your own box on the page.</p>
  `;
}

function distributeActions() {
  return `
    <p class="share-instruction">Share this document. SaitoSign will email each recipient a link to open it.</p>
    <div class="status-choices single">
      <button type="button" class="status-choice" data-publish-action="share">I need to share this document</button>
    </div>
  `;
}

function readyActions() {
  return `
    <p class="share-instruction">This document is now ready to be signed.</p>
    <div class="status-choices">
      <button type="button" class="status-choice" data-publish-action="sign-now">I need to sign this document</button>
      <button type="button" class="status-choice" data-publish-action="skip-sign">I need to share this document</button>
    </div>
  `;
}

// QA: the optional identity checks live here now (they used to need their
// own screen). Email is always required.
function readyChecks(state) {
  if (!state.canChooseTier || state.entry !== 'prepare' || state.finalized) {
    return '';
  }
  const box = (key, label) => `
      <label class="ready-check">
        <input type="checkbox" data-share-option="${key}"${state.options?.[key] === true ? ' checked' : ''}>
        <span>${label}</span>
      </label>`;
  return `
    <fieldset class="ready-checks">
      <legend>Each signer confirms their email address. Also ask them for:</legend>
      ${box('photo', 'a photo of themselves')}
      ${box('passport', "a photo of their passport or driver's licence")}
      <p class="share-instruction">If you ask for a photo, the invitation says so. Everyone with the document link can see it, and it is deleted with the document.</p>
    </fieldset>
  `;
}

function readySlide(state) {
  return {
    title: 'Ready to send?',
    body: `
      <div class="share-step">
        ${peopleHTML(state)}
        ${readyChecks(state)}
        <p class="share-instruction">When you click Send, each signer will get an email with a link to sign. They have 5 business days, and we'll email you before time runs out. If you are one of the signers, you can sign straight away afterwards.</p>
        <p class="share-instruction legal">By clicking Send, you accept the ${TERMS_LINK} and ${PRIVACY_LINK}.</p>
      </div>
    `
  };
}

function decideSlide() {
  return {
    title: 'Do you need to sign this document?',
    body: `
      <div class="share-step">
        ${decideChoices()}
      </div>
    `
  };
}

function signatureCompleteSlide(state) {
  const manual = state.step === 'signature-export';
  const busy = state.uploadBusy === true;
  const uploaded = state.uploaded === true;
  if (manual) {
    let instruction = 'This is the state of the document. You imported this file yourself, so SaitoSign cannot upload it or email the other signers. Export the signed document and send that new file back yourself.';
    let action = 'export-signed';
    let actionLabel = 'Export the signed document';
    let working = 'Exporting the signed document.';
    if (uploaded) {
      instruction = state.uploadNote || 'The signed document has been exported. Send that file to the other signers. SaitoSign does not deliver it for you.';
    }
    const link = uploaded || busy
      ? ''
      : `<p class="share-fallback"><button type="button" class="share-text-link" data-publish-action="${action}">${escapeHTML(actionLabel)}</button></p>`;
    const problem = !uploaded && !busy && state.uploadNote
      ? `<p class="note fail">${escapeHTML(state.uploadNote)}</p>`
      : '';
    return {
      title: 'Document Status',
      body: `
      <div class="share-step">
        ${peopleHTML(state)}
        <p class="share-instruction">${escapeHTML(instruction)}</p>
        ${busy ? `<p class="share-status">${escapeHTML(working)}</p>` : link}
        ${problem}
      </div>
    `
    };
  }

  if (!uploaded) {
    return {
      title: '',
      body: `
      <div class="share-step">
        <div class="share-spinner" role="status" aria-label="Uploading"></div>
        <p class="share-status">Uploading your signatures.</p>
      </div>
    `
    };
  }

  return {
    title: 'Document Signed',
    body: `
      <div class="share-step">
        ${peopleHTML(state)}
        <p class="share-instruction">You have provided all of the signatures necessary. You will be notified by email once all parties have completed signing the document. In the meantime, you may click on any entry in the table above to see the state of the document and inspect the cryptographic signatures and attestations.</p>
      </div>
    `
  };
}

const UPLOAD_PROGRESS = {
  upload: {
    heading: 'Uploading your signatures',
    detail: 'Securely uploading your signed document and verification information.'
  },
  confirm: {
    heading: 'Confirming your submission',
    detail: 'Checking that your signed document has been successfully received.'
  }
};

const EMAIL_DELIVERY_NOTICE = 'SaitoSign could not send the notification emails. Your document was uploaded successfully. You can still access its status and share it using the available link.';

function signatureUploadSlide(state) {
  if (state.uploadError && /already signed this document/i.test(state.uploadError)) {
    return {
      title: 'Already signed',
      body: `
        <div class="share-step share-result">
          <div class="share-confirm">
            <p class="share-status">You've already signed this document</p>
            <p class="share-instruction">Your earlier signature is safe. This page was showing an older version. Open your invitation link again to see the latest version.</p>
            <div class="share-backup">
              <button type="button" class="share-text-link" data-publish-action="close">Return to the document</button>
            </div>
          </div>
        </div>
      `
    };
  }
  if (state.uploadError) {
    return {
      title: 'Upload not confirmed',
      subtitle: 'The signed document has not yet been confirmed as uploaded.',
      body: `
        <div class="share-step share-result">
          <div class="share-confirm">
            <p class="share-status">Upload not confirmed</p>
            <p class="share-instruction">The signed document has not yet been confirmed as uploaded.</p>
            <p class="share-instruction">${escapeHTML(state.uploadError)}</p>
            <div class="share-backup">
              <button type="button" class="share-backup-button" data-publish-action="retry-signature-upload">Try again</button>
              <button type="button" class="share-text-link" data-publish-action="close">Return to the document</button>
            </div>
          </div>
        </div>
      `
    };
  }
  const stage = UPLOAD_PROGRESS[state.uploadStage] || UPLOAD_PROGRESS.upload;
  return {
    title: stage.heading,
    subtitle: stage.detail,
    body: `
      <div class="share-step share-result">
        <div class="share-confirm">
          <div class="share-spinner" role="status" aria-label="${escapeHTML(stage.heading)}"></div>
          <div class="share-progress-copy">
            <p class="share-status">${escapeHTML(stage.heading)}</p>
            <p class="share-instruction">${escapeHTML(stage.detail)}</p>
          </div>
        </div>
      </div>
    `
  };
}

function signatureUploadedSlide(state) {
  // QA: the server reports completion as documentComplete after an upload;
  // actionStatus is only filled on the status screen.
  const everyoneSigned = state.documentComplete === true || state.actionStatus?.complete === true;
  const link = String(state.shareLink || '').trim();
  const linkField = link
    ? `
      <label class="share-link-field">
        <input type="text" readonly value="${escapeHTML(link)}" aria-label="Share link">
        <button type="button" class="saito-button-secondary" data-publish-action="copy-uploaded-link">${state.linkCopied ? 'Copied' : 'Copy'}</button>
      </label>
    `
    : '';
  // QA: once everyone has signed, the download button is the way to get
  // the copy, so a failed email needs a different, shorter note.
  const emailText = everyoneSigned && state.emailNotice
    ? 'The signed copy could not be emailed. Please download it now and send it to the other signers.'
    : state.emailNotice;
  const email = emailText
    ? `<p class="share-fallback">${escapeHTML(emailText)}</p>`
    : '';
  // QA 23 Dec (Arnold): signing ended with a "now what?". Say first that it is
  // finished and where the signed copy and the proof are.
  const address = String(state.you?.email || '').trim();
  const yourEmail = address ? `<strong>${escapeHTML(address)}</strong>` : 'you';
  const next = everyoneSigned
    ? `${state.emailNotice ? '' : `<p class="share-instruction">Check your email. We sent ${yourEmail} a link to the signed document and the certificate, which is the proof of who signed and when.</p>`}
          <p class="share-instruction">${state.emailNotice ? 'You can download them here:' : 'You can also download them here now:'}</p>
          ${downloadChoices()}
          <p class="share-instruction">Please keep your own copy, because the online copy is deleted after a while. There is nothing else to do, and you can close this browser tab.</p>`
    : `<p class="share-instruction">You're done for now. When everyone else has signed, we'll email ${yourEmail} a link to the signed document and the certificate, which is the proof of who signed and when.</p>
          <p class="share-instruction">It is now safe to close this browser tab.</p>`;
  return {
    title: '',
    body: `
      <div class="share-step share-result">
        <div class="share-confirm">
          <i class="fa-solid fa-circle-check share-mark" aria-hidden="true"></i>
          <p class="share-status">${everyoneSigned ? 'All done. Everyone has signed.' : 'Your signature has been added'}</p>
          ${email}
          ${next}
          ${linkField}
          <button type="button" class="share-backup-button" data-publish-action="return-home">Return to home page</button>
          ${shortcutHTML()}
        </div>
      </div>
    `
  };
}

function signatureUploadOutcome(result) {
  if (result?.ok === true && result.skipped !== true) {
    return {
      accepted: true,
      complete: result.complete === true,
      alreadyPresent: result.already_present === true,
      notificationAttempted: result.notification_attempted === true,
      notificationFailed: result.notification_failed === true
    };
  }
  return { accepted: false, message: signatureUploadError(result) };
}

function signatureUploadError(result) {
  if (result?.skipped) {
    return 'This document is not connected to a shared copy, so the signatures cannot be uploaded. Your signatures are still saved on this device.';
  }
  const raw = String(result?.error || '').trim();
  const preserved = 'Your signatures are still saved on this device.';
  if (!raw || raw.startsWith('This upload was not signed') || raw === 'This upload could not be signed.') {
    return `The signatures could not be uploaded. ${preserved} Try again.`;
  }
  if (raw.includes(preserved)) {
    return raw;
  }
  return `${raw} ${preserved}`;
}

function shareSlide(state) {
  const status = state.actionStatus;
  const fullySigned = Boolean(status) && status.required > 0 && status.remaining === 0;
  let actions = signedActions();
  if (!fullySigned && state.sent) {
    actions = waitingActions(state);
  } else if (!fullySigned && !state.distributeOnly) {
    actions = readyActions();
  } else if (!fullySigned) {
    actions = distributeActions();
  }
  return {
    title: 'Document Status',
    body: `
      <div class="share-step">
        ${peopleHTML(state)}
        ${actions}
      </div>
    `
  };
}

module.exports = shareSlide;
module.exports.readySlide = readySlide;
module.exports.decideSlide = decideSlide;
module.exports.signatureCompleteSlide = signatureCompleteSlide;
module.exports.signatureUploadSlide = signatureUploadSlide;
module.exports.signatureUploadedSlide = signatureUploadedSlide;
module.exports.signatureUploadOutcome = signatureUploadOutcome;
module.exports.progressHold = progressHold;
module.exports.holdProgress = holdProgress;
module.exports.PROGRESS_MINIMUM_MS = PROGRESS_MINIMUM_MS;
module.exports.EMAIL_DELIVERY_NOTICE = EMAIL_DELIVERY_NOTICE;
module.exports.requirementLines = requirementLines;

const INSPECTABLE_SIGNER_STEPS = new Set(['ready', 'share', 'signature-complete', 'signature-export']);

function inspectableSignerStep(step) {
  return INSPECTABLE_SIGNER_STEPS.has(step);
}

module.exports.inspectableSignerStep = inspectableSignerStep;
