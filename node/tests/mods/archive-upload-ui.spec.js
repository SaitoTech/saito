/**
 * @jest-environment jsdom
 */

const FileUploadTemplate = require('../../mods/archive/lib/ui/overlays/file-upload.template');
const ScriptingTemplate = require('../../mods/archive/lib/ui/overlays/scripting.template');
const FileUpload = require('../../mods/archive/lib/ui/overlays/file-upload');
const Vault = require('../../mods/archive/lib/vault');

const COPY =
  'A standard file access key provides access to the owner of the key. Send the key to another address and control of the file transfers with it.';

function app() {
  return { connection: { on() {} }, browser: { escapeHTML: (s) => String(s ?? '') } };
}

test('the upload overlays use the file access key wording', () => {
  const application = app();
  document.body.innerHTML = FileUploadTemplate(application, {}, false);
  expect(document.querySelector('.saito-overlay-form-header-title').textContent).toBe('Upload File');
  expect(document.querySelector('[data-action="confirm-key"]').textContent).toBe('CREATE');

  const upload = new FileUpload(application, {});
  upload.applyMode();
  expect(document.querySelector('.saito-overlay-form-header-title').textContent).toBe(
    'CREATE FILE ACCESS KEY'
  );
  expect(document.querySelector('[data-key-copy]').textContent).toBe(COPY);

  const script = ScriptingTemplate(application, {}, {
    contracts: [{ id: 'custom', label: 'Custom' }],
    selected_contract_id: 'custom',
    script_text: '{}'
  });
  expect(script).toContain('Custom File Access Key');
  expect(script).toContain('>Create<');
  expect(script).not.toContain('Create Key');
  expect(script).toContain('use default key...');
});

test('the Files menu uses the upload file icon', () => {
  const vault = new Vault(app(), {});
  expect(vault.icon).toBe('fas fa-file-arrow-up');
});
