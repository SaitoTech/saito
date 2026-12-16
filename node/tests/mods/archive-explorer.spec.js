/**
 * @jest-environment jsdom
 */

const ArchiveMain = require('../../mods/archive/lib/ui/main');
const ArchiveSearch = require('../../mods/archive/lib/ui/search');

function page() {
  document.body.innerHTML = '<div class="main"></div>';
  window.history.pushState({}, '', '/archive');
}

function main(mod) {
  const app = {
    network: { getPeers: () => [], sendRequestAsTransaction() {} },
    storage: { loadTransactions() {}, deleteTransaction() {} }
  };
  return new ArchiveMain(app, mod);
}

test('the homepage does not show an Archive unavailable status', () => {
  page();
  const ui = main({ vault: {} });
  ui.render();
  expect(document.body.textContent).not.toContain('Archive unavailable');
  const docs = document.querySelector('a[href="https://wiki.saito.io/applications/archive"]');
  expect(docs.textContent).toBe('Learn more about file storage on Saito.');
  expect(docs.target).toBe('_blank');
  expect(document.querySelector('.archive-facility')).toBeNull();
  expect(document.querySelector('.archive-mesh')).not.toBeNull();
  expect(docs.getAttribute('data-archive-route')).toBeNull();
});

test('the FAQ page and Search both return to the homepage', () => {
  page();
  window.history.pushState({}, '', '/archive#faq');
  const ui = main({ vault: {}, loadTransactions: async () => [] });
  ui.render();
  expect(document.querySelector('h1').textContent).toBe('FAQ');
  expect(document.body.textContent).toContain('Coming Soon');
  document.querySelector('.archive-back').click();
  expect(window.location.pathname).toBe('/archive');
  expect(window.location.hash).toBe('');
  expect(document.querySelector('h1').textContent).toBe('Saito Archive Node');

  window.history.pushState({}, '', '/archive#search');
  ui.render();
  expect(document.querySelector('h1').textContent).toBe('Archive Explorer');
  document.querySelector('.archive-back').click();
  expect(window.location.hash).toBe('');
  expect(document.querySelector('.archive-destination-title').textContent).toBe('Upload');
});

test('Upload and Download invoke the Vault overlays', () => {
  page();
  const upload = { render: jest.fn() };
  const access = { render: jest.fn(), file_upload_overlay: upload };
  const mod = { vault: { access_file_overlay: access } };
  const ui = main(mod);
  ui.render();

  document.querySelector('[data-archive-action="upload"]').click();
  document.querySelector('[data-archive-action="download"]').click();

  expect(upload.render).toHaveBeenCalledTimes(1);
  expect(upload.render).toHaveBeenCalledWith();
  expect(access.render).toHaveBeenCalledTimes(1);
  expect(access.render).toHaveBeenCalledWith();
});

test('missing Vault workflows report that they are unavailable', () => {
  page();
  const ui = main({ vault: {} });
  ui.render();
  document.querySelector('[data-archive-action="upload"]').click();
  expect(document.getElementById('archive-home-summary').textContent).toBe('File upload is unavailable');
  document.querySelector('[data-archive-action="download"]').click();
  expect(document.getElementById('archive-home-summary').textContent).toBe('File access is unavailable');
});

test('a legacy records link opens Archive Explorer', () => {
  page();
  window.history.pushState({}, '', '/archive#records');
  const ui = main({
    vault: {},
    loadTransactions: async () => []
  });
  ui.app.storage = { loadTransactions() {}, deleteTransaction() {} };
  ui.render();
  expect(window.location.hash).toBe('#search');
  expect(document.querySelector('h1').textContent).toBe('Archive Explorer');
  expect(document.getElementById('archive-records-source')).not.toBeNull();
  expect(document.getElementById('archive-search-signature')).not.toBeNull();
});

test('browser records can be inspected and deleted from the selected source', async () => {
  page();
  const removed = [];
  const explorer = new ArchiveSearch(
    { network: { getPeers: () => [] }, storage: { loadTransactions() {}, deleteTransaction() {} } },
    {
      loadTransactions: async () => [
        { sig: 'abc', field1: 'Chat', tx_size: 40, preserve: 1, created_at: 9, owner: '' }
      ],
      deleteTransaction: async (sig) => {
        removed.push(sig);
      }
    }
  );
  explorer.render('.main');
  await Promise.resolve();
  document.querySelector('.archive-record').click();
  expect(document.getElementById('archive-record-detail').textContent).toContain('Chat');
  expect(document.getElementById('archive-record-detail').textContent).toContain('"preserve": 1');
  document.querySelector('.archive-record-delete').click();
  await Promise.resolve();
  expect(removed).toEqual(['abc']);
});

test('remote inspection and deletion use the connected Archive peer', () => {
  page();
  const peer = { publicKey: 'peer', services: [{ service: 'archive' }] };
  const calls = [];
  const tx = {
    signature: 'sig',
    field1: 'RedSquare',
    tx_size: 80,
    preserve: 0,
    owner: 'hash',
    serialize_to_web() {
      return 'serial';
    },
    returnMessage() {
      return { hello: 'archive' };
    }
  };
  const explorer = new ArchiveSearch(
    {
      network: { getPeers: () => [peer] },
      storage: {
        loadTransactions(query, callback, target) {
          calls.push(['load', query, target]);
          callback([tx]);
        },
        deleteTransaction(sent, callback, target) {
          calls.push(['delete', sent, target]);
          callback({ deleted: true });
        }
      }
    },
    { loadTransactions: async () => [] }
  );
  explorer.source = 'node';
  explorer.render('.main');
  document.querySelector('.archive-record').click();
  expect(document.getElementById('archive-record-detail').textContent).toContain('Access controlled');
  expect(document.getElementById('archive-record-detail').textContent).toContain('hello');
  document.querySelector('.archive-record-delete').click();
  expect(calls[0][0]).toBe('load');
  expect(calls[0][2]).toBe(peer);
  expect(calls[1][1]).toBe(tx);
  expect(calls[1][2]).toBe(peer);
});

test('a record from the previous source is not deleted after the source changes', async () => {
  const removed = [];
  const explorer = new ArchiveSearch(
    { storage: { deleteTransaction() { removed.push('remote'); } }, network: { getPeers: () => [] } },
    { deleteTransaction: async () => { removed.push('browser'); } }
  );
  explorer.source = 'node';
  document.body.innerHTML = '<div id="archive-records-status"></div>';
  await explorer.remove({ key: 'abc', source: 'browser', tx: {} });
  expect(removed).toEqual([]);
  expect(document.getElementById('archive-records-status').textContent).toMatch(/source changed/i);
});

test('signature lookup reports chain status and whether Archive stored it', () => {
  page();
  const signature = 'a'.repeat(128);
  const peer = { publicKey: 'ex', services: [{ service: 'Explorer' }] };
  const archive = { publicKey: 'ar', services: [{ service: 'archive' }] };
  const sent = [];
  const explorer = new ArchiveSearch(
    {
      network: {
        getPeers: () => [peer, archive],
        sendRequestAsTransaction(message, data, callback) {
          sent.push(message);
          if (message === 'request transaction') {
            callback({ success: true, data: { status: 'CONFIRMED', block_hash: 'bh' } });
          } else {
            callback({ success: true, data: { id: 4 } });
          }
        }
      },
      storage: {
        loadTransactions(query, callback) {
          callback([{ signature }]);
        }
      }
    },
    {}
  );
  explorer.render('.main');
  document.getElementById('archive-search-signature').value = signature;
  document.getElementById('archive-search-form').dispatchEvent(new Event('submit', { cancelable: true }));
  expect(sent).toEqual(['request transaction', 'request block']);
  expect(document.getElementById('archive-search-result').textContent).toContain('Confirmed');
  expect(document.getElementById('archive-search-archive').textContent).toContain('Stored on the connected Archive node');
});
