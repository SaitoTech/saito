const ModTemplate = require('../../lib/templates/modtemplate');
const SaitoHeader = require('../../lib/saito/ui/saito-header/saito-header');
const Manager = require('./lib/manager');
const AI = require('./lib/ai');
const GameDom = require('./lib/jsdom');
const Main = require('./lib/ui/main');
const Game = require('./lib/ui/game');
const GameBotAdmin = require('./lib/admin/gamebot-admin');

class GameBot extends ModTemplate {
  constructor(app) {
    super(app);

    this.name = 'GameBot';
    this.slug = 'gamebot';
    this.description = 'Accepts a game invitation and plays through the game module.';
    this.categories = 'Games Entertainment';
    this.class = 'utility';
    this.icon = 'fas fa-robot';
    this.styles = ['/gamebot/style.css', '/saito/lib/jsonTree/jsonTree.css'];

    this.manager = new Manager(app, this);
    this.ai = new AI(app, this);
    this.jsdom = new GameDom(app, this);
    this.main = new Main(app, this);
    this.game_screen = new Game(app, this);
    this.header = null;
    this.provider = null;
    this.admin_ui = null;
    this.inference_peer = '';
  }

  async initialize(app) {
    await super.initialize(app);
    // The lite bundle parses this file. webpackIgnore is not enough to keep
    // the provider directory out, and a direct eval is not a static require.
    if (!app.BROWSER) {
      this.server = eval('require')('./lib/server.js');
      this.loadProvider();
    }
    this.manager.listen();

    if (app.BROWSER) {
      window.addEventListener('hashchange', () => {
        if (this.browser_active && this.manager.phase === 'splash') {
          this.render();
        }
      });
      this.refreshInferencePeer();
    }
  }

  async render() {
    if (!this.app.BROWSER || !this.browser_active) {
      return;
    }

    if (!this.header) {
      this.header = new SaitoHeader(this.app, this);
      await this.header.initialize(this.app);
      this.addComponent(this.header);
    }

    await super.render();

    if (this.manager.phase === 'loading') {
      this.main.render();
      return;
    }
    if (this.manager.phase === 'game') {
      await this.game_screen.render();
      return;
    }

    const raw = String(window.location.hash || '').replace(/^#/, '');
    const game_id = new URLSearchParams(raw).get('gid');
    if (game_id) {
      await this.recover_game(game_id);
      return;
    }
    this.main.render();
  }

  async recover_game(game_id) {
    if (this.recovering) {
      return;
    }
    this.recovering = true;
    this.manager.phase = 'loading';
    this.main.render();
    try {
      await this.manager.openGame(game_id);
      this.manager.phase = 'game';
      document.querySelector('.gamebot-screen')?.remove();
      await this.game_screen.render();
    } catch (err) {
      this.manager.phase = 'splash';
      this.manager.notice = err.message || 'Could not open that game';
      this.main.render();
    } finally {
      this.recovering = false;
    }
  }

  respondTo(type = '') {
    if (type === 'saito-header') {
      if (this.browser_active) {
        return [];
      }
      this.attachStyleSheets();
      return [
        {
          text: 'GameBot',
          icon: this.icon,
          rank: 20,
          type: 'quicklaunch',
          callback: function (app) {
            navigateWindow('/gamebot');
          },
          navigation: '/gamebot'
        }
      ];
    }
    if (type === 'admin-config') {
      if (this.app.BROWSER) {
        return null;
      }
      return {
        id: this.returnSlug(),
        name: 'GameBot',
        getConfig: () => this.adminGetConfig(),
        updateConfig: (data) => this.adminUpdateConfig(data)
      };
    }
    if (type === 'admin-sidebar') {
      if (!this.app.BROWSER) {
        return null;
      }
      return {
        id: this.returnSlug(),
        name: 'GameBot',
        render: () => {
          if (!this.admin_ui) {
            this.admin_ui = new GameBotAdmin(this.app, this);
          }
          this.admin_ui.render();
        }
      };
    }
    return super.respondTo(type);
  }

  gamebotOptions() {
    const saved = this.app.options?.gamebot;
    const options = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    const providers = options.providers && typeof options.providers === 'object' ? options.providers : {};
    const codex = providers.codex && typeof providers.codex === 'object' ? providers.codex : {};
    const timeout = Number(codex.timeout);
    return {
      provider: String(options.provider || 'codex').toLowerCase(),
      enabled: options.enabled === true,
      review: options.review !== false,
      expose: options.expose !== false,
      providers: {
        codex: {
          executable: String(codex.executable || 'codex'),
          model: String(codex.model || ''),
          timeout: Number.isSafeInteger(timeout) && timeout >= 1000 ? timeout : 120000
        }
      }
    };
  }

  availableProviders() {
    if (!this.server) {
      return ['manual'];
    }
    return this.server.availableProviders();
  }

  loadProvider() {
    if (!this.server) {
      this.provider = null;
      return;
    }
    this.server.loadProvider(this);
  }

  adminGetConfig() {
    const options = this.gamebotOptions();
    return {
      provider: options.provider,
      enabled: options.enabled,
      review: options.review,
      expose: options.expose,
      providers: this.availableProviders(),
      codex: options.providers.codex
    };
  }

  async adminUpdateConfig(data = {}) {
    if (data.action !== 'save-provider') {
      throw new Error('Unknown GameBot administration action.');
    }
    const provider = String(data.provider || 'codex').trim().toLowerCase();
    if (!this.availableProviders().includes(provider)) {
      throw new Error('Unknown inference provider.');
    }
    const executable = String(data.executable || 'codex').trim();
    if (!executable) {
      throw new Error('Codex executable is required.');
    }
    const model = String(data.model || '').trim();
    const timeout = Number(data.timeout);
    if (!Number.isSafeInteger(timeout) || timeout < 1000 || timeout > 3600000) {
      throw new Error('Timeout must be a whole number of milliseconds between 1000 and 3600000.');
    }
    const options = this.gamebotOptions();
    options.provider = provider;
    options.enabled = data.enabled === true || data.enabled === 'true';
    options.review = data.review === false || data.review === 'false' ? false : true;
    options.expose = !(data.expose === false || data.expose === 'false');
    options.providers.codex = { executable, model, timeout };
    this.app.options.gamebot = options;
    this.app.storage.saveOptions();
    this.loadProvider();
    return this.adminGetConfig();
  }

  returnServices() {
    if (this.app.BROWSER) {
      return [];
    }
    // The browser shows Ask only after this advertisement arrives. Codex stays
    // off until an administrator enables it, and Expose is the remote switch.
    if (this.gamebotOptions().enabled !== true || this.gamebotOptions().expose !== true) {
      return [];
    }
    if (!this.app.network?.createPeerService) {
      return [];
    }
    return [this.app.network.createPeerService(null, 'gamebot', 'GameBot Inference')];
  }

  peerKey(peer) {
    return peer?.publicKey || peer?.public_key || '';
  }

  async refreshInferencePeer() {
    if (!this.app.BROWSER || this._refreshing_inference) {
      return;
    }
    this._refreshing_inference = true;
    try {
      const peers = (await this.app.network?.getPeers?.()) || [];
      let key = '';
      for (const peer of peers) {
        const offered = typeof peer?.hasService === 'function' && peer.hasService('gamebot');
        if (offered && this.peerKey(peer)) {
          key = this.peerKey(peer);
          break;
        }
      }
      if (key === this.inference_peer) {
        this.game_screen?.context?.syncInfer?.();
        return;
      }
      this.inference_peer = key;
      this.game_screen?.context?.update?.();
    } catch (err) {
    } finally {
      this._refreshing_inference = false;
    }
  }

  async onPeerServiceUp(app, peer, service = {}) {
    if (!app.BROWSER || String(service?.service || '') !== 'gamebot') {
      return;
    }
    const key = this.peerKey(peer);
    if (!key) {
      await this.refreshInferencePeer();
      return;
    }
    this.inference_peer = key;
    this.game_screen?.context?.update?.();
  }

  onConnectionUnstable(app, publicKey) {
    if (!this.inference_peer || this.inference_peer !== publicKey) {
      return;
    }
    this.inference_peer = '';
    this.game_screen?.context?.update?.();
  }

  requestInference(peer, context) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      };
      const timer = setTimeout(() => {
        finish({ err: 'The inference request timed out' });
      }, 3600000);
      try {
        const send = this.app.network?.sendRequestAsTransaction;
        if (typeof send !== 'function') {
          finish({ err: 'The inference server is not connected' });
          return;
        }
        send.call(
          this.app.network,
          'gamebot inference',
          { context },
          (response) => {
            finish(response || { err: 'The inference request failed' });
          },
          peer,
          true
        );
      } catch (err) {
        finish({ err: err?.message || 'The inference request failed' });
      }
    });
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback = null) {
    if (tx == null) {
      return super.handlePeerTransaction(app, tx, peer, mycallback);
    }
    let message = null;
    try {
      message = tx.returnMessage();
    } catch (err) {
      return super.handlePeerTransaction(app, tx, peer, mycallback);
    }
    if (message?.request !== 'gamebot inference') {
      return super.handlePeerTransaction(app, tx, peer, mycallback);
    }
    if (app.BROWSER || this.gamebotOptions().expose !== true) {
      return 0;
    }
    const context = message.data?.context;
    if (this.gamebotOptions().enabled !== true || !this.provider || typeof this.provider.submit !== 'function') {
      if (mycallback) {
        mycallback({ err: 'The server has no inference provider selected' });
      }
      return 1;
    }
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      if (mycallback) {
        mycallback({ err: 'The inference request is not valid' });
      }
      return 1;
    }
    try {
      const text = await this.provider.submit(context);
      if (mycallback) {
        mycallback({ text });
      }
    } catch (err) {
      if (mycallback) {
        mycallback({ err: err?.message || 'The inference request failed' });
      }
    }
    return 1;
  }
}

module.exports = GameBot;
