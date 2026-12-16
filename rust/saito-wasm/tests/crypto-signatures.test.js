const assert = require("node:assert/strict");
const test = require("node:test");
const wasm = require("../pkg/node");

const privateKey = "07".repeat(32);
const publicKey = wasm.generate_public_key(privateKey);

test("WASM sign_hash and verify_signature operate on the raw 32-byte digest", () => {
  const digest = Buffer.alloc(32, 9);
  const signature = wasm.sign_hash(digest, privateKey);

  assert.equal(wasm.verify_signature(digest, signature, publicKey), true);
  assert.equal(
    wasm.verify_signature(
      Buffer.from(wasm.hash(digest), "hex"),
      signature,
      publicKey,
    ),
    false,
  );
});

test("WASM raw-digest verification rejects invalid lengths and malformed inputs", () => {
  const digest = Buffer.alloc(32, 9);
  const signature = wasm.sign_hash(digest, privateKey);

  for (const invalidDigest of [
    Buffer.alloc(0),
    Buffer.alloc(31),
    Buffer.alloc(33),
  ]) {
    assert.equal(
      wasm.verify_signature(invalidDigest, signature, publicKey),
      false,
    );
  }
  assert.equal(wasm.verify_signature(digest, "malformed", publicKey), false);
  assert.equal(wasm.verify_signature(digest, signature, "invalid-key"), false);
  assert.throws(() => wasm.sign_hash(Buffer.alloc(31), privateKey));
});

test("WASM sign_buffer retains its existing hash-before-sign behavior", () => {
  const message = Buffer.from("message payload");
  assert.equal(
    wasm.sign_buffer(message, privateKey),
    wasm.sign_hash(Buffer.from(wasm.hash(message), "hex"), privateKey),
  );
});
