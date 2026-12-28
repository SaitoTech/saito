jest.mock('saito-js/lib/peer_service', () => ({
  default: class PeerService {
    constructor(data, service) {
      this.service = service;
    }
  }
}));

const fs = require('fs');
const Videocall = require('../../../mods/videocall/videocall');
const YouTube = require('../../../mods/videocall/lib/youtube');

const TARGET = 'https://a.upload.youtube.com/http_upload_hls?cid=super-secret&copy=0&file=';
const RELAY_UNAVAILABLE = 'YouTube streaming is unavailable because no connected server offers the relay.';

function browserYouTube() {
  const storage = { queryDatabase: jest.fn(), saveOptions: jest.fn() };
  const mod = {
    app: {
      BROWSER: 1,
      options: {},
      storage,
      network: { sendRequest: jest.fn() },
      crypto: { hash: (value) => require('crypto').createHash('sha256').update(String(value)).digest('hex') }
    }
  };
  const youtube = new YouTube(mod);
  youtube.onstatus = () => {};
  return youtube;
}

function serverYouTube() {
  const storage = { queryDatabase: jest.fn(), saveOptions: jest.fn() };
  const mod = {
    app: {
      BROWSER: 0,
      options: {},
      storage,
      crypto: { hash: (value) => require('crypto').createHash('sha256').update(String(value)).digest('hex') }
    }
  };
  return new YouTube(mod);
}

function peer(publicKey = 'relay-peer') {
  return { publicKey, status: 'connected' };
}

describe('YouTube HLS relay', () => {
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    delete global.fetch;
  });

  test('only a server advertises the relay, and the browser can replace a disconnected peer', () => {
    const server = Object.create(Videocall.prototype);
    server.app = { BROWSER: 0, options: { videocall: { youtube_relay_enabled: true } } };
    const browser = Object.create(Videocall.prototype);
    browser.app = { BROWSER: 1 };
    const youtube = browserYouTube();
    browser.youtube = youtube;

    expect(server.returnServices().map((service) => service.service)).toEqual([
      'videocall-youtube-hls-relay',
      'videocall-twitter-hls-relay'
    ]);
    expect(browser.returnServices()).toEqual([]);

    browser.onPeerServiceUp(browser.app, { publicKey: 'relay-a' }, { service: 'videocall-youtube-hls-relay' });
    browser.onPeerServiceUp(browser.app, { publicKey: 'relay-b' }, { service: 'videocall-youtube-hls-relay' });
    expect(youtube.relayPublicKey).toBe('relay-a');

    browser.onConnectionUnstable(browser.app, 'relay-b');
    expect(youtube.relayPublicKey).toBe('relay-a');
    browser.onConnectionUnstable(browser.app, 'relay-a');
    expect(youtube.relayPublicKey).toBe('');
    browser.onPeerServiceUp(browser.app, { publicKey: 'relay-b' }, { service: 'videocall-youtube-hls-relay' });
    expect(youtube.relayPublicKey).toBe('relay-b');
  });

  test('starting without a relay does not capture the screen', () => {
    const youtube = browserYouTube();
    global.navigator = { mediaDevices: { getDisplayMedia: jest.fn() } };
    youtube.startStream(TARGET);
    expect(global.navigator.mediaDevices.getDisplayMedia).not.toHaveBeenCalled();
    expect(youtube.state).toBe('error');
    expect(youtube.detail).toBe(RELAY_UNAVAILABLE);
  });

  test('a resumed stream waits for the relay and reports when it cannot continue', () => {
    jest.useFakeTimers();
    const youtube = browserYouTube();
    const tell = jest.fn();
    global.siteMessage = tell;
    global.navigator = { mediaDevices: { getDisplayMedia: jest.fn() } };

    youtube.resumeAfterCall(TARGET);

    expect(youtube.resuming).toBe(true);
    expect(global.navigator.mediaDevices.getDisplayMedia).not.toHaveBeenCalled();
    expect(youtube.state).not.toBe('error');

    jest.advanceTimersByTime(20000);

    expect(youtube.resuming).toBe(false);
    expect(tell).toHaveBeenCalledWith('The YouTube stream could not be continued.', 4000);
    expect(global.navigator.mediaDevices.getDisplayMedia).not.toHaveBeenCalled();
    delete global.siteMessage;
  });

  test('uploads go only to the selected peer and preserve the original bytes', async () => {
    const logged = [];
    for (const level of ['info', 'warn', 'error']) {
      jest.spyOn(console, level).mockImplementation((...args) => logged.push(args.join(' ')));
    }
    const youtube = browserYouTube();
    youtube.relayPublicKey = 'relay-a';
    youtube.state = 'starting';
    youtube.generation = 4;
    youtube.controller = new AbortController();
    youtube.ingestionUrl = TARGET;
    const calls = [];
    youtube.mod.app.network.sendRequest = jest.fn(async (name, data, callback, publicKey) => {
      calls.push({ name, data, publicKey });
      return callback({ ok: true, status: 202, headers: { 'content-type': 'text/plain' }, body: 'accepted' });
    });

    await youtube.send('segment', 'sabc-1.ts', Buffer.from('segment-bytes'), 4);

    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('videocall-youtube-hls-relay');
    expect(calls[0].publicKey).toEqual({ publicKey: 'relay-a' });
    expect(calls[0].data.action).toBe('upload');
    expect(calls[0].data.kind).toBe('segment');
    expect(Buffer.from(calls[0].data.body, 'base64').toString()).toBe('segment-bytes');
    expect(calls[0].data.target).toBe(TARGET);
    expect(youtube.state).toBe('broadcasting');
    expect(logged.join('\n')).not.toContain('super-secret');
  });

  test('a validated stream URL is stored for the next broadcast', () => {
    const youtube = browserYouTube();
    youtube.relayPublicKey = 'relay-a';
    global.navigator = {
      mediaDevices: {
        getDisplayMedia: () => Promise.reject(Object.assign(new Error('cancel'), { name: 'AbortError' }))
      }
    };

    youtube.startStream(TARGET);

    expect(youtube.savedIngestion()).toBe(TARGET);
    expect(youtube.mod.app.storage.saveOptions).toHaveBeenCalledTimes(1);
    youtube.rememberIngestion(TARGET);
    expect(youtube.mod.app.storage.saveOptions).toHaveBeenCalledTimes(1);
  });

  test('the swarmcast control opens YouTube while that broadcast is running', () => {
    const mod = Object.create(Videocall.prototype);
    const render = jest.fn();
    mod.youtube = { state: 'broadcasting' };
    mod.youtubeOverlay = { render };
    mod._swarmcasts = { showSetup: jest.fn() };

    mod.showSwarmcast();
    expect(render).toHaveBeenCalledTimes(1);
    expect(mod._swarmcasts.showSetup).not.toHaveBeenCalled();

    mod.youtube.state = 'ready';
    mod.showSwarmcast();
    expect(mod._swarmcasts.showSetup).toHaveBeenCalledTimes(1);
  });

  test('a YouTube acknowledgement is accepted from the callback when the request promise is empty', async () => {
    const youtube = browserYouTube();
    youtube.relayPublicKey = 'relay-a';
    youtube.state = 'starting';
    youtube.generation = 4;
    youtube.controller = new AbortController();
    youtube.ingestionUrl = TARGET;
    const calls = [];
    youtube.mod.app.network.sendRequest = jest.fn(async (name, data, callback) => {
      calls.push(data);
      callback({ ok: true, status: 200, headers: {}, body: '' });
    });

    await youtube.send('segment', 'sabc-1.ts', Buffer.from('segment-bytes'), 4);

    expect(calls).toHaveLength(1);
    expect(youtube.state).toBe('broadcasting');
  });

  test('a late acknowledgement cannot update a newer broadcast', async () => {
    const youtube = browserYouTube();
    youtube.relayPublicKey = 'relay-a';
    youtube.state = 'starting';
    youtube.generation = 2;
    youtube.controller = new AbortController();
    youtube.ingestionUrl = TARGET;
    let finish;
    youtube.mod.app.network.sendRequest = jest.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = youtube.send('segment', 'sabc-1.ts', Buffer.from('segment-bytes'), 2);
    await Promise.resolve();
    youtube.generation += 1;
    finish({ ok: true, status: 202, headers: {}, body: '' });
    await pending;
    expect(youtube.state).toBe('starting');
  });

  test('stopping cancels the outstanding package and allows another start', async () => {
    const youtube = browserYouTube();
    youtube.relayPublicKey = 'relay-a';
    youtube.codecsReady = true;
    youtube.state = 'starting';
    youtube.controller = new AbortController();
    youtube.packageIds.add('package-1');
    const sent = [];
    youtube.mod.app.network.sendRequest = jest.fn(async (name, data) => {
      sent.push(data);
      return { ok: true };
    });
    let picks = 0;
    global.navigator = {
      mediaDevices: {
        getDisplayMedia: () => {
          picks += 1;
          return new Promise(() => {});
        }
      }
    };

    youtube.stopStream();
    await youtube.releasePromise;
    expect(sent).toEqual([{ action: 'cancel', id: 'package-1' }]);
    expect(youtube.releasePromise).toBeNull();
    expect(youtube.state).toBe('ready');

    youtube.startStream(TARGET);
    expect(picks).toBe(1);
    expect(youtube.state).toBe('starting');
  });

  test('the server forwards original bytes and returns the YouTube status', async () => {
    const youtube = serverYouTube();
    const writeFile = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {});
    const appendFile = jest.spyOn(fs, 'appendFileSync').mockImplementation(() => {});
    let forwarded;
    global.fetch = jest.fn(async (url, options) => {
      forwarded = { url, method: options.method, body: Buffer.from(options.body).toString() };
      return {
        status: 202,
        headers: { get: (name) => (name === 'content-type' ? 'text/plain' : '') },
        text: async () => 'ok'
      };
    });
    const callback = jest.fn();
    const before = JSON.stringify(youtube.mod.app.options);

    const result = await youtube.receiveRelay(
      {
        data: {
          action: 'upload',
          id: 'package-9',
          kind: 'playlist',
          name: 'pabc.m3u8',
          target: TARGET,
          body: Buffer.from('playlist-bytes').toString('base64')
        }
      },
      peer(),
      callback
    );

    expect(result).toBe(1);
    expect(forwarded).toEqual({
      url: TARGET + 'pabc.m3u8',
      method: 'POST',
      body: 'playlist-bytes'
    });
    expect(callback).toHaveBeenCalledWith(expect.objectContaining({ ok: true, status: 202 }));
    expect(youtube.inflight.size).toBe(0);
    expect(youtube.mod.app.options).toEqual(JSON.parse(before));
    expect(youtube.mod.app.storage.queryDatabase).not.toHaveBeenCalled();
    expect(youtube.mod.app.storage.saveOptions).not.toHaveBeenCalled();
    expect(writeFile).not.toHaveBeenCalled();
    expect(appendFile).not.toHaveBeenCalled();
  });

  test('the server rejects invalid destinations, names, encoding, and size', async () => {
    const youtube = serverYouTube();
    global.fetch = jest.fn();
    const cases = [
      { name: 'ok.ts', target: 'https://evil.example/http_upload_hls?file=', body: Buffer.from('a').toString('base64'), error: 'invalid-target' },
      { name: 'ok.ts', target: 'http://a.upload.youtube.com/http_upload_hls?file=', body: Buffer.from('a').toString('base64'), error: 'invalid-target' },
      { name: 'ok.ts', target: 'https://a.upload.youtube.com/other?file=', body: Buffer.from('a').toString('base64'), error: 'invalid-target' },
      { name: '../secret.ts', target: TARGET, body: Buffer.from('a').toString('base64'), error: 'invalid-payload' },
      { name: 'ok.ts', target: TARGET, body: '****', error: 'invalid-payload' },
      { name: 'ok.ts', target: TARGET, body: Buffer.alloc(8 * 1024 * 1024 + 1).toString('base64'), error: 'invalid-payload' }
    ];
    for (const item of cases) {
      const callback = jest.fn();
      await youtube.receiveRelay(
        { data: { action: 'upload', id: 'bad', kind: 'segment', name: item.name, target: item.target, body: item.body } },
        peer(),
        callback
      );
      expect(callback).toHaveBeenCalledWith({ ok: false, error: item.error });
    }
    expect(global.fetch).not.toHaveBeenCalled();
    expect(youtube.inflight.size).toBe(0);
  });

  test('cancel and peer disconnect abort the outbound upload and release its state', async () => {
    const youtube = serverYouTube();
    global.fetch = jest.fn((url, options) => {
      return new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        });
      });
    });
    const callback = jest.fn();
    const pending = youtube.receiveRelay(
      {
        data: {
          action: 'upload',
          id: 'live-1',
          kind: 'segment',
          name: 'sabc-1.ts',
          target: TARGET,
          body: Buffer.from('segment-bytes').toString('base64')
        }
      },
      peer('relay-peer'),
      callback
    );
    await Promise.resolve();
    expect(youtube.inflight.size).toBe(1);
    youtube.abortPeer('relay-peer');
    await pending;
    expect(callback).toHaveBeenCalledWith({ ok: false, error: 'aborted' });
    expect(youtube.inflight.size).toBe(0);

    const cancel = jest.fn();
    const hanging = youtube.receiveRelay(
      {
        data: {
          action: 'upload',
          id: 'live-2',
          kind: 'segment',
          name: 'sabc-2.ts',
          target: TARGET,
          body: Buffer.from('segment-bytes').toString('base64')
        }
      },
      peer('relay-peer'),
      () => {}
    );
    await Promise.resolve();
    await youtube.receiveRelay({ data: { action: 'cancel', id: 'live-2' } }, peer('relay-peer'), cancel);
    await hanging;
    expect(cancel).toHaveBeenCalledWith({ ok: true });
    expect(youtube.inflight.size).toBe(0);
  });

  test('the YouTube relay setting defaults on, persists an explicit off, and gates advertisement', async () => {
    const storage = { saveOptions: jest.fn() };
    const app = {
      BROWSER: 0,
      options: {
        store: { web3: { enabled: true, treasury_publickey: 'mixin-treasury' } },
        mixin: { api_key: 'leave-this-alone' }
      },
      storage: { ...storage, returnFileSystem: () => null },
      wallet: { getPublicKey: async () => 'server-key' },
      connection: { on() {} },
      modules: { returnModule() { return null; } }
    };
    const created = Object.create(Videocall.prototype);
    created.app = app;
    created.events = [];
    created.dependencies = [];
    await created.initialize(app);
    expect(created.youtubeRelayEnabled()).toBe(true);
    expect(created.twitterRelayEnabled()).toBe(true);
    expect(created.returnServices().map((service) => service.service)).toEqual([
      'videocall-youtube-hls-relay',
      'videocall-twitter-hls-relay'
    ]);
    expect(app.options.videocall?.youtube_relay_enabled).toBeUndefined();
    expect(storage.saveOptions).not.toHaveBeenCalled();

    created.saveYoutubeRelayEnabled(false);
    expect(storage.saveOptions).toHaveBeenCalledTimes(1);
    expect(created.returnServices().map((service) => service.service)).toEqual(['videocall-twitter-hls-relay']);
    expect(app.options.store.web3).toEqual({ enabled: true, treasury_publickey: 'mixin-treasury' });
    expect(app.options.mixin).toEqual({ api_key: 'leave-this-alone' });

    const restarted = Object.create(Videocall.prototype);
    restarted.app = app;
    restarted.events = [];
    restarted.dependencies = [];
    await restarted.initialize(app);
    expect(restarted.youtubeRelayEnabled()).toBe(false);
    expect(restarted.twitterRelayEnabled()).toBe(true);
    expect(restarted.returnServices().map((service) => service.service)).toEqual(['videocall-twitter-hls-relay']);
    expect(app.options.videocall.session).toBeUndefined();

    restarted.saveYoutubeRelayEnabled(true);
    expect(restarted.returnServices().map((service) => service.service)).toEqual([
      'videocall-youtube-hls-relay',
      'videocall-twitter-hls-relay'
    ]);
    expect(app.options.videocall.youtube_relay_enabled).toBe(true);
    expect(app.options.store.web3).toEqual({ enabled: true, treasury_publickey: 'mixin-treasury' });
  });

  test('a disabled relay refuses a peer that already discovered the service', async () => {
    const youtube = serverYouTube();
    youtube.mod.youtubeRelayEnabled = () => false;
    global.fetch = jest.fn();
    const callback = jest.fn();
    const result = await youtube.receiveRelay(
      {
        data: {
          action: 'upload',
          id: 'already-discovered',
          kind: 'segment',
          name: 'sabc-1.ts',
          target: TARGET,
          body: Buffer.from('segment-bytes').toString('base64')
        }
      },
      peer('previously-selected'),
      callback
    );
    expect(result).toBe(1);
    expect(callback).toHaveBeenCalledWith({ ok: false, error: 'relay-disabled' });
    expect(global.fetch).not.toHaveBeenCalled();
    expect(youtube.inflight.size).toBe(0);
  });

  test('Videocall routes a server relay transaction to the YouTube helper', async () => {
    const videocall = Object.create(Videocall.prototype);
    videocall.app = { BROWSER: 0 };
    videocall.youtube = { receiveRelay: jest.fn(async () => 1) };
    const tx = { returnMessage: () => ({ request: 'videocall-youtube-hls-relay', data: { action: 'cancel', id: 'x' } }) };
    const callback = jest.fn();
    const result = await videocall.handlePeerTransaction(videocall.app, tx, peer(), callback);
    expect(result).toBe(1);
    expect(videocall.youtube.receiveRelay).toHaveBeenCalledWith(tx.returnMessage(), peer(), callback);
  });

  test('the youtube mix takes every live call audio track and not the display capture', () => {
    const connected = [];
    const local = { readyState: 'live' };
    const remote = { readyState: 'live' };
    const ended = { readyState: 'ended' };
    const presentation = { readyState: 'live' };
    const displayCapture = { readyState: 'live', stop: jest.fn() };
    class FakeNode {
      connect() {
        connected.push(this.track);
      }
      disconnect() {}
    }
    global.MediaStream = class MediaStream {
      constructor(tracks) {
        this.tracks = tracks;
      }
      getAudioTracks() {
        return this.tracks;
      }
    };
    global.AudioContext = class {
      createMediaStreamSource(stream) {
        return Object.assign(new FakeNode(), { track: stream.tracks[0] });
      }
      createMediaStreamDestination() {
        return { stream: new MediaStream([{ readyState: 'live', stop() {} }]) };
      }
      resume() {
        return Promise.resolve();
      }
    };
    const youtube = browserYouTube();
    youtube.attemptId = 'mix';
    youtube.mod.app.connection = { on: jest.fn(), removeListener: jest.fn() };
    youtube.mod.streams = {
      list() {
        return [
          { kind: 'camera', origin: 'local', session: 'call', mediaStream: { getAudioTracks: () => [local, ended] } },
          { kind: 'camera', origin: 'remote', session: 'call', mediaStream: { getAudioTracks: () => [remote] } },
          { kind: 'display', session: 'call', mediaStream: { getAudioTracks: () => [presentation] } },
          { kind: 'composite', session: 'call', mediaStream: { getAudioTracks: () => [{ readyState: 'live' }] } }
        ];
      }
    };

    expect(youtube.callMixTracks()).toEqual([local, remote, presentation]);
    const mixed = youtube.beginAudioMix();
    expect(mixed).toBeTruthy();
    expect(connected).toEqual([local, remote, presentation]);
    expect(connected).not.toContain(displayCapture);
    youtube.releaseAudioMix();
    delete global.MediaStream;
    delete global.AudioContext;
  });
});
