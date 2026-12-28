use crate::core::defs::{PrintForLog, SaitoHash, SaitoPrivateKey, SaitoPublicKey, SaitoSignature};
use blake3::Hasher;
use lazy_static::lazy_static;
pub use merkle::MerkleTree;
use rand::Rng;
#[allow(unused_imports)]
use rand::SeedableRng; // test => TEST_RNG
use rayon::prelude::*;
use secp256k1::{ecdsa, Secp256k1};
pub use secp256k1::{Message, PublicKey, SecretKey, SECP256K1};

// AES
use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::rngs::OsRng;
use rand::RngCore;

//
// Crypto
//
// This file contains implementations of the standard cryptographic
// algorithms behind Saito Consensus. They are provided in this single
// file in order to simplify upgrading algorithms in the future and
// to provide clarity on which encryption algorithms are used.
//
// public / private - secp256k1 (elliptical curve)
// symmetric - AES-256-GCM
//

pub const PARALLEL_HASH_BYTE_THRESHOLD: usize = 128_000;

lazy_static! {
    pub static ref SECP256K1_SIGN: Secp256k1<secp256k1::All> = Secp256k1::new();
    pub static ref SECP256K1_VERIFY: Secp256k1<secp256k1::VerifyOnly> =
        Secp256k1::verification_only();
}

pub fn generate_keys() -> (SaitoPublicKey, SaitoPrivateKey) {
    let (mut secret_key, mut public_key) =
        SECP256K1_SIGN.generate_keypair(&mut secp256k1::rand::thread_rng());
    while public_key.serialize().to_base58().len() != 44 {
        // sometimes secp256k1 address is too big to store in 44 base-58 digits
        let keypair_tuple = SECP256K1_SIGN.generate_keypair(&mut secp256k1::rand::thread_rng());
        secret_key = keypair_tuple.0;
        public_key = keypair_tuple.1;
    }
    let mut secret_bytes = [0u8; 32];
    for i in 0..32 {
        secret_bytes[i] = secret_key[i];
    }
    (public_key.serialize(), secret_bytes)
}

/// Create and return a keypair with  the given hex u8 array as the private key
pub fn generate_keypair_from_private_key(slice: &[u8]) -> (SaitoPublicKey, SaitoPrivateKey) {
    let secret_key = SecretKey::from_slice(slice).unwrap();
    let public_key = PublicKey::from_secret_key(&SECP256K1_SIGN, &secret_key);
    let mut secret_bytes = [0u8; 32];
    for i in 0..32 {
        secret_bytes[i] = secret_key[i];
    }
    (public_key.serialize(), secret_bytes)
}

/// Returns the compressed 33-byte form of a compressed or uncompressed secp256k1 public key.
pub fn compress_public_key(bytes: &[u8]) -> Result<SaitoPublicKey, secp256k1::Error> {
    let public_key = PublicKey::from_slice(bytes)?;
    Ok(public_key.serialize())
}

/// Returns whether `bytes` is a secp256k1 private scalar. Invalid input returns false.
pub fn verify_private_key(bytes: &[u8]) -> bool {
    SecretKey::from_slice(bytes).is_ok()
}

/// Encodes a 32-byte private key as its BIP39 English mnemonic.
pub fn convert_private_key_to_bip39_mnemonic(private_key: &SaitoPrivateKey) -> String {
    super::bip39::private_key_to_mnemonic(private_key)
}

/// Decodes a BIP39 mnemonic into a 32-byte secp256k1 private key.
pub fn convert_bip39_mnemonic_to_private_key(
    mnemonic: &str,
) -> Result<SaitoPrivateKey, super::bip39::Bip39Error> {
    let entropy = super::bip39::mnemonic_to_entropy(mnemonic)?;
    if !verify_private_key(&entropy) {
        return Err(super::bip39::Bip39Error::InvalidPrivateKey);
    }
    Ok(entropy)
}

pub fn sign_blob<'a>(vbytes: &'a mut Vec<u8>, private_key: &SaitoPrivateKey) -> &'a mut Vec<u8> {
    let sig = sign(&hash(vbytes.as_ref()), private_key);
    vbytes.extend(&sig);
    vbytes
}

#[cfg(test)]
lazy_static! {
    pub static ref TEST_RNG: tokio::sync::Mutex<rand::rngs::StdRng> =
        tokio::sync::Mutex::new(rand::rngs::StdRng::from_seed([0; 32]));
}

pub async fn generate_random_bytes(len: u64) -> Vec<u8> {
    if len == 0 {
        let x: Vec<u8> = vec![];
        return x;
    }
    // Don't have to be cryptographically secure, since we only need a random hash and only check the signature of that in return

    #[cfg(not(test))]
    {
        let mut rng = rand::thread_rng();
        (0..len).map(|_| rng.gen::<u8>()).collect()
    }
    #[cfg(test)]
    {
        let mut rng = TEST_RNG.lock().await;
        (0..len).map(|_| rng.gen::<u8>()).collect()
    }
}

/// Reads `len` bytes from the operating system CSPRNG.
/// Returns [`CryptoError::RandomnessUnavailable`] if that source cannot provide them.
pub fn generate_secure_random_bytes(len: u64) -> Result<Vec<u8>, CryptoError> {
    if len == 0 {
        return Ok(Vec::new());
    }

    let mut bytes = vec![0u8; len as usize];
    let mut rng = OsRng;
    rng.try_fill_bytes(&mut bytes)
        .map_err(|_| CryptoError::RandomnessUnavailable)?;
    Ok(bytes)
}

pub fn hash(data: &[u8]) -> SaitoHash {
    let mut hasher = Hasher::new();
    // Hashing in parallel can be faster if large enough
    // TODO: Blake3 has benchmarked 128 kb as the cutoff,
    //  the benchmark should be redone for Saito's needs

    #[cfg(feature = "with-rayon")]
    {
        if data.len() > PARALLEL_HASH_BYTE_THRESHOLD {
            hasher.update_rayon(data);
        } else {
            hasher.update(data);
        }
    }
    #[cfg(not(feature = "with-rayon"))]
    {
        hasher.update(data);
    }

    hasher.finalize().into()
}

pub fn sign(message_bytes: &[u8], private_key: &SaitoPrivateKey) -> SaitoSignature {
    let hash = hash(message_bytes);
    sign_hash(&hash, private_key)
}

pub fn sign_hash(hash: &SaitoHash, private_key: &SaitoPrivateKey) -> SaitoSignature {
    let msg = Message::from_digest(*hash);
    let secret = SecretKey::from_slice(private_key).unwrap();
    let sig = SECP256K1_SIGN.sign_ecdsa(&msg, &secret);
    sig.serialize_compact()
}

pub fn verify(msg: &[u8], sig: &SaitoSignature, public_key: &SaitoPublicKey) -> bool {
    let hash = hash(msg);
    verify_signature(&hash, sig, public_key)
}

pub fn verify_signature(
    hash: &SaitoHash,
    sig: &SaitoSignature,
    public_key: &SaitoPublicKey,
) -> bool {
    let msg = Message::from_digest(*hash);

    match (
        PublicKey::from_slice(public_key),
        ecdsa::Signature::from_compact(sig),
    ) {
        (Ok(p), Ok(s)) => SECP256K1_VERIFY.verify_ecdsa(&msg, &s, &p).is_ok(),
        _ => false,
    }
}

pub fn verify_many(hashes: &[[u8; 32]], sigs: &[SaitoSignature], pks: &[PublicKey]) -> Vec<bool> {
    hashes
        .par_iter()
        .zip(sigs)
        .zip(pks)
        .map(|((h, s), p)| {
            let m = Message::from_digest(*h);
            let sig = ecdsa::Signature::from_compact(s).unwrap();
            SECP256K1_VERIFY.verify_ecdsa(&m, &sig, p).is_ok()
        })
        .collect()
}

pub fn is_public_key(key: &SaitoPublicKey) -> bool {
    let result = PublicKey::from_slice(key);
    result.is_ok()
}

///
/// ECDH
///
/// Generate a shared secret for handling encryption given a private key
/// (typically the user's) and the public key of another user on the network.
/// The remote user will be able to generate a shared secret in return using
/// their own privatekey and your publickey.
///
pub fn generate_shared_secret(
    private_key: &SaitoPrivateKey,
    public_key: &SaitoPublicKey,
) -> Result<[u8; 32], secp256k1::Error> {
    let secret_key = SecretKey::from_slice(private_key)?;
    let public_key = PublicKey::from_slice(public_key)?;
    let xy = secp256k1::ecdh::shared_secret_point(&public_key, &secret_key);
    let mut secret = [0u8; 32];
    secret.copy_from_slice(&xy[..32]);
    Ok(secret)
}

///
/// AES - Symmetrical Encryption
///
/// Saito uses AES-256-GCM as its default symmetrical encryption algorith
/// these functions should be used whenever symmetrical encryption is needed
/// i.e. the same password is used for both encryption and decryption.
///
const NONCE_LEN: usize = 12;
const TAG_LEN: usize = 16;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CryptoError {
    RandomnessUnavailable,
    EncryptionFailed,
    InvalidCiphertext,
    AuthenticationFailed,
}

impl std::fmt::Display for CryptoError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let message = match self {
            CryptoError::RandomnessUnavailable => "randomness source is unavailable",
            CryptoError::EncryptionFailed => "encryption failed",
            CryptoError::InvalidCiphertext => "ciphertext is malformed",
            CryptoError::AuthenticationFailed => "authentication failed",
        };

        f.write_str(message)
    }
}

impl std::error::Error for CryptoError {}

///
/// Encrypts plaintext using AES-256-GCM.
/// Returns nonce || ciphertext || authentication tag.
///
pub fn encrypt(key: &[u8; 32], plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let mut nonce_bytes = [0u8; NONCE_LEN];

    let mut rng = OsRng;
    rng.try_fill_bytes(&mut nonce_bytes)
        .map_err(|_| CryptoError::RandomnessUnavailable)?;

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::EncryptionFailed)?;

    let nonce = Nonce::from_slice(&nonce_bytes);

    let encrypted = cipher
        .encrypt(nonce, plaintext)
        .map_err(|_| CryptoError::EncryptionFailed)?;

    let mut output = Vec::with_capacity(NONCE_LEN + encrypted.len());

    output.extend_from_slice(&nonce_bytes);
    output.extend_from_slice(&encrypted);

    Ok(output)
}

///
/// Decrypts an AES-256-GCM ciphertext produced by encrypt().
///
pub fn decrypt(key: &[u8; 32], ciphertext: &[u8]) -> Result<Vec<u8>, CryptoError> {
    if ciphertext.len() < NONCE_LEN + TAG_LEN {
        return Err(CryptoError::InvalidCiphertext);
    }

    let (nonce_bytes, encrypted) = ciphertext.split_at(NONCE_LEN);

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| CryptoError::EncryptionFailed)?;

    let nonce = Nonce::from_slice(nonce_bytes);

    cipher
        .decrypt(nonce, encrypted)
        .map_err(|_| CryptoError::AuthenticationFailed)
}

#[cfg(test)]
mod tests {

    use crate::core::defs::SaitoPrivateKey;

    use super::*;

    // #[test]
    // //
    // // test symmetrical encryption works properly
    // //
    // fn symmetrical_encryption_test() {
    //     let text = "This is our unencrypted text";
    //     let e = encrypt_with_password(text.as_bytes(), "asdf");
    //     let d = decrypt_with_password(e.as_slice(), "asdf");
    //     let dtext = str::from_utf8(&d).unwrap();
    //     assert_eq!(text, dtext);
    // }

    #[test]
    fn keypair_restoration_from_private_key_test() {
        let (public_key, private_key) = generate_keys();
        let (public_key2, private_key2) = generate_keypair_from_private_key(&private_key);
        assert_eq!(public_key, public_key2);
        assert_eq!(private_key, private_key2);
    }

    #[test]
    fn sign_message_test() {
        let msg = <[u8; 32]>::from_hex(
            "5a16ffa08e5fc440772ee962c1d730041f12c7008a6e5c704d13dfd3d1906e0d",
        )
        .unwrap();

        let hex = hash(msg.as_slice());

        let hex_str = hex.to_hex();
        assert_eq!(
            hex_str,
            "f8b1f22222bdbd2e0bce06707a51f5fffa0753b11483c330e3bfddaf5bacabd6"
        );

        let private_key: SaitoPrivateKey = <[u8; 32]>::from_hex(
            "4a16ffa08e5fc440772ee962c1d730041f12c7008a6e5c704d13dfd3d1905e0d",
        )
        .unwrap();

        let (public, _) = generate_keypair_from_private_key(&private_key);

        let signature = sign(&msg, &private_key);
        assert_eq!(signature.len(), 64);
        let hex_str = signature.to_hex();
        assert_eq!(hex_str, "11c0e19856726c42c8ac3ec8e469057f5f8a882f7206377525db00899835b03f6ec3010d19534a5703dd9b1004b4f0e31d19582cdd5aec794541d0d0f339db7c");

        let signature_from_hash = sign_hash(&super::hash(&msg), &private_key);
        assert_eq!(signature_from_hash, signature);

        let result = verify(&msg, &signature, &public);
        assert!(result);
        assert!(verify_signature(
            &super::hash(&msg),
            &signature_from_hash,
            &public
        ));
    }

    #[test]
    fn verify_message_test() {
        let msg = <[u8; 32]>::from_hex(
            "dcf6cceb74717f98c3f7239459bb36fdcd8f350eedbfccfbebf7c0b0161fcd8b",
        )
        .unwrap();

        let (public_key, private_key) = generate_keys();
        let (public_key2, private_key2) = generate_keys();

        assert_eq!(verify(&msg, &sign(&msg, &private_key), &public_key), true);
        assert_eq!(verify(&msg, &sign(&msg, &private_key2), &public_key2), true);
        assert_eq!(verify(&msg, &sign(&msg, &private_key), &public_key2), false);
        assert_eq!(verify(&msg, &sign(&msg, &private_key2), &public_key), false);
    }

    #[test]
    fn is_public_key_test() {
        let (public_key, _) = generate_keys();
        assert!(is_public_key(&public_key));

        let public_key: SaitoPublicKey = [0; 33];
        assert!(!is_public_key(&public_key));

        let public_key: SaitoPublicKey = [u8::try_from('a').unwrap(); 33];
        assert!(!is_public_key(&public_key));
    }

    #[test]
    fn generate_shared_secret_test() {
        let (alice_public, alice_private) = generate_keys();
        let (bob_public, bob_private) = generate_keys();
        let (carol_public, _) = generate_keys();

        let alice_secret = generate_shared_secret(&alice_private, &bob_public).unwrap();
        let bob_secret = generate_shared_secret(&bob_private, &alice_public).unwrap();
        assert_eq!(alice_secret, bob_secret);
        assert_eq!(alice_secret.len(), 32);

        let different_secret = generate_shared_secret(&alice_private, &carol_public).unwrap();
        assert_ne!(alice_secret, different_secret);
    }

    #[test]
    fn encrypt_decrypt_round_trip() {
        let key = [1u8; 32];
        let plaintext = b"this is our unencrypted text";

        let ciphertext = encrypt(&key, plaintext).unwrap();
        let decrypted = decrypt(&key, &ciphertext).unwrap();

        assert_eq!(decrypted.as_slice(), plaintext);
    }

    #[test]
    fn encrypt_decrypt_empty_plaintext() {
        let key = [2u8; 32];

        let ciphertext = encrypt(&key, b"").unwrap();

        assert_eq!(ciphertext.len(), NONCE_LEN + TAG_LEN);

        let decrypted = decrypt(&key, &ciphertext).unwrap();
        assert!(decrypted.is_empty());
    }

    #[test]
    fn encrypt_decrypt_longer_plaintext() {
        let key = [3u8; 32];
        let plaintext: Vec<u8> = (0..4096).map(|i| (i % 251) as u8).collect();

        let ciphertext = encrypt(&key, &plaintext).unwrap();

        assert_eq!(ciphertext.len(), NONCE_LEN + plaintext.len() + TAG_LEN);

        assert_eq!(decrypt(&key, &ciphertext).unwrap(), plaintext);
    }

    #[test]
    fn decrypt_rejects_incorrect_key() {
        let ciphertext = encrypt(&[4u8; 32], b"secret").unwrap();

        assert_eq!(
            decrypt(&[5u8; 32], &ciphertext).unwrap_err(),
            CryptoError::AuthenticationFailed
        );
    }

    #[test]
    fn decrypt_rejects_modified_ciphertext() {
        let key = [6u8; 32];
        let mut ciphertext = encrypt(&key, b"secret").unwrap();

        ciphertext[NONCE_LEN] ^= 0xff;

        assert_eq!(
            decrypt(&key, &ciphertext).unwrap_err(),
            CryptoError::AuthenticationFailed
        );
    }

    #[test]
    fn decrypt_rejects_modified_authentication_tag() {
        let key = [7u8; 32];
        let mut ciphertext = encrypt(&key, b"secret").unwrap();

        let last = ciphertext.len() - 1;
        ciphertext[last] ^= 0xff;

        assert_eq!(
            decrypt(&key, &ciphertext).unwrap_err(),
            CryptoError::AuthenticationFailed
        );
    }

    #[test]
    fn decrypt_rejects_truncated_ciphertext() {
        let key = [8u8; 32];
        let ciphertext = encrypt(&key, &[9u8; 64]).unwrap();

        let truncated = &ciphertext[..ciphertext.len() - 1];

        assert_eq!(
            decrypt(&key, truncated).unwrap_err(),
            CryptoError::AuthenticationFailed
        );

        assert_eq!(
            decrypt(&key, &ciphertext[..NONCE_LEN + TAG_LEN - 1]).unwrap_err(),
            CryptoError::InvalidCiphertext
        );
    }

    #[test]
    fn decrypt_rejects_malformed_ciphertext() {
        let key = [9u8; 32];

        assert_eq!(
            decrypt(&key, b"").unwrap_err(),
            CryptoError::InvalidCiphertext
        );

        assert_eq!(
            decrypt(&key, &[0u8; NONCE_LEN]).unwrap_err(),
            CryptoError::InvalidCiphertext
        );

        assert_eq!(
            decrypt(&key, &[0u8; NONCE_LEN + TAG_LEN - 1]).unwrap_err(),
            CryptoError::InvalidCiphertext
        );
    }

    #[test]
    fn repeated_encryption_uses_a_fresh_nonce() {
        let key = [10u8; 32];
        let plaintext = b"same plaintext encrypted twice";

        let first = encrypt(&key, plaintext).unwrap();
        let second = encrypt(&key, plaintext).unwrap();

        assert_ne!(first, second);
        assert_ne!(&first[..NONCE_LEN], &second[..NONCE_LEN]);

        assert_eq!(decrypt(&key, &first).unwrap(), plaintext);
        assert_eq!(decrypt(&key, &second).unwrap(), plaintext);
    }

    #[test]
    fn generate_secure_random_bytes_returns_requested_length() {
        for len in [0u64, 1, 15, 32, 33, 256] {
            let bytes = generate_secure_random_bytes(len).unwrap();
            assert_eq!(bytes.len() as u64, len);
        }
    }

    #[test]
    fn generate_secure_random_bytes_uses_os_csprng() {
        fn assert_csprng<R: rand::CryptoRng + RngCore>() {}
        assert_csprng::<OsRng>();

        // Same seed as the ordinary test generator behind generate_random_bytes.
        let mut ordinary = rand::rngs::StdRng::from_seed([0; 32]);
        let ordinary_bytes: Vec<u8> = (0..32).map(|_| ordinary.gen()).collect();

        let first = generate_secure_random_bytes(32).unwrap();
        let second = generate_secure_random_bytes(32).unwrap();

        assert_ne!(first, ordinary_bytes);
        assert_ne!(first, second);
    }

    #[test]
    fn compress_public_key_accepts_compressed_and_uncompressed_keys() {
        let (_, private_key) = generate_keys();
        let secret = SecretKey::from_slice(&private_key).unwrap();
        let public_key = PublicKey::from_secret_key(&SECP256K1_SIGN, &secret);
        let compressed = public_key.serialize();
        let uncompressed = public_key.serialize_uncompressed();

        assert_eq!(compressed.len(), 33);
        assert_eq!(uncompressed.len(), 65);
        assert_eq!(compress_public_key(&compressed).unwrap(), compressed);
        assert_eq!(compress_public_key(&uncompressed).unwrap(), compressed);
    }

    #[test]
    fn compress_public_key_matches_the_generator_point() {
        // secp256k1 generator, private scalar 1. Same bytes as publicKeyConvert(uncompressed, true).
        let uncompressed = hex::decode("0479be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8").unwrap();
        let compressed =
            hex::decode("0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798")
                .unwrap();
        assert_eq!(
            compress_public_key(&uncompressed).unwrap().to_vec(),
            compressed
        );
        assert_eq!(
            compress_public_key(&compressed).unwrap().to_vec(),
            compressed
        );
    }

    #[test]
    fn compress_public_key_rejects_invalid_input() {
        assert!(compress_public_key(&[]).is_err());
        assert!(compress_public_key(&[0u8; 33]).is_err());
        assert!(compress_public_key(&[4u8; 65]).is_err());
        assert!(compress_public_key(&[1u8; 32]).is_err());
    }

    #[test]
    fn verify_private_key_accepts_only_scalars_below_the_curve_order() {
        let curve_order: [u8; 32] = [
            0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF,
            0xFF, 0xFE, 0xBA, 0xAE, 0xDC, 0xE6, 0xAF, 0x48, 0xA0, 0x3B, 0xBF, 0xD2, 0x5E, 0x8C,
            0xD0, 0x36, 0x41, 0x41,
        ];
        let mut below_order = curve_order;
        below_order[31] -= 1;

        let (_, private_key) = generate_keys();
        assert!(verify_private_key(&private_key));
        assert!(verify_private_key(&below_order));
        assert!(verify_private_key(&[1u8; 32]));

        assert!(!verify_private_key(&[0u8; 32]));
        assert!(!verify_private_key(&curve_order));
        assert!(!verify_private_key(&[0xFFu8; 32]));
        assert!(!verify_private_key(&[1u8; 31]));
        assert!(!verify_private_key(&[1u8; 33]));
        assert!(!verify_private_key(&[]));
    }

    #[test]
    fn bip39_mnemonics_match_the_npm_phrases() {
        let zero = [0u8; 32];
        let mut one = [0u8; 32];
        one[31] = 1;
        let repeated = [0x11u8; 32];

        assert_eq!(
            convert_private_key_to_bip39_mnemonic(&zero),
            ["abandon"; 23].join(" ") + " art"
        );
        assert_eq!(
            convert_private_key_to_bip39_mnemonic(&one),
            ["abandon"; 23].join(" ") + " diesel"
        );
        assert_eq!(
            convert_private_key_to_bip39_mnemonic(&repeated),
            "baby mass dust captain ".repeat(5) + "baby mass dust cake"
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&convert_private_key_to_bip39_mnemonic(
                &repeated
            ))
            .unwrap(),
            repeated
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&convert_private_key_to_bip39_mnemonic(&one))
                .unwrap(),
            one
        );
    }

    #[test]
    fn bip39_decoder_rejects_invalid_phrases_and_scalars() {
        let phrase = convert_private_key_to_bip39_mnemonic(&[0x11u8; 32]);
        let mut words: Vec<&str> = phrase.split(' ').collect();
        words[23] = "abandon";
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&words.join(" ")),
            Err(super::super::bip39::Bip39Error::InvalidChecksum)
        );
        words = phrase.split(' ').collect();
        words[23] = "notaword";
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&words.join(" ")),
            Err(super::super::bip39::Bip39Error::UnknownWord)
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&words[..23].join(" ")),
            Err(super::super::bip39::Bip39Error::InvalidWordCount)
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(
                "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
            ),
            Err(super::super::bip39::Bip39Error::InvalidEntropyLength)
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&convert_private_key_to_bip39_mnemonic(
                &[0u8; 32]
            )),
            Err(super::super::bip39::Bip39Error::InvalidPrivateKey)
        );

        let fullwidth = phrase.replacen('b', "\u{FF42}", 1);
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&fullwidth).unwrap(),
            [0x11u8; 32]
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&format!(" {phrase}")),
            Err(super::super::bip39::Bip39Error::InvalidWordCount)
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&phrase.replacen(' ', "  ", 1)),
            Err(super::super::bip39::Bip39Error::InvalidWordCount)
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&phrase.replacen('b', "B", 1)),
            Err(super::super::bip39::Bip39Error::UnknownWord)
        );
        assert_eq!(
            convert_bip39_mnemonic_to_private_key(&format!("{phrase}\n")),
            Err(super::super::bip39::Bip39Error::UnknownWord)
        );
    }
}
