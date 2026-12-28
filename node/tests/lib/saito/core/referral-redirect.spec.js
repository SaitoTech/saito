const http = require('http');
const Server = require('../../../../lib/saito/core/server').default;

describe('retired referral links', () => {
  let server;

  beforeAll((done) => {
    const host = '127.0.0.1';
    server = new Server({
      options: { server: { host, port: 1, protocol: 'http' } },
      storage: { saveOptions: jest.fn() },
      modules: { registerShortLinkRoutes: jest.fn(), webServer: jest.fn() },
      connection: { emit: jest.fn() }
    });
    server.initializeWebSocketServer = jest.fn();

    // Exercise the real route table and static file handler on a free loopback port.
    const listen = http.Server.prototype.listen;
    const spy = jest.spyOn(http.Server.prototype, 'listen').mockImplementationOnce(function () {
      return listen.call(this, 0, host, done);
    });
    try {
      server.initialize();
    } finally {
      spy.mockRestore();
    }
  });

  afterAll((done) => {
    server.webserver.close(done);
  });

  function get(path) {
    return new Promise((resolve, reject) => {
      const port = server.webserver.address().port;
      http
        .get({ host: '127.0.0.1', port, path }, (res) => {
          res.resume();
          resolve(res);
        })
        .on('error', reject);
    });
  }

  const invite = Buffer.from(JSON.stringify({ publicKey: 'A'.repeat(44) })).toString('base64');
  it.each(['/r', '/r?i=' + encodeURIComponent(invite), '/r?i=invalid!&next=/other'])(
    'redirects %s to RedSquare without query parameters',
    async (path) => {
      const response = await get(path);
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe('/redsquare');
    }
  );

  it('no longer serves the referral page directly', async () => {
    expect((await get('/refer.html')).statusCode).toBe(404);
  });
});
