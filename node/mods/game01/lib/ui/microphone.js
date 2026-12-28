const MicrophoneTemplate = require('./microphone.template');

/**
 * Saito-owned microphone component.
 *
 * Owns permission, capture, stream lifetime, status, and cleanup.
 * Game scenes, Phaser, and other UI must not call getUserMedia directly.
 */
class Microphone {
  constructor(app, mod, container = '.game01-sidebar') {
    this.app = app;
    this.mod = mod;
    this.container = container;
    this.state = 'idle';
    this.error = '';
    this.stream = null;
    this.audio_context = null;
    this.source_node = null;
    this.worklet_node = null;
    this.mute_node = null;
    this.listeners = [];
    this.audio_handler = null;
  }

  render() {
    const host = document.querySelector(this.container);
    if (!host) {
      return;
    }

    const existing = host.querySelector('.microphone');
    const html = MicrophoneTemplate(this.status());
    if (existing) {
      existing.outerHTML = html;
    } else {
      host.insertAdjacentHTML('beforeend', html);
    }
    this.attachEvents();
    this.syncButtons();
  }

  syncButtons() {
    const root = document.querySelector(`${this.container} .microphone`);
    if (!root) {
      return;
    }

    const capturing = this.state === 'capturing' || this.state === 'requesting';
    root.querySelector('.enable').disabled = capturing;
    root.querySelector('.disable').disabled = this.state !== 'capturing';
  }

  attachEvents() {
    const root = document.querySelector(`${this.container} .microphone`);
    if (!root) {
      return;
    }

    root.querySelector('.enable').onclick = () => {
      this.start();
    };
    root.querySelector('.disable').onclick = () => {
      this.stop();
    };
  }

  status() {
    const labels = {
      idle: 'Microphone idle',
      requesting: 'Requesting permission',
      ready: 'Permission granted',
      capturing: 'Capturing audio',
      denied: 'Permission denied',
      error: this.error || 'Microphone error'
    };

    return {
      state: this.state,
      label: labels[this.state] || labels.idle,
      capturing: this.state === 'capturing'
    };
  }

  onStatusChange(listener) {
    this.listeners.push(listener);
  }

  notify() {
    const snapshot = this.status();
    this.render();
    this.listeners.forEach((listener) => listener(snapshot));
  }

  async requestPermission() {
    this.state = 'requesting';
    this.notify();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          channelCount: 1
        },
        video: false
      });
      this.state = 'ready';
      this.error = '';
      this.notify();
      return stream;
    } catch (err) {
      this.state = err && err.name === 'NotAllowedError' ? 'denied' : 'error';
      this.error = err?.message || 'Unable to access the microphone';
      this.notify();
      throw err;
    }
  }

  async start() {
    if (this.state === 'capturing') {
      return this.stream;
    }

    let stream;
    try {
      stream = this.stream || (await this.requestPermission());
    } catch (err) {
      return null;
    }

    try {
      this.stream = stream;
      this.audio_context = new (window.AudioContext || window.webkitAudioContext)();
      if (this.audio_context.state === 'suspended') {
        await this.audio_context.resume();
      }
      await this.audio_context.audioWorklet.addModule('/game01/js/microphone-capture-worklet.js');
      this.source_node = this.audio_context.createMediaStreamSource(stream);
      this.worklet_node = new AudioWorkletNode(this.audio_context, 'game01-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        processorOptions: { frame_ms: 16 }
      });
      this.worklet_node.port.onmessage = (event) => {
        this.handleWorkletMessage(event.data || {});
      };
      this.mute_node = this.audio_context.createGain();
      this.mute_node.gain.value = 0;
      this.source_node.connect(this.worklet_node);
      this.worklet_node.connect(this.mute_node);
      this.mute_node.connect(this.audio_context.destination);
      this.state = 'capturing';
      this.notify();
      return this.stream;
    } catch (err) {
      this.error = err?.message || 'Unable to start microphone capture';
      this.state = 'error';
      this.stop();
      this.state = 'error';
      this.notify();
      return null;
    }
  }

  handleWorkletMessage(message) {
    if (message.type !== 'pcm' || typeof this.audio_handler !== 'function') {
      if (message.samples?.buffer) {
        this.recycleBuffer(message.samples.buffer);
      }
      return;
    }

    const frame_completed_at = performance.now();
    const capture_at =
      frame_completed_at - Math.max(0, (this.audio_context.currentTime - message.captureTime) * 1000);
    this.audio_handler(message.samples, message.sampleRate, {
      captureAt: capture_at,
      frameCompletedAt: frame_completed_at,
      frameMs: message.frameMs,
      sampleRate: message.sampleRate,
      frames: message.frames,
      bufferMs: frame_completed_at - capture_at
    });
  }

  recycleBuffer(buffer) {
    if (this.worklet_node && buffer) {
      this.worklet_node.port.postMessage({ type: 'recycle', buffer }, [buffer]);
    }
  }

  stop() {
    if (this.worklet_node) {
      this.worklet_node.port.onmessage = null;
      this.worklet_node.disconnect();
      this.worklet_node = null;
    }
    if (this.mute_node) {
      this.mute_node.disconnect();
      this.mute_node = null;
    }
    if (this.source_node) {
      this.source_node.disconnect();
      this.source_node = null;
    }
    if (this.audio_context) {
      this.audio_context.close();
      this.audio_context = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    if (this.state !== 'denied' && this.state !== 'error') {
      this.state = 'idle';
    }
    this.notify();
  }

  getStream() {
    return this.stream;
  }

  getAudioContext() {
    return this.audio_context;
  }

  onAudio(handler) {
    this.audio_handler = handler;
  }

  destroy() {
    this.stop();
    this.listeners = [];
    this.audio_handler = null;
    document.querySelector(`${this.container} .microphone`)?.remove();
  }
}

module.exports = Microphone;
