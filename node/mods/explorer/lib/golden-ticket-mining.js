const { fromBase58 } = require('saito-js/lib/util');
const { TransactionType } = require('saito-js/lib/transaction');
const Transaction = require('saito-js/lib/transaction').default;
const Slip = require('saito-js/lib/slip').default;

const { logManualProduction } = require('./manual-production-log');

const MINING_YIELD_INTERVAL = 1000;
const CONSENSUS_TRANSITION_V1V2_BLOCK_ID = 99999999;
const DIFFICULTY_STEPS_PER_BIT = 100;

// SCALE[r] = round(2^64 * 2^(-r/100)) for r in 0..=100.
const DIFFICULTY_SCALE = [
  0x10000000000000000n, 0xfe3b4f4dce1af000n, 0xfc79bf1c0b6b9000n, 0xfabb49e32ca80000n,
  0xf8ffea256da96800n, 0xf7479a6ec0217800n, 0xf5925554ba6eb800n, 0xf3e01576868f3800n,
  0xf230d57cd1312000n, 0xf0849019b8e17800n, 0xeedb4008bd589000n, 0xed34e00eaee40800n,
  0xeb916af99dedf800n, 0xe9f0dba0caa18000n, 0xe8532ce494ac1000n, 0xe6b859ae6b1b6000n,
  0xe5205cf0bc584800n, 0xe38b31a6e63d6000n, 0xe1f8d2d5264a5800n, 0xe0693b8889f2c800n,
  0xdedc66d6df090000n, 0xdd524fdea4446000n, 0xdbcaf1c6f9e2f000n, 0xda4647bf92665000n,
  0xd8c44d00a36b7800n, 0xd744fccad69d6800n, 0xd5c852673ac27000n, 0xd44e492734e3c800n,
  0xd2d6dc64718fa000n, 0xd1620780d6350800n, 0xcfefc5e67299f000n, 0xce801307726a9800n,
  0xcd12ea5e0ee2f000n, 0xcba8476c8090e800n, 0xca4025bcf1303000n, 0xc8da80e16d9ef800n,
  0xc7775473d7eb4800n, 0xc6169c15d9795800n, 0xc4b85370d5424000n, 0xc35c7635da2ad000n,
  0xc203001d9572e000n, 0xc0abece8453c7000n, 0xbf57385dab2a7800n, 0xbe04de4cff17c000n,
  0xbcb4da8ce1e4e000n, 0xbb6728fb505dc000n, 0xba1bc57d96362800n, 0xb8d2ac00411d7000n,
  0xb78bd87713e8f800n, 0xb64746dcf9d57000n, 0xb504f333f9de6800n, 0xb3c4d9852a2c7800n,
  0xb286f5e0a399a800n, 0xb14b445d754bd000n, 0xb011c1199864e000n, 0xaeda6839e3c90000n,
  0xada535e9fffa4800n, 0xac72265c5b09f800n, 0xab4135ca1c9ee800n, 0xaa1260731a115000n,
  0xa8e5a29dca9b6000n, 0xa7baf8973b9f0800n, 0xa6925eb305001000n, 0xa56bd14b3d934000n,
  0xa4474cc06fa1a000n, 0xa324cd798d803800n, 0xa2044fe3e63be800n, 0xa0e5d0731a596000n,
  0x9fc94ba110a8d000n, 0x9eaebdedeb2d9800n, 0x9d9623dffc194800n, 0x9c7f7a03bada8000n,
  0x9b6abcebb93ec000n, 0x9a57e93098a7c000n, 0x9946fb70ff53b800n, 0x9837f0518db8a800n,
  0x972ac47cd3f25800n, 0x961f74a347434000n, 0x9515fd7b37a7b800n, 0x940e5bc0c57be000n,
  0x93088c35d733a000n, 0x92048ba20f24f800n, 0x910256d2c1643800n, 0x9001ea9ae9b24800n,
  0x8f0343d3217cd000n, 0x8e065f5995efc800n, 0x8d0b3a11fe18d800n, 0x8c11d0e5911c1800n,
  0x8b1a20c2fc7a1000n, 0x8a24269e5a670000n, 0x892fdf7128332000n, 0x883d483a3cc41000n,
  0x874c5dfdbf1ee000n, 0x865d1dc51d02f000n, 0x856f849f01957800n, 0x84838f9f4c1d6800n,
  0x83993bdf06cfe000n, 0x82b0867c5dacd000n, 0x81c96c9a956ba800n, 0x80e3eb6202786000n,
  0x8000000000000000n
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function hashToBigInt(hashHex) {
  const bytes = Buffer.from(hashHex, 'hex');
  let value = 0n;
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8n) | BigInt(bytes[i]);
  }
  return value;
}

function leadingZeroBits(hashHex) {
  const value = hashToBigInt(hashHex);
  if (value === 0n) {
    return 256;
  }

  let bits = 0;
  for (let i = 255; i >= 0; i--) {
    if ((value & (1n << BigInt(i))) !== 0n) {
      break;
    }
    bits++;
  }
  return bits;
}

function maxHashForDifficulty(difficulty) {
  if (difficulty === 0) {
    return (1n << 256n) - 1n;
  }

  const wholeBits = Math.floor(difficulty / DIFFICULTY_STEPS_PER_BIT);
  const frac = difficulty % DIFFICULTY_STEPS_PER_BIT;
  if (wholeBits > 256) {
    return null;
  }

  const shift = 256 - wholeBits;
  const scale = DIFFICULTY_SCALE[frac];
  const exclusive = shift >= 64 ? scale << BigInt(shift - 64) : scale >> BigInt(64 - shift);
  if (exclusive === 0n) {
    return null;
  }
  return exclusive - 1n;
}

function hashMeetsDifficulty(solutionHash, difficulty, blockId) {
  if (blockId < CONSENSUS_TRANSITION_V1V2_BLOCK_ID) {
    return leadingZeroBits(solutionHash) >= difficulty;
  }

  const maxHash = maxHashForDifficulty(difficulty);
  if (maxHash === null) {
    return false;
  }
  return hashToBigInt(solutionHash) <= maxHash;
}

function serializeGoldenTicket(targetHex, randomHex, publicKeyBase58) {
  const target = Buffer.from(targetHex, 'hex');
  const random = Buffer.from(randomHex, 'hex');
  const publicKey = Buffer.from(fromBase58(publicKeyBase58), 'hex');
  return Buffer.concat([target, random, publicKey]);
}

async function createGoldenTicketTransaction(app, goldenTicketBytes) {
  const publicKey = await app.wallet.getPublicKey();
  const tx = new Transaction();
  tx.type = TransactionType.GoldenTicket;
  tx.data = new Uint8Array(goldenTicketBytes);

  const input = new Slip();
  input.publicKey = publicKey;
  input.amount = 0n;
  input.blockId = 0n;
  input.txOrdinal = 0n;

  const output = new Slip();
  output.publicKey = publicKey;
  output.amount = 0n;
  output.blockId = 0n;
  output.txOrdinal = 0n;

  tx.addFromSlip(input);
  tx.addToSlip(output);
  tx.generateHashForSignature();
  await tx.instance.sign();
  return tx;
}

/**
 * Mine exactly one golden ticket for the current chain tip and propagate it.
 */
async function mineAndSubmitOneGoldenTicket(app, deadlineMs = Date.now() + 600_000) {
  const blocks = await app.core.blockchain.getBlocks(1, false);
  const latest = Array.isArray(blocks) && blocks.length ? blocks[0] : null;
  if (!latest?.hash) {
    throw new Error('Explorer: cannot mine golden ticket without a chain tip');
  }

  const targetHex = String(latest.hash);
  const blockId = Number(latest.id);
  const difficulty = Number(latest.difficulty);
  if (!Number.isFinite(blockId) || blockId < 0) {
    throw new Error('Explorer: invalid golden ticket parent block id');
  }
  if (!Number.isFinite(difficulty) || difficulty < 0) {
    throw new Error('Explorer: invalid golden ticket difficulty');
  }

  const publicKey = await app.wallet.getPublicKey();
  let attempts = 0;

  while (Date.now() < deadlineMs) {
    const randomHex = Math.random().toString(16).slice(2).padEnd(64, '0').slice(0, 64);
    const goldenTicketBytes = serializeGoldenTicket(targetHex, randomHex, publicKey);
    const solutionHash = app.crypto.hash(goldenTicketBytes);

    if (hashMeetsDifficulty(solutionHash, difficulty, blockId)) {
      logManualProduction(
        `GT found after ${attempts} attempts (target=${targetHex.slice(0, 16)}...)`
      );
      logManualProduction('GT transaction created');
      const tx = await createGoldenTicketTransaction(app, goldenTicketBytes);
      logManualProduction('GT transaction submitted to network');
      await app.network.propagateTransaction(tx);
      logManualProduction('Mining completed — golden ticket propagated');
      return tx;
    }

    attempts++;
    if (attempts % MINING_YIELD_INTERVAL === 0) {
      await sleep(0);
    }
  }

  throw new Error('Explorer: golden ticket mining timed out');
}

module.exports = {
  mineAndSubmitOneGoldenTicket
};
