const { APPS, shortcutHTML, deviceKind, stepsHTML, STORAGE_KEY } = require('../../../mods/saitosign/lib/ui/shortcut');
const splash = require('../../../mods/saitosign/lib/ui/splash.template');

const values = new Map();
beforeEach(() => {
  values.clear();
  global.localStorage = { getItem: (key) => values.get(key) || null, setItem: (key, value) => values.set(key, value) };
});
afterAll(() => { delete global.localStorage; });

test('the shortcut is offered after a finished document, not before', () => {
  expect(splash({})).not.toContain('data-shortcut');
  expect(splash({ finished: { name: 'A.pdf', stage: 'complete', email: '', emailed: true, link: '' } })).toContain('data-shortcut="add"');
});

test('"No thanks" and a saved shortcut both end it', () => {
  expect(shortcutHTML()).toContain('No thanks');
  for (const answer of ['no', 'saved']) {
    values.set(STORAGE_KEY, answer);
    expect(shortcutHTML()).toBe('');
  }
});

test('each device gets its own instruction', () => {
  expect(deviceKind({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })).toBe('apple');
  expect(deviceKind({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 })).toBe('apple');
  expect(deviceKind({ userAgent: 'Mozilla/5.0 (Linux; Android 15)' })).toBe('android');
  expect(deviceKind({ userAgent: 'Mozilla/5.0 (Windows NT 10.0)', maxTouchPoints: 10 })).toBe('computer');
  // Never the page's own address: it can be a private link that expires.
  expect(stepsHTML('computer')).toContain('href="/saitosign"');
});

test('the shortcut opens the start page', () => {
  const manifest = JSON.parse(require('fs').readFileSync(require.resolve('../../../mods/saitosign/web/app.webmanifest'), 'utf8'));
  expect(manifest.start_url).toBe('/saitosign');
  expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512']);
});

test('Saito Talk is named with a direct link, and never as "no server"', () => {
  const html = shortcutHTML();
  expect(APPS.map((app) => app.url)).toEqual(['https://saito.io/videocall']);
  APPS.forEach((app) => expect(html).toContain(`href="${app.url}"`));
  expect(html).not.toMatch(/without (a|any) server|no server/i);
});
