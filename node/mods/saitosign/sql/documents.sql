CREATE TABLE IF NOT EXISTS satosign_documents (
  document_id TEXT PRIMARY KEY,
  document_hash TEXT NOT NULL,
  document_data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  accessed_at INTEGER NOT NULL,
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'premium')),
  is_paid INTEGER NOT NULL DEFAULT 0 CHECK (is_paid IN (0, 1)),
  is_encrypted INTEGER NOT NULL DEFAULT 0 CHECK (is_encrypted IN (0, 1)),
  expires_at INTEGER
);

CREATE INDEX IF NOT EXISTS satosign_documents_hash_idx
  ON satosign_documents (document_hash);

CREATE INDEX IF NOT EXISTS satosign_documents_expires_at_idx
  ON satosign_documents (expires_at);

CREATE TABLE IF NOT EXISTS satosign_shares (
  document_id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  purpose TEXT NOT NULL CHECK (purpose IN ('sign', 'access')),
  originator_name TEXT NOT NULL,
  originator_email TEXT NOT NULL,
  document_name TEXT NOT NULL,
  recipients TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  client_key TEXT,
  settings TEXT
);

CREATE INDEX IF NOT EXISTS satosign_shares_token_idx
  ON satosign_shares (token);

-- Blockchain IDs of finished documents. Fingerprints only: no names, email
-- addresses, file names or pages. Kept after the document itself is deleted.
CREATE TABLE IF NOT EXISTS satosign_proofs (
  proof_id TEXT PRIMARY KEY,
  document_hash TEXT NOT NULL,
  record_hash TEXT NOT NULL,
  tx_data TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  block_id INTEGER,
  block_hash TEXT,
  block_time INTEGER
);

-- SHA-256 of every finished PDF this server made, so the public check page can
-- tell the exact file from an altered one. Also kept after deletion.
CREATE TABLE IF NOT EXISTS satosign_files (
  file_hash TEXT PRIMARY KEY,
  proof_id TEXT NOT NULL,
  part TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- Who accepted which Terms of Use and Privacy Policy, and when: a statement
-- signed on that person's own device. Deleted after 6 years.
CREATE TABLE IF NOT EXISTS satosign_acceptances (
  publickey TEXT NOT NULL,
  role TEXT NOT NULL,
  document_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  terms TEXT NOT NULL,
  privacy TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  signature TEXT NOT NULL,
  accepted_at INTEGER NOT NULL,
  PRIMARY KEY (publickey, role, document_hash)
);
