const { keywordEntries } = require('./voice-commands');

/**
 * Local keyword spotting for Game01.
 *
 * Consumes PCM from the microphone component and reports detected commands.
 * Recognition stays on-device through Sherpa-ONNX running in WebAssembly.
 */
class KeywordSpotter {
  constructor(app, mod, metrics = null) {
    this.app = app;
    this.mod = mod;
    this.metrics = metrics;
    this.state = 'idle';
    this.error = '';
    this.last_keyword = '';
    this.worker = null;
    this.ready_promise = null;
    this.listeners = [];
    this.keyword_listeners = [];
    this.sample_rate = 0;
    this.queue = [];
    this.in_flight = false;
    this.max_queue_frames = 48;
    this.recycle_handler = null;
  }

  status() {
    const labels = {
      idle: 'Voice commands off',
      loading: 'Loading voice model',
      listening: 'Listening for commands',
      error: this.error || 'Voice model error'
    };

    return {
      state: this.state,
      label: labels[this.state] || labels.idle,
      last_keyword: this.last_keyword
    };
  }

  onStatusChange(listener) {
    this.listeners.push(listener);
  }

  onKeyword(listener) {
    this.keyword_listeners.push(listener);
  }

  onRecycle(handler) {
    this.recycle_handler = handler;
  }

  notify() {
    const snapshot = this.status();
    this.listeners.forEach((listener) => listener(snapshot));
  }

  async start() {
    if (this.state === 'listening') {
      return;
    }

    if (!this.ready_promise) {
      this.ready_promise = this.initialize();
    }

    this.state = 'loading';
    this.error = '';
    this.notify();

    try {
      await this.ready_promise;
      this.state = 'listening';
      this.notify();
      this.pump();
    } catch (err) {
      this.state = 'error';
      this.error = err?.message || 'Unable to start keyword spotting';
      this.ready_promise = null;
      this.notify();
      throw err;
    }
  }

  initialize() {
    return new Promise((resolve, reject) => {
      this.worker = new Worker('/game01/js/kws/kws-worker.js', { type: 'module' });

      const onMessage = (event) => {
        const message = event.data || {};
        if (message.type === 'ready') {
          this.worker.removeEventListener('message', onMessage);
          this.worker.addEventListener('message', (ready_event) => this.handleMessage(ready_event));
          resolve();
        } else if (message.type === 'error') {
          this.worker.removeEventListener('message', onMessage);
          reject(new Error(message.error || 'Keyword spotting failed to start'));
        }
      };

      this.worker.addEventListener('message', onMessage);
      this.worker.addEventListener('error', (event) => {
        reject(new Error(event.message || 'Keyword spotting worker failed'));
      });

      this.worker.postMessage({
        type: 'init',
        wasmUrl: '/game01/js/kws/kws.wasm',
        dataUrl: '/game01/kws/preload.data',
        metadataUrl: '/game01/kws/preload.js.metadata',
        keywords: keywordEntries()
      });
    });
  }

  handleMessage(event) {
    const message = event.data || {};

    if (message.type === 'audio-done') {
      this.in_flight = false;
      const received_at = performance.now();
      const timing = message.timing || {};
      const roundtrip_ms = Number.isFinite(timing.queuedAt) ? received_at - timing.queuedAt : null;
      const delivery_ms =
        Number.isFinite(roundtrip_ms) && Number.isFinite(timing.workerMs)
          ? Math.max(0, roundtrip_ms - timing.workerMs)
          : roundtrip_ms;
      this.metrics?.noteWorker({
        deliveryMs: delivery_ms,
        inferenceMs: Number.isFinite(timing.inferMs) ? timing.inferMs : null
      });
      this.metrics?.noteQueue(this.queue.length);

      (message.detections || []).forEach((detection) => {
        this.last_keyword = detection.label;
        this.notify();
        this.keyword_listeners.forEach((listener) =>
          listener({
            ...detection,
            recognizedAt: received_at,
            captureAt: timing.captureAt,
            frameCompletedAt: timing.frameCompletedAt,
            inferMs: timing.inferMs,
            workerMs: timing.workerMs
          })
        );
      });

      if (message.samples?.buffer) {
        this.recycle_handler?.(message.samples.buffer);
      }
      this.pump();
    } else if (message.type === 'error') {
      this.in_flight = false;
      this.state = 'error';
      this.error = message.error || 'Keyword spotting error';
      this.metrics?.noteFailure();
      this.notify();
      console.error('[Game01 Voice] Recognition error:', this.error);
      this.pump();
    }
  }

  acceptAudio(samples, sampleRate, meta = {}) {
    if (!this.worker || !samples?.length) {
      this.recycle_handler?.(samples?.buffer);
      return;
    }

    if (this.state !== 'listening' && this.state !== 'loading') {
      this.recycle_handler?.(samples?.buffer);
      return;
    }

    if (this.sample_rate && this.sample_rate !== sampleRate) {
      this.worker.postMessage({ type: 'reset' });
    }
    this.sample_rate = sampleRate;
    this.metrics?.noteCapture(meta);

    if (this.queue.length >= this.max_queue_frames) {
      const dropped = this.queue.shift();
      this.metrics?.noteDrop(1);
      this.recycle_handler?.(dropped?.samples?.buffer);
    }

    this.queue.push({
      samples,
      sampleRate,
      meta,
      queuedAt: performance.now()
    });
    this.metrics?.noteQueue(this.queue.length + (this.in_flight ? 1 : 0));
    this.pump();
  }

  pump() {
    if (this.in_flight || this.state !== 'listening' || !this.worker || !this.queue.length) {
      return;
    }

    const frame = this.queue.shift();
    this.in_flight = true;
    this.metrics?.noteQueue(this.queue.length + 1);
    this.worker.postMessage(
      {
        type: 'audio',
        samples: frame.samples,
        sampleRate: frame.sampleRate,
        queuedAt: frame.queuedAt,
        captureAt: frame.meta?.captureAt,
        frameCompletedAt: frame.meta?.frameCompletedAt
      },
      [frame.samples.buffer]
    );
  }

  stop() {
    this.sample_rate = 0;
    this.queue.forEach((frame) => this.recycle_handler?.(frame.samples?.buffer));
    this.queue = [];
    this.in_flight = false;
    if (this.worker) {
      this.worker.postMessage({ type: 'reset' });
    }
    if (this.state === 'listening') {
      this.state = 'idle';
      this.notify();
    }
  }

  destroy() {
    this.stop();
    if (this.worker) {
      this.worker.postMessage({ type: 'dispose' });
      this.worker.terminate();
      this.worker = null;
    }
    this.ready_promise = null;
    this.listeners = [];
    this.keyword_listeners = [];
    this.state = 'idle';
  }
}

module.exports = KeywordSpotter;
