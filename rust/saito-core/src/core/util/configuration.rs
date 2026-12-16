use crate::core::defs::{BlockId, SaitoHash, Timestamp};
use crate::core::defs::{Currency, RECOLLECT_EVERY_TX};
use crate::core::process::version::Version;
use log::error;
use serde::Deserialize;
use serde::Serialize;
use std::fmt::{Debug, Display};
use std::io::Error;

#[derive(Deserialize, Serialize, Debug, Clone, Eq, PartialEq)]
pub struct PeerConfig {
    pub host: String,
    pub port: u16,
    pub protocol: String,
    pub synctype: String,
}

impl Display for PeerConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{{ host: {}, port: {}, protocol: {}, synctype: {} }}",
            self.host, self.port, self.protocol, self.synctype
        )
    }
}

#[derive(serde::Deserialize, serde::Serialize, Debug, Clone, Default, PartialEq)]
pub struct Endpoint {
    pub host: String,
    pub port: u16,
    pub protocol: String,
}

#[derive(serde::Deserialize, serde::Serialize, Debug, Clone, Default, PartialEq)]
pub struct WalletConfig {
    #[serde(
        default,
        rename = "publicKey",
        alias = "public_key",
        alias = "publickey"
    )]
    pub public_key: String,
    #[serde(
        default,
        rename = "privateKey",
        alias = "private_key",
        alias = "privatekey"
    )]
    pub private_key: String,
}

impl Display for Endpoint {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}:{}:{}", self.protocol, self.host, self.port)
    }
}

impl crate::core::util::serialize::Serialize<Self> for Endpoint {
    fn serialize(&self) -> Vec<u8> {
        vec![
            (self.host.len() as u16).to_be_bytes().to_vec(),
            self.port.to_be_bytes().to_vec(),
            (self.protocol.len() as u16).to_be_bytes().to_vec(),
            self.host.as_bytes().to_vec(),
            self.protocol.as_bytes().to_vec(),
        ]
        .concat()
    }

    fn deserialize(buffer: &Vec<u8>) -> Result<Self, std::io::Error> {
        let header_len = 6; // 2 bytes for host length, 2 bytes for port, 2 bytes for protocol length
        if buffer.len() < header_len {
            error!("Buffer too short for Endpoint header: {}", buffer.len());
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Buffer too short for Endpoint header",
            ));
        }

        let host_len = u16::from_be_bytes([buffer[0], buffer[1]]) as usize;
        let port = u16::from_be_bytes([buffer[2], buffer[3]]);
        let protocol_len = u16::from_be_bytes([buffer[4], buffer[5]]) as usize;

        if buffer.len() < header_len + host_len + protocol_len {
            error!(
                "Buffer too short for host or protocol: {}. expected size : {}",
                buffer.len(),
                header_len + host_len + protocol_len
            );
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Buffer too short for host or protocol",
            ));
        }

        let host = String::from_utf8(buffer[header_len..header_len + host_len].to_vec())
            .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "Invalid UTF-8"))?;
        let protocol = String::from_utf8(
            buffer[header_len + host_len..header_len + host_len + protocol_len].to_vec(),
        )
        .map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "Invalid UTF-8"))?;

        Ok(Endpoint {
            host,
            port,
            protocol,
        })
    }
}

fn get_default_genesis_period() -> Timestamp {
    #[cfg(test)]
    return 10;

    #[cfg(not(test))]
    return 80640;
}
fn get_default_heartbeat_period_ms() -> Timestamp {
    30000
}
fn get_default_prune_after_blocks() -> u64 {
    99
}
fn get_default_max_staker_recursions() -> BlockId {
    3
}
fn get_default_block_fetch_batch_size() -> u64 {
    1000
}
fn get_default_thread_sleep_time() -> Timestamp {
    5_000
}
fn get_default_reconnection_wait_time() -> Timestamp {
    10_000
}
fn get_default_stat_timer() -> Timestamp {
    1_000
}
fn get_default_social_stake() -> Timestamp {
    return 100000000000000;
}
fn get_default_social_stake_period() -> Timestamp {
    return 100;
}
fn get_default_block_production_disabled() -> bool {
    return true;
}
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct Server {
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub port: u16,
    #[serde(default)]
    pub protocol: String,
    pub endpoint: Endpoint,
    #[serde(default)]
    pub verification_threads: u16,
    #[serde(default)]
    pub channel_size: u64,
    #[serde(default = "get_default_stat_timer")]
    pub stat_timer_in_ms: Timestamp,
    #[serde(default = "get_default_thread_sleep_time")]
    pub thread_sleep_time_in_ms: Timestamp,
    #[serde(default = "get_default_block_fetch_batch_size")]
    pub block_fetch_batch_size: u64,
    #[serde(default = "get_default_reconnection_wait_time")]
    pub reconnection_wait_time: Timestamp,
    #[serde(default, with = "minimum_required_version")]
    pub minimum_required_version: Version,
}

mod minimum_required_version {
    use super::Version;
    use serde::{Deserialize, Deserializer, Serializer};

    pub fn serialize<S>(version: &Version, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        serializer.serialize_str(&format!(
            "{}.{}.{}",
            version.major, version.minor, version.patch
        ))
    }

    pub fn deserialize<'de, D>(deserializer: D) -> Result<Version, D::Error>
    where
        D: Deserializer<'de>,
    {
        let value = Option::<String>::deserialize(deserializer)?;
        let Some(text) = value else {
            return Ok(Version::default());
        };

        let text = text.trim();
        if text.is_empty() {
            return Ok(Version::default());
        }

        Version::parse(text).ok_or_else(|| {
            serde::de::Error::custom(format!("invalid minimum_required_version: {text}"))
        })
    }
}

#[derive(Deserialize, Debug, Clone, Serialize, Default)]
pub struct BlockchainConfig {
    #[serde(default)]
    pub last_block_hash: String,
    #[serde(default)]
    pub last_block_id: BlockId,
    #[serde(default)]
    pub last_timestamp: Timestamp,
    #[serde(default)]
    pub genesis_block_id: BlockId,
    #[serde(default)]
    pub genesis_timestamp: Timestamp,
    #[serde(default)]
    pub lowest_acceptable_timestamp: Timestamp,
    #[serde(default)]
    pub lowest_acceptable_block_hash: String,
    #[serde(default)]
    pub lowest_acceptable_block_id: BlockId,
    #[serde(default)]
    pub fork_id: String,
    #[serde(default = "get_default_issuance_writing_block_interval")]
    pub issuance_writing_block_interval: BlockId,
    #[serde(default = "get_default_utxoset_writing_block_interval")]
    pub utxoset_writing_block_interval: BlockId,
    #[serde(default)]
    pub confirmations: Vec<(BlockId, SaitoHash, BlockId)>,
}

pub fn get_default_issuance_writing_block_interval() -> BlockId {
    10
}
pub fn get_default_utxoset_writing_block_interval() -> BlockId {
    100
}
pub fn get_default_block_confirmation_limit() -> BlockId {
    1
}
pub fn get_default_recollect_mode() -> u8 {
    RECOLLECT_EVERY_TX
}

#[derive(Deserialize, Debug, Clone, Serialize)]
pub struct ConsensusConfig {
    #[serde(default = "get_default_genesis_period")]
    pub genesis_period: Timestamp,
    #[serde(default = "get_default_heartbeat_period_ms")]
    pub heartbeat_interval: Timestamp,
    #[serde(default = "get_default_prune_after_blocks")]
    pub prune_after_blocks: BlockId,
    #[serde(default = "get_default_max_staker_recursions")]
    pub max_staker_recursions: BlockId,
    #[serde(default = "get_default_social_stake")]
    pub default_social_stake: Currency,
    #[serde(default = "get_default_social_stake_period")]
    pub default_social_stake_period: BlockId,
    #[serde(default = "get_default_block_confirmation_limit")]
    pub block_confirmation_limit: BlockId,
    #[serde(default = "get_default_recollect_mode")]
    pub recollect_discarded_txs_mode: u8,
    #[serde(default = "get_default_block_production_disabled")]
    pub disable_block_production: bool,
}

impl Default for ConsensusConfig {
    fn default() -> Self {
        ConsensusConfig {
            genesis_period: get_default_genesis_period(),
            heartbeat_interval: get_default_heartbeat_period_ms(),
            prune_after_blocks: get_default_prune_after_blocks(),
            max_staker_recursions: get_default_max_staker_recursions(),
            default_social_stake: get_default_social_stake(),
            default_social_stake_period: get_default_social_stake_period(),
            block_confirmation_limit: get_default_block_confirmation_limit(),
            recollect_discarded_txs_mode: get_default_recollect_mode(),
            disable_block_production: get_default_block_production_disabled(),
        }
    }
}

pub trait Configuration: Debug {
    fn get_server_configs(&self) -> Option<&Server>;
    fn get_peer_configs(&self) -> &Vec<PeerConfig>;
    fn get_blockchain_configs(&self) -> &BlockchainConfig;
    fn get_blockchain_configs_mut(&mut self) -> &mut BlockchainConfig;
    fn get_block_fetch_url(&self) -> String;
    fn is_spv_mode(&self) -> bool;
    fn is_browser(&self) -> bool;
    fn replace(&mut self, config: &dyn Configuration);
    fn get_consensus_config(&self) -> Option<&ConsensusConfig>;
    fn get_consensus_config_mut(&mut self) -> Option<&mut ConsensusConfig>;
    fn get_config_path(&self) -> String;
    fn set_config_path(&mut self, path: String);
    fn save(&self) -> Result<(), Error>;
    fn get_wallet_configs(&self) -> Option<&WalletConfig>;
    fn get_wallet_configs_mut(&mut self) -> Option<&mut WalletConfig>;
}

impl ConsensusConfig {
    pub fn get_ring_buffer_length(&self) -> BlockId {
        self.genesis_period * 2
    }
}

impl PeerConfig {
    pub fn get_url(&self) -> String {
        let mut protocol: String = String::from("ws");
        if self.protocol == "https" {
            protocol = String::from("wss");
        }
        protocol + "://" + self.host.as_str() + ":" + self.port.to_string().as_str() + "/wsopen"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::util::serialize::Serialize;

    #[test]
    fn test_endpoint_serialization() {
        let endpoint = Endpoint {
            host: "localhost".to_string(),
            port: 8080,
            protocol: "http".to_string(),
        };
        let serialized = endpoint.serialize();
        let deserialized =
            <Endpoint as crate::core::util::serialize::Serialize<_>>::deserialize(&serialized)
                .unwrap();
        assert_eq!(endpoint.host, deserialized.host);
        assert_eq!(endpoint.port, deserialized.port);
        assert_eq!(endpoint.protocol, deserialized.protocol);
    }

    fn server_json(minimum: Option<&str>) -> String {
        let minimum_field = match minimum {
            Some(version) => format!(",\"minimum_required_version\":\"{version}\""),
            None => String::new(),
        };
        format!(
            "{{\"endpoint\":{{\"host\":\"127.0.0.1\",\"port\":12101,\"protocol\":\"http\"}}{minimum_field}}}"
        )
    }

    #[test]
    fn server_without_minimum_version_defaults_to_disabled() {
        let server: Server = serde_json::from_str(&server_json(None)).unwrap();
        assert_eq!(server.minimum_required_version, Version::default());
        assert!(!(server.minimum_required_version > Version::default()));
    }

    #[test]
    fn server_deserializes_minimum_version_string() {
        let server: Server = serde_json::from_str(&server_json(Some("0.3.5"))).unwrap();
        assert_eq!(server.minimum_required_version, Version::new(0, 3, 5));
    }

    #[test]
    fn zero_minimum_version_leaves_enforcement_disabled() {
        let server: Server = serde_json::from_str(&server_json(Some("0.0.0"))).unwrap();
        assert_eq!(server.minimum_required_version, Version::default());
        assert!(!(server.minimum_required_version > Version::default()));
    }

    #[test]
    fn invalid_minimum_version_fails_deserialization() {
        let result = serde_json::from_str::<Server>(&server_json(Some("nope")));
        assert!(result.is_err());
    }

    #[test]
    fn minimum_version_serializes_as_dotted_string_and_round_trips() {
        let server: Server = serde_json::from_str(&server_json(Some("0.3.5"))).unwrap();
        let value = serde_json::to_value(&server).unwrap();
        assert_eq!(value["minimum_required_version"], "0.3.5");

        let restored: Server = serde_json::from_value(value).unwrap();
        assert_eq!(restored.minimum_required_version, Version::new(0, 3, 5));
    }
}
