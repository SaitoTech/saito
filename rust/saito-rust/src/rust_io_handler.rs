use ahash::HashMap;
use std::collections::HashMap as StdHashMap;
use std::fmt::{Debug, Formatter};
use std::fs;
use std::io::{Error, ErrorKind};
use std::path::Path;
use std::sync::{Arc, Mutex as StdMutex};

use async_trait::async_trait;
use lazy_static::lazy_static;
use log::{debug, error, trace, warn};
use tokio::fs::{File, OpenOptions};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc::Sender;
use tokio::sync::RwLock;

use crate::network_controller::NetworkController;
use saito_core::core::consensus::wallet::Wallet;
use saito_core::core::defs::{
    BlockId, PrintForLog, SaitoHash, SaitoPublicKey, BLOCK_FILE_EXTENSION,
};
use saito_core::core::network::events::NetworkEvent;
use saito_core::core::network::interface_io::{InterfaceEvent, InterfaceIO};
use saito_core::core::network::service::Service;

use saito_core::core::network::events::IoEvent;

lazy_static! {
    pub static ref BLOCKS_DIR_PATH: String = configure_storage();
    pub static ref WALLET_DIR_PATH: String = String::from("./data/wallet");
    pub static ref CHECKPOINT_DIR_PATH: String = String::from("./data/checkpoints/");
}
pub fn configure_storage() -> String {
    if cfg!(test) {
        String::from("./data/test/blocks/")
    } else {
        String::from("./data/blocks/")
    }
}

pub struct RustIOHandler {
    sender: Sender<IoEvent>,
    network_controller: Option<Arc<RwLock<NetworkController>>>,
    public_key_mappings: Option<Arc<StdMutex<StdHashMap<SaitoPublicKey, u64>>>>,
    handler_id: u8,
    open_files: HashMap<String, File>,
}

impl RustIOHandler {
    pub fn new(
        sender: Sender<IoEvent>,
        network_controller: Option<Arc<RwLock<NetworkController>>>,
        handler_id: u8,
    ) -> RustIOHandler {
        let public_key_mappings = network_controller.as_ref().map(|controller| {
            controller
                .try_read()
                .expect("network controller locked during RustIOHandler construction")
                .public_key_mappings()
        });

        RustIOHandler {
            sender,
            network_controller,
            public_key_mappings,
            handler_id,
            open_files: Default::default(),
        }
    }
}

impl Debug for RustIOHandler {
    fn fmt(&self, f: &mut Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RustIoHandler")
            .field("handler_id", &self.handler_id)
            .finish()
    }
}

#[async_trait]
impl InterfaceIO for RustIOHandler {
    async fn send_message(&self, public_key: SaitoPublicKey, buffer: &[u8]) -> Result<(), Error> {
        let Some(network_controller) = &self.network_controller else {
            warn!("send_message called without network controller attached");
            return Err(Error::from(ErrorKind::NotConnected));
        };
        let mut controller = network_controller.write().await;
        let Some(peer_id) = controller.resolve_peer_id_by_public_key(&public_key) else {
            warn!(
                "send_message failed: public_key {:?} has no mapped peer_id",
                public_key.to_base58()
            );
            return Err(Error::from(ErrorKind::NotFound));
        };
        let _ = controller.send(peer_id, buffer.to_vec()).await;
        Ok(())
    }

    async fn send_message_by_peer_id(&self, peer_id: u64, buffer: &[u8]) -> Result<(), Error> {
        let Some(network_controller) = &self.network_controller else {
            log::warn!("send_message_by_peer_id: no network controller");
            return Err(Error::from(ErrorKind::NotConnected));
        };

        let mut controller = network_controller.write().await;

        let success = controller.send(peer_id, buffer.to_vec()).await;

        if !success {
            log::warn!("send_message_by_peer_id: peer {} not found", peer_id);
            return Err(Error::from(ErrorKind::NotFound));
        }

        Ok(())
    }

    async fn send_message_to_all(
        &self,
        buffer: &[u8],
        excluded_peer_ids: Vec<u64>,
    ) -> Result<(), Error> {
        let Some(network_controller) = &self.network_controller else {
            warn!("send_message_to_all called without network controller attached");
            return Err(Error::from(ErrorKind::NotConnected));
        };
        let mut controller = network_controller.write().await;
        controller
            .broadcast(buffer.to_vec(), &excluded_peer_ids)
            .await;
        Ok(())
    }

    async fn connect_to_peer(&mut self, url: String) -> Result<(), Error> {
        debug!("connecting to peer with url : {:?}", url);
        let event = IoEvent::new(NetworkEvent::ConnectToPeer { url });

        self.sender.send(event).await.unwrap();

        Ok(())
    }

    async fn disconnect_from_peer(&self, peer_id: u64) -> Result<(), Error> {
        let Some(network_controller) = &self.network_controller else {
            warn!("disconnect_from_peer called without network controller attached");
            return Err(Error::from(ErrorKind::NotConnected));
        };
        let mut controller = network_controller.write().await;
        controller.disconnect(peer_id).await;
        Ok(())
    }

    async fn fetch_block_from_peer(
        &self,
        block_hash: SaitoHash,
        peer_id: u64,
        url: &str,
        block_id: BlockId,
    ) -> Result<(), Error> {
        if block_hash == [0; 32] {
            return Ok(());
        }

        debug!("fetching block : {:?} from peer : {:?}", block_id, url);
        let event = IoEvent::new(NetworkEvent::BlockFetchRequest {
            block_hash,
            peer_id,
            block_id,
            url: url.to_string(),
        });

        self.sender
            .send(event)
            .await
            .expect("failed sending to io controller");

        Ok(())
    }

    async fn write_value(&self, key: &str, value: &[u8]) -> Result<(), Error> {
        let path = Path::new(key);
        if path.parent().is_some() {
            tokio::fs::create_dir_all(path.parent().unwrap())
                .await
                .expect("creating directory structure failed");
        }

        let tmp_filename = format!("{}.tmp", key);
        let write_tmp = async {
            let mut file = File::create(&tmp_filename).await?;
            file.write_all(value).await?;
            file.sync_data().await?;
            Ok(())
        };

        if let Err(err) = write_tmp.await {
            let _ = tokio::fs::remove_file(&tmp_filename).await;
            return Err(err);
        }

        if let Err(err) = tokio::fs::rename(&tmp_filename, key).await {
            let _ = tokio::fs::remove_file(&tmp_filename).await;
            return Err(err);
        }

        Ok(())
    }

    async fn append_value(&mut self, key: &str, value: &[u8]) -> Result<(), Error> {
        // trace!("appending value to disk : {:?}", key);

        if !self.open_files.contains_key(key) {
            debug!("file is not yet opened to append. opening file : {:?}", key);
            let file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(key)
                .await?;
            self.open_files.insert(key.to_string(), file);
        }

        let file = self.open_files.get_mut(key).unwrap();

        // TODO : write the file to a temp file and move to avoid file corruptions
        let result = file.write_all(value).await;
        if result.is_err() {
            return Err(result.err().unwrap());
        }
        Ok(())
    }

    async fn flush_data(&mut self, key: &str) -> Result<(), Error> {
        trace!("flushing values to disk : {:?}", key);

        if !self.open_files.contains_key(key) {
            debug!("file : {:?} is not yet opened so cannot be flushed.", key);
            return Err(Error::from(ErrorKind::Unsupported));
        }

        let file = self.open_files.get_mut(key).unwrap();

        let result = file.flush().await;
        if result.is_err() {
            return Err(result.err().unwrap());
        }
        Ok(())
    }

    async fn read_value(&self, key: &str) -> Result<Vec<u8>, Error> {
        let result = File::open(key).await;
        if result.is_err() {
            let err = result.err().unwrap();
            error!("couldn't open file for : {:?}. {:?}", key, err);
            return Err(err);
        }
        let mut file = result.unwrap();
        let mut encoded = Vec::<u8>::new();

        let result = file.read_to_end(&mut encoded).await;
        if result.is_err() {
            let err = result.err().unwrap();
            error!("couldn't read file : {:?}. {:?}", key, err);
            return Err(err);
        }
        Ok(encoded)
    }

    async fn load_block_file_list(&self) -> Result<Vec<String>, Error> {
        debug!(
            "loading blocks from dir : {:?}",
            self.get_block_dir().to_string(),
        );
        let result = fs::read_dir(self.get_block_dir());
        if result.is_err() {
            debug!("no blocks found");
            return Err(result.err().unwrap());
        }
        let mut paths: Vec<_> = result
            .unwrap()
            .map(|r| r.unwrap())
            .filter(|r| {
                r.file_name()
                    .into_string()
                    .unwrap()
                    .contains(BLOCK_FILE_EXTENSION)
            })
            .collect();
        paths.sort_by(|a, b| {
            let a_metadata = fs::metadata(a.path()).unwrap();
            let b_metadata = fs::metadata(b.path()).unwrap();
            a_metadata
                .modified()
                .unwrap()
                .partial_cmp(&b_metadata.modified().unwrap())
                .unwrap()
        });
        let mut filenames = vec![];
        for entry in paths {
            filenames.push(entry.file_name().into_string().unwrap());
        }

        Ok(filenames)
    }

    async fn is_existing_file(&self, key: &str) -> bool {
        return Path::new(&key).exists();
    }

    async fn remove_value(&self, key: &str) -> Result<(), Error> {
        let result = tokio::fs::remove_file(key).await;
        return result;
    }

    fn get_block_dir(&self) -> String {
        BLOCKS_DIR_PATH.to_string()
    }

    fn get_checkpoint_dir(&self) -> String {
        CHECKPOINT_DIR_PATH.to_string()
    }

    fn ensure_directory_exists(&self, block_dir_path: &str) -> Result<(), Error> {
        if !Path::new(&block_dir_path).exists() {
            fs::create_dir_all(block_dir_path.to_string())?;
        }
        Ok(())
    }

    async fn process_api_call(
        &self,
        _buffer: Vec<u8>,
        _msg_index: u32,
        _public_key: SaitoPublicKey,
    ) {
    }

    async fn process_api_success(
        &self,
        _buffer: Vec<u8>,
        _msg_index: u32,
        _public_key: SaitoPublicKey,
    ) {
    }

    async fn process_api_error(
        &self,
        _buffer: Vec<u8>,
        _msg_index: u32,
        _public_key: SaitoPublicKey,
    ) {
    }

    fn send_interface_event(&self, event: InterfaceEvent) {
        let InterfaceEvent::OnPeerHandshakeComplete(peer_id, public_key) = event else {
            return;
        };
        let Some(mappings) = &self.public_key_mappings else {
            return;
        };

        let previous_peer_id = mappings
            .lock()
            .expect("public key mapping mutex poisoned")
            .insert(public_key, peer_id);

        let Some(previous_peer_id) = previous_peer_id else {
            return;
        };
        if previous_peer_id == peer_id {
            return;
        }

        let Some(network_controller) = self.network_controller.clone() else {
            return;
        };
        let Ok(handle) = tokio::runtime::Handle::try_current() else {
            warn!(
                "replaced peer {} but no Tokio runtime is available to close the stale socket",
                previous_peer_id
            );
            return;
        };

        handle.spawn(async move {
            let mut controller = network_controller.write().await;
            controller
                .close_replaced_peer_socket(previous_peer_id)
                .await;
        });
    }

    async fn save_wallet(&self, _wallet: &mut Wallet) -> Result<(), Error> {
        Ok(())
    }

    async fn load_wallet(&self, _wallet: &mut Wallet) -> Result<(), Error> {
        Ok(())
    }

    fn get_my_services(&self) -> Vec<Service> {
        vec![]
    }
}

#[cfg(test)]
mod tests {
    use saito_core::core::network::interface_io::InterfaceIO;

    use crate::rust_io_handler::RustIOHandler;

    #[tokio::test]
    #[serial_test::serial]
    async fn test_write_value() {
        let (sender, mut _receiver) = tokio::sync::mpsc::channel(10);
        let io_handler = RustIOHandler::new(sender, None, 0);

        let result = io_handler
            .write_value("./data/test/KEY", [1, 2, 3, 4].as_slice())
            .await;
        assert!(result.is_ok(), "{:?}", result.err().unwrap().to_string());
        let result = io_handler.read_value("./data/test/KEY").await;
        assert!(result.is_ok());
        let result = result.unwrap();
        assert_eq!(result, [1, 2, 3, 4]);
    }

    #[tokio::test]
    #[serial_test::serial]
    #[ignore]
    async fn file_exists_success() {
        let (sender, mut _receiver) = tokio::sync::mpsc::channel(10);
        let io_handler = RustIOHandler::new(sender, None, 0);
        let path = String::from("src/test/data/config_handler_tests.json");

        let result = io_handler.is_existing_file(path.as_str()).await;
        assert!(result);
    }

    #[tokio::test]
    #[serial_test::serial]
    async fn file_exists_fail() {
        let (sender, mut _receiver) = tokio::sync::mpsc::channel(10);
        let io_handler = RustIOHandler::new(sender, None, 0);
        let path = String::from("badfilename.json");

        let result = io_handler.is_existing_file(path.as_str()).await;
        assert!(!result);
    }

    #[tokio::test]
    async fn handshake_event_makes_public_key_send_routable() {
        use crate::network_controller::NetworkController;
        use saito_core::core::network::interface_io::InterfaceEvent;
        use std::sync::Arc;
        use tokio::sync::RwLock;

        let (io_sender, _io_receiver) = tokio::sync::mpsc::channel(10);
        let (core_sender, _core_receiver) = tokio::sync::mpsc::channel(10);
        let controller = Arc::new(RwLock::new(NetworkController::new(core_sender)));
        let io_handler = RustIOHandler::new(io_sender, Some(controller.clone()), 1);
        let public_key = [9; 33];

        let before = io_handler.send_message(public_key, &[1, 2, 3]).await;
        assert_eq!(before.unwrap_err().kind(), std::io::ErrorKind::NotFound);

        io_handler.send_interface_event(InterfaceEvent::OnPeerHandshakeComplete(42, public_key));

        assert_eq!(
            controller
                .read()
                .await
                .resolve_peer_id_by_public_key(&public_key),
            Some(42)
        );

        let after = io_handler.send_message(public_key, &[1, 2, 3]).await;
        assert!(after.is_ok());
    }
}
