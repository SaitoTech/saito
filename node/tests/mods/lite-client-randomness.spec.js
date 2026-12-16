const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const YouTube = require('../../mods/videocall/lib/youtube');

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

test('YouTube ids are 16 synchronous hex characters', () => {
  const app = { crypto: { hash: sha256Hex } };
  const id = YouTube.createId(app);
  assert.equal(id instanceof Promise, false);
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.match(`p${id}.m3u8`, /^[A-Za-z0-9_-]+\.m3u8$/);
  assert.match(`s${id}-1.ts`, /^[A-Za-z0-9_-]+\.ts$/);
});

test('Swarmcast publication ids are 18 synchronous hex characters', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../mods/videocall/lib/swarmcast.js'),
    'utf8'
  );
  const match = source.match(
    /const id = (mod\.app\.crypto\.hash\(Math\.random\(\)\.toString\(32\)\)\.substring\(0, 18\));/
  );
  assert.ok(match, 'Swarmcast broadcast id no longer uses the approved expression');
  const mod = { app: { crypto: { hash: sha256Hex } } };
  const id = eval(match[1]);
  assert.equal(id instanceof Promise, false);
  assert.match(id, /^[0-9a-f]{18}$/);
});
