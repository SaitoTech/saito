const WorkspaceTemplate = require('./workspace.template');
const { paintPage, pageShape, releasePage, releaseDocuments } = require('./pdf-document');
const FieldOverlay = require('./overlays/field');
const IdentityPrompt = require('./overlays/identity');
const WhoTemplate = require('./overlays/who.template');
const SignOverlay = require('./overlays/sign');
const ClosePrompt = require('./overlays/close');
const SignerOverlay = require('./overlays/signer');
const PublishOverlay = require('./overlays/publish');
const WalletRestartPrompt = require('./overlays/wallet-restart');
const {
  ACTION_TYPES,
  addUser,
  resolveSigner,
  adoptTypedName,
  renameUser,
  removeUser,
  addAction,
  actionById,
  removeAction,
  actionsOnPage,
  stripSignatures,
  emptyDocument,
  revoke,
  hasPdf,
  pdfEntries,
  pageSource,
  isPdf,
  openPdfs
} = require('../document');
const { allActionsSigned, addInitial, addSignature, userActionsSigned, userSignaturesUploaded, verifiedMethods, verifyActionSignature, commitmentIntact, documentFullyVerified, verificationSatisfied, createCreatorProof } = require('../auth');
const { ACCEPT, CHOOSE_MESSAGE, prepareUpload } = require('../upload');
const { viewingAsSender } = require('../share-access');
const { knownSigners, matchSigner, rememberSigner } = require('../known-signers');

function walletKeys(app) {
  const raw = String(app.wallet?.publicKey || '').trim();
  const keys = [];
  if (raw) {
    keys.push(raw);
  }
  if (/^[0-9a-fA-F]+$/.test(raw) && raw.length >= 64 && app.crypto?.compressPublicKey) {
    const compressed = app.crypto.compressPublicKey(raw);
    if (compressed && !keys.includes(compressed)) {
      keys.push(compressed);
    }
  }
  return keys;
}

function decisionEntryFor(app, doc, mod) {
  const imported = mod?.receivedBy === 'file';
  const shared = !imported && (mod?.receivedBy === 'link' || Boolean(mod?.share?.id));
  const index = recognizedSignerIndex(app, doc, mod);
  const pending = index == null ? [] : unsignedPlacements(app, doc, index);
  // QA C5: only report success when this person actually has fields and
  // every one of them is signed. A matched record with no fields (e.g. a
  // remembered creator who is not signing) used to produce a false
  // "Document Signed Successfully" with zero signatures applied.
  const mine = index == null ? [] : (doc?.actions || []).filter((action) =>
    Number(action.user) === index && (action.type === 'signature' || action.type === 'initial'));
  if (index != null && mine.length > 0 && pending.length === 0 && (shared || imported)) {
    return imported ? 'signature-export' : 'signature-complete';
  }
  const creator = String(doc?.creator || '').trim();
  if (creator && walletKeys(app).includes(creator)) {
    return 'status';
  }
  return pending.length ? 'status' : 'recipient';
}

function canConfigure(app, record, mod) {
  if (mod?.receivedBy === 'link' || mod?.share?.id) {
    return false;
  }
  if (!record || record.finalized || !record.creator || !record.creatorProof?.signature) {
    return false;
  }
  return walletKeys(app).includes(String(record.creator).trim());
}

function canSignAction(app, action, user, record) {
  if (!action || !user) {
    return false;
  }
  if (action.type !== 'signature' && action.type !== 'initial') {
    return false;
  }
  if (verifyActionSignature(app, action, user, record)) {
    return false;
  }
  const theirs = String(user.publickey || '').trim();
  if (!theirs || !walletKeys(app).includes(theirs)) {
    return false;
  }
  return verificationSatisfied(app, record, user);
}

const { signerColor, initials, pagePoints, minimumBox, signatureText, widthForName } = require('../box-text');

const MIN_DRAG = 12;
// QA 23 Dec: a new box is about 16 points high on a Letter page (it was 26),
// and can be shrunk to 8 points, so it fits between two lines of a contract.
const CLICK_WIDTH = 0.17;
const CLICK_HEIGHT = 0.0202;
const ZOOM_MIN = 1;
const ZOOM_MAX = 3;
const ZOOM_STEP = 1.35;
const SIGN_CONFIRM_MS = 500;

class Workspace {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.page = 1;
    this.notice = '';
    this.placing = false;
    this.adding_signer = false;
    this.focus_name = false;
    this.draft = null;
    this.focus_field = null;
    this.confirming_field = null;
    this.sign_step = 0;
    this.sign_timer = null;
    this.sign_wait = null;
    this.sign_scroll_wait = null;
    this.sign_lock = false;
    this.intent = null;
    this.arming = false;
    this.drag = null;
    this.resize = null;
    this.arrived = null;
    this.overlay = null;
    this.publish = new PublishOverlay(app, mod);
    this.listening = false;
    this.pending_scroll = false;
    this.scroll_field = null;
    this.suspend_scroll = false;
    this.zoom = ZOOM_MIN;
    this.reader_moved = false;
    this.reader_x = 16;
    this.reader_y = 16;
    this.reader_drag = null;
    this.reader_expanded = false;
    this.field_type = '';
    this.sign_guide = null;
    this.sign_guide_off = false;
    this.sign_guide_ready = false;
  }

  offerWalletRestart(outcome) {
    if (this.walletRestart) {
      return;
    }
    const prompt = new WalletRestartPrompt(this.app, this.mod);
    this.walletRestart = prompt;
    const name = outcome?.name || outcome?.email || '';
    prompt.render(name, {
      onYes: () => {
        this.walletRestart = null;
        this.mod.acceptWalletRestart();
      },
      onNo: () => {
        this.walletRestart = null;
        this.mod.declineWalletRestart();
      },
      onClose: () => {
        this.walletRestart = null;
        this.mod.declineWalletRestart();
      }
    }, { signed: outcome?.signed === true });
  }

  show() {
    this.page = 1;
    this.notice = '';
    this.placing = false;
    this.adding_signer = false;
    this.focus_name = false;
    this.draft = null;
    this.cancelSignSequence();
    this.intent = null;
    this.arming = false;
    this.drag = null;
    this.resize = null;
    this.arrived = null;
    this.pending_scroll = false;
    this.scroll_field = null;
    this.zoom = ZOOM_MIN;
    this.reader_moved = false;
    this.reader_x = 16;
    this.reader_y = 16;
    this.reader_expanded = false;
    this.field_type = '';
    this.sign_guide = null;
    this.sign_guide_off = false;
    this.sign_guide_ready = false;
    this.render();
  }

  render() {
    const container = document.querySelector('.saito-container');
    const doc = this.mod.document;
    if (!container || !hasPdf(doc)) {
      return;
    }

    container.classList.add('saitosign');

    const src = pdfEntries(doc).map((entry) => entry.url || '').join('|');
    let root = container.querySelector(':scope > .workspace');
    if (!root || root.dataset.src !== src) {
      this.disconnectPages();
      releaseDocuments();
      container.innerHTML = WorkspaceTemplate(this.view());
      root = container.querySelector(':scope > .workspace');
      root.dataset.src = src;
      this.attachEvents(root);
    } else {
      this.update(root);
      return;
    }

    this.fitSheet(root);
    root.querySelector('.reader').innerHTML = WorkspaceTemplate.reader(this.view());
    this.watchPages(root);
    this.listen();
  }

  update(root) {
    const view = this.view();
    if (!this.patchRail(root, view)) {
      const list = root.querySelector('.rail .field-list');
      const listScroll = list ? list.scrollTop : 0;
      root.querySelector('.rail').innerHTML = WorkspaceTemplate.rail(view);
      this.keepListPosition(root, listScroll);
    } else {
      this.keepListPosition(root, root.querySelector('.rail .field-list')?.scrollTop || 0);
    }
    root.querySelector(':scope > .actions-col')?.remove();
    this.paintFields(root, view);

    if (this.focus_name) {
      root.querySelector('[data-signer-name]')?.focus();
      this.focus_name = false;
    }

    this.fitSheet(root);
    root.querySelector('.reader').innerHTML = WorkspaceTemplate.reader(view);
    this.refreshPages(root);
    if (this.pending_scroll) {
      this.pending_scroll = false;
      const fieldId = this.scroll_field;
      this.scroll_field = null;
      if (fieldId) {
        this.scrollToField(root, fieldId);
      } else {
        this.scrollToPage(root, this.page);
      }
    }
  }

  attachEvents(root) {
    root.addEventListener('click', (event) => {
      if (this.suppress_click) {
        this.suppress_click = false;
        return;
      }

      const doc = this.mod.document;
      if (!doc) {
        return;
      }

      if (event.target.closest('[data-add-signer]')) {
        if (!canConfigure(this.app, doc, this.mod)) return;
        this.adding_signer = true;
        this.focus_name = true;
        this.placing = false;
        this.update(root);
        return;
      }

      if (this.adding_signer && !event.target.closest('.add-signer')) {
        this.adding_signer = false;
        this.update(root);
        return;
      }

      const signer_row = event.target.closest('[data-open-signer]');
      if (signer_row) {
        this.openSigner(Number(signer_row.dataset.openSigner));
        return;
      }

      if (event.target.closest('[data-add-field]')) {
        if (!canConfigure(this.app, doc, this.mod)) return;
        this.openNewAction(root);
        return;
      }

      const listed = event.target.closest('[data-open-field]');
      if (listed) {
        if (needsIdentityGate(this.app, doc, this.mod)) {
          this.requestIdentityVerification();
          return;
        }
        this.openFieldInteraction(actionById(doc, listed.dataset.openField), root);
        return;
      }

      const placed = event.target.closest('[data-field-id]');
      if (placed) {
        if (needsIdentityGate(this.app, doc, this.mod)) {
          this.requestIdentityVerification();
          return;
        }
        this.openFieldInteraction(actionById(doc, placed.dataset.fieldId), root);
        return;
      }

      if (event.target.closest('[data-page="prev"]')) {
        this.cancelSignSequence();
        this.page = Math.max(1, this.page - 1);
        this.pending_scroll = true;
        this.update(root);
        return;
      }

      if (event.target.closest('[data-page="next"]')) {
        this.cancelSignSequence();
        this.page = Math.min(doc.document.page_count, this.page + 1);
        this.pending_scroll = true;
        this.update(root);
        return;
      }

      const zoom = event.target.closest('[data-zoom]');
      if (zoom && !zoom.disabled) {
        this.changeZoom(zoom.dataset.zoom === 'in' ? ZOOM_STEP : 1 / ZOOM_STEP, root);
        return;
      }

      if (event.target.closest('[data-reader-menu]')) {
        event.preventDefault();
        this.reader_expanded = !this.reader_expanded;
        root.querySelector('.reader').innerHTML = WorkspaceTemplate.reader(this.view());
        this.seatReader(root);
        return;
      }

      if (event.target.closest('[data-add-pdf]')) {
        event.preventDefault();
        this.pickPdfToAppend();
        return;
      }

      if (event.target.closest('[data-close-document]')) {
        event.preventDefault();
        this.cancelSignSequence();
        this.openClosePrompt();
        return;
      }

      if (event.target.closest('[data-not-invitee]')) {
        event.preventDefault();
        this.notice = 'This link was sent to someone else. Please close this page and let the sender know, so they can send it to you.';
        this.update(root);
        return;
      }

      if (event.target.closest('[data-verify-identity]')) {
        event.preventDefault();
        this.requestIdentityVerification();
        return;
      }

      if (event.target.closest('[data-export]')) {
        if (doc.finalized) {
          this.cancelSignSequence();
          if (viewingAsSender(this.app, doc, this.mod)) {
            this.showSentStatus();
            return;
          }
          if (userSignaturesUploaded(this.app, doc, this.mod.share?.acceptedSignatures)) {
            this.publish.openStatus('', 'status');
            return;
          }
          const entry = this.decisionEntry();
          if (entry === 'signature-complete') {
            this.publish.uploadCompletedSignatures();
            return;
          }
          this.publish.openStatus('', entry);
          return;
        }
        const pending = (doc.actions || []).some((action) => !doc.users[action.user]);
        if (!(doc.actions || []).length || pending) {
          this.notice = pending
            ? 'Confirm who signs each box before finalizing.'
            : this.notice;
          this.update(root);
          return;
        }
        this.notice = '';
        this.cancelSignSequence();
        this.publish.render('prepare');
      }
    });

    root.addEventListener('submit', (event) => {
      const form = event.target.closest('.add-signer');
      if (!form) {
        return;
      }
      event.preventDefault();
      const doc = this.mod.document;
      if (!canConfigure(this.app, doc, this.mod)) return;
      const name = form.querySelector('[data-signer-name]')?.value.trim();
      if (!doc || !name) {
        return;
      }
      const known = matchSigner(this.app, name);
      const decision = resolveSigner(doc, known?.email || name, known ? known.name : undefined);
      if (decision.action === 'existing') {
        if (decision.conflict) {
          if (known?.name && adoptTypedName(doc, decision.index, known.name, this.app.wallet?.publicKey)) {
            renamedSignerNotice(known.name);
          } else {
            duplicateSignerNotice();
          }
        }
        this.arrived = decision.index;
        this.adding_signer = false;
        this.update(root);
        return;
      }
      this.arrived = addUser(doc, decision.name, this.app.wallet?.publicKey);
      const added = doc.users[this.arrived];
      if (added && known?.email) {
        added.email = known.email;
      } else if (added && isEmailAddress(name)) {
        added.email = name;
        added.name = nameFromEmail(name);
      }
      if (added) {
        rememberSigner(this.app, added.name, added.email);
      }
      this.adding_signer = false;
      this.update(root);
    });

    root.addEventListener('change', (event) => {
      const page_input = event.target.closest('[data-page-input]');
      if (!page_input || !this.mod.document) {
        return;
      }
      this.cancelSignSequence();
      this.page = clampPage(page_input.value, this.mod.document.document.page_count, this.page);
      this.pending_scroll = true;
      this.update(root);
    });

    const reader = root.querySelector('.reader');
    reader.addEventListener('pointerdown', (event) => this.beginReaderDrag(event));
    reader.addEventListener('pointermove', (event) => this.moveReader(event, root));
    reader.addEventListener('pointerup', (event) => this.endReaderDrag(event));
    reader.addEventListener('pointercancel', (event) => this.endReaderDrag(event));

    const sheet = root.querySelector('.sheet');
    sheet.addEventListener('pointerdown', (event) => this.beginSelection(event, root));
    sheet.addEventListener('pointermove', (event) => this.moveSelection(event, root));
    sheet.addEventListener('pointerup', (event) => this.endSelection(event, root));
    sheet.addEventListener('pointercancel', (event) => this.endSelection(event, root));

    root.querySelector('.sheet-wrap').addEventListener(
      'scroll',
      () => this.onScroll(root),
      { passive: true }
    );
    root.querySelector('.sheet-wrap').addEventListener(
      'wheel',
      () => this.interruptSigning(root),
      { passive: true }
    );
  }

  beginSelection(event) {
    if (event.button !== 0) {
      return;
    }
    if (event.target.closest('[data-resize]')) {
      this.beginResize(event);
      return;
    }
    if (this.beginMove(event)) {
      return;
    }

    const doc = this.mod.document;
    const direct = Boolean(doc && !doc.finalized && canConfigure(this.app, doc, this.mod));
    if (!this.placing && !direct) {
      return;
    }
    if (event.target.closest('[data-field-id]')) {
      return;
    }

    const stage = event.target.closest('.fields');
    const page = stage?.closest('.pdf-page');
    if (!stage || !page) {
      return;
    }

    const box = stage.getBoundingClientRect();
    if (!box.width || !box.height) {
      return;
    }

    this.drag = {
      pointer: event.pointerId,
      box,
      page: Number(page.dataset.page),
      stage,
      x0: event.clientX,
      y0: event.clientY
    };
    this.draft = null;
    stage.setPointerCapture(event.pointerId);
  }

  moveSelection(event, root) {
    if (this.resize && this.resize.pointer === event.pointerId) {
      this.applyResize(event);
      return;
    }
    if (this.move && this.move.pointer === event.pointerId) {
      this.applyMove(event);
      return;
    }

    if (!this.drag || this.drag.pointer !== event.pointerId) {
      return;
    }

    const rect = rectangle(this.drag, event.clientX, event.clientY);
    if (!rect) {
      return;
    }

    const intent = this.intent || {};
    this.draft = {
      page: this.drag.page,
      type: intent.type || 'signature',
      user: Number.isInteger(intent.user) ? intent.user : -1,
      pendingName: intent.newName || '',
      ...rect
    };
    paintDraft(this.drag.stage, this.draft);
  }

  endSelection(event, root) {
    if (this.resize && this.resize.pointer === event.pointerId) {
      this.finishResize(event);
      return;
    }
    if (this.move && this.move.pointer === event.pointerId) {
      this.finishMove(event, root);
      return;
    }

    if (!this.drag || this.drag.pointer !== event.pointerId) {
      return;
    }

    const stage = this.drag.stage;
    const page = this.drag.page;
    const drag = this.drag;
    if (stage?.hasPointerCapture(event.pointerId)) {
      stage.releasePointerCapture(event.pointerId);
    }

    const rect = rectangle(drag, event.clientX, event.clientY);
    const direct = !this.placing;
    this.drag = null;

    if (direct) {
      const box = !rect || rect.pixels < MIN_DRAG
        ? defaultFieldBox(drag, drag.x0, drag.y0, this.field_type)
        : fitBox(rect, minimumBox(this.mod.document, page));
      this.placeSignature(page, box, root);
      return;
    }

    if (!rect || rect.pixels < MIN_DRAG) {
      this.draft = null;
      this.update(root);
      return;
    }

    const doc = this.mod.document;
    const intent = this.intent;
    if (!canConfigure(this.app, doc, this.mod)) {
      this.draft = null;
      this.placing = false;
      this.intent = null;
      this.update(root);
      return;
    }
    this.page = page;

    if (!doc || !intent) {
      this.placing = false;
      this.draft = null;
      this.intent = null;
      this.update(root);
      return;
    }

    let user = intent.user;
    if (intent.newName) {
      const decision = resolveSigner(doc, intent.email || intent.newName, intent.email ? intent.newName : undefined);
      if (decision.action === 'existing') {
        if (decision.conflict) {
          if (adoptTypedName(doc, decision.index, intent.newName, this.app.wallet?.publicKey)) {
            rememberSigner(this.app, doc.users[decision.index].name, doc.users[decision.index].email);
            renamedSignerNotice(doc.users[decision.index].name);
          } else {
            duplicateSignerNotice();
          }
        }
        user = decision.index;
      } else {
        user = addUser(doc, decision.name, this.app.wallet?.publicKey);
        if (intent.email && doc.users[user]) {
          doc.users[user].email = intent.email;
        }
        if (doc.users[user]) {
          rememberSigner(this.app, doc.users[user].name, doc.users[user].email);
        }
      }
      this.arrived = user;
    }
    if (!doc.users[user]) {
      this.draft = null;
      this.update(root);
      return;
    }

    placeConfiguredAction(doc, {
      type: intent.type,
      user,
      page,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      everyPage: intent.everyPage === true
    }, this.app.wallet?.publicKey);
    this.intent = null;
    this.placing = false;
    this.draft = null;
    this.update(root);
  }

  placeSignature(page, box, root) {
    const doc = this.mod.document;
    this.draft = null;
    this.placing = false;
    if (!doc || doc.finalized || !canConfigure(this.app, doc, this.mod) || !box) {
      this.update(root);
      return;
    }

    this.page = page;
    this.intent = null;
    this.focus_field = null;
    this.draft = {
      page,
      type: this.field_type || '',
      user: doc.users.length ? 0 : -1,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height
    };
    this.suppress_click = true;
    setTimeout(() => {
      this.suppress_click = false;
    }, 0);
    this.update(root);
    this.openField(root);
  }

  beginMove(event) {
    const fieldEl = event.target.closest('[data-field-id]');
    const stage = fieldEl?.closest('.fields');
    const doc = this.mod.document;
    const action = fieldEl ? actionById(doc, fieldEl.dataset.fieldId) : null;
    if (!fieldEl || !stage || !action || !canConfigure(this.app, doc, this.mod)) {
      return false;
    }
    const box = stage.getBoundingClientRect();
    if (!box.width || !box.height) {
      return false;
    }
    const point = pointerFraction(box, event.clientX, event.clientY);
    this.move = {
      pointer: event.pointerId,
      stage,
      fieldEl,
      action,
      x: action.x,
      y: action.y,
      width: action.width,
      height: action.height,
      offsetX: point.x - action.x,
      offsetY: point.y - action.y,
      x0: event.clientX,
      y0: event.clientY,
      next: null,
      moved: false
    };
    stage.classList.add('dragging');
    fieldEl.classList.add('moving');
    stage.setPointerCapture(event.pointerId);
    return true;
  }

  applyMove(event) {
    const move = this.move;
    const box = move.stage.getBoundingClientRect();
    if (!box.width || !box.height) {
      return;
    }
    const point = pointerFraction(box, event.clientX, event.clientY);
    const next = placeBox(move, point.x - move.offsetX, point.y - move.offsetY);
    move.next = next;
    move.moved = move.moved || Math.hypot(event.clientX - move.x0, event.clientY - move.y0) >= MIN_DRAG;
    move.fieldEl.style.left = `${(next.x * 100).toFixed(2)}%`;
    move.fieldEl.style.top = `${(next.y * 100).toFixed(2)}%`;
  }

  finishMove(event, root) {
    const move = this.move;
    if (move.stage?.hasPointerCapture(event.pointerId)) {
      move.stage.releasePointerCapture(event.pointerId);
    }
    move.stage.classList.remove('dragging');
    move.fieldEl.classList.remove('moving');
    const traveled = Math.hypot(event.clientX - move.x0, event.clientY - move.y0) >= MIN_DRAG;
    const next = move.moved || traveled ? move.next : null;
    const doc = this.mod.document;
    const repositioned = Boolean(next && canConfigure(this.app, doc, this.mod) && (move.action.x !== next.x || move.action.y !== next.y));
    if (repositioned) {
      syncGroupGeometry(doc, move.action, {
        x: next.x,
        y: next.y,
        width: move.action.width,
        height: move.action.height
      });
      stripSignatures(doc);
      doc.edited = true;
      if (this.draft && Number(this.draft.id) === Number(move.action.id)) {
        this.draft.x = next.x;
        this.draft.y = next.y;
      }
    } else {
      move.fieldEl.style.left = `${(move.x * 100).toFixed(2)}%`;
      move.fieldEl.style.top = `${(move.y * 100).toFixed(2)}%`;
    }
    const action = move.action;
    this.move = null;
    if (repositioned || next) {
      this.suppress_click = true;
      setTimeout(() => {
        this.suppress_click = false;
      }, 0);
      if (repositioned) {
        this.update(root);
      }
      return;
    }
    this.suppress_click = true;
    setTimeout(() => {
      this.suppress_click = false;
    }, 0);
    this.openFieldInteraction(action, root);
  }

  beginResize(event) {
    const handle = event.target.closest('[data-resize]');
    const fieldEl = handle?.closest('[data-field-id]');
    const stage = handle?.closest('.fields');
    const doc = this.mod.document;
    const action = fieldEl ? actionById(doc, fieldEl.dataset.fieldId) : null;
    if (!handle || !stage || !action || !canConfigure(this.app, doc, this.mod)) {
      return;
    }
    const box = stage.getBoundingClientRect();
    if (!box.width || !box.height) {
      return;
    }
    this.resize = {
      pointer: event.pointerId,
      edge: handle.dataset.resize,
      box,
      stage,
      action,
      x: action.x,
      y: action.y,
      width: action.width,
      height: action.height,
      next: null
    };
    stage.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  applyResize(event) {
    const resize = this.resize;
    const point = pointerFraction(resize.box, event.clientX, event.clientY);
    const next = resizeBox(resize, resize.edge, point.x, point.y, minimumBox(this.mod.document, resize.action.page));
    resize.next = next;
    const el = resize.stage.querySelector(`[data-field-id="${CSS.escape(String(resize.action.id))}"]`);
    if (!el) {
      return;
    }
    el.style.left = `${(next.x * 100).toFixed(2)}%`;
    el.style.top = `${(next.y * 100).toFixed(2)}%`;
    el.style.width = `${(next.width * 100).toFixed(2)}%`;
    el.style.height = `${(next.height * 100).toFixed(2)}%`;
    const text = el.querySelector('.text');
    if (text) {
      const name = this.mod.document.users[resize.action.user]?.name || '';
      text.textContent = boxLabel(resize.action.type, name, this.mod.document, { ...resize.action, ...next });
    }
  }

  finishResize(event) {
    const resize = this.resize;
    if (resize.stage?.hasPointerCapture(event.pointerId)) {
      resize.stage.releasePointerCapture(event.pointerId);
    }
    const next = resize.next;
    const doc = this.mod.document;
    if (next && canConfigure(this.app, doc, this.mod)) {
      const action = resize.action;
      const changed = action.x !== next.x || action.y !== next.y || action.width !== next.width || action.height !== next.height;
      if (changed) {
        syncGroupGeometry(doc, action, next);
        stripSignatures(doc);
        doc.edited = true;
        if (this.draft && Number(this.draft.id) === Number(action.id)) {
          this.draft.x = next.x;
          this.draft.y = next.y;
          this.draft.width = next.width;
          this.draft.height = next.height;
        }
        const root = document.querySelector('.saito-container > .workspace');
        if (root) {
          this.update(root);
        }
      }
    }
    this.resize = null;
    const moved = Boolean(next);
    if (moved) {
      this.suppress_click = true;
      setTimeout(() => {
        this.suppress_click = false;
      }, 0);
    }
  }

  openClosePrompt() {
    if (this.close_prompt) {
      return;
    }
    const prompt = new ClosePrompt(this.app, this.mod);
    this.close_prompt = prompt;
    prompt.render({
      onDismiss: () => {
        if (this.close_prompt === prompt) {
          this.close_prompt = null;
        }
      },
      onLeave: () => this.leaveDocument(),
      onExport: () => this.exportWorkingCopy()
    });
  }

  pickPdfToAppend() {
    const doc = this.mod.document;
    if (!doc || doc.finalized) {
      return;
    }
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ACCEPT;
    input.style.display = 'none';
    input.onchange = () => {
      const file = input.files && input.files[0];
      if (file) {
        this.appendPdf(file);
      }
    };
    input.click();
  }

  async appendPdf(upload) {
    const doc = this.mod.document;
    const root = document.querySelector('.saito-container > .workspace');
    if (!doc || doc.finalized) {
      return;
    }
    let file = null;
    let problem = '';
    try {
      file = await prepareUpload(upload);
    } catch (err) {
      problem = err?.code === 'upload' ? err.message : 'That file could not be read.';
    }
    if (!file || !isPdf(file)) {
      this.notice = problem || CHOOSE_MESSAGE;
      if (root) {
        this.update(root);
      }
      return;
    }

    let added;
    try {
      added = await openPdfs([file]);
    } catch (err) {
      this.notice = err?.code === 'pdf-password' ? err.message : 'That PDF could not be read.';
      if (root) {
        this.update(root);
      }
      return;
    }

    doc.document.pdf = pdfEntries(doc).concat(pdfEntries(added));
    doc.document.page_count = pdfEntries(doc).reduce((total, entry) => total + (Number(entry.page_count) || 0), 0);
    doc.edited = true;
    stripSignatures(doc);
    if (doc.creator) {
      await createCreatorProof(this.app, doc, doc.creator);
    }
    this.notice = '';
    this.render();
  }

  async exportWorkingCopy() {
    const before = this.mod.document;
    const finalized = before?.finalized === true;
    const saved = await this.mod.exportDocument({ draft: true });
    if (this.mod.document !== before || this.mod.document?.finalized !== finalized) {
      return false;
    }
    return saved === true;
  }

  leaveDocument() {
    if (this.leavingHome) {
      return;
    }
    this.leavingHome = true;
    try {
      this.leaveDocumentNow();
    } finally {
      this.leavingHome = false;
    }
  }

  leaveDocumentNow() {
    this.cancelSignSequence();
    if (this.overlay && this.overlay.close) {
      this.overlay.close();
      this.overlay = null;
    }
    if (this.sign_overlay) {
      this.sign_closing = true;
      this.sign_overlay.close();
      this.sign_closing = false;
      this.sign_overlay = null;
    }
    if (this.publish && this.publish.close) {
      this.publish.close();
    }
    this.focus_field = null;
    revoke(this.mod.document);
    this.mod.document = emptyDocument();
    this.close_prompt = null;
    this.mod.main.showSplash();
  }

  openSigner(index) {
    const user = this.mod.document.users[index];
    if (!user) {
      return;
    }

    const overlay = new SignerOverlay(this.app, this.mod);
    this.overlay = overlay;
    const identity = userIdentity(user);
    overlay.render(
      {
        name: identity.name,
        email: identity.email,
        publickey: user.publickey || '',
        verified: verifiedMethods(this.app, user).length > 0,
        signed: user.signed === true,
        editable: canConfigure(this.app, this.mod.document, this.mod)
      },
      {
        onUpdate: (fields) => this.saveUser(index, fields),
        onRemove: () => {
          if (!canConfigure(this.app, this.mod.document, this.mod)) return;
          removeUser(this.mod.document, index, this.app.wallet?.publicKey);
          overlay.close();
        },
        onClose: () => {
          if (this.overlay === overlay) {
            this.overlay = null;
          }
          const current = document.querySelector('.saito-container > .workspace');
          if (current) {
            this.update(current);
          }
        }
      }
    );
  }

  saveUser(index, fields) {
    const doc = this.mod.document;
    if (!canConfigure(this.app, doc, this.mod)) return;
    const user = doc.users[index];
    if (!fields || !user) {
      return;
    }

    const nextEmail = String(fields.email || '').trim();
    if (nextEmail && nextEmail !== String(user.email || '').trim()) {
      const decision = resolveSigner(doc, nextEmail, fields.name || user.name, index);
      if (decision.action === 'existing') {
        if (decision.conflict) {
          duplicateSignerNotice();
        }
        return;
      }
    }

    if (fields.name) {
      renameUser(doc, index, fields.name, this.app.wallet?.publicKey);
    }
    if ((user.email || '') !== fields.email) {
      user.email = fields.email;
      doc.edited = true;
    }
    rememberSigner(this.app, user.name, user.email);
    this.overlay.close();
  }

  openNewAction(root) {
    const doc = this.mod.document;
    if (!canConfigure(this.app, doc, this.mod)) {
      return;
    }
    this.placing = false;
    this.focus_field = null;
    this.draft = null;
    this.intent = null;
    const current = document.querySelector('.saito-container > .workspace') || root;
    if (current) {
      this.update(current);
    }
    this.openField(root);
  }

  // QA 22 Dec: "Sign it now" opened the other signer's email check once the
  // sender's own email was already confirmed, because only people still to be
  // confirmed were listed.
  signAsSender(chosenIndex) {
    const doc = this.mod.document;
    if (Number.isInteger(chosenIndex)) {
      this.mod.invitedSigner = chosenIndex;
    }
    const index = Number.isInteger(chosenIndex) ? chosenIndex : recognizedSignerIndex(this.app, doc, this.mod);
    const user = index == null ? null : doc?.users?.[index];
    if (user && signerRelation(this.app, user, doc).verified) {
      const next = unsignedPlacements(this.app, doc, index)[0];
      if (next) {
        this.continueSigning(next.id);
        return;
      }
    }
    if (user && eligibleIdentitySigners(this.app, doc, this.mod).some((candidate) => candidate.index === index)) {
      this.openIdentityVerification(index);
      return;
    }
    this.requestIdentityVerification();
  }

  // Fetches the stored copy first, so the sender sees who has signed by now.
  async showSentStatus() {
    if (this.checkingStatus) {
      return;
    }
    this.checkingStatus = true;
    try {
      await this.mod.refreshSentDocument();
    } finally {
      this.checkingStatus = false;
    }
    this.publish.openStatus('', 'status');
  }

  requestIdentityVerification() {
    const doc = this.mod.document;
    const candidates = eligibleIdentitySigners(this.app, doc, this.mod);
    if (!candidates.length) {
      return;
    }
    const recognized = candidates.find((candidate) => signerRelation(this.app, candidate.user, doc).recognized);
    if (recognized) {
      this.openIdentityVerification(recognized.index);
      return;
    }
    if (candidates.length === 1) {
      // QA: the first screen already names the person ("Start as Jane
      // Seller"), so pressing it is the confirmation.
      this.openIdentityVerification(candidates[0].index);
      return;
    }
    const rows = candidates.map((candidate) => ({
      index: candidate.index,
      name: candidate.user.name || candidate.user.email || 'Signer',
      email: candidate.user.email || ''
    }));
    this.publish.whoOverlay.show(WhoTemplate(rows));
    const chooser = document.querySelector('.saitosign-who');
    if (!chooser) {
      return;
    }
    chooser.onclick = (event) => {
      const choice = event.target.closest('[data-who-signer]');
      if (!choice) {
        return;
      }
      event.preventDefault();
      const index = Number(choice.dataset.whoSigner);
      const candidate = candidates.find((item) => item.index === index);
      if (!candidate) {
        return;
      }
      this.publish.whoOverlay.close();
      // QA: the person just picked their own name; don't ask "Is this you?"
      // a second time.
      this.openIdentityVerification(candidate.index);
    };
  }

  confirmRecipientIdentity(candidate) {
    const name = candidate.user?.name || candidate.user?.email || '';
    const prompt = new IdentityPrompt(this.app, this.mod);
    prompt.render(name, {
      onYes: () => this.openIdentityVerification(candidate.index)
    });
  }

  openIdentityVerification(index) {
    const doc = this.mod.document;
    const action = (doc?.actions || []).find((item) => {
      return item.user === index && (item.type === 'signature' || item.type === 'initial');
    });
    if (!action) {
      return;
    }
    this.publish.beginVerification(index, action.id);
  }

  openFieldInteraction(field, root) {
    const doc = this.mod.document;
    if (!field || !doc) {
      return;
    }
    if (needsIdentityGate(this.app, doc, this.mod)) {
      this.requestIdentityVerification();
      return;
    }
    if (!doc.finalized) {
      if (canConfigure(this.app, doc, this.mod)) {
        this.openExisting(field, root);
      }
      return;
    }
    if (field.type !== 'signature' && field.type !== 'initial') {
      if (canConfigure(this.app, doc, this.mod)) {
        this.openExisting(field, root);
      }
      return;
    }
    this.followSignGuide(field);

    const user = doc.users[field.user];
    const relation = signerRelation(this.app, user, doc);
    if (relation.recognized && relation.verified) {
      this.openSignPrompt(field);
      return;
    }
    if (relation.recognized) {
      this.publish.beginVerification(field.user, field.id);
      return;
    }
    if (relation.bound && !relation.recognized) {
      this.openExisting(field, root);
      return;
    }

    const prompt = new IdentityPrompt(this.app, this.mod);
    const name = user?.name || user?.email || '';
    prompt.render(name, {
      onYes: () => this.publish.beginVerification(field.user, field.id)
    });
  }

  continueSigning(actionId) {
    const doc = this.mod.document;
    const action = actionById(doc, actionId);
    const user = action ? doc.users[action.user] : null;
    if (!doc?.finalized || !action || !user) {
      return;
    }
    if (!verificationSatisfied(this.app, doc, user)) {
      this.publish.beginVerification(action.user, action.id);
      return;
    }
    if (!canSignAction(this.app, action, user, doc)) {
      return;
    }
    this.ensureSignGuide();
    const guided = actionById(doc, this.sign_guide) || unsignedPlacements(this.app, doc, action.user)[0] || action;
    this.focus_field = null;
    this.page = guided.page;
    this.pending_scroll = true;
    this.scroll_field = guided.id;
    const root = document.querySelector('.saito-container > .workspace');
    if (root) {
      this.update(root);
    }
    // QA: the signer has just confirmed who they are; go straight to the
    // first box instead of making them find and click "CLICK HERE".
    if (canSignAction(this.app, guided, doc.users[guided.user], doc)) {
      this.openSignPrompt(guided);
    }
  }

  ensureSignGuide() {
    if (this.sign_guide_ready || this.sign_guide_off) {
      return;
    }
    const doc = this.mod.document;
    if (!doc?.finalized) {
      return;
    }
    const index = recognizedSignerIndex(this.app, doc, this.mod);
    if (index == null) {
      return;
    }
    const user = doc.users[index];
    if (!verificationSatisfied(this.app, doc, user)) {
      return;
    }
    this.sign_guide_ready = true;
    const first = unsignedPlacements(this.app, doc, index)[0];
    this.sign_guide = first ? first.id : null;
  }

  followSignGuide(field) {
    if (!field || this.sign_guide == null || this.sign_guide_off) {
      return;
    }
    const queue = unsignedPlacements(this.app, this.mod.document, field.user).map((action) => action.id);
    const next = guideOnClick(this.sign_guide, false, field.id, queue);
    this.sign_guide = next.guideId;
    this.sign_guide_off = next.dismissed;
  }

  syncSignGuide() {
    if (this.sign_guide == null || this.sign_guide_off) {
      return;
    }
    const doc = this.mod.document;
    const current = actionById(doc, this.sign_guide);
    if (!current) {
      this.sign_guide = null;
      return;
    }
    const queue = unsignedPlacements(this.app, doc, current.user);
    if (queue.some((action) => Number(action.id) === Number(this.sign_guide))) {
      return;
    }
    this.sign_guide = queue[0] ? queue[0].id : null;
  }

  decisionEntry() {
    return decisionEntryFor(this.app, this.mod.document, this.mod);
  }

  guideText(doc) {
    if (viewingAsSender(this.app, doc, this.mod)) {
      return allActionsSigned(this.app, doc.actions, doc.users, doc)
        ? 'Everyone has signed this document.'
        : 'This document has been sent. You do not need to do anything else.';
    }
    const started = (doc?.actions || []).length > 0;
    const index = recognizedSignerIndex(this.app, doc, this.mod);
    const user = index == null ? null : doc?.users?.[index];
    const verified = Boolean(user && verificationSatisfied(this.app, doc, user));
    const signing = Boolean(
      doc?.finalized
      && user
      && verified
      && unsignedPlacements(this.app, doc, index).length
    );
    const complete = Boolean(doc?.finalized && verified && !signing);
    return signingGuideText(doc?.finalized === true, started, signing, complete);
  }

  openSignPrompt(field, options = {}) {
    const doc = this.mod.document;
    const root = document.querySelector('.saito-container > .workspace');
    if (!options.sequence) {
      this.cancelSignSequence();
    }
    if (!doc?.finalized || !field || !root) {
      return;
    }
    const start = canSignAction(this.app, field, doc.users[field.user], doc)
      ? field
      : nextUnsignedAction(this.app, doc, field.user, field);
    if (!start) {
      const entry = this.decisionEntry();
      if (entry !== 'signature-complete') {
        this.publish.openStatus('', entry);
      }
      return;
    }
    const user = doc.users[start.user];
    if (!verificationSatisfied(this.app, doc, user)) {
      this.publish.beginVerification(start.user, start.id);
      return;
    }
    this.focus_field = start.id;
    this.page = start.page;
    if (!options.sequence) {
      this.pending_scroll = true;
      this.scroll_field = start.id;
    }
    this.update(root);
    this.dismissSignOverlay();
    const overlay = new SignOverlay(this.app, this.mod);
    this.sign_overlay = overlay;
    // QA: tell the signer where they are ("Signature 1 of 3") and offer
    // "Sign all" whenever more than one box is left.
    const remaining = unsignedPlacements(this.app, doc, start.user).length;
    const total = (doc.actions || []).filter((item) => {
      return item.user === start.user && (item.type === 'signature' || item.type === 'initial');
    }).length;
    overlay.render(
      {
        name: user?.name || '',
        email: user?.email || '',
        signAll: signerCoversAllPages(doc, start.user),
        remaining,
        total,
        position: Math.max(1, total - remaining + 1)
      },
      {
        onSign: () => this.signThenAdvance(start),
        onSignAll: () => this.signAllPages(start),
        onClose: () => {
          if (this.sign_closing) {
            return;
          }
          if (this.sign_overlay === overlay) {
            this.sign_overlay = null;
          }
          this.cancelSignSequence();
          if (Number(this.focus_field) === Number(start.id)) {
            this.focus_field = null;
          }
          const current = document.querySelector('.saito-container > .workspace');
          if (current) {
            this.update(current);
          }
        }
      }
    );
  }

  async signThenAdvance(action) {
    if (this.sign_lock) {
      return false;
    }
    this.sign_lock = true;
    this.sign_error = '';
    this.cancelSignSequence();
    const token = this.sign_step;
    try {
      const signed = await this.signAction(action);
      const root = document.querySelector('.saito-container > .workspace');
      if (!signed) {
        return false;
      }
      this.syncSignGuide();
      if (this.sign_step !== token) {
        if (root) {
          this.update(root);
        }
        return true;
      }
      const next = nextUnsignedAction(this.app, this.mod.document, action.user, action);
      this.dismissSignOverlay();
      this.focus_field = null;
      this.confirming_field = action.id;
      if (root) {
        this.update(root);
      }
      await this.waitForSignStep(SIGN_CONFIRM_MS);
      if (this.sign_step !== token) {
        return true;
      }
      this.confirming_field = null;
      const current = document.querySelector('.saito-container > .workspace');
      if (!next) {
        this.focus_field = null;
        if (current) {
          this.update(current);
        }
        this.afterLastSignature();
        return true;
      }
      const guided = this.sign_guide_ready && !this.sign_guide_off;
      this.focus_field = guided ? null : next.id;
      this.page = next.page;
      if (current) {
        this.update(current);
        await this.scrollToField(current, next.id, { smooth: true, preferTop: true });
      }
      if (this.sign_step !== token || !document.querySelector('.saito-container > .workspace')) {
        return true;
      }
      // QA: keep the signer moving. The next box's prompt opens by itself,
      // the way the established services walk a signer from box to box.
      // Closing the prompt stops the sequence.
      this.openSignPrompt(next, { sequence: true });
      return true;
    } finally {
      this.sign_lock = false;
    }
  }

  dismissSignOverlay() {
    if (!this.sign_overlay) {
      return;
    }
    this.sign_closing = true;
    this.sign_overlay.close();
    this.sign_closing = false;
    this.sign_overlay = null;
  }

  cancelSignSequence() {
    this.sign_step = (this.sign_step || 0) + 1;
    this.confirming_field = null;
    if (this.sign_wait) {
      const finish = this.sign_wait;
      this.sign_wait = null;
      finish();
    } else if (this.sign_timer) {
      clearTimeout(this.sign_timer);
      this.sign_timer = null;
    }
    if (this.sign_scroll_wait) {
      const finishScroll = this.sign_scroll_wait;
      this.sign_scroll_wait = null;
      finishScroll();
    }
    if (typeof document === 'undefined') {
      return;
    }
    const wrap = document.querySelector('.saito-container > .workspace .sheet-wrap');
    if (wrap?.scrollTo) {
      wrap.scrollTo({ top: wrap.scrollTop, left: wrap.scrollLeft, behavior: 'auto' });
    }
  }

  interruptSigning(root) {
    if (!this.sign_timer && this.confirming_field == null && !this.sign_lock && !this.sign_scroll_wait) {
      return;
    }
    this.cancelSignSequence();
    if (root) {
      this.update(root);
    }
  }

  waitForSignStep(ms) {
    return new Promise((resolve) => {
      const finish = () => {
        if (this.sign_timer) {
          clearTimeout(this.sign_timer);
          this.sign_timer = null;
        }
        if (this.sign_wait === finish) {
          this.sign_wait = null;
        }
        resolve();
      };
      this.sign_wait = finish;
      this.sign_timer = setTimeout(finish, ms);
    });
  }

  async signAllPages(action) {
    if (this.sign_lock) {
      return false;
    }
    this.sign_lock = true;
    this.sign_error = '';
    const token = this.sign_step;
    const userIndex = action?.user;
    try {
      const doc = this.mod.document;
      const pending = unsignedPlacements(this.app, doc, userIndex);
      const pageCount = Number(doc?.document?.page_count) || pending.length;
      if (!pending.length) {
        this.finishSigning(userIndex);
        return true;
      }
      let privateKey = null;
      for (let index = 0; index < pending.length; index += 1) {
        if (this.sign_step !== token || this.sign_overlay == null) {
          return true;
        }
        const current = pending[index];
        const root = document.querySelector('.saito-container > .workspace');
        if (!root) {
          return true;
        }
        this.sign_overlay.setProgress(`Signing page ${current.page} of ${pageCount}`);
        this.focusSigningTarget(root, current);
        const scrolled = this.scrollToField(root, current.id, { smooth: true, preferTop: true });
        if (!privateKey) {
          privateKey = await this.app.wallet.getPrivateKey();
        }
        await scrolled;
        if (this.sign_step !== token || this.sign_overlay == null) {
          return true;
        }
        const signed = await this.signAction(current, privateKey);
        if (!signed) {
          const reason = this.sign_error || 'This signature could not be created.';
          this.sign_error = `Signing stopped on page ${current.page}. ${reason} Signatures already added are saved.`;
          this.focus_field = current.id;
          this.page = current.page;
          this.syncSignGuide();
          const failed = document.querySelector('.saito-container > .workspace');
          if (failed) {
            this.paintFields(failed, this.view());
          }
          return false;
        }
        this.markFieldSigned(root, current);
        this.syncSignGuide();
        await waitForPaint();
        await new Promise((resolve) => setTimeout(resolve, 280));
      }
      if (this.sign_step !== token || this.sign_overlay == null) {
        return true;
      }
      this.finishSigning(userIndex);
      return true;
    } catch (err) {
      this.sign_error = err?.message || 'Could not sign the remaining pages. Signatures already added are saved.';
      return false;
    } finally {
      this.sign_lock = false;
    }
  }

  shareResultNote(result) {
    if (!this.mod.share?.id || result?.skipped) {
      return 'You have added your signature everywhere required on the document.';
    }
    if (!result?.ok) {
      return result?.error || 'Your signature is saved on this device. The shared document was not updated.';
    }
    if (result.complete) {
      return 'The shared document is now fully signed.';
    }
    if (result.already_present) {
      return 'Your signature is already in the shared document.';
    }
    return 'Your signature has been added to the shared document.';
  }

  async finishSigning() {
    this.syncSignGuide();
    this.dismissSignOverlay();
    this.focus_field = null;
    this.confirming_field = null;
    const root = document.querySelector('.saito-container > .workspace');
    if (root) {
      this.update(root);
    }
    this.afterLastSignature();
  }

  // QA: once the signer's last box is signed, send the signatures straight
  // away when the document is shared, instead of asking for one more
  // "Continue" click in the side panel.
  afterLastSignature() {
    const entry = this.decisionEntry();
    if (entry === 'signature-complete') {
      if (this.mod.share?.id && !this.mod.retired) {
        this.publish.uploadCompletedSignatures();
      }
      return;
    }
    this.publish.openStatus('', entry);
  }

  focusSigningTarget(root, action) {
    this.page = action.page;
    this.focus_field = action.id;
    const input = root.querySelector('[data-page-input]');
    if (input && document.activeElement !== input) {
      input.value = String(action.page);
    }
    root.querySelectorAll('.rail .row.active, .pdf-page .field.active').forEach((el) => {
      el.classList.remove('active');
    });
    root.querySelectorAll('.rail [data-open-field][aria-current]').forEach((button) => {
      button.removeAttribute('aria-current');
    });
    const rowButton = root.querySelector(`.rail [data-open-field="${CSS.escape(String(action.id))}"]`);
    const row = rowButton?.closest('.row');
    if (row) {
      row.classList.add('active');
    }
    if (rowButton) {
      rowButton.setAttribute('aria-current', 'true');
    }
    const field = root.querySelector(`.pdf-page .field[data-field-id="${CSS.escape(String(action.id))}"]`);
    if (field) {
      field.classList.add('active');
    }
    const list = root.querySelector('.rail .field-list');
    this.keepListPosition(root, list ? list.scrollTop : 0);
  }

  markFieldSigned(root, action) {
    const user = this.mod.document?.users?.[action.user];
    const name = String(user?.name || '').trim();
    const kind = typeLabel(action.type, true);
    const rowLabel = listLabel(action.type, name, action.page, true);
    const pageLabel = signedBoxLabel(action.type, name, kind);
    const button = root.querySelector(`.rail [data-open-field="${CSS.escape(String(action.id))}"]`);
    const row = button?.closest('.row');
    if (row) {
      row.classList.add('signed');
      row.classList.remove('cue-target');
      button.querySelector('.cue')?.remove();
    }
    const label = button?.querySelector('.label');
    if (label) {
      label.textContent = rowLabel;
    }
    const field = root.querySelector(`.pdf-page .field[data-field-id="${CSS.escape(String(action.id))}"]`);
    if (!field) {
      return;
    }
    field.classList.add('signed');
    field.style.background = '';
    field.style.borderColor = '';
    const text = field.querySelector('.text');
    if (text) {
      text.textContent = pageLabel;
    }
    const layer = field.closest('.fields');
    if (layer) {
      delete layer.dataset.markup;
    }
  }

  async signAction(action, privateKey) {
    if (this.mod.retired) {
      this.sign_error = 'This signing session has moved to another tab.';
      return false;
    }
    const doc = this.mod.document;
    const user = action ? doc?.users?.[action.user] : null;
    if (!doc?.finalized || !action || !user || !canSignAction(this.app, action, user, doc)) {
      this.sign_error = 'This signature is no longer available to sign.';
      return false;
    }
    if (!commitmentIntact(this.app, doc)) {
      this.sign_error = 'This document has changed since it was prepared, so it cannot be signed.';
      return false;
    }
    const key = privateKey || await this.app.wallet.getPrivateKey();
    const signed = action.type === 'initial'
      ? addInitial(this.app, action, key, doc.hash)
      : addSignature(this.app, action, key, doc.hash);
    if (!signed?.signature) {
      this.sign_error = 'The signature could not be created. Please try again.';
      return false;
    }
    const kept = (Array.isArray(user.signatures) ? user.signatures : []).filter((entry) => {
      return Number(entry?.id) !== Number(action.id);
    });
    kept.push(signed);
    user.signatures = kept;
    doc.edited = true;
    return verifyActionSignature(this.app, action, user, doc);
  }

  openExisting(field, root) {
    this.cancelSignSequence();
    if (!field || (!canConfigure(this.app, this.mod.document, this.mod) && !this.mod.document?.finalized)) {
      return;
    }
    this.placing = false;
    this.intent = null;
    this.focus_field = field.id;
    this.page = field.page;
    this.pending_scroll = true;
    this.scroll_field = field.id;
    this.draft = {
      id: field.id,
      page: field.page,
      type: field.type,
      user: field.user,
      x: field.x,
      y: field.y,
      width: field.width,
      height: field.height
    };
    this.update(root);
    this.openField(root);
  }

  openField(root) {
    if (this.overlay) {
      this.replacing = true;
      this.overlay.close();
      this.replacing = false;
    }

    const overlay = new FieldOverlay(this.app, this.mod);
    this.overlay = overlay;
    overlay.render(this.fieldView(), {
      onPreview: (form) => this.previewField(form),
      onRemove: (scope) => {
        if (!canConfigure(this.app, this.mod.document, this.mod)) return;
        removeAction(this.mod.document, this.draft.id, this.app.wallet?.publicKey, scope);
        overlay.close();
      },
      onSave: (form) => {
        if (this.draft) {
          return this.saveField(form);
        }
        return this.armPlacement(form);
      },
      onSign: () => this.signField(),
      onClose: () => {
        if (this.replacing) {
          return;
        }
        const started = this.arming;
        this.arming = false;
        if (!started) {
          this.intent = null;
          this.placing = false;
        }
        if (this.draft?.id != null && Number(this.focus_field) === Number(this.draft.id)) {
          this.focus_field = null;
        }
        this.draft = null;
        if (this.overlay === overlay) {
          this.overlay = null;
        }
        const current = document.querySelector('.saito-container > .workspace');
        if (current) {
          this.update(current);
        }
      }
    });
  }

  // QA 21 Dec: "Add a person" with an email already on the document corrects
  // that person's name (before they sign) instead of refusing the box.
  adoptSignerName(doc, index, name) {
    if (!adoptTypedName(doc, index, name, this.app.wallet?.publicKey)) {
      duplicateSignerNotice();
      return false;
    }
    rememberSigner(this.app, doc.users[index].name, doc.users[index].email);
    renamedSignerNotice(doc.users[index].name);
    return true;
  }

  armPlacement(form) {
    const doc = this.mod.document;
    if (!canConfigure(this.app, doc, this.mod)) {
      return false;
    }

    const choice = form.querySelector('[data-field-type]')?.value;
    const type = baseFieldType(choice);
    const chosen = form.querySelector('[data-field-signer]')?.value;
    if (!ACTION_TYPES[type]) {
      return false;
    }
    const everyPage = everyPageChoice(choice);

    if (chosen === 'new') {
      const name = form.querySelector('[data-signer-name]')?.value.trim() || '';
      const email = form.querySelector('[data-signer-email]')?.value.trim() || '';
      if (!name || !isEmailAddress(email)) {
        return false;
      }
      const decision = resolveSigner(doc, email, name);
      if (decision.action === 'existing') {
        const select = form.querySelector('[data-field-signer]');
        if (select) {
          select.value = String(decision.index);
        }
        const extra = form.querySelector('.new-signer');
        if (extra) {
          extra.hidden = true;
        }
        if (decision.conflict && !this.adoptSignerName(doc, decision.index, name)) {
          return false;
        }
        this.intent = { type, user: decision.index, newName: '', everyPage };
      } else {
        this.intent = { type, user: null, newName: decision.name, email, everyPage };
      }
    } else {
      const user = Number(chosen);
      if (!doc.users[user]) {
        return false;
      }
      this.intent = { type, user, newName: '', everyPage };
    }

    this.field_type = type;
    this.placing = true;
    this.draft = null;
    this.focus_field = null;
    this.arming = true;
    this.overlay.close();
    return true;
  }

  saveField(form) {
    const doc = this.mod.document;
    const draft = this.draft;
    if (!canConfigure(this.app, doc, this.mod) || !draft) {
      return false;
    }

    const choice = form.querySelector('[data-field-type]').value;
    const type = baseFieldType(choice);
    const chosen = form.querySelector('[data-field-signer]').value;
    if (!ACTION_TYPES[type]) {
      return false;
    }

    let userIndex = Number(chosen);
    if (chosen === 'new') {
      const name = form.querySelector('[data-signer-name]')?.value.trim() || '';
      const email = form.querySelector('[data-signer-email]')?.value.trim() || '';
      if (!name || !isEmailAddress(email)) {
        return false;
      }
      const decision = resolveSigner(doc, email, name);
      if (decision.action === 'existing') {
        if (decision.conflict && !this.adoptSignerName(doc, decision.index, name)) {
          return false;
        }
        userIndex = decision.index;
      } else if (decision.action === 'create') {
        userIndex = addUser(doc, decision.name, this.app.wallet?.publicKey);
        if (!doc.users[userIndex]) {
          return false;
        }
        doc.users[userIndex].email = email;
        rememberSigner(this.app, doc.users[userIndex].name, email);
        this.arrived = userIndex;
      } else {
        return false;
      }
    }

    const user = doc.users[userIndex];
    if (!user) {
      return false;
    }

    if (draft.id) {
      const action = actionById(doc, draft.id);
      if (action && (action.type !== type || action.user !== userIndex)) {
        syncGroupFields(doc, action, { type, user: userIndex });
        stripSignatures(doc);
        doc.edited = true;
      }
      if (action && everyPageChoice(choice)) {
        ensureEveryPage(doc, action, this.app.wallet?.publicKey);
      }
    } else {
      const box = geometryForNewField(type, draft);
      // A box made with one click is as wide as this person's name needs.
      if (type === 'signature' && isDefaultSignatureSize(box)) {
        box.width = widthForName(doc, draft.page, box.height, user.name);
        box.x = Math.min(box.x, 1 - box.width);
      }
      const placed = placeConfiguredAction(doc, {
        type,
        user: userIndex,
        page: draft.page,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        everyPage: everyPageChoice(choice)
      }, this.app.wallet?.publicKey);
      if (!placed) {
        return false;
      }
    }

    this.field_type = type;
    this.notice = '';
    this.overlay.close();
    return true;
  }

  previewField(form) {
    const draft = this.draft;
    const doc = this.mod.document;
    if (!draft || !doc) {
      return;
    }
    const chosen = form.querySelector('[data-field-signer]')?.value;
    const type = baseFieldType(form.querySelector('[data-field-type]')?.value || 'signature');
    const index = chosen === 'new' ? doc.users.length : Number(chosen);
    const el = draft.id
      ? document.querySelector(`.workspace .field[data-field-id="${CSS.escape(String(draft.id))}"]`)
      : document.querySelector('.workspace .field.draft');
    if (!el) {
      return;
    }
    const color = signerColor(index);
    el.style.setProperty('--signer', color);
    const name = chosen === 'new' ? '' : doc.users[index]?.name || '';
    const text = el.querySelector('.text');
    if (text) {
      text.textContent = boxLabel(type, name, doc, draft);
    }
  }

  async signField() {
    const doc = this.mod.document;
    const draft = this.draft;
    if (!doc?.finalized || !draft?.id) {
      return false;
    }
    const action = actionById(doc, draft.id);
    const user = action ? doc.users[action.user] : null;
    if (!action || !user || !canSignAction(this.app, action, user, doc)) {
      return false;
    }
    const form = document.querySelector('.saitosign-field');
    const type = baseFieldType(form?.querySelector('[data-field-type]')?.value);
    if (doc.finalized && type !== action.type) {
      return false;
    }
    if (!doc.finalized && (type === 'signature' || type === 'initial')) {
      action.type = type;
    }
    if (!commitmentIntact(this.app, doc)) {
      return false;
    }
    const privateKey = await this.app.wallet.getPrivateKey();
    const signed = action.type === 'initial'
      ? addInitial(this.app, action, privateKey, doc.hash)
      : addSignature(this.app, action, privateKey, doc.hash);
    if (!signed?.signature) {
      return false;
    }
    const kept = (Array.isArray(user.signatures) ? user.signatures : []).filter((entry) => {
      return Number(entry?.id) !== Number(action.id);
    });
    kept.push(signed);
    user.signatures = kept;
    doc.edited = true;
    this.overlay.close();
    return true;
  }

  fieldView() {
    const doc = this.mod.document;
    const draft = this.draft;
    const intent = this.intent;
    const existing = Boolean(draft?.id);
    const pending = Boolean(draft && !draft.id);
    let type = '';
    let signer_index = doc.users.length ? 0 : null;
    let new_name = '';
    let new_email = '';
    let choose_new = doc.users.length === 0;

    if (pending) {
      type = draft.type || this.field_type || '';
      const known = Number.isInteger(draft.user) && draft.user >= 0 && Boolean(doc.users[draft.user]);
      if (known) {
        signer_index = draft.user;
        choose_new = false;
      } else if (doc.users.length) {
        signer_index = 0;
        choose_new = false;
      } else {
        signer_index = null;
        choose_new = true;
      }
      new_name = draft.pendingName || '';
    } else if (existing) {
      type = draft.type || 'signature';
      const known = Number.isInteger(draft.user) && Boolean(doc.users[draft.user]);
      signer_index = known ? draft.user : null;
      choose_new = !known;
    } else if (intent) {
      type = intent.type || this.field_type || '';
      new_name = intent.newName || '';
      new_email = intent.email || '';
      if (new_name) {
        choose_new = true;
        signer_index = null;
      } else if (Number.isInteger(intent.user) && doc.users[intent.user]) {
        signer_index = intent.user;
        choose_new = false;
      }
    } else {
      type = this.field_type || '';
    }

    const signer = existing ? doc.users[signer_index] : null;
    const action = existing ? actionById(doc, draft.id) : null;
    if (existing && action && isReplicated(doc, action)) {
      type = `${action.type}-all`;
    }
    const can_sign = Boolean(doc.finalized && action && signer && canSignAction(this.app, action, signer, doc));
    const signer_ready = !choose_new && signer_index != null && Boolean(doc.users[signer_index]);
    const source = action ? pageSource(doc, action.page) : null;

    return {
      existing,
      editable: canConfigure(this.app, doc, this.mod),
      defer_signer: !existing,
      type,
      signer_index,
      choose_new,
      new_name,
      new_email,
      signer_ready,
      replicated: isReplicated(doc, action),
      item_label: itemLabel(action, signer),
      document_name: source?.entry?.name || '',
      can_sign,
      already_signed: Boolean(action && signer && verifyActionSignature(this.app, action, signer, doc)),
      sign_index: can_sign ? signer_index : null,
      known_signers: knownSigners(this.app),
      signers: doc.users.map((user, index) => ({
        index,
        name: user.name
      }))
    };
  }

  view() {
    const doc = this.mod.document;
    if (this.page > doc.document.page_count) {
      this.page = doc.document.page_count;
    }
    if (this.page < 1) {
      this.page = 1;
    }

    this.ensureSignGuide();
    const awaitingIdentity = needsIdentityGate(this.app, doc, this.mod);
    const shared = this.mod.receivedBy === 'link' || Boolean(this.mod.share?.id);
    const assignedSigner = shared ? recognizedSignerIndex(this.app, doc, this.mod) : null;
    const sent = viewingAsSender(this.app, doc, this.mod);
    const includeAction = (action) => !shared || sent || (assignedSigner != null && action.user === assignedSigner);
    const focus = this.focus_field;
    const confirming = this.confirming_field;
    const selected = (id) => focus != null && Number(id) === Number(focus);
    const marked = (id) => confirming != null && Number(id) === Number(confirming);
    // Pending placements stay off the page until Confirm; drag-to-place paints
    // temporary marks directly while the pointer is down.
    const draft = null;

    // QA: when the link was sent to exactly one person who still has to
    // sign, say so on the first screen and start from there. This replaces
    // "Verify your identity" followed by a separate "Is this you?" step.
    const invitees = awaitingIdentity ? eligibleIdentitySigners(this.app, doc, this.mod) : [];
    const invitee = invitees.length === 1 ? invitees[0] : null;
    const inviteeName = String(invitee?.user?.name || invitee?.user?.email || '').trim();
    const boxCount = invitee
      ? (doc.actions || []).filter((action) => action.user === invitee.index && (action.type === 'signature' || action.type === 'initial')).length
      : 0;
    return {
      file_name: awaitingIdentity ? (doc.document.name || 'Document') : (doc.document.name || 'Document'),
      awaiting_identity: awaitingIdentity,
      invitee_name: inviteeName,
      invitee_email: invitee ? maskAddress(invitee.user?.email) : '',
      can_edit: canConfigure(this.app, doc, this.mod),
      finalized: doc.finalized === true,
      sent,
      verified: documentFullyVerified(this.app, doc),
      signatures_uploaded: userSignaturesUploaded(this.app, doc, this.mod.share?.acceptedSignatures),
      signing_ready: signingReady(this.app, doc, this.mod),
      uploading: this.uploading === true,
      page: this.page,
      page_count: doc.document.page_count,
      notice: this.notice || '',
      guide: awaitingIdentity
        ? (inviteeName
          ? `You have been asked to sign this document (${boxCount === 1 ? '1 signature' : `${boxCount} signatures`}). First we will email you a code to confirm it is you.`
          : 'You have been asked to sign this document. First we will email you a code to confirm it is you.')
        : this.guideText(doc),
      placing: this.placing,
      adding_signer: this.adding_signer,
      known_signers: knownSigners(this.app),
      edited: doc.edited,
      zoom: this.zoom,
      zoom_min: this.zoom_floor || ZOOM_MIN,
      zoom_max: ZOOM_MAX,
      reader_x: this.reader_x,
      reader_y: this.reader_y,
      reader_expanded: this.reader_expanded === true,
      signers: doc.users.map((user, index) => {
        const mine = (doc.actions || []).filter((action) => {
          return action.user === index && (action.type === 'signature' || action.type === 'initial');
        });
        const complete = mine.length > 0 && mine.every((action) => verifyActionSignature(this.app, action, user, doc));
        return {
          index,
          name: user.name,
          arrived: index === this.arrived,
          complete
        };
      }),
      field_list: awaitingIdentity ? [] : doc.actions.filter(includeAction).map((action) => {
        const name = doc.users[action.user]?.name || '';
        const signed = fieldDone(this.app, action, doc);
        const kind = typeLabel(action.type, signed);
        return {
          id: action.id,
          page: action.page,
          type: action.type,
          name,
          color: signerColor(doc.users[action.user] ? action.user : doc.users.length),
          label: listLabel(action.type, name, action.page, signed),
          signed,
          active: selected(action.id),
          confirming: marked(action.id),
          cue: !signed && this.sign_guide != null && Number(action.id) === Number(this.sign_guide)
        };
      }),
      pages: Array.from({ length: doc.document.page_count }, (_, index) => {
        const page = index + 1;
        return {
          page,
          editable: canConfigure(this.app, doc, this.mod),
          // QA 20 Dec: a signer also sees signatures other people have
          // already made (read-only), not just their own boxes. Before, the
          // other lines looked blank until the finished PDF.
          fields: awaitingIdentity ? [] : actionsOnPage(doc, page).filter((action) => {
            return includeAction(action) || (shared && fieldDone(this.app, action, doc));
          }).map((action) => {
            const name = doc.users[action.user]?.name || '';
            const signed = fieldDone(this.app, action, doc);
            const kind = typeLabel(action.type, signed);
            return {
              readonly: !includeAction(action),
              id: action.id,
              type: action.type,
              name,
              label: signed ? signedBoxLabel(action.type, name, kind, doc, action) : boxLabel(action.type, name, doc, action),
              title: name,
              signed,
              color: signerColor(doc.users[action.user] ? action.user : doc.users.length),
              x: action.x,
              y: action.y,
              width: action.width,
              height: action.height,
              active: selected(action.id),
              confirming: marked(action.id)
            };
          }),
          draft: draft && draft.page === page ? draft : null
        };
      })
    };
  }

  paintFields(root, view) {
    view.pages.forEach((page) => {
      const layer = root.querySelector(`.pdf-page[data-page="${page.page}"] .fields`);
      if (!layer) {
        return;
      }
      layer.classList.toggle('placing', view.placing);
      layer.classList.toggle('marking', view.can_edit);
      const html = WorkspaceTemplate.fields(page);
      if (layer.dataset.markup === html) {
        return;
      }
      layer.dataset.markup = html;
      layer.innerHTML = html;
    });
  }

  keepListPosition(root, scrollTop) {
    const list = root.querySelector('.rail .field-list');
    if (!list) {
      return;
    }
    list.scrollTop = scrollTop;
    const active = list.querySelector('.row.cue-target') || list.querySelector('.row.active');
    if (!active) {
      return;
    }
    const listBox = list.getBoundingClientRect();
    const box = active.getBoundingClientRect();
    if (box.top < listBox.top) {
      list.scrollTop += box.top - listBox.top;
    } else if (box.bottom > listBox.bottom) {
      list.scrollTop += box.bottom - listBox.bottom;
    }
  }

  patchRail(root, view) {
    const rail = root.querySelector('.rail');
    if (!rail) {
      return false;
    }
    const awaiting = Boolean(rail.querySelector('[data-awaiting-identity]'));
    if (awaiting !== (view.awaiting_identity === true)) {
      return false;
    }
    if (view.awaiting_identity) {
      const heading = rail.querySelector('.file');
      if (heading && heading.textContent !== view.file_name) {
        heading.textContent = view.file_name;
      }
      const guide = rail.querySelector('.guide');
      if (guide && guide.textContent !== view.guide) {
        guide.textContent = view.guide;
      }
      return Boolean(rail.querySelector('[data-verify-identity]'));
    }
    const buttons = [...rail.querySelectorAll('.field-list [data-open-field]')];
    if (buttons.length !== view.field_list.length) {
      return false;
    }
    for (let index = 0; index < buttons.length; index += 1) {
      if (Number(buttons[index].dataset.openField) !== Number(view.field_list[index].id)) {
        return false;
      }
    }
    const guideText = view.guide;
    const guide = rail.querySelector('.guide');
    if (!guide) {
      return false;
    }
    if (guide.textContent !== guideText) {
      guide.textContent = guideText;
    }
    const notice = rail.querySelector('.notice');
    const noticeText = view.notice || '';
    if (noticeText) {
      if (!notice) {
        return false;
      }
      if (notice.textContent !== noticeText) {
        notice.textContent = noticeText;
      }
    } else if (notice) {
      return false;
    }
    const exportButton = rail.querySelector('[data-export]');
    const control = WorkspaceTemplate.exportControl(view);
    if (control.show) {
      if (!exportButton) {
        return false;
      }
      if (exportButton.textContent !== control.label) {
        exportButton.textContent = control.label;
      }
      exportButton.classList.toggle('verified', control.verified === true);
      exportButton.disabled = view.uploading === true;
    } else if (exportButton) {
      return false;
    }
    view.field_list.forEach((field, index) => {
      const button = buttons[index];
      const row = button.closest('.row');
      row.classList.toggle('signed', field.signed === true);
      row.classList.toggle('active', field.active === true);
      row.classList.toggle('confirming', field.confirming === true);
      row.classList.toggle('cue-target', field.cue === true);
      const cue = button.querySelector('.cue');
      if (field.cue) {
        if (!cue) {
          const marker = document.createElement('span');
          marker.className = 'cue';
          marker.textContent = 'SIGN';
          button.appendChild(marker);
        }
      } else if (cue) {
        cue.remove();
      }
      if (field.active) {
        button.setAttribute('aria-current', 'true');
      } else {
        button.removeAttribute('aria-current');
      }
      const label = button.querySelector('.label');
      if (label && label.textContent !== field.label) {
        label.textContent = field.label;
      }
      const swatch = button.querySelector('.swatch');
      if (swatch) {
        swatch.style.background = field.color;
      }
    });
    const file = rail.querySelector('.file');
    if (file && file.textContent !== view.file_name) {
      file.textContent = view.file_name;
    }
    return true;
  }

  disconnectPages() {
    if (this.pageObserver) {
      this.pageObserver.disconnect();
      this.pageObserver = null;
    }
  }

  watchPages(root) {
    this.disconnectPages();
    const wrap = root.querySelector('.sheet-wrap');
    if (!wrap || typeof IntersectionObserver !== 'function') {
      root.querySelectorAll('.pdf-page').forEach((page) => {
        page.dataset.near = '1';
      });
      this.refreshPages(root);
      return;
    }
    this.pageObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.dataset.near = '1';
          this.paintPdfPage(entry.target);
        } else {
          entry.target.dataset.near = '0';
          releasePage(entry.target);
        }
      });
    }, { root: wrap, rootMargin: '100% 0px', threshold: 0 });
    root.querySelectorAll('.pdf-page').forEach((page) => this.pageObserver.observe(page));
  }

  refreshPages(root) {
    root.querySelectorAll('.pdf-page[data-near="1"]').forEach((page) => this.paintPdfPage(page));
  }

  paintPdfPage(pageEl) {
    const source = pageSource(this.mod.document, Number(pageEl.dataset.page));
    if (!source?.entry) {
      return;
    }
    paintPage(pageEl, source.entry, source.localPage).catch((err) => {
      console.error('SaitoSign could not render a PDF page.', err);
    });
  }

  onScroll(root) {
    if (this.scroll_frame) {
      return;
    }
    this.scroll_frame = requestAnimationFrame(() => {
      this.scroll_frame = 0;
      if (this.suspend_scroll) {
        return;
      }

      const page = visiblePage(root);
      if (!page || page === this.page) {
        return;
      }

      this.page = page;
      if (document.activeElement?.matches('[data-page-input]')) {
        return;
      }
      const input = root.querySelector('[data-page-input]');
      if (input) {
        input.value = String(page);
      }
      const count = this.mod.document?.document?.page_count || page;
      root.querySelector('[data-page="prev"]')?.toggleAttribute('disabled', page <= 1);
      root.querySelector('[data-page="next"]')?.toggleAttribute('disabled', page >= count);
    });
  }

  scrollToField(root, id, options = {}) {
    const wrap = root.querySelector('.sheet-wrap');
    const el = root.querySelector(`.pdf-page .field[data-field-id="${CSS.escape(String(id))}"]`);
    if (!wrap || !el) {
      this.scrollToPage(root, this.page);
      return Promise.resolve();
    }
    const pageEl = el.closest('.pdf-page');
    if (pageEl) {
      pageEl.dataset.near = '1';
      this.paintPdfPage(pageEl);
    }

    const wrapBox = wrap.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    const margin = 32;
    const viewTop = wrapBox.top + margin;
    const viewBottom = wrapBox.bottom - margin;
    const viewLeft = wrapBox.left + margin;
    const viewRight = wrapBox.right - margin;
    const preferTop = options.preferTop === true;

    let deltaY = 0;
    let deltaX = 0;
    if (preferTop) {
      const targetTop = wrapBox.top + Math.max(28, (viewBottom - viewTop) * 0.18);
      deltaY = box.top - targetTop;
      deltaX = (box.left + box.width / 2) - (wrapBox.left + wrapBox.width / 2);
    } else {
      if (box.height >= viewBottom - viewTop) {
        deltaY = box.top - viewTop;
      } else if (box.top < viewTop) {
        deltaY = box.top - viewTop;
      } else if (box.bottom > viewBottom) {
        deltaY = box.bottom - viewBottom;
      }
      if (box.left < viewLeft) {
        deltaX = box.left - viewLeft;
      } else if (box.right > viewRight) {
        deltaX = box.right - viewRight;
      }
    }

    if (Math.abs(deltaX) < 2 && Math.abs(deltaY) < 2) {
      return Promise.resolve();
    }

    const top = wrap.scrollTop + deltaY;
    const left = wrap.scrollLeft + deltaX;
    const reduced = typeof window !== 'undefined'
      && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const smooth = options.smooth === true && !reduced && typeof wrap.scrollTo === 'function';
    this.suspend_scroll = true;
    if (!smooth) {
      wrap.scrollTop = top;
      wrap.scrollLeft = left;
      this.refreshPages(root);
      return new Promise((resolve) => {
        requestAnimationFrame(() => {
          this.suspend_scroll = false;
          resolve();
        });
      });
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (this.sign_scroll_wait === finish) {
          this.sign_scroll_wait = null;
        }
        clearTimeout(fallback);
        wrap.removeEventListener('scrollend', finish);
        this.suspend_scroll = false;
        this.refreshPages(root);
        resolve();
      };
      const fallback = setTimeout(finish, 800);
      this.sign_scroll_wait = finish;
      wrap.addEventListener('scrollend', finish);
      wrap.scrollTo({ top, left, behavior: 'smooth' });
    });
  }

  scrollToPage(root, page) {
    const wrap = root.querySelector('.sheet-wrap');
    const el = root.querySelector(`.pdf-page[data-page="${page}"]`);
    if (!wrap || !el) {
      return;
    }
    el.dataset.near = '1';
    this.paintPdfPage(el);

    this.suspend_scroll = true;
    const top = el.getBoundingClientRect().top - wrap.getBoundingClientRect().top;
    wrap.scrollTop += top;
    this.refreshPages(root);
    requestAnimationFrame(() => {
      this.suspend_scroll = false;
    });
  }

  changeZoom(factor, root) {
    const wrap = root.querySelector('.sheet-wrap');
    const sheet = root.querySelector('.sheet');
    if (!wrap || !sheet) {
      return;
    }

    const next = clampZoom(this.zoom * factor, this.zoom_floor || ZOOM_MIN);
    if (next === this.zoom) {
      return;
    }

    const wrapBox = wrap.getBoundingClientRect();
    const before = sheet.getBoundingClientRect();
    const focusX = before.width ? (wrapBox.left + wrapBox.width / 2 - before.left) / before.width : 0.5;
    const focusY = before.height ? (wrapBox.top + wrapBox.height / 2 - before.top) / before.height : 0.5;
    this.zoom = next;
    this.fitSheet(root);

    const after = sheet.getBoundingClientRect();
    wrap.scrollLeft += after.left + after.width * focusX - (wrapBox.left + wrapBox.width / 2);
    wrap.scrollTop += after.top + after.height * focusY - (wrapBox.top + wrapBox.height / 2);
    root.querySelector('.reader').innerHTML = WorkspaceTemplate.reader(this.view());
  }

  fitSheet(root) {
    const stage = root.querySelector('.stage');
    const sheet = root.querySelector('.sheet');
    const doc = this.mod.document;
    const first = pdfEntries(doc)[0];
    const page_width = Number(first?.page_width) || Number(doc?.document?.page_width) || 0;
    const page_height = Number(first?.page_height) || Number(doc?.document?.page_height) || 0;
    if (!stage || !sheet || !page_width || !page_height) {
      return;
    }

    const style = window.getComputedStyle(stage);
    const boundsW = stage.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const boundsH = stage.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    if (boundsW < 40 || boundsH < 40) {
      return;
    }

    const ratio = page_width / page_height;
    const available = Math.max(40, boundsW - 40);
    const widthFit = Math.min(available, 1280);
    const containWidth = Math.min(widthFit, Math.max(40, boundsH * ratio));
    this.zoom_floor = widthFit > 0 ? Math.min(1, containWidth / widthFit) : 1;
    if (this.zoom < this.zoom_floor) {
      this.zoom = this.zoom_floor;
    }

    sheet.style.width = `${Math.floor(widthFit * this.zoom)}px`;
    sheet.style.height = 'auto';
    sheet.querySelectorAll('.pdf-page').forEach((page) => {
      const source = pageSource(doc, Number(page.dataset.page));
      const width = Number(source?.entry?.page_width) || page_width;
      const height = Number(source?.entry?.page_height) || page_height;
      const pageRatio = pageShape(source?.entry, source?.localPage) || width / height;
      page.style.height = `${Math.floor((widthFit / pageRatio) * this.zoom)}px`;
    });
    this.seatReader(root);
  }

  seatReader(root) {
    const stage = root.querySelector('.stage');
    const sheet = root.querySelector('.sheet');
    const reader = root.querySelector('.reader');
    if (!stage || !sheet || !reader) {
      return;
    }

    if (!this.reader_moved) {
      reader.style.left = '';
      reader.style.top = '';
      reader.style.right = '';
      return;
    }

    const maxX = Math.max(8, stage.clientWidth - reader.offsetWidth - 8);
    const maxY = Math.max(8, stage.clientHeight - reader.offsetHeight - 8);
    this.reader_x = Math.min(maxX, Math.max(8, this.reader_x));
    this.reader_y = Math.min(maxY, Math.max(8, this.reader_y));
    reader.style.right = 'auto';
    reader.style.left = `${this.reader_x}px`;
    reader.style.top = `${this.reader_y}px`;
  }

  beginReaderDrag(event) {
    if (event.button !== 0 || event.target.closest('button, input, label')) {
      return;
    }
    const reader = event.currentTarget;
    this.reader_drag = {
      pointer: event.pointerId,
      dx: event.clientX - reader.offsetLeft,
      dy: event.clientY - reader.offsetTop
    };
    reader.setPointerCapture(event.pointerId);
    reader.classList.add('moving');
  }

  moveReader(event, root) {
    if (!this.reader_drag || this.reader_drag.pointer !== event.pointerId) {
      return;
    }
    this.reader_moved = true;
    this.reader_x = event.clientX - this.reader_drag.dx;
    this.reader_y = event.clientY - this.reader_drag.dy;
    this.seatReader(root);
  }

  endReaderDrag(event) {
    if (!this.reader_drag || this.reader_drag.pointer !== event.pointerId) {
      return;
    }
    this.reader_drag = null;
    event.currentTarget.classList.remove('moving');
  }

  listen() {
    if (this.listening || typeof window === 'undefined') {
      return;
    }
    this.listening = true;
    window.addEventListener('resize', () => {
      const root = document.querySelector('.saito-container > .workspace');
      if (root) {
        this.fitSheet(root);
        this.refreshPages(root);
      }
    });
  }
}

function signerCoversAllPages(doc, userIndex) {
  const count = Number(doc?.document?.page_count) || 0;
  if (count < 2 || !Number.isInteger(userIndex)) {
    return false;
  }
  const pages = new Set();
  (doc.actions || []).forEach((action) => {
    if (action.user !== userIndex || (action.type !== 'signature' && action.type !== 'initial')) {
      return;
    }
    const page = Number(action.page);
    if (page >= 1 && page <= count) {
      pages.add(page);
    }
  });
  return pages.size === count;
}

function isDocumentCreator(app, doc) {
  const creator = String(doc?.creator || '').trim();
  return Boolean(creator && walletKeys(app).includes(creator));
}

function maskAddress(value) {
  const email = String(value || '').trim();
  const at = email.indexOf('@');
  if (at < 1) {
    return '';
  }
  const local = email.slice(0, at);
  return `${local.slice(0, 1)}${'*'.repeat(Math.max(2, Math.min(6, local.length - 1)))}${email.slice(at)}`;
}

function eligibleIdentitySigners(app, doc, mod) {
  const keys = walletKeys(app);
  const eligible = (doc?.users || []).map((user, index) => ({ user, index })).filter(({ user, index }) => {
    const hasField = (doc.actions || []).some((action) => {
      return action.user === index && (action.type === 'signature' || action.type === 'initial');
    });
    if (!hasField) {
      return false;
    }
    const key = String(user?.publickey || '').trim();
    if (key && !keys.includes(key)) {
      return false;
    }
    return !verificationSatisfied(app, doc, user);
  });
  // A personal invitation link says which signer it was sent to.
  const invited = eligible.filter(({ index }) => index === mod?.invitedSigner);
  return invited.length ? invited : eligible;
}

function needsIdentityGate(app, doc, mod) {
  const shared = mod?.receivedBy === 'link' || Boolean(mod?.share?.id);
  if (!shared && (!doc?.finalized || isDocumentCreator(app, doc))) {
    return false;
  }
  if (!doc || viewingAsSender(app, doc, mod)) {
    return false;
  }
  const index = recognizedSignerIndex(app, doc, mod);
  if (index != null && verificationSatisfied(app, doc, doc.users[index])) {
    return false;
  }
  return eligibleIdentitySigners(app, doc, mod).length > 0;
}

function recognizedSignerIndex(app, doc, mod) {
  const keys = walletKeys(app);
  if (!keys.length) {
    return null;
  }
  const mine = (user) => keys.includes(String(user?.publickey || '').trim());
  // Two signers can share one device (a couple, or an agent's office). The
  // invitation that was opened decides which of them is signing now.
  const invited = doc?.users?.[mod?.invitedSigner];
  if (invited && mine(invited)) {
    return mod.invitedSigner;
  }
  if (invited && !String(invited.publickey || '').trim()) {
    return null;
  }
  const index = (doc?.users || []).findIndex(mine);
  return index >= 0 ? index : null;
}

function signingReady(app, doc, mod) {
  if (!doc?.finalized) {
    return true;
  }
  const index = recognizedSignerIndex(app, doc, mod);
  if (index == null) {
    return true;
  }
  return userActionsSigned(app, doc.actions, doc.users, index, doc);
}

function signingGuideText(finalized, started, signing, complete = false) {
  if (finalized) {
    if (complete) {
      return 'You have signed this document. Click the button below to continue.';
    }
    return signing
      ? 'Click below to add your signatures.'
      : 'Review the document and provide your signature where needed.';
  }
  return started
    ? 'Add more signature boxes, then click Continue when ready.'
    : 'Click on any page where a signature is required.';
}

function guideOnClick(guideId, dismissed, clickedId) {
  if (dismissed || guideId == null) {
    return { guideId, dismissed: Boolean(dismissed) };
  }
  if (Number(clickedId) !== Number(guideId)) {
    return { guideId: null, dismissed: true };
  }
  return { guideId, dismissed: false };
}

function unsignedPlacements(app, doc, userIndex) {
  const user = doc?.users?.[userIndex];
  if (!user) {
    return [];
  }
  return (doc.actions || [])
    .filter((action) => action.user === userIndex && canSignAction(app, action, user, doc))
    .sort((left, right) => left.page - right.page || left.y - right.y || left.x - right.x || left.id - right.id);
}

function waitForPaint() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

function baseFieldType(type) {
  return type === 'signature-all' ? 'signature' : type === 'initial-all' ? 'initial' : type;
}

function everyPageChoice(type) {
  return type === 'signature-all' || type === 'initial-all';
}

function isReplicated(doc, action) {
  const group = String(action?.group || '').trim();
  if (!group) {
    return false;
  }
  const matches = (doc?.actions || []).filter((item) => String(item.group || '').trim() === group);
  return matches.length > 1;
}

function itemLabel(action, signer) {
  if (!action) {
    return '';
  }
  const kinds = {
    signature: 'Signature',
    initial: 'Initials',
    date: 'Date'
  };
  const kind = kinds[action.type] || 'Item';
  const name = String(signer?.name || '').trim();
  return name ? `${kind} for ${name}` : kind;
}

function newActionGroup() {
  return `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function placeConfiguredAction(doc, action, actorKey) {
  const everyPage = action.everyPage === true
    && (action.type === 'signature' || action.type === 'initial')
    && Number(doc?.document?.page_count) > 1;
  if (!everyPage) {
    return addAction(doc, action, actorKey);
  }

  const group = newActionGroup();
  const count = Number(doc.document.page_count) || 0;
  let first = null;
  for (let page = 1; page <= count; page += 1) {
    const placed = addAction(doc, {
      type: action.type,
      user: action.user,
      page,
      x: action.x,
      y: action.y,
      width: action.width,
      height: action.height,
      group
    }, actorKey);
    if (!first) {
      first = placed;
    }
  }
  return first;
}

function ensureEveryPage(doc, action, actorKey) {
  if (!doc || !action || !['signature', 'initial'].includes(action.type)) {
    return;
  }
  const count = Number(doc.document?.page_count) || 0;
  if (count <= 1) {
    return;
  }
  const group = String(action.group || '').trim() || newActionGroup();
  action.group = group;
  const pages = new Set((doc.actions || [])
    .filter((item) => String(item.group || '').trim() === group)
    .map((item) => Number(item.page)));
  for (let page = 1; page <= count; page += 1) {
    if (pages.has(page)) {
      continue;
    }
    addAction(doc, {
      type: action.type,
      user: action.user,
      page,
      x: action.x,
      y: action.y,
      width: action.width,
      height: action.height,
      group
    }, actorKey);
  }
  doc.edited = true;
}

function syncGroupGeometry(doc, action, geometry) {
  const group = String(action?.group || '').trim();
  const targets = group
    ? (doc.actions || []).filter((item) => String(item.group || '').trim() === group)
    : [action];
  targets.forEach((item) => {
    if (!item) {
      return;
    }
    if (geometry.x != null) {
      item.x = geometry.x;
    }
    if (geometry.y != null) {
      item.y = geometry.y;
    }
    if (geometry.width != null) {
      item.width = geometry.width;
    }
    if (geometry.height != null) {
      item.height = geometry.height;
    }
  });
}

function syncGroupFields(doc, action, fields) {
  const group = String(action?.group || '').trim();
  const targets = group
    ? (doc.actions || []).filter((item) => String(item.group || '').trim() === group)
    : [action];
  targets.forEach((item) => {
    if (!item) {
      return;
    }
    if (fields.type != null) {
      item.type = fields.type;
    }
    if (fields.user != null) {
      item.user = fields.user;
    }
  });
}

function nextUnsignedAction(app, doc, userIndex, after) {
  const user = doc?.users?.[userIndex];
  if (!user) {
    return null;
  }
  const waiting = (doc.actions || [])
    .filter((action) => {
      return action.user === userIndex
        && (action.type === 'signature' || action.type === 'initial')
        && canSignAction(app, action, user, doc);
    })
    .sort((left, right) => left.page - right.page || left.y - right.y || left.x - right.x || left.id - right.id);
  if (!waiting.length) {
    return null;
  }
  if (!after) {
    return waiting[0];
  }
  const later = waiting.find((action) => {
    return action.page > after.page
      || (action.page === after.page && (action.y > after.y || (action.y === after.y && action.x > after.x)));
  });
  return later || waiting[0];
}

function signerRelation(app, user, record) {
  const theirs = String(user?.publickey || '').trim();
  const recognized = Boolean(theirs && walletKeys(app).includes(theirs));
  return {
    bound: Boolean(theirs),
    recognized,
    verified: recognized && verificationSatisfied(app, record, user)
  };
}

function renamedSignerNotice(name) {
  if (typeof siteMessage === 'function') {
    siteMessage(`Name updated to ${name}.`, 2500);
  }
}

function duplicateSignerNotice() {
  if (typeof siteMessage === 'function') {
    siteMessage('That email address is already used by another signer on this document. Each signer needs their own email address.', 3000);
  }
}

function clampZoom(value, floor = ZOOM_MIN) {
  const zoom = Math.round(value * 100) / 100;
  return Math.min(ZOOM_MAX, Math.max(floor, zoom));
}

// QA: a Date box needs no action from the signer. Per the decision with
// David, the process is time-stamped once, when signing is complete, and
// every Date box shows that time. So a Date box counts as done once its
// signer has signed (on the same page if they have a field there, otherwise
// anywhere). It used to stay an orange "to do" row that could never be done.
function fieldDone(app, action, doc) {
  const user = doc?.users?.[action?.user];
  if (action?.type !== 'date') {
    return verifyActionSignature(app, action, user, doc);
  }
  const mine = (doc?.actions || []).filter((item) => Number(item.user) === Number(action.user)
    && (item.type === 'signature' || item.type === 'initial'));
  const samePage = mine.filter((item) => Number(item.page) === Number(action.page));
  const pool = samePage.length ? samePage : mine;
  return pool.length > 0 && pool.some((item) => verifyActionSignature(app, item, user, doc));
}

// QA: once signed, a box on the page shows the signer's name (as it will
// appear in the finished PDF) instead of "signed - Arn...", so it is obvious
// who signed where. Date boxes say they are dated on completion.
function signedBoxLabel(type, name, kind, doc, action) {
  if (type === 'date') {
    return 'dated on completion';
  }
  if (type === 'initial') {
    return name ? initials(name) : kind;
  }
  return signatureText(doc, action, name) || kind;
}

// QA: lead with the person's name. "signature - Arnold B..." was cut off
// before the part that matters, and lower-case type words read as jargon.
// QA 23 Dec: a smaller box shows just the name, then only the initials, at
// the same size as the finished PDF will.
function boxLabel(type, name, doc, action) {
  const who = String(name || '').trim();
  if (who && type !== 'date' && action) {
    const shown = signatureText(doc, action, who);
    const width = Number(action.width) * pagePoints(doc, action.page).width;
    if (shown !== who || width < (who.length + 11) * 5.5) {
      return shown;
    }
  }
  if (type === 'date') {
    return who ? `Date: ${who}` : 'Date';
  }
  return who ? `${who}: sign here` : 'Sign here';
}

function listLabel(type, name, page, signed) {
  const who = String(name || '').trim() || 'Signer';
  const what = type === 'date'
    ? (signed ? 'dated on completion' : 'date')
    : (signed ? 'signed' : 'to sign');
  return `${who} · ${what} · page ${page}`;
}

function typeLabel(type, signed) {
  if (type === 'date') {
    return signed ? 'dated' : 'date';
  }
  if (type === 'initial') {
    return signed ? 'initialed' : 'initial';
  }
  return signed ? 'signed' : 'signature';
}

function nearSize(value, expected) {
  return Math.abs(Number(value) - Number(expected)) < 0.001;
}

function isDefaultSignatureSize(box) {
  return nearSize(box?.width, CLICK_WIDTH) && nearSize(box?.height, CLICK_HEIGHT);
}

function geometryForNewField(type, box) {
  if (type !== 'initial' || !isDefaultSignatureSize(box)) {
    return {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height
    };
  }
  const size = CLICK_HEIGHT;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return fitBox({
    x: cx - size / 2,
    y: cy - size / 2,
    width: size,
    height: size
  });
}

function defaultFieldBox(drag, clientX, clientY, type) {
  const box = drag.box;
  const height = CLICK_HEIGHT;
  const width = type === 'initial' ? CLICK_HEIGHT : CLICK_WIDTH;
  const cx = (clientX - box.left) / box.width;
  const cy = (clientY - box.top) / box.height;
  // QA: start the box where the user clicked (people click at the start of
  // the line they want signed) rather than centring it on the click, which
  // covered printed labels such as "Signature:" and "Date:".
  return fitBox({
    x: cx - Math.min(0.01, width * 0.05),
    y: cy - height * 0.7,
    width,
    height
  });
}

function placeBox(start, x, y) {
  const width = start.width;
  const height = start.height;
  return {
    x: Math.min(Math.max(0, x), Math.max(0, 1 - width)),
    y: Math.min(Math.max(0, y), Math.max(0, 1 - height)),
    width,
    height
  };
}

function pointerFraction(box, clientX, clientY) {
  return {
    x: (clientX - box.left) / box.width,
    y: (clientY - box.top) / box.height
  };
}

function resizeBox(start, edge, px, py, least) {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  const x = clamp01(px);
  const y = clamp01(py);
  if (String(edge).includes('w')) {
    left = x;
  }
  if (String(edge).includes('e')) {
    right = x;
  }
  if (String(edge).includes('n')) {
    top = y;
  }
  if (String(edge).includes('s')) {
    bottom = y;
  }
  return fitBox({
    x: Math.min(left, right),
    y: Math.min(top, bottom),
    width: Math.abs(right - left),
    height: Math.abs(bottom - top)
  }, least);
}

function fitBox(box, least = minimumBox(null, 1)) {
  let x = box.x;
  let y = box.y;
  let width = Math.max(box.width, least.width);
  let height = Math.max(box.height, least.height);
  if (width > 1) {
    width = 1;
  }
  if (height > 1) {
    height = 1;
  }
  x = Math.min(Math.max(0, x), 1 - width);
  y = Math.min(Math.max(0, y), 1 - height);
  return { x, y, width, height };
}

function rectangle(drag, clientX, clientY) {
  const box = drag.box;
  const x0 = (drag.x0 - box.left) / box.width;
  const y0 = (drag.y0 - box.top) / box.height;
  const x1 = (clientX - box.left) / box.width;
  const y1 = (clientY - box.top) / box.height;
  const left = clamp01(Math.min(x0, x1));
  const top = clamp01(Math.min(y0, y1));
  const right = clamp01(Math.max(x0, x1));
  const bottom = clamp01(Math.max(y0, y1));
  const width = right - left;
  const height = bottom - top;

  return {
    x: left,
    y: top,
    width,
    height,
    pixels: Math.max(Math.abs(clientX - drag.x0), Math.abs(clientY - drag.y0))
  };
}

function paintDraft(stage, draft) {
  let mark = stage.querySelector('.draft');
  if (!mark) {
    mark = document.createElement('div');
    mark.className = 'field draft active';
    stage.appendChild(mark);
  }
  mark.style.left = `${(draft.x * 100).toFixed(2)}%`;
  mark.style.top = `${(draft.y * 100).toFixed(2)}%`;
  mark.style.width = `${(draft.width * 100).toFixed(2)}%`;
  mark.style.height = `${(draft.height * 100).toFixed(2)}%`;
}

function visiblePage(root) {
  const wrap = root.querySelector('.sheet-wrap');
  const pages = [...root.querySelectorAll('.pdf-page')];
  if (!wrap || !pages.length) {
    return 0;
  }

  const marker = wrap.getBoundingClientRect().top + Math.min(96, wrap.clientHeight * 0.28);
  let current = Number(pages[0].dataset.page);
  pages.forEach((page) => {
    if (page.getBoundingClientRect().top <= marker) {
      current = Number(page.dataset.page);
    }
  });
  return current;
}

function userIdentity(signer) {
  const name = String(signer?.name || '').trim();
  const email = String(signer?.email || '').trim();
  if (email || !isEmailAddress(name)) {
    return { name, email };
  }
  return {
    name: nameFromEmail(name),
    email: name
  };
}

function isEmailAddress(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function nameFromEmail(email) {
  return email
    .split('@')[0]
    .replace(/[._+-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function clampPage(value, count, fallback) {
  const page = Number(value);
  if (!Number.isFinite(page)) {
    return fallback;
  }
  return Math.min(count, Math.max(1, Math.round(page)));
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

module.exports = Workspace;
module.exports.guideOnClick = guideOnClick;
module.exports.signingGuideText = signingGuideText;
module.exports.signerCoversAllPages = signerCoversAllPages;
module.exports.unsignedPlacements = unsignedPlacements;
module.exports.signingReady = signingReady;
