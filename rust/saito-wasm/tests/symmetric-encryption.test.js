const assert = require("node:assert/strict");
const test = require("node:test");
const wasm = require("../pkg/node");

const key = Buffer.alloc(32, 7);
const otherKey = Buffer.alloc(32, 8);

test("WASM encrypt and decrypt round-trip", () => {
  const plaintext = Buffer.from("this is our unencrypted text");
  const ciphertext = Buffer.from(wasm.encrypt(key, plaintext));

  assert.equal(ciphertext.length, plaintext.length + 12 + 16);
  assert.deepEqual(Buffer.from(wasm.decrypt(key, ciphertext)), plaintext);
  assert.deepEqual(Buffer.from(wasm.decrypt(key, ciphertext)), plaintext);
});

test("WASM encrypt and decrypt empty plaintext", () => {
  const ciphertext = Buffer.from(wasm.encrypt(key, Buffer.alloc(0)));

  assert.equal(ciphertext.length, 28);
  assert.deepEqual(Buffer.from(wasm.decrypt(key, ciphertext)), Buffer.alloc(0));
});

test("WASM decrypt rejects an incorrect key", () => {
  const ciphertext = wasm.encrypt(key, Buffer.from("secret"));

  assert.throws(
    () => wasm.decrypt(otherKey, ciphertext),
    (err) => String(err).includes("authentication failed"),
  );
});

test("WASM decrypt rejects a modified ciphertext and authentication tag", () => {
  const ciphertext = Buffer.from(wasm.encrypt(key, Buffer.from("secret")));
  const modifiedBody = Buffer.from(ciphertext);
  modifiedBody[12] ^= 0xff;
  const modifiedTag = Buffer.from(ciphertext);
  modifiedTag[modifiedTag.length - 1] ^= 0xff;

  assert.throws(
    () => wasm.decrypt(key, modifiedBody),
    (err) => String(err).includes("authentication failed"),
  );
  assert.throws(
    () => wasm.decrypt(key, modifiedTag),
    (err) => String(err).includes("authentication failed"),
  );
});

test("WASM decrypt rejects malformed ciphertext", () => {
  for (const malformed of [
    Buffer.alloc(0),
    Buffer.alloc(12),
    Buffer.alloc(27),
  ]) {
    assert.throws(
      () => wasm.decrypt(key, malformed),
      (err) => String(err).includes("ciphertext is malformed"),
    );
  }
});

test("WASM encrypt and decrypt require a 32-byte key", () => {
  const plaintext = Buffer.from("secret");
  const ciphertext = wasm.encrypt(key, plaintext);

  for (const invalidKey of [
    Buffer.alloc(0),
    Buffer.alloc(31),
    Buffer.alloc(33),
  ]) {
    assert.throws(
      () => wasm.encrypt(invalidKey, plaintext),
      (err) => String(err).includes("Encryption key must be exactly 32 bytes"),
    );
    assert.throws(
      () => wasm.decrypt(invalidKey, ciphertext),
      (err) => String(err).includes("Decryption key must be exactly 32 bytes"),
    );
  }
});

test("WASM encrypt uses a fresh nonce", () => {
  const plaintext = Buffer.from("same plaintext encrypted twice");
  const first = Buffer.from(wasm.encrypt(key, plaintext));
  const second = Buffer.from(wasm.encrypt(key, plaintext));

  assert.notDeepEqual(first, second);
  assert.notDeepEqual(first.subarray(0, 12), second.subarray(0, 12));
  assert.deepEqual(Buffer.from(wasm.decrypt(key, first)), plaintext);
  assert.deepEqual(Buffer.from(wasm.decrypt(key, second)), plaintext);
});
