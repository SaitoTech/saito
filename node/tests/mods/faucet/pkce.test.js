const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { createPkce } = require('../../../mods/faucet/lib/oauth/twitter');

function base64Url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function pkceApp() {
  let n = 0;
  return {
    crypto: {
      generateSecureRandomBytes(length) {
        n += 1;
        assert.equal(length, 32);
        return Buffer.alloc(length, n);
      }
    }
  };
}

test('PKCE verifier is 32 bytes and the challenge is SHA-256 of that string', async () => {
  const app = pkceApp();
  const pending = createPkce(app);
  assert.equal(pending instanceof Promise, true);
  const first = await pending;
  const second = await createPkce(app);
  for (const pkce of [first, second]) {
    assert.match(pkce.code_verifier, /^[A-Za-z0-9_-]+$/);
    assert.match(pkce.code_challenge, /^[A-Za-z0-9_-]+$/);
    const raw = Buffer.from(pkce.code_verifier, 'base64url');
    assert.equal(raw.length, 32);
    assert.equal(
      pkce.code_challenge,
      base64Url(crypto.createHash('sha256').update(pkce.code_verifier).digest())
    );
  }
  assert.notEqual(first.code_verifier, second.code_verifier);
  assert.notEqual(first.code_challenge, second.code_challenge);
});

test('the Twitter OAuth route awaits PKCE before redirecting', async () => {
  const FaucetOAuth = require('../../../mods/faucet/lib/oauth');
  const app = pkceApp();
  const oauth = new FaucetOAuth(app, { returnSlug: () => 'faucet' });
  const routes = {};
  oauth.attachRoutes({
    get(route, handler) {
      routes[route] = handler;
    }
  });
  const result = await new Promise((resolve, reject) => {
    const req = {
      query: { publickey: 'pk' },
      protocol: 'https',
      headers: { host: 'saito.io' }
    };
    const res = {
      finished: false,
      writableEnded: false,
      setHeader(name, value) {
        if (name === 'Set-Cookie') this.cookie = value;
      },
      redirect(status, location) {
        resolve({ status, location, cookie: this.cookie });
      },
      status() {
        return this;
      },
      send(body) {
        reject(new Error('OAuth route rendered an error page: ' + body));
      },
      on() {}
    };
    try {
      routes['/faucet/oauth/twitter'](req, res);
    } catch (err) {
      reject(err);
    }
  });
  assert.equal(result.status, 302);
  const url = new URL(result.location);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('response_type'), 'code');
  const verifier = decodeURIComponent(result.cookie.split(';')[0].split('=').slice(1).join('='));
  assert.equal(Buffer.from(verifier, 'base64url').length, 32);
  assert.equal(
    url.searchParams.get('code_challenge'),
    base64Url(crypto.createHash('sha256').update(verifier).digest())
  );
});
