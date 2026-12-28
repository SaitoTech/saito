/**
 * @jest-environment jsdom
 */
const Manager = require('../../../mods/redsquare/lib/manager');

const OWN = 'a'.repeat(66);

function dragEvent(type, { files = [], types = ['Files'] } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  event.dataTransfer = {
    types,
    files,
    dropEffect: 'none'
  };
  return event;
}

function imageFile(name, type) {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type });
}

function buildComposer() {
  const prepared = [];
  const submitted = [];
  const alerts = [];

  global.salert = (message) => {
    alerts.push(message);
  };
  global.sanitize = (value) => String(value ?? '');

  const mod = {
    name: 'RedSquare',
    slug: 'redsquare',
    publicKey: OWN,
    returnSlug: () => 'redsquare',
    use_floating_plus: 0,
    profile: { avatar: '/saito/img/dreamscape.png', name: 'Ada' },
    tweets_timeline: [],
    allowed_upload_types: ['image/png', 'image/jpg', 'image/jpeg', 'image/gif', 'image/webp'],
    compose_overlay: {
      async prepareImageSource(dataUrl) {
        prepared.push(dataUrl);
        return dataUrl;
      },
      async submitExternal(text, images) {
        submitted.push({ text, images: images.slice() });
        return { id: 'tx' };
      }
    }
  };

  const app = {
    options: { wallet: {} },
    connection: { on() {}, emit() {} },
    browser: {}
  };
  mod.app = app;

  const manager = new Manager(app, mod, '.manager');
  document.body.innerHTML = '<div class="manager"><div class="body"></div></div>';
  manager.ensureFeedChrome();
  manager.syncFeedChrome();

  return {
    alerts,
    prepared,
    submitted,
    composer: document.querySelector('.feed-composer'),
    draft: document.querySelector('.feed-composer .draft'),
    post: document.querySelector('.feed-composer .post')
  };
}

function settle() {
  return new Promise((resolve) => setTimeout(resolve, 40));
}

describe('feed composer image drops', () => {
  test('highlights only while a file drag is over the composer', () => {
    const { composer, draft } = buildComposer();

    composer.dispatchEvent(dragEvent('dragenter', { types: ['text/plain'] }));
    expect(composer.classList.contains('drag-over')).toBe(false);

    composer.dispatchEvent(dragEvent('dragenter'));
    expect(composer.classList.contains('drag-over')).toBe(true);

    draft.dispatchEvent(dragEvent('dragenter'));
    composer.dispatchEvent(dragEvent('dragleave'));
    expect(composer.classList.contains('drag-over')).toBe(true);

    draft.dispatchEvent(dragEvent('dragleave'));
    expect(composer.classList.contains('drag-over')).toBe(false);
  });

  test('attaches dropped images through the existing preview pipeline', async () => {
    const { composer, prepared, post, alerts } = buildComposer();
    const files = [
      imageFile('one.jpg', 'image/jpeg'),
      imageFile('two.png', 'image/png'),
      imageFile('three.gif', 'image/gif'),
      imageFile('four.webp', 'image/webp')
    ];

    composer.dispatchEvent(dragEvent('drop', { files }));
    await settle();

    expect(composer.classList.contains('drag-over')).toBe(false);
    expect(prepared).toHaveLength(4);
    expect(prepared.every((src) => src.startsWith('data:image/'))).toBe(true);
    expect(composer.querySelectorAll('.image-item')).toHaveLength(4);
    expect(post.disabled).toBe(false);
    expect(alerts).toHaveLength(0);

    composer.querySelector('.image-remove').click();
    expect(composer.querySelectorAll('.image-item')).toHaveLength(3);
  });

  test('keeps valid images and reports the files it rejects', async () => {
    const { composer, prepared, alerts } = buildComposer();

    composer.dispatchEvent(
      dragEvent('drop', {
        files: [
          imageFile('photo.png', 'image/png'),
          imageFile('notes.txt', 'text/plain'),
          imageFile('sheet.pdf', 'application/pdf')
        ]
      })
    );
    await settle();

    expect(prepared).toHaveLength(1);
    expect(composer.querySelectorAll('.image-item')).toHaveLength(1);
    expect(alerts.join(' ')).toContain('notes.txt');
    expect(alerts.join(' ')).toContain('sheet.pdf');
    expect(alerts.join(' ')).toContain('PNG, JPG, GIF, or WebP');
  });

  test('stops at four images and still publishes the ones that were attached', async () => {
    const { composer, draft, post, submitted, alerts } = buildComposer();
    const files = [1, 2, 3, 4, 5].map((n) => imageFile(`n${n}.png`, 'image/png'));

    composer.dispatchEvent(dragEvent('drop', { files }));
    await settle();

    expect(composer.querySelectorAll('.image-item')).toHaveLength(4);
    expect(alerts.join(' ')).toContain('Maximum 4 images');

    draft.value = 'hello';
    draft.dispatchEvent(new Event('input'));
    post.click();
    await settle();

    expect(submitted).toHaveLength(1);
    expect(submitted[0].text).toBe('hello');
    expect(submitted[0].images).toHaveLength(4);
    expect(composer.querySelectorAll('.image-item')).toHaveLength(0);
  });
});
