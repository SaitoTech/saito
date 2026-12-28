const MainTemplate = require('./main.template');
const GameViewport = require('./game-viewport');
const Microphone = require('./microphone');
const KeywordSpotter = require('../keyword-spotter');
const VoiceMetrics = require('../voice-metrics');
const { commandForLabel } = require('../voice-commands');

class Main {
  constructor(app, mod, container = '#saito-container') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.viewport = new GameViewport(app, mod, '.game01-stage');
    this.microphone = new Microphone(app, mod, '.game01-sidebar');
    this.metrics = new VoiceMetrics();
    this.spotter = new KeywordSpotter(app, mod, this.metrics);
    this.bindVoice();
  }

  diagnosticsEnabled() {
    try {
      const params = new URLSearchParams(window.location.search);
      return params.get('voiceDiagnostics') === '1' || window.localStorage?.getItem('game01VoiceDiagnostics') === '1';
    } catch (err) {
      return false;
    }
  }

  stamp() {
    const now = new Date();
    const pad = (value, width = 2) => String(value).padStart(width, '0');
    return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}.${pad(now.getMilliseconds(), 3)}`;
  }

  bindVoice() {
    this.metrics.setEnabled(this.diagnosticsEnabled());
    this.spotter.onRecycle((buffer) => this.microphone.recycleBuffer(buffer));

    this.microphone.onAudio((samples, sample_rate, meta) => {
      this.spotter.acceptAudio(samples, sample_rate, meta);
    });

    this.microphone.onStatusChange((status) => {
      if (status.capturing) {
        this.spotter.start().catch((err) => {
          console.error('[Game01 Voice] Recognition error:', err?.message || err);
        });
      } else if (status.state === 'idle' || status.state === 'denied' || status.state === 'error') {
        this.spotter.stop();
      }
      this.syncVoicePanel();
    });

    this.spotter.onStatusChange(() => this.syncVoicePanel());
    this.spotter.onKeyword((detection) => {
      const command = commandForLabel(detection.label);
      if (!command) {
        return;
      }

      const recognized_at = detection.recognizedAt || performance.now();
      const detail = [];
      if (Number.isFinite(detection.score)) {
        detail.push(`score: ${Number(detection.score).toFixed(2)}`);
      }
      if (Number.isFinite(detection.startTime)) {
        detail.push(`start: ${Number(detection.startTime).toFixed(2)}s`);
      }
      if (Array.isArray(detection.timestamps) && detection.timestamps.length) {
        detail.push(`timestamps: ${detection.timestamps.map((value) => Number(value).toFixed(2)).join(',')}`);
      }
      const suffix = detail.length ? ` (${detail.join(', ')})` : '';
      console.log(`[Game01 Voice] ${this.stamp()} Recognized: ${command.label}${suffix}`);

      this.viewport.applyVoiceAction(command.action, recognized_at);
      const dispatched_at = performance.now();
      this.metrics.noteDispatch(recognized_at, dispatched_at);
      console.log(`[Game01 Voice] Action dispatched: ${command.action}`);
    });

    if (this.diagnosticsEnabled()) {
      window.game01Voice = {
        startSpotter: () => this.spotter.start(),
        feed: (samples, sampleRate, meta) => this.spotter.acceptAudio(samples, sampleRate, meta),
        metrics: () => this.metrics.snapshot(),
        viewport: this.viewport
      };
    }
  }

  onVoiceActionEffect(effect) {
    this.metrics.noteAction(effect.recognition_at, effect.action_at);
  }

  render() {
    this.ensureShell();

    const root = document.querySelector(this.container);
    if (!root) {
      return;
    }

    if (!document.querySelector('.game01')) {
      root.innerHTML = MainTemplate();
    }

    this.viewport.render();
    this.microphone.render();
    this.attachEvents();
    this.syncVoicePanel();
    this.spotter.start().catch((err) => {
      console.error('[Game01 Voice] Recognition error:', err?.message || err);
    });
  }

  ensureShell() {
    if (!document.querySelector(this.container) && !document.getElementById('saito-container')) {
      this.app.browser.addElementToDom('<div id="saito-container" class="saito-container game01-shell"></div>');
    }
  }

  attachEvents() {
    const button = document.querySelector('.game01 .debug-toggle');
    if (!button) {
      return;
    }

    button.onclick = () => {
      const visible = this.viewport.debug.toggle();
      this.syncDebugButton(visible);
    };
  }

  syncVoicePanel() {
    const panel = document.querySelector('.game01 .microphone');
    if (!panel) {
      return;
    }

    const recognition = this.spotter.status();
    const status_node = panel.querySelector('.recognition');
    const heard_node = panel.querySelector('.heard');
    if (status_node) {
      status_node.textContent = recognition.label;
    }
    if (heard_node) {
      heard_node.textContent = recognition.last_keyword
        ? `Heard ${recognition.last_keyword}`
        : 'Say 跳, 快跑, 停, 左, or 右';
    }
    panel.dataset.recognition = recognition.state;
  }

  syncDebugButton(visible) {
    const button = document.querySelector('.game01 .debug-toggle');
    if (!button) {
      return;
    }
    button.setAttribute('aria-pressed', visible ? 'true' : 'false');
    button.classList.toggle('is-on', visible);
  }

  destroy() {
    this.viewport.destroy();
    this.microphone.destroy();
    this.spotter.destroy();
    if (window.game01Voice) {
      delete window.game01Voice;
    }
  }
}

module.exports = Main;
