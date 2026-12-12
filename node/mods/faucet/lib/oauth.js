const OAuthResultTemplate = require('./ui/oauth-result.template');
const GithubOAuth = require('./oauth/github');
const TwitterOAuth = require('./oauth/twitter');

const TWITTER_PKCE_COOKIE = 'faucet_oauth_twitter_cv';

class FaucetOAuth {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;

    // Restored from server options during Faucet initialization.
    this.secret_github = null;
    this.secret_twitter = null;

    this.github = {
      client_id: 'Ov23limOzW982I05opK6',
      authorize_url: 'https://github.com/login/oauth/authorize',
      callback_url: 'https://saito.io/faucet/oauth',
      scope: 'read:user'
    };

    this.twitter = {
      client_id: 'bjdRdG5tcTBnRFY4S0hJeHRvazk6MTpjaQ',
      authorize_url: 'https://twitter.com/i/oauth2/authorize',
      callback_url: 'https://saito.io/faucet/oauth/twitter',
      scope: 'users.read tweet.read'
    };
  }

  /**
   * Authenticate credentials returned by the OAuth provider callback.
   * Returns an authenticated identity. Does not write Faucet records or pay.
   */
  async authenticateCredentials(credentials = {}) {
    const provider = String(credentials.provider || 'github')
      .trim()
      .toLowerCase();
    const code = String(credentials.code || '').trim();
    const state = String(credentials.state || '').trim();

    let publickey = '';
    try {
      const parsed = JSON.parse(Buffer.from(state, 'base64url').toString('utf8'));
      publickey = String(parsed?.pk || '').trim();
    } catch (err) {
      publickey = '';
    }
    if (!publickey) {
      const err = new Error('Could not recover the Saito public key from the OAuth response.');
      err.code = 'invalid_oauth_state';
      err.httpStatus = 400;
      err.title = 'Invalid OAuth state';
      err.popupMessage = err.message;
      throw err;
    }

    if (provider === 'github') {
      const gh = this.github || {};
      const clientId = String(gh.client_id || '').trim();
      const callbackUrl = String(gh.callback_url || '').trim();
      const clientSecret = this.secret_github;

      if (!clientId || !callbackUrl || !clientSecret) {
        const err = new Error(
          'Client ID, callback URL, or client secret is missing. Configure secrets in Admin > Faucet.'
        );
        err.code = 'github_oauth_not_configured';
        err.httpStatus = 500;
        err.title = 'GitHub OAuth not configured';
        err.popupMessage = err.message;
        throw err;
      }

      const identity = await GithubOAuth.authenticateCredentials({
        code,
        clientId,
        clientSecret,
        redirectUri: callbackUrl
      });
      identity.publickey = publickey;
      return identity;
    }

    if (provider === 'twitter') {
      const tw = this.twitter || {};
      const clientId = String(tw.client_id || '').trim();
      const redirectUri = String(tw.callback_url || '').trim();
      const code_verifier = String(credentials.code_verifier || '').trim();
      const clientSecret = this.secret_twitter;

      if (!clientId || !redirectUri || !clientSecret) {
        const err = new Error(
          'X Client ID, callback URL, or client secret is missing. Configure secrets in Admin > Faucet.'
        );
        err.code = 'twitter_oauth_not_configured';
        err.httpStatus = 500;
        err.title = 'X OAuth not configured';
        err.popupMessage = err.message;
        throw err;
      }

      if (!code_verifier) {
        const err = new Error('Missing PKCE verifier for X authorization.');
        err.code = 'twitter_missing_pkce';
        err.httpStatus = 400;
        err.title = 'X authorization incomplete';
        err.popupMessage = 'Could not recover the X authorization session. Close this window and try again.';
        throw err;
      }

      console.log(
        '[Faucet] OAuth twitter authenticateCredentials redirect_uri=' + redirectUri
      );
      const identity = await TwitterOAuth.authenticateCredentials({
        code,
        clientId,
        clientSecret,
        redirectUri,
        code_verifier
      });
      identity.publickey = publickey;
      console.log(
        '[Faucet] OAuth twitter identity provider_user_id=' +
          identity.provider_user_id +
          ' username=' +
          identity.provider_username +
          ' publickey=' +
          identity.publickey
      );
      return identity;
    }

    const err = new Error('That authentication provider is not available yet.');
    err.code = 'unsupported_provider';
    err.httpStatus = 400;
    err.title = 'Authorization incomplete';
    err.popupMessage = 'That authentication provider is not available yet.';
    throw err;
  }

  attachRoutes(expressapp) {
    const oauth_self = this;
    const slug = encodeURI(this.mod.returnSlug());

    const sendPopup = (res, status, opts) => {
      if (!res || res.writableEnded || res.finished) {
        return;
      }
      const code = Number(status);
      res.status(Number.isInteger(code) && code >= 100 && code <= 599 ? code : 500);
      res.setHeader('Content-type', 'text/html; charset=UTF-8');
      res.setHeader('Cache-Control', 'no-store');
      return res.send(OAuthResultTemplate(opts || {}));
    };

    const failPopup = (res, status, opts) => {
      try {
        return sendPopup(res, status, opts);
      } catch (err) {
        try {
          if (!res.writableEnded) {
            res.end();
          }
        } catch (endErr) {
          // client already gone
        }
      }
    };

    // TEMP DEV: skip GitHub and feed a synthetic identity into the real
    // OAuth-success path. Bound to loopback so it cannot be used as a
    // production authentication bypass.
    expressapp.get(`/${slug}/oauth/test`, async (req, res) => {
      if (res.finished) {
        return;
      }

      const host = String(req.headers.host || '')
        .split(':')[0]
        .toLowerCase();
      if (host !== 'localhost' && host !== '127.0.0.1') {
        res.status(404);
        return res.end();
      }

      const publickey = String(req.query?.publickey || '').trim();
      if (!publickey) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'Faucet OAuth test',
          message: 'Missing Saito public key. Open /faucet/oauth/test?publickey=<key>.'
        });
      }

      const identity = {
        provider: 'github',
        provider_user_id: 'dev-' + publickey,
        provider_username: 'faucet-dev',
        provider_display_name: 'Faucet Dev',
        provider_account_created_at: Date.now() - 200 * 24 * 60 * 60 * 1000,
        publickey
      };

      try {
        const outcome = await oauth_self.mod.acceptAuthenticatedIdentity(identity);
        return sendPopup(res, outcome.status, outcome.popup);
      } catch (err) {
        console.error('FAUCET OAUTH TEST: acceptAuthenticatedIdentity failed', err);
        return sendPopup(res, 500, {
          ok: false,
          title: 'Faucet OAuth test failed',
          message: err?.message || 'acceptAuthenticatedIdentity failed.'
        });
      }
    });

    expressapp.get(`/${slug}/oauth/github`, (req, res) => {
      if (res.finished) {
        return;
      }

      const publickey = String(req.query?.publickey || '').trim();
      if (!publickey) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'GitHub sign-in unavailable',
          message: 'Missing Saito public key. Close this window and try again from Get SAITO.'
        });
      }

      const gh = oauth_self.github || {};
      const clientId = String(gh.client_id || '').trim();
      const authorizeUrl = String(gh.authorize_url || '').trim();
      const callbackUrl = String(gh.callback_url || '').trim();
      const scope = String(gh.scope || 'read:user').trim();

      if (!clientId || !authorizeUrl || !callbackUrl) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'GitHub OAuth not configured',
          message:
            'Public GitHub OAuth settings are incomplete on this server (client_id / callback).'
        });
      }

      try {
        const state = Buffer.from(JSON.stringify({ pk: publickey }), 'utf8').toString(
          'base64url'
        );

        const url = new URL(authorizeUrl);
        url.searchParams.set('client_id', clientId);
        url.searchParams.set('redirect_uri', callbackUrl);
        url.searchParams.set('scope', scope);
        url.searchParams.set('state', state);

        return res.redirect(302, url.toString());
      } catch (err) {
        console.error('FAUCET OAUTH: failed to redirect to GitHub', err?.message || err);
        return sendPopup(res, 400, {
          ok: false,
          title: 'GitHub sign-in unavailable',
          message:
            'Could not start GitHub authorization. Close this window and try again from Get SAITO.'
        });
      }
    });

    const handleTwitterOAuth = async (req, res) => {
      if (res.finished || res.writableEnded) {
        return;
      }

      const code = String(req.query?.code || '').trim();
      const state = String(req.query?.state || '').trim();
      const oauthError = String(req.query?.error || '').trim();
      const redirect_uri = String(oauth_self.twitter?.callback_url || '').trim();
      const cookie_path = `/${slug}/oauth/twitter`;

      if (code || oauthError) {
        console.log(
          '[Faucet] OAuth twitter callback host=' +
            String(req.headers.host || '') +
            ' has_code=' +
            !!code +
            ' has_state=' +
            !!state +
            ' error=' +
            (oauthError || '(none)') +
            ' redirect_uri=' +
            redirect_uri
        );

        let code_verifier = '';
        const cookie_header = String(req.headers.cookie || '');
        for (const part of cookie_header.split(';')) {
          const idx = part.indexOf('=');
          if (idx === -1) {
            continue;
          }
          const name = part.slice(0, idx).trim();
          if (name === TWITTER_PKCE_COOKIE) {
            try {
              code_verifier = decodeURIComponent(part.slice(idx + 1).trim());
            } catch (err) {
              code_verifier = '';
            }
            break;
          }
        }

        res.setHeader(
          'Set-Cookie',
          TWITTER_PKCE_COOKIE +
            '=; Path=' +
            cookie_path +
            '; HttpOnly; SameSite=Lax; Max-Age=0'
        );

        if (oauthError) {
          const desc = String(req.query?.error_description || oauthError);
          console.log('[Faucet] OAuth twitter returned error', oauthError);
          return sendPopup(res, 400, {
            ok: false,
            title: 'X authorization failed',
            message: desc
          });
        }

        if (!code || !state) {
          return sendPopup(res, 400, {
            ok: false,
            title: 'X authorization incomplete',
            message: 'Missing authorization code or state.'
          });
        }

        console.log(
          '[Faucet] OAuth twitter PKCE verifier recovered=' + !!code_verifier
        );

        try {
          const identity = await oauth_self.authenticateCredentials({
            provider: 'twitter',
            code,
            state,
            code_verifier,
            redirect_uri
          });
          console.log('[Faucet] OAuth twitter handoff acceptAuthenticatedIdentity');
          const outcome = await oauth_self.mod.acceptAuthenticatedIdentity(identity);
          return sendPopup(res, outcome.status, outcome.popup);
        } catch (err) {
          if (err?.code === 'twitter_account_too_new') {
            console.log(
              '[Faucet] OAuth twitter account too new',
              err.username || '',
              err.created_at || '(no created_at)'
            );
          } else if (err?.code === 'twitter_token_exchange_failed') {
            console.error('[Faucet] OAuth twitter token exchange failed', err.message);
          } else if (err?.code === 'twitter_user_fetch_failed') {
            console.error('[Faucet] OAuth twitter profile failed', err.message);
          } else if (err?.httpStatus && err?.title) {
            // structured auth failure (state, config, missing pkce)
          } else {
            console.error(
              '[Faucet] OAuth twitter exchange/profile failed',
              err?.code || err?.message || err
            );
            return failPopup(res, 502, {
              ok: false,
              title: 'X verification failed',
              message: 'Could not complete X token exchange or profile lookup. Try again.'
            });
          }

          return failPopup(res, err.httpStatus || 502, {
            ok: false,
            title: err.title || 'X verification failed',
            message:
              err.popupMessage ||
              err.message ||
              'Could not complete X authorization. Close this window and try again.',
            details: err.details || ''
          });
        }
      }

      const publickey = String(req.query?.publickey || '').trim();
      if (!publickey) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'X sign-in unavailable',
          message: 'Missing Saito public key. Close this window and try again from Get SAITO.'
        });
      }

      const tw = oauth_self.twitter || {};
      const clientId = String(tw.client_id || '').trim();
      const authorizeUrl = String(tw.authorize_url || '').trim();
      const scope = String(tw.scope || 'users.read tweet.read').trim();

      if (!clientId || !authorizeUrl || !redirect_uri) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'X OAuth not configured',
          message:
            'Public X OAuth settings are incomplete on this server (client_id).'
        });
      }

      try {
        const pkce = await TwitterOAuth.createPkce(oauth_self.app);
        const state = Buffer.from(JSON.stringify({ pk: publickey }), 'utf8').toString(
          'base64url'
        );

        const secure =
          req.protocol === 'https' ||
          String(req.headers['x-forwarded-proto'] || '')
            .split(',')[0]
            .trim() === 'https'
            ? '; Secure'
            : '';

        res.setHeader(
          'Set-Cookie',
          TWITTER_PKCE_COOKIE +
            '=' +
            encodeURIComponent(pkce.code_verifier) +
            '; Path=' +
            cookie_path +
            '; HttpOnly; SameSite=Lax; Max-Age=600' +
            secure
        );

        const url = new URL(authorizeUrl);
        url.searchParams.set('response_type', 'code');
        url.searchParams.set('client_id', clientId);
        url.searchParams.set('redirect_uri', redirect_uri);
        url.searchParams.set('scope', scope);
        url.searchParams.set('state', state);
        url.searchParams.set('code_challenge', pkce.code_challenge);
        url.searchParams.set('code_challenge_method', 'S256');

        console.log(
          '[Faucet] OAuth twitter authorize started redirect_uri=' + redirect_uri
        );
        return res.redirect(302, url.toString());
      } catch (err) {
        console.error('FAUCET OAUTH: failed to redirect to X', err?.message || err);
        return sendPopup(res, 400, {
          ok: false,
          title: 'X sign-in unavailable',
          message:
            'Could not start X authorization. Close this window and try again from Get SAITO.'
        });
      }
    };

    expressapp.get(`/${slug}/oauth/twitter`, (req, res) => {
      res.on('error', (err) => {
        console.error('[Faucet] OAuth twitter response error', err?.message || err);
      });

      Promise.resolve()
        .then(() => handleTwitterOAuth(req, res))
        .catch((err) => {
          console.error('[Faucet] OAuth twitter route aborted', err?.message || err);
          failPopup(res, 502, {
            ok: false,
            title: 'X verification failed',
            message: 'Could not complete X authorization. Close this window and try again.'
          });
        });
    });

    expressapp.get(`/${slug}/oauth`, async (req, res) => {
      if (res.finished) {
        return;
      }

      const code = String(req.query?.code || '').trim();
      const state = String(req.query?.state || '').trim();
      const oauthError = String(req.query?.error || '').trim();

      if (!code && !state && !oauthError) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'Invalid OAuth callback',
          message:
            'This endpoint accepts GitHub OAuth responses only. Start again from Get SAITO.'
        });
      }

      if (oauthError) {
        const desc = String(req.query?.error_description || oauthError);
        console.log('FAUCET OAUTH: GitHub returned error', oauthError);
        return sendPopup(res, 400, {
          ok: false,
          title: 'GitHub authorization failed',
          message: desc
        });
      }

      if (!code || !state) {
        return sendPopup(res, 400, {
          ok: false,
          title: 'GitHub authorization incomplete',
          message: 'Missing authorization code or state.'
        });
      }

      try {
        const identity = await oauth_self.authenticateCredentials({
          provider: 'github',
          code,
          state
        });
        const outcome = await oauth_self.mod.acceptAuthenticatedIdentity(identity);
        return sendPopup(res, outcome.status, outcome.popup);
      } catch (err) {
        if (err?.code === 'github_account_too_new') {
          console.log(
            'FAUCET OAUTH: GitHub account too new',
            err.login || '',
            err.created_at || '(no created_at)'
          );
        } else if (err?.httpStatus && err?.title) {
          // structured auth failure (state, config, missing user id)
        } else {
          console.error(
            'FAUCET OAUTH: GitHub exchange/profile failed',
            err?.code || err?.message || err
          );
          return sendPopup(res, 502, {
            ok: false,
            title: 'GitHub verification failed',
            message: 'Could not complete GitHub token exchange or profile lookup. Try again.'
          });
        }

        return sendPopup(res, err.httpStatus, {
          ok: false,
          title: err.title,
          message: err.popupMessage || err.message,
          details: err.details || ''
        });
      }
    });
  }
}

module.exports = FaucetOAuth;
