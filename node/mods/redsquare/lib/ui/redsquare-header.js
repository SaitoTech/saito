const SaitoHeader = require('../../../../lib/saito/ui/saito-header/saito-header');
const SaitoHeaderTemplate = require('../../../../lib/saito/ui/saito-header/saito-header.template');
const FloatingMenu = require('../../../../lib/saito/ui/saito-header/saito-floating-menu.template');

/**
 * RedSquare's header. SaitoHeader still supplies the logo, account, wallet,
 * and hamburger behavior. This class replaces the header element those
 * controls are rendered into, so the page shows one three-column band.
 */
class RedSquareHeader extends SaitoHeader {
  constructor(app, mod) {
    super(app, mod);
    this.header_class = 'redsquare';
  }

  async render() {
    if (this.mod == null || !document) {
      return;
    }

    this.mountShell();
    this.resetHeaderLogo();

    if (this.mod?.use_floating_plus && !document.getElementById('saito-floating-menu')) {
      this.app.browser.addElementToDom(FloatingMenu());
      this.addFloatingMenu();
    }

    this.addHamburgerMenu();
    await this.renderCrypto(true);
    await this.app.modules.renderInto('.saito-header');
    this.keepGridToThreeCells();
    this.renderUsername();
    this.attachEvents();
    this.mountTimelineNav();
  }

  /**
   * renderInto('.saito-header') may append a sibling. A fourth grid item
   * would wrap onto another row, so anything unexpected is moved into the
   * account cell with the controls it belongs beside.
   */
  keepGridToThreeCells() {
    const header = document.getElementById('saito-header');
    const account = header?.querySelector(':scope > .redsquare-header-account');
    if (!header || !account) {
      return;
    }

    const cells = new Set([
      'redsquare-header-leading',
      'redsquare-header-center',
      'redsquare-header-account'
    ]);

    [...header.children].forEach((child) => {
      const isCell = [...child.classList].some((name) => cells.has(name));
      if (!isCell) {
        account.appendChild(child);
      }
    });
  }

  /**
   * Build the displayed header from Saito's functional subtrees (logo and
   * hamburger/wallet) and RedSquare's three column cells. Any previous
   * #saito-header is replaced, so a later render cannot leave the original
   * flex masthead, or a second header, in the document.
   */
  mountShell() {
    const source = document.createElement('div');
    source.innerHTML = SaitoHeaderTemplate(this.app, this.mod, this.header_class).trim();
    const harvested = source.querySelector('#saito-header');
    const logo = harvested?.querySelector(':scope > .saito-header-logo-wrapper');
    const hamburger = harvested?.querySelector(':scope > .hamburger-container');

    if (!logo || !hamburger) {
      return;
    }

    const header = document.createElement('header');
    header.id = 'saito-header';
    header.className = 'saito-header redsquare';
    header.dataset.header = 'redsquare';

    const leading = document.createElement('div');
    leading.className = 'redsquare-header-leading';
    leading.appendChild(logo);

    const center = document.createElement('div');
    center.className = 'redsquare-header-center';

    const account = document.createElement('div');
    account.className = 'redsquare-header-account';
    account.appendChild(hamburger);

    header.append(leading, center, account);

    const existing = document.getElementById('saito-header');
    if (existing) {
      existing.replaceWith(header);
    } else {
      document.body.insertAdjacentElement('afterbegin', header);
    }
  }

  /**
   * The shared mark is the cube plus the wordmark. Phones show only the
   * word, so each reset installs both and CSS picks one. Cropping the
   * existing viewBox avoids a second logo file and leaves no empty cube gap.
   */
  resetHeaderLogo() {
    super.resetHeaderLogo();

    const logo = document.querySelector('#saito-header.redsquare .saito-header-logo-wrapper');
    const full = logo?.querySelector('.saito-header-logo:not(.saito-header-logo-wordmark)');

    if (!logo || !full || logo.querySelector('.saito-header-logo-wordmark')) {
      return;
    }

    full.classList.add('saito-header-logo-full');
    logo.insertAdjacentHTML('beforeend', this.wordmarkSVG());
  }

  wordmarkSVG() {
    return this.app.browser
      .logoSVG()
      .replace('class="saito-header-logo"', 'class="saito-header-logo saito-header-logo-wordmark"')
      .replace('viewBox="0 0 381 134"', 'viewBox="150 20 231 96"');
  }

  mountTimelineNav() {
    const manager = this.mod?.manager;
    if (!manager || typeof manager.ensureFeedChrome !== 'function') {
      return;
    }

    manager.ensureFeedChrome();
    manager.syncFeedChrome?.();
  }
}

module.exports = RedSquareHeader;
