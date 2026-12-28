/**
 * @jest-environment jsdom
 */

const LoadNFTsTemplate = require('../../mods/archive/lib/ui/overlays/load-nfts.template');
const LoadNFTs = require('../../mods/archive/lib/ui/overlays/load-nfts');

function app() {
  return { connection: { on() {} }, browser: {} };
}

test('a file access key card uses the NFT card row and the existing download action', async () => {
  const mod = { sendAccessFileRequest: jest.fn(), sendAccessRentalFileRequest: jest.fn() };
  const ui = new LoadNFTs(app(), mod);
  const filename = `${'archive-notes-'.repeat(8)}txt`;
  document.body.innerHTML = LoadNFTsTemplate(app(), mod);
  ui.count = 0;
  ui.vault_nfts = [
    {
      file_name: filename,
      file_id: 'file-1',
      access_kind: 'key',
      file_access_script: null,
      nft: { id: 'nft-1' }
    }
  ];

  await ui.renderNFTList();

  const card = document.querySelector('.vault-nft-item');
  const name = card.querySelector('.vault-nft-name');
  const download = card.querySelector('.vault-nft-download');

  expect(card.classList.contains('saito-nft-card')).toBe(true);
  expect(card.querySelector('.saito-nft-card-details')).not.toBeNull();
  expect(document.querySelector('.vault-nft-download-btn')).toBeNull();
  expect(name.textContent).toBe(filename);
  expect(name.getAttribute('title')).toBe(filename);
  expect(download.getAttribute('aria-label')).toBe('Download');
  expect(download.querySelector('.fa-download')).not.toBeNull();

  download.click();

  expect(mod.sendAccessFileRequest).toHaveBeenCalledTimes(1);
  expect(mod.sendAccessFileRequest).toHaveBeenCalledWith(ui.vault_nfts[0]);
  expect(mod.sendAccessRentalFileRequest).not.toHaveBeenCalled();
});
