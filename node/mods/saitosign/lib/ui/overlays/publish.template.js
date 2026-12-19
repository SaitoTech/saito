const { escapeHTML } = require('./publish.escape');
const flow = require('./publish.flow');
const selectSlide = require('./publish.select');
const signSlide = require('./publish.sign');
const verifySlide = require('./publish.verify');
const shareSlide = require('./publish.share');
const readySlide = shareSlide.readySlide;
const decideSlide = shareSlide.decideSlide;
const signatureCompleteSlide = shareSlide.signatureCompleteSlide;
const signatureUploadSlide = shareSlide.signatureUploadSlide;
const signatureUploadedSlide = shareSlide.signatureUploadedSlide;
const shareFlowSlide = require('./distribute.template');
const premiumSlide = require('./publish.premium');
const signerSlide = require('./signer-audit.template');

const slides = {
  select: selectSlide,
  identity: signSlide,
  sign: signSlide,
  verify: verifySlide,
  share: shareSlide,
  ready: readySlide,
  'decide-sign': decideSlide,
  'signature-complete': signatureCompleteSlide,
  'signature-export': signatureCompleteSlide,
  'signature-upload': signatureUploadSlide,
  'signature-uploaded': signatureUploadedSlide,
  premium: premiumSlide,
  'share-method': shareFlowSlide,
  'share-manual': shareFlowSlide,
  'share-exported': shareFlowSlide,
  'share-privacy': shareFlowSlide,
  'share-password': shareFlowSlide,
  'share-recipients': shareFlowSlide,
  'share-progress': shareFlowSlide,
  'share-sent': shareFlowSlide,
  'share-unlock': shareFlowSlide,
  'share-retry': shareFlowSlide,
  signer: signerSlide
};

function primary(state) {
  switch (state.step) {
    case 'select':
      return { label: 'Continue', action: 'advance' };
    case 'identity':
      return null;
    case 'sign':
      return { label: 'Sign', action: 'advance', disabled: !state.identified };
    case 'verify':
      return { label: 'Continue', action: 'advance', disabled: !flow.requiredComplete(state) };
    case 'ready':
      return { label: state.entry === 'prepare' && !state.finalized ? 'Send' : 'Continue', action: 'ready-yes' };
    case 'share':
    case 'signer':
    case 'decide-sign':
    case 'signature-complete':
    case 'signature-export':
    case 'signature-upload':
    case 'signature-uploaded':
    case 'share-method':
    case 'share-privacy':
    case 'share-exported':
    case 'share-progress':
    case 'share-sent':
      return null;
    case 'share-manual':
      return { label: 'Export Document', action: 'share-export' };
    case 'share-password':
      return { label: 'Continue', action: 'share-password' };
    case 'share-recipients':
      return { label: 'Continue', action: 'share-upload', disabled: state.shareView?.busy === true };
    case 'share-unlock':
      return { label: 'Unlock Document', action: 'share-unlock', disabled: state.shareView?.busy === true };
    case 'share-retry':
      return {
        label: state.shareView?.conflict ? 'Reload latest document' : 'Retry Upload',
        action: state.shareView?.conflict ? 'share-reload' : 'share-retry',
        disabled: state.shareView?.busy === true
      };
    case 'premium': {
      const from = state.history[state.history.length - 1];
      if (from && from !== 'select') {
        return { label: 'Back to signing', action: 'back' };
      }
      return { label: 'Continue with Free', action: 'advance' };
    }
    default:
      return { label: 'Continue', action: 'advance' };
  }
}

function centeredProgress(state) {
  return state.step === 'share-progress' || state.step === 'signature-upload';
}

function canGoBack(state) {
  if (state.shareView?.busy || state.step === 'share-sent' || centeredProgress(state)) {
    return false;
  }
  if (
    state.entry === 'recipient' &&
    !state.history.length &&
    (state.step === 'share-method' || state.step === 'share-recipients' || state.step === 'share-manual')
  ) {
    return true;
  }
  return state.history.length > 0;
}

function publishTemplate(state) {
  const slide = (slides[state.step] || selectSlide)(state);
  const action = primary(state);
  const back = canGoBack(state)
    ? `<button type="button" class="saito-button-square" data-publish-action="back" aria-label="Back"><i class="fa-solid fa-arrow-left" aria-hidden="true"></i></button>`
    : '';
  const footerBack = state.step === 'ready' ? back : '';
  const headerBack = footerBack ? '' : back;
  const progress = centeredProgress(state);
  const heading = !progress && slide.title
    ? `<div class="step-head">${headerBack}<h3 class="title">${escapeHTML(slide.title)}</h3></div>`
    : '';
  const subtitle = !progress && slide.subtitle
    ? `<p class="subtitle">${escapeHTML(slide.subtitle)}</p>`
    : '';
  const disclosure = slide.disclosure
    ? `<p class="disclosure">${escapeHTML(slide.disclosure)}</p>`
    : '';
  const choiceScreen = state.step === 'share' || state.step === 'signer' || state.step === 'decide-sign' || state.step === 'signature-complete' || state.step === 'signature-export' || state.step === 'signature-upload' || state.step === 'signature-uploaded' || state.step === 'share-method' || state.step === 'share-privacy' || state.step === 'share-exported' || state.step === 'share-progress' || state.step === 'share-sent';
  const forward = !choiceScreen && action
    ? `<button type="button" class="${action.disabled ? 'saito-button-secondary' : 'saito-button-primary'}" data-publish-action="${action.action}"${action.disabled ? ' disabled' : ''}>${escapeHTML(action.label)}</button>`
    : '';
  const footer = footerBack || forward
    ? `<div class="actions">${footerBack ? `<div class="actions-left">${footerBack}</div>` : ''}${forward}</div>`
    : '';

  return `
    <div class="saitosign-publish">
      <div class="content">
        <div class="viewport">
          <div id="saitosign-publish-step" class="step" data-step="${escapeHTML(state.step)}"${canGoBack(state) ? ' data-has-back="1"' : ''}>
            ${heading}
            ${subtitle}
            ${disclosure}
            <div class="stage">${slide.body}</div>
          </div>
        </div>
        ${footer}
      </div>
    </div>
  `;
}

function refreshPublishDom(doc, state) {
  const panel = doc.querySelector('#saitosign-publish-step');
  const actionBar = doc.querySelector('.saitosign-publish .actions');
  const content = panel?.closest('.content');
  const temp = doc.createElement('div');
  temp.innerHTML = publishTemplate(state).trim();
  const next = temp.querySelector('#saitosign-publish-step');
  const nextActions = temp.querySelector('.saitosign-publish .actions');
  if (next && panel) {
    panel.replaceWith(next);
  }
  if (nextActions) {
    if (actionBar) {
      actionBar.replaceWith(nextActions);
    } else if (content) {
      content.appendChild(nextActions);
    }
  } else if (actionBar) {
    actionBar.remove();
  }
}

module.exports = publishTemplate;
module.exports.refreshPublishDom = refreshPublishDom;
