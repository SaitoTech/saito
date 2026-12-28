const Twitter = require('../../../mods/videocall/lib/twitter');

function peer(publickey) {
  return { publicKey: publickey, status: 'connected' };
}

function server() {
  const mod = {
    app: {
      BROWSER: 0,
      options: { videocall: { twitter_relay_enabled: true } },
      storage: { saveOptions: jest.fn() },
      crypto: {
        generateSecureRandomBytes(length) {
          return Buffer.alloc(length, 0xab);
        }
      }
    },
    twitterRelayEnabled() {
      return true;
    }
  };
  return new Twitter(mod);
}

function ask(method, twitter, data, who) {
  let response;
  twitter[method]({ data }, peer(who), (message) => {
    response = message;
  });
  return response;
}

function named(index) {
  return `sabc-${index}.ts`;
}

function encode(text) {
  return Buffer.from(text).toString('base64');
}

function playlist(from, count) {
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', '#EXT-X-TARGETDURATION:2', `#EXT-X-MEDIA-SEQUENCE:${from}`];
  for (let index = from; index < from + count; index += 1) lines.push('#EXTINF:2.000,', named(index));
  return encode(lines.join('\n') + '\n');
}

function response() {
  return {
    statusCode: 0,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    end(body) {
      this.body = body;
    }
  };
}

describe('Twitter HLS origin', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test('the playlist stays unpublished until five buffered segments exist, then only lists those segments', () => {
    const twitter = server();
    const opened = ask('receiveOpen', twitter, {}, 'peer-a');
    expect(opened.ok).toBe(true);
    expect(opened.token).toMatch(/^[a-f0-9]{32}$/);
    const early = response();
    twitter.servePlaylist({ params: { token: opened.token } }, early);
    expect(early.statusCode).toBe(404);
    const reserved = ask('receiveOpen', twitter, {}, 'peer-a');
    expect(reserved.token).toBe(opened.token);
    expect(reserved.ready).toBe(false);
    const still = response();
    twitter.servePlaylist({ params: { token: opened.token } }, still);
    expect(still.statusCode).toBe(404);

    ask('receivePlaylist', twitter, { token: opened.token, name: 'pabc.m3u8', body: playlist(1, 5) }, 'peer-a');
    for (let index = 1; index <= 4; index += 1) {
      const stored = ask('receiveSegment', twitter, { token: opened.token, name: named(index), body: encode(`bytes-${index}`) }, 'peer-a');
      expect(stored.ready).toBe(false);
    }
    const waiting = response();
    twitter.servePlaylist({ params: { token: opened.token } }, waiting);
    expect(waiting.statusCode).toBe(404);

    const ready = ask('receiveSegment', twitter, { token: opened.token, name: named(5), body: encode('bytes-5') }, 'peer-a');
    expect(ready.ready).toBe(true);
    const live = response();
    twitter.servePlaylist({ params: { token: opened.token } }, live);
    expect(live.statusCode).toBe(200);
    expect(live.headers['Content-Type']).toBe('application/vnd.apple.mpegurl');
    expect(live.headers['Cache-Control']).toBe('no-store');
    expect(live.body).toContain('#EXT-X-MEDIA-SEQUENCE:1');
    expect(live.body).not.toContain('#EXT-X-ENDLIST');
    for (let index = 1; index <= 5; index += 1) {
      expect(live.body).toContain(named(index));
      const file = response();
      twitter.serveSegment({ params: { token: opened.token, name: named(index) } }, file);
      expect(file.statusCode).toBe(200);
      expect(file.headers['Content-Type']).toBe('video/mp2t');
    }
    const missing = response();
    twitter.serveSegment({ params: { token: opened.token, name: named(9) } }, missing);
    expect(missing.statusCode).toBe(404);
    twitter.shutdown();
  });

  test('a peer cannot write or close another peer broadcast', () => {
    const twitter = server();
    const opened = ask('receiveOpen', twitter, {}, 'peer-a');
    const foreign = ask('receiveSegment', twitter, { token: opened.token, name: named(1), body: encode('nope') }, 'peer-b');
    expect(foreign).toEqual({ ok: false, error: 'forbidden' });
    const closed = ask('receiveClose', twitter, { token: opened.token }, 'peer-b');
    expect(closed).toEqual({ ok: false, error: 'forbidden' });
    expect(twitter.hls_tokens.get('peer-a')).toBe(opened.token);
    twitter.shutdown();
  });

  test('closing clears media and the next open keeps the same token', () => {
    const twitter = server();
    const opened = ask('receiveOpen', twitter, {}, 'peer-a');
    ask('receivePlaylist', twitter, { token: opened.token, name: 'pabc.m3u8', body: playlist(1, 5) }, 'peer-a');
    for (let index = 1; index <= 5; index += 1) {
      ask('receiveSegment', twitter, { token: opened.token, name: named(index), body: encode(`bytes-${index}`) }, 'peer-a');
    }
    ask('receiveClose', twitter, { token: opened.token }, 'peer-a');
    const after = response();
    twitter.servePlaylist({ params: { token: opened.token } }, after);
    expect(after.statusCode).toBe(404);
    const again = ask('receiveOpen', twitter, {}, 'peer-a');
    expect(again.token).toBe(opened.token);
    expect(again.ready).toBe(false);
    twitter.shutdown();
  });

  test('a playlist that arrives before its segments is not published early', () => {
    const twitter = server();
    const opened = ask('receiveOpen', twitter, {}, 'peer-a');
    const listed = ask('receivePlaylist', twitter, { token: opened.token, name: 'pabc.m3u8', body: playlist(1, 5) }, 'peer-a');
    expect(listed.ready).toBe(false);
    ask('receiveSegment', twitter, { token: opened.token, name: named(5), body: encode('late') }, 'peer-a');
    const partial = response();
    twitter.servePlaylist({ params: { token: opened.token } }, partial);
    expect(partial.statusCode).toBe(404);
    expect(partial.body).toBeUndefined();
    twitter.shutdown();
  });
});
