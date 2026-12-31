const ModTemplate = require('../../lib/templates/modtemplate');
const PeerService = require('saito-js/lib/peer_service').default;
const SaitoHeader = require('../../lib/saito/ui/saito-header/saito-header');
const {
  emptyDocument,
  isPdf,
  hasPdf,
  revoke,
  openPdfs,
  hydrate,
  addUser,
  stripSignatures,
  copy
} = require('./lib/document');
const {
  looksLikeWebTransaction,
  readPrepareTransaction,
  downloadBytes
} = require('./lib/transaction');
const { readZip, looksLikeZip, isZipFile } = require('./lib/zip');
const { buildDocumentArchive, textFromZip } = require('./lib/archive');
const Main = require('./lib/ui/main');
const HomePage = require('./index');
const { CHOOSE_MESSAGE } = require('./lib/upload');
const { verifyEmail, signEmailVerification, myKeychainEmail, rememberVerifiedEmails, documentUnchanged, createCreatorProof, verifyCreatorProof, finalizeDocument, verifyFinalization, signingConfigurationError, requireEmailVerification, walletKeys, rememberAcceptedSignatures, allActionsSigned, verifyServerAttestation } = require('./lib/auth');
const { loadDraft, saveDraft, clearDraft, claimDraft } = require('./lib/draft');
const { askPdfPassword } = require('./lib/ui/pdf-password');
const { applyMarkup } = require('./lib/markup');
const { createAcceptance } = require('./lib/legal');
const { legalPage } = require('./lib/legal-page');
const { sweepDocuments, extendPage } = require('./lib/share-expiry');
const { verifyChainProof, confirmChainProof, resendChainProofs, proofPage, checkPage } = require('./lib/chain-proof');
const { issueCode, redeemCode } = require('./lib/email-code');
const {
  recoveryPlan,
  sessionWriter,
  rememberWriter,
  newWriterId,
  walletOwnsKey,
  challengedKey,
  clearVerificationQuery,
  announceHandoff,
  listenForHandoff
} = require('./lib/recovery');
const SaitoSignDatabase = require('./lib/database');
const { handleShareRequest } = require('./lib/share-server');
const { sendShare, payloadForUpload, requestCompletedArchive, documentFromStored } = require('./lib/share-client');
const { importFailure } = require('./lib/share-protocol');
const { readShareParameters, readRecipientSecret, locationWithoutRecipientSecret } = require('./lib/share-access');
const { reuseEmailProof } = require('./lib/verification-records');
const { signerIndexForEmail, restartSignerWallet, restoreWalletProgress } = require('./lib/recipient-proof');

function currentShareParameters(app) {
  const located = readShareParameters(
    typeof window === 'undefined' ? '' : window.location.search,
    typeof window === 'undefined' ? '' : window.location.hash
  );
  const id = app?.browser?.returnURLParameter?.('share') || '';
  const token = app?.browser?.returnURLParameter?.('token') || '';
  if (id && token) {
    return { id, token };
  }
  return located;
}


function onSaitoSignPage() {
  try {
    return /\/saitosign\/?$/i.test(window.location.pathname);
  } catch (err) {
    return false;
  }
}

// The time zone of the person downloading, e.g. "America/Vancouver".
function localTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
  } catch (err) {
    return '';
  }
}

// What the final screen offers: the file in the package, and the name it is
// saved under.
const COMPLETED_FILES = {
  pdf: { entry: 'signed.pdf', label: 'signed' },
  certificate: { entry: 'certificate.pdf', label: 'certificate' },
  both: { entry: 'signed-with-certificate.pdf', label: 'signed with certificate' }
};

async function pdfFromArchive(bytes, name) {
  try {
    const entries = await readZip(bytes);
    const entry = entries.find((item) => String(item.name || '').split('/').pop() === name);
    return entry ? entry.data : null;
  } catch (err) {
    return null;
  }
}

function completedPdfName(name, label) {
  const base = String(name || 'document')
    .split('/').pop()
    .replace(/\.(zip|pdf|saitosign)$/i, '')
    .replace(/[^\w .-]+/g, '')
    .trim() || 'document';
  return `${base} - ${label}.pdf`;
}

function saitosignDevMode(app) {
  if (app?.options?.saitosign?.dev === true) {
    return true;
  }
  try {
    return typeof process !== 'undefined' && process?.env?.SAITOSIGN_DEV === '1';
  } catch (err) {
    return false;
  }
}

class SaitoSign extends ModTemplate {
  constructor(app) {
    super(app);

    this.name = 'SaitoSign';
    this.slug = 'saitosign';
    this.description = 'Create, sign, and exchange documents with cryptographic proof.';
    this.categories = 'Utilities Productivity';
    this.status = 'beta';
    this.class = 'app';
    this.icon = 'fa-solid fa-file-signature';

    this.styles = ['/saitosign/style.css'];

    // QA: development mode shows the email code on screen when no mail
    // transport is configured. It was hard-coded on, which let anyone on a
    // server without working mail "verify" any address. It is now opt-in:
    // set "saitosign": { "dev": true } in the server options, or
    // SAITOSIGN_DEV=1 in the server environment.
    this.dev = saitosignDevMode(app) ? 1 : 0;
    this.emailCodes = new Map();
    this.retired = false;
    this.recovery = 'none';
    this.recoveryCode = '';
    this.recoveredUser = null;
    this.document = emptyDocument();
    this.database = null;
    this.header = null;
    this.main = new Main(app, this);
    this.skipWalletTabPrompt(app);
  }

  skipWalletTabPrompt(app) {
    const browser = app?.browser;
    if (!browser || browser.__saitosignTabPrompt || typeof window === 'undefined') {
      return;
    }
    const original = browser.checkForMultipleWindows;
    if (typeof original !== 'function') {
      return;
    }
    browser.__saitosignTabPrompt = true;
    browser.checkForMultipleWindows = function () {
      if (!onSaitoSignPage()) {
        return original.call(this);
      }
      try {
        // Verification-email links keep their own hand-off: the old tab is
        // retired only after verification succeeds here (listenForHandoff).
        if (new URL(window.location.href).searchParams.has('code')) {
          return;
        }
      } catch (err) {}
      // QA: lay users open SaitoSign links from email (invitation, verify,
      // "your signed copy is ready") while an earlier SaitoSign tab is still
      // open. Saito's generic check then asked "Your wallet appears to be
      // connected in another Saito tab..." or sent the old tab to "Saito is
      // running in another tab". On SaitoSign pages the newest tab now takes
      // over quietly; the older SaitoSign tab shows a plain message instead
      // (see takeOverFromOtherTabs / retireSession).
      try {
        localStorage.openpages = Date.now();
      } catch (err) {}
      window.addEventListener('storage', (event) => {
        if (event.key === 'openpages') {
          try {
            localStorage.page_available = Date.now();
          } catch (err) {}
        }
        if (event.key === 'page_available') {
          this.multiple_windows_active = 0;
          try {
            this.channel?.postMessage({ msg: 'new_tab', location: window.location.href });
          } catch (err) {}
        }
      }, false);
    };
  }

  // QA: when a newer Saito tab takes over, an older SaitoSign tab shows a
  // SaitoSign message instead of being sent to Saito's "Just one tab" page.
  takeOverFromOtherTabs(app) {
    const channel = app?.browser?.channel;
    if (!channel || channel.__saitosignHandoff || typeof window === 'undefined') {
      return;
    }
    channel.__saitosignHandoff = true;
    const original = channel.onmessage;
    channel.onmessage = (event) => {
      if (event?.data?.msg === 'new_tab' && onSaitoSignPage()) {
        this.retireSession('tab');
        return;
      }
      if (typeof original === 'function') {
        return original.call(channel, event);
      }
    };
  }

  async initialize(app) {
    await super.initialize(app);

    if (!app.BROWSER) {
      this.database = new SaitoSignDatabase(app, this);
      await this.database.ensureSchema();
      this.watchDeadlines();
    }

    if (this.browser_active) {
      this.takeOverFromOtherTabs(app);
      this.header = new SaitoHeader(app, this);
      await this.header.initialize(app);
      this.listenForRecovery();
      const share = currentShareParameters(app);
      if (share.id && share.token) {
        this.receivedBy = 'link';
        this.invitationSecret = readRecipientSecret(
          typeof window === 'undefined' ? '' : window.location.search,
          typeof window === 'undefined' ? '' : window.location.hash
        );
        this.shareLoad = { status: 'Connecting to the sharing server...', error: '' };
        this.shareWait = setTimeout(() => {
          if (this.shareRequested || hasPdf(this.document) || this.shareGate) {
            return;
          }
          this.reportShareFailure('SaitoSign could not find a sharing server. The server must be running and storing documents.');
        }, 20000);
      }
      await this.openSavedDocument();
    }
  }

  returnServices() {
    if (this.app.BROWSER || !this.database) {
      return [];
    }
    return [new PeerService(null, 'saitosign', this.publicKey)];
  }

  async onPeerServiceUp(app, peer, service = {}) {
    if (!app.BROWSER || service.service !== 'saitosign' || !this.browser_active || this.shareRequested) {
      return;
    }
    const share = currentShareParameters(app);
    const id = share.id;
    const token = share.token;
    if (!id || !token) {
      return;
    }
    if (this.share?.id === id && this.receivedBy === 'link' && hasPdf(this.document)) {
      return;
    }
    this.shareRequested = true;
    clearTimeout(this.shareWait);
    this.shareLoad = { status: 'Opening the shared document...', error: '' };
    this.main?.showShareLoad(this.shareLoad);
    await this.openSharedLink(peer);
  }

  listenForRecovery() {
    if (this.listeningForRecovery || typeof window === 'undefined') {
      return;
    }
    this.listeningForRecovery = true;
    listenForHandoff(() => this.retireSession());
  }

  async persistDraft(record) {
    if (this.retired) {
      return false;
    }
    const writerId = sessionWriter();
    const next = writerId
      ? { ...record, handoff: { code: record?.code, writerId } }
      : { ...record };
    if (this.receivedBy === 'link' || this.receivedBy === 'file') {
      next.receivedBy = this.receivedBy;
    }
    try {
      return await saveDraft(next);
    } catch (err) {
      return false;
    }
  }

  freezePersistence() {
    const storage = this.app.storage;
    if (storage) {
      storage.active_tab = 0;
      storage.saveOptions = () => {};
    }
    const wallet = this.app.wallet;
    if (wallet) {
      wallet.saveWallet = async () => {};
      if (typeof wallet.save === 'function') {
        wallet.save = async () => {};
      }
    }
  }

  retireSession(reason = 'email') {
    if (this.retired) {
      return;
    }
    this.retired = true;
    this.retiredReason = reason;
    this.freezePersistence();
    try {
      this.app.browser?.setActiveTab?.(0);
    } catch (err) {}
    try {
      this.main?.workspace?.publish?.close?.();
    } catch (err) {}
    this.main?.showRetired?.();
    setTimeout(() => {
      try {
        window.close();
      } catch (err) {}
    }, 50);
  }

  reportShareFailure(message) {
    const reason = message || 'The shared document could not be opened.';
    this.shareLoad = { status: '', error: reason };
    this.main?.fail(reason);
    this.main?.showShareLoad(this.shareLoad);
  }

  async openSharedLink(peer) {
    const share = currentShareParameters(this.app);
    const id = share.id;
    const token = share.token;
    if (!id || !token) {
      return;
    }
    if (this.share?.id === id && this.receivedBy === 'link' && hasPdf(this.document)) {
      return;
    }
    let result;
    try {
      result = await sendShare(this.app, { action: 'fetch', document_id: id, token }, 30000, peer?.publicKey);
    } catch (err) {
      this.reportShareFailure(err?.message || 'The shared document could not be requested.');
      return;
    }
    if (!result?.success) {
      this.reportShareFailure(result?.error || 'The shared document could not be opened.');
      return;
    }
    if (result.is_encrypted) {
      this.shareLoad = null;
      this.shareGate = {
        id,
        token,
        payload: result.document,
        serverHash: result.document_hash,
        purpose: result.purpose
      };
      if (document.querySelector('.saito-container')) {
        await this.render();
      }
      return;
    }
      this.share = {
      id,
      token,
      purpose: result.purpose,
      encrypted: false,
      password: '',
      serverHash: result.document_hash,
      pending: false,
      conflict: false
    };
    try {
      this.shareLoad = null;
      const hydrated = await hydrate(await documentFromStored(this.app, result.document, ''));
      rememberAcceptedSignatures(this.share, hydrated);
      this.useDocument(await this.withSavedInvitation(hydrated), { receivedBy: 'link' });
      this.shareFetchedAt = Date.now();
      this.listenForStaleShare();
      await this.redeemInvitation();
    } catch (err) {
      this.reportShareFailure(err?.message || 'Document could not be imported. Open the invitation link again, or ask the sender to share it once more.');
    }
  }

  // QA 20 Dec: a page left open overnight kept showing a signer as "to sign"
  // after they had signed, and let them sign again. When the tab comes back
  // into view after a while, check the stored copy and load it if it changed.
  // Signatures made here and not yet uploaded are kept (withSavedInvitation).
  listenForStaleShare() {
    if (this.listeningForStaleShare || typeof document === 'undefined') {
      return;
    }
    this.listeningForStaleShare = true;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.refreshStaleShare().catch(() => {});
      }
    });
  }

  async refreshSentDocument() {
    const share = this.share;
    if (this.retired || !share?.id || !share.token || share.encrypted) {
      return false;
    }
    try {
      const result = await sendShare(this.app, { action: 'fetch', document_id: share.id, token: share.token }, 30000);
      if (!result?.success || result.is_encrypted || !result.document_hash || result.document_hash === share.serverHash) {
        return false;
      }
      const hydrated = await hydrate(await documentFromStored(this.app, result.document, ''));
      if (this.share !== share) {
        return false;
      }
      this.share = { ...share, serverHash: result.document_hash };
      rememberAcceptedSignatures(this.share, hydrated);
      this.useDocument(hydrated);
      return true;
    } catch (err) {
      // The status is still shown, from the copy already on the page.
      return false;
    }
  }

  async refreshStaleShare(maxAge = 10 * 60 * 1000) {
    const share = this.share;
    if (this.retired || !share?.id || !share.token || share.encrypted || this.receivedBy !== 'link') {
      return false;
    }
    if (Date.now() - Number(this.shareFetchedAt || 0) < maxAge) {
      return false;
    }
    this.shareFetchedAt = Date.now();
    let result;
    try {
      result = await sendShare(this.app, { action: 'fetch', document_id: share.id, token: share.token }, 30000);
    } catch (err) {
      return false;
    }
    if (!result?.success || result.is_encrypted || !result.document_hash || result.document_hash === share.serverHash) {
      return false;
    }
    const previous = this.share;
    const previousLoad = this.shareLoad;
    this.share = null;
    await this.openSharedLink();
    if (!this.share) {
      // Could not load the newer copy: keep the page as it was.
      this.share = previous;
      this.shareLoad = previousLoad;
      return false;
    }
    if (typeof siteMessage === 'function') {
      siteMessage('This document changed while the page was open. You are now seeing the latest version.', 4000);
    }
    return true;
  }

  async withSavedInvitation(record) {
    let saved = null;
    try {
      saved = await loadDraft();
    } catch (err) {
      saved = null;
    }
    if (!saved?.document || !this.share?.id || saved.shareId !== this.share.id) {
      return record;
    }
    return restoreWalletProgress(this.app, record, saved.document, walletKeys(this.app));
  }

  async redeemInvitation() {
    const secret = String(this.invitationSecret || '').trim();
    const share = this.share;
    if (!secret || !share?.id || !share.token || this.invitationRedeemed || !hasPdf(this.document)) {
      return;
    }
    this.invitationRedeemed = true;
    let result;
    try {
      result = await sendShare(this.app, {
        action: 'redeem-email',
        document_id: share.id,
        token: share.token,
        verify_secret: secret
      });
    } catch (err) {
      return;
    }
    if (!result?.success) {
      return;
    }
    const document = this.document;
    const index = signerIndexForEmail(document, result.email);
    if (index < 0) {
      return;
    }
    this.invitedSigner = index;
    const user = document.users[index];
    const bound = String(user.publickey || '').trim();
    if (bound && !walletKeys(this.app).includes(bound)) {
      if (!document.serverFinalization) {
        this.pendingWalletRestart = index;
        this.main?.workspace?.offerWalletRestart({
          name: String(user.name || '').trim(),
          email: result.email,
          signed: (user.signatures || []).length > 0
        });
      }
      return;
    }
    if (!(await this.useKnownEmail(index))) {
      this.refreshWorkspace();
    }
  }

  // True when this email was confirmed on this device in the last 30 days, so
  // no new code is needed.
  async useKnownEmail(index) {
    const user = this.document?.users?.[index];
    if (!user || this.document.serverFinalization
      || !reuseEmailProof(this.app, user, walletKeys(this.app)[0])) {
      return false;
    }
    this.document.edited = true;
    rememberVerifiedEmails(this.app, this.document);
    await this.persistDraft({
      document: copy(this.document),
      shareId: this.share?.id || ''
    });
    this.invitationSecret = '';
    this.clearInvitationLocation();
    this.refreshWorkspace();
    return true;
  }

  async acceptWalletRestart() {
    const index = this.pendingWalletRestart;
    this.pendingWalletRestart = null;
    if (!Number.isInteger(index) || !restartSignerWallet(this.document, index)) {
      return;
    }
    if (this.share) {
      this.share.restartSigner = true;
    }
    if (await this.useKnownEmail(index)) {
      return;
    }
    this.refreshWorkspace();
    this.main?.workspace?.openIdentityVerification(index);
  }

  declineWalletRestart() {
    this.pendingWalletRestart = null;
    this.invitationSecret = '';
    this.clearInvitationLocation();
  }

  clearInvitationLocation() {
    if (typeof window === 'undefined') {
      return;
    }
    try {
      const next = locationWithoutRecipientSecret(window.location.href);
      window.history.replaceState(null, '', next);
    } catch (err) {}
  }

  refreshWorkspace() {
    const root = typeof document === 'undefined' ? null : document.querySelector('.saito-container > .workspace');
    if (root && this.main?.workspace) {
      this.main.workspace.update(root);
    }
  }

  signingUser() {
    const keys = [];
    const raw = String(this.app.wallet?.publicKey || '').trim();
    if (raw) {
      keys.push(raw);
    }
    if (/^[0-9a-fA-F]+$/.test(raw) && raw.length >= 64 && this.app.crypto?.compressPublicKey) {
      const compressed = this.app.crypto.compressPublicKey(raw);
      if (compressed && !keys.includes(compressed)) {
        keys.push(compressed);
      }
    }
    const users = Array.isArray(this.document?.users) ? this.document.users : [];
    return users.find((user) => keys.includes(String(user?.publickey || '').trim())) || null;
  }

  async syncIfShared(onStage) {
    const report = (stage) => {
      if (typeof onStage === 'function') {
        onStage(stage);
      }
    };
    const share = this.share;
    if (!share?.id || !hasPdf(this.document)) {
      return { ok: true, skipped: true };
    }
    const password = share.encrypted ? String(share.password || '') : '';
    if (share.encrypted && !password) {
      return { ok: false, error: 'The password used to open this document is no longer available, so the signed copy cannot be uploaded.' };
    }
    share.conflict = false;
    const signer = this.signingUser();
    let payload;
    report('upload');
    try {
      payload = await payloadForUpload(this.app, this.document, password);
    } catch (err) {
      return { ok: false, error: err?.message || 'The signed document could not be prepared for upload.' };
    }
    report('confirm');
    const acceptance = await createAcceptance(this.app, { role: 'signer', name: signer?.name, email: signer?.email, document_hash: this.document.hash });
    const result = await sendShare(this.app, {
      action: 'update',
      document_id: share.id,
      token: share.token,
      expected_hash: share.serverHash,
      is_encrypted: payload.is_encrypted,
      document: payload.document,
      ...(payload.is_encrypted ? { password } : {}),
      signer_name: signer?.name || '',
      signer_email: signer?.email || '',
      acceptance,
      restart_signer: share.restartSigner === true
    });
    if (!result?.success) {
      share.conflict = result?.error === 'conflict';
      return {
        ok: false,
        conflict: share.conflict,
        error: share.conflict
          ? 'A newer version of this document was saved by someone else. Open the invitation link again before uploading.'
          : (result?.error || 'The signatures could not be uploaded.')
      };
    }
    share.serverHash = result.document_hash;
    share.pending = false;
    share.conflict = false;
    share.restartSigner = false;
    rememberAcceptedSignatures(share, this.document);
    // Checked against the server's signature before they are printed.
    if (Array.isArray(result.signer_completions)) {
      this.document.signerCompletions = result.signer_completions;
    }
    this.adoptServerFinalization(result.server_finalization);
    this.adoptChainProof(result.chain_proof);
    return {
      ok: true,
      complete: result.complete === true,
      already_present: result.already_present === true,
      notification_attempted: result.notification_attempted === true,
      notification_failed: result.notification_failed === true
    };
  }

  // QA: keep the server's completion stamp only if its signature checks out
  // against this exact record; otherwise leave the copy as it was.
  adoptServerFinalization(proof) {
    const record = this.document;
    if (!record || !proof || typeof proof !== 'object' || record.serverFinalization) {
      return false;
    }
    record.serverFinalization = { ...proof };
    let valid = false;
    try {
      valid = verifyServerAttestation(this.app, record, proof.publickey) === true;
    } catch (err) {
      valid = false;
    }
    if (!valid) {
      delete record.serverFinalization;
    }
    return valid;
  }

  // The blockchain ID, kept only if the server vouches for it for this record.
  adoptChainProof(proof) {
    const record = this.document;
    if (!record || !proof || typeof proof !== 'object' || record.chainProof) {
      return false;
    }
    record.chainProof = { ...proof };
    if (verifyChainProof(this.app, record)) {
      return true;
    }
    delete record.chainProof;
    return false;
  }

  setShareNotice(message) {
    if (!this.main?.workspace) {
      return;
    }
    this.main.workspace.notice = message;
    const root = document.querySelector('.saito-container > .workspace');
    if (root) {
      this.main.workspace.update(root);
    }
  }

  async openSavedDocument() {
    if (hasPdf(this.document) || this.share?.id || this.shareGate || this.shareLoad) {
      return;
    }
    const urlCode = this.app.browser.returnURLParameter('code');
    let saved = null;
    try {
      saved = await loadDraft();
    } catch (err) {
      saved = null;
    }
    const plan = recoveryPlan({
      urlCode,
      writerId: sessionWriter(),
      saved,
      eligible: this.recoveryEligible(saved, urlCode || saved?.code)
    });
    this.recovery = plan.action;
    this.recoveryCode = plan.code || '';
    if (plan.action === 'missing' || plan.action === 'none') {
      return;
    }

    let record = saved;
    if (plan.action === 'claim') {
      const writerId = newWriterId();
      try {
        record = await claimDraft(plan.code, writerId);
      } catch (err) {
        record = null;
      }
      if (!record) {
        this.recovery = 'missing';
        return;
      }
      rememberWriter(writerId, plan.code);
      const user = this.verifiedUser(record.document, plan.code);
      if (user) {
        rememberVerifiedEmails(this.app, record.document);
      }
      announceHandoff(plan.code, writerId);
    }

    try {
      this.document = await hydrate(record.document);
      if (this.document.creator && !verifyCreatorProof(this.app, this.document)) {
        throw new Error('Creator identity could not be verified.');
      }
      if (this.document.finalized && !verifyFinalization(this.app, this.document)) {
        throw new Error('Finalized document signature is invalid.');
      }
      this.recoveredUser = this.verifiedUser(this.document, plan.code);
      this.receivedBy = record.receivedBy === 'link' || record.receivedBy === 'file' ? record.receivedBy : '';
      clearVerificationQuery();
    } catch (err) {
      this.document = emptyDocument();
      this.recovery = 'missing';
      this.recoveredUser = null;
    }
  }

  recoveryEligible(saved, code) {
    if (!saved?.document || !code || saved.code !== code || !this.signatureVerifies(saved.document, code)) {
      return false;
    }
    const user = this.verifiedUser(saved.document, code);
    return Boolean(user && walletOwnsKey(this.app, user.publickey));
  }

  verifiedUser(document, code) {
    const users = Array.isArray(document?.users) ? document.users : [];
    return users.find((user) => {
      const entries = Array.isArray(user?.verifications) ? user.verifications : [];
      return entries.some((entry) => {
        return entry?.signature === code
          && challengedKey(entry.message) === String(user?.publickey || '').trim()
          && this.app.crypto.verifyMessage(entry.message, entry.signature, entry.publickey);
      });
    }) || null;
  }

  signatureVerifies(record, signature) {
    const users = Array.isArray(record?.users) ? record.users : [];
    for (const user of users) {
      const entries = Array.isArray(user.verifications) ? user.verifications : [];
      for (const entry of entries) {
        if (entry.signature !== signature || !entry.message || !entry.publickey) {
          continue;
        }
        if (this.app.crypto.verifyMessage(entry.message, entry.signature, entry.publickey)) {
          return true;
        }
      }
    }
    return false;
  }

  async render() {
    if (!this.app.BROWSER || !this.browser_active) {
      return;
    }
    if (this.retired) {
      this.main?.showRetired?.();
      return;
    }

    if (!this.header) {
      this.header = new SaitoHeader(this.app, this);
      await this.header.initialize(this.app);
    }

    this.addComponent(this.header);
    await super.render();
    this.main.render();
    if (this.shareLoad) {
      this.main.showShareLoad(this.shareLoad);
    }
    if (this.shareGate && !this.shareGate.opened && !hasPdf(this.document)) {
      this.shareGate.opened = true;
      this.main?.workspace?.publish?.openUnlock();
    }
  }

  async importFile(file) {
    let header = new Uint8Array();
    try {
      header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    } catch (err) {
      header = new Uint8Array();
    }
    if (isZipFile(file) || looksLikeZip(header)) {
      return this.importZip(file);
    }

    let text = '';
    try {
      text = await file.text();
    } catch (err) {
      text = '';
    }

    if (looksLikeWebTransaction(text)) {
      return this.openSaitoSignText(text);
    }

    if (isPdf(file) || text.slice(0, 1024).includes('%PDF')) {
      return this.importPdfs([file]);
    }

    this.main.fail(CHOOSE_MESSAGE);
  }

  async importZip(file) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (!looksLikeZip(bytes)) {
        this.main.fail(importFailure('invalid'));
        return;
      }
      const entries = await readZip(bytes);
      const text = textFromZip(entries);
      if (!text) {
        this.main.fail(importFailure('unsupported'));
        return;
      }
      return this.openSaitoSignText(text, { imported: true });
    } catch (err) {
      this.main.fail(err?.message && err.message.includes('more than one') ? err.message : importFailure('failed'));
    }
  }

  async openSaitoSignText(text, options = {}) {
    try {
      const data = readPrepareTransaction(this.app, text);
      if (data.finalized && !verifyFinalization(this.app, data)) {
        throw new Error('The creator signature for this finalized document is invalid.');
      }
      const changed = !documentUnchanged(this.app, data);
      if (changed) {
        stripSignatures(data);
      }
      this.useDocument(await hydrate(data), { receivedBy: 'file' });
      if (changed && typeof salert === 'function') {
        salert('This document has changed. Signatures have been removed and signing must begin again.');
      }
    } catch (err) {
      const known = err?.message === 'That file is not a SaitoSign transaction.';
      const integrityError = err?.message?.includes('creator signature') || err?.message?.includes('creator identity');
      this.main.fail(options.imported ? importFailure('failed') : (known || integrityError ? err.message : 'That SaitoSign transaction could not be read.'));
    }
  }

  async importPdf(file) {
    return this.importPdfs([file]);
  }

  async importPdfs(files) {
    if (this.retired) {
      return;
    }
    const list = Array.isArray(files) ? files.filter(Boolean) : [];
    if (!list.length) {
      this.main.fail(CHOOSE_MESSAGE);
      return;
    }

    for (const file of list) {
      if (!isPdf(file) && !(await pdfBytes(file))) {
        this.main.fail(CHOOSE_MESSAGE);
        return;
      }
    }

    let next;
    try {
      next = await openPdfs(list, { askPassword: askPdfPassword });
      next.creator = String(this.app.wallet?.publicKey || '').trim();
      await createCreatorProof(this.app, next, next.creator);
    } catch (err) {
      this.main.fail(err?.code === 'pdf-password' ? err.message : 'That PDF could not be read.');
      return;
    }

    try {
      await clearDraft();
    } catch (err) {}

    if (!next.users.length) {
      const mine = myKeychainEmail(this.app);
      // QA 21 Dec: only start with the sender on the list when their real
      // name is known. Otherwise "Who signs here?" asks for the full name.
      if (mine?.named) {
        const index = addUser(next, mine.name, next.creator);
        next.users[index].email = mine.email;
        next.users[index].publickey = mine.publickey;
      }
    }

    this.useDocument(next, { receivedBy: 'new' });
    if (this.main && this.main.workspace && this.main.workspace.publish) {
      this.main.workspace.publish.reset();
    }
  }

  async exportDocument(options = {}) {
    if (this.retired) {
      return false;
    }
    const document = this.document;
    if (!hasPdf(document) || (!options.draft && !document.edited && document.finalized !== true)) {
      return false;
    }

    try {
      if (!options.draft && !document.finalized) {
        const walletKey = String(this.app.wallet?.publicKey || '').trim();
        if (!walletKey || !document.creator || walletKey !== document.creator || !verifyCreatorProof(this.app, document)) {
          this.main.fail('Only the document creator can finalize and export this document.');
          return false;
        }
        if (!(document.actions || []).length) {
          this.main.fail('Add at least one action before finalizing this document.');
          return false;
        }
        requireEmailVerification(document);
        const problem = signingConfigurationError(document);
        if (problem) {
          this.main.fail(problem);
          return false;
        }
        this.main.workspace?.markup.finishText();
        const marked = await applyMarkup(document);
        const finalized = await finalizeDocument(this.app, document, walletKey);
        if (marked) this.main.workspace?.pagesChanged();
        if (!finalized) {
          this.main.fail('This document could not be finalized.');
          return false;
        }
      } else if (!options.draft && (!verifyCreatorProof(this.app, document) || !verifyFinalization(this.app, document))) {
        this.main.fail('The finalized document creator signature is invalid.');
        return false;
      }
      const actions = Array.isArray(document.actions) ? document.actions : [];
      const required = actions.filter((action) => action.type === 'signature' || action.type === 'initial');
      const completed = !options.draft && document.finalized === true && required.length > 0
        && allActionsSigned(this.app, actions, document.users, document) === true;
      const archive = completed
        ? await requestCompletedArchive(this.app, document, { timeZone: localTimeZone(), part: options.format === 'both' ? 'both' : '' })
        : await buildDocumentArchive(this.app, document);
      // QA: most people want the signed PDF, not a ZIP. "Download signed
      // copy" now saves signed.pdf from the package; the full evidence
      // package (ZIP) is still offered separately.
      const wanted = completed ? COMPLETED_FILES[options.format] : null;
      if (wanted) {
        const pdf = await pdfFromArchive(archive.bytes, wanted.entry);
        if (pdf) {
          const filename = completedPdfName(archive.filename || document?.document?.name, wanted.label);
          downloadBytes(pdf, filename, 'application/pdf');
          return { ok: true, filename };
        }
      }
      downloadBytes(archive.bytes, archive.filename, 'application/zip');
      return { ok: true, filename: archive.filename };
    } catch (err) {
      this.main.fail(err?.message || 'That document could not be exported.');
      return false;
    }
  }

  useDocument(next, options = {}) {
    const previous = this.document;
    if (previous && previous !== next) {
      revoke(previous);
    }
    if (options.receivedBy === 'link' || options.receivedBy === 'file') {
      this.receivedBy = options.receivedBy;
      if (options.receivedBy === 'file') {
        this.invitedSigner = null;
        this.share = null;
        this.shareGate = null;
      }
    } else if (options.receivedBy === 'new') {
      // QA 22 Dec: a new upload is not the document this tab sent or opened
      // before. Left in place, clicking the page did nothing.
      this.receivedBy = '';
      this.invitedSigner = null;
      this.share = null;
      this.shareGate = null;
    }
    this.document = next;
    rememberVerifiedEmails(this.app, next);
    this.main.showWorkspace();
    if (options.notice && this.main.workspace) {
      this.main.workspace.notice = options.notice;
      const root = document.querySelector('.saito-container > .workspace');
      if (root) {
        this.main.workspace.update(root);
      }
    }
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback = null) {
    if (!tx) {
      return 0;
    }

    let txmsg;
    try {
      txmsg = tx.returnMessage();
    } catch (err) {
      return 0;
    }

    if (txmsg?.request === 'saitosign export completed') {
      if (app.BROWSER) {
        if (mycallback) mycallback({ success: false, error: 'Completed ZIP generation is only available from a SaitoSign server.' });
        return 1;
      }
      const serverExportModule = await import(/* webpackIgnore: true */ './lib/server-export.js');
      const serverExport = serverExportModule.default || serverExportModule;
      const result = await serverExport.handleCompletedExportRequest(this, txmsg.data || {}, tx);
      if (mycallback) mycallback(result);
      return 1;
    }

    if (txmsg?.request === 'saitosign share') {
      const result = await handleShareRequest(this, txmsg.data || {}, tx);
      if (mycallback) {
        mycallback(result);
      }
      return 1;
    }

    if (txmsg?.request === 'saitosign redeem email code') {
      const result = await this.receiveRedeemEmailCode(txmsg.data || {});
      if (mycallback) {
        mycallback(result);
      }
      return 1;
    }

    if (txmsg?.request !== 'saitosign verify email') {
      return super.handlePeerTransaction(app, tx, peer, mycallback);
    }

    const result = await this.receiveVerifyEmail(txmsg.data || {});
    if (mycallback) {
      mycallback(result);
    }
    return 1;
  }

  // Our own blockchain entries, once they are in a block.
  async onConfirmation(blk, tx, conf) {
    if (this.app.BROWSER || !this.database || Number(conf) !== 0) {
      return;
    }
    try {
      await confirmChainProof(this, blk, tx);
    } catch (err) {
      console.error('SaitoSign could not note a blockchain entry:', err?.message || err);
    }
  }

  // Every hour: delete expired documents and warn senders. The first run
  // waits a minute, so the mail service is ready.
  watchDeadlines() {
    const run = async () => {
      if (this.sweeping) return;
      this.sweeping = true;
      try {
        await sweepDocuments(this);
        await resendChainProofs(this);
      } catch (err) {
        console.error('SaitoSign clean-up failed:', err?.message || err);
      } finally {
        this.sweeping = false;
      }
    };
    setTimeout(run, 60 * 1000).unref?.();
    setInterval(run, 60 * 60 * 1000).unref?.();
  }

  async receiveVerifyEmail(data) {
    const email = String(data.email || '').trim();
    const publickey = String(data.publickey || data.publicKey || '').trim();
    const mail = this.app.modules.returnModule('MailRelay');
    const canSend = !this.app.BROWSER && mail && Array.isArray(mail.services) && mail.services.length > 0;

    if (!email || !publickey) {
      return { success: false };
    }
    if (!canSend) {
      if (!this.dev) {
        return { success: false };
      }
      // Development only (see the constructor): show the short code on
      // screen because no email can be sent.
      const proof = await signEmailVerification(this.app, email, publickey);
      const code = issueCode(this.emailCodes, { email, publickey, signature: proof.signature });
      const serverkey = this.publicKey || (await this.app.wallet.getPublicKey());
      return { success: false, error: code, dev: true, publickey: serverkey };
    }

    try {
      const proof = await signEmailVerification(this.app, email, publickey);
      const code = issueCode(this.emailCodes, { email, publickey, signature: proof.signature });
      await verifyEmail(this.app, email, publickey, code);
      const serverkey = this.publicKey || (await this.app.wallet.getPublicKey());
      // QA C1: never return the signed code to the requester. The code is the
      // proof that the signer can read this inbox, so it must only travel by
      // email (code or link). Returning it here let any browser "verify" any
      // address without opening the email.
      return {
        success: true,
        publickey: serverkey
      };
    } catch (err) {
      return { success: false, mail_failed: true };
    }
  }

  // QA: swaps the 6-digit code from the verification email for the server's
  // signed proof. Wrong guesses are limited, see lib/email-code.js.
  async receiveRedeemEmailCode(data) {
    if (this.app.BROWSER) {
      return { success: false };
    }
    const email = String(data.email || '').trim();
    const publickey = String(data.publickey || data.publicKey || '').trim();
    const code = String(data.code || '');
    if (!email || !publickey || !code) {
      return { success: false, error: 'Enter the 6-digit code from the email.' };
    }
    const result = redeemCode(this.emailCodes, { email, publickey, code });
    if (!result.success) {
      return result;
    }
    const serverkey = this.publicKey || (await this.app.wallet.getPublicKey());
    return { success: true, signature: result.signature, publickey: serverkey };
  }

  respondTo(type) {
    if (type === 'saito-header' && !this.browser_active) {
      return [
        {
          text: 'SaitoSign',
          icon: this.icon,
          rank: 45,
          type: 'navigation',
          navigation: '/saitosign',
          callback: function () {
            navigateWindow('/saitosign');
          }
        }
      ];
    }

    return super.respondTo(type);
  }

  webServer(app, expressapp, express) {
    const webdir = `${__dirname}/web`;
    const slug = encodeURI(this.returnSlug());
    const mod_self = this;
    const path = require('path');
    const pdfRoot = path.dirname(require.resolve('pdfjs-dist/package.json'));
    const pdfRoute = '/' + slug + '/pdfjs/';
    expressapp.use(pdfRoute + 'build', express.static(path.join(pdfRoot, 'legacy', 'build')));
    for (const dir of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
      expressapp.use(pdfRoute + dir, express.static(path.join(pdfRoot, dir)));
    }

    // Opens password-locked PDFs in the sender's browser. Found by path, since
    // require.resolve would pull the library into the browser bundle.
    expressapp.get('/' + slug + '/unlock/pdf-lib.esm.min.js', function (req, res) {
      res.type('text/javascript');
      res.sendFile(path.join(pdfRoot, '..', '@cantoo', 'pdf-lib', 'dist', 'pdf-lib.esm.min.js'));
    });

    // The Terms of Use and Privacy Policy, each version at its own address.
    for (const name of ['terms', 'privacy']) {
      for (const route of [`/${slug}/${name}`, `/${slug}/${name}/:version`]) {
        expressapp.get(route, function (req, res) {
          const html = legalPage(name, req.params.version);
          res.setHeader('Content-type', 'text/html; charset=UTF-8');
          res.status(html ? 200 : 404).send(html || 'There is no such version.');
        });
      }
    }

    // The sender's "more time" link. Opening it shows a button; only pressing
    // the button extends.
    const extend = (confirm) => async function (req, res) {
      res.setHeader('Content-type', 'text/html; charset=UTF-8');
      res.setHeader('Cache-Control', 'no-store');
      try {
        res.send(await extendPage(mod_self, { id: String(req.query.id || ''), key: String(req.query.key || ''), confirm }));
      } catch (err) {
        console.error('SaitoSign could not extend a document:', err?.message || err);
        res.status(500).send('Something went wrong. Please try again in a minute.');
      }
    };
    expressapp.get('/' + slug + '/extend', extend(false));
    expressapp.post('/' + slug + '/extend', extend(true));

    // "Is this PDF unchanged?" The page sends the file's SHA-256, not the file.
    expressapp.get('/' + slug + '/check', function (req, res) {
      res.setHeader('Content-type', 'text/html; charset=UTF-8');
      res.send(checkPage());
    });
    expressapp.get('/' + slug + '/check/:hash', async function (req, res) {
      res.setHeader('Cache-Control', 'no-store');
      try {
        const { checkFile } = require('./lib/file-check');
        res.json(await checkFile(mod_self, req.params.hash, String(req.query.id || '')));
      } catch (err) {
        console.error('SaitoSign could not check a PDF:', err?.message || err);
        res.status(500).json({ error: true });
      }
    });

    // The link behind the blockchain ID printed on a signed PDF.
    expressapp.get('/' + slug + '/proof/:id', async function (req, res) {
      res.setHeader('Content-type', 'text/html; charset=UTF-8');
      res.setHeader('Cache-Control', 'no-store');
      try {
        const page = await proofPage(mod_self, req.params.id);
        res.status(page.status).send(page.html);
      } catch (err) {
        console.error('SaitoSign could not show a blockchain record:', err?.message || err);
        res.status(500).send('Something went wrong. Please try again in a minute.');
      }
    });

    expressapp.get(['/' + slug, '/' + slug + '/'], function (req, res) {
      res.setHeader('Content-type', 'text/html');
      res.charset = 'UTF-8';
      res.send(HomePage(app, mod_self, app.build_number));
    });

    expressapp.use('/' + slug, express.static(webdir));
  }
}

async function pdfBytes(file) {
  try {
    const text = new TextDecoder('latin1').decode(new Uint8Array(await file.arrayBuffer()));
    return text.slice(0, 1024).includes('%PDF');
  } catch (err) {
    return false;
  }
}

module.exports = SaitoSign;
