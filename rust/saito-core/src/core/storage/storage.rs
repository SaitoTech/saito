use std::collections::BTreeSet;
use std::fs::File;
use std::io::{Error, ErrorKind, Write};
use std::sync::Arc;

use ahash::AHashMap;
use bs58;
use log::{debug, error, info, trace, warn};
use tokio::sync::RwLock;

use crate::core::consensus::block::{Block, BlockType};
use crate::core::consensus::mempool::Mempool;
use crate::core::consensus::slip::{Slip, SlipType};
use crate::core::defs::{
    BlockId, PrintForLog, SaitoHash, SaitoPublicKey, SaitoUTXOSetKey, PROJECT_PUBLIC_KEY,
};
use crate::core::network::interface_io::InterfaceIO;

#[derive(Debug)]
pub struct Storage {
    pub io_interface: Box<dyn InterfaceIO + Send + Sync>,
    // Replay can skip blocks below the saved genesis height. Keep their paths
    // independently of the blockring, including every fork at a given height.
    block_files: Option<BTreeSet<(BlockId, String)>>,
}

pub const ISSUANCE_FILE_PATH: &'static str = "./data/issuance/issuance";
pub const EARLYBIRDS_FILE_PATH: &'static str = "./data/issuance/earlybirds";
pub const DEFAULT_FILE_PATH: &'static str = "./data/issuance/default";
pub const UTXOSTATE_FILE_PATH: &'static str = "./data/issuance/utxodata";

pub struct StorageConfigurer {}

pub fn configure_storage() -> String {
    if cfg!(test) {
        String::from("./data/test/blocks/")
    } else {
        String::from("./data/blocks/")
    }
}

impl Storage {
    pub fn new(io_interface: Box<dyn InterfaceIO + Send + Sync>) -> Storage {
        Storage {
            io_interface,
            block_files: Some(BTreeSet::new()),
        }
    }

    pub(crate) fn reset_block_file_index(&mut self, enabled: bool) {
        self.block_files = enabled.then(BTreeSet::new);
    }

    /// Called after replay or a successful longest-chain extension. Never use
    /// a height from an individual file or an unvalidated peer announcement.
    pub(crate) async fn prune_block_files(&mut self, tip: BlockId, genesis_period: BlockId) {
        let Some(files) = &mut self.block_files else {
            return;
        };
        let cutoff = tip.saturating_sub(genesis_period.saturating_mul(2));
        if genesis_period == 0 || cutoff == 0 {
            return;
        }

        let mut retry = Vec::new();
        while files.first().is_some_and(|(height, _)| *height <= cutoff) {
            let (height, path) = files.pop_first().unwrap();
            // The WASM storage adapter may report success even if removal failed.
            let result = self.io_interface.remove_value(&path).await;
            if self.io_interface.is_existing_file(&path).await {
                warn!("failed to remove expired block {}: {:?}", path, result);
                retry.push((height, path));
            }
        }
        files.extend(retry);
    }
    // TODO : remove if not used
    /// read from a path to a Vec<u8>
    pub async fn read(&self, path: &str) -> std::io::Result<Vec<u8>> {
        let buffer = self.io_interface.read_value(path).await;
        if buffer.is_err() {
            let err = buffer.err().unwrap();
            error!("reading failed : {:?}", err);
            return Err(err);
        }
        let buffer = buffer.unwrap();
        Ok(buffer)
    }

    // TODO : remove if not used
    pub async fn write(&mut self, data: &[u8], filename: &str) {
        if let Err(e) = self.io_interface.write_value(filename, data).await {
            error!("writing to storage failed for '{}': {:?}", filename, e);
        }
    }

    pub async fn file_exists(&self, filename: &str) -> bool {
        self.io_interface.is_existing_file(filename).await
    }

    pub fn generate_block_filepath(&self, block: &Block) -> String {
        self.io_interface.get_block_dir() + block.get_file_name().as_str()
    }
    pub async fn write_block_to_disk(&mut self, block: &Block) -> String {
        let buffer = block.serialize_for_net(BlockType::Full);
        let filename = self.generate_block_filepath(block);

        let result = self
            .io_interface
            .write_value(filename.as_str(), buffer.as_slice())
            .await;
        if let Err(err) = result {
            error!("failed writing block to disk '{}': {:?}", filename, err);
        } else if let Some(files) = &mut self.block_files {
            files.insert((block.id, filename.clone()));
        }
        filename
    }

    pub async fn load_block_name_list(&self) -> Result<Vec<String>, Error> {
        let block_dir_path = self.io_interface.get_block_dir();

        match self
            .io_interface
            .ensure_directory_exists(block_dir_path.as_str())
        {
            Ok(()) => debug!("Block directory created"),
            Err(err) => {
                error!("Error creating block directory {:?}", err);
                return Err(err);
            }
        }

        let mut list = self
            .io_interface
            .load_block_file_list()
            .await
            .map_err(|err| {
                error!("failed loading block list from disk : {:?}", err);
                Error::from(ErrorKind::InvalidData)
            })?;

        list.sort();
        Ok(list)
    }

    pub async fn load_blocks_from_disk(
        &mut self,
        file_names: &[String],
        mempool_lock: Arc<RwLock<Mempool>>,
    ) -> bool {
        debug!("loading  {:?} blocks from disk", file_names.len());

        let mut mempool = mempool_lock.write().await;
        for file_name in file_names.iter() {
            let path = self.io_interface.get_block_dir() + file_name;
            let result = self.io_interface.read_value(&path).await;
            if result.is_err() {
                error!(
                    "failed loading block {:?} from disk : {:?}",
                    file_name,
                    result.err().unwrap()
                );
                return false;
            }
            trace!("file : {:?} loaded", file_name);
            let buffer: Vec<u8> = result.unwrap();
            let buffer_len = buffer.len();
            let result = Block::deserialize_from_net(&buffer);
            if result.is_err() {
                error!(
                    "failed deserializing block {:?} from disk with buffer length : {:?}",
                    file_name, buffer_len
                );
                return false;
            }
            let mut block: Block = result.unwrap();
            block.force_loaded = true;
            if let Err(e) = block.generate() {
                error!(
                    "failed to generate block {:?} loaded from disk: {:?}",
                    file_name, e
                );
                return false;
            }
            trace!("block : {:?} loaded from disk", block.hash.to_hex());
            if let Some(files) = &mut self.block_files {
                // Some directory listings also include backups such as *.sai.bak.
                if file_name == &block.get_file_name() {
                    files.insert((block.id, path));
                }
            }
            mempool.add_block(block);
        }
        // mempool.blocks_queue.shrink_to_fit();
        // mempool.transactions.shrink_to_fit();
        // mempool.golden_tickets.shrink_to_fit();

        debug!("blocks loaded to mempool");
        true
    }

    pub async fn load_block_from_disk(&self, file_name: &str) -> Result<Block, std::io::Error> {
        debug!("loading block {:?} from disk", file_name);
        let result = self.io_interface.read_value(file_name).await;
        if result.is_err() {
            error!(
                "failed loading block from disk : {:?}",
                result.err().unwrap()
            );
            return Err(Error::from(ErrorKind::NotFound));
        }
        let buffer = result.unwrap();
        let block = Block::deserialize_from_net(&buffer)?;
        debug!(
            "block {}-{:?} loaded from disk",
            block.id,
            block.hash.to_hex()
        );
        Ok(block)
    }

    pub async fn delete_block_from_disk(&self, filename: &str) -> bool {
        debug!("deleting block from disk : {:?}", filename);
        self.io_interface.remove_value(filename).await.is_ok()
    }

    /// Asynchronously retrieves token issuance slips from the provided file path.
    ///
    /// This function reads a file from disk that contains the token issuance slips
    /// and returns these slips as a vector.
    pub async fn get_token_supply_slips_from_disk_path(&self, issuance_file: &str) -> Vec<Slip> {
        let mut v: Vec<Slip> = vec![];
        let mut tokens_issued = 0;
        //
        if self.file_exists(issuance_file).await {
            if let Ok(lines) = self.io_interface.read_value(issuance_file).await {
                let contents = match String::from_utf8(lines) {
                    Ok(s) => s,
                    Err(e) => {
                        error!("issuance file contains invalid UTF-8: {:?}", e);
                        return vec![];
                    }
                };
                let contents = contents.trim_end_matches('\r').to_string();
                let lines: Vec<&str> = contents.split('\n').collect();

                for line in lines {
                    let line = line.trim_end_matches('\r');
                    if !line.is_empty() {
                        if let Some(mut slip) = self.convert_issuance_into_slip(line) {
                            slip.generate_utxoset_key();
                            v.push(slip);
                        }
                    }
                }

                for i in 0..v.len() {
                    tokens_issued += v[i].amount;
                }

                info!("{:?} tokens issued", tokens_issued);
                return v;
            }
        } else {
            error!("issuance file does not exist");
        }

        vec![]
    }

    /// get issuance slips from the standard file
    pub async fn get_token_supply_slips_from_disk(&self) -> Vec<Slip> {
        return self
            .get_token_supply_slips_from_disk_path(ISSUANCE_FILE_PATH)
            .await;
    }

    /// convert an issuance expression to slip
    fn convert_issuance_into_slip(&self, line: &str) -> Option<Slip> {
        let entries: Vec<&str> = line.split_whitespace().collect();

        if entries.len() < 3 {
            error!("issuance line has fewer than 3 fields: {:?}", line);
            return None;
        }

        let result = entries[0].parse::<u64>();

        if result.is_err() {
            error!("couldn't parse line : {:?}", line);
            error!("{:?}", result.err().unwrap());
            return None;
        }

        let amount = result.unwrap();

        // Check if amount is less than 25000 and set public key if so

        let publickey_str = if amount < 25000 {
            PROJECT_PUBLIC_KEY
        } else {
            entries[1]
        };

        let publickey_result = Self::decode_str(publickey_str);

        match publickey_result {
            Ok(val) => {
                let mut publickey_array: SaitoPublicKey = [0u8; 33];
                publickey_array.copy_from_slice(&val);

                // VipOutput is deprecated on mainnet
                let slip_type = match entries[2].trim_end_matches('\r') {
                    "VipOutput" => SlipType::Normal,
                    "Normal" => SlipType::Normal,
                    other => {
                        error!("invalid slip type in issuance file: {:?}", other);
                        return None;
                    }
                };

                let mut slip = Slip::default();
                slip.amount = amount;
                slip.public_key = publickey_array;
                slip.slip_type = slip_type;

                Some(slip)
            }
            Err(err) => {
                debug!("error reading issuance line {:?}", err);
                None
            }
        }
    }

    pub fn decode_str(string: &str) -> Result<Vec<u8>, bs58::decode::Error> {
        return bs58::decode(string).into_vec();
    }

    /// store the state of utxo balances given that map of balances and a treshold
    pub async fn write_utxoset_to_disk_path(
        &self,
        balance_map: AHashMap<SaitoPublicKey, u64>,
        threshold: u64,
        path: &str,
    ) -> Result<(), Box<dyn std::error::Error>> {
        debug!("store to {}", path);
        let file_path = format!("{}", path);
        let mut file = File::create(&file_path)?;

        //assume normal txtype
        let txtype = "Normal";

        for (key, value) in &balance_map {
            if value > &threshold {
                let key_base58 = key.to_base58();
                let _ = writeln!(file, "{}\t{}\t{}", value, key_base58, txtype);
            }
        }
        debug!("written {} records", balance_map.len());
        Ok(())
    }

    /// store the state of utxo balances to standard file
    pub async fn write_utxoset_to_disk(
        &self,
        balance_map: AHashMap<SaitoPublicKey, u64>,
        threshold: u64,
    ) {
        let _ = self
            .write_utxoset_to_disk_path(balance_map, threshold, UTXOSTATE_FILE_PATH)
            .await;
    }

    pub async fn load_checkpoint_file(
        &self,
        block_hash: &SaitoHash,
        block_id: BlockId,
    ) -> Option<Vec<SaitoUTXOSetKey>> {
        let file_path = self.io_interface.get_checkpoint_dir()
            + format!("{}-{}.chk", block_id, block_hash.to_hex()).as_str();
        if !self.io_interface.is_existing_file(&file_path).await {
            trace!("no checkpoint file : {} exists for block", file_path,);
            return None;
        }
        if let Ok(result) = self.io_interface.read_value(file_path.as_str()).await {
            let contents = match String::from_utf8(result) {
                Ok(s) => s,
                Err(e) => {
                    error!("checkpoint file contains invalid UTF-8: {:?}", e);
                    return None;
                }
            };
            let contents = contents.trim_end_matches('\r').to_string();
            let lines: Vec<&str> = contents.split('\n').collect();
            let mut keys: Vec<SaitoUTXOSetKey> = vec![];
            for line in lines {
                let line = line.trim_end_matches('\r');
                if !line.is_empty() {
                    if let Ok(key) = SaitoUTXOSetKey::from_hex(line) {
                        keys.push(key);
                    }
                }
            }
            return Some(keys);
        }
        None
    }
}

#[cfg(test)]
mod test {
    use log::trace;

    use crate::core::consensus::block::Block;
    use crate::core::defs::{PrintForLog, SaitoHash};
    use crate::core::util::crypto::hash;
    use crate::core::util::test::test_manager::test::{create_timestamp, TestManager};

    // part is relative to it's cargo.toml

    // tests if issuance file can be read
    #[tokio::test]
    #[serial_test::serial]
    async fn read_issuance_file_test() {
        let t = TestManager::default();
        let read_result = t.storage.read(t.issuance_path).await;
        assert!(read_result.is_ok(), "Failed to read issuance file.");
    }

    // test if issuance file utxo is equal to the resultant balance map on created blockchain
    #[tokio::test]
    #[serial_test::serial]
    async fn issuance_hashmap_equals_balance_hashmap_test() {
        let mut t = TestManager::default();

        let issuance_hashmap = t.convert_issuance_to_hashmap(t.issuance_path).await;
        let slips = t
            .storage
            .get_token_supply_slips_from_disk_path(t.issuance_path)
            .await;

        t.initialize_from_slips(slips).await;
        let balance_map = t.balance_map().await;
        assert_eq!(issuance_hashmap, balance_map);
    }

    // // check if issuance occurs on block one
    // #[tokio::test]
    // async fn issuance_occurs_only_on_block_one_test() {
    //     let mut t = TestManager::new();
    //     let issuance_hashmap = t.convert_issuance_to_hashmap(TEST_ISSUANCE_FILEPATH).await;
    //     let slips = t
    //         .storage
    //         .get_token_supply_slips_from_disk_path(TEST_ISSUANCE_FILEPATH)
    //         .await;
    //     t.initialize_from_slips(slips).await;
    //     dbg!();

    //     assert_eq!(t.get_latest_block_id().await, 1);
    // }

    #[tokio::test]
    #[serial_test::serial]
    async fn write_read_block_to_file_test() {
        let mut t = TestManager::default();
        t.initialize(100, 100_000_000).await;

        let current_timestamp = create_timestamp();

        let mut block = Block::new();
        block.timestamp = current_timestamp;

        let filename = t.storage.write_block_to_disk(&mut block).await;
        trace!("block written to file : {}", filename);
        let retrieved_block = t.storage.load_block_from_disk(filename.as_str()).await;
        let mut actual_retrieved_block = retrieved_block.unwrap();
        actual_retrieved_block.generate().unwrap();

        assert_eq!(block.timestamp, actual_retrieved_block.timestamp);
    }

    #[tokio::test]
    #[serial_test::serial]
    async fn block_file_retention_includes_forks_and_uses_the_accepted_tip() {
        let mut manager = TestManager::default();
        let storage = &mut manager.storage;
        let mut paths = vec![];
        // The high file must never advance the cutoff. Both files at height
        // three must survive tip 22, then expire together at tip 23.
        for (timestamp, id) in [3, 4, 1000, 3].into_iter().enumerate() {
            let mut block = Block::new();
            block.id = id;
            block.timestamp = timestamp as u64 + 1;
            block.generate().unwrap();
            paths.push(storage.write_block_to_disk(&block).await);
        }
        let backup = format!("{}.bak", paths[0]);
        std::fs::copy(&paths[0], &backup).unwrap();
        let name = std::path::Path::new(&backup)
            .file_name()
            .unwrap()
            .to_str()
            .unwrap();
        assert!(
            storage
                .load_blocks_from_disk(&[name.to_owned()], manager.mempool_lock.clone())
                .await
        );
        storage.prune_block_files(1, 10).await;
        storage.prune_block_files(22, 10).await;
        for path in &paths {
            assert!(storage.file_exists(path).await);
        }
        storage.prune_block_files(23, 10).await;
        assert!(!storage.file_exists(&paths[0]).await);
        assert!(!storage.file_exists(&paths[3]).await);
        assert!(storage.file_exists(&paths[1]).await);
        assert!(storage.file_exists(&paths[2]).await);
        storage.prune_block_files(1020, 10).await;
        assert!(storage.block_files.as_ref().unwrap().is_empty());
        assert!(storage.file_exists(&backup).await);
        std::fs::remove_file(backup).unwrap();
    }

    #[test]
    fn hashing_test() {
        // pretty_env_logger::init();
        let h1: SaitoHash =
            hex::decode("fa761296cdca6b5c0e587e8bdc75f86223072780533a8edeb90fa51aea597128")
                .unwrap()
                .try_into()
                .unwrap();
        let h2: SaitoHash =
            hex::decode("8f1717d0f4a244f805436633897d48952c30cb35b3941e5d36cb371c68289d25")
                .unwrap()
                .try_into()
                .unwrap();
        let mut h3: Vec<u8> = vec![];
        h3.extend(&h1);
        h3.extend(&h2);

        let hash = hash(&h3);
        assert_eq!(
            hash.to_hex(),
            "de0cdde5db8fd4489f2038aca5224c18983f6676aebcb2561f5089e12ea2eedf"
        );
    }

    // Item 24: convert_issuance_into_slip rejects malformed and unsupported-type lines.
    #[test]
    fn issuance_line_with_fewer_than_three_fields_returns_none() {
        let t = TestManager::default();
        // empty line
        assert!(t.storage.convert_issuance_into_slip("").is_none());
        // only one field
        assert!(t.storage.convert_issuance_into_slip("1000000").is_none());
        // only two fields
        assert!(t
            .storage
            .convert_issuance_into_slip("1000000 somekey")
            .is_none());
    }

    #[test]
    fn issuance_line_with_invalid_amount_returns_none() {
        let t = TestManager::default();
        assert!(t
            .storage
            .convert_issuance_into_slip("notanumber somekey Normal")
            .is_none());
    }

    #[test]
    fn issuance_line_with_unsupported_slip_type_returns_none() {
        let t = TestManager::default();
        // amount < 25_000 causes PROJECT_PUBLIC_KEY to be used, so the second
        // field is irrelevant; only the slip-type field ("BadType") is checked.
        assert!(t
            .storage
            .convert_issuance_into_slip("100 ignored BadType")
            .is_none());
    }

    #[test]
    fn issuance_line_with_invalid_base58_key_returns_none() {
        let t = TestManager::default();
        // amount is valid and type is valid but the key field is not valid base58
        assert!(t
            .storage
            .convert_issuance_into_slip("1000000 !!!invalid!!! Normal")
            .is_none());
    }
}
