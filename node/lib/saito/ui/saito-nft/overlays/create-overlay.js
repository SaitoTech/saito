const CreateNFTTemplate = require('./create-overlay.template');
const SaitoOverlay = require('./../../saito-overlay/saito-overlay');

/**
 * Yield until after the next paint so busy UI can render before
 * wallet/WASM work stalls the main thread. Same mechanism as Store
 * purchase-service (this overlay cannot import the Store module).
 */
function yieldForPaint() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame !== 'function') {
      setTimeout(resolve, 0);
      return;
    }
    requestAnimationFrame(() => {
      requestAnimationFrame(resolve);
    });
  });
}

class CreateNFT {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    if (app?.browser?.addStylesheet) {
      app.browser.addStylesheet('/saito/css-imports/ui/saito-nft.css');
    }
    this.overlay = new SaitoOverlay(this.app, this.mod);
    this.help_overlay = new SaitoOverlay(this.app, this.mod);
    this.enable_deposit = false;
    this.app.connection.on('saito-nft-create-render-request', (defaults = {}) => {
      this.render(defaults);
    });
  }

  render(defaults = {}) {
    this.defaults = defaults;
    this.reset();

    this.overlay.show(CreateNFTTemplate(this.app, this.mod, this), () => {
      if (typeof this.defaults.callback === 'function') {
        this.defaults.callback({ status: 'cancelled' });
      }
    });

    for (const nft_mod of this.app.modules.respondTo('saito-create-nft', this.mod)) {
      let obj = nft_mod.respondTo('saito-create-nft', this.mod);
      this.module_provided_nfts.push(obj);
    }

    const typeDropdown = document.querySelector('#create-nft-type-dropdown');

    for (let z = 0; z < this.module_provided_nfts.length; z++) {
      let obj = this.module_provided_nfts[z];
      if (obj.title) {
        const opt = document.createElement('option');
        opt.value = obj.class;
        opt.textContent = obj.title;
        typeDropdown.appendChild(opt);
      }
    }

    if (!this.defaults?.type) {
      const common = new Set([
        'image',
        'token',
        'text',
        'css',
        'json',
        'js',
        'saito-app',
        'avatar-nft'
      ]);
      for (const opt of [...typeDropdown.options]) {
        if (!common.has(opt.value)) {
          opt.remove();
        }
      }
    }

    this.attachEvents();
    this.renderFooterActions();
    this.setDefaults();
  }

  /**
   * Modules may respondTo('saito-nft-create-footer', { type, overlay }) with
   * { text, callback } to add an action for the currently selected NFT type.
   */
  renderFooterActions() {
    const container = document.querySelector('.saito-nft-create .primary .footer .actions');
    if (!container) {
      return;
    }

    container.replaceChildren();

    const context = {
      type: this.nft_type || document.querySelector('#create-nft-type-dropdown')?.value,
      overlay: this
    };
    const actions = this.app.modules?.getRespondTos?.('saito-nft-create-footer', context) || [];

    for (const action of actions) {
      if (!action?.text || typeof action.callback !== 'function') {
        continue;
      }

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'saito-button-secondary';
      button.textContent = action.text;
      button.onclick = (event) => action.callback({ ...context, event });
      container.appendChild(button);
    }
  }

  setDefaults() {
    if (this.defaults?.type) {
      let dropdown = document.querySelector('#create-nft-type-dropdown');
      dropdown.value = this.defaults.type;
      dropdown.dispatchEvent(new Event('change', { bubbles: true }));

      if (this.defaults.locked?.includes('type')) {
        dropdown.disabled = true;
      }
    }

    if (typeof this.defaults?.content === 'string') {
      let content = document.querySelector('#create-nft-textarea');
      content.value = this.defaults.content;
      if (this.defaults.locked?.includes('content')) {
        content.readOnly = true;
      }
    }

    if (this.defaults?.title) {
      let title = document.querySelector('.saito-nft-create .secondary input.title');
      title.value = this.defaults.title;
      if (this.defaults.locked?.includes('title')) {
        title.readOnly = true;
      }
    }

    if (this.defaults?.description) {
      let description = document.querySelector('.saito-nft-create .secondary textarea.description');
      description.value = this.defaults.description;
      if (this.defaults.locked?.includes('description')) {
        description.readOnly = true;
      }
    }

    if (this.defaults?.image) {
      this.image = this.defaults.image;
      if (!this.supportsThumbnail()) {
        this.addImage(this.defaults.image);
      }
    }

    //
    // Module-provided file types may receive a pre-selected file from the
    // calling UI (data URI / payload). Applied after type so upload chrome
    // matches the selected module capability.
    //
    if (this.defaults?.file) {
      this.file = this.defaults.file;
      this.show_selected_file(this.defaults.file_name || 'Selected file');
    }

    if (this.supportsThumbnail()) {
      this.renderThumbnail();
    }

    if (this.defaults?.quantity) {
      let amount = document.querySelector('#create-nft-amount');
      amount.value = String(this.defaults.quantity);
      if (this.defaults.locked?.includes('quantity')) {
        amount.readOnly = true;
      }
    }

    if (this.defaults?.deposit) {
      let deposit = document.querySelector('#create-nft-deposit');
      deposit.value = String(this.defaults.deposit);
      if (this.defaults.locked?.includes('deposit')) {
        deposit.readOnly = true;
      }
    }
  }

  return_module_nft() {
    for (let z = 0; z < this.module_provided_nfts.length; z++) {
      let modobj = this.module_provided_nfts[z];
      if (modobj?.class?.includes(this.nft_type)) {
        return modobj;
      }
    }
    return null;
  }

  supportsThumbnail() {
    return ['text', 'token', 'saito-app', 'json', 'css', 'js'].includes(this.nft_type);
  }

  renderThumbnail() {
    const picker = document.querySelector('.create-nft-thumbnail-picker');
    if (!picker) {
      return;
    }

    const show = this.supportsThumbnail() && (this.nft_type !== 'saito-app' || !!this.file);

    picker.style.display = show ? 'flex' : 'none';
    picker.replaceChildren();
    picker.classList.remove('has-preview');

    if (!show) {
      return;
    }

    const src = this.image || (this.nft_type === 'saito-app' ? '/saito/img/application.png' : '');

    if (src) {
      const preview = document.createElement('img');
      preview.src = src;
      preview.alt = 'NFT thumbnail';
      picker.appendChild(preview);
      picker.classList.add('has-preview');
    }

    const replacing = !!this.image;
    const label = document.createElement('span');
    label.textContent = replacing ? 'replace thumbnail' : 'add thumbnail';
    picker.appendChild(label);
    picker.setAttribute('aria-label', label.textContent);
    if (replacing) {
      picker.title = 'Replace thumbnail';
    } else {
      picker.removeAttribute('title');
    }
  }

  apply_upload_presentation(modobj = null) {
    const upload_el = document.querySelector('#nft-image-upload');
    if (!upload_el) {
      return;
    }

    const hint = upload_el.querySelector('.upload-hint');
    const icon = upload_el.querySelector('i');

    if (hint) {
      hint.textContent = modobj?.upload_text || 'drag-and-drop image to upload';
    }
    if (icon) {
      icon.className = modobj?.upload_icon || 'fa-solid fa-file-image';
    }
  }

  escape_html(value = '') {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  //
  // Non-image acknowledgment for module-provided file types.
  // Does not treat the payload as an image.
  //
  show_selected_file(file_name = 'Selected file') {
    document.querySelector('.saito-nft-create .upload .file')?.remove();
    document.querySelector('.saito-nft-create .upload .preview')?.remove();

    let html = `
      <div class="file selected">
        <div class="file-name">${this.escape_html(file_name)}</div>
        <i class="fa-solid fa-check" aria-hidden="true"></i>
      </div>
    `;

    this.app.browser.addElementToSelector(html, '.saito-nft-create .upload');
    let upload_el = document.querySelector('#nft-image-upload');
    if (upload_el) {
      upload_el.style.display = 'none';
    }
  }

  async createObject() {
    let obj = {};
    this.nft_type = document.querySelector('#create-nft-type-dropdown').value;
    let processed = false;

    for (let z = 0; z < this.module_provided_nfts.length; z++) {
      try {
        let modobj = this.module_provided_nfts[z];
        if (modobj.class.includes(this.nft_type)) {
          if (modobj.createData) {
            let title_el = document.querySelector('.saito-nft-create .secondary input.title');
            let title = (title_el?.value || title_el?.getAttribute('placeholder') || '').trim();
            let desc_field = document.querySelector(
              '.saito-nft-create .secondary textarea.description'
            );
            let description = (desc_field?.value || '').trim();
            // Caller context (e.g. Store rental file_id/duration) via defaults.create_data.
            obj = await modobj.createData(this.file, {
              title,
              description,
              image: this.image,
              ...(this.defaults?.create_data || {})
            });
            if (obj === false) {
              return false;
            }
            // Module types often need a presentation image alongside createData fields.
            if (
              this.image &&
              obj &&
              typeof obj === 'object' &&
              !Array.isArray(obj) &&
              obj.image == null
            ) {
              obj.image = this.image;
            }
            processed = true;
          } else {
            obj.text = text;
            processed = true;
          }
        }
      } catch (err) {
        console.error('CreateNFT: custom NFT type failed', err);
        return false;
      }
    }

    if (this.nft_type === 'text' && processed == false) {
      let text = document.querySelector('#create-nft-textarea').value;
      try {
        obj.text = text;
      } catch (e) {
        salert('Provide parseable TEXT to create NFT');
        return false;
      }
      processed = true;
    }

    if (this.nft_type === 'token' && processed == false) {
      if (this.image) {
        obj.image = this.image;
      }
      processed = true;
    }

    if (this.nft_type === 'json' && processed == false) {
      let text = document.querySelector('#create-nft-textarea').value;
      try {
        let tmpobj = JSON.parse(text);
        if (tmpobj.text) {
          obj = tmpobj.text;
        } else {
          obj = tmpobj;
        }
      } catch (er) {
        salert('Provide a valid JSON to create NFT');
        return false;
      }
      processed = true;
    }

    if (this.nft_type === 'css' && processed == false) {
      let text = document.querySelector('#create-nft-textarea').value;
      try {
        obj.css = text;
      } catch (e) {
        salert('Provide parseable TEXT to create NFT');
        return false;
      }
      processed = true;
    }

    if (this.nft_type === 'js' && processed == false) {
      let text = document.querySelector('#create-nft-textarea').value;
      try {
        obj.js = text;
      } catch (e) {
        salert('Provide parseable JS to create NFT');
        return false;
      }
      processed = true;
    }

    if (this.nft_type === 'saito-app' && processed == false) {
      if (!this.file) {
        salert('Attach a .saito file');
        return false;
      }
      obj.saito = this.file;
      processed = true;
    }

    if (this.nft_type == 'image' && processed == false) {
      if (!this.image) {
        salert(`Attach an image/file to create nft`);
        return false;
      }
      obj.image = this.image;
      processed = true;
    }

    if (this.image && this.supportsThumbnail()) {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
        obj = { value: obj };
      }
      obj.image = this.image;
    }

    return obj;
  }

  enableDepositInput() {
    const amountInput = document.getElementById('create-nft-amount');
    const depositInput = document.getElementById('create-nft-deposit');
    const depositWrap = document.getElementById('create-nft-deposit-wrap');

    if (!amountInput || !depositInput) return;

    //
    // Auto deposit (readonly, synced)
    //
    if (!this.enable_deposit) {
      // Locked: same Saito input appearance; editing disabled via readonly only
      depositInput.setAttribute('readonly', 'readonly');
      depositWrap?.classList.add('is-locked');

      //
      // Attach sync listener
      //
      if (this._amountSyncListener) {
        amountInput.removeEventListener('input', this._amountSyncListener);
      }

      this._amountSyncListener = function () {
        let val = this.value.replace(/[^\d]/g, '');

        if (val.includes('.')) {
          val = val.split('.')[0];
        }

        this.value = val;
        depositInput.value = val || '0';
      };

      amountInput.addEventListener('input', this._amountSyncListener);

      // Force sync immediately
      depositInput.value = amountInput.value || '0';
    }
    //
    // Manual deposit
    //
    else {
      depositInput.removeAttribute('readonly');
      depositWrap?.classList.remove('is-locked');

      //
      // Remove sync listener
      //
      if (this._amountSyncListener) {
        amountInput.removeEventListener('input', this._amountSyncListener);
        this._amountSyncListener = null;
      }
    }
  }

  openDepositHelpOverlay() {
    this.help_overlay.show(`
      <form class="saito-overlay-form create-nft-help-overlay">
        <div class="saito-overlay-form-header">
          <div class="saito-overlay-form-header-title">Deposit</div>
        </div>
        <div class="saito-overlay-form-text">
          <p>SAITO deposits circulate within assets and can be recovered by destroying the NFT. Changing the deposit amount may affect the persistence of the NFT on the network. Custom deposits are recommended for advanced users only.</p>
        </div>
        <label class="create-nft-deposit-container" for="create-nft-enable-deposit">
          <input id="create-nft-enable-deposit" type="checkbox" class="saito-checkbox" />
          <span>Let me manually specify the deposit</span>
        </label>
      </form>
    `);

    const cbox = document.querySelector('#create-nft-enable-deposit');
    if (!cbox) {
      return;
    }

    cbox.checked = this.enable_deposit;
    cbox.onchange = () => {
      if (!cbox.checked) {
        this.enable_deposit = false;
        this.enableDepositInput();
        return;
      }

      this.enable_deposit = true;
      this.enableDepositInput();
      this.help_overlay.close();

      const depositInput = document.getElementById('create-nft-deposit');
      if (depositInput) {
        requestAnimationFrame(() => {
          depositInput.focus({ preventScroll: true });
          if (typeof depositInput.select === 'function') {
            depositInput.select();
          }
        });
      }
    };
  }

  attachEvents() {
    this.enableDepositInput();

    const depositInput = document.getElementById('create-nft-deposit');
    const depositWrap = document.getElementById('create-nft-deposit-wrap');
    if (depositInput && depositWrap) {
      const openIfLocked = (e) => {
        if (this.enable_deposit || !depositInput.hasAttribute('readonly')) {
          return;
        }
        e.preventDefault();
        this.openDepositHelpOverlay();
      };
      depositWrap.addEventListener('click', openIfLocked);
      depositInput.addEventListener('keydown', (e) => {
        if (this.enable_deposit || !depositInput.hasAttribute('readonly')) {
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          this.openDepositHelpOverlay();
        }
      });
    }

    // Upload
    this.app.browser.addDragAndDropFileUploadToElement(
      'nft-image-upload',

      async (file, _is_drag, native_file) => {
        const picking_thumbnail =
          this.supportsThumbnail() &&
          file &&
          this.isImageDataUri(file) &&
          (this.nft_type !== 'saito-app' || !!this.file);

        if (picking_thumbnail) {
          try {
            this.image = await this.app.browser.resizeImg(file, 128, { w: 512, h: 512 });
          } catch (err) {
            console.error('CreateNFT: thumbnail resize failed', err);
            salert('Unable to process the selected thumbnail');
            return;
          }
          this.renderThumbnail();
          return;
        }

        if (this.nft_type === 'saito-app') {
          const name = (native_file?.name || '').toLowerCase();
          if (!native_file || !name.endsWith('.saito')) {
            salert('Attach a .saito file');
            return;
          }

          const saito_text = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error);
            reader.readAsText(native_file);
          });

          if (!saito_text || typeof saito_text !== 'string') {
            salert('Attach a .saito file');
            return;
          }

          this.file = saito_text;
          let extracted_image = '';
          try {
            let data = saito_text;
            if (data.indexOf('data:') === 0 && data.indexOf('base64,') >= 0) {
              data = this.app.crypto.base64ToString(
                data.indexOf('data:application/octet-stream;base64,') >= 0
                  ? data
                  : data.substring(data.indexOf('base64,') + 7)
              );
            }
            const web = JSON.parse(data);
            const msg = web && web.m ? JSON.parse(this.app.crypto.base64ToString(web.m)) : web;
            if (msg?.image && this.app.browser.isSafeMediaUrl(msg.image)) {
              extracted_image = msg.image;
            }
          } catch (err) {}

          if (extracted_image) {
            try {
              this.image = await this.app.browser.resizeImg(extracted_image, 128, {
                w: 512,
                h: 512
              });
            } catch (err) {
              this.image = extracted_image;
            }
          }

          this.show_selected_file(native_file.name || 'Selected file');
          this.renderThumbnail();
          return;
        }

        let modobj = this.return_module_nft();
        if (modobj?.createData) {
          this.file = file;
          let file_name = native_file?.name || 'Selected file';

          // Optional module hook — generic UI does not import modules.
          if (typeof modobj.on_file_selected === 'function') {
            const prepared = await modobj.on_file_selected(file, { file_name });
            if (prepared === false) {
              return;
            }
            if (typeof prepared === 'string' && prepared.startsWith('data:')) {
              file = prepared;
              this.file = prepared;
            }
          }

          // Image-bearing module NFTs (e.g. store-nft-rental) get a normal preview.
          if (file && this.isImageDataUri(file)) {
            this.image = file;
            document.querySelector('.saito-nft-create .upload .file')?.remove();
            document.querySelector('.saito-nft-create .upload .preview')?.remove();
            this.addImage(file);
            return;
          }

          this.show_selected_file(file_name);
          return;
        }

        if (this.supportsThumbnail()) {
          salert('Select a valid image for the NFT thumbnail');
          return;
        }

        if (this.image) {
          salert('NFT Image Editing not allowed, refresh to restart...');
          return;
        }

        this.image = file;

        this.addImage(file);
      },
      true
    );

    const thumbnailPicker = document.querySelector('.create-nft-thumbnail-picker');
    if (thumbnailPicker) {
      thumbnailPicker.onclick = () => {
        const input = document.querySelector('#hidden_file_element_nft-image-upload');
        if (!input) {
          return;
        }
        input.accept = 'image/*';
        input.multiple = false;
        input.value = '';
        input.click();
      };
    }

    // NFT Type
    document.querySelector('#create-nft-type-dropdown').onchange = async (e) => {
      this.nft_type = e.target.value;
      const uploadEl = document.querySelector('#nft-image-upload');
      const textarea = document.querySelector('#create-nft-textarea');

      document.querySelector('.saito-nft-create .upload .file')?.remove();
      document.querySelector('.saito-nft-create .upload .preview')?.remove();

      let processed = false;

      //alert(this.nft_type + ' ... ');

      if (this.nft_type === 'text') {
        this.apply_upload_presentation();
        uploadEl.style.display = 'none';
        textarea.style.display = 'flex';
        textarea.innerHTML = 'provide text or markdown';
      }
      if (this.nft_type === 'token') {
        this.apply_upload_presentation({
          upload_text: 'upload token logo/image (optional)'
        });
        document.querySelector('.saito-nft-create .secondary .label.ticker').style.display =
          'block';
        document.querySelector('.saito-nft-create .secondary input.ticker').style.display = 'block';
        uploadEl.style.display = 'flex';
        textarea.style.display = 'none';
      }
      if (this.nft_type === 'js') {
        this.apply_upload_presentation();
        uploadEl.style.display = 'none';
        textarea.style.display = 'flex';
        textarea.innerHTML = 'await salert("Hello World!");';
      }
      if (this.nft_type === 'css') {
        this.apply_upload_presentation();
        uploadEl.style.display = 'none';
        textarea.style.display = 'flex';
        textarea.innerHTML = '--saito-primary: green;';
      }
      if (this.nft_type === 'json') {
        this.apply_upload_presentation();
        uploadEl.style.display = 'none';
        textarea.style.display = 'flex';
        textarea.innerHTML = JSON.stringify({ key1: 'value1', key2: 'value2' }, null, 2);
      }
      if (this.nft_type === 'saito-app') {
        this.apply_upload_presentation({
          upload_text: 'upload .saito application file'
        });
        uploadEl.style.display = 'flex';
        textarea.style.display = 'none';
        this.file = null;
      }
      if (this.nft_type === 'image') {
        this.apply_upload_presentation();
        uploadEl.style.display = 'flex';
        textarea.style.display = 'none';
      }
      if (this.nft_type === 'file') {
        this.apply_upload_presentation();
        uploadEl.style.display = 'flex';
        textarea.style.display = 'none';
      }

      let modobj = this.return_module_nft();
      if (modobj) {
        if (modobj.json) {
          this.apply_upload_presentation(modobj);
          uploadEl.style.display = 'none';
          textarea.style.display = 'block';
          textarea.innerHTML = JSON.stringify(modobj.json, null, 2);
        }

        if (modobj.createData) {
          this.apply_upload_presentation(modobj);
          uploadEl.style.display = 'flex';
          textarea.style.display = 'none';
        }
      }

      this.renderThumbnail();

      if (this.image && uploadEl && !this.supportsThumbnail()) {
        this.addImage(this.image);
      }

      this.renderFooterActions();
    };

    // Wizard Navigation
    const nextStep = document.getElementById('next-step');
    if (nextStep) {
      nextStep.onclick = () => {
        const root = document.querySelector('.saito-nft-create');
        if (root) {
          root.classList.add('provide-metadata');
        }
        const titleEl = document.getElementById('create-nft-overlay-title');
        if (titleEl) {
          titleEl.textContent = 'Provide Metadata';
        }
      };
    }

    const backBtn = document.getElementById('back-btn');
    if (backBtn) {
      backBtn.onclick = () => {
        const root = document.querySelector('.saito-nft-create');
        if (root) {
          root.classList.remove('provide-metadata');
        }
        const titleEl = document.getElementById('create-nft-overlay-title');
        if (titleEl) {
          titleEl.textContent = 'Create NFT';
        }
      };
    }

    // Create NFT
    document.querySelector('#create_nft').onclick = async (e) => {
      const btn = e.currentTarget;
      if (!btn || btn.disabled) {
        return;
      }

      const restore = () => {
        btn.disabled = false;
        btn.removeAttribute('aria-busy');
        btn.textContent = 'Confirm';
      };

      btn.disabled = true;
      btn.setAttribute('aria-busy', 'true');
      btn.innerHTML = '<i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Minting…';
      await yieldForPaint();

      let obj = await this.createObject();
      if (obj == false) {
        restore();
        return;
      }

      //
      // this value is not either nolan/saito
      // this represents the number of nft to mint
      //
      let numNFT = parseInt(document.querySelector('#create-nft-amount').value);

      if (numNFT < 1) {
        restore();
        salert('Need to create at least one NFT');
        return;
      } else if (numNFT > 100000000) {
        restore();
        salert('Cannot mint more than 100,000,000 NFTs');
        return;
      }

      let balance = await this.app.wallet.getBalance();
      if (balance === 0n) {
        restore();
        siteMessage('SAITO tokens are required to create NFTs...', 3000);
        this.app.connection.emit('saito-purchase-launch');
        return;
      }

      // value of nft (nolan)
      let depositAmt = parseInt(document.querySelector('#create-nft-deposit').value);
      depositAmt = BigInt(this.app.wallet.convertSaitoToNolan(depositAmt));

      if (balance < depositAmt) {
        restore();
        salert('Insufficient funds!');
        return;
      }

      if (depositAmt < BigInt(1)) {
        restore();
        salert(`Need at least 1 SAITO to create NFT`);
        return;
      }
      let fee = BigInt(0n);

      let tx_msg = {
        data: obj
      };

      let ticker = (
        document.querySelector('.saito-nft-create .secondary input.ticker').value || ''
      ).toUpperCase();
      let title_el = document.querySelector('.saito-nft-create .secondary input.title');
      let title = title_el.value || title_el.getAttribute('placeholder') || '';
      title = title.trim();

      let desc_field = document.querySelector('.saito-nft-create .secondary textarea.description');
      let description = desc_field?.innerText || desc_field?.value || desc_field.innerHTML || '';
      description = description.trim();

      if (ticker) {
        tx_msg.ticker = ticker;
        this.nft_type = 'token';
      }

      if (title) {
        tx_msg.title = title;
      }

      if (description) {
        tx_msg.description = description;
      }

      try {
        let publickey = await this.app.wallet.getPublicKey();
        let newtx = await this.app.wallet.createMintNFTTransaction(
          BigInt(numNFT),
          depositAmt,
          tx_msg,
          fee,
          publickey,
          this.nft_type
        );
        await newtx.sign();
        await this.app.network.propagateTransaction(newtx);

        if (typeof this.defaults.callback === 'function') {
          this.defaults.callback({
            status: 'created',
            tx: newtx,
            signature: newtx.signature,
            nft_id: this.app.wallet.computeNFTIdFromTx(newtx)
          });
          this.defaults.callback = null;
        }
      } catch (err) {
        console.error('CreateNFT: mint failed', err);
        restore();
        siteMessage('Failed to mint NFT. Please try again.', 3000);
        return;
      }

      siteMessage('Transaction Broadcast: please wait for network to confirm...', 3000);
      this.overlay.close();
    };
  }

  addImage(data = '') {
    let fileInfo = this.parseFileInfo(data);

    let html = ``;
    if (fileInfo.isImage) {
      html = `<div class="preview">
                      <img src="${data}" alt="" />
              </div>`;
    } else {
      html = `
                <div class="file">
                    <div class="file-transfer-progress"></div>
                    <i class="fa-solid fa-file-export"></i>
                    <div class="file-name">${fileInfo.name}</div>
                    <div class="file-size fixed-width">${fileInfo.size / 1024} KB</div>
                </div>
            `;
    }

    this.app.browser.addElementToSelector(html, '.saito-nft-create .primary .upload');
    document.querySelector('#nft-image-upload').style.display = 'none';
  }

  // Utilities for processing a file...

  parseDataUri(dataUri) {
    const [header, data] = dataUri.split(',', 2);
    if (!header.startsWith('data:')) {
      throw new Error('Not a valid data URI');
    }
    // strip leading "data:"
    const parts = header.slice(5).split(';');
    const mediaType = parts[0] || '';
    const params = {};
    for (let i = 1; i < parts.length; i++) {
      const [key, val] = parts[i].split('=');
      // treat bare "base64" as a boolean flag
      params[key] = val === undefined ? '' : val;
    }
    return { mediaType, params, data };
  }

  extractMediaType(dataUri) {
    try {
      return this.parseDataUri(dataUri).mediaType || null;
    } catch {
      return null;
    }
  }

  extractExtension(dataUri) {
    const mediaType = this.extractMediaType(dataUri);
    if (!mediaType) return null;
    const parts = mediaType.split('/');
    if (parts.length !== 2) return null;
    // drop any "+suffix" (e.g. "svg+xml" → "svg")
    return parts[1].split('+')[0].toLowerCase();
  }

  extractFileName(dataUri) {
    try {
      const { params } = this.parseDataUri(dataUri);
      // look for either "name" or "filename"
      const fname = params.name || params.filename;
      if (fname) return fname;
      const ext = this.extractExtension(dataUri) || 'bin';
      return `file.${ext}`;
    } catch {
      return null;
    }
  }

  getFileSizeFromDataUri(dataUri) {
    try {
      const base64 = this.parseDataUri(dataUri).data;
      // count padding characters ("=" at end)
      const paddingMatches = base64.match(/=+$/);
      const padding = paddingMatches ? paddingMatches[0].length : 0;
      // formula: bytes = 3/4 * length_of_base64 - padding
      return Math.round((base64.length * 3) / 4 - padding);
    } catch {
      return null;
    }
  }

  isImageDataUri(dataUri) {
    const mt = this.extractMediaType(dataUri);
    return mt !== null && mt.startsWith('image/');
  }

  parseFileInfo(dataUri) {
    return {
      mediaType: this.extractMediaType(dataUri),
      extension: this.extractExtension(dataUri),
      name: this.extractFileName(dataUri),
      size: this.getFileSizeFromDataUri(dataUri),
      isImage: this.isImageDataUri(dataUri)
    };
  }

  reset() {
    this.image = '';
    this.nft_type = null;
    this.module_provided_nfts = [];
    this.file = null;
    this.enable_deposit = false;
  }
}

module.exports = CreateNFT;
