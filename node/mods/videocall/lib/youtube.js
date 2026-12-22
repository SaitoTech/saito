const { youtubeCaptureConstraints, requestDisplayMedia } = require('./broadcast-capture');

const LABELS = {
  idle: 'Not configured',
  preparing: 'Preparing',
  ready: 'Ready',
  starting: 'Starting',
  broadcasting: 'Broadcasting',
  stopping: 'Stopping',
  error: 'Error'
};

const RETRY_DELAYS = [0, 500, 1000, 2000, 4000];
const RELAY_REQUEST = 'videocall-youtube-hls-relay';
const RELAY_UNAVAILABLE = 'YouTube streaming is unavailable because no connected server offers the relay.';
const MAX_RELAY_BYTES = 8 * 1024 * 1024;
const RELAY_TIMEOUT_MS = 15000;

function createId(app) {
  return app.crypto.hash(Math.random().toString(32)).substring(0, 16);
}

function endpoint(value) {
  try {
    const parsed = new URL(String(value || ''));
    return { hostname: parsed.hostname, pathname: parsed.pathname };
  } catch (err) {
    return { hostname: '', pathname: '' };
  }
}

function redact(value) {
  return String(value ?? '')
    .replace(/https?:\/\/[^\s)'"]+/gi, (url) => {
      const target = endpoint(url);
      return target.hostname ? `${target.hostname}${target.pathname}` : '[redacted-url]';
    })
    .replace(/([?&](?:cid|key|stream_key)=)[^&\s]+/gi, '$1[redacted]');
}

function describeError(err) {
  return {
    name: err?.name || 'Error',
    message: redact(err?.message),
    stack: redact(err?.stack)
  };
}

function log(level, attemptId, message, details) {
  const prefix = attemptId ? `[Videocall:YouTube] ${attemptId}` : '[Videocall:YouTube]';
  const write = console[level] || console.info;
  if (details === undefined) write(prefix, message);
  else write(prefix, message, details);
}

function inspectIngestion(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (!trimmed.endsWith('file=')) return { ok: false, reason: 'file parameter must be empty and final' };
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (err) {
    return { ok: false, reason: 'unparseable' };
  }
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'not https' };
  if (parsed.username || parsed.password) return { ok: false, reason: 'userinfo is not allowed' };
  if (parsed.hostname !== 'a.upload.youtube.com' && parsed.hostname !== 'b.upload.youtube.com') {
    return { ok: false, reason: 'unexpected host', hostname: parsed.hostname };
  }
  if (parsed.pathname !== '/http_upload_hls') {
    return { ok: false, reason: 'unexpected path', pathname: parsed.pathname };
  }
  if (parsed.searchParams.get('file') !== '') return { ok: false, reason: 'file parameter has a value' };
  return { ok: true, base: trimmed, hostname: parsed.hostname, pathname: parsed.pathname };
}

function sequenceOf(name) {
  const match = /^s[0-9a-f]+-(\d+)\.ts$/i.exec(name);
  return match ? Number(match[1]) : null;
}

function playlistSummary(buffer) {
  let text = '';
  try {
    text = new TextDecoder().decode(buffer);
  } catch (err) {
    return { mediaSequence: null, durations: [] };
  }
  const sequence = text.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/);
  const durations = Array.from(text.matchAll(/#EXTINF:([0-9.]+)/g), (match) => Number(match[1]));
  return { mediaSequence: sequence ? Number(sequence[1]) : null, durations };
}

function trackFacts(track) {
  let settings = {};
  try {
    settings = track.getSettings?.() || {};
  } catch (err) {
    settings = {};
  }
  return {
    kind: track.kind,
    label: track.label,
    readyState: track.readyState,
    muted: track.muted,
    width: settings.width,
    height: settings.height,
    frameRate: settings.frameRate,
    sampleRate: settings.sampleRate,
    channelCount: settings.channelCount
  };
}

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new DOMException('The broadcast stopped', 'AbortError'));
      },
      { once: true }
    );
  });
}

function safeBody(text) {
  const plain = String(text || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return redact(plain).slice(0, 180);
}

class YouTube {
  constructor(mod) {
    this.mod = mod;
    this.state = 'idle';
    this.detail = '';
    this.onstatus = null;
    this.codecsReady = false;
    this.libraryPromise = null;
    this.ingestionUrl = '';
    this.displayStream = null;
    this.output = null;
    this.videoSource = null;
    this.audioSource = null;
    this.audioContext = null;
    this.audioMix = null;
    this.mixNodes = new Map();
    this.syncAudioMix = () => this.refreshCallMix();
    this.segments = null;
    this.playlist = Promise.resolve();
    this.controller = null;
    this.generation = 0;
    this.releasePromise = null;
    this.attemptId = '';
    this.outstanding = 0;
    this.relayPublicKey = '';
    this.resuming = false;
    this.resumeUrl = '';
    this.resumeStream = null;
    this.resumeTimer = null;
    this.packageIds = new Set();
    this.inflight = new Map();
    this.onCaptureEnded = (event) => {
      log('info', this.attemptId, 'capture track ended', { kind: event?.target?.kind || 'unknown' });
      this.stopBroadcast();
    };
    log('info', '', 'domain object initialized');
  }

  label() {
    return LABELS[this.state] || this.state;
  }

  configure() {
    if (this.state === 'preparing' || this.state === 'starting' || this.state === 'broadcasting' || this.state === 'stopping') {
      return;
    }
    if (this.codecsReady && (this.state === 'ready' || this.state === 'idle' || this.state === 'error')) {
      if (this.state !== 'ready' && this.state !== 'error') {
        this.setState('ready', 'Paste the HLS stream URL from YouTube Studio.', 'codecs already available');
      }
      log('info', this.attemptId, 'setup skipped because codecs are already available', { state: this.state });
      return;
    }
    this.prepare();
  }

  startBroadcast(ingestionUrl, stream) {
    if (
      this.state === 'preparing' ||
      this.state === 'starting' ||
      this.state === 'broadcasting' ||
      this.state === 'stopping' ||
      this.releasePromise
    ) {
      log('warn', this.attemptId, 'start ignored', { state: this.state, cleanupInProgress: !!this.releasePromise });
      stream?.getTracks?.().forEach((track) => track.stop?.());
      return;
    }
    this.attemptId = createId(this.mod.app);
    log('info', this.attemptId, 'start action invoked');
    if (!this.relayPublicKey) {
      if (this.resuming) {
        log('info', this.attemptId, 'resume waiting for a relay');
        this.resumeStream = stream || this.resumeStream;
        return;
      }
      log('warn', this.attemptId, 'start ignored because no relay is connected');
      this.setState('error', RELAY_UNAVAILABLE, 'relay unavailable');
      return;
    }
    log('info', this.attemptId, 'stream URL validation started');
    const inspected = inspectIngestion(ingestionUrl);
    if (!inspected.ok) {
      log('warn', this.attemptId, 'stream URL validation failed', { reason: inspected.reason, hostname: inspected.hostname, pathname: inspected.pathname });
      this.fail('Paste the HLS stream URL from YouTube Studio.', 'url validation failed');
      return;
    }
    log('info', this.attemptId, 'stream URL validation succeeded', { hostname: inspected.hostname, pathname: inspected.pathname });
    this.rememberIngestion(inspected.base);
    this.ingestionUrl = inspected.base;
    this.controller = new AbortController();
    if (stream) {
      this.setState('starting', 'Restoring screen capture.', 'display capture restored');
      this.consume(Promise.resolve(stream));
      return;
    }
    const devices = globalThis.navigator?.mediaDevices;
    if (!devices?.getDisplayMedia) {
      log('error', this.attemptId, 'getDisplayMedia is unavailable');
      this.fail('This browser cannot share a screen.', 'display capture unavailable');
      return;
    }
    this.setState('starting', 'Choose a screen, window, or tab.', 'display capture requested');
    let requested;
    try {
      log('info', this.attemptId, 'getDisplayMedia invoked', {
        audio: true,
        video: 'ideal 30fps'
      });
      requested = requestDisplayMedia(youtubeCaptureConstraints());
    } catch (err) {
      log('error', this.attemptId, 'getDisplayMedia threw before the picker', describeError(err));
      this.fail('This browser cannot share a screen.', 'getDisplayMedia threw');
      return;
    }
    this.consume(requested);
  }

  stopBroadcast() {
    this.finishResume(false);
    if (this.state !== 'starting' && this.state !== 'broadcasting') {
      log('warn', this.attemptId, 'stop ignored', { state: this.state });
      return;
    }
    if (this.releasePromise) {
      log('info', this.attemptId, 'stop ignored because cleanup is already running');
      return;
    }
    log('info', this.attemptId, 'stop requested', { state: this.state });
    this.setState('stopping', 'Stopping the broadcast.', 'user stop');
    this.release().then(() => {
      if (this.state === 'stopping') {
        this.setState(this.codecsReady ? 'ready' : 'idle', 'The broadcast has stopped.', 'cleanup completed after stop');
      }
    });
  }

  async prepare() {
    const generation = this.generation;
    this.attemptId = this.attemptId || createId(this.mod.app);
    log('info', this.attemptId, 'setup started');
    this.setState('preparing', 'Checking this browser.', 'setup started');
    try {
      log('info', this.attemptId, 'Mediabunny dynamic import started');
      const library = await this.library();
      if (generation !== this.generation || this.state === 'starting' || this.state === 'broadcasting' || this.state === 'stopping') {
        log('info', this.attemptId, 'setup abandoned because a broadcast took over', { state: this.state });
        return;
      }
      log('info', this.attemptId, 'Mediabunny import succeeded');
      log('info', this.attemptId, 'browser capabilities check started');
      const video = await library.canEncodeVideo('avc', {
        width: 1280,
        height: 720,
        frameRate: 30,
        latencyMode: 'realtime',
        keyFrameInterval: 2,
        quality: new library.Quality({ bitrate: 2500000 })
      });
      const audio = await library.canEncodeAudio('aac', {
        numberOfChannels: 2,
        sampleRate: 48000,
        quality: new library.Quality({ bitrate: 128000 })
      });
      log('info', this.attemptId, 'H.264 support result', { supported: !!video });
      log('info', this.attemptId, 'AAC support result', { supported: !!audio });
      if (generation !== this.generation) return;
      if (!video || !audio) {
        this.codecsReady = false;
        if (this.state === 'starting' || this.state === 'broadcasting' || this.state === 'stopping') return;
        const missing = [video ? '' : 'H.264 video', audio ? '' : 'AAC audio'].filter(Boolean);
        log('error', this.attemptId, 'setup failed codec check', { missing });
        this.fail(`This browser cannot encode ${missing.join(' or ')} with WebCodecs.`, 'codec check failed');
        return;
      }
      this.codecsReady = true;
      if (this.state !== 'starting' && this.state !== 'broadcasting' && this.state !== 'stopping') {
        this.setState('ready', this.relayPublicKey ? 'Paste the HLS stream URL from YouTube Studio.' : RELAY_UNAVAILABLE, 'setup completed');
      }
      log('info', this.attemptId, 'setup completed');
    } catch (err) {
      log('error', this.attemptId, 'Mediabunny import or capability check failed', describeError(err));
      if (generation !== this.generation) return;
      this.codecsReady = false;
      if (this.state === 'starting' || this.state === 'broadcasting' || this.state === 'stopping') return;
      this.fail('This browser cannot encode a YouTube stream.', 'setup exception');
    }
  }

  library() {
    if (!this.libraryPromise) this.libraryPromise = import('mediabunny');
    return this.libraryPromise;
  }

  async consume(requested) {
    const generation = this.generation;
    let stream = null;
    try {
      stream = await requested;
      if (generation !== this.generation || this.state !== 'starting') {
        log('info', this.attemptId, 'display picker result discarded', { state: this.state });
        stream?.getTracks?.().forEach((track) => track.stop());
        return;
      }
      const tracks = stream.getTracks();
      log('info', this.attemptId, 'display picker result', {
        trackCount: tracks.length,
        tracks: tracks.map(trackFacts)
      });
      const video = tracks.find((track) => track.kind === 'video' && track.readyState === 'live');
      const audio = tracks.find((track) => track.kind === 'audio' && track.readyState === 'live');
      if (!video) {
        tracks.forEach((track) => track.stop());
        log('error', this.attemptId, 'selected surface has no live video track');
        this.fail('The selected surface has no video.', 'missing video track');
        return;
      }
      this.displayStream = stream;
      video.addEventListener('ended', this.onCaptureEnded);
      video.contentHint = 'detail';
      const library = await this.library();
      if (generation !== this.generation || this.state !== 'starting') {
        log('info', this.attemptId, 'capture discarded while loading Mediabunny', { state: this.state });
        return;
      }
      if (!this.codecsReady) {
        const supported = await this.confirmCodecs(library);
        if (!supported) return;
      }
      if (generation !== this.generation || this.state !== 'starting') return;
      await this.openOutput(library, video, audio, generation);
    } catch (err) {
      stream?.getTracks?.().forEach((track) => track.stop());
      if (generation !== this.generation || this.state === 'error' || this.state === 'stopping') {
        log('info', this.attemptId, 'capture error ignored because the attempt already ended', describeError(err));
        return;
      }
      if (err?.name === 'NotAllowedError') {
        log('warn', this.attemptId, 'display capture permission denied', describeError(err));
        this.fail('Screen sharing was cancelled.', 'permission denied');
        return;
      }
      if (err?.name === 'AbortError') {
        log('warn', this.attemptId, 'display capture cancelled', describeError(err));
        this.fail('Screen sharing was cancelled.', 'picker cancelled');
        return;
      }
      log('error', this.attemptId, 'unexpected capture or startup error', describeError(err));
      this.fail('The broadcast could not be started.', 'capture exception');
    }
  }

  async confirmCodecs(library) {
    log('info', this.attemptId, 'browser capabilities check started');
    const video = await library.canEncodeVideo('avc', {
      width: 1280,
      height: 720,
      frameRate: 30,
      latencyMode: 'realtime',
      keyFrameInterval: 2,
      quality: new library.Quality({ bitrate: 2500000 })
    });
    const audio = await library.canEncodeAudio('aac', {
      numberOfChannels: 2,
      sampleRate: 48000,
      quality: new library.Quality({ bitrate: 128000 })
    });
    log('info', this.attemptId, 'H.264 support result', { supported: !!video });
    log('info', this.attemptId, 'AAC support result', { supported: !!audio });
    this.codecsReady = !!(video && audio);
    if (this.codecsReady) return true;
    const missing = [video ? '' : 'H.264 video', audio ? '' : 'AAC audio'].filter(Boolean);
    this.fail(`This browser cannot encode ${missing.join(' or ')} with WebCodecs.`, 'codec check failed');
    return false;
  }

  callMixTracks() {
    const tracks = [];
    const seen = new Set();
    for (const entry of this.mod?.streams?.list?.({ session: 'call' }) || []) {
      if (entry.kind !== 'camera' && entry.kind !== 'display') continue;
      for (const track of entry.mediaStream?.getAudioTracks?.() || []) {
        if (!track || track.readyState === 'ended' || seen.has(track)) continue;
        seen.add(track);
        tracks.push(track);
      }
    }
    return tracks;
  }

  connectMixTrack(track) {
    const node = this.audioContext.createMediaStreamSource(new MediaStream([track]));
    node.connect(this.audioMix);
    return node;
  }

  beginAudioMix() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!this.callMixTracks().length || typeof Context !== 'function' || typeof globalThis.MediaStream !== 'function') return null;
    try {
      this.releaseAudioMix();
      this.audioContext = new Context();
      this.audioMix = this.audioContext.createMediaStreamDestination();
      this.refreshCallMix();
      const connection = this.mod?.app?.connection;
      if (connection?.on) {
        for (const change of ['added', 'updated', 'removed']) {
          connection.on('videocall-stream-' + change, this.syncAudioMix);
        }
      }
      this.audioContext.resume?.().catch?.((err) => {
        log('warn', this.attemptId, 'audio mix could not resume', describeError(err));
      });
      const mixed = this.audioMix.stream.getAudioTracks?.()[0];
      if (!mixed) {
        this.releaseAudioMix();
        return null;
      }
      const counts = { microphone: 0, remote: 0, presentation: 0 };
      for (const entry of this.mod?.streams?.list?.({ session: 'call' }) || []) {
        if (entry.kind !== 'camera' && entry.kind !== 'display') continue;
        const live = (entry.mediaStream?.getAudioTracks?.() || []).filter((track) => track.readyState !== 'ended').length;
        if (entry.kind === 'display') counts.presentation += live;
        else if (entry.origin === 'local') counts.microphone += live;
        else counts.remote += live;
      }
      log('info', this.attemptId, 'audio mix started', counts);
      return mixed;
    } catch (err) {
      log('error', this.attemptId, 'audio mix failed', describeError(err));
      this.releaseAudioMix();
      return null;
    }
  }

  refreshCallMix() {
    if (!this.audioContext || !this.audioMix) return;
    const wanted = new Set(this.callMixTracks());
    for (const [track, node] of this.mixNodes) {
      if (wanted.has(track)) continue;
      try {
        node.disconnect();
      } catch (err) {
        log('warn', this.attemptId, 'audio mix disconnect failed', describeError(err));
      }
      this.mixNodes.delete(track);
    }
    for (const track of wanted) {
      if (this.mixNodes.has(track)) continue;
      try {
        this.mixNodes.set(track, this.connectMixTrack(track));
      } catch (err) {
        log('warn', this.attemptId, 'audio mix could not add a call track', describeError(err));
      }
    }
  }

  releaseAudioMix() {
    const connection = this.mod?.app?.connection;
    if (connection?.removeListener) {
      for (const change of ['added', 'updated', 'removed']) {
        connection.removeListener('videocall-stream-' + change, this.syncAudioMix);
      }
    }
    for (const node of this.mixNodes.values()) {
      try {
        node.disconnect();
      } catch (err) {
        log('warn', this.attemptId, 'audio mix disconnect failed', describeError(err));
      }
    }
    this.mixNodes.clear();
    const mix = this.audioMix;
    this.audioMix = null;
    const context = this.audioContext;
    this.audioContext = null;
    for (const track of mix?.stream?.getAudioTracks?.() || []) track.stop?.();
    context?.close?.().catch?.(() => {});
  }

  async openOutput(library, video, audio, generation) {
    const callTracks = this.callMixTracks();
    let audible = null;
    if (callTracks.length) {
      audible = this.beginAudioMix();
      if (!audible) {
        this.fail('The call audio could not be mixed.', 'audio mix failed');
        return;
      }
      // Display-capture audio already contains whatever the tab is playing, so mixing
      // it again would double the other participants. The call tracks are the source.
      if (audio) {
        try {
          audio.stop?.();
        } catch (err) {
          log('warn', this.attemptId, 'unused display audio could not be stopped', describeError(err));
        }
      }
    } else if (audio) {
      audible = audio;
      audio.addEventListener?.('ended', this.onCaptureEnded);
    } else {
      log('error', this.attemptId, 'broadcast has no call audio and the surface has no audio track');
      this.fail('The broadcast has no audio.', 'missing audio track');
      return;
    }
    const session = createId(this.mod.app);
    this.segments = new library.ConcurrentRunner(5);
    this.playlist = Promise.resolve();
    this.outstanding = 0;
    const videoConfig = {
      codec: 'avc',
      bitrate: 2500000,
      latencyMode: 'realtime',
      keyFrameInterval: 2,
      sizeChangeBehavior: 'passThrough',
      frameRate: 30
    };
    const audioConfig = { codec: 'aac', bitrate: 128000, channels: 2, sampleRate: 48000 };
    log('info', this.attemptId, 'Mediabunny output initialization', {
      session,
      targetDuration: 2,
      maxLiveSegmentCount: 5,
      video: videoConfig,
      audio: audioConfig
    });
    const output = new library.Output({
      format: new library.HlsOutputFormat({
        segmentFormat: new library.MpegTsOutputFormat(),
        live: true,
        targetDuration: 2,
        maxLiveSegmentCount: 5,
        mediaTimestampBase: 0,
        getPlaylistPath: () => `p${session}.m3u8`,
        getSegmentPath: ({ n }) => `s${session}-${n}.ts`
      }),
      target: new library.PathedTarget('master.m3u8', (request) => this.targetFor(library, request))
    });
    log('info', this.attemptId, 'video input initialization');
    this.videoSource = new library.MediaStreamVideoTrackSource(
      video,
      {
        codec: 'avc',
        quality: new library.Quality({ bitrate: 2500000 }),
        latencyMode: 'realtime',
        keyFrameInterval: 2,
        sizeChangeBehavior: 'passThrough'
      },
      { frameRate: 30 }
    );
    log('info', this.attemptId, 'audio input initialization');
    this.audioSource = new library.MediaStreamAudioTrackSource(audible, {
      codec: 'aac',
      quality: new library.Quality({ bitrate: 128000 })
    });
    this.output = output;
    output.addVideoTrack(this.videoSource);
    output.addAudioTrack(this.audioSource);
    this.videoSource.errorPromise.catch((err) => {
      log('error', this.attemptId, 'video encoding error', describeError(err));
      if (this.state === 'starting' || this.state === 'broadcasting') this.fail('Video encoding stopped.', 'video encoder error');
    });
    this.audioSource.errorPromise.catch((err) => {
      log('error', this.attemptId, 'audio encoding error', describeError(err));
      if (this.state === 'starting' || this.state === 'broadcasting') this.fail('Audio encoding stopped.', 'audio encoder error');
    });
    this.setState('starting', 'Sending the first segment.', 'encoder started');
    log('info', this.attemptId, 'HLS output started');
    await output.start();
    if (generation !== this.generation || (this.state !== 'starting' && this.state !== 'broadcasting')) {
      log('info', this.attemptId, 'HLS output started after the attempt was cancelled');
    }
  }

  targetFor(library, request) {
    if (request.isRoot) return new library.NullTarget();
    const name = String(request.path || '').split('/').pop();
    const kind = name.endsWith('.m3u8') ? 'playlist' : 'segment';
    return new library.BufferTarget({
      onFinalize: (buffer) => {
        if (kind === 'segment') {
          const sequence = sequenceOf(name);
          log('info', this.attemptId, sequence === 1 ? 'first segment generated' : 'segment generated', {
            name,
            sequence,
            bytes: buffer.byteLength
          });
        } else {
          const summary = playlistSummary(buffer);
          log('info', this.attemptId, 'playlist generated', {
            name,
            bytes: buffer.byteLength,
            mediaSequence: summary.mediaSequence,
            durations: summary.durations
          });
        }
        return this.deliver(kind, name, buffer);
      }
    });
  }

  deliver(kind, name, buffer) {
    if (!/^[A-Za-z0-9_-]+\.(ts|m3u8)$/.test(name)) {
      log('error', this.attemptId, 'invalid generated file name', { name });
      this.fail('The stream produced an invalid file name.', 'invalid file name');
      return Promise.resolve();
    }
    const generation = this.generation;
    if (kind === 'segment') this.outstanding += 1;
    const run = () =>
      this.send(kind, name, buffer, generation).finally(() => {
        if (kind === 'segment') this.outstanding = Math.max(0, this.outstanding - 1);
      });
    if (kind === 'playlist') {
      this.playlist = this.playlist.then(run, run);
      return this.playlist;
    }
    if (!this.segments) {
      log('warn', this.attemptId, 'segment upload skipped because the queue is gone', { name });
      this.outstanding = Math.max(0, this.outstanding - 1);
      return Promise.resolve();
    }
    return this.segments.run(run);
  }

  async send(kind, name, buffer, generation) {
    const sequence = kind === 'segment' ? sequenceOf(name) : playlistSummary(buffer).mediaSequence;
    const destination = endpoint(this.ingestionUrl);
    for (let attempt = 0; attempt < RETRY_DELAYS.length; attempt += 1) {
      if (generation !== this.generation || this.controller?.signal?.aborted) {
        log('info', this.attemptId, 'upload aborted', { kind, name, sequence, attempt: attempt + 1 });
        return;
      }
      if (RETRY_DELAYS[attempt]) {
        log('warn', this.attemptId, 'retry scheduled', { kind, name, sequence, attempt: attempt + 1, delayMs: RETRY_DELAYS[attempt] });
        try {
          await wait(RETRY_DELAYS[attempt], this.controller.signal);
        } catch (err) {
          log('info', this.attemptId, 'retry wait aborted', { kind, name, sequence });
          return;
        }
      }
      if (generation !== this.generation || this.controller?.signal?.aborted) {
        log('info', this.attemptId, 'upload aborted', { kind, name, sequence, attempt: attempt + 1 });
        return;
      }
      log('info', this.attemptId, 'upload started', {
        attemptId: this.attemptId,
        kind,
        sequence,
        bytes: buffer.byteLength,
        method: 'POST',
        hostname: destination.hostname,
        pathname: destination.pathname,
        attempt: attempt + 1,
        outstandingSegments: this.outstanding
      });
      const relayed = await this.postToRelay(kind, name, buffer, generation);
      if (generation !== this.generation || this.controller?.signal?.aborted || relayed?.error === 'aborted') {
        log('info', this.attemptId, 'upload aborted', { kind, name, sequence, attempt: attempt + 1, error: relayed?.error || '' });
        return;
      }
      if (!relayed?.ok) {
        const error = relayed?.error || 'upstream-failed';
        if (error === 'timeout') {
          log('error', this.attemptId, 'upload timed out', { kind, name, sequence, attempt: attempt + 1, id: relayed.id });
          if (attempt === RETRY_DELAYS.length - 1) {
            this.fail('The upload timed out before YouTube returned a status.', 'upload timeout');
          }
          continue;
        }
        if (error === 'invalid-target' || error === 'invalid-payload' || error === 'relay-disabled') {
          log('error', this.attemptId, 'relay rejected the upload package', { kind, name, sequence, error, id: relayed.id });
          const message =
            error === 'invalid-target'
              ? 'The relay rejected the YouTube destination.'
              : error === 'relay-disabled'
                ? 'This server is not offering the YouTube relay.'
                : 'The relay rejected the upload package.';
          this.fail(message, error);
          return;
        }
        log('error', this.attemptId, 'relay could not complete the upload', { kind, name, sequence, attempt: attempt + 1, error, id: relayed.id });
        if (attempt === RETRY_DELAYS.length - 1) {
          this.fail('The relay could not reach YouTube.', error);
        }
        continue;
      }
      const headers = relayed.headers || {};
      log('info', this.attemptId, 'upload fetch resolved', {
        kind,
        name,
        sequence,
        attempt: attempt + 1,
        status: relayed.status,
        id: relayed.id,
        headers
      });
      if (!relayed.status) {
        log('error', this.attemptId, 'upload response was unreadable', { kind, name, sequence, status: relayed.status, id: relayed.id });
        this.fail('The relay did not return a YouTube status.', 'unreadable response');
        return;
      }
      if (relayed.status === 200 || relayed.status === 202) {
        log('info', this.attemptId, 'upload accepted', { kind, name, sequence, status: relayed.status, id: relayed.id });
        if (kind === 'segment' && this.state === 'starting') {
          this.setState('broadcasting', 'YouTube accepted the stream.', 'first segment acknowledged');
        }
        return;
      }
      log('error', this.attemptId, 'upload rejected with a readable status', {
        kind,
        name,
        sequence,
        status: relayed.status,
        id: relayed.id,
        headers,
        body: relayed.body || ''
      });
      if (relayed.status === 500 && attempt < RETRY_DELAYS.length - 1) continue;
      this.fail(httpFailure(relayed.status), `http ${relayed.status}`);
      return;
    }
  }

  noteRelay(publicKey) {
    if (!publicKey) return;
    if (this.relayPublicKey) {
      if (this.relayPublicKey !== publicKey) {
        log('info', this.attemptId, 'relay peer ignored because one is already selected');
      }
      this.continueResume();
      return;
    }
    this.relayPublicKey = publicKey;
    log('info', this.attemptId, 'relay peer discovered');
    this.continueResume();
    if (
      this.detail === RELAY_UNAVAILABLE &&
      this.state !== 'preparing' &&
      this.state !== 'starting' &&
      this.state !== 'broadcasting' &&
      this.state !== 'stopping'
    ) {
      this.setState(
        this.codecsReady ? 'ready' : 'idle',
        'Paste the HLS stream URL from YouTube Studio.',
        'relay discovered'
      );
      return;
    }
    this.notify();
  }

  forgetRelay(publicKey) {
    this.abortPeer(publicKey);
    if (!publicKey || this.relayPublicKey !== publicKey) return;
    this.relayPublicKey = '';
    log('warn', this.attemptId, 'relay peer disconnected');
    if (this.state === 'starting' || this.state === 'broadcasting') {
      this.fail('The YouTube relay disconnected. Start again to create a new broadcast.', 'relay disconnected');
      return;
    }
    if (this.state === 'preparing' || this.state === 'stopping') return;
    this.setState(this.codecsReady ? 'ready' : this.state === 'error' ? 'error' : 'idle', RELAY_UNAVAILABLE, 'relay disconnected');
  }

  async postToRelay(kind, name, buffer, generation) {
    const id = createId(this.mod.app);
    this.packageIds.add(id);
    const payload = {
      action: 'upload',
      id,
      kind,
      name,
      target: this.ingestionUrl,
      body: Buffer.from(buffer).toString('base64')
    };
    log('info', this.attemptId, 'upload package forwarded', { id, kind, name, bytes: buffer.byteLength });
    try {
      if (generation !== this.generation || !this.relayPublicKey) return { ok: false, error: 'aborted', id };
      const send = this.mod?.app?.network?.sendRequest;
      if (typeof send !== 'function') return { ok: false, error: 'upstream-failed', id };
      // sendRequest delivers the server reply to the callback. Its returned promise
      // resolves empty, so the reply has to be taken from the callback.
      let response;
      const returned = await send.call(
        this.mod.app.network,
        RELAY_REQUEST,
        payload,
        (message) => {
          response = message;
        },
        { publicKey: this.relayPublicKey }
      );
      if (response === undefined) response = returned;
      if (generation !== this.generation) return { ok: false, error: 'aborted', id };
      if (!response || response.err) return { ok: false, error: 'upstream-failed', id };
      return { ...response, id };
    } catch (err) {
      log('error', this.attemptId, 'relay request failed', { id, error: describeError(err) });
      return { ok: false, error: 'upstream-failed', id };
    } finally {
      this.packageIds.delete(id);
    }
  }

  cancelPackages(ids) {
    const peer = this.relayPublicKey;
    const send = this.mod?.app?.network?.sendRequest;
    if (!peer || typeof send !== 'function') return;
    for (const id of ids) {
      log('info', this.attemptId, 'upload cancelled', { id });
      Promise.resolve(
        send.call(this.mod.app.network, RELAY_REQUEST, { action: 'cancel', id }, () => {}, { publicKey: peer })
      ).catch(() => {});
    }
  }

  async receiveRelay(txmsg, peer, mycallback) {
    const data = txmsg?.data || {};
    const peerKey = peer?.publicKey || '';
    const reply = (message) => {
      if (typeof mycallback === 'function') mycallback(message);
    };
    if (typeof this.mod?.youtubeRelayEnabled === 'function' && !this.mod.youtubeRelayEnabled()) {
      log('warn', '', 'relay request refused because the service is disabled', { id: data.id });
      reply({ ok: false, error: 'relay-disabled' });
      return 1;
    }
    if (!peerKey || (peer.status && peer.status !== 'connected')) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    if (data.action === 'cancel') {
      this.abortUpload(peerKey, data.id);
      log('info', '', 'upload cancelled', { id: data.id });
      reply({ ok: true });
      return 1;
    }
    if (data.action !== 'upload') {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    const inspected = inspectIngestion(data.target);
    if (!inspected.ok || !/^[A-Za-z0-9_-]+\.(ts|m3u8)$/.test(String(data.name || ''))) {
      log('warn', '', 'upload rejected before forwarding', { id: data.id, reason: inspected.ok ? 'invalid-payload' : 'invalid-target' });
      reply({ ok: false, error: inspected.ok ? 'invalid-payload' : 'invalid-target' });
      return 1;
    }
    const bytes = decodeRelayBody(data.body);
    if (!bytes) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    if (bytes.length > MAX_RELAY_BYTES) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    const key = `${peerKey}:${data.id}`;
    const entry = { controller: new AbortController(), peerKey, reason: '' };
    const timer = setTimeout(() => {
      entry.reason = 'timeout';
      entry.controller.abort();
    }, RELAY_TIMEOUT_MS);
    this.inflight.set(key, entry);
    log('info', '', 'upload package received', { id: data.id, kind: data.kind, bytes: bytes.length });
    let forwarded = bytes;
    try {
      const response = await fetch(inspected.base + data.name, {
        method: 'POST',
        redirect: 'error',
        signal: entry.controller.signal,
        headers: { 'Content-Type': 'text/plain' },
        body: forwarded
      });
      forwarded = null;
      const headers = relayHeaders(response);
      let body = '';
      try {
        body = safeBody(await response.text());
      } catch (err) {
        body = '';
      }
      log('info', '', 'YouTube response status', { id: data.id, status: response.status });
      reply({ ok: true, status: response.status, headers, body });
    } catch (err) {
      forwarded = null;
      const error = entry.reason === 'timeout' ? 'timeout' : err?.name === 'AbortError' ? 'aborted' : 'upstream-failed';
      log('error', '', error === 'timeout' ? 'upload timed out' : 'upload failed', { id: data.id, error });
      reply({ ok: false, error });
    } finally {
      clearTimeout(timer);
      forwarded = null;
      this.inflight.delete(key);
      log('info', '', 'temporary request state cleaned up', { id: data.id });
    }
    return 1;
  }

  abortUpload(peerKey, id) {
    const entry = this.inflight.get(`${peerKey}:${id}`);
    if (!entry) return;
    entry.reason = 'aborted';
    entry.controller.abort();
  }

  abortPeer(publicKey) {
    if (!publicKey) return;
    for (const [key, entry] of this.inflight) {
      if (entry.peerKey !== publicKey) continue;
      entry.reason = 'aborted';
      entry.controller.abort();
      this.inflight.delete(key);
      log('info', '', 'upload cancelled', { id: key.split(':').slice(1).join(':') });
    }
  }

  release() {
    if (this.releasePromise) {
      log('info', this.attemptId, 'cleanup already in progress');
      return this.releasePromise;
    }
    log('info', this.attemptId, 'cleanup began', { state: this.state });
    const pending = this.teardown();
    this.releasePromise = pending.finally(() => {
      this.releasePromise = null;
      log('info', this.attemptId, 'cleanup finished; ready for another attempt', { state: this.state });
    });
    return this.releasePromise;
  }

  async teardown() {
    const output = this.output;
    const videoSource = this.videoSource;
    const audioSource = this.audioSource;
    const stream = this.displayStream;
    this.generation += 1;
    const packages = Array.from(this.packageIds);
    this.packageIds.clear();
    this.cancelPackages(packages);
    this.controller?.abort?.();
    log('info', this.attemptId, 'upload controller aborted');
    this.output = null;
    this.videoSource = null;
    this.audioSource = null;
    try {
      log('info', this.attemptId, 'releasing encoders', {
        video: !!videoSource,
        audio: !!audioSource,
        output: !!output
      });
      videoSource?.close?.();
      audioSource?.close?.();
      if (output) {
        log('info', this.attemptId, 'output finalization started');
        await Promise.race([output.finalize(), new Promise((resolve) => setTimeout(resolve, 5000))]);
        log('info', this.attemptId, 'output finalization finished');
      }
    } catch (err) {
      log('error', this.attemptId, 'cleanup failed while closing the encoder', describeError(err));
      try {
        await output?.cancel?.();
        log('info', this.attemptId, 'encoder cancel completed');
      } catch (cancelErr) {
        log('error', this.attemptId, 'encoder cancel failed', describeError(cancelErr));
      }
    } finally {
      this.releaseAudioMix();
      this.stopCapture(stream);
      this.ingestionUrl = '';
      this.segments = null;
      this.playlist = Promise.resolve();
      this.outstanding = 0;
      log('info', this.attemptId, 'capture, upload queue, and in-memory URL released');
    }
  }

  stopCapture(stream) {
    if (!stream) return;
    if (this.displayStream === stream) this.displayStream = null;
    for (const track of stream.getTracks?.() || []) {
      track.removeEventListener('ended', this.onCaptureEnded);
      track.stop();
    }
    log('info', this.attemptId, 'display tracks stopped');
  }

  fail(message, reason) {
    const resumed = this.resuming;
    this.finishResume(false);
    if (resumed) this.mod?.clearYoutubeResume?.();
    if (this.state !== 'error') this.setState('error', message, reason || message);
    else this.detail = message;
    this.notify();
    if (resumed) this.announceResumeFailed();
    this.release();
  }

  restoreBroadcast(url, stream) {
    const value = String(url || '').trim();
    if (!value) return;
    if (this.resuming || this.state === 'starting' || this.state === 'broadcasting') {
      stream?.getTracks?.().forEach((track) => track.stop?.());
      return;
    }
    this.finishResume(false);
    this.resumeUrl = value;
    this.resumeStream = stream || null;
    this.resuming = true;
    this.resumeTimer = setTimeout(() => {
      if (!this.resuming || this.state === 'starting' || this.state === 'broadcasting') return;
      log('warn', this.attemptId, 'resume timed out before a relay connected');
      this.fail('The YouTube stream could not be continued.', 'resume timed out');
    }, 20000);
    log('info', this.attemptId, 'resume scheduled after the call continued');
    this.mod?.setBroadcasting?.(!!this.mod.swarmcast);
    this.continueResume();
  }

  continueResume() {
    if (!this.resuming || !this.resumeUrl || !this.relayPublicKey) return;
    const url = this.resumeUrl;
    const stream = this.resumeStream;
    this.resumeUrl = '';
    this.resumeStream = null;
    clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    this.startBroadcast(url, stream);
  }

  finishResume(announce) {
    const resumed = this.resuming;
    this.resuming = false;
    this.resumeUrl = '';
    if (this.resumeStream) {
      this.resumeStream.getTracks?.().forEach((track) => track.stop?.());
      this.resumeStream = null;
    }
    clearTimeout(this.resumeTimer);
    this.resumeTimer = null;
    if (announce && resumed) this.announceResumeFailed();
    return resumed;
  }

  announceResumeFailed() {
    if (this.mod?.app?.BROWSER != 1) return;
    const tell = globalThis.siteMessage || this.mod.app.browser?.siteMessage;
    if (typeof tell !== 'function') return;
    tell('The YouTube stream could not be continued.', 4000);
  }

  setState(state, detail, reason) {
    const previous = this.state;
    if (state === 'broadcasting') {
      this.resuming = false;
      this.mod?.clearYoutubeResume?.();
    }
    this.state = state;
    this.detail = detail || '';
    log('info', this.attemptId, `state ${previous} -> ${state}`, { reason: reason || '', detail: this.detail });
    this.notify();
    this.mod?.setBroadcasting?.(!!this.mod.swarmcast);
    if (this.mod?.persistBroadcastState) this.mod.persistBroadcastState();
    else this.mod?.persistCallState?.();
    if (previous !== 'broadcasting' && state === 'broadcasting') this.announceLive();
  }

  announceLive() {
    if (this.mod?.app?.BROWSER != 1) return;
    const tell = globalThis.siteMessage || this.mod.app.browser?.siteMessage;
    if (typeof tell !== 'function') return;
    tell('YouTube is receiving your stream.', 4000);
  }

  savedIngestion() {
    return String(this.mod?.app?.options?.videocall?.youtube_ingestion_url || '');
  }

  rememberIngestion(url) {
    const value = String(url || '').trim();
    const app = this.mod?.app;
    if (!value || !app) return;
    if (!app.options || typeof app.options !== 'object') app.options = {};
    if (!app.options.videocall || typeof app.options.videocall !== 'object') app.options.videocall = {};
    if (app.options.videocall.youtube_ingestion_url === value) return;
    app.options.videocall.youtube_ingestion_url = value;
    app.storage?.saveOptions?.();
  }

  notify() {
    if (typeof this.onstatus === 'function') this.onstatus();
  }

  setupStream() {
    return this.configure();
  }

  startStream(ingestionUrl, stream) {
    return this.startBroadcast(ingestionUrl, stream);
  }

  stopStream() {
    return this.stopBroadcast();
  }

  resumeAfterCall(url, stream) {
    return this.restoreBroadcast(url, stream);
  }
}

function relayHeaders(response) {
  const names = ['content-type', 'access-control-allow-origin', 'access-control-allow-headers', 'access-control-expose-headers'];
  const headers = {};
  for (const name of names) {
    try {
      headers[name] = response.headers?.get?.(name) || '';
    } catch (err) {
      headers[name] = '';
    }
  }
  return headers;
}

function decodeRelayBody(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) return null;
  return bytes;
}

function httpFailure(status) {
  if (status === 400) return 'YouTube rejected the upload (HTTP 400).';
  if (status === 401) return 'YouTube rejected the stream URL (HTTP 401). Copy a new HLS URL from YouTube Studio.';
  if (status === 405) return 'YouTube rejected the upload method (HTTP 405).';
  if (status === 500) return 'YouTube returned HTTP 500 after retries.';
  return `YouTube returned HTTP ${status}.`;
}

YouTube.createId = createId;
module.exports = YouTube;
