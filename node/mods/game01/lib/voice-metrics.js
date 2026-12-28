/**
 * Pipeline latency and queue metrics for Game01 voice commands.
 *
 * Uses performance.now() on both the main thread and the recognition worker.
 */
class VoiceMetrics {
  constructor() {
    this.enabled = false;
    this.samples = {
      buffer_ms: [],
      delivery_ms: [],
      inference_ms: [],
      recognition_to_dispatch_ms: [],
      recognition_to_action_ms: [],
      onset_to_action_ms: []
    };
    this.dropped_frames = 0;
    this.queue_depth = 0;
    this.max_queue_depth = 0;
    this.sample_rate = 0;
    this.frame_ms = 0;
    this.recognition_failures = 0;
    this.false_activations = 0;
    this.last_summary_at = 0;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  noteCapture(meta = {}) {
    if (meta.sampleRate) {
      this.sample_rate = meta.sampleRate;
    }
    if (meta.frameMs) {
      this.frame_ms = meta.frameMs;
    }
    if (Number.isFinite(meta.bufferMs)) {
      this.push('buffer_ms', meta.bufferMs);
    }
  }

  noteQueue(depth) {
    this.queue_depth = depth;
    this.max_queue_depth = Math.max(this.max_queue_depth, depth);
  }

  noteDrop(count = 1) {
    this.dropped_frames += count;
  }

  noteWorker(timing = {}) {
    if (Number.isFinite(timing.deliveryMs)) {
      this.push('delivery_ms', timing.deliveryMs);
    }
    if (Number.isFinite(timing.inferenceMs)) {
      this.push('inference_ms', timing.inferenceMs);
    }
  }

  noteDispatch(recognition_at, dispatch_at) {
    if (Number.isFinite(recognition_at) && Number.isFinite(dispatch_at)) {
      this.push('recognition_to_dispatch_ms', dispatch_at - recognition_at);
    }
  }

  noteAction(recognition_at, action_at, onset_at) {
    if (Number.isFinite(recognition_at) && Number.isFinite(action_at)) {
      this.push('recognition_to_action_ms', action_at - recognition_at);
    }
    if (Number.isFinite(onset_at) && Number.isFinite(action_at)) {
      this.push('onset_to_action_ms', action_at - onset_at);
    }
    this.maybeReport();
  }

  noteFailure() {
    this.recognition_failures += 1;
  }

  push(key, value) {
    const bucket = this.samples[key];
    bucket.push(value);
    if (bucket.length > 400) {
      bucket.shift();
    }
  }

  percentile(values, percentile) {
    if (!values.length) {
      return null;
    }
    const sorted = values.slice().sort((a, b) => a - b);
    const index = Math.min(sorted.length - 1, Math.max(0, Math.round((percentile / 100) * (sorted.length - 1))));
    return Number(sorted[index].toFixed(2));
  }

  summarize(values) {
    return {
      n: values.length,
      p50: this.percentile(values, 50),
      p95: this.percentile(values, 95),
      max: this.percentile(values, 100)
    };
  }

  snapshot() {
    return {
      sample_rate: this.sample_rate,
      frame_ms: this.frame_ms,
      queue_depth: this.queue_depth,
      max_queue_depth: this.max_queue_depth,
      dropped_frames: this.dropped_frames,
      recognition_failures: this.recognition_failures,
      buffer_ms: this.summarize(this.samples.buffer_ms),
      delivery_ms: this.summarize(this.samples.delivery_ms),
      inference_ms: this.summarize(this.samples.inference_ms),
      recognition_to_dispatch_ms: this.summarize(this.samples.recognition_to_dispatch_ms),
      recognition_to_action_ms: this.summarize(this.samples.recognition_to_action_ms),
      onset_to_action_ms: this.summarize(this.samples.onset_to_action_ms)
    };
  }

  maybeReport() {
    if (!this.enabled) {
      return;
    }
    const now = performance.now();
    if (now - this.last_summary_at < 2000) {
      return;
    }
    this.last_summary_at = now;
    console.log('[Game01 Voice] diagnostics', JSON.stringify(this.snapshot()));
  }
}

module.exports = VoiceMetrics;
