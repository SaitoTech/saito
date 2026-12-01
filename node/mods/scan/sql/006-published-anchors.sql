CREATE TABLE saitoscan.published_anchor (
  network text NOT NULL, revision bigint NOT NULL, hash text NOT NULL,
  height saitoscan.uint64 NOT NULL, genesis_period saitoscan.uint64, oldest_height saitoscan.uint64 NOT NULL,
  missing_parent text, recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(network,revision), FOREIGN KEY(network,hash) REFERENCES saitoscan.block(network,hash)
);
INSERT INTO saitoscan.published_anchor(network,revision,hash,height,genesis_period,oldest_height,missing_parent)
  SELECT network,revision,published_hash,published_height,published_period,oldest_height,missing_parent
  FROM saitoscan.network WHERE published_hash IS NOT NULL;
CREATE INDEX published_anchor_hash ON saitoscan.published_anchor(network,hash,revision DESC);
CREATE INDEX slip_output_origin ON saitoscan.slip(network,block_id,tx_ordinal,slip_index,address)
  WHERE direction='out';
INSERT INTO saitoscan.migration VALUES(6);
