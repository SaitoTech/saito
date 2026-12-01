CREATE TABLE saitoscan.balance_checkpoint (
  network text NOT NULL, hash text NOT NULL, height saitoscan.uint64 NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(network,hash), FOREIGN KEY(network,hash) REFERENCES saitoscan.block(network,hash)
);
CREATE TABLE saitoscan.balance_slip (
  network text NOT NULL, hash text NOT NULL, address text NOT NULL,
  block_id saitoscan.uint64 NOT NULL, tx_ordinal saitoscan.uint64 NOT NULL,
  slip_index smallint NOT NULL, amount saitoscan.uint64 NOT NULL, slip_type smallint NOT NULL,
  FOREIGN KEY(network,hash) REFERENCES saitoscan.balance_checkpoint(network,hash)
);
CREATE INDEX balance_by_address ON saitoscan.balance_slip(network,hash,address);
INSERT INTO saitoscan.migration VALUES(3);
