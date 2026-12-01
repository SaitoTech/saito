-- The first ATR input preserves the lookback transaction's coordinates even
-- when its gross payout changes the amount encoded into its UTXO key.
CREATE INDEX atr_origin_coordinates ON saitoscan.slip(network,block_id,tx_ordinal,slip_index,block_hash)
  WHERE direction='in' AND position=0;
INSERT INTO saitoscan.migration VALUES(5);
