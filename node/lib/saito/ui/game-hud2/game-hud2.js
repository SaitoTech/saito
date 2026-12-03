const GameHud2Template = require('./game-hud2.template');

class GameHUD2 {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
    this.drag_bound = false;
    this.esc_bound = false;
    this.back_button_callback = null;
    this.show_cardbox_on_hover = 1;

    //
    // Selector for an element in the game's own layout. When set, the HUD is
    // docked inside it (in normal flow, not draggable) instead of floating
    // over the board, so the game's CSS controls where it sits on each screen.
    //
    this.container = null;
    this.hud_popup_timeout = null;
    this.hud_popup_hide_timeout = null;
  }

  render() {
    if (!this.mod.browser_active) {
      return;
    }

    if (!document.getElementById('game-hud2')) {
      this.app.browser.addElementToDom(GameHud2Template());
      this.drag_bound = false;
    }

    let hud = document.getElementById('game-hud2');
    if (!hud) {
      return;
    }

    let dock = this.container ? document.querySelector(this.container) : null;
    if (dock) {
      if (hud.parentElement !== dock) {
        dock.appendChild(hud);
      }
      hud.classList.add('docked');
      hud.style.zIndex = '';
    } else {
      hud.classList.remove('docked');
      // Overlays set hud_above_overlay so card selection stays above them.
      // Later HUD updates all come through render(), which would otherwise
      // put the HUD back at 50, under the overlay.
      if (this.mod && this.mod.hud_above_overlay) {
        this.raiseAboveOverlays(hud);
      } else {
        hud.style.zIndex = 50;
      }
    }

    this.attachEvents();
  }

  isDocked() {
    let hud = document.getElementById('game-hud2');
    return !!hud && hud.classList.contains('docked');
  }

  pullToFront() {
    this.render();

    let hud = document.getElementById('game-hud2');
    if (!hud || this.isDocked()) {
      return;
    }

    this.raiseAboveOverlays(hud);
  }

  raiseAboveOverlays(hud) {
    let max_z = 50;
    document.querySelectorAll('.saito-overlay, .saito-overlay-backdrop').forEach((el) => {
      let z = parseInt(el.style.zIndex, 10);
      if (z > max_z) {
        max_z = z;
      }
    });
    hud.style.zIndex = max_z + 1;
  }

  attachEvents() {
    let hud = document.getElementById('game-hud2');
    if (!hud || this.drag_bound) {
      return;
    }

    this.drag_bound = true;

    hud.addEventListener('selectstart', (e) => {
      e.preventDefault();
    });

    hud.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || this.isDocked()) {
        return;
      }
      if (e.target.closest('.hud-back-button, .hud-notice, a, input, textarea, button, select')) {
        return;
      }

      e.preventDefault();

      let click_el = e.target.closest(
        '.option, .hud-menu li, .hud-visual-option, .hud-cards .card'
      );
      let rect = hud.getBoundingClientRect();
      let start_x = e.clientX;
      let start_y = e.clientY;
      let orig_left = rect.left;
      let orig_top = rect.top;
      let dragged = false;

      let place = (dx, dy) => {
        hud.style.left = orig_left + dx + 'px';
        hud.style.top = orig_top + dy + 'px';
        hud.style.right = 'auto';
        hud.style.bottom = 'auto';
        hud.style.marginLeft = '0px';
        hud.style.marginRight = '0px';
        hud.style.transform = 'none';
      };

      let on_move = (ev) => {
        let dx = ev.clientX - start_x;
        let dy = ev.clientY - start_y;
        if (!dragged && Math.abs(dx) < 4 && Math.abs(dy) < 4) {
          return;
        }
        dragged = true;
        place(dx, dy);
      };

      let on_up = () => {
        document.removeEventListener('mousemove', on_move);
        document.removeEventListener('mouseup', on_up);
        document.body.style.userSelect = '';
        if (!dragged && click_el) {
          click_el.click();
        }
      };

      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', on_move);
      document.addEventListener('mouseup', on_up);
    });

    let hudnotice = hud.querySelector('.hud-notice');
    if (hudnotice) {
      hudnotice.onclick = () => {
        this.hidePopup();
      };
    }

    if (!this.esc_bound) {
      this.esc_bound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape' && e.keyCode !== 27) {
          return;
        }
        if (!this.back_button_callback) {
          return;
        }
        let t = e.target;
        if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        let cb = this.back_button_callback;
        this.hideBackButton();
        cb();
      });
    }
  }

  hide() {
    this.hidePopup();
    document.querySelectorAll('#game-hud2').forEach((el) => {
      el.style.display = 'none';
    });
    this.hideVisualMenu();
    this.back_button_callback = null;
  }

  hideVisualMenu() {
    let visual_menu = document.getElementById('hud-visual-menu');
    if (visual_menu) {
      visual_menu.innerHTML = '';
      visual_menu.className = 'hud-visual-menu';
      visual_menu.onclick = null;
    }

    let backdrop = document.getElementById('hud-visual-menu-backdrop');
    if (backdrop) {
      backdrop.remove();
    }
  }

  showVisualMenuBackdrop() {
    let hud = document.getElementById('game-hud2');
    let visual_menu = document.getElementById('hud-visual-menu');
    if (!hud || !visual_menu) {
      return;
    }

    let backdrop = document.getElementById('hud-visual-menu-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'hud-visual-menu-backdrop';
      backdrop.className = 'hud-visual-menu-backdrop';
      hud.insertBefore(backdrop, visual_menu);
    }

    let swallow = (e) => {
      e.stopPropagation();
    };
    backdrop.onmousedown = swallow;
    backdrop.onpointerdown = swallow;
    backdrop.onpointerup = swallow;
    backdrop.onmouseup = (e) => {
      swallow(e);
      this.hideVisualMenu();
    };
    backdrop.onclick = swallow;
  }

  hidePopup() {
    clearTimeout(this.hud_popup_timeout);
    this.hud_popup_timeout = null;

    let hudnotice = document.querySelector('#game-hud2 .hud-notice');
    if (!hudnotice) {
      return;
    }

    hudnotice.classList.remove('show');
    clearTimeout(this.hud_popup_hide_timeout);
    this.hud_popup_hide_timeout = setTimeout(() => {
      if (!hudnotice.classList.contains('show')) {
        hudnotice.style.display = 'none';
      }
    }, 550);
  }

  showPopup(html = '', timeout = 0) {
    this.render();

    let hudnotice = document.querySelector('#game-hud2 .hud-notice');
    if (!hudnotice) {
      return;
    }

    clearTimeout(this.hud_popup_timeout);
    clearTimeout(this.hud_popup_hide_timeout);

    hudnotice.innerHTML = html || '';
    hudnotice.classList.remove('show');
    hudnotice.style.display = 'block';

    this.hud_popup_timeout = setTimeout(() => {
      hudnotice.classList.add('show');
      this.hud_popup_timeout = setTimeout(() => {
        this.hidePopup();
      }, timeout);
    }, 50);
  }

  updateStatus(status) {
    this.render();
    document
      .querySelectorAll('.hud-status, .zoom-overlay .status, .saito-overlay .status')
      .forEach((el) => {
        el.innerHTML = status;
      });
  }

  showBackButton(callback) {
    this.render();

    this.back_button_callback = typeof callback === 'function' ? callback : null;

    let html = this.mod.back_button_html;
    if (!html) {
      html = `<i class="fa fa-arrow-left" aria-hidden="true"></i>`;
    }

    document.querySelectorAll('.hud-back-button').forEach((el) => {
      el.innerHTML = html;
      el.style.display = 'inline-block';
      el.onclick = (e) => {
        e.stopPropagation();
        let cb = this.back_button_callback;
        this.hideBackButton();
        if (typeof cb === 'function') {
          cb();
        }
      };
    });
  }

  hideBackButton() {
    this.back_button_callback = null;
    document.querySelectorAll('.hud-back-button').forEach((el) => {
      el.style.display = 'none';
      el.onclick = null;
    });
  }

  updateMenu(options, callback) {
    this.render();

    if (!options) {
      options = [];
    }

    let html = '';
    if (options.length > 0) {
      html = '<ul>';
      for (let i = 0; i < options.length; i++) {
        let extra = options[i].class ? ` ${options[i].class}` : '';
        html += `<li class="option${extra}" id="${options[i].id}">${options[i].label}</li>`;
      }
      html += '</ul>';
    }

    let consumed = false;
    let choose = (id) => {
      if (consumed) {
        return;
      }
      consumed = true;
      document
        .querySelectorAll(
          '.hud-menu .option, .zoom-overlay .controls .option, .saito-overlay .controls .option, #hud-visual-menu .hud-visual-option'
        )
        .forEach((item) => {
          item.onclick = null;
        });
      callback(id);
    };

    document
      .querySelectorAll('.hud-menu, .zoom-overlay .controls, .saito-overlay .controls')
      .forEach((el) => {
        el.innerHTML = html;
        if (typeof callback === 'function') {
          el.querySelectorAll('.option').forEach((item) => {
            item.onclick = (e) => {
              e.stopPropagation();
              choose(e.currentTarget.id);
            };
          });
        }
      });

    let visual_menu = document.getElementById('hud-visual-menu');
    if (!visual_menu) {
      return;
    }

    let visual_html = '';
    let visual_count = 0;
    for (let i = 0; i < options.length; i++) {
      if (!options[i].img) {
        continue;
      }
      visual_count++;
      let title = options[i].title || options[i].label;
      visual_html += `<div class="hud-visual-option" id="hud-visual-${options[i].id}" style="--hud-option-img: url('${options[i].img}')"><div class="hud-visual-option-title">${title}</div></div>`;
    }

    visual_menu.innerHTML = visual_html;
    visual_menu.className = 'hud-visual-menu';
    visual_menu.onclick = null;
    if (visual_count > 0) {
      visual_menu.classList.add('m' + Math.min(visual_count, 9));
      this.showVisualMenuBackdrop();
      visual_menu.onclick = (e) => {
        if (e.target.closest('.hud-visual-option')) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        this.hideVisualMenu();
      };
      if (typeof callback === 'function') {
        visual_menu.querySelectorAll('.hud-visual-option').forEach((item) => {
          item.onclick = (e) => {
            e.stopPropagation();
            let id = e.currentTarget.id;
            if (id.indexOf('hud-visual-') === 0) {
              id = id.substring('hud-visual-'.length);
            }
            choose(id);
          };
        });
      }
    } else {
      this.hideVisualMenu();
    }
  }

  updateCards(cards, callback) {
    this.render();

    let html = '';
    if (cards && cards.length > 0) {
      for (let i = 0; i < cards.length; i++) {
        let card_id = cards[i];
        html += `<div id="${card_id}" class="card ${card_id}">${this.mod.returnCardImage(card_id)}</div>`;
      }
    }

    document.querySelectorAll('.hud-cards').forEach((el) => {
      el.innerHTML = html;
      if (typeof callback === 'function') {
        el.querySelectorAll('.card').forEach((card) => {
          card.onclick = (e) => {
            callback(e.currentTarget.id);
          };
        });
      }
    });

    this.attachCardEvents();
  }

  attachCardEvents() {
    if (!this.show_cardbox_on_hover) {
      return;
    }

    let cardbox = this.mod.cardbox;
    if (!cardbox) {
      return;
    }

    cardbox.render();

    document.querySelectorAll('.hud-cards .card').forEach((card) => {
      card.onmouseover = (e) => {
        try {
          if (cardbox.cardbox_lock !== 1) {
            let popup = document.querySelector('.game-cardbox');
            if (popup) {
              popup.style.pointerEvents = 'none';
            }
            cardbox.show(e.currentTarget.id);
          }
        } catch (err) {
          console.error(err);
        }
      };
      card.onmouseout = () => {
        try {
          cardbox.hide();
        } catch (err) {
          console.error(err);
        }
      };
    });
  }

  returnContext() {
    const cardbox = this.mod && this.mod.cardbox;
    if (cardbox && typeof cardbox.returnContext === 'function') {
      const reported = cardbox.returnContext();
      if (reported && Array.isArray(reported.menu) && reported.menu.length > 0) {
        return { cards: [], menu: reported.menu };
      }
    }
    const cards = [];
    const menu = [];
    if (typeof document === 'undefined' || !document.querySelectorAll) {
      return { cards, menu };
    }

    const seen_cards = {};
    const card_els = document.querySelectorAll('.hud-cards .card');
    for (let i = 0; i < card_els.length; i++) {
      const el = card_els[i];
      const id = el.id;
      let actionable = typeof el.onclick === 'function';
      if (!actionable && typeof el.onmouseup === 'function' && !el.classList.contains('noclick')) {
        const types = this.mod?.cardbox?.card_types || [];
        for (let t = 0; t < types.length && !actionable; t++) {
          if (!el.classList.contains(types[t].css)) {
            continue;
          }
          const live = types[t].action
            ? this.mod.cardbox.callback || types[t].mycallback
            : types[t].mycallback;
          actionable = typeof live === 'function';
        }
      }
      if (!id || seen_cards[id] || !actionable) {
        continue;
      }
      let shown = el.isConnected !== false;
      for (let node = el; shown && node && node.nodeType === 1; node = node.parentElement) {
        if (node.hidden) {
          shown = false;
          break;
        }
        let display = node.style ? node.style.display : '';
        if (typeof window !== 'undefined' && window.getComputedStyle) {
          display = window.getComputedStyle(node).display;
        }
        if (display === 'none') {
          shown = false;
        }
      }
      if (!shown) {
        continue;
      }
      if (typeof window !== 'undefined' && window.getComputedStyle) {
        const css = window.getComputedStyle(el);
        if (css.visibility === 'hidden' || css.pointerEvents === 'none') {
          continue;
        }
      }
      seen_cards[id] = true;
      cards.push({
        id,
        label:
          String(el.textContent || '')
            .replace(/\s+/g, ' ')
            .trim() || id,
        identifier: 'div#' + id
      });
    }

    const seen_menu = {};
    const menu_els = document.querySelectorAll(
      '.hud-menu .option, .zoom-overlay .controls .option, .saito-overlay .controls .option'
    );
    for (let i = 0; i < menu_els.length; i++) {
      const el = menu_els[i];
      const id = el.id;
      if (!id || seen_menu[id] || el.tagName !== 'LI' || typeof el.onclick !== 'function') {
        continue;
      }
      let shown = el.isConnected !== false;
      for (let node = el; shown && node && node.nodeType === 1; node = node.parentElement) {
        if (node.hidden) {
          shown = false;
          break;
        }
        let display = node.style ? node.style.display : '';
        if (typeof window !== 'undefined' && window.getComputedStyle) {
          display = window.getComputedStyle(node).display;
        }
        if (display === 'none') {
          shown = false;
        }
      }
      if (!shown) {
        continue;
      }
      if (typeof window !== 'undefined' && window.getComputedStyle) {
        const css = window.getComputedStyle(el);
        if (css.visibility === 'hidden' || css.pointerEvents === 'none') {
          continue;
        }
      }
      seen_menu[id] = true;
      menu.push({
        id,
        label: String(el.textContent || '')
          .replace(/\s+/g, ' ')
          .trim(),
        identifier: 'li#' + id
      });
    }

    return { cards, menu };
  }
}

module.exports = GameHUD2;
