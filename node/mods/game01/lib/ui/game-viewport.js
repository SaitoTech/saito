const GameViewportTemplate = require('./game-viewport.template');
const PhysicsConfig = require('../physics-config');
const PhysicsController = require('../physics-controller');
const Player = require('../player');
const World = require('../world');
const InputState = require('../input-state');
const PlayScene = require('../game/play-scene');
const PhysicsDebug = require('./physics-debug');

class GameViewport {
  constructor(app, mod, container = '.game01-stage') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.config = PhysicsConfig;
    this.physics = new PhysicsController(this.config);
    this.player = new Player(this.config);
    this.world = new World(this.config);
    this.input_state = new InputState();
    this.debug = new PhysicsDebug(app, mod, container);
    this.player_view = null;
    this.phaser = null;
    this.scene = null;
    this.accumulator = 0;
    this.last_time = 0;
    this.raf_id = 0;
    this.resize_handler = null;
    this.keydown_handler = null;
    this.voice_jump_until = 0;
    this.voice_jump_pending = false;
    this.voice_left = false;
    this.voice_right = false;
    this.voice_run = false;
    this.voice_stop = false;
    this.pending_voice_action = null;
  }

  render() {
    const host = document.querySelector(this.container);
    if (!host) {
      return;
    }

    if (!host.querySelector('.viewport')) {
      const stage_bar = host.querySelector('.stage-bar');
      if (stage_bar) {
        stage_bar.insertAdjacentHTML('afterend', GameViewportTemplate());
      } else {
        host.insertAdjacentHTML('afterbegin', GameViewportTemplate());
      }
    }

    this.debug.render();
    this.start();
  }

  async start() {
    if (this.phaser) {
      this.fitCanvas();
      return;
    }

    await this.ensurePhaser();
    this.createPhaser();
    this.bindDebugToggle();
    this.startLoop();
    this.resize_handler = () => this.fitCanvas();
    window.addEventListener('resize', this.resize_handler);
  }

  async ensurePhaser() {
    if (window.Phaser) {
      return;
    }

    await this.mod.attachScript('/game01/js/phaser.min.js');
  }

  createPhaser() {
    const PlaySceneClass = new PlayScene(this).createSceneClass();

    this.phaser = new Phaser.Game({
      type: Phaser.CANVAS,
      parent: 'game01-screen',
      width: this.config.world.width,
      height: this.config.world.height,
      backgroundColor: '#5aa7e8',
      pixelArt: true,
      antialias: false,
      roundPixels: true,
      banner: false,
      audio: { noAudio: true },
      scale: {
        mode: Phaser.Scale.NONE,
        autoCenter: Phaser.Scale.NO_CENTER
      },
      scene: PlaySceneClass
    });
  }

  onSceneReady(scene) {
    this.scene = scene;
    this.cursors = scene.cursors;
    this.fitCanvas();
    scene.game.canvas.setAttribute('tabindex', '0');
    scene.game.canvas.focus();
  }

  sampleKeyboard(keys) {
    if (!keys) {
      return;
    }

    const keyboard_left = Boolean(keys.left?.isDown || keys.a?.isDown);
    const keyboard_right = Boolean(keys.right?.isDown || keys.d?.isDown);
    this.input_state.left = keyboard_left || this.voice_left;
    this.input_state.right = keyboard_right || this.voice_right;
    this.input_state.jump = Boolean(
      keys.up?.isDown || keys.space?.isDown || keys.z?.isDown || this.voiceJumpHeld()
    );
    this.input_state.run = Boolean(keys.shift?.isDown || this.voice_run);
    this.input_state.stop = Boolean(this.voice_stop && !keyboard_left && !keyboard_right);
  }

  voiceJumpHeld() {
    return performance.now() < this.voice_jump_until;
  }

  pulseJump(duration_ms = 320) {
    if (this.voiceJumpHeld() || !this.player.grounded) {
      this.voice_jump_pending = true;
      return;
    }
    this.voice_jump_until = performance.now() + duration_ms;
  }

  applyVoiceAction(action, recognition_at = performance.now()) {
    this.pending_voice_action = {
      action,
      recognition_at,
      dispatched_at: performance.now()
    };

    if (action === 'JUMP') {
      this.pulseJump();
    } else if (action === 'LEFT') {
      this.voice_left = true;
      this.voice_right = false;
      this.voice_stop = false;
    } else if (action === 'RIGHT') {
      this.voice_right = true;
      this.voice_left = false;
      this.voice_stop = false;
    } else if (action === 'RUN') {
      this.voice_run = true;
      this.voice_stop = false;
    } else if (action === 'STOP') {
      this.voice_left = false;
      this.voice_right = false;
      this.voice_run = false;
      this.voice_stop = true;
    }
  }

  noteVoiceActionEffect() {
    const pending = this.pending_voice_action;
    if (!pending) {
      return null;
    }

    let took_effect = false;
    if (pending.action === 'JUMP') {
      took_effect = this.player.jump_state !== 'grounded';
      if (took_effect && !this.voice_jump_pending) {
        this.voice_jump_pending = false;
      }
    } else if (pending.action === 'LEFT') {
      took_effect = this.input_state.left && !this.input_state.right;
    } else if (pending.action === 'RIGHT') {
      took_effect = this.input_state.right && !this.input_state.left;
    } else if (pending.action === 'RUN') {
      took_effect = this.input_state.run;
    } else if (pending.action === 'STOP') {
      took_effect = this.input_state.horizontalDirection() === 0;
    }

    if (!took_effect) {
      return null;
    }

    this.pending_voice_action = null;
    return {
      action: pending.action,
      recognition_at: pending.recognition_at,
      dispatched_at: pending.dispatched_at,
      action_at: performance.now()
    };
  }

  startLoop() {
    this.last_time = performance.now();
    const tick = (now) => {
      const dt = Math.min(100, now - this.last_time);
      this.last_time = now;
      this.accumulator += dt;

      while (this.accumulator >= this.config.timestep_ms) {
        this.sampleKeyboard(this.cursors);
        this.physics.step(this.player, this.input_state, this.world);
        const voice_effect = this.noteVoiceActionEffect();
        if (voice_effect) {
          this.mod.main?.onVoiceActionEffect(voice_effect);
        }
        if (!this.voiceJumpHeld() && this.voice_jump_pending && this.player.grounded && !this.input_state.jump_was_down) {
          this.voice_jump_until = performance.now() + 320;
          this.voice_jump_pending = false;
        }
        this.accumulator -= this.config.timestep_ms;
      }

      this.debug.update(this.physics.debugSnapshot(this.player));
      this.raf_id = window.requestAnimationFrame(tick);
    };
    this.raf_id = window.requestAnimationFrame(tick);
  }

  bindDebugToggle() {
    this.keydown_handler = (event) => {
      if (event.code === 'F3') {
        event.preventDefault();
        const visible = this.debug.toggle();
        this.mod.main?.syncDebugButton(visible);
      }
    };
    window.addEventListener('keydown', this.keydown_handler);
  }

  setDebugVisible(visible) {
    this.debug.setVisible(visible);
  }

  fitCanvas() {
    const screen = document.getElementById('game01-screen');
    const canvas = screen?.querySelector('canvas');
    if (!screen || !canvas) {
      return;
    }

    const host = document.querySelector(this.container) || screen.parentElement || screen;
    const available_width = Math.max(256, host.clientWidth - 52);
    const available_height = Math.max(240, host.clientHeight - 52);
    const scale = Math.max(
      1,
      Math.floor(Math.min(available_width / 256, available_height / 240))
    );

    canvas.style.width = `${256 * scale}px`;
    canvas.style.height = `${240 * scale}px`;
    canvas.style.imageRendering = 'pixelated';
  }

  destroy() {
    if (this.raf_id) {
      window.cancelAnimationFrame(this.raf_id);
      this.raf_id = 0;
    }
    if (this.resize_handler) {
      window.removeEventListener('resize', this.resize_handler);
    }
    if (this.keydown_handler) {
      window.removeEventListener('keydown', this.keydown_handler);
    }
    this.player_view?.destroy();
    this.debug.destroy();
    if (this.phaser) {
      this.phaser.destroy(true);
      this.phaser = null;
    }
  }
}

module.exports = GameViewport;
