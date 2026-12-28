/**
 * Lightweight mono capture processor.
 *
 * Accumulates 128-sample render quanta into 10–20 ms frames and forwards
 * transferable PCM. Neural inference does not run on the audio thread.
 */
class Game01CaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const requested_ms = Number(options?.processorOptions?.frame_ms) || 16;
    this.frame_ms = Math.min(20, Math.max(10, requested_ms));
    this.frame_samples = Math.max(128, Math.round(sampleRate * (this.frame_ms / 1000)));
    this.pool = [];
    this.pending = this.takeBuffer();
    this.offset = 0;
    this.port.onmessage = (event) => {
      const message = event.data || {};
      if (message.type === 'recycle' && message.buffer) {
        const recycled = new Float32Array(message.buffer);
        if (recycled.length === this.frame_samples && this.pool.length < 12) {
          this.pool.push(recycled);
        }
      }
    };
  }

  takeBuffer() {
    return this.pool.pop() || new Float32Array(this.frame_samples);
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || !channel.length) {
      return true;
    }

    let input_offset = 0;
    while (input_offset < channel.length) {
      const needed = this.frame_samples - this.offset;
      const available = channel.length - input_offset;
      const copied = Math.min(needed, available);
      this.pending.set(channel.subarray(input_offset, input_offset + copied), this.offset);
      this.offset += copied;
      input_offset += copied;

      if (this.offset >= this.frame_samples) {
        const frame = this.pending;
        const capture_time = currentTime;
        this.port.postMessage(
          {
            type: 'pcm',
            samples: frame,
            sampleRate,
            frames: frame.length,
            frameMs: (frame.length / sampleRate) * 1000,
            captureTime: capture_time
          },
          [frame.buffer]
        );
        this.pending = this.takeBuffer();
        this.offset = 0;
      }
    }

    return true;
  }
}

registerProcessor('game01-capture', Game01CaptureProcessor);
