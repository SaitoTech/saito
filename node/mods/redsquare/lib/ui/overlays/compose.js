const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const ComposeTemplate = require('./compose.template');

const MAX_IMAGES = 4;
const DEFAULT_CHAR_LIMIT = 500;
const POSTING_ANIMATION_MS = 500;
const MOBILE_KEYBOARD_MIN_HEIGHT = 100;

class ComposeOverlay {
  constructor(app, mod, reply_to = null) {
    this.app = app;
    this.mod = mod;
    this.overlay = new SaitoOverlay(app, mod, true, true, false);

    this.overlay_id = 'redsquare-compose-overlay';
    this.placeholder = 'What is happening?';
    this.helper_text = 'Write a tweet or drag-and-drop images…';
    this.avatar = '/saito/img/dreamscape.png';
    this.display_name = 'You';
    this.char_limit = DEFAULT_CHAR_LIMIT;

    this.default_reply_to = reply_to;
    this.reply_to = reply_to;
    this.mode = 'post';
    this.edit_tweet = null;
    this.images = [];
    this.posting = false;
    this.confirming_close = false;
    this.drag_drop_bound = false;
    this.gif_picker_rendered = false;
    this.visualViewport = null;
    this.visualViewportResizeHandler = null;
    this.onComplete = null;
  }

  open(options = {}) {
    this.complete(null);
    this.images = [];
    this.posting = false;
    this.drag_drop_bound = false;
    this.gif_picker_rendered = false;
    this.edit_tweet = null;

    if (options.mode === 'retweet' || options.retweet_of) {
      this.mode = 'retweet';
      this.reply_to = options.retweet_of || options.reply_to || this.default_reply_to;
    } else if (options.mode === 'edit') {
      this.mode = 'edit';
      this.edit_tweet = options.tweet || null;
      this.reply_to = this.default_reply_to;
    } else if (options.reply_to || options.parentTweet) {
      this.mode = 'reply';
      this.reply_to = options.reply_to || options.parentTweet;
    } else {
      this.mode = 'post';
      this.reply_to = this.default_reply_to;
    }

    const profile = this.mod.profile || {};

    this.avatar = profile.avatar || '/saito/img/dreamscape.png';
    this.display_name = profile.name || 'You';

    if (this.mode === 'retweet') {
      this.placeholder = 'Add a comment…';
      this.helper_text = 'Add optional commentary or leave empty to retweet…';
    } else if (this.mode === 'edit') {
      this.placeholder = 'Edit your tweet…';
      this.helper_text = 'Tweets are editable for a brief period after posting…';
    } else if (this.mode === 'reply') {
      this.placeholder = 'Post a reply…';
      this.helper_text = 'Add a reply or drag-and-drop images…';
    } else {
      this.placeholder = 'What is happening?';
      this.helper_text = 'Create a text post or drag-and-drop images…';
    }

    if (options.prompt) {
      this.placeholder = String(options.prompt);
    }

    this.onComplete = typeof options.onComplete === 'function' ? options.onComplete : null;
    this.overlay.show(ComposeTemplate(this), () => {
      this.removeVisualViewportResizeHandler();
      this.complete(null);
    });

    const overlayHost = this.getRoot()?.closest('.saito-overlay');
    overlayHost?.classList.add('redsquare-compose-overlay-host');
    this.attachVisualViewportResizeHandler(overlayHost);
    this.attachEvents();

    const input = this.getRoot()?.querySelector('.input');
    if (input && options.text != null) {
      input.value = String(options.text);
      this.updateCharacterCount();
    }

    if (Array.isArray(options.images)) {
      for (const src of options.images) {
        this.addImagePreview(src);
      }
    }

    setTimeout(() => {
      const input = this.getRoot()?.querySelector('.input');

      if (input) {
        input.focus();
      }
    }, 50);
  }

  close(result = null) {
    this.complete(result);
    this.removeVisualViewportResizeHandler();
    this.overlay.close();
    this.images = [];
    this.reply_to = this.default_reply_to;
    this.edit_tweet = null;
    this.mode = 'post';
    this.posting = false;
  }

  complete(result) {
    const callback = this.onComplete;
    this.onComplete = null;
    callback?.(result);
  }

  hasDraft() {
    return this.getText().length > 0 || this.images.length > 0;
  }

  async requestClose() {
    if (this.posting || this.confirming_close) {
      return;
    }

    if (this.hasDraft()) {
      this.confirming_close = true;
      try {
        if (!(await sconfirm('Close and discard your draft?'))) {
          return;
        }
      } finally {
        this.confirming_close = false;
      }
    }

    this.close();
  }

  getRoot() {
    return document.querySelector('.saito-overlay .compose');
  }

  attachVisualViewportResizeHandler(overlayHost) {
    if (!overlayHost || !window.visualViewport || window.innerWidth > 768) {
      return;
    }

    this.removeVisualViewportResizeHandler();

    this.visualViewport = window.visualViewport;
    this.visualViewportResizeHandler = () => {
      overlayHost.style.setProperty(
        '--redsquare-compose-viewport-top',
        `${this.visualViewport.offsetTop}px`
      );
      overlayHost.style.setProperty(
        '--redsquare-compose-viewport-height',
        `${this.visualViewport.height}px`
      );
      const coveredHeight =
        window.innerHeight - this.visualViewport.height - this.visualViewport.offsetTop;
      overlayHost
        .querySelector('.compose')
        ?.classList.toggle('keyboard-visible', coveredHeight > MOBILE_KEYBOARD_MIN_HEIGHT);
      overlayHost.scrollTop = 0;
    };

    this.visualViewportResizeHandler();
    this.visualViewport.addEventListener('resize', this.visualViewportResizeHandler);
    this.visualViewport.addEventListener('scroll', this.visualViewportResizeHandler);
  }

  removeVisualViewportResizeHandler() {
    if (this.visualViewport && this.visualViewportResizeHandler) {
      this.visualViewport.removeEventListener('resize', this.visualViewportResizeHandler);
      this.visualViewport.removeEventListener('scroll', this.visualViewportResizeHandler);
    }

    this.visualViewport = null;
    this.visualViewportResizeHandler = null;
  }

  attachEvents() {
    const root = this.getRoot();

    if (!root) {
      return;
    }

    const closeBox = document.getElementById(`saito-overlay-closebox${this.overlay.ordinal}`);
    const backdrop = document.getElementById(`saito-overlay-backdrop${this.overlay.ordinal}`);

    if (closeBox) {
      closeBox.onclick = () => this.requestClose();
    }

    if (backdrop) {
      backdrop.onclick = () => {
        if (!this.hasDraft() && !this.posting && !this.confirming_close) {
          this.close();
        }
      };
    }

    this.mountPickersForViewport();

    const input = root.querySelector('.input');
    const submitBtn = root.querySelector('.submit');
    const emojiBtn = root.querySelector('.tool.emoji');
    const imageBtn = root.querySelector('.tool.image');
    const gifBtn = root.querySelector('.tool.gif');
    const fileInput = root.querySelector('.file-input');
    const emojiPicker = root.querySelector('.compose-emoji-picker');

    if (input) {
      input.addEventListener('input', () => {
        this.updateCharacterCount();
      });

      input.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          this.submit();
        }
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.submit();
      });
    }

    if (emojiBtn) {
      emojiBtn.addEventListener('click', (e) => {
        e.preventDefault();

        if (!this.posting) {
          this.showPicker('emoji');
        }
      });
    }

    if (emojiPicker) {
      emojiPicker.addEventListener('emoji-click', (e) => {
        this.insertEmoji(e.detail?.unicode);
      });
    }

    if (imageBtn && fileInput) {
      imageBtn.addEventListener('click', (e) => {
        e.preventDefault();

        if (!this.posting) {
          fileInput.click();
        }
      });

      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];

        if (!file) {
          return;
        }

        await this.ingestFile(file);
        fileInput.value = '';
      });
    }

    if (gifBtn) {
      gifBtn.addEventListener('click', (e) => {
        e.preventDefault();

        if (!this.posting) {
          this.openGifPicker();
        }
      });
    }

    root.querySelectorAll('.compose-picker-close').forEach((closeBtn) => {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.hidePickers();
      });
    });

    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && root.querySelector('.compose-picker.visible')) {
        e.preventDefault();
        e.stopPropagation();
        this.hidePickers();
      }
    });

    if (!this.drag_drop_bound) {
      this.app.browser.addDragAndDropFileUploadToElement(
        this.overlay_id,
        async (file) => {
          if (!this.posting) {
            await this.ingestDataUrl(file);
          }
        },
        false
      );

      this.drag_drop_bound = true;
    }

    this.updateCharacterCount();
  }

  showPicker(type) {
    const root = this.getRoot();

    if (!root) {
      return;
    }

    this.mountPickersForViewport();

    root.querySelectorAll('.compose-picker').forEach((picker) => {
      const visible = picker.classList.contains(`${type}-picker-panel`);
      picker.classList.toggle('visible', visible);
      picker.setAttribute('aria-hidden', visible ? 'false' : 'true');
    });

    root.classList.add('picker-open');
    root.closest('.saito-overlay')?.classList.add('picker-open');

    if (type === 'emoji' && typeof customElements !== 'undefined') {
      customElements.whenDefined('emoji-picker').then(() => {
        const search = this.getRoot()
          ?.querySelector('.compose-emoji-picker')
          ?.shadowRoot?.querySelector('input.search');

        if (search && !this.app.browser.isMobileBrowser()) {
          search.focus({ focusVisible: true });
        }
      });
    }
  }

  mountPickersForViewport() {
    const root = this.getRoot();
    const surface = root?.querySelector('.surface');

    if (!root || !surface || typeof window === 'undefined') {
      return;
    }

    // Desktop pickers anchor below the dialog; mobile pickers stay over the input surface.
    const isDesktop = window.matchMedia
      ? window.matchMedia('(min-width: 769px)').matches
      : window.innerWidth > 768;
    const target = isDesktop ? root : surface;

    root.querySelectorAll('.compose-picker').forEach((picker) => {
      if (picker.parentElement !== target) {
        target.appendChild(picker);
      }
    });
  }

  hidePickers() {
    const root = this.getRoot();

    if (!root) {
      return;
    }

    root.querySelectorAll('.compose-picker').forEach((picker) => {
      picker.classList.remove('visible');
      picker.setAttribute('aria-hidden', 'true');
    });

    root.classList.remove('picker-open');
    root.closest('.saito-overlay')?.classList.remove('picker-open');

    root.querySelector('.input')?.focus();
  }

  insertEmoji(unicode) {
    const input = this.getRoot()?.querySelector('.input');

    if (!input || !unicode || this.posting) {
      return;
    }

    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    input.setRangeText(unicode, start, end, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  openGifPicker() {
    if (this.images.length >= MAX_IMAGES) {
      salert('Maximum 4 images allowed per tweet.');
      return;
    }

    const root = this.getRoot();
    const container = root?.querySelector('.gif-picker-content');

    if (!root || !container) {
      return;
    }

    this.showPicker('gif');

    if (this.gif_picker_rendered) {
      return;
    }

    const gifProvider = this.app.modules.returnFirstRespondTo?.('giphy');

    if (!gifProvider?.renderInto) {
      this.hidePickers();
      siteMessage('GIF search is unavailable.', 1500);
      return;
    }

    this.gif_picker_rendered = true;
    gifProvider.renderInto(`#${this.overlay_id} .gif-picker-content`, (gifSource) => {
      if (this.posting || !gifSource) {
        return;
      }

      if (this.images.length >= MAX_IMAGES) {
        salert('Maximum 4 images allowed per tweet.');
      } else {
        this.addImagePreview(gifSource);
      }

      this.hidePickers();
    });
  }

  setPostingState(active) {
    const root = this.getRoot();

    if (!root) {
      return;
    }

    root.classList.toggle('posting', active);

    const screen = root.querySelector('.posting-screen');

    if (screen) {
      screen.setAttribute('aria-hidden', active ? 'false' : 'true');
    }

    root.querySelectorAll('button, textarea, input').forEach((el) => {
      if (el.classList.contains('file-input')) {
        return;
      }

      el.disabled = active;
    });
  }

  getText() {
    if (this.external_text != null) {
      return this.external_text;
    }

    const input = this.getRoot()?.querySelector('.input');
    return input ? input.value : '';
  }

  /**
   * Post from the inline feed composer through the existing submit path.
   * Emoji and GIF pickers still open this overlay. Inline image previews
   * are prepared here and passed in, so there is one submit implementation.
   */
  async submitExternal(text, images = null) {
    if (this.posting) {
      return;
    }

    this.external_text = String(text ?? '');
    this.mode = 'post';
    this.reply_to = this.default_reply_to;
    this.edit_tweet = null;
    this.images = Array.isArray(images) ? images.filter(Boolean).slice(0, MAX_IMAGES) : [];

    try {
      return await this.submit();
    } finally {
      this.external_text = null;
    }
  }

  updateCharacterCount() {
    const root = this.getRoot();

    if (!root) {
      return;
    }

    const current = root.querySelector('.char-count .current');
    const countWrap = root.querySelector('.char-count');
    const length = this.getText().length;

    if (current) {
      current.textContent = String(length);
    }

    if (countWrap) {
      countWrap.classList.toggle('warning', length > this.char_limit);
    }
  }

  async ingestFile(file) {
    if (!file) {
      return;
    }

    const reader = new FileReader();

    reader.onload = async () => {
      await this.ingestDataUrl(reader.result);
    };

    reader.readAsDataURL(file);
  }

  /**
   * Validate and resize one upload. Returns a source the preview can show,
   * or null when the file is rejected. Does not touch the overlay DOM.
   */
  async prepareImageSource(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') {
      return null;
    }

    if (dataUrl.includes('giphy.gif')) {
      return dataUrl;
    }

    const type = dataUrl.substring(dataUrl.indexOf(':') + 1, dataUrl.indexOf(';'));
    const allowed = this.mod.allowed_upload_types || [];

    if (allowed.length > 0 && !allowed.includes(type)) {
      salert(`Cannot upload ${type} image! Allowed file types: ${allowed.join(', ')}`);
      return null;
    }

    return await this.app.browser.resizeImg(dataUrl);
  }

  async ingestDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string') {
      return;
    }

    if (this.images.length >= MAX_IMAGES) {
      salert('Maximum 4 images allowed per tweet.');
      return;
    }

    const src = await this.prepareImageSource(dataUrl);

    if (src) {
      this.addImagePreview(src);
    }
  }

  addImagePreview(src) {
    const container = this.getRoot()?.querySelector('.image-preview');

    if (!container || !src) {
      return;
    }

    const index = this.images.length;
    const html = `
      <figure class="image-item" data-index="${index}">
        <img src="${src}" alt="" />
        <div class="image-remove" role="button" tabindex="0" title="Remove image" aria-label="Remove image">
          <i class="fa-solid fa-xmark"></i>
        </div>
      </figure>
    `;

    this.app.browser.addElementToSelector(
      html,
      `.saito-overlay #redsquare-compose-surface .image-preview`
    );
    this.images.push(src);

    const item = container.querySelector(`.image-item[data-index="${index}"]`);
    const removeBtn = item?.querySelector('.image-remove');

    if (removeBtn) {
      const removeImage = (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.removeImageAt(index);
      };

      removeBtn.addEventListener('click', removeImage);
      removeBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          removeImage(e);
        }
      });
    }
  }

  removeImageAt(index) {
    this.images.splice(index, 1);

    const container = this.getRoot()?.querySelector('.image-preview');

    if (!container) {
      return;
    }

    container.innerHTML = '';

    const saved = this.images.slice();
    this.images = [];

    for (const src of saved) {
      this.addImagePreview(src);
    }
  }

  buildPostData() {
    const text = this.getText();
    const data = { text };

    if (this.images.length > 0) {
      data.images = this.images.slice();
    }

    if (this.mode === 'reply' && this.reply_to) {
      data.parent_id = this.reply_to.signature || '';
      data.thread_id = this.reply_to.thread_id || this.reply_to.signature || '';
    }

    return data;
  }

  buildRetweetData() {
    const text = this.getText().trim();
    const data = {
      signature: this.reply_to?.signature || ''
    };

    if (text) {
      data.text = text;
    }

    if (this.images.length > 0) {
      data.images = this.images.slice();
    }

    return data;
  }

  collectRecipientKeys() {
    const keys = [];
    const source = this.mode === 'edit' ? this.edit_tweet : this.reply_to;

    if (source?.publicKey && !keys.includes(source.publicKey)) {
      keys.push(source.publicKey);
    }

    if (source?.tx?.to) {
      for (const slip of source.tx.to) {
        const publicKey = slip?.publicKey;

        if (publicKey && !keys.includes(publicKey)) {
          keys.push(publicKey);
        }
      }
    }

    return keys;
  }

  async submit() {
    if (this.posting) {
      return;
    }

    const text = this.getText().trim();
    const isRetweet = this.mode === 'retweet';

    if (!isRetweet && this.images.length === 0 && text.length === 0) {
      siteMessage('Empty Tweet', 1000);
      return;
    }

    if (isRetweet && !this.reply_to?.signature) {
      siteMessage('Unable to retweet', 2500);
      return;
    }

    if (text.length > this.char_limit) {
      let wallet_balance = 0;
      const crypto = this.app.wallet?.saitoCrypto;

      if (crypto && typeof crypto.getPendingBalance === 'function') {
        wallet_balance = await crypto.getPendingBalance();
      }

      if (Number(wallet_balance) == 0) {
        siteMessage('Accounts with SAITO can write longer posts...', 3000);
        return;
      }
    }

    this.posting = true;
    this.setPostingState(true);

    const minimumAnimation = new Promise((resolve) => {
      setTimeout(resolve, POSTING_ANIMATION_MS);
    });

    try {
      const keys = this.collectRecipientKeys();

      if (isRetweet) {
        const data = this.buildRetweetData();

        const [, tx] = await Promise.all([
          minimumAnimation,
          (async () => {
            const unsigned = await this.mod.createRetweetTransaction(data, keys);
            await unsigned.sign();
            await this.app.network.propagateTransaction(unsigned);
            return unsigned;
          })()
        ]);

        await this.mod.receiveRetweetTransaction(tx);

        if (!this.mod.browser_active) {
          siteMessage('Retweet sent', 1000);
        }

        this.close(tx);
        return tx;
      }

      if (this.mode === 'edit') {
        if (!this.edit_tweet?.signature) {
          siteMessage('Unable to edit tweet', 2500);
          this.setPostingState(false);
          this.posting = false;
          return;
        }

        const data = {
          text,
          tweet_id: this.edit_tweet.signature
        };

        const [, tx] = await Promise.all([
          minimumAnimation,
          (async () => {
            const unsigned = await this.mod.createEditTweetTransaction(data, keys);
            await unsigned.sign();
            await this.app.network.propagateTransaction(unsigned);
            return unsigned;
          })()
        ]);

        await this.mod.receiveEditTweetTransaction(tx);

        siteMessage(
          'Edit Request Broadcast: it may take a minute for your request to propagate...',
          4000
        );

        this.close(tx);
        return tx;
      }

      const data = this.buildPostData();

      const [, tx] = await Promise.all([
        minimumAnimation,
        (async () => {
          const unsigned = await this.mod.createTweetTransaction(data, keys);
          await unsigned.sign();
          await this.app.network.propagateTransaction(unsigned);
          return unsigned;
        })()
      ]);

      const tweet = await this.mod.receiveTweetTransaction(tx);

      if (tweet) {
        this.mod.manager?.onTweetPosted(tweet);
      }

      if (!this.mod.browser_active) {
        siteMessage('Tweet sent', 1000);
      }

      this.close(tx);
      return tx;
    } catch (err) {
      console.error('RedSquare compose submit failed:', err);
      siteMessage(
        isRetweet
          ? 'Unable to retweet'
          : this.mode === 'edit'
            ? 'Unable to edit tweet'
            : 'Unable to post tweet',
        2500
      );
      this.setPostingState(false);
      this.posting = false;
    }
  }
}

module.exports = ComposeOverlay;
