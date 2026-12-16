const { Buffer } = require('buffer');
const secp256k1 = require('secp256k1');

function asBuffer(value) {
  return Buffer.isBuffer(value) ? value : Buffer.from(value);
}

globalThis.saitoSecp256k1 = {
  publicKeyConvert(publicKey, compressed) {
    return new Uint8Array(secp256k1.publicKeyConvert(asBuffer(publicKey), compressed));
  },
  publicKeyTweakMul(publicKey, tweak) {
    return new Uint8Array(secp256k1.publicKeyTweakMul(asBuffer(publicKey), asBuffer(tweak), true));
  }
};
