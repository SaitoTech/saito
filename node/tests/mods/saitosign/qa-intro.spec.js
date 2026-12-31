const { introWanted, countIntroView, dismissIntro, plainVisit, MAX_VIEWS } = require('../../../mods/saitosign/lib/intro');
const introTemplate = require('../../../mods/saitosign/lib/ui/intro.template');

function store() {
  const values = new Map();
  return { getItem: (key) => (values.has(key) ? values.get(key) : null), setItem: (key, value) => values.set(key, String(value)) };
}

test('the introduction stops by itself after three views', () => {
  const storage = store();
  for (let i = 0; i < MAX_VIEWS; i += 1) {
    expect(introWanted(storage)).toBe(true);
    countIntroView(storage);
  }
  expect(introWanted(storage)).toBe(false);
});

test('"Don\'t show me this again" stops it for good', () => {
  const storage = store();
  countIntroView(storage);
  dismissIntro(storage);
  expect(introWanted(storage)).toBe(false);
});

test('a browser that blocks storage never shows it', () => {
  expect(introWanted({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
  expect(introWanted(null)).toBe(false);
});

test('links from emails go straight to the document', () => {
  expect(plainVisit({ search: '', hash: '' })).toBe(true);
  expect(plainVisit({ search: '?share=a&token=b', hash: '#verify=c' })).toBe(false);
  expect(plainVisit({ search: '?code=abc', hash: '' })).toBe(false);
  expect(plainVisit({ search: '', hash: '#verify=c' })).toBe(false);
});

test('it offers both ways on, and says the proof is on the Saito blockchain', () => {
  const html = introTemplate();
  expect(html).toContain('data-intro-start');
  expect(html).toContain('data-intro-dismiss');
  expect(html).toContain('Proof on the Saito blockchain');
  expect(html).not.toContain('Coming next');
  expect(html).not.toContain('not available yet');
});

test('the deletion times on the page match the app', () => {
  const { SIGNING_DAYS } = require('../../../mods/saitosign/lib/deadline');
  const { SHARE_RETENTION_MS } = require('../../../mods/saitosign/lib/share-protocol');
  const html = introTemplate();
  expect(html).toContain(`deleted after ${SIGNING_DAYS} business days`);
  expect(html).toContain(`deleted after about ${SHARE_RETENTION_MS / 86400000} days`);
});
