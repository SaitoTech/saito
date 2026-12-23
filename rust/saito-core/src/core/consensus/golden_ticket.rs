use std::convert::TryInto;
use std::io::{Error, ErrorKind};

use serde::{Deserialize, Serialize};

use crate::core::consensus::block::CONSENSUS_TRANSITION_V1V2_BLOCK_ID;
use crate::core::defs::{BlockId, SaitoHash, SaitoPublicKey};
use crate::core::util::crypto::hash;

/// V2 difficulty counts hundredths of a bit. 100 steps ≈ 2x work.
const DIFFICULTY_STEPS_PER_BIT: u64 = 100;

/// SCALE[r] = round(2^64 * 2^(-r/100)) for r in 0..=100.
const DIFFICULTY_SCALE: [u128; 101] = [
    0x10000000000000000,
    0xfe3b4f4dce1af000,
    0xfc79bf1c0b6b9000,
    0xfabb49e32ca80000,
    0xf8ffea256da96800,
    0xf7479a6ec0217800,
    0xf5925554ba6eb800,
    0xf3e01576868f3800,
    0xf230d57cd1312000,
    0xf0849019b8e17800,
    0xeedb4008bd589000,
    0xed34e00eaee40800,
    0xeb916af99dedf800,
    0xe9f0dba0caa18000,
    0xe8532ce494ac1000,
    0xe6b859ae6b1b6000,
    0xe5205cf0bc584800,
    0xe38b31a6e63d6000,
    0xe1f8d2d5264a5800,
    0xe0693b8889f2c800,
    0xdedc66d6df090000,
    0xdd524fdea4446000,
    0xdbcaf1c6f9e2f000,
    0xda4647bf92665000,
    0xd8c44d00a36b7800,
    0xd744fccad69d6800,
    0xd5c852673ac27000,
    0xd44e492734e3c800,
    0xd2d6dc64718fa000,
    0xd1620780d6350800,
    0xcfefc5e67299f000,
    0xce801307726a9800,
    0xcd12ea5e0ee2f000,
    0xcba8476c8090e800,
    0xca4025bcf1303000,
    0xc8da80e16d9ef800,
    0xc7775473d7eb4800,
    0xc6169c15d9795800,
    0xc4b85370d5424000,
    0xc35c7635da2ad000,
    0xc203001d9572e000,
    0xc0abece8453c7000,
    0xbf57385dab2a7800,
    0xbe04de4cff17c000,
    0xbcb4da8ce1e4e000,
    0xbb6728fb505dc000,
    0xba1bc57d96362800,
    0xb8d2ac00411d7000,
    0xb78bd87713e8f800,
    0xb64746dcf9d57000,
    0xb504f333f9de6800,
    0xb3c4d9852a2c7800,
    0xb286f5e0a399a800,
    0xb14b445d754bd000,
    0xb011c1199864e000,
    0xaeda6839e3c90000,
    0xada535e9fffa4800,
    0xac72265c5b09f800,
    0xab4135ca1c9ee800,
    0xaa1260731a115000,
    0xa8e5a29dca9b6000,
    0xa7baf8973b9f0800,
    0xa6925eb305001000,
    0xa56bd14b3d934000,
    0xa4474cc06fa1a000,
    0xa324cd798d803800,
    0xa2044fe3e63be800,
    0xa0e5d0731a596000,
    0x9fc94ba110a8d000,
    0x9eaebdedeb2d9800,
    0x9d9623dffc194800,
    0x9c7f7a03bada8000,
    0x9b6abcebb93ec000,
    0x9a57e93098a7c000,
    0x9946fb70ff53b800,
    0x9837f0518db8a800,
    0x972ac47cd3f25800,
    0x961f74a347434000,
    0x9515fd7b37a7b800,
    0x940e5bc0c57be000,
    0x93088c35d733a000,
    0x92048ba20f24f800,
    0x910256d2c1643800,
    0x9001ea9ae9b24800,
    0x8f0343d3217cd000,
    0x8e065f5995efc800,
    0x8d0b3a11fe18d800,
    0x8c11d0e5911c1800,
    0x8b1a20c2fc7a1000,
    0x8a24269e5a670000,
    0x892fdf7128332000,
    0x883d483a3cc41000,
    0x874c5dfdbf1ee000,
    0x865d1dc51d02f000,
    0x856f849f01957800,
    0x84838f9f4c1d6800,
    0x83993bdf06cfe000,
    0x82b0867c5dacd000,
    0x81c96c9a956ba800,
    0x80e3eb6202786000,
    0x8000000000000000,
];

#[serde_with::serde_as]
#[derive(Serialize, Deserialize, Debug, Clone)]
pub struct GoldenTicket {
    pub target: SaitoHash,
    pub(crate) random: SaitoHash,
    #[serde_as(as = "[_; 33]")]
    pub(crate) public_key: SaitoPublicKey,
}

impl GoldenTicket {
    #[allow(clippy::new_without_default)]

    pub fn new(target: SaitoHash, random: SaitoHash, public_key: SaitoPublicKey) -> Self {
        return Self {
            target,
            random,
            public_key,
        };
    }

    pub fn create(
        previous_block_hash: SaitoHash,
        random_bytes: SaitoHash,
        public_key: SaitoPublicKey,
    ) -> GoldenTicket {
        GoldenTicket::new(previous_block_hash, random_bytes, public_key)
    }

    pub fn deserialize_from_net(bytes: &Vec<u8>) -> Result<GoldenTicket, Error> {
        if bytes.len() != 97 {
            return Err(Error::from(ErrorKind::InvalidData));
        }
        let target: SaitoHash = bytes[0..32]
            .try_into()
            .or(Err(Error::from(ErrorKind::InvalidData)))?;
        let random: SaitoHash = bytes[32..64]
            .try_into()
            .or(Err(Error::from(ErrorKind::InvalidData)))?;
        let public_key: SaitoPublicKey = bytes[64..97]
            .try_into()
            .or(Err(Error::from(ErrorKind::InvalidData)))?;
        Ok(GoldenTicket::new(target, random, public_key))
    }

    pub fn serialize_for_net(&self) -> Vec<u8> {
        let vbytes: Vec<u8> = [
            self.target.as_slice(),
            self.random.as_slice(),
            self.public_key.as_slice(),
        ]
        .concat();
        vbytes
    }

    pub fn validate(&self, difficulty: u64, block_id: BlockId) -> bool {
        let solution_hash = hash(&self.serialize_for_net());

        GoldenTicket::validate_hashing_difficulty(&solution_hash, difficulty, block_id)
    }

    pub fn validate_hashing_difficulty(
        solution_hash: &SaitoHash,
        difficulty: u64,
        block_id: BlockId,
    ) -> bool {
        if block_id >= CONSENSUS_TRANSITION_V1V2_BLOCK_ID {
            GoldenTicket::validate_hashing_difficulty_v2(solution_hash, difficulty)
        } else {
            GoldenTicket::validate_hashing_difficulty_v1(solution_hash, difficulty)
        }
    }

    fn validate_hashing_difficulty_v1(solution_hash: &SaitoHash, difficulty: u64) -> bool {
        let solution = primitive_types::U256::from_big_endian(solution_hash);
        solution.leading_zeros() >= difficulty as u32
    }

    fn validate_hashing_difficulty_v2(solution_hash: &SaitoHash, difficulty: u64) -> bool {
        let solution = primitive_types::U256::from_big_endian(solution_hash);
        match GoldenTicket::max_hash_for_difficulty(difficulty) {
            Some(max_hash) => solution <= max_hash,
            None => false,
        }
    }

    fn max_hash_for_difficulty(difficulty: u64) -> Option<primitive_types::U256> {
        if difficulty == 0 {
            return Some(!primitive_types::U256::zero());
        }

        let whole_bits = difficulty / DIFFICULTY_STEPS_PER_BIT;
        let frac = (difficulty % DIFFICULTY_STEPS_PER_BIT) as usize;
        if whole_bits > 256 {
            return None;
        }

        let shift = 256 - whole_bits;
        let scale = DIFFICULTY_SCALE[frac];
        let exclusive = if shift >= 64 {
            primitive_types::U256::from(scale) << ((shift - 64) as usize)
        } else {
            primitive_types::U256::from(scale >> ((64 - shift) as usize))
        };

        if exclusive == primitive_types::U256::zero() {
            None
        } else {
            Some(exclusive - 1)
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::core::consensus::block::CONSENSUS_TRANSITION_V1V2_BLOCK_ID;
    use crate::core::consensus::golden_ticket::GoldenTicket;
    use crate::core::consensus::wallet::Wallet;
    use crate::core::defs::{PrintForLog, SaitoHash, SaitoPublicKey};
    use crate::core::util::crypto::{generate_keys, generate_random_bytes, hash};
    use log::info;

    const V1_BLOCK_ID: u64 = 1;

    #[test]
    #[serial_test::serial]
    fn golden_ticket_validate_hashing_difficulty() {
        let hash: SaitoHash = [0u8; 32];
        let mut hash2: SaitoHash = [255u8; 32];

        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash,
            0,
            V1_BLOCK_ID
        ));
        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash,
            10,
            V1_BLOCK_ID
        ));
        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash,
            256,
            V1_BLOCK_ID
        ));
        assert_eq!(
            GoldenTicket::validate_hashing_difficulty(&hash, 1000000, V1_BLOCK_ID),
            false
        );

        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash2,
            0,
            V1_BLOCK_ID
        ));
        assert_eq!(
            GoldenTicket::validate_hashing_difficulty(&hash2, 10, V1_BLOCK_ID),
            false
        );
        assert_eq!(
            GoldenTicket::validate_hashing_difficulty(&hash2, 256, V1_BLOCK_ID),
            false
        );

        hash2[0] = 15u8;

        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash2,
            3,
            V1_BLOCK_ID
        ));
        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash2,
            4,
            V1_BLOCK_ID
        ));
        assert_eq!(
            GoldenTicket::validate_hashing_difficulty(&hash2, 5, V1_BLOCK_ID),
            false
        );
    }

    #[test]
    #[serial_test::serial]
    fn golden_ticket_validate_hashing_difficulty_v2() {
        let mut hash2: SaitoHash = [255u8; 32];
        hash2[0] = 15u8; // 4 leading zero bits

        let last_v1 = CONSENSUS_TRANSITION_V1V2_BLOCK_ID - 1;
        let first_v2 = CONSENSUS_TRANSITION_V1V2_BLOCK_ID;

        // V1 still requires whole leading-zero bits.
        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash2, 4, last_v1
        ));
        assert!(!GoldenTicket::validate_hashing_difficulty(
            &hash2, 5, last_v1
        ));

        // Same stored difficulty is easier under V2.
        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash2, 5, first_v2
        ));

        // V2 difficulty 0 still accepts every hash.
        assert!(GoldenTicket::validate_hashing_difficulty(
            &hash2, 0, first_v2
        ));
    }

    #[tokio::test]
    #[serial_test::serial]
    async fn golden_ticket_extremes_test() {
        let keys = generate_keys();
        let wallet = Wallet::new(keys.1, keys.0);

        let random = hash(&generate_random_bytes(32).await);
        let target = hash(random.as_ref());
        let public_key = wallet.public_key;

        let gt = GoldenTicket::create(target, random, public_key);

        assert!(gt.validate(0, 1));
        assert!(!gt.validate(256, 1));
    }
    #[test]
    #[serial_test::serial]
    fn gt_against_slr() {
        let buffer = hex::decode("844702489d49c7fb2334005b903580c7a48fe81121ff16ee6d1a528ad32f235e03bf1a4714cfc7ae33d3f6e860c23191ddea07bcb1bfa6c85bc124151ad8d4ce03cb14a56ddc769932baba62c22773aaf6d26d799b548c8b8f654fb92d25ce7610").unwrap();
        assert_eq!(buffer.len(), 97);

        let result = GoldenTicket::deserialize_from_net(&buffer).unwrap();
        assert_eq!(
            result.target.to_hex(),
            "844702489d49c7fb2334005b903580c7a48fe81121ff16ee6d1a528ad32f235e"
        );
        assert_eq!(
            result.random.to_hex(),
            "03bf1a4714cfc7ae33d3f6e860c23191ddea07bcb1bfa6c85bc124151ad8d4ce"
        );
        assert_eq!(
            result.public_key.to_hex(),
            "03cb14a56ddc769932baba62c22773aaf6d26d799b548c8b8f654fb92d25ce7610"
        );

        assert!(result.validate(0, 1));
    }

    #[test]
    #[serial_test::serial]
    fn gt_against_slr_2() {
        // pretty_env_logger::init();

        assert_eq!(primitive_types::U256::one().leading_zeros(), 255);
        assert_eq!(primitive_types::U256::zero().leading_zeros(), 256);
        let sol =
            SaitoHash::from_hex("4523d0eb05233434b42de74a99049decb6c4347da2e7cde9fb49330e905da1e2")
                .unwrap();
        info!("sss = {:?}", sol);
        assert_eq!(
            primitive_types::U256::from_big_endian(sol.as_ref()).leading_zeros(),
            1
        );

        let gt = GoldenTicket {
            target: SaitoHash::from_hex(
                "6bc717fdd325b39383923e21c00aedf04efbc2d8ae6ba092e86b984ba45daf5f",
            )
            .unwrap(),
            random: SaitoHash::from_hex(
                "e41eed52c0d1b261654bd7bc7c15996276714e79bf837e129b022f9c04a97e49",
            )
            .unwrap(),
            public_key: SaitoPublicKey::from_hex(
                "02262b7491f6599ed3f4f60315d9345e9ef02767973663b9764b52842306da461c",
            )
            .unwrap(),
        };

        let result = gt.validate(1, 1);

        assert!(result);
    }

    #[test]
    fn deserialize_from_net_rejects_empty_buffer() {
        assert!(GoldenTicket::deserialize_from_net(&vec![]).is_err());
    }

    #[test]
    fn deserialize_from_net_rejects_short_buffer() {
        assert!(GoldenTicket::deserialize_from_net(&vec![0u8; 96]).is_err());
    }

    #[test]
    fn deserialize_from_net_rejects_long_buffer() {
        assert!(GoldenTicket::deserialize_from_net(&vec![0u8; 98]).is_err());
    }

    #[test]
    fn deserialize_from_net_accepts_exact_97_bytes() {
        assert!(GoldenTicket::deserialize_from_net(&vec![0u8; 97]).is_ok());
    }
}
