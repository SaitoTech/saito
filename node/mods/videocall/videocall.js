const saito = require('../../lib/saito/saito');
const ModTemplate = require('../../lib/templates/modtemplate');
const CallLaunch = require('./lib/ui/splash');
const VideoCallFull = require('./lib/ui/videocall-full');
const VideoCallPopup = require('./lib/ui/videocall-popup');
const DialingInterface = require('./lib/ui/dialer');
const SaitoOverlay = require('../../lib/saito/ui/saito-overlay/saito-overlay');
const Streams = require('./lib/streams');
const Peers = require('./lib/peers');
const AppSettings = require('./lib/ui/settings');
const CallRecorder = require('./lib/call-recorder');
const CallDiagnostics = require('./lib/diagnostics');
const HomePage = require('./index');
const SaitoHeader = require('./../../lib/saito/ui/saito-header/saito-header');
const SwarmcastViewer = require('./lib/ui/swarmcast');
const { Swarmcasts } = require('./lib/swarmcast');
const YouTube = require('./lib/youtube');
const Twitter = require('./lib/twitter');
const {
  distributeCapture,
  hlsCaptureConstraints,
  requestDisplayMedia
} = require('./lib/broadcast-capture');

// A refresh rewrites the record heartbeat. A record older than this has been
// closed long enough that it must not start the call again.
const CALL_RECORD_MAX_AGE_MS = 6 * 60 * 60 * 1000;

function recordStale(record, now = Date.now(), maxAge = CALL_RECORD_MAX_AGE_MS) {
  if (!record || typeof record !== 'object') return false;
  const marks = [record.updated_at, record.created_at, record.heartbeat]
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (!marks.length) return true;
  return now - Math.max(...marks) > maxAge;
}

function sameRecovery(previous, next) {
  if (!previous || previous.publication_id !== next.publication_id) return false;
  return (
    JSON.stringify({
      call_id: previous.call_id || '',
      broadcaster: previous.broadcaster || '',
      show: previous.show || '',
      active_parent: previous.active_parent || '',
      former_children: previous.former_children || [],
      max_slots: previous.max_slots,
      link: previous.link || '',
      config: previous.config || null,
      owner: previous.owner || '',
      status: previous.status || ''
    }) ===
    JSON.stringify({
      call_id: next.call_id || '',
      broadcaster: next.broadcaster || '',
      show: next.show || '',
      active_parent: next.active_parent || '',
      former_children: next.former_children || [],
      max_slots: next.max_slots,
      link: next.link || '',
      config: next.config || null,
      owner: next.owner || '',
      status: next.status || ''
    })
  );
}

class Videocall extends ModTemplate {
  constructor(app) {
    super(app);
    this.app = app;
    this.appname = 'Saito Talk';
    this.name = 'Videocall';
    this.slug = 'videocall';

    this.description = 'P2P Video & Audio Connection Module';
    this.categories = 'Utilities Communications';
    this.status = 'prod';
    this.class = 'app';
    this.icon = 'fa-solid fa-mobile-screen-button';
    this.request_no_interrupts = true; // Don't let chat popup inset into /videocall
    this.isRelayConnected = false;

    //
    // short URLS
    //
    this.shortlinks_enabled = 1;

    this.screen_share = false;

    this.styles = ['/videocall/style.css', '/videocall/css/videocall-twitter.css'];

    this.peerManager = null;
    this.streams = null;
    this._peers = null;
    this._swarmcasts = null;
    this.diagnostics = new CallDiagnostics(app, this);
    this.youtube = new YouTube(this);
    this.twitter = new Twitter(this);
    this.youtube_relays = new Set();
    this.twitter_relays = new Set();
    this.dialer = new DialingInterface(app, this);

    this.layout = 'focus';

    this.have_joined_room = 0;
    this.broadcastLaunchInProgress = false;

    this.social = this.buildSocial({
      twitter: '@SaitoOfficial',
      title: '🟥 Saito Talk',
      url: '/videocall/',
      description: 'Peer to peer voice and video calling with no middleman',
      image: '/videocall/img/video-call-og.png'
    });

    app.connection.on('stun-connection-close', (peerId) => {
      if (this.swarmcast?.hasPeer?.(peerId)) return;
      if (this.swarmcastRoute && this.swarmcastView?.contact === peerId) {
        this.swarmcastView.interrupt();
        return;
      }
      if (this?.streams?.active) {
        this.disconnect(peerId, ' has no connection');
        salert('STUN connection failure. Try refreshing and reconnecting');
      }
    });

    app.connection.on('stun-connection-connected', () => {
      this.onPeerConnected();
    });
  }

  // A sender cap attempted before negotiation can be rejected. Reapply from
  // the current call membership once the peer is connected. One attempt per
  // event; a permanent rejection is not scheduled again until policy changes.
  get peers() {
    if (!this._peers) this._peers = new Peers(this);
    return this._peers;
  }

  get swarmcasts() {
    if (!this._swarmcasts) this._swarmcasts = new Swarmcasts(this);
    return this._swarmcasts;
  }

  onPeerConnected() {
    this.applyCameraProfile();
  }

  /**
   * rendered on:
   *  - /videocall
   *  - Saito-header menu
   *  - Saito-user-menu
   *  - game-menu options
   *
   */
  async initialize(app) {
    await super.initialize(app);
    this.loadYoutubeRelayOption();
    this.twitter?.loadTokens();

    if (app.BROWSER) {
      if (!this.app.options?.stun?.settings) {
        this.app.options.stun = {
          settings: { privacy: 'all' }
        };
      }

      if (this.app.options.stun.settings?.layout) {
        this.layout = this.app.options.stun.settings?.layout;
      }

      this.initializeMediaSettings();
      this.expireStaleCallRecords();
      this.restoreSwarmcast();
      this.swarmcastRoute = this.readSwarmcastRoute();

      if (!this.swarmcastRoute && app.browser.returnURLParameter('stun_video_chat')) {
        this.room_obj = JSON.parse(
          app.crypto.base64ToString(app.browser.returnURLParameter('stun_video_chat').replace(/ /g, '+'))
        );

        // JOIN THE ROOM
        if (!this.browser_active) {
          this.renderInto('.saito-overlay');
        }
      }

      try {
        this.peerManager = app.modules.returnFirstRespondTo('peer-manager');
      } catch (err) {
        console.error('SaitoTalk: Videocall unavailable without Stun module installed!');
      }

      if (!this.streams) {
        this.streams = new Streams(this.app, this);
      }
      this.restoreCall();
    }
  }

  destroy(app) {
    this.twitter?.shutdown();
    this.cancelRestoredPresentation();
    this.stopBroadcasts();
    this.swarmcastView?.destroy();
    this.swarmcastView = null;
    this.streams?.destroy();
    this.streams = null;
    super.destroy(app);
  }

  youtubeRelayEnabled() {
    return this.app?.options?.videocall?.youtube_relay_enabled !== false;
  }

  loadYoutubeRelayOption() {
    const saved = this.app?.options?.videocall?.youtube_relay_enabled;
    this.youtube_relay_enabled = saved !== false;
  }

  twitterRelayEnabled() {
    return this.app?.options?.videocall?.twitter_relay_enabled !== false;
  }

  saveTwitterRelayEnabled(enabled) {
    if (!this.app.options || typeof this.app.options !== 'object') this.app.options = {};
    if (!this.app.options.videocall || typeof this.app.options.videocall !== 'object') {
      this.app.options.videocall = {};
    }
    this.app.options.videocall.twitter_relay_enabled = enabled === true;
    this.app.storage?.saveOptions?.();
    return { twitter_relay_enabled: enabled === true };
  }

  saveYoutubeRelayEnabled(enabled) {
    if (!this.app.options || typeof this.app.options !== 'object') this.app.options = {};
    if (!this.app.options.videocall || typeof this.app.options.videocall !== 'object') {
      this.app.options.videocall = {};
    }
    this.app.options.videocall.youtube_relay_enabled = enabled === true;
    this.youtube_relay_enabled = enabled === true;
    this.app.storage?.saveOptions?.();
    return { youtube_relay_enabled: this.youtube_relay_enabled };
  }

  returnServices() {
    if (this.app.BROWSER) return [];
    const loaded = require('saito-js/lib/peer_service');
    const PeerService = loaded.default || loaded;
    const services = [];
    if (this.youtubeRelayEnabled()) {
      if (!this._youtubeRelayAdvertised) {
        this._youtubeRelayAdvertised = true;
        console.info('[Videocall:YouTube]', 'relay service advertised');
      }
      services.push(new PeerService(null, 'videocall-youtube-hls-relay'));
    }
    if (this.twitterRelayEnabled()) {
      if (!this._twitterRelayAdvertised) {
        this._twitterRelayAdvertised = true;
        console.info('[Videocall:Twitter]', 'relay service advertised');
      }
      services.push(new PeerService(null, 'videocall-twitter-hls-relay'));
    }
    return services;
  }

  rememberStreamingPeer(kind, publickey) {
    if (!publickey) return;
    if (kind === 'youtube') {
      if (!this.youtube_relays) this.youtube_relays = new Set();
      this.youtube_relays.add(publickey);
      return;
    }
    if (!this.twitter_relays) this.twitter_relays = new Set();
    this.twitter_relays.add(publickey);
  }

  promoteStreamingPeer(kind) {
    const peers = kind === 'youtube' ? this.youtube_relays : this.twitter_relays;
    const next = peers?.values?.().next?.().value;
    if (!next) return;
    if (kind === 'youtube') {
      if (!this.youtube?.relayPublicKey) this.youtube?.noteRelay(next);
      return;
    }
    if (!this.twitter?.relay_publickey) this.twitter?.noteRelay(next);
  }

  streamingAvailability() {
    return {
      youtube: (this.youtube_relays?.size || 0) > 0,
      twitter: (this.twitter_relays?.size || 0) > 0
    };
  }

  streamingLinkLabel() {
    const available = this.streamingAvailability();
    if (available.youtube && available.twitter) return 'Or stream via YouTube / Twitter';
    if (available.youtube) return 'Or stream via YouTube';
    if (available.twitter) return 'Or stream via Twitter';
    return '';
  }

  refreshStreamingChoice() {
    this.swarmcast_setup?.refreshStreamLink?.();
    this.streaming_destination?.refresh?.();
  }

  async onPeerServiceUp(app, peer, service) {
    const twitter_service = service?.service === 'videocall-twitter-hls' || service?.service === 'videocall-twitter-hls-relay';
    if (service?.service === 'videocall-youtube-hls-relay') {
      if (app.BROWSER == 1) {
        this.rememberStreamingPeer('youtube', peer?.publicKey);
        this.youtube?.noteRelay(peer?.publicKey);
        this.refreshStreamingChoice();
      }
      return;
    }
    if (twitter_service) {
      if (app.BROWSER == 1) {
        this.rememberStreamingPeer('twitter', peer?.publicKey);
        this.twitter?.noteRelay(peer?.publicKey);
        this.refreshStreamingChoice();
      }
      return;
    }
    if (app.BROWSER !== 1) {
      return;
    }
    if (service.service === 'relay') {
      this.isRelayConnected = true;
      this.swarmcastView?.noteRelay?.();
      await this.reconnectRestoredCall();
    }
  }

  onConnectionUnstable(app, publicKey) {
    this.youtube_relays?.delete(publicKey);
    this.twitter_relays?.delete(publicKey);
    this.youtube?.forgetRelay(publicKey);
    this.twitter?.forgetRelay(publicKey);
    this.promoteStreamingPeer('youtube');
    this.promoteStreamingPeer('twitter');
    this.refreshStreamingChoice();
  }

  async render() {
    if (this.browser_active) {
      this.header = new SaitoHeader(this.app, this);
      await this.header.initialize(this.app);
      this.addComponent(this.header);
      if (this.swarmcastRoute) {
        this.swarmcastView = new SwarmcastViewer(this.app, this, this.swarmcastRoute);
        this.addComponent(this.swarmcastView);
        await super.render();
        return;
      }
      if (!this.streams?.active) {
        this.addComponent(new CallLaunch(this.app, this, 'body'));
      }
      await super.render();
      this.app.connection.emit('videocall-opened');
    }
  }

  async renderInto(qs) {
    if (qs == '.saito-overlay') {
      if (!this.renderIntos[qs]) {
        this.renderIntos[qs] = [];
        this.renderIntos[qs].push(new CallLaunch(this.app, this, qs));
      }
      this.attachStyleSheets();
      this.renderIntos[qs].forEach((comp) => {
        comp.render();
      });
      this.app.connection.emit('videocall-opened');
    }
  }

  registerLauncher(launcher) {
    if (!this.launchers) this.launchers = [];
    this.launchers.push(launcher);
  }

  closeLaunchers(rerender = false) {
    for (const launcher of this.launchers || []) {
      launcher.closePreview(rerender);
    }
  }

  initializeCallInterface(settings) {
    if (this.CallInterface) {
      console.warn('TALK: Already instatiated a video/audio call manager');
      return;
    }

    if (!this.streams) {
      console.debug('TALK: Instantiate StreamManager');
      this.streams = new Streams(this.app, this, settings);
    } else {
      this.streams.parseSettings(settings);
    }
    this.streams.attach();
    this.streams.active = true;

    console.debug('TALK [initializeCallInterface]: UI settings ', settings);
    this.activePresentation = this.callPresentation(settings);
    this.saveCallToKeychain();
    this.persistBroadcastState();

    // A restored call mounts after saito-render-complete. The game page
    // replaces document.body during render, and an earlier tile is discarded.
    if (this.deferCallInterface) {
      this.pendingInterface = settings;
      return;
    }
    this.mountCallInterface(settings);
  }

  mountCallInterface(settings) {
    if (this.CallInterface) return;

    // browser_active is 1 only when this page was loaded as /videocall.
    // The landing screen can pass presentation and that choice wins.
    // room_obj.ui remains video versus voice and is not a presentation choice.
    const presentation = this.callPresentation(settings);
    this.standalonePresentation = presentation === 'standalone';
    if (!this.browser_active) {
      this.attachStyleSheets();
    }
    this.recorder = new CallRecorder(this);
    this.CallInterface = presentation === 'embedded'
      ? new VideoCallPopup(this.app, this, settings?.container)
      : new VideoCallFull(this.app, this, true);

    if (presentation === 'standalone' && !document.querySelector('#stun-chatbox')) {
      this.CallInterface.render(this.streams?.videoEnabled !== false, this.streams?.audioEnabled !== false);
    }
    for (const entry of this.streams?.list?.({ session: 'call' }) || []) {
      this.CallInterface.showEntry?.(entry);
    }
  }

  // Embedded is the floating interface. Standalone is the full-screen interface.
  // An explicit landing-screen choice wins over the host application context.
  callPresentation(settings) {
    if (settings?.presentation === 'embedded' || settings?.presentation === 'standalone') {
      return settings.presentation;
    }
    return this.savedPresentation();
  }

  savedPresentation() {
    const value = this.app?.options?.videocall?.presentation;
    if (value === 'embedded' || value === 'standalone') return value;
    return this.browser_active ? 'standalone' : 'embedded';
  }

  // Restore the interface that was actually on screen. A landing-screen
  // preference from /videocall must not replace an in-game call.
  sessionPresentation(session) {
    if (session?.presentation === 'embedded' || session?.presentation === 'standalone') {
      return session.presentation;
    }
    return this.browser_active ? 'standalone' : 'embedded';
  }

  savePresentation(presentation) {
    if (presentation !== 'embedded' && presentation !== 'standalone') return;
    const app = this.app;
    if (!app) return;
    if (!app.options || typeof app.options !== 'object') app.options = {};
    if (!app.options.videocall || typeof app.options.videocall !== 'object') app.options.videocall = {};
    if (app.options.videocall.presentation === presentation) return;
    app.options.videocall.presentation = presentation;
    app.storage?.saveOptions?.();
  }

  resetCall() {
    console.log('Reset Stun');
    this.cancelRestoredPresentation();
    this.recorder?.close();
    this.recorder = null;
    this.stopBroadcasts();
    this.room_obj = null;
    this.expected_peers = null;
    this.standalonePresentation = false;
    this.activePresentation = null;
    if (this.CallInterface) {
      this.CallInterface.destroy();
      this.CallInterface = null;
    }

    this.streams?.releaseCall?.();
    this.have_joined_room = 0;
    this.local_media_ready = null;
    this.call_reconnect = false;
    this.playback_allowed = false;

    this.app.storage.saveOptions();
    this.diagnostics?.stop();

    const menu =
      typeof document !== 'undefined' && document.getElementById('start-group-video-chat');
    if (menu) {
      menu.classList.remove('disable-menu');
      menu.innerHTML = 'Start Call';
    }
  }

  receiveInGameCall(room_obj) {
    this.room_obj = room_obj;
    this.dialer.render('', false);
  }

  beginGameCall() {
    this.gameModule?.sendMetaMessage('CALL', this.room_obj);
    this.initializeCallInterface({
      ui: this.room_obj.ui,
      audio: true,
      video: this.room_obj.ui == 'video'
    });
    this.streams?.start();
  }

  hasLiveLocalMedia() {
    const stream = this.streams?.localStream;
    if (!stream) return false;
    const tracks = stream.getTracks?.() || [];
    return tracks.some((track) => track.readyState !== 'ended');
  }

  callIsEstablished() {
    return Boolean(
      this.room_obj?.call_id &&
        this.streams?.active === true &&
        this.CallInterface &&
        this.hasLiveLocalMedia()
    );
  }

  callIsStarting() {
    if (this.callIsEstablished()) return false;
    return Boolean(this.room_obj?.call_id || this.streams?.active || this.CallInterface);
  }

  async waitForCallReady(timeoutMs = 15000) {
    if (this.local_media_ready) {
      await this.local_media_ready;
    }

    const started = Date.now();
    while (!this.callIsEstablished()) {
      if (!this.callIsStarting()) {
        throw new Error('The video call ended before broadcasting could start');
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error('The video call is not ready to broadcast');
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  async startLocalEmbeddedCall() {
    if (!this.room_obj?.call_id) {
      this.createRoom();
    }
    if (this.room_obj) {
      this.room_obj.ui = 'video';
    }

    this.initializeCallInterface({
      ui: 'video',
      audio: true,
      video: true,
      presentation: 'embedded'
    });

    this.local_media_ready = Promise.resolve(this.streams?.start?.());
    await this.local_media_ready;
  }

  async startGameStream() {
    if (this.broadcastLaunchInProgress) return;
    this.broadcastLaunchInProgress = true;
    let startedLocalCall = false;

    try {
      if (this.callIsEstablished()) {
        this.showSwarmcast();
        return;
      }

      if (this.callIsStarting()) {
        await this.waitForCallReady();
      } else {
        startedLocalCall = true;
        await this.startLocalEmbeddedCall();
      }

      if (!this.callIsEstablished()) {
        throw new Error('The video call is not ready to broadcast');
      }

      this.showSwarmcast();
    } catch (err) {
      console.error(err);
      if (typeof salert === 'function') {
        salert(err?.message || 'Streaming could not be started');
      }
      if (startedLocalCall) {
        this.resetCall();
      }
    } finally {
      this.broadcastLaunchInProgress = false;
    }
  }

  respondTo(type, obj) {
    if (type === 'admin-config') {
      if (this.app.BROWSER) return null;
      return {
        id: this.returnSlug(),
        name: this.name,
        getConfig: async () => ({
          youtube_relay_enabled: this.youtubeRelayEnabled(),
          twitter_relay_enabled: this.twitterRelayEnabled()
        }),
        updateConfig: async (config = {}) => {
          if (config.action === 'set-youtube-relay') {
            return this.saveYoutubeRelayEnabled(config.youtube_relay_enabled === true);
          }
          if (config.action === 'set-twitter-relay') {
            return this.saveTwitterRelayEnabled(config.twitter_relay_enabled === true);
          }
          throw new Error('Unsupported Videocall configuration action.');
        }
      };
    }

    if (type === 'admin-sidebar') {
      if (!this.app.BROWSER) return null;
      return {
        id: this.returnSlug(),
        name: 'Videocall',
        render: () => {
          if (!this.admin_ui) {
            const VideocallAdmin = require('./lib/admin/videocall-admin');
            this.admin_ui = new VideocallAdmin(this.app, this);
          }
          this.admin_ui.render();
        }
      };
    }

    let call_self = this;

    let app = this.app;
    if (type === 'user-menu') {
      //Don't provide a calling hook if in the video call app!
      // if (call_self.browser_active) {
      // 	return null;
      // }
      if (obj?.publicKey !== this.publicKey && this.streams?.active === true) {
        return [
          {
            text: 'Kick User From Call',
            icon: 'fa-solid fa-user-slash',
            callback: async (app, public_key) => {
              console.info('TALK: kicking user: ', public_key);
              this.CallInterface?.participantKicked?.(public_key);
              await this.sendKickTransaction(public_key);
              this.disconnect(public_key, 'was kicked out of the call');
            }
          }
        ];
      } else {
        if (obj?.publicKey !== this.publicKey) {
          this.attachStyleSheets();
          return [
            {
              text: 'Video/Audio Call',
              icon: 'fas fa-video',
              callback: function (app, public_key) {
                if (call_self?.room_obj) {
                  salert('Already in or establishing a call');
                  console.debug('SaitoTalk: ', call_self.room_obj);
                } else {
                  call_self.dialer.establishStunCallWithPeers([public_key]);
                }
              }
            }
          ];
        }
      }
    }

    if (type === 'saito-header') {
      if (!this.browser_active && !this.app.modules.returnActiveModule()?.disable_talk) {
        this.attachStyleSheets();

        return [
          {
            text: 'Saito Talk',
            icon: this.icon,
            type: 'quicklaunch',
            callback: function (app, id) {
              call_self.renderInto('.saito-overlay');
            },
            navigation: '/videocall'
          }
        ];
      }
    }

    //
    //Game-Menu passes the game_mod as the obj, so we can test if we even want to add the option
    //
    if (type == 'game-menu') {
      this.attachStyleSheets();

      if (!this.gameMenuListening) {
        this.gameMenuListening = true;
        this.app.connection.on('videocall-call-started', () => {
          document.getElementById('start-group-video-chat')?.classList.add('disable-menu');
        });
      }

      const submenus = [
        {
          parent: 'game-game',
          text: 'Stream',
          id: 'game-stream',
          class: 'game-stream',
          callback: function (app, game_mod) {
            game_mod.menu.hideSubMenus();
            call_self.startGameStream();
          }
        }
      ];

      if (obj?.game?.players?.length > 1) {
        submenus.push({
          parent: 'game-social',
          text: 'Start Call',
          id: 'start-group-video-chat',
          class: 'start-group-video-chat',
          callback: function (app, game_mod) {
            call_self.gameModule = game_mod;

            //Start Call
            game_mod.menu.hideSubMenus();

            if (game_mod?.room_obj && !call_self.room_obj) {
              call_self.room_obj = Object.assign({}, game_mod.room_obj);
            }

            if (call_self?.room_obj) {
              if (call_self.streams?.active) {
                salert('Already in or establishing a call');
                console.debug('SaitoTalk: ', call_self.room_obj);
              } else {
                call_self.initializeCallInterface({
                  ui: call_self.room_obj.ui,
                  audio: true,
                  video: call_self.room_obj.ui == 'video'
                });
                call_self.streams?.start();
              }
            } else {
              call_self.dialer.establishStunCallWithPeers(/*[...game_mod.game.players]*/);
            }
          }
        });

        return {
          id: 'game-social',
          text: 'Chat',
          submenus
        };
      }

      return {
        id: 'game-game',
        text: 'Game',
        submenus
      };
    }

    if (type === 'saito-link') {
      const urlParams = new URL(obj?.link).searchParams;
      const entries = urlParams.entries();
      for (const pair of entries) {
        if (pair[0] == 'stun_video_chat') {
          return {
            processLink: (link) => {
              this.room_obj = JSON.parse(this.app.crypto.base64ToString(pair[1].replace(/ /g, '+')));
              this.renderInto('.saito-overlay');
            }
          };
        }
      }
    }

    if (type === 'chat-actions') {
      if (obj?.publicKey) {
        if (obj.publicKey !== this.publicKey) {
          this.attachStyleSheets();
          return [
            {
              text: 'Video/Audio Call',
              icon: 'fas fa-phone',
              callback: function (app, id) {
                if (call_self?.room_obj) {
                  salert('Already in or establishing a call');
                  console.debug('SaitoTalk: ', call_self.room_obj);
                } else {
                  call_self.dialer.establishStunCallWithPeers([obj.publicKey]);
                }
              }
            }
          ];
        }
      }
    }

    if (type === 'record-actions' && this.recorder) {
      return {
        text: 'Record',
        icon: 'fa-solid fa-record-vinyl',
        hook: 'record-control record-container',
        callback: () => this.recorder.toggle(),
        event: (id) => this.recorder.bind(document.getElementById(id))
      };
    }

    if (type === 'call-actions') {
      return [
        {
          text: 'Swarmcast',
          icon: 'fa-solid fa-tower-broadcast',
          hook: 'swarmcast onair',
          prepend: true,
          callback: function () {
            call_self.showSwarmcast();
          },
          event: function (id) {
            call_self.broadcastControlId = id;
            call_self.setBroadcasting();
          }
        },
        {
          text: 'Present',
          icon: 'fa-solid fa-display',
          hook: 'screen_share onair',
          prepend: true,
          callback: function (app) {
            //
            // screen_share === true when we present; a public key when a peer does
            //
            if (call_self.screen_share && call_self.screen_share !== true) {
              siteMessage(
                `${call_self.app.keychain.returnUsername(call_self.screen_share)} is presenting`,
                2000
              );
              return;
            }
            if (call_self.screen_share) {
              call_self.streams?.stopShareScreen();
            } else {
              call_self.streams?.beginShareScreen();
            }
          },
          event: function (id) {
            if (call_self.CallInterface) call_self.CallInterface.presentControlId = id;
          }
        },
        {
          text: 'Settings',
          icon: 'fa-solid fa-cog',
          prepend: true,
          callback: function () {
            call_self.CallInterface?.showSettings?.();
          }
        }
      ];
    }

    if (type === 'media-request') {
      if (this?.streams?.active) {
        return {
          localStream: this.streams.localStream,
          remoteStreams: this.streams.remoteStreams
        };
      } else {
        return null;
      }
    }

    return super.respondTo(type, obj);
  }

  hasSettings() {
    return true;
  }

  loadSettings(container = null) {
    let as = new AppSettings(this.app, this, container);
    as.render();
  }

  onConfirmation(blk, tx, conf) {
    if (tx == null) {
      return;
    }

    let message = tx.returnMessage();

    if (Number(conf) == 0) {
      if (message.module === 'Videocall') {
        if (this.app.BROWSER === 1) {
          let from = tx.from[0].publicKey;

          if (this.hasSeenTransaction(tx, blk)) return;

          if (!this.have_joined_room || tx.timestamp + 3000 < this.have_joined_room) {
            console.log(
              'STUN/TX Ignore (on chain) txs from before I joined the call',
              new Date(tx.timestamp).toTimeString(),
              new Date(this.have_joined_room).toTimeString()
            );
            return;
          }

          if (!tx.isFrom(this.publicKey)) {
            if (message.request === 'call-recording') this.recorder?.receive(tx);
            //Someone joined call room
            if (message.request === 'call-list-request') {
              console.info('TALK: [callListRequest -- onConfirmation] from ', from);

              this.receiveCallListRequestTransaction(this.app, tx);
            }
            //Someone in the room responds
            if (message.request === 'call-list-response') {
              console.info('TALK: [callListResponse -- onConfirmation] from ', from);
              this.receiveCallListResponseTransaction(this.app, tx);
            }
          }
        }
      }
    }
  }

  async handlePeerTransaction(app, tx = null, peer, mycallback) {
    if (tx == null) {
      return;
    }
    let txmsg = tx.returnMessage();

    if (this.app.BROWSER != 1 && txmsg?.request === 'videocall-youtube-hls-relay') {
      return this.youtube.receiveRelay(txmsg, peer, mycallback);
    }
    if (this.app.BROWSER != 1 && txmsg?.request === 'videocall-twitter-open') {
      return this.twitter.receiveOpen(txmsg, peer, mycallback);
    }
    if (this.app.BROWSER != 1 && txmsg?.request === 'videocall-twitter-segment') {
      return this.twitter.receiveSegment(txmsg, peer, mycallback);
    }
    if (this.app.BROWSER != 1 && txmsg?.request === 'videocall-twitter-playlist') {
      return this.twitter.receivePlaylist(txmsg, peer, mycallback);
    }
    if (this.app.BROWSER != 1 && txmsg?.request === 'videocall-twitter-close') {
      return this.twitter.receiveClose(txmsg, peer, mycallback);
    }

    if (this.app.BROWSER === 1) {
      if (tx.isTo(this.publicKey) && !tx.isFrom(this.publicKey)) {
        //
        // These messages are sent exclusively through Relay -- so unsigned
        // and not belonging to a module
        //
        if (txmsg.request?.includes('stun-connection')) {
          console.debug('TALK [HPT]: Stun-connection', txmsg.data);
          this.dialer.receiveStunCallMessageFromPeers(tx);
          return;
        }

        if (
          txmsg.module == 'Videocall' &&
          String(txmsg.request || '').startsWith('video-call-swarmcast-')
        ) {
          if (this.hasSeenTransaction(tx)) return;
          await this.handleSwarmcastMessage(tx, txmsg);
          return;
        }

        if (txmsg.module == 'Videocall' || txmsg.module == 'Stun') {
          if (!this.have_joined_room || tx.timestamp + 3000 < this.have_joined_room) {
            console.log(
              'STUN/TX Ignore (HPT) txs from before I joined the call (will wait for onchain...)',
              new Date(tx.timestamp).toTimeString(),
              new Date(this.have_joined_room).toTimeString()
            );
            console.log(txmsg);
            return;
          }

          if (this.hasSeenTransaction(tx)) return;

          // Allow processing from outside of room
          //
          let from = tx.from[0].publicKey;
          if (txmsg.request === 'call-list-request') {
            console.info('TALK: [callListRequest -- handlePeerTransaction] from ', from);

            this.receiveCallListRequestTransaction(this.app, tx);
            return;
          }

          // Only respond if this is a pertinent call
          if (
            !this?.room_obj?.call_id ||
            this.room_obj.call_id !== txmsg.call_id /*|| !this.streams*/
          ) {
            return;
          }

          if (txmsg.request !== 'call-list-response') {
            this.diagnostics?.record(from, `Received: ${txmsg.request}`);
          }
          console.debug('TALK [HPT]: ' + txmsg.request);

          if (txmsg.request === 'call-list-response') {
            console.info('TALK: [callListResponse -- HPT] from ', from);
            this.receiveCallListResponseTransaction(this.app, tx);
            return;
          }

          if (txmsg.request === 'call-recording') {
            this.recorder?.receive(tx);
            return;
          }

          if (txmsg.request === 'peer-joined') {
            let from = tx.from[0].publicKey;

            console.debug('TALK [peer-joined]: ' + from);
            //Check if we have a broken stun connection
            /*if (!this.peerManager.hasConnection(from, true)) {
							console.info('TALK [peer-joined]: reset stun peer connection for new join ', from);
							this.peerManager.removePeerConnection(from);
						}*/

            this.streams?.ensureRemote?.(from);

            // A refreshed peer has a new connection. The previous one still
            // looks connected here, and it cannot accept the new media offer.
            const existing = this.peerManager?.peers?.get(from);
            if (existing && ['connected', 'disconnected', 'failed'].includes(existing.connectionState)) {
              this.peerManager.removePeerConnection(from);
            }

            if (!this.room_obj.call_peers.includes(from)) {
              this.room_obj.call_peers.push(from);
              this.CallInterface?.updateRoomLink?.();
            }

            this.recorder?.peerJoined(from);
            //Limbo Hook
            this.app.connection.emit('videocall-peer-joined', from);

            this.peers.connect(from, { role: 'offer', onReady: false });
            this.applyCameraProfile();

            return;
          }

          if (txmsg.request === 'peer-left') {
            if (!tx.isFrom(this.publicKey)) {
              this.disconnect(tx.from[0].publicKey);
            }
          }

          if (txmsg.request === 'peer-kicked') {
            this.streams?.leaveCall();
            siteMessage(
              `${this.app.keychain.returnUsername(tx.from[0].publicKey)} kicked you out of the call`
            );
          }

          if (txmsg.request === 'peer-kick-broadcast') {
            const kicked = txmsg.data?.kicked_peer;
            if (kicked) {
              this.disconnect(kicked, 'was kicked out of the call');
            }
          }

          const peerMediaEvent = {
            'toggle-audio': 'videocall-peer-audio-changed',
            'toggle-video': 'videocall-peer-video-changed'
          }[txmsg.request];
          if (peerMediaEvent) {
            this.app.connection.emit(peerMediaEvent, txmsg.data);
          }

          if (
            txmsg.request === 'toggle-transcription' &&
            this.streams?.active &&
            this.room_obj.call_peers.includes(from) &&
            typeof txmsg.data?.enabled === 'boolean'
          ) {
            this.streams.updateTranscriptionStatus(from, txmsg.data.enabled);
          }

          if (txmsg.request === 'screen-share-start') {
            if (this.screen_share !== tx.from[0].publicKey) {
              this.screen_share = tx.from[0].publicKey;
              this.streams?.noteDisplay?.(tx.from[0].publicKey);
              this.CallInterface?.setPresenting?.(true, tx.from[0].publicKey);
              siteMessage(
                `${this.app.keychain.returnUsername(tx.from[0].publicKey)} started presenting`,
                2500
              );
            }
          }

          if (txmsg.request === 'screen-share-stop') {
            this.streams?.clearDisplay?.();
            this.CallInterface?.switchLayout?.(
              this.app.options.stun.settings?.layout || this.layout
            );

            this.screen_share = null;
            this.CallInterface?.setPresenting?.(false);
          }

          // Peer sharing connection state with people in the call...
          if (txmsg.request === 'broadcast-call-list') {
            this.receiveBroadcastListTransaction(this.app, tx);
          }
        }
      }
    }

    return super.handlePeerTransaction(app, tx, peer, mycallback);
  }

  disconnect(peer, msg = 'left the meeting') {
    if (!peer) return;

    this.recorder?.peerLeft(peer);
    const members = this.room_obj?.call_peers;
    let departed = false;
    if (Array.isArray(members)) {
      const index = members.indexOf(peer);
      if (index !== -1) {
        members.splice(index, 1);
        departed = true;
        setTimeout(() => {
          this.CallInterface?.updateRoomLink?.();
          //wait to update because peer might come right back
        }, 300000);
      }
    }

    // Stun also removes on peer-left. Removing again is a no-op.
    this.peerManager?.removePeerConnection?.(peer);

    // Remote presentation only. Local display tracks stay with StreamManager.
    if (this.screen_share === peer) {
      this.screen_share = null;
      this.streams?.clearDisplay?.();
      this.CallInterface?.setPresenting?.(false);
      departed = true;
    }

    if (!departed) return;

    this.applyCameraProfile();
    this.streams?.removePeer?.(peer, msg);
  }

  // A convenience function to send metadata through the stun channel (if established) or over relay otherwise
  // but
  async sendOffChainMessage(request, data) {
    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee();

    for (let peer of this.room_obj.call_peers) {
      if (peer != this.publicKey) {
        newtx.addTo(peer);
      }
    }

    newtx.msg = {
      module: 'Videocall',
      request,
      call_id: this.room_obj.call_id,
      data
    };

    await newtx.sign();

    this.app.connection.emit('relay-transaction', newtx);
  }

  async sendCallEntryTransaction() {
    if (!this.room_obj) {
      console.error('TALK: No room object');
      return;
    }

    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(
      this.room_obj.call_id
    );

    if (this.room_obj?.host_public_key) {
      newtx.addTo(this.room_obj.host_public_key);
    }

    this.diagnostics?.record('local', 'Requesting participant list from room / host');

    // Fallback for saved calls when blocks aren't forming correctly
    let event = this.app.keychain.returnKey(this.room_obj.call_id, true);
    if (event?.profile?.participants) {
      for (let participant of event.profile.participants) {
        newtx.addTo(participant);
      }
    }

    newtx.msg.module = 'Videocall';
    newtx.msg.request = 'call-list-request';
    newtx.msg.call_id = this.room_obj.call_id;

    await newtx.sign();

    console.info(
      'TALK: Sending call entry: ',
      newtx.msg,
      event,
      this.room_obj,
      new Date(newtx.timestamp).toTimeString()
    );

    this.have_joined_room = newtx.timestamp;

    this.app.connection.emit('relay-transaction', newtx);
    this.app.network.propagateTransaction(newtx);
    this.addCallParticipant(this.room_obj.call_id, this.publicKey);
  }

  async receiveCallListRequestTransaction(app, tx) {
    let txmsg = tx.returnMessage();

    let from = tx.from[0].publicKey;

    //Update calendar event
    this.addCallParticipant(txmsg.call_id, from);

    console.log('TALK [receiveCallListRequest]: ', from);

    //We are getting a tx for the call we are in
    if (this?.room_obj?.call_id === txmsg.call_id) {
      this.diagnostics?.record(from, 'Received: call-list-request');
      let call_list = [];

      if (this.room_obj.call_peers) {
        this.room_obj.call_peers.forEach((key) => {
          if (!call_list.includes(key)) {
            call_list.push(key);
          }
        });
      }

      if (!call_list.includes(this.publicKey)) {
        call_list.push(this.publicKey);
      }

      this.CallInterface?.updateRoomLink?.();

      if (!tx.isFrom(this.publicKey)) {
        setTimeout(
          () => {
            console.log('Send response');
            this.sendCallListResponseTransaction(from, call_list);
          },
          250 + Math.max(0, tx.timestamp - Date.now())
        );
      }

      return;
    }

    // Process if we saved event but are not in the call!
    let event = this.app.keychain.returnKey(txmsg.call_id, true);

    if (event && !event.ended) {
      console.info('TALK EVENT!!!', event);
      // I am in a different call
      if (this.room_obj?.call_id) {
        siteMessage(`${this.app.keychain.returnUsername(from)} joined ${event.identifier}`);
      } else {
        let c = await sconfirm(
          `${this.app.keychain.returnUsername(from)} ready for ${event.identifier}, join now?`
        );
        if (c) {
          if (event?.link) {
            let processed = false;
            this.app.modules
              .getRespondTos('saito-link', { link: event.link })
              .forEach((modResponse) => {
                processed = true;
                modResponse.processLink(event.link);
              });

            if (!processed) {
              navigateWindow(event.link);
            }
          } else {
            salert('No saved link');
          }
        }
      }
    }
  }

  async sendCallListResponseTransaction(public_key, call_list) {
    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(public_key);

    newtx.msg = {
      module: 'Videocall',
      request: 'call-list-response',
      call_list,
      public_key,
      call_id: this.room_obj.call_id
    };

    await newtx.sign();

    console.debug('TALK: send callListResponse: to ' + public_key, call_list);

    this.app.connection.emit('relay-transaction', newtx);
    this.app.network.propagateTransaction(newtx);
  }

  receiveCallListResponseTransaction(app, tx) {
    let txmsg = tx.returnMessage();

    if (txmsg.public_key !== this.publicKey) {
      console.warn(`TALK received callListResponse for ${txmsg.public_key}`);
    }

    this.diagnostics?.record(tx.from[0].publicKey, 'Received: call-list-response');
    let call_list = txmsg.call_list;
    // remove my own key
    call_list = call_list.filter((key) => this.publicKey !== key);

    //
    // Create a connection with everyone
    //
    console.debug(
      'TALK [callListResponse]: My peer list: ',
      this.room_obj.call_peers,
      'Received list: ',
      call_list
    );

    for (let peer of call_list) {
      // update keychain
      this.addCallParticipant(txmsg.call_id, peer);
      if (peer !== this.publicKey) {
        if (!this.room_obj?.call_peers.includes(peer)) {
          this.room_obj?.call_peers.push(peer);
          console.debug('TALK [callListResponse]: add peer to room obj');
        }

        // A pre-existing Saito data channel still needs the call join message
        // and the media-attachment event supplied by createPeerConnection.
        const pc = this.peerManager.peers.get(peer);
        const localTracks = this.streams?.localStream?.getTracks() || [];
        const hasCallMedia = pc?.getSenders().some((sender) => localTracks.includes(sender.track));
        if (!this.peerManager.hasConnection(peer, true) || !hasCallMedia) {
          console.debug('TALK [callListResponse]: create connection with ', peer);
          this.peers.connect(peer, {
            role: 'offer',
            onReady: (peerId) => {
              console.debug('TALK [callListResponse]: ready for STUN connection with ' + peerId);
              this.sendCallJoinTransaction(peerId);
            }
          });
        } else {
          console.debug('TALK [callListResponse]: DONT create connection with ', peer);
        }
      }
    }

    this.CallInterface?.updateRoomLink?.();
    this.applyCameraProfile();
    this.persistBroadcastState();
    this.app.storage.saveOptions();
  }

  //
  // Videocall and stun both need a join connection, but we need videocall to process first so that the
  // key is added to the white list and the stun connection can be treated as a call entry (as opposed to
  // someone else establising a stun connection for other purposes)
  //
  async sendCallJoinTransaction(publicKey) {
    this.diagnostics?.record(publicKey, 'Preparing call join message');
    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(publicKey);

    newtx.msg = {
      module: 'Videocall',
      request: 'peer-joined',
      call_id: this.room_obj.call_id
    };

    await newtx.sign();

    console.debug('TALK [sendCallJoinTransaction]: kicking of stun protocol');

    this.app.connection.emit('relay-transaction', newtx);
    this.app.network.propagateTransaction(newtx);

    this.streams?.ensureRemote?.(publicKey);
  }

  async sendCallDisconnectTransaction() {
    if (!this?.room_obj) {
      console.error('TALK [callDisconnect]: No room object!');
      return;
    }

    console.info('TALK [callDisconnect] (hang up):', this.room_obj);

    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee();

    for (let peer of this.room_obj.call_peers) {
      if (peer != this.publicKey) {
        newtx.addTo(peer);
      }
    }

    newtx.msg = {
      module: 'Stun',
      request: 'peer-left',
      call_id: this.room_obj.call_id
    };

    await newtx.sign();

    this.app.connection.emit('relay-transaction', newtx);

    //
    // Allow us to use stun connection to send tx before disconnecting!
    //
    for (let peer of this.room_obj.call_peers) {
      if (peer != this.publicKey) {
        //Disconnect stun on our end
        // the send tx will tell (former) peers to do the same
        this.peerManager.removePeerConnection(peer);
      }
    }
  }
  async sendKickTransaction(peer) {
    if (!this?.room_obj) {
      console.error('TALK [sendKick]: No room object!');
      return;
    }

    console.debug('TALK: Send kick message:', this.room_obj, peer);

    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee(peer);

    newtx.msg = {
      module: 'Stun',
      request: 'peer-kicked',
      call_id: this.room_obj.call_id
    };

    await newtx.sign();

    this.app.connection.emit('relay-transaction', newtx);

    //
    // Allow us to use stun connection to send tx before disconnecting!
    //
    this.peerManager.removePeerConnection(peer);
    this.sendKickBroadcastMessageTransaction(peer);
  }

  async sendKickBroadcastMessageTransaction(peer_id) {
    if (!this?.room_obj) {
      console.error('TALK [sendKickBroadcast]: No room object!');
      return;
    }

    let newtx = await this.app.wallet.createUnsignedTransactionWithDefaultFee();

    for (let peer of this.room_obj.call_peers) {
      if (peer != this.publicKey && peer !== peer_id) {
        newtx.addTo(peer);
      }
    }

    newtx.msg = {
      module: 'Stun',
      request: 'peer-kick-broadcast',
      data: {
        kicked_peer: peer_id
      },
      call_id: this.room_obj.call_id
    };

    console.debug('TALK [sendKickBroadcast]:', this.room_obj, newtx.msg);

    await newtx.sign();

    this.app.connection.emit('relay-transaction', newtx);
  }

  async receiveBroadcastListTransaction(app, tx) {
    const txmsg = tx.returnMessage();
    let sender = tx.from[0].publicKey;

    // Need code here to process keys that aren't otherwise in our call list
    // retrigger stun connections

    let call_list = [];

    for (let peer in txmsg.data) {
      if (txmsg.data[peer] == 'connected') {
        if (peer !== this.publicKey) {
          if (!this.room_obj.call_peers.includes(peer)) {
            this.room_obj.call_peers.push(peer);

            console.warn(
              'TALK [broadcastList]: post hoc peer list member, attempt connection with ',
              peer
            );
            this.peers.connect(peer, {
              role: 'offer',
              onReady: (peerId) => {
                this.sendCallJoinTransaction(peerId);
              }
            });
          }
        }
      }
    }

    //Update display of videoboxes
    this.app.connection.emit('peer-list', sender, txmsg.data);
    this.applyCameraProfile();
  }

  // Persist the media mode under the wallet options. Default is the only
  // mode implemented; automatic and unlimited can use the same field later.
  initializeMediaSettings() {
    if (!this.app.options.videocall) this.app.options.videocall = {};
    if (!this.app.options.videocall.settings) this.app.options.videocall.settings = {};
    if (!this.app.options.videocall.settings.mode) {
      this.app.options.videocall.settings.mode = 'default';
      this.app.storage?.saveOptions?.();
    }
  }

  // Only default is implemented. A missing, unknown, or not-yet-supported
  // stored mode uses that profile rather than leaving capture uncapped.
  mediaMode() {
    return 'default';
  }

  // Zero remote peers uses the one-to-one capture size. Callers must not
  // divide cameraBitrateBudget by zero or configure senders in that case.
  cameraProfile(remotePeerCount) {
    if (remotePeerCount <= 1) {
      return { width: 1280, height: 720, frameRate: 24, cameraBitrateBudget: 1500000 };
    }
    if (remotePeerCount <= 4) {
      return { width: 640, height: 360, frameRate: 15, cameraBitrateBudget: 1600000 };
    }
    return { width: 320, height: 180, frameRate: 10, cameraBitrateBudget: 1200000 };
  }

  applyCameraProfile() {
    if (this.mediaMode() !== 'default' || !this.room_obj?.call_peers) return;

    const remotePeerCount = this.room_obj.call_peers.length;
    const profile = this.cameraProfile(remotePeerCount);
    const generation = (this.cameraProfileGeneration = (this.cameraProfileGeneration || 0) + 1);
    const peers = this.room_obj.call_peers.slice();
    const share =
      remotePeerCount > 0 ? Math.floor(profile.cameraBitrateBudget / remotePeerCount) : 0;

    const finish = () => {
      if (generation !== this.cameraProfileGeneration) return;
      if (share > 0) {
        for (const peerId of peers) {
          void this.peerManager?.setCameraSenderBitrate?.(peerId, share);
        }
      }
      this.applyScreenShareBitrate();
    };

    const pending = this.streams?.setCameraCapture?.({
      width: profile.width,
      height: profile.height,
      frameRate: profile.frameRate
    });
    if (pending && typeof pending.then === 'function') {
      return pending.then(finish, finish);
    }
    finish();
  }

  // Screen video is a separate sender. 1,500,000 bps is the total for every
  // remote peer, not the cap on each sender.
  applyScreenShareBitrate() {
    if (this.mediaMode() !== 'default' || this.screen_share !== true) return;
    const remotePeerCount = this.room_obj?.call_peers?.length || 0;
    if (remotePeerCount < 1) return;
    const maxBitrate = Math.floor(1500000 / remotePeerCount);
    for (const peerId of this.room_obj.call_peers) {
      void this.peerManager?.setScreenSenderBitrate?.(peerId, maxBitrate);
    }
  }

  addCallParticipant(call_id, publicKey) {
    let event = this.app.keychain.returnKey(call_id, true);
    // We will add this key as a call participant...
    if (event) {
      if (!event?.profile) {
        event.profile = {};
      }
      if (!event.profile?.participants) {
        event.profile.participants = [];
      }

      if (!event.profile.participants.includes(publicKey)) {
        event.profile.participants.push(publicKey);
        this.app.keychain.saveKeys();
      }
    }
  }

  saveCallToKeychain() {
    let call_link = this.generateCallLink();
    let name = 'Video Call';

    if (this.room_obj?.ui) {
      name = 'Private Call';
    }

    if (this.room_obj?.host_public_key) {
      name += ' ' + this.app.keychain.returnUsername(this.room_obj.host_public_key);
    }
    if ((!this.app.keychain.returnKey(this.room_obj.call_id), true)) {
      this.app.keychain.addKey(this.room_obj.call_id, {
        identifier: name,
        type: 'event',
        mod: 'videocall',
        startTime: Date.now(),
        link: call_link
      });
    }

    console.debug('TALK: save call to keychain', this.room_obj);

    this.app.keychain.addWatchedPublicKey(this.room_obj.call_id);
  }

  createRoom(identifier = 'my video call') {
    let call_id = this.generateRoomId();
    this.room_obj = {
      call_id,
      host_public_key: this.publicKey,
      call_peers: []
    };

    let link = this.generateCallLink(this.room_obj);
    this.app.keychain.addKey(call_id, {
      identifier,
      link
    });

    return link;
  }

  generateRoomId() {
    let pk = this.app.crypto.generateKeys();
    let id = this.app.crypto.generatePublicKey(pk);
    this.app.keychain.addKey(id, {
      identifier: id,
      privateKey: pk,
      type: 'event',
      mod: 'videocall',
      startTime: Date.now(),
      watched: true
    });
    return id;
  }

  generateCallLink(room_obj = this.room_obj) {
    let base64obj = this.app.crypto.stringToBase64(JSON.stringify(room_obj));

    let call_link = window.location.origin + '/videocall/';
    call_link = `${call_link}?stun_video_chat=${encodeURIComponent(base64obj)}`;

    return call_link;
  }

  async copyInviteLink() {
    //alert("copy invite link!");
    const link = await this.createShortLink(this.generateCallLink());
    //alert("link is: " + link);
    await navigator.clipboard.writeText(link);
    siteMessage('Invite link copied to clipboard', 1500);
  }

  readSwarmcastRoute() {
    if (typeof window === 'undefined') return null;
    const parts = window.location.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'videocall' || parts[1] !== 'swarmcast' || !parts[2]) return null;
    const params = new URLSearchParams(window.location.search);
    return {
      publicationId: decodeURIComponent(parts[2]),
      broadcaster: params.get('broadcaster') || '',
      callId: params.get('call_id') || ''
    };
  }

  async sendSwarmcast(publicKey, request, data = {}) {
    return this.swarmcasts.sendSwarmcast(publicKey, request, data);
  }

  async toggleBroadcast() {
    return this.swarmcasts.toggleBroadcast();
  }

  showBroadcastUi() {
    const twitter_state = this.twitter?.broadcast_state;
    if (twitter_state === 'starting' || twitter_state === 'broadcasting' || twitter_state === 'stopping') {
      const TwitterOverlay = require('./lib/ui/overlays/twitter');
      if (!this.twitterOverlay) this.twitterOverlay = new TwitterOverlay(this.app, this);
      this.twitterOverlay.render();
      return;
    }
    const state = this.youtube?.state;
    if (state === 'starting' || state === 'broadcasting' || state === 'stopping' || this.youtube?.resuming) {
      const YoutubeOverlay = require('./lib/ui/overlays/youtube');
      if (!this.youtubeOverlay) this.youtubeOverlay = new YoutubeOverlay(this.app, this);
      this.youtubeOverlay.render();
      return;
    }
    return this.swarmcasts.showSetup();
  }

  showSwarmcast() {
    return this.showBroadcastUi();
  }

  async startBroadcast(config) {
    return this.swarmcasts.startBroadcast(config);
  }

  async reviseBroadcast(config) {
    return this.swarmcasts.reviseBroadcast(config);
  }

  copyBroadcastLink() {
    return this.swarmcasts.copyBroadcastLink();
  }

  publishCallCameras() {
    return this.swarmcasts.publishCallCameras();
  }

  listenForBroadcastChanges() {
    return this.swarmcasts.listenForBroadcastChanges();
  }

  syncBroadcastSources() {
    return this.swarmcasts.syncBroadcastSources();
  }

  bindBroadcastSources() {
    return this.swarmcasts.bindBroadcastSources();
  }

  clearBroadcastSources() {
    return this.swarmcasts.clearBroadcastSources();
  }

  noteBroadcastCamera(entry) {
    return this.swarmcasts.noteBroadcastCamera(entry);
  }

  stopBroadcast() {
    return this.swarmcasts.stopBroadcast();
  }

  stopBroadcasts() {
    try {
      this.youtube?.stopBroadcast?.();
    } catch (err) {
      console.error(err);
    }
    try {
      this.twitter?.stopBroadcast?.();
    } catch (err) {
      console.error(err);
    }
    return this.swarmcasts?.stopBroadcast?.();
  }

  departBroadcast() {
    return this.swarmcasts.depart();
  }

  recoveryTabId() {
    try {
      const store = globalThis.sessionStorage;
      if (!store) return 'local';
      let id = store.getItem('videocall-tab');
      if (!id) {
        id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
        store.setItem('videocall-tab', id);
      }
      return id;
    } catch (err) {
      return 'local';
    }
  }

  persistSwarmcastState() {
    const publication = this.swarmcast;
    if (!publication || publication.ended || publication.departing) return;
    if (!this.app?.options) return;
    if (!this.app.options.videocall) this.app.options.videocall = {};
    const record = this.app.options.videocall.recovery;
    const tab = this.recoveryTabId();
    if (record?.status === 'live' && record.owner && record.owner !== tab && Date.now() - Number(record.heartbeat || 0) < 15000) {
      return;
    }
    const now = Date.now();
    const next = {
      publication_id: publication.id,
      call_id: publication.callId,
      broadcaster: publication.broadcaster,
      show: publication.show,
      active_parent: publication.parent || '',
      former_children: (publication.former_children || []).slice(),
      max_slots: publication.max_slots,
      link: this.swarmcastLink || '',
      config: this.swarmcastConfig || null,
      owner: tab,
      heartbeat: now,
      status: 'live'
    };
    const samePublication = record?.publication_id === publication.id;
    next.created_at = samePublication && Number(record.created_at) ? record.created_at : now;
    next.updated_at = samePublication && sameRecovery(record, next) ? record.updated_at || next.created_at : now;
    this.app.options.videocall.recovery = next;
    this.app.storage?.saveOptions?.();
    this.ownSwarmcastRecovery();
  }

  restoreCall() {
    const session = this.app?.options?.videocall?.session;
    if (!session || session.status !== 'live' || !session.call_id) return null;
    if (recordStale(session)) return null;
    if (this.streams?.active || this.CallInterface) return null;
    if (this.room_obj?.call_id && this.room_obj.call_id !== session.call_id) return null;

    const savedPeers = Array.isArray(session.call_peers) ? session.call_peers.filter(Boolean) : [];
    const video = session.video === true || (session.video !== false && session.ui !== 'voice');
    const audio = session.audio !== false;
    this.room_obj = {
      ...(this.room_obj || {}),
      call_id: session.call_id,
      host_public_key: session.host_public_key || this.room_obj?.host_public_key || '',
      ui: session.ui || (video ? 'video' : 'voice'),
      call_peers: savedPeers.length ? savedPeers.slice() : (this.room_obj?.call_peers || []).slice()
    };

    this.call_reconnect = true;
    this.youtubeResumeUrl = typeof session.youtube === 'string' ? session.youtube.trim() : '';
    this.twitterResumePending = session.twitter === true;
    this.deferCallInterface = true;
    this.initializeCallInterface({
      ui: this.room_obj.ui,
      audio,
      video,
      presentation: this.sessionPresentation(session)
    });
    this.deferCallInterface = false;
    this.local_media_ready = Promise.resolve(this.streams?.start?.()).catch((err) => {
      console.error(err);
    });
    this.scheduleRestoredPresentation();
    if (this.isRelayConnected) this.reconnectRestoredCall();
    return this.room_obj;
  }

  scheduleRestoredPresentation() {
    if (this.restoredPresentationScheduled) return;
    this.restoredPresentationScheduled = true;
    const connection = this.app?.connection;
    if (typeof connection?.on !== 'function') {
      this.presentRestoredInterface();
      this.confirmRestoredPlayback();
      return;
    }
    this.onRestoredPresentation = () => {
      connection.removeListener('saito-render-complete', this.onRestoredPresentation);
      this.onRestoredPresentation = null;
      this.presentRestoredInterface();
      this.confirmRestoredPlayback();
    };
    connection.on('saito-render-complete', this.onRestoredPresentation);
  }

  presentRestoredInterface() {
    const settings = this.pendingInterface;
    this.pendingInterface = null;
    if (!settings || this.CallInterface || !this.streams?.active) return;
    this.mountCallInterface(settings);
  }

  cancelRestoredPresentation() {
    this.pendingInterface = null;
    this.restoredPresentationScheduled = false;
    if (this.onRestoredPresentation) {
      this.app?.connection?.removeListener?.('saito-render-complete', this.onRestoredPresentation);
      this.onRestoredPresentation = null;
    }
  }

  confirmRestoredPlayback() {
    if (this.playback_prompt) return this.playback_prompt;
    this.playback_allowed = false;
    this.playback_prompt = this.finishRestoredPlayback();
    return this.playback_prompt;
  }

  async finishRestoredPlayback() {
    const message = this.swarmcast ? 'continue swarmcast?' : 'continue videocall?';
    let accepted = true;
    if (typeof sconfirm === 'function') accepted = await sconfirm(message);
    if (!accepted) {
      this.youtubeResumeUrl = '';
      this.twitterResumePending = false;
      this.playback_allowed = false;
      this.call_reconnect = false;
      if (this.streams?.active) await this.streams.leaveCall();
      else if (this.swarmcast) await this.departBroadcast?.();
      return false;
    }
    // Hang-up can finish while the restore prompt is still open.
    if (!this.streams?.active || !this.room_obj?.call_id) {
      this.call_reconnect = false;
      this.playback_allowed = false;
      return false;
    }
    this.playback_allowed = true;
    this.playRestoredMedia();
    const media = this.requestRestoreMedia();
    try {
      await this.local_media_ready;
    } catch (err) {
      console.error(err);
    }
    if (!this.streams?.active || !this.room_obj?.call_id) {
      this.call_reconnect = false;
      this.playback_allowed = false;
      return false;
    }
    try {
      await this.restoreBroadcasts(await media);
    } catch (err) {
      console.error(err);
    }
    return true;
  }

  requestRestoreMedia() {
    const pending = {
      call:
        this.local_media_ready ||
        (this.streams?.active ? Promise.resolve(this.streams?.start?.()) : Promise.resolve()),
      hls: null,
      swarmcast: null
    };
    if (!this.local_media_ready) this.local_media_ready = pending.call;

    const youtube = !!String(this.youtubeResumeUrl || '').trim();
    const twitter = this.twitterResumePending === true;
    if ((youtube || twitter) && globalThis.navigator?.mediaDevices?.getDisplayMedia) {
      pending.hls = requestDisplayMedia(hlsCaptureConstraints({ youtube, twitter })).catch((err) => {
        console.error(err);
        return null;
      });
    }

    const interfaceMode =
      this.swarmcastNeedsResume === true ||
      (this.swarmcast?.show === 'interface' && this.swarmcast?.broadcaster === this.publicKey);
    if (interfaceMode && globalThis.navigator?.mediaDevices?.getDisplayMedia) {
      const constraints = this.swarmcasts?.interfaceCaptureConstraints?.();
      pending.swarmcast = requestDisplayMedia(constraints || { video: true, audio: false }).catch((err) => {
        console.error(err);
        return null;
      });
    }

    return Promise.all([pending.call, pending.hls, pending.swarmcast]).then(([, hls, swarmcast]) => {
      const youtubeStream = youtube && twitter ? null : hls;
      const twitterStream = youtube && twitter ? null : hls;
      if (youtube && twitter && hls) {
        const [first, second] = distributeCapture(hls, 2);
        return { youtube: first, twitter: second, swarmcast };
      }
      return {
        youtube: youtube ? youtubeStream : null,
        twitter: twitter ? twitterStream : null,
        swarmcast
      };
    });
  }

  async restoreBroadcasts(media = {}) {
    try {
      const restoreSwarmcast = this.swarmcasts?.restoreBroadcast || this.swarmcasts?.restoreBroadcastPipeline;
      await restoreSwarmcast?.call(this.swarmcasts, media.swarmcast);
    } catch (err) {
      console.error(err);
    }
    const youtubeUrl = this.youtubeResumeUrl;
    if (youtubeUrl) {
      try {
        if (typeof this.youtube?.restoreBroadcast === 'function') {
          this.youtube.restoreBroadcast(youtubeUrl, media.youtube);
        } else {
          this.youtube?.resumeAfterCall?.(youtubeUrl);
        }
      } catch (err) {
        console.error(err);
      }
    }
    if (this.twitterResumePending) {
      try {
        if (typeof this.twitter?.restoreBroadcast === 'function') {
          this.twitter.restoreBroadcast(media.twitter);
        } else {
          this.twitter?.resumeAfterCall?.();
        }
      } catch (err) {
        console.error(err);
      }
    }
  }

  playRestoredMedia() {
    const videos = globalThis.document?.querySelectorAll?.('.videobox video, video.swarmcast-video');
    videos?.forEach?.((video) => {
      const playback = video.play?.();
      playback?.catch?.((err) => console.error(err));
    });
    if (this.swarmcastView?.media) {
      for (const id of this.swarmcastView.media.keys()) this.swarmcastView.playOutput(id);
    }
  }

  async reconnectRestoredCall() {
    if (!this.call_reconnect || !this.isRelayConnected) return null;
    if (!this.room_obj?.call_id || !this.streams?.active) return null;
    this.call_reconnect = false;
    try {
      await this.local_media_ready;
    } catch (err) {
      console.error(err);
    }
    if (!this.streams?.active || !this.room_obj?.call_id) return null;
    const entry = this.sendCallEntryTransaction?.();
    for (const peer of this.room_obj.call_peers) {
      if (!peer || peer === this.publicKey) continue;
      this.peers.connect(peer, {
        role: 'offer',
        onReady: (peerId) => {
          this.sendCallJoinTransaction(peerId);
        }
      });
    }
    return entry || true;
  }

  persistBroadcastState() {
    this.persistCallState();
    if (this.swarmcast) this.persistSwarmcastState();
  }

  persistCallState() {
    const room = this.room_obj;
    if (!room?.call_id || !this.app?.options) return;
    if (!this.app.options.videocall) this.app.options.videocall = {};
    const previous = this.app.options.videocall.session;
    const now = Date.now();
    const next = {
      call_id: room.call_id,
      host_public_key: room.host_public_key || '',
      ui: room.ui || '',
      call_peers: Array.isArray(room.call_peers) ? room.call_peers.slice() : [],
      video: this.streams?.videoEnabled === true,
      audio: this.streams?.audioEnabled !== false,
      youtube: this.liveYoutubeUrl(),
      twitter: this.liveTwitterActive(),
      presentation:
        this.activePresentation ||
        (previous?.call_id === room.call_id ? this.sessionPresentation(previous) : this.sessionPresentation()),
      status: 'live',
      heartbeat: now
    };
    const sameCall = previous?.call_id === next.call_id;
    const sameContent =
      sameCall &&
      previous.host_public_key === next.host_public_key &&
      (previous.ui || '') === next.ui &&
      JSON.stringify(previous.call_peers || []) === JSON.stringify(next.call_peers) &&
      previous.video === next.video &&
      previous.audio === next.audio &&
      (previous.youtube || '') === next.youtube &&
      previous.twitter === next.twitter &&
      (previous.presentation || '') === next.presentation &&
      previous.status === next.status;
    next.created_at = sameCall && Number(previous.created_at) ? previous.created_at : now;
    next.updated_at = sameContent ? previous.updated_at || next.created_at : now;
    this.app.options.videocall.session = next;
    this.app.storage?.saveOptions?.();
  }

  liveYoutubeUrl() {
    const pending = String(this.youtubeResumeUrl || '').trim();
    if (pending) return pending;
    if (this.youtube?.resuming) {
      const resume = String(this.youtube.resumeUrl || this.youtube.ingestionUrl || '').trim();
      if (resume) return resume;
    }
    const state = this.youtube?.state;
    if (state !== 'starting' && state !== 'broadcasting') return '';
    return String(this.youtube.ingestionUrl || '').trim();
  }

  liveTwitterActive() {
    if (this.twitterResumePending) return true;
    const state = this.twitter?.broadcast_state;
    return state === 'starting' || state === 'broadcasting';
  }

  clearYoutubeResume() {
    this.youtubeResumeUrl = '';
  }

  clearTwitterResume() {
    this.twitterResumePending = false;
  }

  touchCallSession() {
    const session = this.app?.options?.videocall?.session;
    if (!session || session.status !== 'live') return;
    session.heartbeat = Date.now();
    this.app.storage?.saveOptions?.();
  }

  releaseWalletCall(callId) {
    const keychain = this.app?.keychain;
    if (!callId || typeof keychain?.returnKey !== 'function' || typeof keychain.addKey !== 'function') return;
    const key = keychain.returnKey(callId, true);
    if (!key || key.mod !== 'videocall') return;
    keychain.addKey(callId, { ended: true, watched: false });
  }

  clearPersistedCall(callId) {
    if (!callId) return;
    const video = this.app?.options?.videocall;
    this.releaseWalletCall(callId);
    if (!video) return;
    let changed = false;
    if (video.session?.call_id === callId) {
      video.session = null;
      changed = true;
    }
    if (video.recovery?.call_id === callId) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
      video.recovery = null;
      changed = true;
    }
    if (changed) this.app.storage?.saveOptions?.();
  }

  expireStaleCallRecords(now = Date.now()) {
    const video = this.app?.options?.videocall;
    if (!video) return false;
    let changed = false;
    for (const field of ['session', 'recovery']) {
      const record = video[field];
      if (!record || typeof record !== 'object') continue;
      if (!recordStale(record, now)) continue;
      this.releaseWalletCall(record.call_id);
      video[field] = null;
      if (field === 'recovery') {
        clearInterval(this.recoveryTimer);
        this.recoveryTimer = null;
      }
      changed = true;
    }
    if (changed) this.app.storage?.saveOptions?.();
    return changed;
  }

  clearSwarmcastRecovery() {
    clearInterval(this.recoveryTimer);
    this.recoveryTimer = null;
    if (this.app.options?.videocall) this.app.options.videocall.recovery = null;
    this.app.storage?.saveOptions?.();
  }

  ownSwarmcastRecovery() {
    clearInterval(this.recoveryTimer);
    this.recoveryTimer = setInterval(() => {
      const record = this.app.options?.videocall?.recovery;
      if (!record || record.status !== 'live' || record.owner !== this.recoveryTabId()) return;
      record.heartbeat = Date.now();
      this.app.storage?.saveOptions?.();
    }, 5000);
    this.recoveryTimer.unref?.();
  }

  restoreSwarmcast() {
    this.expireStaleCallRecords();
    const { recoveryBlocked, restorePublication } = require('./lib/swarmcast');
    const record = this.app.options?.videocall?.recovery;
    if (!record || record.status !== 'live') return null;
    if (recoveryBlocked(record, this.recoveryTabId())) return null;
    const publication = restorePublication(this, record);
    if (!publication) return null;
    this.ownSwarmcastRecovery();
    this.swarmcastPipelineRestored = false;
    if (publication.parent) publication.joinNewParent(publication.parent).catch((err) => console.error(err));
    else if (publication.broadcaster && publication.broadcaster !== publication.selfKey()) {
      publication.joinNewParent(publication.broadcaster).catch((err) => console.error(err));
    }
    this.scheduleRestoredPresentation();
    return publication;
  }

  setBroadcasting(active) {
    return this.swarmcasts.setBroadcasting(active);
  }

  watchBroadcastNegotiation(peerId, pc) {
    return this.swarmcasts.watchBroadcastNegotiation(peerId, pc);
  }

  pushBroadcast() {
    return this.swarmcasts.pushBroadcast();
  }

  publishTrackMap(peerId) {
    return this.swarmcasts.publishTrackMap(peerId);
  }

  async handleSwarmcastMessage(tx, txmsg) {
    return this.swarmcasts.handlePeerTransaction(tx, txmsg);
  }

  async answerBroadcastJoin(from, data) {
    return this.swarmcasts.answerBroadcastJoin(from, data);
  }

  acceptBroadcastSubscribe(from, data) {
    return this.swarmcasts.acceptBroadcastSubscribe(from, data);
  }

  webServer(app, expressapp, express) {
    let webdir = `${__dirname}/../../mods/${this.dirname}/web`;
    let mod_self = this;

    const servePage = async function (req, res) {
      let reqBaseURL = req.protocol + '://' + req.headers.host + '/';
      mod_self.social.url = reqBaseURL + encodeURI(mod_self.returnSlug());
      if (!res.finished) {
        res.setHeader('Content-type', 'text/html');
        res.charset = 'UTF-8';
        return res.send(HomePage(app, mod_self, app.build_number, mod_self.social));
      }
      return;
    };

    const slug = '/' + encodeURI(this.returnSlug());
    expressapp.get(slug + '/x-hls/:token/live.m3u8', (req, res) => {
      this.twitter.servePlaylist(req, res);
    });
    expressapp.get(slug + '/x-hls/:token/:name', (req, res) => {
      this.twitter.serveSegment(req, res);
    });
    expressapp.get(slug, servePage);
    expressapp.get(slug + '/swarmcast/:publicationId', servePage);
    expressapp.use(slug, express.static(webdir));
  }
}

Videocall.CALL_RECORD_MAX_AGE_MS = CALL_RECORD_MAX_AGE_MS;

module.exports = Videocall;
