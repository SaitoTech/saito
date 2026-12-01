CREATE SCHEMA IF NOT EXISTS saitoscan;
CREATE TABLE IF NOT EXISTS saitoscan.migration (version integer PRIMARY KEY);
CREATE DOMAIN saitoscan.uint64 AS numeric
  CHECK (VALUE >= 0 AND VALUE <= 18446744073709551615 AND trunc(VALUE) = VALUE);

CREATE TABLE saitoscan.network (
  network text PRIMARY KEY,
  observed_hash text, observed_height saitoscan.uint64, observed_period saitoscan.uint64,
  published_hash text, published_height saitoscan.uint64, published_period saitoscan.uint64,
  revision bigint NOT NULL DEFAULT 0,
  oldest_height saitoscan.uint64, missing_parent text, changed_at timestamptz
);
CREATE TABLE saitoscan.block (
  network text NOT NULL REFERENCES saitoscan.network(network), hash text NOT NULL,
  height saitoscan.uint64 NOT NULL, parent_hash text NOT NULL, creator text NOT NULL,
  timestamp saitoscan.uint64 NOT NULL, merkle_root text NOT NULL, size_bytes bigint,
  body_available boolean NOT NULL, tx_count bigint, body_digest text,
  PRIMARY KEY (network,hash)
);
CREATE INDEX block_height ON saitoscan.block(network,height DESC,hash);
CREATE INDEX block_parent ON saitoscan.block(network,parent_hash);
CREATE TABLE saitoscan.tx (
  network text NOT NULL, block_hash text NOT NULL, ordinal saitoscan.uint64 NOT NULL,
  position integer NOT NULL, signature text NOT NULL, type integer NOT NULL,
  timestamp saitoscan.uint64 NOT NULL, size_bytes bigint, fee saitoscan.uint64,
  hops jsonb NOT NULL, inspection jsonb,
  PRIMARY KEY(network,block_hash,ordinal),
  FOREIGN KEY(network,block_hash) REFERENCES saitoscan.block(network,hash)
);
CREATE INDEX tx_sig ON saitoscan.tx(network,signature);
CREATE TABLE saitoscan.slip (
  network text NOT NULL, block_hash text NOT NULL, ordinal saitoscan.uint64 NOT NULL,
  direction text NOT NULL CHECK(direction IN ('in','out')), position integer NOT NULL,
  address text NOT NULL, public_key_hex text NOT NULL, amount saitoscan.uint64 NOT NULL,
  block_id saitoscan.uint64 NOT NULL, tx_ordinal saitoscan.uint64 NOT NULL, slip_index integer NOT NULL,
  slip_type integer NOT NULL, utxo_key text NOT NULL, asset_id text, quantity saitoscan.uint64,
  creator text, type_name text,
  PRIMARY KEY(network,block_hash,ordinal,direction,position),
  FOREIGN KEY(network,block_hash,ordinal) REFERENCES saitoscan.tx(network,block_hash,ordinal)
);
CREATE INDEX slip_key ON saitoscan.slip(network,utxo_key,direction);
CREATE INDEX slip_address ON saitoscan.slip(network,address,direction);
CREATE INDEX slip_asset ON saitoscan.slip(network,asset_id,address) WHERE asset_id IS NOT NULL;
CREATE TABLE saitoscan.canonical (
  network text NOT NULL, height saitoscan.uint64 NOT NULL, hash text NOT NULL,
  PRIMARY KEY(network,height), UNIQUE(network,hash),
  FOREIGN KEY(network,hash) REFERENCES saitoscan.block(network,hash)
);
CREATE TABLE saitoscan.walk (
  network text PRIMARY KEY, anchor text NOT NULL, base_revision bigint NOT NULL,
  next_hash text NOT NULL, next_height saitoscan.uint64 NOT NULL, shared_height saitoscan.uint64
);
CREATE TABLE saitoscan.walk_member (
  network text NOT NULL REFERENCES saitoscan.walk(network) ON DELETE CASCADE,
  height saitoscan.uint64 NOT NULL, hash text NOT NULL, PRIMARY KEY(network,height)
);
CREATE TABLE saitoscan.file (
  network text NOT NULL, path text NOT NULL, digest text NOT NULL, version text NOT NULL, hash text NOT NULL,
  PRIMARY KEY(network,path), FOREIGN KEY(network,hash) REFERENCES saitoscan.block(network,hash)
);
CREATE TABLE saitoscan.run (
  network text NOT NULL, id uuid PRIMARY KEY, source text NOT NULL, phase text NOT NULL,
  counters jsonb NOT NULL, started_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX run_network ON saitoscan.run(network,started_at DESC);
INSERT INTO saitoscan.migration VALUES(1);
