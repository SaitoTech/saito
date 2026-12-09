'use strict';

const Crypto = require('../crypto').default;
const crypto = require('crypto-browserify');
const secp256k1 = require('secp256k1');

class CryptoCore extends Crypto {
  /**
   * Encrypts with AES
   * @param {string} msg msg to encrypt
   * @param {string} secret shared secret
   * @returns {string} json object
   */
  aesEncrypt(msg, secret) {
    const node_cryptojs = require('node-cryptojs-aes');
    const CryptoJS = node_cryptojs.CryptoJS;
    const JsonFormatter = node_cryptojs.JsonFormatter;
    const rp = secret.toString('hex');
    const en = CryptoJS.AES.encrypt(msg, rp, { format: JsonFormatter });
    return en.toString();
  }

  /**
   * Decrypt with AES
   * @param {string} msg encrypted json object from aesEncrypt
   * @param {string} secret shared secret
   * @returns {string} unencrypted string
   */
  aesDecrypt(msg, secret) {
    const node_cryptojs = require('node-cryptojs-aes');
    const CryptoJS = node_cryptojs.CryptoJS;
    const JsonFormatter = node_cryptojs.JsonFormatter;
    const rp = secret.toString('hex');
    const de = CryptoJS.AES.decrypt(msg, rp, { format: JsonFormatter });
    return CryptoJS.enc.Utf8.stringify(de);
  }

  /**
   * Encrypts binary data using ECIES (Elliptic Curve Integrated Encryption Scheme)
   * with a Saito public key. This allows encrypting files or any binary data.
   *
   * @param {string} str - plain text to encrypt
   * @param {string} recipientPublicKey - The Saito public key (base58) to encrypt for
   * @returns {Promise<Buffer>} The encrypted data as a buffer
   * @throws {Error} If encryption fails or invalid public key
   *
   * Hint --  data = Buffer.from(str, 'utf8');
   */
  encryptWithPublicKey(data, recipientPublicKey) {
    const node_cryptojs = require('node-cryptojs-aes');
    try {
      // Convert base58 public key to hex format for secp256k1
      const publicKeyHex = this.fromBase58(recipientPublicKey);
      const publicKeyBuffer = Buffer.from(publicKeyHex, 'hex');

      // Generate ephemeral key pair
      let ephemeralPrivateKey;
      let ephemeralPublicKey;

      do {
        ephemeralPrivateKey = crypto.randomBytes(32);
      } while (!secp256k1.privateKeyVerify(ephemeralPrivateKey));

      ephemeralPublicKey = Buffer.from(secp256k1.publicKeyCreate(ephemeralPrivateKey, false));

      // Compute shared secret using ECDH
      const sharedPoint = Buffer.from(
        secp256k1.publicKeyTweakMul(publicKeyBuffer, ephemeralPrivateKey)
      );

      // Derive encryption key from shared secret (using x-coordinate)
      const sharedSecret = sharedPoint.slice(1, 33); // Extract x-coordinate (32 bytes)

      // Encrypt the data using AES with the shared secret
      const encryptedData = this.aesEncrypt(data.toString('base64'), sharedSecret);

      // Create the final encrypted package: ephemeral public key + encrypted data
      const ephemeralPublicKeyCompressed = Buffer.from(
        secp256k1.publicKeyConvert(ephemeralPublicKey, true)
      );
      const encryptedBuffer = Buffer.from(encryptedData, 'utf8');

      // Package: [33 bytes ephemeral pubkey] + [encrypted data]
      const result = Buffer.concat([ephemeralPublicKeyCompressed, encryptedBuffer]);

      return result;
    } catch (error) {
      console.error('Error encrypting with public key:', error, recipientPublicKey);
      throw new Error(`Encryption failed: ${error.message}`);
    }
  }

  /**
   * Decrypts binary data using ECIES with this wallet's private key.
   *
   * @param {Buffer} encryptedData - The encrypted data buffer (ephemeral pubkey + encrypted data)
   * @param {string} privateKeyHex - our base58 encoded private key provided by the wallet via the module
   * @returns {string} The decrypted data as a readable string (or stringified JSON object)
   * @throws {Error} If decryption fails or invalid data format
   *
   * HINT -- returnValue.toString('utf8') --> readable text
   */
  decryptWithPrivateKey(encryptedData, privateKeyHex) {
    const node_cryptojs = require('node-cryptojs-aes');
    try {
      if (encryptedData.length < 33) {
        throw new Error('Invalid encrypted data format: too short');
      }

      // Extract ephemeral public key (first 33 bytes) and encrypted payload
      const ephemeralPublicKey = encryptedData.slice(0, 33);
      const encryptedPayload = encryptedData.slice(33);

      // Get our private key
      const privateKeyBuffer = Buffer.from(privateKeyHex, 'hex');

      // Verify the ephemeral public key is valid
      if (!secp256k1.publicKeyVerify(ephemeralPublicKey)) {
        throw new Error('Invalid ephemeral public key in encrypted data');
      }

      // Convert ephemeral public key to uncompressed format for ECDH
      const ephemeralPublicKeyUncompressed = Buffer.from(
        secp256k1.publicKeyConvert(ephemeralPublicKey, false)
      );

      // Compute shared secret using ECDH
      const sharedPoint = Buffer.from(
        secp256k1.publicKeyTweakMul(ephemeralPublicKeyUncompressed, privateKeyBuffer)
      );

      // Derive decryption key from shared secret (using x-coordinate)
      const sharedSecret = sharedPoint.slice(1, 33); // Extract x-coordinate (32 bytes)

      // Decrypt the data using AES
      const encryptedString = encryptedPayload.toString('utf8');
      const decryptedBase64 = this.aesDecrypt(encryptedString, sharedSecret);

      if (!decryptedBase64) {
        throw new Error('Failed to decrypt data - invalid shared secret or corrupted data');
      }

      // Convert back from base64 to binary
      const decryptedData = Buffer.from(decryptedBase64, 'base64');

      return decryptedData;
    } catch (error) {
      console.error('Error decrypting with private key:', error);
    }
  }
}

module.exports = CryptoCore;
