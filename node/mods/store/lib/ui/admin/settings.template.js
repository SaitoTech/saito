function escapeHtml(value = '') {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function gripIcon() {
  return `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="5" cy="4" r="1.3"/><circle cx="11" cy="4" r="1.3"/><circle cx="5" cy="8" r="1.3"/><circle cx="11" cy="8" r="1.3"/><circle cx="5" cy="12" r="1.3"/><circle cx="11" cy="12" r="1.3"/></svg>`;
}

function starIcon() {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6 14.5 9l5.9.5-4.5 3.8 1.4 5.7L12 16.3 6.7 19l1.4-5.7L3.6 9.5 9.5 9 12 3.6z"/></svg>`;
}

function tagIcon() {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.8 12.2 12.2 3.8h6.4v6.4L10.2 18.6a1.8 1.8 0 0 1-2.5 0L3.8 14.7a1.8 1.8 0 0 1 0-2.5z"/><circle cx="16.2" cy="7.8" r="1.2"/></svg>`;
}

function toggleMarkup({ checked = false, action = '', index = '' } = {}) {
  const attrs = action
    ? `data-action="${escapeHtml(action)}"`
    : `data-category-visible data-index="${escapeHtml(String(index))}"`;
  return `
    <label class="store-settings-switch">
      <input type="checkbox" ${attrs}${checked ? ' checked' : ''} />
      <span></span>
    </label>`;
}

function featuredRow({ featuredName = 'Featured Items', featuredVisible = true } = {}) {
  return `
    <div class="store-settings-category is-featured${featuredVisible ? '' : ' is-disabled'}" data-featured-row>
      <span class="store-settings-grip" aria-hidden="true">${gripIcon()}</span>
      <span class="store-settings-category-icon is-featured">${starIcon()}</span>
      <input type="text" class="store-settings-category-input" data-field="featured-name" maxlength="40" value="${escapeHtml(featuredName)}" aria-label="Featured section name" />
      ${toggleMarkup({ checked: featuredVisible, action: 'toggle-featured' })}
    </div>`;
}

function categoryRows(categories = []) {
  return categories
    .map((category, index) => {
      const visible = !(category.visible === 0 || category.visible === false);
      return `
        <div class="store-settings-category${visible ? '' : ' is-disabled'}" data-category-row data-index="${index}">
          <button type="button" class="store-settings-grip" draggable="true" data-category-grip aria-label="Reorder ${escapeHtml(category.name || 'category')}">${gripIcon()}</button>
          <span class="store-settings-category-icon">${tagIcon()}</span>
          <input type="text" class="store-settings-category-input" data-category-name data-index="${index}" maxlength="40" value="${escapeHtml(category.name || '')}" aria-label="Category name" />
          ${toggleMarkup({ checked: visible, index })}
          <div class="store-settings-menu">
            <button type="button" class="store-settings-menu-button" data-category-menu aria-label="Category actions" aria-expanded="false">⋯</button>
            <div class="store-settings-menu-list" hidden>
              <button type="button" data-delete>Remove</button>
            </div>
          </div>
        </div>`;
    })
    .join('');
}

module.exports = ({
  context = 'merchant',
  name = '',
  description = '',
  logo = '',
  colours = {},
  defaultColours = {},
  categories = [],
  featuredName = 'Featured Items',
  featuredVisible = true,
  profileLinkChecked = false,
  autoSubmitListings = false,
  promptOpen = false,
  promptValue = '',
  promptError = '',
  logoError = ''
} = {}) => {
  const logoPreview = logo
    ? `<img class="store-settings-logo-image" src="${escapeHtml(logo)}" alt="Store logo" />`
    : `<span class="store-settings-logo-mark" aria-hidden="true">
         <img class="store-settings-logo-default" src="/saito/img/logo.svg" alt="" />
       </span>
       <span class="store-settings-logo-prompt">upload logo</span>`;

  const additional =
    context === 'merchant'
      ? `
      <section class="store-settings-section store-settings-additional">
        <h3>Additional Store Settings</h3>
        <label class="store-settings-check">
          <input type="checkbox" data-action="toggle-auto-submit"${autoSubmitListings ? ' checked' : ''} />
          <span>Auto-submit new listings to the public store</span>
        </label>
        <label class="store-settings-check">
          <input type="checkbox" data-action="toggle-profile-link"${profileLinkChecked ? ' checked' : ''} />
          <span>Show this store on my RedSquare profile</span>
        </label>
      </section>`
      : '';

  const styleFields = [
    ['primary', 'Primary colour', '#8f1d1d'],
    ['foreground', 'Text colour', '#2a2a2a'],
    ['background', 'Background colour', '#fbfaf7'],
    ['card', 'Surface colour', '#ffffff']
  ];
  const styleRows = styleFields
    .map(([key, label, fallback]) => {
      const custom = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(colours[key] || '').trim());
      const selected = custom
        ? String(colours[key]).trim()
        : String(defaultColours[key] || fallback);
      const pickerValue = /^#[0-9a-fA-F]{3}$/.test(selected)
        ? `#${selected[1]}${selected[1]}${selected[2]}${selected[2]}${selected[3]}${selected[3]}`
        : selected;
      return `
        <div class="store-settings-style-row">
          <span>${escapeHtml(label)}</span>
          <input type="color" data-style-key="${escapeHtml(key)}" value="${escapeHtml(pickerValue)}" aria-label="${escapeHtml(label)}" />
          <span data-style-value="${escapeHtml(key)}">${escapeHtml(selected)}</span>
          <button type="button" class="store-settings-text-button" data-action="reset-style" data-style-key="${escapeHtml(key)}"${custom ? '' : ' hidden'}>Reset</button>
        </div>`;
    })
    .join('');
  const anyCustom = styleFields.some(([key]) =>
    /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(colours[key] || '').trim())
  );
  const styleCard =
    context === 'merchant'
      ? `
      <section class="store-settings-section store-settings-style">
        <h3>Store Style</h3>
        ${styleRows}
        <button type="button" class="store-settings-text-button" data-action="reset-style-all"${anyCustom ? '' : ' hidden'}>Reset all colours</button>
      </section>`
      : '';

  return `
    <div class="store-settings-editor">
      <section class="store-settings-identity">
        <div class="store-settings-logo-drop${logo ? ' has-logo' : ''}" data-logo-drop tabindex="0" role="button" aria-label="upload logo">
          ${logoPreview}
          <input type="file" data-logo-input accept="image/png,image/jpeg,image/webp" hidden />
        </div>
        <div class="store-settings-identity-main">
          <label class="store-settings-field">
            <input type="text" data-field="name" maxlength="60" value="${escapeHtml(name)}" placeholder="Store name" aria-label="Store name" />
          </label>
          <label class="store-settings-field">
            <textarea data-field="description" maxlength="280" rows="3" placeholder="Store description" aria-label="Store description">${escapeHtml(description)}</textarea>
          </label>
        </div>
        <div class="store-settings-identity-extra">
          <button type="button" class="store-settings-text-button" data-action="remove-logo"${logo ? '' : ' hidden'}>Remove logo</button>
          <p class="store-settings-error" data-logo-error${logoError ? '' : ' hidden'}>${escapeHtml(logoError)}</p>
        </div>
      </section>

      <section class="store-settings-categories-section">
        <div class="store-settings-categories-head">
          <h3>Categories</h3>
          <button type="button" class="saito-button-primary store-settings-add" data-action="add-category">+ Add Category</button>
        </div>
        <div class="store-settings-categories" data-category-list>
          ${featuredRow({ featuredName, featuredVisible })}
          ${categoryRows(categories)}
        </div>
      </section>

      ${additional}

      ${styleCard}

      <dialog class="store-settings-dialog" aria-labelledby="store-settings-category-title">
        <button type="button" class="saito-overlay-closebox" data-action="close-category" aria-label="Close">
          <i class="fas fa-times-circle saito-overlay-closebox-btn" aria-hidden="true"></i>
        </button>
        <form data-category-form>
          <p id="store-settings-category-title">Category name</p>
          <input type="text" data-new-name maxlength="40" value="${escapeHtml(promptValue)}" />
          <p class="store-settings-error">${escapeHtml(promptError)}</p>
          <div class="store-settings-dialog-actions">
            <button type="submit" class="saito-button-primary">Add</button>
          </div>
        </form>
      </dialog>
    </div>
  `;
};

module.exports.escapeHtml = escapeHtml;
