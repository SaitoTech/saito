module.exports = (app) => {
  const modtools = app.options.modtools || {};
  const whitelistCount = Array.isArray(modtools.whitelist) ? modtools.whitelist.length : 0;
  const blacklistCount = Array.isArray(modtools.blacklist) ? modtools.blacklist.length : 0;

  let whitelistSection = '';
  let blacklistSection = '';

  if (Array.isArray(modtools.whitelist)) {
    whitelistSection = `
      <div class="row action" id="whitelisted-accounts" role="button" tabindex="0">
        <span class="icon icon-allow" aria-hidden="true">
          <i class="fa-solid fa-user-check"></i>
        </span>
        <span class="label">Whitelisted accounts (${whitelistCount})</span>
        <span class="chevron" aria-hidden="true">
          <i class="fa-solid fa-chevron-right"></i>
        </span>
      </div>
      <div class="row inline">
        <button class="saito-button-secondary small" id="add-whitelist" type="button">Add to whitelist</button>
      </div>
    `;
  }

  if (Array.isArray(modtools.blacklist)) {
    blacklistSection = `
      <div class="row action" id="blacklisted-accounts" role="button" tabindex="0">
        <span class="icon icon-block" aria-hidden="true">
          <i class="fa-solid fa-ban"></i>
        </span>
        <span class="label">Manage blocked accounts (${blacklistCount})</span>
        <span class="chevron" aria-hidden="true">
          <i class="fa-solid fa-chevron-right"></i>
        </span>
      </div>
    `;
  }

  return `
    <section class="settings" id="redsquare-settings-overlay" aria-label="RedSquare settings">
      <header class="header">
        <h2 class="title">Settings</h2>
      </header>

      <div class="body">
        <section class="section">
          <h3 class="title">Feed moderation</h3>
          <p class="description">
            Blocked accounts are excluded from your feed. Whitelisted accounts are explicitly
            allowed through. Unless you have whitelisted an account, your browser also applies
            the filtering preferences of your friends on the network.
          </p>
        </section>

        <section class="section">
          <h3 class="title">Account lists</h3>
          <div class="list saito-menu-select-subtle">
            ${whitelistSection}
            ${blacklistSection}
          </div>
        </section>
      </div>
    </section>
  `;
};
