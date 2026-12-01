ALTER TABLE saitoscan.network ADD COLUMN fact_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE saitoscan.network ADD COLUMN genesis_hash text;
ALTER TABLE saitoscan.network ADD COLUMN body_gaps bigint NOT NULL DEFAULT 0;
UPDATE saitoscan.network n SET body_gaps=(
  SELECT count(*) FROM saitoscan.canonical k JOIN saitoscan.block b USING(network,hash)
  WHERE k.network=n.network AND NOT b.body_available
), genesis_hash=(SELECT hash FROM saitoscan.canonical k WHERE k.network=n.network AND k.height=1);
CREATE INDEX tx_inspection ON saitoscan.tx(network) WHERE inspection IS NOT NULL;
INSERT INTO saitoscan.migration VALUES(2);
