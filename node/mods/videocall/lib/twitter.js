const { twitterCaptureConstraints, requestDisplayMedia } = require('./broadcast-capture');

const REQUEST_OPEN = 'videocall-twitter-open';
const REQUEST_SEGMENT = 'videocall-twitter-segment';
const REQUEST_PLAYLIST = 'videocall-twitter-playlist';
const REQUEST_CLOSE = 'videocall-twitter-close';
const RETRY_DELAYS = [0, 500, 1000, 2000, 4000];
const TOKEN_PATTERN = /^[a-f0-9]{32}$/;
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]+\.ts$/;
const FILE_PATTERN = /^[A-Za-z0-9_-]+\.(ts|m3u8)$/;

const NO_RELAY = 'This server is not offering Twitter streaming yet. Reconnect and open this again.';
const RESERVED = 'Copy this link, then start streaming. Add it in X only after the feed is ready.';
const CONNECTING = 'Connecting to Saito server...';
const WAITING_CAPTURE = 'Preparing screen capture...';
const ENCODER = 'Initializing MediaBunny encoder...';
const PUBLISHING = 'Publishing HLS segments...';
const BUILDING = 'Building live playlist...';
const STOPPED = 'Stopped. The link is unchanged. X cannot pull it until you start again and the feed is ready.';

const LABELS = {
  idle: 'Not configured',
  preparing: 'Preparing',
  ready: 'Ready',
  starting: 'Starting',
  broadcasting: 'Publishing',
  stopping: 'Stopping',
  error: 'Error'
};

function log(level, message, details) {
  const write = console[level] || console.info;
  if (details === undefined) write('[Videocall:Twitter]', message);
  else write('[Videocall:Twitter]', message, details);
}

function createToken(app) {
  return Buffer.from(app.crypto.generateSecureRandomBytes(16)).toString('hex');
}

function sequenceOf(name) {
  const match = /-(\d+)\.ts$/i.exec(String(name || ''));
  return match ? Number(match[1]) : null;
}

function decodeBody(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (bytes.toString('base64') !== value) return null;
  return bytes;
}

function parsePlaylist(bytes) {
  let text = '';
  try {
    text = Buffer.from(bytes).toString('utf8');
  } catch (err) {
    return null;
  }
  if (!text.startsWith('#EXTM3U')) return null;
  const header = text.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/);
  let fallback = header ? Number(header[1]) : 0;
  const intended = [];
  let duration = null;
  for (const line of text.split(/\r?\n/)) {
    const info = /^#EXTINF:([0-9.]+)/.exec(line);
    if (info) {
      duration = Number(info[1]);
      continue;
    }
    if (!line || line.startsWith('#')) continue;
    const name = line.split('/').pop().split('?')[0];
    if (!SEGMENT_PATTERN.test(name)) return null;
    const sequence = sequenceOf(name);
    intended.push({
      name,
      duration: Number.isFinite(duration) ? duration : 2,
      sequence: Number.isFinite(sequence) ? sequence : fallback
    });
    fallback += 1;
    duration = null;
  }
  return intended.length ? intended : null;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Twitter {
  constructor(mod) {
    this.mod = mod;
    this.segment_limit = 10;
    this.grace_segments = 2;
    this.minimum_segments = 5;
    this.max_segment_bytes = 8 * 1024 * 1024;
    this.max_playlist_bytes = 256 * 1024;
    this.stall_ms = 15000;
    this.broadcast_limit = 20;

    this.relay_publickey = '';
    this.hls_token = '';
    this.broadcast_state = 'idle';
    this.resuming = false;
    this.resume_started = false;
    this.resume_stream = null;
    this.resume_timer = null;
    this.detail = '';
    this.playlist_ready = false;
    this.on_status = null;
    this.codecs_ready = false;
    this.library_promise = null;
    this.accept_uploads = false;
    this.capture_generation = 0;
    this.shutdown_promise = null;
    this.pending_uploads = new Set();
    this.display_stream = null;
    this.hls_output = null;
    this.video_source = null;
    this.audio_source = null;
    this.audio_context = null;
    this.audio_mix = null;
    this.mix_nodes = new Map();
    this.segment_runner = null;
    this.playlist_chain = Promise.resolve();
    this.reserve_promise = null;
    this.sync_audio_mix = () => this.refreshCallMix();
    this.on_capture_ended = () => {
      if (this.shutdown_promise) return;
      if (this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting') this.stopBroadcast();
    };

    this.hls_tokens = new Map();
    this.broadcasts = new Map();
    this.expiry_timer = null;
    if (!mod?.app?.BROWSER) {
      this.loadTokens();
      this.expiry_timer = setInterval(() => this.expireStaleBroadcasts(), 5000);
      this.expiry_timer.unref?.();
    }
  }

  label() {
    return LABELS[this.broadcast_state] || this.broadcast_state;
  }

  playlistUrl() {
    if (!this.hls_token || typeof location === 'undefined' || !location.origin) return '';
    return `${location.origin}/videocall/x-hls/${this.hls_token}/live.m3u8`;
  }

  notify() {
    if (typeof this.on_status === 'function') this.on_status();
  }

  setState(state, detail) {
    this.broadcast_state = state;
    this.detail = detail || '';
    log('info', `state ${state}`, { ready: this.playlist_ready === true });
    if (state === 'broadcasting' || (state === 'error' && this.resume_started)) {
      this.finishResume();
    }
    this.notify();
    this.mod?.setBroadcasting?.();
    if (this.mod?.persistBroadcastState) this.mod.persistBroadcastState();
    else this.mod?.persistCallState?.();
  }

  library() {
    if (!this.library_promise) this.library_promise = import('mediabunny');
    return this.library_promise;
  }

  async configure() {
    if (this.broadcast_state === 'preparing' || this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting' || this.broadcast_state === 'stopping') {
      return;
    }
    this.setState('preparing', 'Checking this browser.');
    try {
      const library = await this.library();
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
      this.codecs_ready = !!(video && audio);
      if (!this.codecs_ready) {
        const missing = [video ? '' : 'H.264 video', audio ? '' : 'AAC audio'].filter(Boolean);
        this.setState('error', `This browser cannot encode ${missing.join(' or ')} with WebCodecs.`);
        return;
      }
      if (this.broadcast_state !== 'preparing') return;
      await this.reserveUrl();
    } catch (err) {
      log('error', 'codec check failed', { message: err?.message || 'error' });
      this.codecs_ready = false;
      this.setState('error', 'This browser cannot encode a Twitter stream.');
    }
  }

  noteRelay(publickey) {
    if (!publickey) return;
    if (this.relay_publickey) {
      this.continueResume();
      return;
    }
    this.relay_publickey = publickey;
    this.continueResume();
    if (this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting' || this.broadcast_state === 'stopping' || this.broadcast_state === 'preparing') {
      this.notify();
      return;
    }
    if (this.codecs_ready && !this.hls_token) {
      this.reserveUrl();
      return;
    }
    if (this.hls_token) {
      this.setState('ready', RESERVED);
      return;
    }
    this.notify();
  }

  forgetRelay(publickey) {
    if (!publickey || this.relay_publickey !== publickey) return;
    this.relay_publickey = '';
    if (this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting' || this.broadcast_state === 'stopping') {
      this.fail('The Twitter relay disconnected. Start again to publish the playlist.');
      return;
    }
    if (this.broadcast_state !== 'preparing' && this.broadcast_state !== 'stopping') {
      this.setState('error', NO_RELAY);
    }
  }

  async reserveUrl() {
    if (this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting' || this.broadcast_state === 'stopping') return;
    if (this.reserve_promise) return this.reserve_promise;
    this.reserve_promise = this.claimUrl(false);
    try {
      await this.reserve_promise;
    } finally {
      this.reserve_promise = null;
    }
  }

  async claimUrl(capturing) {
    if (!this.relay_publickey) {
      this.setState('error', NO_RELAY);
      return false;
    }
    if (!capturing) this.setState('preparing', 'Getting your link from the server.');
    const opened = await this.reservePlaylist();
    if (this.broadcast_state === 'stopping' || (capturing && this.shutdown_promise)) return false;
    if (!opened?.ok || !TOKEN_PATTERN.test(opened.token || '')) {
      const message = opened?.error === 'full'
        ? 'This server is already hosting the maximum number of Twitter broadcasts.'
        : opened?.error === 'disabled'
          ? 'This server is not offering Twitter streaming.'
          : 'The server did not reserve a playlist URL.';
      this.setState('error', message);
      return false;
    }
    this.hls_token = opened.token;
    this.playlist_ready = false;
    if (!capturing) this.setState('ready', RESERVED);
    return true;
  }

  async startBroadcast(stream) {
    if (this.shutdown_promise || ['preparing', 'starting', 'broadcasting', 'stopping'].includes(this.broadcast_state)) {
      stream?.getTracks?.().forEach((track) => track.stop?.());
      return;
    }
    if (!this.relay_publickey) {
      if (this.resuming) return;
      this.setState('error', NO_RELAY);
      return;
    }
    if (!stream) {
      const devices = globalThis.navigator?.mediaDevices;
      if (!devices?.getDisplayMedia) {
        this.setState('error', 'This browser cannot share a screen.');
        return;
      }
    }
    this.setState('starting', CONNECTING);
    const claimed = await this.claimUrl(true);
    if (!claimed) {
      stream?.getTracks?.().forEach((track) => track.stop?.());
      return;
    }
    this.accept_uploads = true;
    this.setState('starting', WAITING_CAPTURE);
    try {
      await this.startCapture(stream);
    } catch (err) {
      if (!this.shutdown_promise) this.fail('The broadcast could not be started.');
    }
  }

  stopBroadcast() {
    if (this.broadcast_state !== 'starting' && this.broadcast_state !== 'broadcasting') return this.shutdown_promise;
    return this.finishBroadcast('');
  }

  fail(message) {
    const resumed = this.resuming || this.mod?.twitterResumePending;
    this.finishResume();
    if (this.shutdown_promise) return this.shutdown_promise;
    if (this.broadcast_state !== 'starting' && this.broadcast_state !== 'broadcasting' && !this.hls_output && !this.display_stream) {
      this.playlist_ready = false;
      this.setState('error', message);
      if (resumed) this.announceResumeFailed();
      return this.closeBroadcast();
    }
    if (resumed) this.announceResumeFailed();
    return this.finishBroadcast(message);
  }

  restoreBroadcast(stream) {
    if (this.resume_started || this.resuming || this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting') {
      stream?.getTracks?.().forEach((track) => track.stop?.());
      return;
    }
    this.resume_started = true;
    this.resuming = true;
    this.resume_stream = stream || null;
    this.resume_timer = setTimeout(() => {
      if (!this.resuming || this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting') return;
      log('warn', 'resume timed out before a relay connected');
      this.fail('The Twitter stream could not be continued.');
    }, 20000);
    log('info', 'resume scheduled after the call continued');
    this.mod?.setBroadcasting?.();
    this.continueResume();
  }

  continueResume() {
    if (!this.resuming || !this.relay_publickey) return;
    this.resuming = false;
    clearTimeout(this.resume_timer);
    this.resume_timer = null;
    const stream = this.resume_stream;
    this.resume_stream = null;
    this.startBroadcast(stream);
  }

  finishResume() {
    this.resuming = false;
    clearTimeout(this.resume_timer);
    this.resume_timer = null;
    if (this.resume_stream) {
      this.resume_stream.getTracks?.().forEach((track) => track.stop?.());
      this.resume_stream = null;
    }
    this.mod?.clearTwitterResume?.();
  }

  announceResumeFailed() {
    if (this.mod?.app?.BROWSER != 1) return;
    const tell = globalThis.siteMessage || this.mod.app.browser?.siteMessage;
    if (typeof tell !== 'function') return;
    tell('The Twitter stream could not be continued.', 4000);
  }

  finishBroadcast(message) {
    if (this.shutdown_promise) return this.shutdown_promise;
    this.shutdown_promise = (async () => {
      await Promise.resolve();
      await this.teardown(message);
    })().finally(() => {
      this.shutdown_promise = null;
    });
    return this.shutdown_promise;
  }

  async teardown(message) {
    this.setState('stopping', 'Stopping the broadcast.');
    this.stopInputs();
    const output = this.hls_output;
    const video_source = this.video_source;
    const audio_source = this.audio_source;
    this.video_source = null;
    this.audio_source = null;
    this.hls_output = null;
    try {
      video_source?.close?.();
      audio_source?.close?.();
      if (output) {
        await Promise.race([
          output.finalize(),
          new Promise((resolve) => setTimeout(resolve, 5000))
        ]);
      }
    } catch (err) {
      log('error', 'output finalize failed', { message: err?.message || 'error' });
      try {
        await output?.cancel?.();
      } catch (cancel_err) {
        log('error', 'output cancel failed', { message: cancel_err?.message || 'error' });
      }
    }
    while (this.pending_uploads.size) {
      await Promise.allSettled([...this.pending_uploads]);
    }
    this.accept_uploads = false;
    this.capture_generation += 1;
    await this.closeBroadcast();
    this.releaseAudioMix();
    this.segment_runner = null;
    this.playlist_chain = Promise.resolve();
    this.playlist_ready = false;
    if (message) this.setState('error', message);
    else this.setState(this.codecs_ready ? 'ready' : 'idle', STOPPED);
  }

  stopInputs() {
    const stream = this.display_stream;
    this.display_stream = null;
    for (const track of stream?.getTracks?.() || []) {
      track.removeEventListener('ended', this.on_capture_ended);
      track.stop();
    }
  }

  async reservePlaylist() {
    return this.post(REQUEST_OPEN, {});
  }

  async closeBroadcast() {
    if (!this.hls_token || !this.relay_publickey) return { ok: true };
    return this.post(REQUEST_CLOSE, { token: this.hls_token });
  }

  async sendSegment(name, bytes) {
    return this.sendFile(REQUEST_SEGMENT, name, bytes);
  }

  async sendPlaylist(name, bytes) {
    return this.sendFile(REQUEST_PLAYLIST, name, bytes);
  }

  async sendFile(request, name, bytes) {
    const generation = this.capture_generation;
    if (!this.accept_uploads || !FILE_PATTERN.test(name)) return { ok: false, error: 'invalid-payload' };
    const body = Buffer.from(bytes).toString('base64');
    for (let attempt = 0; attempt < RETRY_DELAYS.length; attempt += 1) {
      if (generation !== this.capture_generation || !this.accept_uploads) return { ok: false, error: 'aborted' };
      if (RETRY_DELAYS[attempt]) await wait(RETRY_DELAYS[attempt]);
      if (generation !== this.capture_generation || !this.accept_uploads) return { ok: false, error: 'aborted' };
      const response = await this.post(request, { name, token: this.hls_token, body });
      if (generation !== this.capture_generation) return { ok: false, error: 'aborted' };
      if (response?.ok) {
        this.noteReady(response.ready === true);
        return response;
      }
      if (response?.error === 'invalid-payload' || response?.error === 'forbidden' || response?.error === 'disabled' || response?.error === 'full') {
        this.fail(response.error === 'disabled' ? 'This server is not offering Twitter HLS hosting.' : 'The server rejected the upload.');
        return response;
      }
    }
    this.fail('The server did not accept the HLS upload.');
    return { ok: false, error: 'upstream-failed' };
  }

  noteReady(ready) {
    if (this.broadcast_state !== 'starting' && this.broadcast_state !== 'broadcasting') return;
    this.playlist_ready = ready === true;
    if (this.broadcast_state === 'starting') {
      this.setState('broadcasting', ready ? '' : BUILDING);
      return;
    }
    this.detail = ready ? '' : BUILDING;
    this.notify();
  }

  async post(request, data) {
    const send = this.mod?.app?.network?.sendRequest;
    if (typeof send !== 'function' || !this.relay_publickey) return { ok: false, error: 'relay-missing' };
    try {
      let response;
      const returned = await send.call(this.mod.app.network, request, data, (message) => {
        response = message;
      }, { publicKey: this.relay_publickey });
      if (response === undefined) response = returned;
      if (!response || response.err) return { ok: false, error: 'upstream-failed' };
      return response;
    } catch (err) {
      log('error', 'relay request failed', { request, message: err?.message || 'error' });
      return { ok: false, error: 'upstream-failed' };
    }
  }

  trackUpload(promise) {
    const tracked = Promise.resolve(promise).finally(() => {
      this.pending_uploads.delete(tracked);
    });
    this.pending_uploads.add(tracked);
    return tracked;
  }

  async startCapture(provided) {
    const generation = this.capture_generation;
    let stream = provided || null;
    try {
      if (!stream) stream = await requestDisplayMedia(twitterCaptureConstraints());
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'AbortError') {
        this.fail('Screen sharing was cancelled.');
        return;
      }
      this.fail('This browser cannot share a screen.');
      return;
    }
    if (generation !== this.capture_generation || this.shutdown_promise) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    const video = stream.getTracks().find((track) => track.kind === 'video' && track.readyState === 'live');
    const audio = stream.getTracks().find((track) => track.kind === 'audio' && track.readyState === 'live');
    if (!video) {
      stream.getTracks().forEach((track) => track.stop());
      this.fail('The selected surface has no video.');
      return;
    }
    this.display_stream = stream;
    video.addEventListener('ended', this.on_capture_ended);
    this.setState('starting', ENCODER);
    const library = await this.library();
    if (generation !== this.capture_generation || this.shutdown_promise) return;
    await this.openOutput(library, video, audio, generation);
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

  beginAudioMix() {
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!this.callMixTracks().length || typeof Context !== 'function') return null;
    try {
      this.releaseAudioMix();
      this.audio_context = new Context();
      this.audio_mix = this.audio_context.createMediaStreamDestination();
      this.refreshCallMix();
      const connection = this.mod?.app?.connection;
      if (connection?.on) {
        for (const change of ['added', 'updated', 'removed']) {
          connection.on('videocall-stream-' + change, this.sync_audio_mix);
        }
      }
      this.audio_context.resume?.().catch?.(() => {});
      const mixed = this.audio_mix.stream.getAudioTracks?.()[0];
      if (!mixed) {
        this.releaseAudioMix();
        return null;
      }
      return mixed;
    } catch (err) {
      this.releaseAudioMix();
      return null;
    }
  }

  refreshCallMix() {
    if (!this.audio_context || !this.audio_mix) return;
    const wanted = new Set(this.callMixTracks());
    for (const [track, node] of this.mix_nodes) {
      if (wanted.has(track)) continue;
      try {
        node.disconnect();
      } catch (err) {}
      this.mix_nodes.delete(track);
    }
    for (const track of wanted) {
      if (this.mix_nodes.has(track)) continue;
      try {
        const node = this.audio_context.createMediaStreamSource(new MediaStream([track]));
        node.connect(this.audio_mix);
        this.mix_nodes.set(track, node);
      } catch (err) {}
    }
  }

  releaseAudioMix() {
    const connection = this.mod?.app?.connection;
    if (connection?.removeListener) {
      for (const change of ['added', 'updated', 'removed']) {
        connection.removeListener('videocall-stream-' + change, this.sync_audio_mix);
      }
    }
    for (const node of this.mix_nodes.values()) {
      try {
        node.disconnect();
      } catch (err) {}
    }
    this.mix_nodes.clear();
    const mix = this.audio_mix;
    this.audio_mix = null;
    const context = this.audio_context;
    this.audio_context = null;
    for (const track of mix?.stream?.getAudioTracks?.() || []) track.stop?.();
    context?.close?.().catch?.(() => {});
  }

  async openOutput(library, video, audio, generation) {
    const call_tracks = this.callMixTracks();
    let audible = null;
    if (call_tracks.length) {
      audible = this.beginAudioMix();
      if (!audible) {
        this.fail('The call audio could not be mixed.');
        return;
      }
      audio?.stop?.();
    } else if (audio) {
      audible = audio;
      audio.addEventListener?.('ended', this.on_capture_ended);
    } else {
      this.fail('The broadcast has no audio.');
      return;
    }
    let settings = {};
    try {
      settings = video.getSettings?.() || {};
    } catch (err) {
      settings = {};
    }
    const width = Number(settings.width);
    const height = Number(settings.height);
    const within = width > 0 && height > 0 && width <= 1280 && height <= 720;
    const video_config = {
      codec: 'avc',
      bitrate: 2500000,
      latencyMode: 'realtime',
      keyFrameInterval: 2,
      sizeChangeBehavior: within ? 'passThrough' : 'contain'
    };
    if (!within) video_config.transform = { width: 1280, height: 720, fit: 'contain' };
    const session = this.mod.app.crypto.hash(Math.random().toString(16)).slice(0, 8);
    this.segment_runner = new library.ConcurrentRunner(5);
    this.playlist_chain = Promise.resolve();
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
    const source_config = {
      codec: 'avc',
      quality: new library.Quality({ bitrate: 2500000 }),
      latencyMode: 'realtime',
      keyFrameInterval: 2,
      sizeChangeBehavior: video_config.sizeChangeBehavior
    };
    if (video_config.transform) source_config.transform = video_config.transform;
    this.video_source = new library.MediaStreamVideoTrackSource(video, source_config, { frameRate: 30 });
    this.audio_source = new library.MediaStreamAudioTrackSource(audible, {
      codec: 'aac',
      quality: new library.Quality({ bitrate: 128000 })
    });
    this.hls_output = output;
    output.addVideoTrack(this.video_source);
    output.addAudioTrack(this.audio_source);
    this.video_source.errorPromise.catch((err) => {
      log('error', 'video encoding stopped', { message: err?.message || 'error' });
      if (this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting') this.fail('Video encoding stopped.');
    });
    this.audio_source.errorPromise.catch((err) => {
      log('error', 'audio encoding stopped', { message: err?.message || 'error' });
      if (this.broadcast_state === 'starting' || this.broadcast_state === 'broadcasting') this.fail('Audio encoding stopped.');
    });
    await output.start();
    if (generation !== this.capture_generation || this.shutdown_promise) return;
    if (!this.playlist_ready) this.setState('starting', PUBLISHING);
  }

  targetFor(library, request) {
    if (request.isRoot) return new library.NullTarget();
    const name = String(request.path || '').split('/').pop();
    const kind = name.endsWith('.m3u8') ? 'playlist' : 'segment';
    return new library.BufferTarget({
      onFinalize: (buffer) => {
        if (!this.accept_uploads || !FILE_PATTERN.test(name)) return Promise.resolve();
        const job = () => (kind === 'playlist' ? this.sendPlaylist(name, buffer) : this.sendSegment(name, buffer));
        if (kind === 'playlist') {
          this.playlist_chain = this.playlist_chain.then(job, job);
          return this.trackUpload(this.playlist_chain);
        }
        const queued = this.segment_runner ? this.segment_runner.run(job) : job();
        return this.trackUpload(queued);
      }
    });
  }

  shutdown() {
    if (this.expiry_timer) {
      clearInterval(this.expiry_timer);
      this.expiry_timer = null;
    }
    if (this.mod?.app?.BROWSER) return this.stopBroadcast();
    return Promise.resolve();
  }

  loadTokens() {
    if (this.mod?.app?.BROWSER) return;
    const saved = this.mod?.app?.options?.videocall?.twitter_hls_tokens;
    if (!saved || typeof saved !== 'object') return;
    for (const [publickey, token] of Object.entries(saved)) {
      if (typeof publickey === 'string' && publickey && TOKEN_PATTERN.test(token) && !this.hls_tokens.has(publickey)) {
        this.hls_tokens.set(publickey, token);
      }
    }
  }

  saveTokens() {
    const app = this.mod?.app;
    if (!app || app.BROWSER) return;
    if (!app.options || typeof app.options !== 'object') app.options = {};
    if (!app.options.videocall || typeof app.options.videocall !== 'object') app.options.videocall = {};
    const saved = {};
    for (const [publickey, token] of this.hls_tokens) saved[publickey] = token;
    app.options.videocall.twitter_hls_tokens = saved;
    app.storage?.saveOptions?.();
  }

  hostingEnabled() {
    if (typeof this.mod?.twitterRelayEnabled !== 'function') return false;
    return this.mod.twitterRelayEnabled() !== false;
  }

  peerKey(peer) {
    const publickey = peer?.publicKey || '';
    if (!publickey || (peer.status && peer.status !== 'connected')) return '';
    return publickey;
  }

  ownedBroadcast(peer, supplied) {
    const publickey = this.peerKey(peer);
    if (!publickey) return null;
    const token = this.hls_tokens.get(publickey);
    if (!token || !TOKEN_PATTERN.test(supplied || '') || supplied !== token) return null;
    const broadcast = this.broadcasts.get(token);
    if (!broadcast || broadcast.publickey !== publickey) return null;
    return broadcast;
  }

  liveCount() {
    let count = 0;
    for (const broadcast of this.broadcasts.values()) {
      if (broadcast.segments.size > 0) count += 1;
    }
    return count;
  }

  receiveOpen(txmsg, peer, callback) {
    const reply = (message) => {
      if (typeof callback === 'function') callback(message);
    };
    if (!this.hostingEnabled()) {
      reply({ ok: false, error: 'disabled' });
      return 1;
    }
    const publickey = this.peerKey(peer);
    if (!publickey) {
      reply({ ok: false, error: 'forbidden' });
      return 1;
    }
    let token = this.hls_tokens.get(publickey);
    if (!token) {
      if (this.liveCount() >= this.broadcast_limit) {
        reply({ ok: false, error: 'full' });
        return 1;
      }
      token = createToken(this.mod.app);
      this.hls_tokens.set(publickey, token);
      this.saveTokens();
    }
    const broadcast = {
      publickey,
      segments: new Map(),
      intended: [],
      playlist_text: '',
      ready: false,
      updated_at: Date.now()
    };
    this.broadcasts.set(token, broadcast);
    reply({ ok: true, token, ready: false });
    return 1;
  }

  receiveSegment(txmsg, peer, callback) {
    const reply = (message) => {
      if (typeof callback === 'function') callback(message);
    };
    if (!this.hostingEnabled()) {
      reply({ ok: false, error: 'disabled' });
      return 1;
    }
    const data = txmsg?.data || {};
    const broadcast = this.ownedBroadcast(peer, data.token);
    if (!broadcast) {
      reply({ ok: false, error: 'forbidden' });
      return 1;
    }
    if (!SEGMENT_PATTERN.test(String(data.name || ''))) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    const bytes = decodeBody(data.body);
    if (!bytes || bytes.length === 0 || bytes.length > this.max_segment_bytes) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    const sequence = sequenceOf(data.name);
    if (!Number.isFinite(sequence)) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    if (!broadcast.segments.has(data.name)) {
      broadcast.segments.set(data.name, { bytes, sequence, received_at: Date.now(), grace_until: 0 });
    }
    broadcast.updated_at = Date.now();
    this.trimStored(broadcast);
    const ready = this.rebuildPlaylist(broadcast);
    reply({ ok: true, ready });
    return 1;
  }

  receivePlaylist(txmsg, peer, callback) {
    const reply = (message) => {
      if (typeof callback === 'function') callback(message);
    };
    if (!this.hostingEnabled()) {
      reply({ ok: false, error: 'disabled' });
      return 1;
    }
    const data = txmsg?.data || {};
    const broadcast = this.ownedBroadcast(peer, data.token);
    if (!broadcast) {
      reply({ ok: false, error: 'forbidden' });
      return 1;
    }
    if (!/^[A-Za-z0-9_-]+\.m3u8$/.test(String(data.name || ''))) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    const bytes = decodeBody(data.body);
    if (!bytes || bytes.length === 0 || bytes.length > this.max_playlist_bytes) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    const intended = parsePlaylist(bytes);
    if (!intended) {
      reply({ ok: false, error: 'invalid-payload' });
      return 1;
    }
    this.mergeIntended(broadcast, intended);
    broadcast.updated_at = Date.now();
    const ready = this.rebuildPlaylist(broadcast);
    reply({ ok: true, ready });
    return 1;
  }

  receiveClose(txmsg, peer, callback) {
    const reply = (message) => {
      if (typeof callback === 'function') callback(message);
    };
    const data = txmsg?.data || {};
    const publickey = this.peerKey(peer);
    const token = publickey ? this.hls_tokens.get(publickey) : '';
    if (!publickey || !token || data.token !== token) {
      reply({ ok: false, error: 'forbidden' });
      return 1;
    }
    this.clearMedia(token);
    reply({ ok: true, ready: false });
    return 1;
  }

  clearMedia(token) {
    const broadcast = this.broadcasts.get(token);
    if (!broadcast) return;
    broadcast.segments.clear();
    broadcast.intended = [];
    broadcast.playlist_text = '';
    broadcast.ready = false;
    broadcast.updated_at = Date.now();
  }

  mergeIntended(broadcast, incoming) {
    const by_name = new Map((broadcast.intended || []).map((entry) => [entry.name, entry]));
    for (const entry of incoming) by_name.set(entry.name, entry);
    broadcast.intended = [...by_name.values()].sort((left, right) => left.sequence - right.sequence);
  }

  trimStored(broadcast) {
    const cap = this.segment_limit + this.grace_segments;
    if (broadcast.segments.size <= cap) return;
    const listed = new Set();
    const match = broadcast.playlist_text.match(/^[A-Za-z0-9_-]+\.ts$/gm) || [];
    for (const name of match) listed.add(name);
    const extra = [...broadcast.segments.entries()]
      .filter(([name]) => !listed.has(name))
      .sort((left, right) => left[1].received_at - right[1].received_at);
    while (broadcast.segments.size > cap && extra.length) {
      broadcast.segments.delete(extra.shift()[0]);
    }
  }

  rebuildPlaylist(broadcast) {
    const suffix = [];
    const intended = broadcast.intended || [];
    for (let index = intended.length - 1; index >= 0; index -= 1) {
      const entry = intended[index];
      const media = broadcast.segments.get(entry.name);
      if (!media?.bytes) break;
      if (suffix.length && entry.sequence + 1 !== suffix[0].sequence) break;
      suffix.unshift(entry);
    }
    if (suffix.length < this.minimum_segments) {
      broadcast.playlist_text = '';
      broadcast.ready = false;
      this.markGrace(broadcast, []);
      return false;
    }
    const listed = suffix.slice(-this.segment_limit);
    const longest = Math.max(1, ...listed.map((entry) => Math.ceil(entry.duration || 2)));
    const lines = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${longest}`,
      `#EXT-X-MEDIA-SEQUENCE:${listed[0].sequence}`
    ];
    for (const entry of listed) {
      const duration = Number.isFinite(entry.duration) ? entry.duration.toFixed(3) : '2.000';
      lines.push(`#EXTINF:${duration},`, entry.name);
    }
    broadcast.playlist_text = `${lines.join('\n')}\n`;
    broadcast.ready = true;
    this.markGrace(broadcast, listed);
    return true;
  }

  markGrace(broadcast, listed) {
    if (!listed.length) return;
    const names = new Set(listed.map((entry) => entry.name));
    const now = Date.now();
    for (const [name, media] of broadcast.segments) {
      if (names.has(name)) media.grace_until = 0;
    }
    const dropped = [...broadcast.segments.entries()]
      .filter(([name]) => !names.has(name))
      .sort((left, right) => right[1].received_at - left[1].received_at);
    dropped.forEach(([name, media], index) => {
      if (index < this.grace_segments) {
        if (!media.grace_until) media.grace_until = now + this.stall_ms;
      } else {
        broadcast.segments.delete(name);
      }
    });
  }

  expireStaleBroadcasts() {
    const now = Date.now();
    for (const [token, broadcast] of this.broadcasts) {
      if (now - broadcast.updated_at > this.stall_ms) {
        this.clearMedia(token);
        continue;
      }
      for (const [name, media] of broadcast.segments) {
        if (media.grace_until && media.grace_until <= now) broadcast.segments.delete(name);
      }
    }
  }

  servePlaylist(req, res) {
    const token = String(req.params?.token || '');
    const broadcast = this.publicBroadcast(token);
    if (!broadcast?.ready || !broadcast.playlist_text) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.end(broadcast.playlist_text);
  }

  serveSegment(req, res) {
    const token = String(req.params?.token || '');
    const name = String(req.params?.name || '');
    const broadcast = this.publicBroadcast(token);
    const media = broadcast && SEGMENT_PATTERN.test(name) ? broadcast.segments.get(name) : null;
    if (!media?.bytes) {
      res.statusCode = 404;
      res.end();
      return;
    }
    res.statusCode = 200;
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'no-store');
    res.end(media.bytes);
  }

  publicBroadcast(token) {
    if (!this.hostingEnabled() || !TOKEN_PATTERN.test(token)) return null;
    return this.broadcasts.get(token) || null;
  }

  setup() {
    return this.configure();
  }

  resumeAfterCall(stream) {
    return this.restoreBroadcast(stream);
  }

  openBroadcast() {
    return this.reservePlaylist();
  }
}

module.exports = Twitter;
