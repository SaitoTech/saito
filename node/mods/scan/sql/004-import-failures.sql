CREATE TABLE saitoscan.file_failure (
  network text NOT NULL, run_id uuid NOT NULL REFERENCES saitoscan.run(id), path text NOT NULL,
  digest text, version text, reason text NOT NULL, detected_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(network,run_id,path)
);
INSERT INTO saitoscan.migration VALUES(4);
