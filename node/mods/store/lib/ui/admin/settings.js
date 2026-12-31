const AdminSettingsTemplate = require('./settings.template');
const { loadListingsPage, loadStoreIdentity } = require('../shared/listing-pages');
const { isCategoryId } = require('../../categories');
const { isAutoSubmitListings, setAutoSubmitListings } = require('../shared/listing-approval');

const SAVE_DELAY_MS = 700;
const MAX_LOGO_EDGE = 512;
const MAX_LOGO_BYTES = 200 * 1024;
const STORE_STYLE_KEYS = ['primary', 'foreground', 'background', 'card'];
const STORE_STYLE_PROPERTIES = {
  primary: '--saito-primary',
  foreground: '--saito-foreground',
  background: '--saito-background',
  card: '--saito-card'
};
const STORE_STYLE_DEFAULTS = {
  primary: '#8f1d1d',
  foreground: '#2a2a2a',
  background: '#fbfaf7',
  card: '#ffffff'
};
const STORE_STYLE_COLOUR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function slugify(name = '') {
  return String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

function requestResult(send) {
  return new Promise((resolve, reject) => {
    send((response) => {
      if (!response || response.err) {
        reject(new Error(response?.err || 'Unable to save changes'));
        return;
      }
      resolve(response);
    });
  });
}

async function prepareLogo(file) {
  const type = String(file?.type || '').toLowerCase();
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(type)) {
    throw new Error('Use a PNG, JPEG, or WebP image');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error('Choose an image smaller than 2 MB');
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_LOGO_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) {
    throw new Error('Unable to read that image');
  }
  if (blob.size > MAX_LOGO_BYTES) {
    throw new Error('That logo is still too large after resizing. Try a simpler image.');
  }
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return `data:image/png;base64,${btoa(binary)}`;
}

class AdminSettings {
  constructor(app, mod, { scope = '', container = '', context = 'merchant' } = {}) {
    this.app = app;
    this.mod = mod;
    this.scope = scope === 'main' ? 'main' : '';
    this.container = container;
    this.context = context === 'admin' ? 'admin' : 'merchant';
    this.name = '';
    this.description = '';
    this.logo = '';
    this.colours = { primary: '', foreground: '', background: '', card: '' };
    this.categories = [];
    this.featuredName = this.scope === 'main' ? 'Featured' : 'Featured Items';
    this.featuredVisible = true;
    this.profileLinkChecked = false;
    this.autoSubmitListings = false;
    this.promptOpen = false;
    this.promptValue = '';
    this.promptError = '';
    this.logoError = '';
    this.loaded = false;
    this.saving = false;
    this.identityDirty = false;
    this.logoDirty = false;
    this.styleDirty = false;
    this.navigationDirty = false;
    this.profileDirty = false;
    this.saveTimer = null;
    this.dragIndex = null;
    this.status = '';
    this.statusKind = '';
  }

  host() {
    return this.container ? document.querySelector(this.container) : null;
  }

  async load() {
    const public_key = this.scope === 'main' ? '' : this.mod.publicKey || '';
    const [listings, identity] = await Promise.all([
      loadListingsPage(this.app, this.mod, {
        public_key,
        category: '',
        featured: false,
        offset: 0,
        page_size: 1
      }),
      loadStoreIdentity(this.app, this.mod, { public_key, scope: this.scope })
    ]);
    const fallback = this.scope === 'main' ? 'Featured' : 'Featured Items';
    this.featuredName = String(listings.featured_name || '').trim() || fallback;
    this.featuredVisible = listings.featured_visible !== false;
    this.categories = (listings.categories || [])
      .filter((category) => String(category.category_id || '') !== 'featured')
      .map((category) => ({
        category_id: category.category_id,
        name: category.name,
        listing_order: category.listing_order === 'alphabetical' ? 'alphabetical' : 'newest',
        visible: !(category.visible === 0 || category.visible === false)
      }));
    this.name = identity.name;
    this.description = identity.description;
    this.logo = identity.logo;
    const style = identity.style && typeof identity.style === 'object' ? identity.style : {};
    this.colours = { primary: '', foreground: '', background: '', card: '' };
    for (const key of STORE_STYLE_KEYS) {
      const colour = String(style[key] == null ? '' : style[key]).trim();
      this.colours[key] = STORE_STYLE_COLOUR.test(colour) ? colour : '';
    }
    if (this.context === 'merchant') {
      const url = String(this.mod.returnStorefrontUrl?.(this.mod.publicKey) || '').trim();
      this.profileLinkChecked = !!url && this.mod.returnProfileStoreUrl?.() === url;
      this.autoSubmitListings = isAutoSubmitListings(this.app);
    }
    this.loaded = true;
    this.render();
  }

  render(container = '') {
    if (container) {
      this.container = container;
    }
    const host = this.host();
    if (!host) {
      return;
    }
    if (!this.loaded) {
      host.innerHTML = '<p class="store-settings-help">Loading settings…</p>';
      return;
    }
    host.innerHTML = AdminSettingsTemplate({
      context: this.context,
      name: this.name,
      description: this.description,
      logo: this.logo,
      colours: this.colours,
      defaultColours: this.defaultColours(),
      categories: this.categories,
      featuredName: this.featuredName,
      featuredVisible: this.featuredVisible,
      profileLinkChecked: this.profileLinkChecked,
      autoSubmitListings: this.autoSubmitListings,
      promptOpen: this.promptOpen,
      promptValue: this.promptValue,
      promptError: this.promptError,
      logoError: this.logoError
    });
    if (!this.saveControl()) {
      host.insertAdjacentHTML(
        'afterbegin',
        '<span class="store-settings-save" data-action="save-settings" aria-live="polite"></span>'
      );
    }
    this.attachEvents(host);
    this.paintStatus();
    this.previewHeaderIdentity();
    if (this.promptOpen) {
      const dialog = host.querySelector('.store-settings-dialog');
      if (dialog && typeof dialog.showModal === 'function' && !dialog.open) {
        dialog.showModal();
      }
      host.querySelector('[data-new-name]')?.focus();
    }
  }

  saveControl() {
    const host = this.host();
    return (
      host?.closest('.storefront-admin')?.querySelector('[data-action="save-settings"]') ||
      host?.closest('.admin-store')?.querySelector('[data-action="save-settings"]') ||
      host?.querySelector('[data-action="save-settings"]') ||
      null
    );
  }

  paintStatus() {
    const status = this.saveControl();
    if (!status) {
      return;
    }
    const saved = this.statusKind === 'saved';
    const failed = this.statusKind === 'failed';
    const saving = this.statusKind === 'saving';
    status.classList.toggle('is-saved', saved);
    status.classList.toggle('is-error', failed);
    if (saved) {
      status.textContent = 'Saved';
    } else if (saving) {
      status.textContent = 'Saving...';
    } else if (failed) {
      status.textContent = 'Save failed';
      status.title = this.status || 'Could not save changes';
    } else {
      status.textContent = '';
      status.removeAttribute('title');
    }
  }

  setStatus(kind, message) {
    this.statusKind = kind;
    this.status = message;
    this.paintStatus();
  }

  markUnsaved() {
    if (this.statusKind !== 'saving') {
      this.setStatus('dirty', '');
    }
  }

  previewHeaderIdentity() {
    const header = this.mod?.header;
    if (!header || typeof header.setIdentity !== 'function') {
      return;
    }
    const logo = String(this.logo || '');
    header.setIdentity({
      name: this.name,
      description: this.description,
      has_logo: logo.startsWith('data:image/') || header.storeIdentity?.has_logo === true,
      logo_updated_at: header.storeIdentity?.logo_updated_at || 0,
      style: this.stylePayload()
    });
  }

  stylePayload() {
    const style = {};
    let customized = false;
    for (const key of STORE_STYLE_KEYS) {
      style[key] = this.colours[key] || '';
      if (this.colours[key]) {
        customized = true;
      }
    }
    return customized ? style : {};
  }

  defaultColours() {
    const defaults = {};
    for (const key of STORE_STYLE_KEYS) {
      const value = String(
        getComputedStyle(document.documentElement).getPropertyValue(STORE_STYLE_PROPERTIES[key]) || ''
      ).trim();
      if (/^#[0-9a-fA-F]{6}$/.test(value)) {
        defaults[key] = value;
      } else if (/^#[0-9a-fA-F]{3}$/.test(value)) {
        defaults[key] = `#${value[1]}${value[1]}${value[2]}${value[2]}${value[3]}${value[3]}`;
      } else {
        defaults[key] = STORE_STYLE_DEFAULTS[key];
      }
    }
    return defaults;
  }

  scheduleStyleSave() {
    this.styleDirty = true;
    this.markUnsaved();
    this.previewHeaderIdentity();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.flush();
    }, SAVE_DELAY_MS);
  }

  scheduleIdentitySave() {
    this.identityDirty = true;
    this.markUnsaved();
    this.previewHeaderIdentity();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.flush();
    }, SAVE_DELAY_MS);
  }

  async flush() {
    clearTimeout(this.saveTimer);
    if (this.saving) {
      return;
    }
    if (
      !this.identityDirty &&
      !this.logoDirty &&
      !this.styleDirty &&
      !this.navigationDirty &&
      !this.profileDirty
    ) {
      return;
    }
    this.saving = true;
    this.setStatus('saving', 'Saving...');
    try {
      const fields = {};
      if (this.identityDirty || this.logoDirty) {
        const logoChanged = this.logoDirty;
        fields.name = this.name;
        fields.description = this.description;
        fields.logo_unchanged = !logoChanged;
        if (logoChanged) {
          fields.logo = this.logo;
        }
      }
      if (this.styleDirty) {
        fields.style = this.stylePayload();
      }
      if (this.navigationDirty) {
        const fallback = this.scope === 'main' ? 'Featured' : 'Featured Items';
        let featuredName = String(this.featuredName || '')
          .trim()
          .replace(/\s+/g, ' ');
        if (!this.featuredVisible && !featuredName) {
          featuredName = fallback;
        }
        if (!featuredName || featuredName.length > 40) {
          throw new Error('Enter a name for the Featured section');
        }
        if (this.categories.some((category) => category.name.toLowerCase() === featuredName.toLowerCase())) {
          throw new Error('That category already exists');
        }
        const names = new Set([featuredName.toLowerCase()]);
        this.categories = this.categories.map((category) => {
          const name = String(category.name || '')
            .trim()
            .replace(/\s+/g, ' ');
          if (!name || name.length > 40) {
            throw new Error('Enter a category name');
          }
          const reserved = name.toLowerCase();
          if (reserved === 'featured' || reserved === featuredName.toLowerCase()) {
            throw new Error('That name is reserved');
          }
          if (names.has(reserved)) {
            throw new Error('That category already exists');
          }
          names.add(reserved);
          return {
            ...category,
            name,
            visible: !(category.visible === 0 || category.visible === false)
          };
        });
        this.featuredName = featuredName;
        fields.categories = this.categories;
        fields.featured_name = this.featuredName;
        fields.featured_visible = this.featuredVisible;
      }
      if (Object.keys(fields).length) {
        await requestResult((callback) => {
          this.mod.createUpdateStoreMerchantTransaction(fields, this.scope, callback);
        });
        if (this.identityDirty || this.logoDirty || this.styleDirty) {
          this.identityDirty = false;
          this.logoDirty = false;
          this.styleDirty = false;
          this.app.connection.emit('store-identity-updated', {
            scope: this.scope,
            public_key: this.scope === 'main' ? '' : this.mod.publicKey || ''
          });
        }
        this.navigationDirty = false;
      }
      if (this.profileDirty) {
        const url = this.mod.returnStorefrontUrl?.(this.mod.publicKey) || '';
        if (this.profileLinkChecked) {
          if (!url) {
            throw new Error('Store address is unavailable');
          }
          await this.mod.updateProfile?.(url);
        } else {
          await this.mod.updateProfile?.('');
        }
        this.app.connection.emit('store-profile-link-updated');
        this.profileDirty = false;
      }
      this.setStatus('saved', 'Saved');
    } catch (err) {
      this.setStatus('failed', err?.message || 'Could not save changes');
    } finally {
      this.saving = false;
      if (
        this.statusKind !== 'failed' &&
        (this.identityDirty ||
          this.logoDirty ||
          this.styleDirty ||
          this.navigationDirty ||
          this.profileDirty)
      ) {
        void this.flush();
      }
    }
  }

  dismissCategoryPrompt() {
    this.promptOpen = false;
    this.promptError = '';
    this.promptValue = '';
    this.render();
  }

  addCategory(name) {
    const clean = String(name || '')
      .trim()
      .replace(/\s+/g, ' ');
    this.promptValue = clean;
    if (!clean) {
      this.promptError = 'Enter a category name';
      this.promptOpen = true;
      this.render();
      return;
    }
    const reserved = clean.toLowerCase();
    const featuredName = String(this.featuredName || '')
      .trim()
      .toLowerCase();
    if (reserved === 'featured' || (featuredName && reserved === featuredName)) {
      this.promptError = 'That name is reserved';
      this.promptOpen = true;
      this.render();
      return;
    }
    if (this.categories.some((category) => category.name.toLowerCase() === reserved)) {
      this.promptError = 'That category already exists';
      this.promptOpen = true;
      this.render();
      return;
    }
    const category_id = slugify(clean);
    if (!isCategoryId(category_id) || this.categories.some((category) => category.category_id === category_id)) {
      this.promptError = 'Enter a different category name';
      this.promptOpen = true;
      this.render();
      return;
    }
    this.categories.unshift({ category_id, name: clean, listing_order: 'newest', visible: true });
    this.promptOpen = false;
    this.promptError = '';
    this.promptValue = '';
    this.navigationDirty = true;
    this.markUnsaved();
    this.render();
    void this.flush();
  }

  attachEvents(host) {
    host.querySelector('[data-field="name"]')?.addEventListener('input', (event) => {
      this.name = event.target.value;
      this.scheduleIdentitySave();
    });
    host.querySelector('[data-field="description"]')?.addEventListener('input', (event) => {
      this.description = event.target.value;
      this.scheduleIdentitySave();
    });
    host.querySelectorAll('input[data-style-key]').forEach((input) => {
      input.addEventListener('input', (event) => {
        const key = event.target.getAttribute('data-style-key');
        const colour = String(event.target.value || '').trim();
        if (!STORE_STYLE_KEYS.includes(key) || !/^#[0-9a-fA-F]{6}$/.test(colour)) {
          return;
        }
        this.colours[key] = colour;
        const label = host.querySelector(`[data-style-value="${key}"]`);
        if (label) {
          label.textContent = colour;
        }
        host.querySelector(`[data-action="reset-style"][data-style-key="${key}"]`)?.removeAttribute('hidden');
        host.querySelector('[data-action="reset-style-all"]')?.removeAttribute('hidden');
        this.scheduleStyleSave();
      });
      input.addEventListener('blur', () => {
        void this.flush();
      });
    });
    host.querySelectorAll('[data-action="reset-style"]').forEach((button) => {
      button.addEventListener('click', () => {
        const key = button.getAttribute('data-style-key');
        if (!STORE_STYLE_KEYS.includes(key)) {
          return;
        }
        this.colours[key] = '';
        this.styleDirty = true;
        this.markUnsaved();
        this.previewHeaderIdentity();
        this.render();
        void this.flush();
      });
    });
    host.querySelector('[data-action="reset-style-all"]')?.addEventListener('click', () => {
      for (const key of STORE_STYLE_KEYS) {
        this.colours[key] = '';
      }
      this.styleDirty = true;
      this.markUnsaved();
      this.previewHeaderIdentity();
      this.render();
      void this.flush();
    });
    host.querySelector('[data-field="featured-name"]')?.addEventListener('input', (event) => {
      this.featuredName = event.target.value;
      this.navigationDirty = true;
      this.markUnsaved();
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => {
        void this.flush();
      }, SAVE_DELAY_MS);
    });
    host.querySelectorAll('[data-field]').forEach((field) => {
      field.addEventListener('blur', () => {
        void this.flush();
      });
    });

    host.querySelector('[data-action="toggle-featured"]')?.addEventListener('change', (event) => {
      this.featuredVisible = !!event.target.checked;
      this.navigationDirty = true;
      this.markUnsaved();
      host.querySelector('[data-featured-row]')?.classList.toggle('is-disabled', !this.featuredVisible);
      void this.flush();
    });

    const applyLogoFile = (file) => {
      if (!file) {
        return;
      }
      void prepareLogo(file)
        .then((logo) => {
          this.logo = logo;
          this.logoError = '';
          this.logoDirty = true;
          this.markUnsaved();
          this.render();
          return this.flush();
        })
        .catch((err) => {
          this.logoError = err?.message || 'Unable to use that image';
          this.render();
        });
    };
    const logoDrop = host.querySelector('[data-logo-drop]');
    const logoInput = host.querySelector('[data-logo-input]');
    logoDrop?.addEventListener('click', () => {
      logoInput?.click();
    });
    logoDrop?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        logoInput?.click();
      }
    });
    logoDrop?.addEventListener('dragover', (event) => {
      event.preventDefault();
      logoDrop.classList.add('is-dragover');
    });
    logoDrop?.addEventListener('dragleave', () => {
      logoDrop.classList.remove('is-dragover');
    });
    logoDrop?.addEventListener('drop', (event) => {
      event.preventDefault();
      logoDrop.classList.remove('is-dragover');
      applyLogoFile(event.dataTransfer?.files?.[0]);
    });
    logoInput?.addEventListener('click', (event) => {
      event.stopPropagation();
    });
    logoInput?.addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      applyLogoFile(file);
    });
    host.querySelector('[data-action="remove-logo"]')?.addEventListener('click', () => {
      this.logo = '';
      this.logoError = '';
      this.logoDirty = true;
      this.markUnsaved();
      this.render();
      void this.flush();
    });
    host.querySelector('[data-action="add-category"]')?.addEventListener('click', () => {
      this.promptOpen = true;
      this.promptError = '';
      this.promptValue = '';
      this.render();
    });
    host.querySelector('[data-action="close-category"]')?.addEventListener('click', (event) => {
      event.preventDefault();
      this.dismissCategoryPrompt();
    });
    const dialog = host.querySelector('.store-settings-dialog');
    dialog?.addEventListener('click', (event) => {
      const rect = dialog.getBoundingClientRect();
      const inside =
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom;
      if (!inside) {
        this.dismissCategoryPrompt();
      }
    });
    dialog?.addEventListener('cancel', (event) => {
      event.preventDefault();
      this.dismissCategoryPrompt();
    });
    host.querySelector('[data-category-form]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      this.addCategory(host.querySelector('[data-new-name]')?.value || '');
    });
    const scheduleNavigationSave = () => {
      this.navigationDirty = true;
      this.markUnsaved();
      clearTimeout(this.saveTimer);
      this.saveTimer = setTimeout(() => {
        void this.flush();
      }, SAVE_DELAY_MS);
    };
    host.querySelectorAll('[data-category-name]').forEach((input) => {
      input.addEventListener('input', (event) => {
        const index = Number(event.target.getAttribute('data-index'));
        if (!this.categories[index]) {
          return;
        }
        this.categories[index].name = event.target.value;
        scheduleNavigationSave();
      });
      input.addEventListener('blur', () => {
        void this.flush();
      });
    });
    host.querySelectorAll('[data-category-visible]').forEach((input) => {
      input.addEventListener('change', (event) => {
        const index = Number(event.target.getAttribute('data-index'));
        if (!this.categories[index]) {
          return;
        }
        this.categories[index].visible = !!event.target.checked;
        event.target.closest('[data-category-row]')?.classList.toggle('is-disabled', !this.categories[index].visible);
        this.navigationDirty = true;
        this.markUnsaved();
        void this.flush();
      });
    });
    host.querySelectorAll('[data-category-menu]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const menu = button.parentElement?.querySelector('.store-settings-menu-list');
        const open = menu?.hidden !== false;
        host.querySelectorAll('.store-settings-menu-list').forEach((list) => {
          list.hidden = true;
        });
        host.querySelectorAll('[data-category-menu]').forEach((item) => {
          item.setAttribute('aria-expanded', 'false');
        });
        if (menu && open) {
          menu.hidden = false;
          button.setAttribute('aria-expanded', 'true');
        }
      });
    });
    host.addEventListener('click', () => {
      host.querySelectorAll('.store-settings-menu-list').forEach((list) => {
        list.hidden = true;
      });
      host.querySelectorAll('[data-category-menu]').forEach((item) => {
        item.setAttribute('aria-expanded', 'false');
      });
    });
    host.querySelectorAll('[data-delete]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const index = Number(button.closest('[data-category-row]')?.getAttribute('data-index'));
        this.categories = this.categories.filter((_, rowIndex) => rowIndex !== index);
        this.navigationDirty = true;
        this.markUnsaved();
        this.render();
        void this.flush();
      });
    });
    host.querySelectorAll('[data-category-grip]').forEach((grip) => {
      grip.addEventListener('dragstart', (event) => {
        const row = grip.closest('[data-category-row]');
        this.dragIndex = Number(row?.getAttribute('data-index'));
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(this.dragIndex));
      });
    });
    host.querySelectorAll('[data-category-row]').forEach((row) => {
      row.addEventListener('dragover', (event) => {
        event.preventDefault();
      });
      row.addEventListener('drop', (event) => {
        event.preventDefault();
        const from = this.dragIndex;
        const to = Number(row.getAttribute('data-index'));
        if (!Number.isInteger(from) || from === to || from < 0 || from >= this.categories.length) {
          return;
        }
        const next = this.categories.slice();
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        this.categories = next;
        this.dragIndex = null;
        this.navigationDirty = true;
        this.markUnsaved();
        this.render();
        void this.flush();
      });
    });

    host.querySelector('[data-action="toggle-profile-link"]')?.addEventListener('change', (event) => {
      this.profileLinkChecked = !!event.target.checked;
      this.profileDirty = true;
      this.markUnsaved();
      void this.flush();
    });
    host.querySelector('[data-action="toggle-auto-submit"]')?.addEventListener('change', (event) => {
      setAutoSubmitListings(this.app, !!event.target.checked);
      this.autoSubmitListings = !!event.target.checked;
      this.setStatus('saved', 'Saved');
    });
  }
}

module.exports = AdminSettings;
module.exports.prepareLogo = prepareLogo;
