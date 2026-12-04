# Direct `secp256k1` calls: Rust/WASM migration map

**Purpose:** identify JavaScript call sites that invoke the `secp256k1` npm package directly, map them to existing Saito Rust/WASM APIs, and call out cases that need additional APIs or compatibility work. This is a source inventory; no code was changed as part of this review.

## Findings at a glance

There are **16 direct runtime method calls in 8 production source files** (including the grouped operations in ECIES), plus **5 test-only files** that use the package to create keys/signatures or assert key validity. `node/package.json` declares `secp256k1` and `@types/secp256k1`.

- **Direct signature verification:** Bugs, Store, Admin, Modtools, Robots, and SaitoSign. These are migration candidates, but they verify an already-computed transaction digest. The current WASM `verify_signature` hashes its input first, so calling the public `app.crypto.verifySignature` on that digest would double-hash it. Add/use a raw-digest verify entry point, or explicitly extend the API while preserving the current message-hashing contract.
- **Direct signing:** Faucet signs the already-computed transaction digest. The current WASM `sign_buffer` signs the supplied bytes directly, so its contract matches, subject to the same signature encoding and error handling.
- **Key point operations / validation:** `node/lib/saito/crypto.ts` uses direct key validation, public-key create/convert, and point multiplication for ECIES. Existing Saito APIs cover key generation, public-key validation, and ECDH shared secret derivation, but not the required compressed/uncompressed conversion or the exact ECIES shared-point format.

## Production call sites

| File and location | Current operation | Migration path / gap |
| --- | --- | --- |
| [`node/mods/bugs/lib/signature.js:24`](mods/bugs/lib/signature.js) | Verifies `tx.getHashForSignature()` against the transaction signature and signer key. | Replace with raw-digest Rust/WASM verification. Existing `verify_signature` hashes its input, so the facade helper is not semantically equivalent here. |
| [`node/mods/store/lib/signature.js:34`](mods/store/lib/signature.js) | Same already-hashed transaction-signature verification; also checks signer matches the from-slip. | Same raw-digest API requirement; preserve surrounding signer/from-slip checks and the helper's empty-string failure contract. |
| [`node/mods/admin/admin.js:344`](mods/admin/admin.js) | Verifies an already-computed transaction signing hash for admin authorization. | Same raw-digest API requirement. Keep malformed input caught and treated as invalid. |
| [`node/mods/modtools/modtools.js:515`](mods/modtools/modtools.js) | Verifies an already-computed signed transaction hash. | Same raw-digest API requirement. |
| [`node/mods/robots/lib/level-saves.js:132`](mods/robots/lib/level-saves.js) | Verifies an already-computed save transaction hash. | Same raw-digest API requirement. |
| [`node/mods/saitosign/lib/signature-merge.js:328`](mods/saitosign/lib/signature-merge.js) | Verifies a proof hash directly; fallback path uses `app.crypto.verifySignature` for non-transaction proof shapes. | Use raw-digest verification for the transaction-hash proof branch. Preserve the existing message-input fallback behavior. |
| [`node/mods/faucet/lib/wallet.js:232-235`](mods/faucet/lib/wallet.js) | Signs the 32-byte transaction signing digest with a faucet private key and stores the 64-byte compact signature as hex. | `app.core.crypto.signBuffer(digest, privateKeyHex)` / Saito's `sign_buffer` signs supplied bytes directly and appears to match. Preserve digest construction, compact signature encoding, and failure behavior. |
| [`node/lib/saito/crypto.ts:206`](lib/saito/crypto.ts) | Converts a hex public key to compressed SEC form, then Base58 encodes it. | No direct WASM conversion export found. Could add compressed-key normalization or use parsing/serialization in Rust; confirm accepted input formats and Base58 conversion. |
| [`node/lib/saito/crypto.ts:383-384`](lib/saito/crypto.ts) | Checks mnemonic-derived entropy is a valid secp256k1 private key. | Rust keypair derivation parses a secret key, but there is no explicit boolean private-key validation API. A fallible derive-public-key operation could validate it, if its error contract is safe to expose. BIP39 itself remains a separate JS dependency. |
| [`node/lib/saito/crypto.ts:422-439`](lib/saito/crypto.ts) | Generates a valid ephemeral private key, creates uncompressed ephemeral public key, multiplies recipient point by private scalar, takes shared-point x coordinate, and compresses ephemeral public key for ECIES packaging. | Existing `generatePrivateKey` and `generateSharedSecret` are close, but the latter accepts Saito Base58 keys and returns a shared-secret hex string. It is not yet confirmed to return the same raw x-coordinate bytes or to accept the uncompressed point forms used here. ECIES format compatibility must be tested before replacing. |
| [`node/lib/saito/crypto.ts:477-488`](lib/saito/crypto.ts) | Validates an ephemeral public key, converts compressed to uncompressed SEC form, multiplies by private scalar, and takes shared-point x coordinate for ECIES decryption. | Same ECIES gap. Existing `isPublicKey` validates the Saito Base58 key format, not an arbitrary SEC point byte buffer. Add an API that accepts the current 33-byte compressed ephemeral point and produces the legacy-compatible shared key, or refactor ECIES in Rust with compatibility fixtures. |

The three grouped `crypto.ts` operations account for nine of the 16 runtime method calls; the remaining seven are one signature or signing call apiece.

## Test-only references

These are not production runtime migrations, but they must be considered if the package is removed from the Node dependency manifest:

- `node/tests/mods/saitosign/signature-merge.spec.js:4,245-250` — creates valid private keys, signatures, and public keys for fixtures.
- `node/tests/mods/store/store-navigation.test.js:4,49,74` — creates keys and signatures for test transactions.
- `node/tests/mods/bugs/bugs.spec.js:391,395-396` — creates signatures and signer keys.
- `node/tests/mods/admin/administrators.test.js:6,18,25,53` — creates keys/signatures and checks public-key validity.
- `node/mods/mixin/scripts/migrate-legacy-databases.test.js:300,305-306` — test fixture key creation.

The audit also found a built browser bundle at `node/web/saito/tools/key-gen/index.html` containing a generated copy of crypto code. Treat that as generated output: change its source/build inputs if it is in the supported build, rather than hand-editing the bundle.

## Existing Rust/WASM API semantics

The WASM exports in [`rust/saito-wasm/src/saitowasm.rs`](../rust/saito-wasm/src/saitowasm.rs) include:

- `sign_buffer(buffer, private_key)`: signs the bytes exactly as supplied and returns a hex signature.
- `verify_signature(buffer, signature, public_key)`: hashes `buffer` with Saito's hash first, then verifies. This differs from the npm package's direct `verify(hash, signature, key)` usage at transaction call sites.
- `generate_private_key`, `generate_public_key`, `is_public_key`, and `generate_shared_secret`.

The high-level JS facade in `node/lib/saito/crypto.ts` delegates `signBuffer`, `verifySignature`, key generation, key validation, and shared-secret derivation through `app.core.crypto`. It does not currently expose raw-digest signature verification or the ECIES-specific SEC point operations described above.

## Manual migration work suggested

1. Add a Rust/WASM raw-digest signature verification API (or a clearly named method such as `verifySignatureHash`) and expose it in the Saito JS facade. Keep `verifySignature`'s existing hash-the-input behavior unchanged unless every caller is audited.
2. Migrate the five transaction verification helpers and SaitoSign's digest-proof branch to that API. Migrate Faucet signing to `signBuffer` if the runtime path has access to the app facade and the signature output matches existing transaction format.
3. Decide whether `compressPublicKey` and the private-key validation use should move to Rust, and define accepted input/output encodings.
4. For ECIES, specify and test the legacy ciphertext contract: 33-byte compressed ephemeral key prefix, AES JSON payload, shared secret derivation (x-coordinate), and payload encoding. Add a Rust/WASM operation matching that contract before changing callers.
5. Migrate test fixture helpers to the same facade where practical. Remove `secp256k1` and `@types/secp256k1` from `node/package.json` only after all runtime and test references are gone and the browser build no longer requires them. Until ECIES point operations and test fixtures move, this npm dependency remainwhat s necessary. BIP39 (`bip39`), AES (`node-cryptojs-aes`), and browser crypto (`crypto-browserify`) are separate dependencies and are outside this direct `secp256k1` migration.

## Scope notes

This map covers direct `secp256k1` package calls in `node/` source and tests. It excludes transitive uses inside dependencies, Rust's own `secp256k1` crate, and other crypto packages such as `snarkjs`, `blake3`, and `@multiversx/sdk-core`.
