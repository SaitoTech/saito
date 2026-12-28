import { createKeywordSpotter, initKWSModule } from './kws-runtime.js';

const MODEL_PATHS = {
  encoder: '/encoder.onnx',
  decoder: '/decoder.onnx',
  joiner: '/joiner.onnx',
  tokens: '/tokens.txt'
};

let module = null;
let spotter = null;
let ready = false;

function loadModelPack(runtime, metadata, data) {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  for (const file of metadata.files) {
    runtime.FS_createDataFile('/', file.filename, bytes.subarray(file.start, file.end), true, true, true);
  }
}

function clampInPlace(samples) {
  for (let i = 0; i < samples.length; i++) {
    const value = samples[i];
    if (!Number.isFinite(value)) {
      samples[i] = 0;
    } else if (value > 1) {
      samples[i] = 1;
    } else if (value < -1) {
      samples[i] = -1;
    }
  }
  return samples;
}

async function initialize(payload) {
  const [metadata, data] = await Promise.all([
    fetch(payload.metadataUrl).then((response) => {
      if (!response.ok) {
        throw new Error('Unable to load keyword model metadata');
      }
      return response.json();
    }),
    fetch(payload.dataUrl).then((response) => {
      if (!response.ok) {
        throw new Error('Unable to load keyword model');
      }
      return response.arrayBuffer();
    })
  ]);

  module = await initKWSModule(payload.wasmUrl);
  loadModelPack(module, metadata, data);
  spotter = createKeywordSpotter(module, {
    model: MODEL_PATHS,
    keywords: payload.keywords
  });
  ready = true;
}

self.onmessage = async (event) => {
  const message = event.data || {};

  try {
    if (message.type === 'init') {
      await initialize(message);
      self.postMessage({ type: 'ready' });
      return;
    }

    if (message.type === 'audio') {
      const receivedAt = performance.now();
      if (!ready || !spotter) {
        self.postMessage({ type: 'audio-done', detections: [], samples: message.samples, timing: { queuedAt: message.queuedAt, inferMs: 0, workerMs: performance.now() - receivedAt } }, message.samples?.buffer ? [message.samples.buffer] : []);
        return;
      }
      const inferStart = performance.now();
      const detections = spotter.processAudio(clampInPlace(message.samples), message.sampleRate);
      const inferEnd = performance.now();
      self.postMessage(
        {
          type: 'audio-done',
          detections,
          samples: message.samples,
          timing: {
            queuedAt: message.queuedAt,
            captureAt: message.captureAt,
            frameCompletedAt: message.frameCompletedAt,
            inferMs: inferEnd - inferStart,
            workerMs: inferEnd - receivedAt
          }
        },
        message.samples?.buffer ? [message.samples.buffer] : []
      );
      return;
    }

    if (message.type === 'reset') {
      spotter?.reset();
      return;
    }

    if (message.type === 'dispose') {
      spotter?.dispose();
      spotter = null;
      ready = false;
      self.postMessage({ type: 'disposed' });
    }
  } catch (error) {
    self.postMessage({
      type: 'error',
      error: error?.message || String(error)
    });
  }
};
