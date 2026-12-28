jest.mock('node-fetch', () => jest.fn());

const fetch = require('node-fetch');
const Server = require('../../../../lib/saito/core/server').default;

test('link previews decode entities and resolve relative metadata after a redirect', async () => {
  fetch.mockResolvedValueOnce({
    ok: true,
    url: 'https://example.org/posts/latest/',
    text: async () => `<html><head>
      <title>News &amp; updates</title>
      <META property="og:image" content="preview.jpg">
      <meta name="description" content="Latest news">
    </head></html>`
  });

  const metadata = await Server.prototype.fetchOpenGraphProperties('https://example.org/go');
  expect(metadata).toMatchObject({
    'og:title': 'News & updates',
    'og:image': 'https://example.org/posts/latest/preview.jpg',
    'og:description': 'Latest news'
  });
});
