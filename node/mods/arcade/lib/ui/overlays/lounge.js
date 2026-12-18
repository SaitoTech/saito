const SaitoOverlay = require('../../../../../lib/saito/ui/saito-overlay/saito-overlay');
const LoungeOverlayTemplate = require('./lounge.template');
const jsonTree = require('json-tree-viewer');

/*
  General Interface for the Overlay that comes up when you click on a (game) "invite".
  There are several circumstances that affect what a user can do with the overlay, but because
  so much of the UI is identical it is better to have it all in one file instead of multiple
  files with the logic spread out across all the places where you might need to trigger the overlay.

  The basic purpose is to display the game details (results of game-selector/game-wizard) and allow a player to join/cance
*/

class LoungeOverlay {
  constructor(app, mod, invite) {
    this.app = app;
    this.mod = mod;
    this.invite = invite;
    this.game_id = null;
    this.overlay = new SaitoOverlay(app, mod, false, true); //No close button, auto-delete overlay
    this.overlay.clickBackdropToClose = false;

    app.connection.on('relay-is-online', async (pkey) => {
      if (this.invite && pkey == this.invite.originator) {
        if (document.getElementById(`invite-user-${pkey}`)) {
          document.getElementById(`invite-user-${pkey}`).classList.add('online');
        }
      }
    });

    app.connection.on('relay-is-busy', async (pkey) => {
      if (this.invite && pkey == this.invite.originator) {
        if (document.getElementById(`invite-user-${pkey}`)) {
          document.getElementById(`invite-user-${pkey}`).classList.add('online');
          document.getElementById(`invite-user-${pkey}`).classList.add('busy');
        }
      }
    });

    app.connection.on('arcade-close-game', (game_id) => {
      if (game_id == this?.game_id) {
        this.overlay.close();
        if (this.mod.browser_active && this.mod.ui) {
          this.mod.ui.render();
        }
      }
    });
  }

  async render() {
    if (this.game_id != null && this.invite == null) {
      this._renderGameIdMode();
      return;
    }

    let game_mod = this.app.modules.returnModuleBySlug(this.invite.game_slug);

    if (this.mod.sudo) {
      this.overlay.show(
        `<div class="arcade-lounge debug_overlay"><button class="saito-button-primary" id="clear-invite">Delete</button></div>`
      );

      if (!this.mod.styles.includes('/saito/lib/jsonTree/jsonTree.css')) {
        this.mod.styles.push('/saito/lib/jsonTree/jsonTree.css');
        this.mod.attachStyleSheets();
      }

      let el = document.querySelector('.arcade-lounge');

      try {
        let optjson = JSON.parse(
          JSON.stringify(this.invite, (key, value) => (key == 'game_mod' ? 'game_mod' : value))
        );

        var tree = jsonTree.create(optjson, el);
      } catch (err) {
        console.error('ARCADE: [joinGame] error creating jsonTree: ', err);
      }
    } else {
      this.overlay.show(await LoungeOverlayTemplate(this.app, this.mod, this.invite));
    }

    this.overlay.setBackground(game_mod.respondTo('arcade-games').image);
    this.attachEvents();
    this.app.connection.emit('add-league-identifier-to-dom');
  }

  _resolveGameIdContext() {
    let game = this.mod.returnGame(this.game_id);
    const state = game?.state;
    const txGame = game?.tx?.msg?.game;
    const stateModule = state?.module;
    let game_mod =
      this.app.modules.returnModule(txGame) ||
      this.app.modules.returnModuleBySlug(stateModule || txGame || 'arcade') ||
      this.app.modules.returnModule(stateModule);
    if (!game_mod && this.observer_game_module_slug) {
      game_mod = this.app.modules.returnModuleBySlug(this.observer_game_module_slug);
    }
    let slug =
      game_mod?.returnSlug?.() ||
      stateModule ||
      txGame ||
      this.observer_game_module_slug ||
      'arcade';
    let image = game_mod?.respondTo?.('arcade-games')?.image || '';
    let gameName = (game_mod && (game_mod.returnName?.() || game_mod.name)) || txGame || slug;
    return { game, state, game_mod, slug, image, gameName };
  }

  _getLoungeRoot() {
    if (!this.overlay?.visible) return null;
    const el = document.getElementById(`saito-overlay${this.overlay.ordinal}`);
    if (!el || el.style.display === 'none') return null;
    return el.querySelector('.arcade-lounge');
  }

  /**
   * Transition an open initializing lounge to the ready state without re-showing the overlay.
   */
  showGameReadyState() {
    if (this.game_id == null || this.invite != null) return false;
    const root = this._getLoungeRoot();
    if (!root) return false;

    const { game, state, game_mod, image, gameName } = this._resolveGameIdContext();
    const stateLabel = 'Game Ready';
    const { detailsHtml, playersHtml, playerCount } = this._buildGameSections(
      game,
      state,
      game_mod
    );
    const controls = [
      '<div id="arcade-game-controls-start-game" class="saito-button-primary">Start Game</div>',
      '<div id="arcade-game-controls-close-game" class="saito-button-secondary">Hide</div>'
    ];

    const descEl = root.querySelector('.arcade-lounge-header-desc');
    const detailsEl = root.querySelector('.arcade-lounge-details .saito-table-body');
    const playersEl = root.querySelector('.arcade-lounge-section');
    const controlsEl = root.querySelector('.arcade-lounge-controls');
    const titleEl = root.querySelector('.arcade-lounge-header-title');
    const heroEl = root.querySelector('.arcade-lounge-hero');
    if (!descEl || !detailsEl || !playersEl || !controlsEl) return false;

    if (titleEl) titleEl.textContent = gameName;
    if (heroEl && image) heroEl.src = image;
    root.querySelector('.arcade-lounge-loader')?.remove();
    descEl.textContent = stateLabel;
    detailsEl.innerHTML = detailsHtml;
    playersEl.innerHTML = playersHtml;
    controlsEl.className = this._gameControlClasses(playerCount, controls.length);
    controlsEl.innerHTML = controls.join('');
    this.attachEvents();
    this.app.connection.emit('add-league-identifier-to-dom');
    return true;
  }

  _renderGameIdMode() {
    const { game, state, game_mod, image, gameName } = this._resolveGameIdContext();

    let derivedState;
    if (state && state.initializing === 1) {
      derivedState = 'INITIALIZING';
    } else if (state && state.initializing === 0 && !state.over) {
      derivedState = 'READY';
    } else if (state && state.over === 1) {
      derivedState = 'COMPLETED';
    } else {
      derivedState = 'INITIALIZING';
    }

    let stateLabel, stateIndicator, playerMessage, controls;
    let { detailsHtml, playersHtml, playerCount } = this._buildGameSections(game, state, game_mod);

    //
    // No local metadata for this game_id – show observer overlay.
    // If archive has game data: enable Watch Game. Otherwise: show message and disable button.
    //
    if (!game) {
      stateLabel = 'Observer Mode';
      // Observer/spectate is disabled pending the GameObserver rebuild -- show a
      // message instead of a (broken) Watch Game button. Restore the button
      // when the observer is functional again.
      detailsHtml = '';
      playersHtml = '';
      playerCount = 0;
      playerMessage =
        '<div class="arcade-lounge-message arcade-lounge-message-game-id">This server does not have viewable game data for this match.</div>';
      controls = [];
    } else if (derivedState === 'INITIALIZING') {
      stateLabel = 'Initializing Game';
      stateIndicator =
        '<span id="game-loader-spinner" class="arcade-lounge-loader game-loader-spinner" aria-hidden="true"></span>';
      controls = [];
    } else if (derivedState === 'READY') {
      stateLabel = 'Game Ready';
      controls = [
        '<div id="arcade-game-controls-start-game" class="saito-button-primary">Start Game</div>',
        '<div id="arcade-game-controls-close-game" class="saito-button-secondary">Hide</div>'
      ];
    } else {
      stateLabel = 'Game completed';
      controls = [
        '<div id="arcade-game-controls-continue-game" class="saito-button-primary">View game</div>'
      ];
    }

    const safeImage = this.app.browser.escapeHTML(image);
    const safeGameName = this.app.browser.escapeHTML(gameName);
    const safeStateLabel = this.app.browser.escapeHTML(stateLabel);
    const html = `
      <div class="arcade-lounge arcade-lounge--game arcade-lounge--four-sector saito-overlay-panel">
        <div class="arcade-lounge-art">
          <img class="arcade-lounge-hero" src="${safeImage}" alt="">
        </div>

        <section class="arcade-lounge-info" aria-labelledby="arcade-lounge-title">
          <h1 id="arcade-lounge-title" class="arcade-lounge-header-title">${safeGameName}</h1>
          <h3 class="arcade-lounge-header-desc">
            <span>${safeStateLabel}</span>
          </h3>
          ${stateIndicator || ''}
          <div class="arcade-lounge-details saito-table">
            <div class="saito-table-body">${detailsHtml}</div>
          </div>
        </section>

        <section class="arcade-lounge-section hide-scrollbar" aria-label="Players">
          ${playersHtml}${playerMessage || ''}
        </section>

        <div class="arcade-lounge-chat"></div>
        <div class="${this._gameControlClasses(playerCount, controls.length)}">${controls.join('')}</div>
      </div>`;

    this.overlay.show(html);
    this.overlay.setBackground(image);
    this.attachEvents();
    this.app.connection.emit('add-league-identifier-to-dom');
  }

  _gamePlayerRows(playerCount) {
    return Math.min(3, Math.max(1, Math.ceil(playerCount / 2)));
  }

  _gameControlClasses(playerCount, controlCount) {
    return `arcade-lounge-controls arcade-lounge-controls--standard arcade-lounge-controls--${this._gamePlayerRows(playerCount)}-rows arcade-lounge-controls--${controlCount}-actions`;
  }

  _buildGameSections(record, state, game_mod) {
    const players = state?.players || record?.tx?.msg?.players || [];
    const options = state?.options || record?.tx?.msg?.options || {};
    const tentative = record?.tx?.msg?.tentative || { join: [], leave: [] };
    const leaving = new Set(tentative.leave || []);

    //
    // cashouts come from the arcade invite record (populated by the leave tx
    // as "<n> CHIPS" strings), NOT the in-game boolean map on state.options
    //
    const eliminated = record?.tx?.msg?.options?.eliminated || {};

    let optsHtml = '';
    if (game_mod && typeof game_mod.returnShortGameOptionsArray === 'function') {
      const sgoa = game_mod.returnShortGameOptionsArray(options);
      for (let key in sgoa) {
        if (sgoa[key] != null) {
          optsHtml += `<div class="saito-table-row"><div class="arcade-lounge-key">${String(key).replace(/_/g, ' ')}</div><div class="arcade-lounge-value">${sgoa[key]}</div></div>`;
        }
      }
    }

    const playerRow = (pkey, extraClass = '', note = '') => {
      const safeKey = this.app.browser.escapeHTML(pkey);
      return `
        <div class="arcade-lounge-playerbox saito-table-row ${extraClass}" id="invite-user-${safeKey}">
          <div class="saito-identicon-box">
            <img class="saito-identicon" src="${this.app.keychain.returnIdenticon(pkey)}">
            ${note ? '' : '<div class="online-status-indicator"></div>'}
          </div>
          <div class="arcade-lounge-player-identity">
            ${this.app.browser.returnAddressHTML(pkey)}
            <div class="arcade-lounge-player-key" title="${safeKey}">${safeKey}</div>
            ${note ? `<div class="arcade-lounge-player-note">${note}</div>` : ''}
          </div>
        </div>`;
    };

    let playersHtml = '';
    for (let i = 0; i < players.length; i++) {
      const pkey = players[i];
      const isLeaving = leaving.has(pkey);
      playersHtml += playerRow(
        pkey,
        isLeaving ? 'leaving' : '',
        isLeaving ? 'leaving next hand' : ''
      );
    }
    // tentative joiners not yet seated
    for (const pkey of tentative.join || []) {
      if (!players.includes(pkey)) {
        playersHtml += playerRow(pkey, 'pending', 'joining next hand');
      }
    }

    let eliminatedHtml = '';
    for (const pkey in eliminated) {
      if (players.includes(pkey)) {
        continue;
      }
      const amt = typeof eliminated[pkey] === 'string' ? eliminated[pkey] : '';
      eliminatedHtml += playerRow(pkey, 'eliminated', amt ? `cashed out ${amt}` : 'left the table');
    }
    const eliminatedSection = eliminatedHtml
      ? `<div class="arcade-lounge-eliminated-label">Cashed out</div>
	    <div class="arcade-lounge-players arcade-lounge-eliminated">${eliminatedHtml}
	    </div>`
      : '';

    const playerCount =
      players.length + (tentative.join || []).filter((pkey) => !players.includes(pkey)).length;

    return {
      detailsHtml: optsHtml,
      playersHtml: `<div class="arcade-lounge-players">${playersHtml}</div>${eliminatedSection}`,
      playerCount
    };
  }

  //
  // If the invite carries a crypto stake, route through the stake-consent
  // overlay and run accept_callback (with the confirmed stake input) on
  // approval; otherwise run it directly.
  //
  confirmStakeThen(game_mod, accept_callback) {
    const opts = this.invite.options;
    if (opts.crypto && (parseFloat(opts.stake) > 0 || parseFloat(opts.stake?.min) >= 0)) {
      this.app.connection.emit('accept-game-stake', {
        game_mod,
        ticker: opts.crypto,
        stake: opts.stake,
        accept_callback
      });
    } else {
      accept_callback();
    }
  }

  attachEvents() {
    const detailsToggle = document.getElementById('arcade-lounge-details-toggle');
    if (detailsToggle) {
      const details = document.getElementById(detailsToggle.getAttribute('aria-controls'));
      detailsToggle.onclick = () => {
        if (!details) return;
        const expanded = detailsToggle.getAttribute('aria-expanded') === 'true';
        details.hidden = expanded;
        detailsToggle.setAttribute('aria-expanded', String(!expanded));
        detailsToggle.textContent = expanded ? 'details' : 'hide details';
      };
    }

    let startBtn = document.getElementById('arcade-game-controls-start-game');
    if (startBtn && this.game_id != null) {
      startBtn.onclick = (e) => {
        let game = this.mod.returnGame(this.game_id);
        const gameName = game?.tx?.msg?.game || game?.state?.module;
        const mod = gameName ? this.app.modules.returnModule(gameName) : null;
        let slug = mod?.returnSlug?.() || mod?.slug || gameName || 'arcade';
        let am = this.app.modules.returnActiveModule()?.returnName() || 'Arcade';
        this.app.options.homeModule = am;
        this.app.storage.saveOptions();
        navigateWindow(`/${slug}`, 200);
      };
    }

    const joinGameButton = document.getElementById('arcade-game-controls-join-game');
    if (joinGameButton) {
      //This is a joinable game
      this.app.connection.emit('relay-send-message', {
        recipient: [this.invite.originator],
        request: 'ping',
        data: {}
      });

      joinGameButton.onclick = async (e) => {
        let open_invites = this.mod.returnOpenInvites();

        if (open_invites.length > 0) {
          let c = await sconfirm(
            'You have an open invite. Would you like to close it to join this game?'
          );
          if (c) {
            for (let game_id of open_invites) {
              this.mod.sendCancelTransaction(game_id);
            }
          }
        }

        let invite = this.invite;
        let fillsTable =
          (invite.players?.length || 0) + 1 >= parseInt(invite.players_needed);
        let needsStake =
          invite.options.crypto &&
          (parseFloat(invite.options.stake) > 0 ||
            parseFloat(invite.options.stake?.min) >= 0);

        if (fillsTable && !needsStake) {
          this.invite = null;
          this.game_id = invite.game_id;
          await this.render();
        } else {
          this.overlay.remove();
        }

        if (needsStake) {
          try {
            let game_mod = this.app.modules.returnModuleBySlug(invite.game_slug);

            this.app.connection.emit('accept-game-stake', {
              game_mod,
              ticker: invite.options.crypto,
              stake: invite.options.stake,
              accept_callback: (input = null) => {
                let update_options =
                  input !== null && typeof invite.options.stake == 'object' ? 'stake' : '';
                if (update_options) {
                  invite.options.stake[this.mod.publicKey] = input;
                }
                this.mod.sendJoinTransaction(invite, update_options);
              }
            });
          } catch (err) {
            console.error('ARCADE [joinGame] ERROR checking crypto: ', err);
            return false;
          }
        } else {
          this.mod.sendJoinTransaction(invite);
        }
      };
    }

    if (document.getElementById('arcade-game-controls-continue-game')) {
      document.getElementById('arcade-game-controls-continue-game').onclick = (e) => {
        let slug, gameId, name;
        if (this.invite) {
          slug = this.invite.game_slug;
          gameId = this.invite.game_id;
          name = this.invite.game_mod?.name;
        } else if (this.game_id != null) {
          let game = this.mod.returnGame(this.game_id);
          const gameName = game?.tx?.msg?.game || game?.state?.module;
          const mod = gameName ? this.app.modules.returnModule(gameName) : null;
          slug = mod?.returnSlug?.() || mod?.slug || gameName || 'arcade';
          gameId = this.game_id;
          name = mod?.returnName?.() || mod?.name;
        }
        if (slug != null && gameId != null) {
          navigateWindow(`/${slug}/#gid=${encodeURIComponent(gameId)}`);
        }
      };
    }

    if (document.getElementById('arcade-game-controls-close-game')) {
      document.getElementById('arcade-game-controls-close-game').onclick = async (e) => {
        if (this.invite) {
          this.overlay.remove();
          let c = await sconfirm('Are you sure you want to end the game?');
          if (c) {
            this.app.connection.emit(
              'arcade-stop-game',
              this.invite.game_mod?.name,
              this.invite.game_id,
              'cancellation'
            );
          }
        } else if (this.game_id != null) {
          this.overlay.remove();
        }
      };
    }

    //
    // This is a little complicated because an initialized game will persist in the
    // app.options and keep getting added back to the arcade list because it didn't
    // reach a gameover. So, we send a game over request through the game, but if the opponent
    // isn't online it doesn't process, so we need an additional fallback just to make
    // sure we aren't annoyed by being unable to close a game.
    // Of course, forfeiting a game might hurt one's leaderboard standings, but the leaderboard
    // and game engine have checks to prevent that in most cases where a game breaks early on
    //
    if (document.getElementById('arcade-game-controls-forfeit-game')) {
      document.getElementById('arcade-game-controls-forfeit-game').onclick = async (e) => {
        this.overlay.remove();

        let c = await sconfirm('Are you sure you want to end the game and take a loss?');

        if (c) {
          this.app.connection.emit(
            'arcade-stop-game',
            this.invite.game_mod?.name,
            this.invite.game_id,
            'forfeit'
          );
        }
      };
    }

    if (document.getElementById('arcade-game-controls-cancel-join')) {
      document.getElementById('arcade-game-controls-cancel-join').onclick = (e) => {
        this.mod.sendCancelTransaction(this.invite.game_id);
        this.overlay.remove();
      };
    }

    if (document.getElementById('arcade-game-controls-invite-join')) {
      document.getElementById('arcade-game-controls-invite-join').onclick = (e) => {
        this.mod.showShareLink(this.invite.game_id);
      };
    }

    //
    // join an in-progress open table: request a seat via the game module's
    // FOLLOW/SHARE/JOIN flow (no observer involved)
    //
    const joinTableButton = document.getElementById('arcade-game-controls-join-table');
    if (joinTableButton) {
      joinTableButton.onclick = async (e) => {
        let game_mod = this.app.modules.returnModuleBySlug(this.invite.game_slug);
        let game_tx = this.mod.returnGameTransaction(this.invite.game_id);

        if (!game_mod?.opengame || !game_tx || typeof game_mod.requestSeatAtTable !== 'function') {
          console.warn('ARCADE: cannot join table -- module or game tx unavailable');
          return;
        }

        this.overlay.remove();

        const requestSeat = async () => {
          let r = await game_mod.requestSeatAtTable(game_tx);
          if (r === 'already-playing') {
            navigateWindow(`/${this.invite.game_slug}`, 200);
            return;
          }
          //
          // show the initializing-game lounge (spinner); it transitions to
          // "Game Ready / Start Game" when all players have signed us in
          //
          this.mod.render('lounge_overlay', { game_id: this.invite.game_id });
        };

        this.confirmStakeThen(game_mod, requestSeat);
      };
    }

    const openSeatJoinButton = joinGameButton || joinTableButton;
    if (openSeatJoinButton) {
      const lounge = openSeatJoinButton.closest('.arcade-lounge');
      const openSeats = lounge?.querySelectorAll('.arcade-lounge-playerbox--open') || [];

      for (const openSeat of openSeats) {
        const joinOpenSeat = () => openSeatJoinButton.click();

        openSeat.classList.add('is-joinable');
        openSeat.setAttribute('role', 'button');
        openSeat.setAttribute('tabindex', '0');
        openSeat.setAttribute('aria-label', 'Join game in this open seat');
        openSeat.onclick = joinOpenSeat;
        openSeat.onkeydown = (event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            joinOpenSeat();
          }
        };
      }
    }

    //
    // viewer with a pending seat request: continue into the game room to wait
    //
    if (document.getElementById('arcade-game-controls-continue-join')) {
      document.getElementById('arcade-game-controls-continue-join').onclick = (e) => {
        this.overlay.remove();
        navigateWindow(`/${this.invite.game_slug}`, 200);
      };
    }

    //
    // ... or revoke the pending seat request (CANCEL meta, not a game cancel)
    //
    if (document.getElementById('arcade-game-controls-cancel-tentative')) {
      document.getElementById('arcade-game-controls-cancel-tentative').onclick = async (e) => {
        let game_mod = this.app.modules.returnModuleBySlug(this.invite.game_slug);
        if (typeof game_mod?.cancelPendingJoin === 'function') {
          await game_mod.cancelPendingJoin(this.invite.game_id);
        }
        this.overlay.remove();
      };
    }

    if (document.getElementById('arcade-game-controls-watch-game')) {
      document.getElementById('arcade-game-controls-watch-game').onclick = (e) => {
        const gid = this.invite?.game_id ?? this.game_id;
        if (!gid) return;
        this.app.connection.emit('league-overlay-remove-request');
        this.mod.observeGame(gid, true, this.observer_game_module_slug || undefined);
        this.overlay.remove();
      };
    }

    if (document.getElementById('arcade-game-controls-review-game')) {
      document.getElementById('arcade-game-controls-review-game').onclick = (e) => {
        this.app.connection.emit('league-overlay-remove-request');
        this.mod.observeGame(this.invite.game_id);
        this.overlay.remove();
      };
    }

    if (document.getElementById('arcade-game-controls-clear-game')) {
      document.getElementById('arcade-game-controls-clear-game').onclick = (e) => {
        this.mod.removeGameFromWallet(this.invite.game_id);
        this.overlay.remove();
      };
    }

    /*Array.from(document.querySelectorAll('.available_slot')).forEach((emptySlot) => {
			emptySlot.onclick = () => {
				this.mod.showShareLink(this.invite.game_id, false);
				this.overlay.remove();
			};
		});*/

    if (document.getElementById('clear-invite')) {
      document.getElementById('clear-invite').onclick = (e) => {
        this.app.network.sendRequestAsTransaction(
          'arcade clear invite',
          { game_id: this.invite.game_id },
          () => {
            window.location.reload();
          }
        );
      };
    }
  }
}

module.exports = LoungeOverlay;
