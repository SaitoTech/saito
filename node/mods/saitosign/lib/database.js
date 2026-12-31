const { copy } = require('./document');
const { versionsConflict, retentionExpiry } = require('./share-protocol');

// SaitoSign has no existing retention period. Stored documents are a temporary
// cache, and each save can override this default.
const DEFAULT_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
const METADATA_COLUMNS = `
  document_id,
  document_hash,
  created_at,
  updated_at,
  accessed_at,
  tier,
  is_paid,
  is_encrypted,
  expires_at
`;

class DocumentStoreError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'DocumentStoreError';
    this.code = code;
  }
}

class SaitoSignDatabase {
  constructor(app, mod) {
    this.app = app;
    this.mod = mod;
  }

  dbname() {
    if (this.mod?.dbname) {
      return this.mod.dbname;
    }
    const slug = typeof this.mod?.returnSlug === 'function' ? this.mod.returnSlug() : 'saitosign';
    return encodeURI(slug);
  }

  async ensureSchema() {
    if (this.app?.BROWSER) {
      return;
    }
    const filesystem = this.app?.storage?.returnFileSystem?.();
    if (!filesystem) {
      throw new DocumentStoreError('SaitoSign document storage is unavailable.', 'storage');
    }
    const sqlPath = `${__dirname}/../sql/documents.sql`;
    if (!filesystem.existsSync(sqlPath)) {
      throw new DocumentStoreError('SaitoSign document schema is missing.', 'storage');
    }
    const db = await this.connection();
    await db.exec(filesystem.readFileSync(sqlPath, 'utf8'));
    const columns = await db.all('PRAGMA table_info(satosign_shares)');
    const names = Array.isArray(columns) ? columns.map((column) => column.name) : [];
    if (!names.includes('client_key')) {
      await db.exec('ALTER TABLE satosign_shares ADD COLUMN client_key TEXT');
    }
    if (!names.includes('settings')) {
      await db.exec('ALTER TABLE satosign_shares ADD COLUMN settings TEXT');
    }
    // Overwrite deleted documents and photos, not just unlink them.
    await db.exec('PRAGMA secure_delete = ON');
    await db.exec('CREATE UNIQUE INDEX IF NOT EXISTS satosign_shares_client_key_idx ON satosign_shares (client_key)');
  }

  async connection() {
    const open = this.app?.storage?.returnDatabaseByName;
    if (typeof open !== 'function') {
      throw new DocumentStoreError('SaitoSign document storage is unavailable.', 'storage');
    }
    const db = await open.call(this.app.storage, this.dbname());
    if (!db) {
      throw new DocumentStoreError('SaitoSign document storage is unavailable.', 'storage');
    }
    return db;
  }

  async saveDocument(document, options = {}) {
    const now = options.now == null ? Date.now() : timestamp(options.now);
    const encrypted = encryptionChoice(document, options);
    const documentData = encrypted ? String(document) : serializeDocument(document);
    const record = {
      document_id: '',
      document_hash: this.app.crypto.hash(documentData),
      document_data: documentData,
      created_at: now,
      updated_at: now,
      accessed_at: now,
      tier: tierValue(options.tier, document),
      is_paid: booleanValue(options.isPaid, false),
      is_encrypted: encrypted,
      expires_at: expiryValue(now, options)
    };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      record.document_id = this.app.crypto.generateSecureRandomBytes(16).toString('hex');
      try {
        await this.run(
          `INSERT INTO satosign_documents (
             document_id, document_hash, document_data, created_at, updated_at,
             accessed_at, tier, is_paid, is_encrypted, expires_at
           ) VALUES (
             $document_id, $document_hash, $document_data, $created_at, $updated_at,
             $accessed_at, $tier, $is_paid, $is_encrypted, $expires_at
           )`,
          bind(record)
        );
        break;
      } catch (err) {
        if (attempt < 4 && isUniqueViolation(err)) {
          continue;
        }
        throw storageError(err);
      }
    }

    const stored = await this.readRow(record.document_id);
    if (!stored || stored.document_hash !== record.document_hash) {
      throw new DocumentStoreError('SaitoSign could not confirm the document was stored.', 'storage');
    }
    return present(this.app, stored, now);
  }

  async getDocument(documentId) {
    const id = normalizeId(documentId);
    if (!id) {
      return null;
    }
    const row = await this.readRow(id);
    if (!row) {
      return null;
    }
    assertIntact(this.app, row);
    const accessedAt = Date.now();
    await this.run(
      `UPDATE satosign_documents
          SET accessed_at = $accessed_at
        WHERE document_id = $document_id`,
      { $document_id: id, $accessed_at: accessedAt }
    );
    const updated = await this.readRow(id);
    if (!updated || Number(updated.accessed_at) !== accessedAt) {
      throw new DocumentStoreError('SaitoSign document access time was not recorded.', 'storage');
    }
    return present(this.app, updated, accessedAt);
  }

  async updateDocument(documentId, document) {
    const id = requireId(documentId);
    const existing = await this.readRow(id);
    if (!existing) {
      throw new DocumentStoreError('SaitoSign document was not found.', 'not_found');
    }
    const documentData = serializeDocument(document);
    const updatedAt = Date.now();
    const documentHash = this.app.crypto.hash(documentData);
    await this.run(
      `UPDATE satosign_documents
          SET document_data = $document_data,
              document_hash = $document_hash,
              updated_at = $updated_at,
              is_encrypted = 0
        WHERE document_id = $document_id`,
      {
        $document_id: id,
        $document_data: documentData,
        $document_hash: documentHash,
        $updated_at: updatedAt
      }
    );
    const stored = await this.readRow(id);
    if (
      !stored
      || stored.document_data !== documentData
      || stored.document_hash !== documentHash
      || Number(stored.created_at) !== Number(existing.created_at)
      || Number(stored.updated_at) !== updatedAt
    ) {
      throw new DocumentStoreError('SaitoSign document was not updated.', 'storage');
    }
    return present(this.app, stored, Date.now());
  }

  async deleteDocument(documentId) {
    const id = requireId(documentId);
    const existing = await this.readRow(id);
    if (!existing) {
      throw new DocumentStoreError('SaitoSign document was not found.', 'not_found');
    }
    await this.run(
      'DELETE FROM satosign_documents WHERE document_id = $document_id',
      { $document_id: id }
    );
    if (await this.readRow(id)) {
      throw new DocumentStoreError('SaitoSign document was not deleted.', 'storage');
    }
    return true;
  }

  async getDocumentMetadata(documentId) {
    const id = normalizeId(documentId);
    if (!id) {
      return null;
    }
    const rows = await this.query(
      `SELECT ${METADATA_COLUMNS}
         FROM satosign_documents
        WHERE document_id = $document_id
        LIMIT 1`,
      { $document_id: id }
    );
    return rows[0] ? metadata(rows[0], Date.now()) : null;
  }

  async listExpiredDocuments(now = Date.now()) {
    const rows = await this.query(
      `SELECT ${METADATA_COLUMNS}
         FROM satosign_documents
        WHERE expires_at IS NOT NULL AND expires_at <= $now
        ORDER BY expires_at ASC, document_id ASC`,
      { $now: timestamp(now) }
    );
    return rows.map((row) => metadata(row, now));
  }

  async updateSharedPayload(documentId, payload, options = {}) {
    const id = requireId(documentId);
    const existing = await this.readRow(id);
    if (!existing) {
      throw new DocumentStoreError('SaitoSign document was not found.', 'not_found');
    }
    const current = metadata(existing, Date.now());
    if (current.expired) {
      throw new DocumentStoreError('This shared document has expired.', 'expired');
    }
    const expectedHash = String(options.expectedHash || '');
    if (!expectedHash || versionsConflict(existing.document_hash, expectedHash)) {
      throw new DocumentStoreError('A newer version of this document is already stored.', 'conflict');
    }
    const encrypted = options.isEncrypted === true;
    if (encrypted !== current.is_encrypted) {
      throw new DocumentStoreError('The stored document type does not match this update.', 'invalid');
    }
    const documentData = encrypted ? String(payload || '') : serializeDocument(payload);
    if (!documentData) {
      throw new DocumentStoreError('SaitoSign document data is missing.', 'invalid');
    }
    const documentHash = this.app.crypto.hash(documentData);
    const updatedAt = Date.now();
    const expiresAt = assignedExpiry(current, options, updatedAt);
    const expirySql = expiresAt === undefined ? '' : ',\n              expires_at = $expires_at';
    const params = {
      $document_id: id,
      $document_data: documentData,
      $document_hash: documentHash,
      $updated_at: updatedAt,
      $is_encrypted: encrypted ? 1 : 0,
      $expected_hash: expectedHash
    };
    if (expiresAt !== undefined) {
      params.$expires_at = expiresAt;
    }
    await this.run(
      `UPDATE satosign_documents
          SET document_data = $document_data,
              document_hash = $document_hash,
              updated_at = $updated_at,
              is_encrypted = $is_encrypted${expirySql}
        WHERE document_id = $document_id
          AND document_hash = $expected_hash`,
      params
    );
    const stored = await this.readRow(id);
    if (!stored || stored.document_data !== documentData || stored.document_hash !== documentHash) {
      throw new DocumentStoreError('A newer version of this document is already stored.', 'conflict');
    }
    return present(this.app, stored, Date.now());
  }

  async saveMergedPayload(documentId, document, options = {}) {
    const id = requireId(documentId);
    const existing = await this.readRow(id);
    if (!existing) {
      throw new DocumentStoreError('SaitoSign document was not found.', 'not_found');
    }
    const current = metadata(existing, Date.now());
    if (current.expired) {
      throw new DocumentStoreError('This shared document has expired.', 'expired');
    }
    if (current.is_encrypted) {
      throw new DocumentStoreError('The stored document type does not match this update.', 'invalid');
    }
    const expectedHash = String(options.expectedHash || '');
    if (!expectedHash || versionsConflict(existing.document_hash, expectedHash)) {
      throw new DocumentStoreError('A newer version of this document is already stored.', 'conflict');
    }
    const documentData = serializeDocument(document);
    const documentHash = this.app.crypto.hash(documentData);
    const updatedAt = Date.now();
    const assigned = assignedExpiry(current, options, updatedAt);
    const retention = options.retentionMs == null ? DEFAULT_RETENTION_MS : options.retentionMs;
    const expiresAt = assigned === undefined ? updatedAt + timestamp(retention) : assigned;
    await this.run(
      `UPDATE satosign_documents
          SET document_data = $document_data,
              document_hash = $document_hash,
              updated_at = $updated_at,
              expires_at = $expires_at
        WHERE document_id = $document_id
          AND document_hash = $expected_hash`,
      {
        $document_id: id,
        $document_data: documentData,
        $document_hash: documentHash,
        $updated_at: updatedAt,
        $expires_at: expiresAt,
        $expected_hash: expectedHash
      }
    );
    const stored = await this.readRow(id);
    if (!stored || stored.document_data !== documentData || stored.document_hash !== documentHash) {
      throw new DocumentStoreError('A newer version of this document is already stored.', 'conflict');
    }
    return present(this.app, stored, updatedAt);
  }

  async saveShare(share) {
    await this.run(
      `INSERT INTO satosign_shares (
         document_id, token, purpose, originator_name, originator_email,
         document_name, recipients, created_at, client_key, settings
       ) VALUES (
         $document_id, $token, $purpose, $originator_name, $originator_email,
         $document_name, $recipients, $created_at, $client_key, $settings
       )`,
      {
        $document_id: share.document_id,
        $token: share.token,
        $purpose: share.purpose,
        $originator_name: share.originator_name,
        $originator_email: share.originator_email,
        $document_name: share.document_name,
        $recipients: JSON.stringify(share.recipients),
        $created_at: share.created_at,
        $client_key: share.client_key || null,
        $settings: JSON.stringify(share.settings || {})
      }
    );
  }

  async updateShareRecipients(documentId, recipients) {
    const id = String(documentId || '').trim();
    if (!id) {
      throw new DocumentStoreError('SaitoSign share was not found.', 'not_found');
    }
    await this.run(
      `UPDATE satosign_shares
          SET recipients = $recipients
        WHERE document_id = $document_id`,
      {
        $document_id: id,
        $recipients: JSON.stringify(Array.isArray(recipients) ? recipients : [])
      }
    );
  }

  async updateShareSettings(documentId, settings) {
    await this.run(
      'UPDATE satosign_shares SET settings = $settings WHERE document_id = $document_id',
      { $document_id: requireId(documentId), $settings: JSON.stringify(settings || {}) }
    );
  }

  // Only changes the expiry it was told about, so it cannot undo the one set
  // by a last signature arriving at the same moment.
  async setExpiry(documentId, from, to) {
    const id = requireId(documentId);
    await this.run(
      'UPDATE satosign_documents SET expires_at = $to WHERE document_id = $document_id AND expires_at IS $from',
      { $document_id: id, $from: from == null ? null : timestamp(from), $to: timestamp(to) }
    );
    const current = await this.getDocumentMetadata(id);
    return Number(current?.expires_at) === timestamp(to);
  }

  async listWithoutExpiry() {
    const rows = await this.query('SELECT document_id FROM satosign_documents WHERE expires_at IS NULL', {});
    return rows.map((row) => String(row.document_id));
  }

  // Signing deadlines at most a long weekend and a business day away.
  async listExpiringShares(now = Date.now()) {
    return this.query(
      `SELECT d.document_id, d.expires_at
         FROM satosign_documents d JOIN satosign_shares s ON s.document_id = d.document_id
        WHERE s.purpose = 'sign' AND d.expires_at > $now AND d.expires_at <= $until`,
      { $now: timestamp(now), $until: timestamp(now) + 5 * 24 * 60 * 60 * 1000 }
    );
  }

  async deleteShared(documentId) {
    const id = requireId(documentId);
    await this.run('DELETE FROM satosign_shares WHERE document_id = $document_id', { $document_id: id });
    await this.run('DELETE FROM satosign_documents WHERE document_id = $document_id', { $document_id: id });
  }

  async saveProof(proof, now = Date.now()) {
    await this.run(
      `INSERT OR IGNORE INTO satosign_proofs (proof_id, document_hash, record_hash, tx_data, created_at)
       VALUES ($proof_id, $document_hash, $record_hash, $tx_data, $created_at)`,
      { $proof_id: proof.id, $document_hash: proof.document_hash, $record_hash: proof.record_hash, $tx_data: proof.tx_data, $created_at: now }
    );
  }

  async readProof(proofId) {
    const rows = await this.query('SELECT * FROM satosign_proofs WHERE proof_id = $proof_id LIMIT 1', { $proof_id: proofId });
    return rows[0] || null;
  }

  async saveAcceptance(entry, now = Date.now()) {
    await this.run(
      `INSERT OR IGNORE INTO satosign_acceptances
         (publickey, role, document_hash, name, email, terms, privacy, signed_at, signature, accepted_at)
       VALUES ($publickey, $role, $document_hash, $name, $email, $terms, $privacy, $signed_at, $signature, $accepted_at)`,
      { $publickey: entry.publickey, $role: entry.role, $document_hash: entry.document_hash, $name: entry.name, $email: entry.email, $terms: entry.terms, $privacy: entry.privacy, $signed_at: entry.at, $signature: entry.signature, $accepted_at: now }
    );
  }

  async deleteOldAcceptances(before) {
    await this.run('DELETE FROM satosign_acceptances WHERE accepted_at < $before', { $before: before });
  }

  async saveFile(file, now = Date.now()) {
    await this.run(
      `INSERT OR IGNORE INTO satosign_files (file_hash, proof_id, part, created_at)
       VALUES ($file_hash, $proof_id, $part, $created_at)`,
      { $file_hash: file.file_hash, $proof_id: file.proof_id, $part: file.part, $created_at: now }
    );
  }

  async readFile(fileHash) {
    const rows = await this.query('SELECT * FROM satosign_files WHERE file_hash = $file_hash LIMIT 1', { $file_hash: fileHash });
    return rows[0] || null;
  }

  // Only entries this server made itself, with the fingerprints it made them
  // for. After a reorganisation the latest block is the right one.
  async confirmProof(proofId, block) {
    const known = await this.readProof(proofId);
    if (!known || known.document_hash !== block.document_hash || known.record_hash !== block.record_hash || !(block.block_id > 0)) {
      return false;
    }
    await this.run(
      `UPDATE satosign_proofs SET block_id = $block_id, block_hash = $block_hash, block_time = $block_time
        WHERE proof_id = $proof_id`,
      { $block_id: block.block_id, $block_hash: block.block_hash, $block_time: block.block_time, $proof_id: proofId }
    );
    return true;
  }

  async listWaitingProofs(before) {
    return this.query(
      'SELECT * FROM satosign_proofs WHERE block_id IS NULL AND created_at < $before ORDER BY created_at LIMIT 100',
      { $before: before }
    );
  }

  async readShare(documentId) {
    const rows = await this.query(
      `SELECT document_id, token, purpose, originator_name, originator_email,
              document_name, recipients, created_at, client_key, settings
         FROM satosign_shares
        WHERE document_id = $document_id
        LIMIT 1`,
      { $document_id: documentId }
    );
    const row = rows[0];
    if (!row) {
      return null;
    }
    let recipients = [];
    try {
      recipients = JSON.parse(row.recipients);
    } catch (err) {
      recipients = [];
    }
    let settings = {};
    try {
      settings = JSON.parse(row.settings) || {};
    } catch (err) {
      settings = {};
    }
    return {
      document_id: String(row.document_id),
      token: String(row.token),
      purpose: row.purpose === 'access' ? 'access' : 'sign',
      originator_name: String(row.originator_name || ''),
      originator_email: String(row.originator_email || ''),
      document_name: String(row.document_name || 'document'),
      recipients: Array.isArray(recipients) ? recipients : [],
      created_at: Number(row.created_at),
      client_key: row.client_key ? String(row.client_key) : '',
      settings
    };
  }

  async readShareByClientKey(clientKey) {
    const key = String(clientKey || '').trim();
    if (!key) {
      return null;
    }
    const rows = await this.query(
      `SELECT document_id
         FROM satosign_shares
        WHERE client_key = $client_key
        LIMIT 1`,
      { $client_key: key }
    );
    if (!rows[0]) {
      return null;
    }
    return this.readShare(rows[0].document_id);
  }

  async deleteExpiredDocuments(now = Date.now()) {
    const expired = await this.listExpiredDocuments(now);
    for (let i = 0; i < expired.length; i += 1) {
      const id = expired[i].document_id;
      await this.run('DELETE FROM satosign_shares WHERE document_id = $document_id', { $document_id: id });
      await this.run('DELETE FROM satosign_documents WHERE document_id = $document_id', { $document_id: id });
    }
    return expired.length;
  }

  async readRow(documentId) {
    const rows = await this.query(
      `SELECT ${METADATA_COLUMNS}, document_data
         FROM satosign_documents
        WHERE document_id = $document_id
        LIMIT 1`,
      { $document_id: documentId }
    );
    return rows[0] || null;
  }

  async query(sql, params) {
    const rows = await (await this.connection()).all(sql, params);
    if (!Array.isArray(rows)) {
      throw new DocumentStoreError('SaitoSign document query failed.', 'storage');
    }
    return rows;
  }

  async run(sql, params) {
    const db = await this.connection();
    try {
      return await db.run(sql, params);
    } catch (err) {
      if (!/no such table/i.test(String(err?.message || ''))) {
        throw err;
      }
      await this.ensureSchema();
      return db.run(sql, params);
    }
  }
}

function serializeDocument(document) {
  if (document && document.format === 'saitosign-zip') {
    const archive = typeof document.archive === 'string' ? document.archive : '';
    if (!archive.trim()) {
      throw new DocumentStoreError('The SaitoSign document archive is empty.', 'invalid');
    }
    return JSON.stringify({ format: 'saitosign-zip', archive });
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)) {
    throw new DocumentStoreError('SaitoSign document data must be a document object.', 'invalid');
  }
  return JSON.stringify(copy(document));
}

function encryptionChoice(document, options) {
  if (options.isEncrypted !== true) {
    if (typeof document === 'string') {
      throw new DocumentStoreError('SaitoSign document data must be a document object.', 'invalid');
    }
    return false;
  }
  if (typeof document !== 'string' || !document) {
    throw new DocumentStoreError(
      'An encrypted SaitoSign payload must be the ciphertext string.',
      'invalid'
    );
  }
  return true;
}

function tierValue(requested, document) {
  const candidate = requested == null ? document?.metadata?.tier : requested;
  if (candidate == null || candidate === '') {
    return 'free';
  }
  if (candidate === 'free' || candidate === 'premium') {
    return candidate;
  }
  throw new DocumentStoreError('SaitoSign document tier must be free or premium.', 'invalid');
}

function booleanValue(value, fallback) {
  if (value == null) {
    return fallback;
  }
  if (typeof value !== 'boolean') {
    throw new DocumentStoreError('SaitoSign payment status must be boolean.', 'invalid');
  }
  return value;
}

function expiryValue(now, options) {
  if (Object.prototype.hasOwnProperty.call(options, 'expiresAt')) {
    if (options.expiresAt == null) {
      return null;
    }
    return timestamp(options.expiresAt);
  }
  const retention = options.retentionMs == null ? DEFAULT_RETENTION_MS : options.retentionMs;
  return now + timestamp(retention);
}

function assignedExpiry(current, options, updatedAt) {
  if (!options || !options.expiry) {
    return undefined;
  }
  try {
    return retentionExpiry({
      mode: options.expiry,
      current: current?.expires_at,
      finalizedAt: options.finalizedAt,
      retentionMs: options.retentionMs == null ? DEFAULT_RETENTION_MS : options.retentionMs,
      now: updatedAt
    });
  } catch (err) {
    throw new DocumentStoreError(err.message || 'SaitoSign document expiry is invalid.', 'invalid');
  }
}

function timestamp(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    throw new DocumentStoreError('SaitoSign document timestamp is invalid.', 'invalid');
  }
  return Math.trunc(number);
}

function normalizeId(documentId) {
  const id = String(documentId || '').trim();
  if (!id) {
    return '';
  }
  if (!/^[0-9a-f]{32}$/.test(id)) {
    throw new DocumentStoreError('SaitoSign document id is invalid.', 'invalid');
  }
  return id;
}

function requireId(documentId) {
  const id = normalizeId(documentId);
  if (!id) {
    throw new DocumentStoreError('SaitoSign document id is missing.', 'invalid');
  }
  return id;
}


function bind(record) {
  return {
    $document_id: record.document_id,
    $document_hash: record.document_hash,
    $document_data: record.document_data,
    $created_at: record.created_at,
    $updated_at: record.updated_at,
    $accessed_at: record.accessed_at,
    $tier: record.tier,
    $is_paid: record.is_paid ? 1 : 0,
    $is_encrypted: record.is_encrypted ? 1 : 0,
    $expires_at: record.expires_at
  };
}

function assertIntact(app, row) {
  if (app.crypto.hash(String(row.document_data)) !== String(row.document_hash)) {
    throw new DocumentStoreError('SaitoSign document hash does not match its payload.', 'integrity');
  }
}

function present(app, row, now) {
  assertIntact(app, row);
  const result = metadata(row, now);
  result.document_data = String(row.document_data);
  if (result.is_encrypted) {
    result.document = null;
    return result;
  }
  try {
    result.document = JSON.parse(result.document_data);
  } catch (err) {
    throw new DocumentStoreError('SaitoSign document payload could not be read.', 'integrity');
  }
  return result;
}

function metadata(row, now) {
  const expiresAt = row.expires_at == null ? null : Number(row.expires_at);
  return {
    document_id: String(row.document_id),
    document_hash: String(row.document_hash),
    created_at: Number(row.created_at),
    updated_at: Number(row.updated_at),
    accessed_at: Number(row.accessed_at),
    tier: row.tier === 'premium' ? 'premium' : 'free',
    is_paid: Number(row.is_paid) === 1,
    is_encrypted: Number(row.is_encrypted) === 1,
    expires_at: expiresAt,
    expired: expiresAt != null && expiresAt <= now
  };
}

function isUniqueViolation(err) {
  return /UNIQUE constraint failed/i.test(String(err?.message || ''));
}

function storageError(err) {
  if (err instanceof DocumentStoreError) {
    return err;
  }
  const detail = String(err?.message || '').replace(/\s+/g, ' ').trim();
  return new DocumentStoreError(
    detail ? `SaitoSign document storage failed: ${detail}` : 'SaitoSign document storage failed.',
    'storage'
  );
}

module.exports = SaitoSignDatabase;
module.exports.DocumentStoreError = DocumentStoreError;
module.exports.DEFAULT_RETENTION_MS = DEFAULT_RETENTION_MS;
module.exports.serializeDocument = serializeDocument;
