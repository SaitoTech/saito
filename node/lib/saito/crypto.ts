import crypto from 'crypto-browserify';
import * as Base58 from 'base-58';
import secp256k1 from 'secp256k1';
const bip39 = require('bip39');

class Crypto {
  public app: any;

  constructor(app) {
    this.app = app || {};
  }

  public hash(buffer: Uint8Array | string): string {
    // buffer = buffer || "";
    if (typeof buffer === 'string') {
      return this.app.core.crypto.hash(Buffer.from(buffer));
    }
    // 64-bit hash
    return this.app.core.crypto.hash(buffer);
  }

  public signBuffer(buffer: Uint8Array, privateKey: string): string {
    return this.app.core.crypto.signBuffer(buffer, privateKey);
  }

  public verifySignature(buffer: Uint8Array, sig: string, publicKey: string): boolean {
    const digest = Buffer.from(this.hash(buffer), 'hex');
    return this.app.core.crypto.verifySignature(digest, sig, publicKey);
  }

  public signMessage(msg: string, privateKey: string): string {
    return this.signBuffer(Buffer.from(msg, 'utf-8'), privateKey);
  }

  public verifyMessage(msg: string, sig: string, publicKey: string): boolean {
    return this.verifySignature(Buffer.from(msg, 'utf-8'), sig, publicKey);
  }

  /**
   * Verify a routing capability path.
   *
   * @param path            Array of routing hops
   *  - to: <publickey>
   *  - value: base64 of JSON object
   *  - sig: signature
   * @param publickey       Public key expected to have signed hop 0
   * @param hash            Optional canonical hash to combine each hop (e.g. nft.id)
   *
   * @returns true if the routing path is cryptographically valid
   **/
  verifyRoutingPath(path: any[], publickey: string, binding_hash: string | null = ''): boolean {
    // Basic structural checks
    if (!Array.isArray(path) || path.length === 0) {
      return false;
    }

    if (!publickey || typeof publickey !== 'string') {
      return false;
    }

    let expected_signer = publickey;

    for (let i = 0; i < path.length; i++) {
      const hop = path[i];

      if (
        !hop ||
        typeof hop.to !== 'string' ||
        typeof hop.value !== 'string' ||
        typeof hop.sig !== 'string'
      ) {
        return false;
      }

      const to = hop.to || '';
      const value = hop.value || '';
      const sig = hop.sig || '';
      const canonical_string = `${to}|${value}|${binding_hash}`;
      const digest = this.hash(canonical_string);

      console.log('verifying hop ' + i + ' against digest ' + digest);
      console.log('expected signer: ' + expected_signer);
      console.log('sig: ' + sig);

      const valid = this.verifyMessage(digest, sig, expected_signer);

      if (!valid) {
        console.log('this sig is invalid...');
        return false;
      }
      console.log('this sig is valid...');

      // Authority advances to the recipient of this hop
      expected_signer = to;
    }

    return true;
  }

  /**
   * Encrypts with the central AES-256-GCM implementation.
   * Returns nonce || ciphertext || authentication tag.
   */
  public encrypt(key: Buffer, plaintext: Buffer): Buffer {
    return Buffer.from(this.app.core.crypto.encrypt(key, plaintext));
  }

  /**
   * Decrypts bytes produced by encrypt().
   */
  public decrypt(key: Buffer, ciphertext: Buffer): Buffer {
    return Buffer.from(this.app.core.crypto.decrypt(key, ciphertext));
  }

  generateKeys(): string {
    return this.app.core.crypto.generatePrivateKey();
  }

  generatePublicKey(privateKey: string): string {
    return this.app.core.crypto.generatePublicKey(privateKey);
  }

  generateSharedSecret(privateKeyHex: string, publicKeyBase58: string): string {
    return this.app.core.crypto.generateSharedSecret(privateKeyHex, publicKeyBase58);
  }

  /**
   * Creates a random number, but not a privatekey. used for
   * XOR encryption in the game engine among other uses. public/private keypair. returns the string
   * @returns {string} private key
   */
  generateRandomNumber() {
    const randomNumber = crypto.randomBytes(32);
    return randomNumber.toString('hex');
  }

  ///////////////////////////////////
  // ELLIPTICAL CURVE CRYPTOGRAPHY //
  ///////////////////////////////////
  /**
   * Compresses public key
   *
   * @param {string} pubkey
   * @returns {string} compressed publickey
   */
  compressPublicKey(pubkey) {
    // prettier-ignore
    // eslint-disable-next-line @typescript-eslint/ban-ts-comment
    // @ts-ignore
    return this.toBase58(secp256k1.publicKeyConvert(Buffer.from(pubkey, "hex"), true).toString("hex"));
  }

  /**
   * Converts base58 string to hex string
   *
   * @param {string} t string to convertches
   * @returns {string} converted string
   */
  fromBase58(t: string): string {
    return Buffer.from(Base58.decode(t)).toString('hex');
  }

  /**
   * Converts hex string to base58 string
   *
   * @param {string} t string to convert
   * @returns {string} converted string
   */
  toBase58(t: string): string {
    return Base58.encode(Buffer.from(t, 'hex'));
  }

  stringToBase64(str: string): string {
    return Buffer.from(str, 'utf-8').toString('base64');
  }

  base64ToString(str: string): string {
    return Buffer.from(str, 'base64').toString('utf-8');
  }

  stringToHex(str) {
    return Buffer.from(str, 'utf-8').toString('hex');
  }

  hexToString(hex) {
    return Buffer.from(hex, 'hex').toString('utf-8');
  }

  //////////////////////////
  // XOR - used in gaming //
  //////////////////////////
  //
  // XOR encrypt and decrypt code taken from
  //
  // https://www.npmjs.com/package/bitwise-xor
  //
  // this needs to be replaced by a more secure commutive encryption algorithm
  //
  xor(a, b) {
    let i;
    if (!Buffer.isBuffer(a)) a = new Buffer(a);
    if (!Buffer.isBuffer(b)) b = new Buffer(b);
    const res = [];
    if (a.length > b.length) {
      for (i = 0; i < b.length; i++) {
        res.push(a[i] ^ b[i]);
      }
    } else {
      for (i = 0; i < a.length; i++) {
        res.push(a[i] ^ b[i]);
      }
    }
    return new Buffer(res);
  }

  //
  // TODO - don't pad key this way as it creates attack vectors
  //
  encodeXOR(plaintext, key) {
    while (plaintext.length > key.length) {
      key = key + key;
    }
    return this.xor(Buffer.from(plaintext, 'hex'), Buffer.from(key, 'hex')).toString('hex');
  }

  //
  // TODO - don't pad key this way as it creates attack vectors
  //
  decodeXOR(str, key) {
    while (str.length > key.length) {
      key = key + key;
    }
    return this.xor(Buffer.from(str, 'hex'), Buffer.from(key, 'hex')).toString('hex');
  }

  /**
   * returns true if this is an encrypted message as opposed to
   * a plaintext-containing javascript object.
   **/
  isEncrypted(msg) {
    if (typeof msg === 'string' && msg.startsWith('EM1:')) {
      return true;
    }
    try {
      let msg2 = JSON.parse(msg);
      if (msg2.ct) {
        return true;
      }
    } catch (err) {
      return false;
    }
    return false;
  }

  //////////////////////////
  // Faster Serialization //
  //////////////////////////
  //
  // Yes, this isn't a cryptographic function, but we can put it here
  // until it makes sense to create a dedicated helper class.
  //
  fastSerialize(jsobj) {
    return JSON.stringify(jsobj);
    //    return stringify(jsobj);
  }

  // used in games
  convertStringToDecimalPrecision(stringx, p = 8) {
    stringx = parseFloat(stringx);
    return stringx.toFixed(p).replace(/0+$/, '').replace(/\.$/, '.0').replace(/\.0$/, '');
  }
  // used in games
  convertFloatToSmartPrecision(num, max_precision = 8, min_precision = 0) {
    let stringx = Number(num)
      .toFixed(max_precision)
      .replace(/0+$/, '')
      .replace(/\.$/, '.0')
      .replace(/\.0$/, '');
    if (min_precision) {
      let split_string = stringx.split('.');
      let fraction = split_string[1] || '';
      if (fraction.length < min_precision) {
        fraction = fraction.padEnd(min_precision, '0');
      }
      stringx = split_string[0] + '.' + fraction;
    }

    return stringx;
  }

  isPublicKey(key: string) {
    if (!key || typeof key !== 'string') {
      return false;
    }
    if (key.indexOf('@') <= 0) {
      if (this.isBase58(key)) {
        return this.app.core.crypto.isPublicKey(key);
      } else {
        return false;
      }
    }
    return false;
  }

  isBase58(t: string) {
    return /^[A-HJ-NP-Za-km-z1-9]*$/.test(t);
  }

  generateSeedFromPrivateKey(existingPrivateKey: String) {
    // Create a seed that will deterministically generate your key first
    let seed = Buffer.from(existingPrivateKey, 'hex');

    // Generate mnemonic from this seed
    const mnemonic = bip39.entropyToMnemonic(seed);

    return mnemonic;
  }

  getPrivateKeyFromSeed(mnemonic: string) {
    try {
      // Validate the mnemonic
      if (!bip39.validateMnemonic(mnemonic)) {
        throw new Error('Invalid mnemonic');
      }

      // Convert mnemonic back to entropy
      const privateKey = bip39.mnemonicToEntropy(mnemonic);

      // Verify if this is a valid secp256k1 private key
      if (!secp256k1.privateKeyVerify(Buffer.from(privateKey, 'hex'))) {
        throw new Error('Generated private key is not valid for secp256k1');
      }

      return privateKey;
    } catch (error) {
      console.error('Error getting private key from seed:', error);
      return null;
    }
  }

  ////////////////////////
  // NFT UTILITES
  ////////////////////////

  hexToBytes(hex) {
    let clean = hex.startsWith('0x') ? hex.slice(2) : hex;
    let out = new Uint8Array(clean.length / 2);
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.substr(i * 2, 2), 16);
    }
    return out;
  }

  base58ToBytes(str) {
    // Bitcoin Base58 alphabet
    let B58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
    let B58_MAP = (() => {
      let m = new Map();
      for (let i = 0; i < B58_ALPHABET.length; i++) m.set(B58_ALPHABET[i], i);
      return m;
    })();

    // Count leading zeros
    let zeros = 0;
    while (zeros < str.length && str[zeros] === '1') zeros++;

    // Base58 decode to a big integer in bytes (base256)
    let bytes = [];
    for (let i = zeros; i < str.length; i++) {
      let val = B58_MAP.get(str[i]);
      if (val == null) throw new Error('Invalid Base58 character');
      let carry = val;
      for (let j = 0; j < bytes.length; j++) {
        let x = bytes[j] * 58 + carry;
        bytes[j] = x & 0xff;
        carry = x >> 8;
      }
      while (carry > 0) {
        bytes.push(carry & 0xff);
        carry >>= 8;
      }
    }

    // Add leading zeros
    for (let k = 0; k < zeros; k++) bytes.push(0);

    // Output is little-endian; reverse to big-endian
    bytes.reverse();
    return new Uint8Array(bytes);
  }
}

export default Crypto;
